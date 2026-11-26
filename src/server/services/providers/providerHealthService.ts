import { randomUUID } from 'node:crypto';
import type {
  ProviderHealthEntry,
  ProviderHealthStatus,
  ProviderVerificationStatus,
} from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';

interface HealthRow {
  id: string;
  provider_id: string;
  key_id: string | null;
  status: ProviderHealthStatus;
  verification_status: ProviderVerificationStatus | null;
  verified_model_id: string | null;
  latency_ms: number | null;
  http_status: number | null;
  error_message: string | null;
  checked_at: string;
}

const rateLimitCooldownUntil = new Map<string, number>();

export function markProviderRateLimited(providerId: string, cooldownSeconds = 60): void {
  rateLimitCooldownUntil.set(providerId, Date.now() + cooldownSeconds * 1000);
}

export function isProviderInRateLimitCooldown(providerId: string): boolean {
  const until = rateLimitCooldownUntil.get(providerId);
  if (!until) return false;
  if (Date.now() >= until) {
    rateLimitCooldownUntil.delete(providerId);
    return false;
  }
  return true;
}

export function recordProviderHealth(input: {
  providerId: string;
  keyId?: string | null;
  status: ProviderHealthStatus;
  verificationStatus?: ProviderVerificationStatus | null;
  verifiedModelId?: string | null;
  latencyMs?: number | null;
  httpStatus?: number | null;
  errorMessage?: string | null;
}): ProviderHealthEntry {
  const db = getDb();
  const id = randomUUID();
  const checkedAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO provider_health (
      id, provider_id, key_id, status, verification_status, verified_model_id,
      latency_ms, http_status, error_message, checked_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.providerId,
    input.keyId ?? null,
    input.status,
    input.verificationStatus ?? null,
    input.verifiedModelId ?? null,
    input.latencyMs ?? null,
    input.httpStatus ?? null,
    input.errorMessage ?? null,
    checkedAt
  );

  return {
    id,
    providerId: input.providerId,
    keyId: input.keyId ?? null,
    status: input.status,
    verificationStatus: input.verificationStatus ?? null,
    verifiedModelId: input.verifiedModelId ?? null,
    latencyMs: input.latencyMs ?? null,
    httpStatus: input.httpStatus ?? null,
    errorMessage: input.errorMessage ?? null,
    checkedAt,
  };
}

export function getLatestHealthByProvider(): Map<string, ProviderHealthEntry> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT h.id, h.provider_id, h.key_id, h.status, h.verification_status, h.verified_model_id,
              h.latency_ms, h.http_status, h.error_message, h.checked_at
       FROM provider_health h
       INNER JOIN (
         SELECT provider_id, MAX(checked_at) AS max_checked
         FROM provider_health
         GROUP BY provider_id
       ) latest ON h.provider_id = latest.provider_id AND h.checked_at = latest.max_checked`
    )
    .all() as HealthRow[];

  const map = new Map<string, ProviderHealthEntry>();
  for (const row of rows) {
    const cooledDown = isProviderInRateLimitCooldown(row.provider_id);
    map.set(row.provider_id, {
      id: row.id,
      providerId: row.provider_id,
      keyId: row.key_id,
      status: cooledDown ? 'rate_limited' : row.status,
      verificationStatus: cooledDown ? 'rate_limited' : row.verification_status,
      verifiedModelId: row.verified_model_id,
      latencyMs: row.latency_ms,
      httpStatus: row.http_status,
      errorMessage: row.error_message,
      checkedAt: row.checked_at,
    });
  }
  return map;
}

export function listProviderHealthHistory(options?: {
  providerId?: string;
  limit?: number;
}): ProviderHealthEntry[] {
  const db = getDb();
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 300);

  const rows = (
    options?.providerId
      ? db
          .prepare(
            `SELECT id, provider_id, key_id, status, verification_status, verified_model_id,
                    latency_ms, http_status, error_message, checked_at
             FROM provider_health
             WHERE provider_id = ?
             ORDER BY checked_at DESC
             LIMIT ?`
          )
          .all(options.providerId, limit)
      : db
          .prepare(
            `SELECT id, provider_id, key_id, status, verification_status, verified_model_id,
                    latency_ms, http_status, error_message, checked_at
             FROM provider_health
             ORDER BY checked_at DESC
             LIMIT ?`
          )
          .all(limit)
  ) as HealthRow[];

  return rows.map((row) => ({
    id: row.id,
    providerId: row.provider_id,
    keyId: row.key_id,
    status: row.status,
    verificationStatus: row.verification_status,
    verifiedModelId: row.verified_model_id,
    latencyMs: row.latency_ms,
    httpStatus: row.http_status,
    errorMessage: row.error_message,
    checkedAt: row.checked_at,
  }));
}
