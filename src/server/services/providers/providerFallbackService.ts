import type {
  FallbackEventRecord,
  ProviderDefinition,
} from '../../../shared/types.ts';
import { recordActivity } from '../activityService.ts';
import {
  markProviderRateLimited,
  recordProviderHealth,
} from './providerHealthService.ts';
import { recordKeyHealthOutcome } from './providerKeyVault.ts';
import { getAdapterForProvider } from './providerManager.ts';
import type { RoutingCandidate } from './providerRouter.ts';
import {
  ProviderRequestError,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedStreamHandlers,
  type ResolvedCredential,
} from './providerTypes.ts';
import { recordProviderUsage } from './providerUsageService.ts';

export interface FallbackExecutionResult {
  response: NormalizedChatResponse;
  provider: ProviderDefinition;
  modelId: string;
  credential: ResolvedCredential;
  fallbackEvents: FallbackEventRecord[];
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true }
    );
  });
}

export async function executeWithFallback(input: {
  candidates: RoutingCandidate[];
  baseRequest: Omit<NormalizedChatRequest, 'provider' | 'modelId' | 'credential'>;
  streamHandlers?: NormalizedStreamHandlers;
  allowFallback: boolean;
}): Promise<FallbackExecutionResult> {
  if (input.candidates.length === 0) {
    throw new ProviderRequestError(
      'No eligible AI provider/model candidates are available. Add an API key or enable a provider in Providers.',
      { httpStatus: 503, code: 'NO_ELIGIBLE_PROVIDER', retryable: false }
    );
  }

  const maxCandidates = input.allowFallback ? Math.min(input.candidates.length, 6) : 1;
  const fallbackEvents: FallbackEventRecord[] = [];
  let lastError: Error | null = null;
  let streamedBytesToClient = false;

  for (let idx = 0; idx < maxCandidates; idx++) {
    if (input.baseRequest.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const candidate = input.candidates[idx];
    const adapter = getAdapterForProvider(candidate.provider);

    const request: NormalizedChatRequest = {
      ...input.baseRequest,
      tools:
        candidate.supportsToolCalling && candidate.provider.supportsToolCalling
          ? input.baseRequest.tools
          : undefined,
      stream:
        input.baseRequest.stream &&
        candidate.supportsStreaming &&
        candidate.provider.supportsStreaming,
      provider: candidate.provider,
      modelId: candidate.modelId,
      credential: candidate.credential,
    };

    const guardedStreamHandlers: NormalizedStreamHandlers | undefined = input.streamHandlers
      ? {
          onTextDelta: (delta: string) => {
            if (delta.length > 0) {
              streamedBytesToClient = true;
            }
            input.streamHandlers!.onTextDelta(delta);
          },
        }
      : undefined;

    // Allow 1 quick jittered retry for transient 5xx before failing over to next candidate
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await adapter.executeChat(request, guardedStreamHandlers);

        recordKeyHealthOutcome({
          keyId: candidate.credential.keyId,
          status: 'connected',
          success: true,
        });
        recordProviderHealth({
          providerId: candidate.provider.id,
          keyId: candidate.credential.keyId,
          status: 'healthy',
          verificationStatus: 'operational',
          verifiedModelId: response.actualModelId || candidate.modelId,
          latencyMs: response.latencyMs,
          httpStatus: 200,
        });
        recordProviderUsage({
          providerId: candidate.provider.id,
          modelId: response.actualModelId || candidate.modelId,
          keyId: candidate.credential.keyId,
          keyLabel: candidate.credential.keyLabel,
          status: 'success',
          latencyMs: response.latencyMs,
          tokenUsage: response.tokenUsage,
          wasFallback: idx > 0,
        });

        return {
          response,
          provider: candidate.provider,
          modelId: response.actualModelId || candidate.modelId,
          credential: candidate.credential,
          fallbackEvents,
        };
      } catch (err) {
        if ((err as Error).name === 'AbortError' || input.baseRequest.signal?.aborted) {
          throw err;
        }

        const pErr =
          err instanceof ProviderRequestError
            ? err
            : new ProviderRequestError(
                err instanceof Error ? err.message : 'Provider execution failed.',
                { httpStatus: 500, code: 'PROVIDER_ERROR', retryable: false }
              );

        lastError = pErr;

        // Retry same candidate once ONLY if transient 5xx/network AND no partial text was streamed
        if (
          attempt === 0 &&
          pErr.retryable &&
          pErr.httpStatus !== 429 &&
          !streamedBytesToClient
        ) {
          const jitterMs = 450 + Math.floor(Math.random() * 450);
          await sleep(jitterMs, input.baseRequest.signal);
          continue;
        }

        // Record failure metrics & classify credential/provider health
        const is401 = pErr.httpStatus === 401;
        const is403 = pErr.httpStatus === 403;
        const is429 = pErr.httpStatus === 429;

        recordKeyHealthOutcome({
          keyId: candidate.credential.keyId,
          status: is401
            ? 'invalid'
            : is403
              ? 'permission_denied'
              : is429
                ? 'rate_limited'
                : 'error',
          success: false,
          failureReason: pErr.message,
          autoDisable: is401 && !candidate.credential.isEnvManaged,
        });

        if (is429) {
          // Only cool down whole provider if it has a single credential or all keys exhausted
          const hasAnotherKeySameProvider = input.candidates
            .slice(idx + 1)
            .some((c) => c.provider.id === candidate.provider.id);
          if (!hasAnotherKeySameProvider) {
            markProviderRateLimited(candidate.provider.id, 60);
          }
        }

        recordProviderHealth({
          providerId: candidate.provider.id,
          keyId: candidate.credential.keyId,
          status: is429 ? 'rate_limited' : 'unavailable',
          verificationStatus: is429
            ? 'rate_limited'
            : is401 || is403 || pErr.httpStatus === 400 || pErr.httpStatus === 404
              ? 'configuration_error'
              : 'unavailable',
          httpStatus: pErr.httpStatus,
          errorMessage: pErr.message,
        });

        recordProviderUsage({
          providerId: candidate.provider.id,
          modelId: candidate.modelId,
          keyId: candidate.credential.keyId,
          keyLabel: candidate.credential.keyLabel,
          status: is429 ? 'rate_limited' : 'failed',
          wasFallback: idx > 0,
          errorMessage: pErr.message,
        });

        // CRITICAL STREAMING SAFETY: Never mix partial text from two providers mid-stream
        if (streamedBytesToClient) {
          throw pErr;
        }

        const nextCandidate = idx + 1 < maxCandidates ? input.candidates[idx + 1] : null;
        if (nextCandidate) {
          const ev: FallbackEventRecord = {
            fromProviderId: candidate.provider.id,
            fromModelId: candidate.modelId,
            fromKeyLabel: candidate.credential.keyLabel,
            reason: pErr.message,
            httpStatus: pErr.httpStatus,
            toProviderId: nextCandidate.provider.id,
            toModelId: nextCandidate.modelId,
            timestamp: new Date().toISOString(),
          };
          fallbackEvents.push(ev);
          recordActivity({
            eventType: 'error',
            title: `Provider fallback: ${candidate.provider.name} -> ${nextCandidate.provider.name}`,
            details: `${pErr.message} (HTTP ${pErr.httpStatus ?? 'N/A'})`,
            entityType: 'provider',
            entityId: nextCandidate.provider.id,
            severity: 'warning',
          });
        }
        break;
      }
    }
  }

  throw (
    lastError ??
    new ProviderRequestError('All configured AI providers failed.', {
      httpStatus: 502,
      code: 'ALL_PROVIDERS_FAILED',
      retryable: false,
    })
  );
}
