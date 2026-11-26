import type { AtlasSettings } from '../../shared/types.ts';
import { DEFAULT_SETTINGS, getDb } from '../db/database.ts';
import { ValidationError } from '../utils/errors.ts';
import { optionalBoolean, optionalString, requireEnum } from '../utils/validation.ts';
import { recordActivity } from './activityService.ts';

interface SettingRow {
  key: string;
  value_json: string;
  updated_at: string;
}

const VALID_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
] as const;

const VALID_THINKING = ['LOW', 'MEDIUM', 'HIGH'] as const;
const VALID_AGENTS = ['core', 'research', 'coding', 'system'] as const;
const VALID_DENSITY = ['comfortable', 'compact'] as const;

export function getSettings(): AtlasSettings {
  const db = getDb();
  const rows = db.prepare('SELECT key, value_json, updated_at FROM settings').all() as SettingRow[];
  const merged: AtlasSettings = structuredClone(DEFAULT_SETTINGS);

  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.value_json);
      if (row.key === 'appearance' && parsed && typeof parsed === 'object') {
        merged.appearance = { ...merged.appearance, ...parsed };
      } else if (row.key === 'ai' && parsed && typeof parsed === 'object') {
        merged.ai = { ...merged.ai, ...parsed };
      } else if (row.key === 'agents' && parsed && typeof parsed === 'object') {
        merged.agents = { ...merged.agents, ...parsed };
      } else if (row.key === 'tools' && parsed && typeof parsed === 'object') {
        merged.tools = { ...merged.tools, ...parsed };
      } else if (row.key === 'profile' && parsed && typeof parsed === 'object') {
        merged.profile = { ...merged.profile, ...parsed };
      } else if (row.key === 'localAgent' && parsed && typeof parsed === 'object') {
        merged.localAgent = { ...merged.localAgent, ...parsed };
      }
    } catch {
      // Ignore malformed rows and fall back to defaults
    }
  }

  return merged;
}

export function updateSettings(patch: Partial<AtlasSettings>): AtlasSettings {
  if (!patch || typeof patch !== 'object') {
    throw new ValidationError('Settings payload must be an object.');
  }

  const current = getSettings();
  const next: AtlasSettings = structuredClone(current);

  if (patch.appearance) {
    next.appearance = {
      density: patch.appearance.density
        ? requireEnum(patch.appearance.density, VALID_DENSITY, 'appearance.density')
        : current.appearance.density,
      showOperationMode: optionalBoolean(
        patch.appearance.showOperationMode,
        current.appearance.showOperationMode,
        'appearance.showOperationMode'
      ),
      codeLineNumbers: optionalBoolean(
        patch.appearance.codeLineNumbers,
        current.appearance.codeLineNumbers,
        'appearance.codeLineNumbers'
      ),
    };
  }

  if (patch.ai) {
    const sysInst =
      patch.ai.systemInstruction !== undefined
        ? optionalString(patch.ai.systemInstruction, 'ai.systemInstruction', 12000) ?? ''
        : current.ai.systemInstruction;

    next.ai = {
      model: patch.ai.model
        ? requireEnum(patch.ai.model, VALID_MODELS, 'ai.model')
        : current.ai.model,
      thinkingLevel: patch.ai.thinkingLevel
        ? requireEnum(patch.ai.thinkingLevel, VALID_THINKING, 'ai.thinkingLevel')
        : current.ai.thinkingLevel,
      systemInstruction: sysInst,
      streamResponses: optionalBoolean(
        patch.ai.streamResponses,
        current.ai.streamResponses,
        'ai.streamResponses'
      ),
      includeMemoryContext: optionalBoolean(
        patch.ai.includeMemoryContext,
        current.ai.includeMemoryContext,
        'ai.includeMemoryContext'
      ),
    };
  }

  if (patch.agents) {
    next.agents = {
      defaultAgentId: patch.agents.defaultAgentId
        ? requireEnum(patch.agents.defaultAgentId, VALID_AGENTS, 'agents.defaultAgentId')
        : current.agents.defaultAgentId,
    };
  }

  if (patch.tools) {
    let enabledTools = current.tools.enabledTools;
    if (patch.tools.enabledTools !== undefined) {
      if (!Array.isArray(patch.tools.enabledTools)) {
        throw new ValidationError('tools.enabledTools must be an array of tool names.');
      }
      enabledTools = patch.tools.enabledTools.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0
      );
    }

    next.tools = {
      requireApprovalForWrites: optionalBoolean(
        patch.tools.requireApprovalForWrites,
        current.tools.requireApprovalForWrites,
        'tools.requireApprovalForWrites'
      ),
      enabledTools,
    };
  }

  if (patch.profile) {
    next.profile = {
      name:
        patch.profile.name !== undefined
          ? optionalString(patch.profile.name, 'profile.name', 80) || 'Operator'
          : current.profile.name,
      role:
        patch.profile.role !== undefined
          ? optionalString(patch.profile.role, 'profile.role', 80) || 'Workspace Owner'
          : current.profile.role,
      timezone:
        patch.profile.timezone !== undefined
          ? optionalString(patch.profile.timezone, 'profile.timezone', 80) || 'UTC'
          : current.profile.timezone,
    };
  }

  if (patch.localAgent) {
    const endpointUrl =
      patch.localAgent.endpointUrl !== undefined
        ? optionalString(patch.localAgent.endpointUrl, 'localAgent.endpointUrl', 300) ||
          current.localAgent.endpointUrl
        : current.localAgent.endpointUrl;

    if (!/^wss?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)?$/i.test(endpointUrl)) {
      throw new ValidationError(
        'Local Agent endpoint URL must use ws:// or wss:// bound to localhost or 127.0.0.1.'
      );
    }

    next.localAgent = {
      endpointUrl,
      protocolVersion: current.localAgent.protocolVersion,
      autoReconnect: optionalBoolean(
        patch.localAgent.autoReconnect,
        current.localAgent.autoReconnect,
        'localAgent.autoReconnect'
      ),
    };
  }

  const db = getDb();
  const now = new Date().toISOString();
  const upsert = db.prepare(
    `INSERT INTO settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  );

  const tx = db.transaction(() => {
    for (const [key, value] of Object.entries(next)) {
      upsert.run(key, JSON.stringify(value), now);
    }
  });
  tx();

  recordActivity({
    eventType: 'settings_updated',
    title: 'Updated ATLAS settings',
    details: `Model: ${next.ai.model}, Default agent: ${next.agents.defaultAgentId}`,
    entityType: 'settings',
    entityId: 'global',
    severity: 'info',
  });

  return next;
}
