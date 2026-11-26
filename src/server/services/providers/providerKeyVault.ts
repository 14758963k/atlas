import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  KeyConnectionStatus,
  KeyOwnerType,
  ProviderKeyRecord,
  VaultActivationResult,
  VaultStatus,
  VaultVerificationResult,
} from '../../../shared/types.ts';
import { getDb } from '../../db/database.ts';
import { AppError, NotFoundError, ValidationError } from '../../utils/errors.ts';
import { optionalString, requireEnum, requireNonEmptyString } from '../../utils/validation.ts';
import { recordActivity } from '../activityService.ts';
import type { ResolvedCredential } from './providerTypes.ts';

const VALID_OWNER_TYPES = ['Personal', 'Collaborator', 'Organization', 'Temporary'] as const;
const VALID_STATUSES = [
  'untested',
  'connected',
  'invalid',
  'permission_denied',
  'rate_limited',
  'error',
  'expired',
] as const;

let lastVaultVerifiedAt: string | null = null;

interface ProviderKeyRow {
  id: string;
  provider_id: string;
  label: string;
  masked_key: string;
  encrypted_secret: string;
  iv: string;
  auth_tag: string;
  owner_type: KeyOwnerType;
  priority: number;
  enabled: number;
  is_preferred: number;
  connection_status: KeyConnectionStatus;
  last_tested_at: string | null;
  last_success_at: string | null;
  last_failed_at: string | null;
  failure_reason: string | null;
  expires_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function getEnvFilePath(): string {
  return path.resolve(process.cwd(), '.env');
}

function envFileContainsConfiguredVaultSecret(envPath: string): boolean {
  if (!fs.existsSync(envPath)) return false;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    const match = content.match(/^\s*ATLAS_VAULT_SECRET\s*=\s*(.+)$/m);
    if (!match) return false;
    const cleaned = match[1].trim().replace(/^["']|["']$/g, '').trim();
    return cleaned.length >= 16;
  } catch {
    return false;
  }
}

function getMasterSecret(): string | null {
  const raw = process.env.ATLAS_VAULT_SECRET?.trim() || process.env.ENCRYPTION_MASTER_KEY?.trim();
  if (!raw || raw.length < 16) {
    return null;
  }
  return raw;
}

function deriveEncryptionKey(): Buffer {
  const secret = getMasterSecret();
  if (!secret) {
    throw new AppError(
      'ATLAS_VAULT_SECRET is not configured (minimum 16 characters, 32+ recommended). Activate the vault or set ATLAS_VAULT_SECRET in your server environment.',
      503,
      'VAULT_MASTER_KEY_MISSING'
    );
  }
  return crypto.scryptSync(secret, 'atlas-provider-vault-salt-v1', 32);
}

export function getVaultStatus(): VaultStatus {
  const configured = Boolean(getMasterSecret());
  const envPath = getEnvFilePath();
  const inEnvFile = envFileContainsConfiguredVaultSecret(envPath);
  const source: VaultStatus['source'] = configured
    ? inEnvFile
      ? 'env_file'
      : 'process_env'
    : 'missing';

  let hasEncryptedKeys = false;
  try {
    const row = getDb().prepare('SELECT COUNT(*) AS count FROM provider_keys').get() as
      | { count: number }
      | undefined;
    hasEncryptedKeys = (row?.count ?? 0) > 0;
  } catch {
    hasEncryptedKeys = false;
  }

  return {
    configured,
    algorithm: 'AES-256-GCM',
    envVarName: 'ATLAS_VAULT_SECRET',
    source,
    hasEncryptedKeys,
    lastVerifiedAt: lastVaultVerifiedAt,
    message: configured
      ? 'Master encryption key configured in server environment. Stored API credentials are encrypted at rest with AES-256-GCM.'
      : 'ATLAS_VAULT_SECRET is not configured yet. Run first-time Vault Activation or set ATLAS_VAULT_SECRET in your server environment (.env) before storing encrypted API keys.',
  };
}

export function activateVaultSecret(options?: { persistToEnvFile?: boolean }): VaultActivationResult {
  const existing = getMasterSecret();
  if (existing) {
    throw new AppError(
      'ATLAS_VAULT_SECRET is already configured. For security, existing master secrets are never overwritten or displayed again.',
      409,
      'VAULT_ALREADY_CONFIGURED'
    );
  }

  const envPath = getEnvFilePath();
  if (envFileContainsConfiguredVaultSecret(envPath)) {
    throw new AppError(
      'ATLAS_VAULT_SECRET is already present in .env. Restart ATLAS to load it without overwriting.',
      409,
      'VAULT_ALREADY_IN_ENV_FILE'
    );
  }

  // Generate 256-bit cryptographically secure secret
  const generated = crypto.randomBytes(32).toString('base64url');
  let persistedToEnvFile = false;

  if (options?.persistToEnvFile !== false) {
    try {
      const existingContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
      let nextContent: string;
      if (/^\s*ATLAS_VAULT_SECRET\s*=/m.test(existingContent)) {
        // Only replace an explicitly empty ATLAS_VAULT_SECRET="" placeholder
        nextContent = existingContent.replace(
          /^\s*ATLAS_VAULT_SECRET\s*=.*$/m,
          `ATLAS_VAULT_SECRET="${generated}"`
        );
      } else {
        const prefix =
          existingContent.length > 0 && !existingContent.endsWith('\n') ? os.EOL : '';
        nextContent = `${existingContent}${prefix}ATLAS_VAULT_SECRET="${generated}"${os.EOL}`;
      }
      fs.writeFileSync(envPath, nextContent, { encoding: 'utf8', mode: 0o600 });
      persistedToEnvFile = true;
    } catch {
      persistedToEnvFile = false;
    }
  }

  // Store only in server environment (never SQLite or browser storage)
  process.env.ATLAS_VAULT_SECRET = generated;
  lastVaultVerifiedAt = new Date().toISOString();

  recordActivity({
    eventType: 'settings_updated',
    title: 'Activated ATLAS Vault master encryption secret',
    details: persistedToEnvFile
      ? 'Generated 256-bit secret and persisted to server .env file'
      : 'Generated 256-bit secret in server process environment',
    entityType: 'vault',
    entityId: 'ATLAS_VAULT_SECRET',
    severity: 'success',
  });

  return {
    activated: true,
    secretOnce: generated,
    envFilePath: persistedToEnvFile ? envPath : null,
    persistedToEnvFile,
    warning:
      'Copy and back up this ATLAS_VAULT_SECRET now. It will never be displayed again. Losing this master secret makes all encrypted API credentials in SQLite unrecoverable.',
    vaultStatus: getVaultStatus(),
  };
}

export function verifyVaultRoundtrip(): VaultVerificationResult {
  const verifiedAt = new Date().toISOString();
  if (!getMasterSecret()) {
    return {
      ok: false,
      roundtripVerified: false,
      storedKeysChecked: 0,
      storedKeysDecrypted: 0,
      message: 'ATLAS_VAULT_SECRET is not configured.',
      verifiedAt,
    };
  }

  const probe = `atlas-vault-probe-${crypto.randomBytes(16).toString('hex')}`;
  const encrypted = encryptSecret(probe);
  const decrypted = decryptSecret(encrypted.encryptedSecret, encrypted.iv, encrypted.authTag);
  const roundtripVerified = decrypted === probe;

  const db = getDb();
  const rows = db
    .prepare('SELECT encrypted_secret, iv, auth_tag FROM provider_keys')
    .all() as Array<{ encrypted_secret: string; iv: string; auth_tag: string }>;

  let storedKeysDecrypted = 0;
  for (const row of rows) {
    try {
      const val = decryptSecret(row.encrypted_secret, row.iv, row.auth_tag);
      if (val.length > 0) storedKeysDecrypted++;
    } catch {
      // Master key mismatch for an older stored credential
    }
  }

  const allStoredOk = storedKeysDecrypted === rows.length;
  const ok = roundtripVerified && allStoredOk;
  if (ok) {
    lastVaultVerifiedAt = verifiedAt;
  }

  return {
    ok,
    roundtripVerified,
    storedKeysChecked: rows.length,
    storedKeysDecrypted,
    message: ok
      ? `AES-256-GCM encryption/decryption verified (${rows.length} stored vault key${rows.length === 1 ? '' : 's'} readable).`
      : `Roundtrip ${roundtripVerified ? 'passed' : 'failed'}, but only ${storedKeysDecrypted}/${rows.length} stored vault keys could be decrypted with the current master secret.`,
    verifiedAt,
  };
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}••••`;
  }
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

export function encryptSecret(plaintext: string): {
  encryptedSecret: string;
  iv: string;
  authTag: string;
  maskedKey: string;
} {
  const key = deriveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encryptedSecret: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    maskedKey: maskSecret(plaintext),
  };
}

export function decryptSecret(encryptedSecret: string, ivB64: string, authTagB64: string): string {
  const key = deriveEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(authTagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedSecret, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

function mapKeyRow(row: ProviderKeyRow): ProviderKeyRecord {
  const expired = Boolean(row.expires_at && new Date(row.expires_at).getTime() <= Date.now());
  return {
    id: row.id,
    providerId: row.provider_id,
    label: row.label,
    maskedKey: row.masked_key,
    ownerType: row.owner_type,
    priority: row.priority,
    enabled: row.enabled === 1,
    isPreferred: row.is_preferred === 1,
    connectionStatus: expired ? 'expired' : row.connection_status,
    lastTestedAt: row.last_tested_at,
    lastSuccessAt: row.last_success_at,
    lastFailedAt: row.last_failed_at,
    failureReason: row.failure_reason,
    expiresAt: row.expires_at,
    notes: row.notes,
    isEnvManaged: false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getEnvFallbackKeyRecord(providerId: string): ProviderKeyRecord | null {
  if (providerId === 'gemini') {
    const envKey = process.env.GEMINI_API_KEY?.trim();
    if (!envKey) return null;
    const now = new Date().toISOString();
    return {
      id: 'env-gemini-api-key',
      providerId: 'gemini',
      label: 'Environment Key (GEMINI_API_KEY)',
      maskedKey: maskSecret(envKey),
      ownerType: 'Personal',
      priority: 100,
      enabled: true,
      isPreferred: false,
      connectionStatus: 'untested',
      lastTestedAt: null,
      lastSuccessAt: null,
      lastFailedAt: null,
      failureReason: null,
      expiresAt: null,
      notes: 'Read-only server environment credential injected via GEMINI_API_KEY.',
      isEnvManaged: true,
      createdAt: now,
      updatedAt: now,
    };
  }
  return null;
}

export function listProviderKeys(providerId: string): ProviderKeyRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, provider_id, label, masked_key, encrypted_secret, iv, auth_tag,
              owner_type, priority, enabled, is_preferred, connection_status,
              last_tested_at, last_success_at, last_failed_at, failure_reason,
              expires_at, notes, created_at, updated_at
       FROM provider_keys
       WHERE provider_id = ?
       ORDER BY is_preferred DESC, priority ASC, created_at ASC`
    )
    .all(providerId) as ProviderKeyRow[];

