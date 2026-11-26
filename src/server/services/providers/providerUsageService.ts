import { randomUUID } from 'node:crypto';
import type { MessageTokenUsage, ProviderUsageSummary } from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';

export function recordProviderUsage(input: {
  providerId: string;
  modelId: string;
  keyId?: string | null;
  keyLabel?: string | null;
  status: 'success' | 'failed' | 'rate_limited';
  latencyMs?: number | null;
  tokenUsage?: MessageTokenUsage | null;
  costUsd?: number | null;
  wasFallback?: boolean;
  errorMessage?: string | null;
}): void {
  const db = getDb();
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const tokensReported = input.tokenUsage?.reported ? 1 : 0;
  const costReported =
    typeof input.costUsd === 'number' && Number.isFinite(input.costUsd) ? 1 : 0;

  db.prepare(
    `INSERT INTO provider_usage (
      id, provider_id, model_id, key_id, key_label, status, latency_ms,
      prompt_tokens, completion_tokens, total_tokens, tokens_reported,
      cost_usd, cost_reported, was_fallback, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.providerId,
    input.modelId,
    input.keyId ?? null,
    input.keyLabel ?? null,
    input.status,
    input.latencyMs ?? null,
    input.tokenUsage?.promptTokens ?? null,
    input.tokenUsage?.completionTokens ?? null,
    input.tokenUsage?.totalTokens ?? null,
    tokensReported,
    costReported ? input.costUsd! : null,
    costReported,
    input.wasFallback ? 1 : 0,
    input.errorMessage ?? null,
    createdAt
  );
}

export function listProviderUsageSummaries(): ProviderUsageSummary[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        p.id AS provider_id,
        p.name AS provider_name,
        COUNT(u.id) AS request_count,
        SUM(CASE WHEN u.status = 'success' THEN 1 ELSE 0 END) AS success_count,
        SUM(CASE WHEN u.status = 'failed' THEN 1 ELSE 0 END) AS failure_count,
        SUM(CASE WHEN u.status = 'rate_limited' THEN 1 ELSE 0 END) AS rate_limit_count,
        SUM(CASE WHEN u.was_fallback = 1 THEN 1 ELSE 0 END) AS fallback_count,
        AVG(CASE WHEN u.status = 'success' THEN u.latency_ms ELSE NULL END) AS avg_latency_ms,
        SUM(CASE WHEN u.tokens_reported = 1 THEN COALESCE(u.total_tokens, 0) ELSE 0 END) AS total_tokens_sum,
        MAX(u.tokens_reported) AS any_tokens_reported,
        SUM(CASE WHEN u.cost_reported = 1 THEN COALESCE(u.cost_usd, 0) ELSE 0 END) AS total_cost_sum,
        MAX(u.cost_reported) AS any_cost_reported,
        MAX(u.created_at) AS last_used_at,
        (
          SELECT u2.error_message
          FROM provider_usage u2
          WHERE u2.provider_id = p.id AND u2.error_message IS NOT NULL
          ORDER BY u2.created_at DESC
          LIMIT 1
        ) AS last_error
       FROM providers p
       LEFT JOIN provider_usage u ON u.provider_id = p.id
       GROUP BY p.id, p.name
       ORDER BY request_count DESC, p.name ASC`
    )
    .all() as Array<{
    provider_id: string;
    provider_name: string;
    request_count: number;
    success_count: number | null;
    failure_count: number | null;
    rate_limit_count: number | null;
    fallback_count: number | null;
    avg_latency_ms: number | null;
    total_tokens_sum: number | null;
    any_tokens_reported: number | null;
    total_cost_sum: number | null;
    any_cost_reported: number | null;
    last_used_at: string | null;
    last_error: string | null;
  }>;

  return rows.map((r) => ({
    providerId: r.provider_id,
    providerName: r.provider_name,
    requestCount: r.request_count,
    successCount: r.success_count ?? 0,
    failureCount: r.failure_count ?? 0,
    rateLimitCount: r.rate_limit_count ?? 0,
    fallbackCount: r.fallback_count ?? 0,
    avgLatencyMs:
      r.avg_latency_ms !== null ? Math.round(r.avg_latency_ms) : null,
    totalTokensReported: r.any_tokens_reported ? r.total_tokens_sum ?? 0 : null,
    totalCostUsdReported: r.any_cost_reported ? r.total_cost_sum ?? 0 : null,
    lastUsedAt: r.last_used_at,
    lastError: r.last_error,
  }));
}
