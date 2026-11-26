import type Database from 'better-sqlite3';

interface ColumnInfoRow {
  name: string;
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfoRow[];
  return cols.some((c) => c.name === column);
}

export interface MigrationRecord {
  version: number;
  name: string;
  appliedAt: string;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  if (!applied.has(1)) {
    const tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS providers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          adapter_type TEXT NOT NULL,
          auth_type TEXT NOT NULL,
          base_url TEXT NOT NULL,
          api_endpoint TEXT,
          default_model TEXT,
          is_custom INTEGER NOT NULL DEFAULT 0,
          is_local INTEGER NOT NULL DEFAULT 0,
          is_public_keyless INTEGER NOT NULL DEFAULT 0,
          supports_streaming INTEGER NOT NULL DEFAULT 1,
          supports_tool_calling INTEGER NOT NULL DEFAULT 0,
          supports_discovery INTEGER NOT NULL DEFAULT 0,
          custom_headers_json TEXT,
          request_format TEXT NOT NULL DEFAULT 'openai',
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS provider_keys (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          masked_key TEXT NOT NULL,
          encrypted_secret TEXT NOT NULL,
          iv TEXT NOT NULL,
          auth_tag TEXT NOT NULL,
          owner_type TEXT NOT NULL DEFAULT 'Personal',
          priority INTEGER NOT NULL DEFAULT 10,
          enabled INTEGER NOT NULL DEFAULT 1,
          is_preferred INTEGER NOT NULL DEFAULT 0,
          connection_status TEXT NOT NULL DEFAULT 'untested',
          last_tested_at TEXT,
          last_success_at TEXT,
          last_failed_at TEXT,
          failure_reason TEXT,
          expires_at TEXT,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS models (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
          model_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          description TEXT,
          input_modalities_json TEXT NOT NULL,
          output_modalities_json TEXT NOT NULL,
          context_length INTEGER,
          supports_streaming INTEGER NOT NULL DEFAULT 0,
          supports_tool_calling INTEGER NOT NULL DEFAULT 0,
          supports_vision INTEGER NOT NULL DEFAULT 0,
          supports_image_generation INTEGER NOT NULL DEFAULT 0,
          supports_structured_output INTEGER NOT NULL DEFAULT 0,
          supports_embeddings INTEGER NOT NULL DEFAULT 0,
          supports_reasoning INTEGER NOT NULL DEFAULT 0,
          pricing_json TEXT,
          free_tier_status TEXT NOT NULL DEFAULT 'unknown',
          is_manual INTEGER NOT NULL DEFAULT 0,
          discovered_at TEXT NOT NULL,
          verified_at TEXT,
          UNIQUE(provider_id, model_id)
        );

        CREATE TABLE IF NOT EXISTS provider_health (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
          key_id TEXT,
          status TEXT NOT NULL,
          latency_ms INTEGER,
          http_status INTEGER,
          error_message TEXT,
          checked_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS provider_usage (
          id TEXT PRIMARY KEY,
          provider_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          key_id TEXT,
          key_label TEXT,
          status TEXT NOT NULL,
          latency_ms INTEGER,
          prompt_tokens INTEGER,
          completion_tokens INTEGER,
          total_tokens INTEGER,
          tokens_reported INTEGER NOT NULL DEFAULT 0,
          cost_usd REAL,
          cost_reported INTEGER NOT NULL DEFAULT 0,
          was_fallback INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS provider_routes (
          task_type TEXT PRIMARY KEY,
          mode TEXT NOT NULL DEFAULT 'auto',
          preferred_provider_id TEXT,
          preferred_model_id TEXT,
          preferred_key_id TEXT,
          cost_preference TEXT NOT NULL DEFAULT 'balanced',
          fallback_enabled INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS omega_endpoint_catalog (
          route TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL,
          methods_json TEXT NOT NULL,
          params_schema_json TEXT NOT NULL,
          requires_auth INTEGER NOT NULL DEFAULT 0,
          capability_type TEXT NOT NULL DEFAULT 'utility',
          is_maintenance INTEGER NOT NULL DEFAULT 0,
          last_tested_at TEXT,
          last_http_status INTEGER,
          last_latency_ms INTEGER,
          health_status TEXT NOT NULL DEFAULT 'untested',
          discovered_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS omega_endpoint_tests (
          id TEXT PRIMARY KEY,
          route TEXT NOT NULL,
          method TEXT NOT NULL,
          request_params_json TEXT,
          http_status INTEGER,
          success INTEGER NOT NULL,
          latency_ms INTEGER NOT NULL,
          response_preview TEXT NOT NULL DEFAULT '',
          error_message TEXT,
          tested_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_provider_keys_provider ON provider_keys(provider_id, priority);
        CREATE INDEX IF NOT EXISTS idx_models_provider ON models(provider_id, free_tier_status);
        CREATE INDEX IF NOT EXISTS idx_provider_health_provider ON provider_health(provider_id, checked_at DESC);
        CREATE INDEX IF NOT EXISTS idx_provider_usage_provider ON provider_usage(provider_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_omega_catalog_category ON omega_endpoint_catalog(category, capability_type);
        CREATE INDEX IF NOT EXISTS idx_omega_tests_route ON omega_endpoint_tests(route, tested_at DESC);
      `);

      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(1, '001_provider_infrastructure', new Date().toISOString());
    });
    tx();
  }

  if (!applied.has(2)) {
    const tx = db.transaction(() => {
      if (!hasColumn(db, 'messages', 'provider_id')) {
        db.exec('ALTER TABLE messages ADD COLUMN provider_id TEXT;');
      }
      if (!hasColumn(db, 'messages', 'model_id')) {
        db.exec('ALTER TABLE messages ADD COLUMN model_id TEXT;');
      }
      if (!hasColumn(db, 'messages', 'key_label')) {
        db.exec('ALTER TABLE messages ADD COLUMN key_label TEXT;');
      }
      if (!hasColumn(db, 'messages', 'latency_ms')) {
        db.exec('ALTER TABLE messages ADD COLUMN latency_ms INTEGER;');
      }
      if (!hasColumn(db, 'messages', 'token_usage_json')) {
        db.exec('ALTER TABLE messages ADD COLUMN token_usage_json TEXT;');
      }
      if (!hasColumn(db, 'messages', 'fallback_events_json')) {
        db.exec('ALTER TABLE messages ADD COLUMN fallback_events_json TEXT;');
      }

      if (!hasColumn(db, 'conversations', 'routing_mode')) {
        db.exec("ALTER TABLE conversations ADD COLUMN routing_mode TEXT NOT NULL DEFAULT 'auto';");
      }
      if (!hasColumn(db, 'conversations', 'preferred_provider_id')) {
        db.exec('ALTER TABLE conversations ADD COLUMN preferred_provider_id TEXT;');
      }
      if (!hasColumn(db, 'conversations', 'preferred_model_id')) {
        db.exec('ALTER TABLE conversations ADD COLUMN preferred_model_id TEXT;');
      }
      if (!hasColumn(db, 'conversations', 'preferred_key_id')) {
        db.exec('ALTER TABLE conversations ADD COLUMN preferred_key_id TEXT;');
      }

      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(2, '002_message_and_conversation_routing_metadata', new Date().toISOString());
    });
    tx();
  }

  if (!applied.has(3)) {
    const tx = db.transaction(() => {
      const row = db
        .prepare("SELECT value_json FROM settings WHERE key = 'tools'")
        .get() as { value_json: string } | undefined;
      if (row) {
        try {
          const parsed = JSON.parse(row.value_json) as {
            requireApprovalForWrites?: boolean;
            enabledTools?: string[];
          };
          if (Array.isArray(parsed.enabledTools) && !parsed.enabledTools.includes('save_workspace_image')) {
            parsed.enabledTools.push('save_workspace_image');
            db.prepare('UPDATE settings SET value_json = ?, updated_at = ? WHERE key = ?').run(
              JSON.stringify(parsed),
              new Date().toISOString(),
              'tools'
            );
          }
        } catch {
          // Ignore malformed settings JSON
        }
      }
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(3, '003_enable_save_workspace_image_tool', new Date().toISOString());
    });
    tx();
  }

  if (!applied.has(4)) {
    const tx = db.transaction(() => {
      if (!hasColumn(db, 'provider_health', 'verification_status')) {
        db.exec('ALTER TABLE provider_health ADD COLUMN verification_status TEXT;');
      }
      if (!hasColumn(db, 'provider_health', 'verified_model_id')) {
        db.exec('ALTER TABLE provider_health ADD COLUMN verified_model_id TEXT;');
      }
      if (!hasColumn(db, 'omega_endpoint_catalog', 'last_response_type')) {
        db.exec('ALTER TABLE omega_endpoint_catalog ADD COLUMN last_response_type TEXT;');
      }
      if (!hasColumn(db, 'omega_endpoint_tests', 'response_type')) {
        db.exec('ALTER TABLE omega_endpoint_tests ADD COLUMN response_type TEXT;');
      }

      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(4, '004_v021_verification_and_omega_metadata', new Date().toISOString());
    });
    tx();
  }
}

export function listAppliedMigrations(db: Database.Database): MigrationRecord[] {
  const rows = db
    .prepare('SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: number; name: string; applied_at: string }>;
  return rows.map((r) => ({
    version: r.version,
    name: r.name,
    appliedAt: r.applied_at,
  }));
}