  const mapped = rows.map(mapKeyRow);
  const envKey = getEnvFallbackKeyRecord(providerId);
  if (envKey) {
    mapped.push(envKey);
  }
  return mapped;
}

export function getProviderKeyRecord(keyId: string): ProviderKeyRecord {
  if (keyId === 'env-gemini-api-key') {
    const envRec = getEnvFallbackKeyRecord('gemini');
    if (!envRec) throw new NotFoundError('Environment GEMINI_API_KEY is not configured.');
    return envRec;
  }

  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, provider_id, label, masked_key, encrypted_secret, iv, auth_tag,
              owner_type, priority, enabled, is_preferred, connection_status,
              last_tested_at, last_success_at, last_failed_at, failure_reason,
              expires_at, notes, created_at, updated_at
       FROM provider_keys WHERE id = ?`
    )
    .get(keyId) as ProviderKeyRow | undefined;

  if (!row) {
    throw new NotFoundError('Provider key not found.');
  }
  return mapKeyRow(row);
}

export function addProviderKey(input: {
  providerId: string;
  label: unknown;
  secret: unknown;
  ownerType?: unknown;
  priority?: unknown;
  isPreferred?: unknown;
  expiresAt?: unknown;
  notes?: unknown;
}): ProviderKeyRecord {
  const db = getDb();
  const provider = db
    .prepare('SELECT id FROM providers WHERE id = ?')
    .get(input.providerId);
  if (!provider) {
    throw new NotFoundError(`Provider "${input.providerId}" does not exist.`);
  }

  const label = requireNonEmptyString(input.label, 'label', 100);
  const secret = requireNonEmptyString(input.secret, 'secret', 2000);
  const ownerType =
    input.ownerType !== undefined
      ? requireEnum(input.ownerType, VALID_OWNER_TYPES, 'ownerType')
      : 'Personal';

  const priority =
    typeof input.priority === 'number' && Number.isFinite(input.priority)
      ? Math.min(Math.max(Math.round(input.priority), 1), 1000)
      : 10;

  const isPreferred = input.isPreferred === true;
  const expiresAtRaw = optionalString(input.expiresAt, 'expiresAt', 60);
  let expiresAt: string | null = null;
  if (expiresAtRaw) {
    const parsed = new Date(expiresAtRaw);
    if (Number.isNaN(parsed.getTime())) {
      throw new ValidationError('expiresAt must be a valid ISO date.');
    }
    expiresAt = parsed.toISOString();
  }
  const notes = optionalString(input.notes, 'notes', 1000);

  const encrypted = encryptSecret(secret);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    if (isPreferred) {
      db.prepare('UPDATE provider_keys SET is_preferred = 0 WHERE provider_id = ?').run(
        input.providerId
      );
    }
    db.prepare(
      `INSERT INTO provider_keys (
        id, provider_id, label, masked_key, encrypted_secret, iv, auth_tag,
        owner_type, priority, enabled, is_preferred, connection_status,
        last_tested_at, last_success_at, last_failed_at, failure_reason,
        expires_at, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'untested', NULL, NULL, NULL, NULL, ?, ?, ?, ?)`
    ).run(
      id,
      input.providerId,
      label,
      encrypted.maskedKey,
      encrypted.encryptedSecret,
      encrypted.iv,
      encrypted.authTag,
      ownerType,
      priority,
      isPreferred ? 1 : 0,
      expiresAt,
      notes,
      now,
      now
    );
  });
  tx();

  recordActivity({
    eventType: 'settings_updated',
    title: `Added API key "${label}" for ${input.providerId}`,
    details: `Owner: ${ownerType} · Priority: ${priority}`,
    entityType: 'provider_key',
    entityId: id,
    severity: 'info',
  });

  return getProviderKeyRecord(id);
}

export function updateProviderKey(
  keyId: string,
  input: {
    label?: unknown;
    secret?: unknown;
    ownerType?: unknown;
    priority?: unknown;
    enabled?: unknown;
    isPreferred?: unknown;
    expiresAt?: unknown;
    notes?: unknown;
  }
): ProviderKeyRecord {
  if (keyId === 'env-gemini-api-key') {
    throw new ValidationError(
      'Environment-managed GEMINI_API_KEY cannot be modified from the vault UI.'
    );
  }
  const existing = getProviderKeyRecord(keyId);
  const db = getDb();

  const label =
    input.label !== undefined ? requireNonEmptyString(input.label, 'label', 100) : existing.label;
  const ownerType =
    input.ownerType !== undefined
      ? requireEnum(input.ownerType, VALID_OWNER_TYPES, 'ownerType')
      : existing.ownerType;
  const priority =
    typeof input.priority === 'number' && Number.isFinite(input.priority)
      ? Math.min(Math.max(Math.round(input.priority), 1), 1000)
      : existing.priority;
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : existing.enabled;
  const isPreferred =
    typeof input.isPreferred === 'boolean' ? input.isPreferred : existing.isPreferred;
  const notes =
    input.notes !== undefined ? optionalString(input.notes, 'notes', 1000) : existing.notes;

  let expiresAt = existing.expiresAt;
  if (input.expiresAt !== undefined) {
    const raw = optionalString(input.expiresAt, 'expiresAt', 60);
    if (!raw) {
      expiresAt = null;
    } else {
      const parsed = new Date(raw);
      if (Number.isNaN(parsed.getTime())) {
        throw new ValidationError('expiresAt must be a valid ISO date.');
      }
      expiresAt = parsed.toISOString();
    }
  }

  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    if (isPreferred) {
      db.prepare('UPDATE provider_keys SET is_preferred = 0 WHERE provider_id = ?').run(
        existing.providerId
      );
    }

    if (input.secret !== undefined && typeof input.secret === 'string' && input.secret.trim()) {
      const encrypted = encryptSecret(input.secret.trim());
      db.prepare(
        `UPDATE provider_keys
         SET label = ?, masked_key = ?, encrypted_secret = ?, iv = ?, auth_tag = ?,
             owner_type = ?, priority = ?, enabled = ?, is_preferred = ?,
             connection_status = 'untested', failure_reason = NULL,
             expires_at = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        label,
        encrypted.maskedKey,
        encrypted.encryptedSecret,
        encrypted.iv,
        encrypted.authTag,
        ownerType,
        priority,
        enabled ? 1 : 0,
        isPreferred ? 1 : 0,
        expiresAt,
        notes,
        now,
        keyId
      );
    } else {
      db.prepare(
        `UPDATE provider_keys
         SET label = ?, owner_type = ?, priority = ?, enabled = ?, is_preferred = ?,
             expires_at = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        label,
        ownerType,
        priority,
        enabled ? 1 : 0,
        isPreferred ? 1 : 0,
        expiresAt,
        notes,
        now,
        keyId
      );
    }
  });
  tx();

  return getProviderKeyRecord(keyId);
}

export function deleteProviderKey(keyId: string): void {
  if (keyId === 'env-gemini-api-key') {
    throw new ValidationError('Environment-managed GEMINI_API_KEY cannot be deleted.');
  }
  const existing = getProviderKeyRecord(keyId);
  const db = getDb();
  db.prepare('DELETE FROM provider_keys WHERE id = ?').run(keyId);

  recordActivity({
    eventType: 'settings_updated',
    title: `Deleted API key "${existing.label}" from ${existing.providerId}`,
    details: null,
    entityType: 'provider_key',
    entityId: keyId,
    severity: 'warning',
  });
}

export function recordKeyHealthOutcome(input: {
  keyId: string | null;
  status: KeyConnectionStatus;
  success: boolean;
  failureReason?: string | null;
  autoDisable?: boolean;
}): void {
  if (!input.keyId || input.keyId === 'env-gemini-api-key') return;
  const db = getDb();
  const status = requireEnum(input.status, VALID_STATUSES, 'status');
  const now = new Date().toISOString();

  if (input.success) {
    db.prepare(
      `UPDATE provider_keys
       SET connection_status = ?, last_tested_at = ?, last_success_at = ?,
           failure_reason = NULL, updated_at = ?
       WHERE id = ?`
    ).run(status, now, now, now, input.keyId);
  } else {
    db.prepare(
      `UPDATE provider_keys
       SET connection_status = ?, last_tested_at = ?, last_failed_at = ?,
           failure_reason = ?, enabled = CASE WHEN ? = 1 THEN 0 ELSE enabled END,
           updated_at = ?
       WHERE id = ?`
    ).run(
      status,
      now,
      now,
      input.failureReason ?? 'Request failed',
      input.autoDisable ? 1 : 0,
      now,
      input.keyId
    );
  }
}

export function resolveActiveCredentialsForProvider(
  providerId: string,
  preferredKeyId?: string | null
): ResolvedCredential[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, provider_id, label, masked_key, encrypted_secret, iv, auth_tag,
              owner_type, priority, enabled, is_preferred, connection_status,
              last_tested_at, last_success_at, last_failed_at, failure_reason,
              expires_at, notes, created_at, updated_at
       FROM provider_keys
       WHERE provider_id = ? AND enabled = 1
       ORDER BY is_preferred DESC, priority ASC, created_at ASC`
    )
    .all(providerId) as ProviderKeyRow[];

  const nowMs = Date.now();
  const usableRows = rows.filter((r) => {
    if (r.expires_at && new Date(r.expires_at).getTime() <= nowMs) return false;
    if (r.connection_status === 'invalid' || r.connection_status === 'expired') return false;
    return true;
  });

  if (preferredKeyId) {
    usableRows.sort((a, b) => {
      if (a.id === preferredKeyId) return -1;
      if (b.id === preferredKeyId) return 1;
      return 0;
    });
  }

  const credentials: ResolvedCredential[] = [];
  for (const row of usableRows) {
    try {
      const secret = decryptSecret(row.encrypted_secret, row.iv, row.auth_tag);
      credentials.push({
        keyId: row.id,
        keyLabel: row.label,
        secret,
        isEnvManaged: false,
      });
    } catch {
      // Master secret missing or changed; skip unreadable credential rather than crashing
    }
  }

  if (providerId === 'gemini') {
    const envSecret = process.env.GEMINI_API_KEY?.trim();
    if (envSecret) {
      const envCred: ResolvedCredential = {
        keyId: 'env-gemini-api-key',
        keyLabel: 'Environment Key (GEMINI_API_KEY)',
        secret: envSecret,
        isEnvManaged: true,
      };
      if (preferredKeyId === 'env-gemini-api-key') {
        credentials.unshift(envCred);
      } else {
        credentials.push(envCred);
      }
    }
  }

  return credentials;
}

export function resolveSpecificCredential(keyId: string): ResolvedCredential {
  if (keyId === 'env-gemini-api-key') {
    const envSecret = process.env.GEMINI_API_KEY?.trim();
    if (!envSecret) {
      throw new NotFoundError('Environment GEMINI_API_KEY is not configured.');
    }
    return {
      keyId: 'env-gemini-api-key',
      keyLabel: 'Environment Key (GEMINI_API_KEY)',
      secret: envSecret,
      isEnvManaged: true,
    };
  }

  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, label, encrypted_secret, iv, auth_tag, expires_at
       FROM provider_keys WHERE id = ?`
    )
    .get(keyId) as
    | {
        id: string;
        label: string;
        encrypted_secret: string;
        iv: string;
        auth_tag: string;
        expires_at: string | null;
      }
    | undefined;

  if (!row) {
    throw new NotFoundError('Provider key not found.');
  }

  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    throw new ValidationError('This API key has expired.');
  }

  const secret = decryptSecret(row.encrypted_secret, row.iv, row.auth_tag);
  return {
    keyId: row.id,
    keyLabel: row.label,
    secret,
    isEnvManaged: false,
  };
}
