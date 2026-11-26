import type { ProviderDefinition } from '../../../../shared/types.ts';
import {
  ProviderRequestError,
  type NormalizedChatRequest,
  type NormalizedChatResponse,
  type NormalizedStreamHandlers,
  type ProviderAdapter,
  type ProviderTestResult,
  type ResolvedCredential,
} from '../providerTypes.ts';
import {
  classifyHttpError,
  fetchWithTimeout,
  openAICompatibleAdapter,
} from './openAICompatibleAdapter.ts';

function parseCloudflareCredential(
  provider: ProviderDefinition,
  rawSecret: string | null
): { accountId: string | null; apiToken: string | null } {
  if (!rawSecret) return { accountId: null, apiToken: null };
  if (rawSecret.includes('::')) {
    const [accountId, ...rest] = rawSecret.split('::');
    return {
      accountId: accountId.trim() || null,
      apiToken: rest.join('::').trim() || null,
    };
  }
  const match = provider.baseUrl.match(/\/accounts\/([^/]+)/);
  return {
    accountId: match?.[1] ?? null,
    apiToken: rawSecret.trim(),
  };
}

export const cloudflareAdapter: ProviderAdapter = {
  async testConnection(
    provider: ProviderDefinition,
    credential: ResolvedCredential
  ): Promise<ProviderTestResult> {
    const { accountId, apiToken } = parseCloudflareCredential(provider, credential.secret);
    if (!apiToken) {
      return {
        ok: false,
        connectionStatus: 'invalid',
        healthStatus: 'unconfigured',
        httpStatus: 401,
        latencyMs: 0,
        message: 'Provide Cloudflare credentials as "ACCOUNT_ID::API_TOKEN" or set account base URL.',
      };
    }

    const started = performance.now();
    try {
      const verifyUrl = 'https://api.cloudflare.com/client/v4/user/tokens/verify';
      const res = await fetchWithTimeout(
        verifyUrl,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiToken}` },
        },
        12000
      );
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      const bodyText = await res.text();

      if (!res.ok) {
        const classified = classifyHttpError(res.status, bodyText, provider.name);
        return {
          ok: false,
          connectionStatus: res.status === 401 ? 'invalid' : res.status === 403 ? 'permission_denied' : 'error',
          healthStatus: 'unavailable',
          httpStatus: res.status,
          latencyMs,
          message: classified.message,
        };
      }

      return {
        ok: true,
        connectionStatus: 'connected',
        healthStatus: 'healthy',
        httpStatus: res.status,
        latencyMs,
        message: accountId
          ? `Cloudflare API token verified (Account ${accountId.slice(0, 6)}…).`
          : 'Cloudflare API token verified. Note: include ACCOUNT_ID::TOKEN for Workers AI inference.',
      };
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - started));
      return {
        ok: false,
        connectionStatus: 'error',
        healthStatus: 'unavailable',
        httpStatus: null,
        latencyMs,
        message: err instanceof Error ? err.message : 'Cloudflare token verification failed.',
      };
    }
  },

  async executeChat(
    request: NormalizedChatRequest,
    streamHandlers?: NormalizedStreamHandlers
  ): Promise<NormalizedChatResponse> {
    const { accountId, apiToken } = parseCloudflareCredential(
      request.provider,
      request.credential.secret
    );
    if (!apiToken || !accountId) {
      throw new ProviderRequestError(
        'Cloudflare Workers AI requires credential in "ACCOUNT_ID::API_TOKEN" format (or an account-scoped base URL).',
        { httpStatus: 401, code: 'CLOUDFLARE_CONFIG_INCOMPLETE', retryable: false }
      );
    }

    const scopedProvider: ProviderDefinition = {
      ...request.provider,
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`,
      apiEndpoint: '/chat/completions',
    };

    return openAICompatibleAdapter.executeChat(
      {
        ...request,
        provider: scopedProvider,
        credential: { ...request.credential, secret: apiToken },
      },
      streamHandlers
    );
  },
};
