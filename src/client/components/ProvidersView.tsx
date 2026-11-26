import {
  Activity,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppView,
  CostPreference,
  KeyOwnerType,
  ModelRecord,
  OmegaEndpointRecord,
  OmegaEndpointTestResult,
  OmegaImageGenerationResult,
  ProviderDefinition,
  ProviderHealthEntry,
  ProviderKeyRecord,
  ProviderOverviewSummary,
  ProviderRouteConfig,
  ProviderUsageSummary,
  ProviderVerificationResult,
  ProviderVerificationStatus,
  RouteDecisionPreview,
  RoutingTaskType,
  ToolExecutionRecord,
  VaultActivationResult,
  VaultVerificationResult,
} from '../../shared/types';
import { api } from '../api/client';

type ProvidersTab = 'providers' | 'models' | 'omega' | 'routing' | 'telemetry';

const HEALTH_COLORS: Record<string, string> = {
  healthy: 'text-[#35C98A]',
  operational: 'text-[#35C98A]',
  connected: 'text-[#35C98A]',
  auth_successful: 'text-[#648BFF]',
  model_verified: 'text-[#648BFF]',
  configured: 'text-[#648BFF]',
  registered: 'text-[#858FA3]',
  credentials_missing: 'text-[#F0B45C]',
  degraded: 'text-[#F0B45C]',
  rate_limited: 'text-[#F0B45C]',
  untested: 'text-[#858FA3]',
  unconfigured: 'text-[#858FA3]',
  unavailable: 'text-[#EF6461]',
  configuration_error: 'text-[#EF6461]',
  invalid: 'text-[#EF6461]',
  permission_denied: 'text-[#EF6461]',
  expired: 'text-[#EF6461]',
  error: 'text-[#EF6461]',
};

const VERIFICATION_LABELS: Record<ProviderVerificationStatus, string> = {
  registered: 'Registered',
  credentials_missing: 'Credentials missing',
  configured: 'Configured',
  auth_successful: 'Authentication successful',
  model_verified: 'Model verified',
  operational: 'Operational',
  rate_limited: 'Rate limited',
  unavailable: 'Unavailable',
  configuration_error: 'Configuration error',
};

export function ProvidersView({
  onDataMutated,
  onNavigate,
}: {
  onDataMutated: () => void;
  onNavigate: (view: AppView) => void;
}) {
  const [tab, setTab] = useState<ProvidersTab>('providers');
  const [overview, setOverview] = useState<ProviderOverviewSummary | null>(null);
  const [providers, setProviders] = useState<ProviderDefinition[]>([]);
  const [models, setModels] = useState<ModelRecord[]>([]);
  const [routes, setRoutes] = useState<ProviderRouteConfig[]>([]);
  const [healthHistory, setHealthHistory] = useState<ProviderHealthEntry[]>([]);
  const [usageSummary, setUsageSummary] = useState<ProviderUsageSummary[]>([]);
  const [omegaCatalog, setOmegaCatalog] = useState<OmegaEndpointRecord[]>([]);
  const [omegaTests, setOmegaTests] = useState<OmegaEndpointTestResult[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Providers & Key Vault filters + expansion + Verification & Vault activation
  const [providerFilter, setProviderFilter] = useState<
    'all' | 'priority' | 'configured' | 'local' | 'keyless' | 'custom'
  >('all');
  const [providerSearch, setProviderSearch] = useState('');
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>('gemini');
  const [vaultActivation, setVaultActivation] = useState<VaultActivationResult | null>(null);
  const [vaultSecretCopied, setVaultSecretCopied] = useState(false);
  const [vaultVerifyResult, setVaultVerifyResult] = useState<VaultVerificationResult | null>(null);
  const [verificationResults, setVerificationResults] = useState<
    Record<string, ProviderVerificationResult>
  >({});
  const [keysByProvider, setKeysByProvider] = useState<Record<string, ProviderKeyRecord[]>>({});
  const [addingKeyFor, setAddingKeyFor] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState<{
    label: string;
    secret: string;
    ownerType: KeyOwnerType;
    priority: number;
    isPreferred: boolean;
    expiresAt: string;
    notes: string;
  }>({
    label: '',
    secret: '',
    ownerType: 'Personal',
    priority: 10,
    isPreferred: true,
    expiresAt: '',
    notes: '',
  });
  const [editingKey, setEditingKey] = useState<{
    providerId: string;
    keyId: string;
    label: string;
    secret: string;
    priority: number;
    ownerType: KeyOwnerType;
  } | null>(null);

  // Custom Provider Modal
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState({
    name: '',
    baseUrl: '',
    apiEndpoint: '/chat/completions',
    authType: 'bearer' as ProviderDefinition['authType'],
    apiKey: '',
    defaultModel: '',
    requestFormat: 'openai' as 'openai' | 'anthropic' | 'gemini',
    supportsStreaming: true,
    supportsDiscovery: true,
    isLocal: false,
    customHeadersText: '',
  });

  // Model Catalogue filters & manual modal
  const [modelProviderFilter, setModelProviderFilter] = useState('all');
  const [modelCapFilter, setModelCapFilter] = useState('all');
  const [modelFreeOnly, setModelFreeOnly] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [manualModelOpen, setManualModelOpen] = useState(false);
  const [manualModelDraft, setManualModelDraft] = useState({
    providerId: 'openrouter',
    modelId: '',
    displayName: '',
    description: '',
    contextLength: '',
    supportsStreaming: true,
    supportsToolCalling: true,
    supportsVision: false,
    supportsImageGeneration: false,
    supportsReasoning: false,
    freeTierStatus: 'unknown' as ModelRecord['freeTierStatus'],
  });

  // OmegaTech Image Studio & Explorer
  const [imgPrompt, setImgPrompt] = useState('');
  const [imgRatio, setImgRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [imgResult, setImgResult] = useState<OmegaImageGenerationResult | null>(null);
  const [imgSavePath, setImgSavePath] = useState('images/omega-render.png');
  const [imgSaveExecution, setImgSaveExecution] = useState<ToolExecutionRecord | null>(null);
  const [omegaSearch, setOmegaSearch] = useState('');
  const [omegaCapFilter, setOmegaCapFilter] = useState('all');
  const [selectedOmegaRoute, setSelectedOmegaRoute] = useState<OmegaEndpointRecord | null>(null);
  const [omegaParamJson, setOmegaParamJson] = useState('{\n  "message": "Reply with OK"\n}');
  const [omegaMethod, setOmegaMethod] = useState<'GET' | 'POST'>('POST');
  const [lastOmegaTest, setLastOmegaTest] = useState<OmegaEndpointTestResult | null>(null);
  const [coreOmegaResults, setCoreOmegaResults] = useState<OmegaEndpointTestResult[] | null>(null);

  // Routing preview simulator
  const [previewTask, setPreviewTask] = useState<RoutingTaskType>('general');
  const [previewReqTools, setPreviewReqTools] = useState(false);
  const [previewResult, setPreviewResult] = useState<RouteDecisionPreview | null>(null);

  const flashBanner = (msg: string) => {
    setBannerMsg(msg);
    setTimeout(() => setBannerMsg(null), 3500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, modList, routeList, healthList, usageList, catalog, tests] = await Promise.all([
        api.getProviderOverview(),
        api.listModels(),
        api.listRoutes(),
        api.listProviderHealth({ limit: 60 }),
        api.listProviderUsage(),
        api.listOmegaCatalog(),
        api.listOmegaTests(undefined, 30),
      ]);
      setOverview(ov.overview);
      setProviders(ov.providers);
      setModels(modList);
      setRoutes(routeList);
      setHealthHistory(healthList);
      setUsageSummary(usageList);
      setOmegaCatalog(catalog);
      setOmegaTests(tests);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load provider infrastructure.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadProviderKeys = useCallback(async (providerId: string) => {
    try {
      const keys = await api.listProviderKeys(providerId);
      setKeysByProvider((prev) => ({ ...prev, [providerId]: keys }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load provider keys.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (expandedProviderId) {
      void loadProviderKeys(expandedProviderId);
    }
  }, [expandedProviderId, loadProviderKeys]);

  const filteredProviders = useMemo(() => {
    const q = providerSearch.trim().toLowerCase();
    return providers.filter((p) => {
      if (providerFilter === 'priority' && !p.isPriority) {
        return false;
      } else if (providerFilter === 'configured') {
        const isConf =
          p.isPublicKeyless ||
          p.isLocal ||
          (p.enabledKeyCount ?? 0) > 0 ||
          Boolean(p.hasEnvKey);
        if (!isConf) return false;
      } else if (providerFilter === 'local' && !p.isLocal) {
        return false;
      } else if (providerFilter === 'keyless' && !p.isPublicKeyless) {
        return false;
      } else if (providerFilter === 'custom' && !p.isCustom) {
        return false;
      }
      if (q && !p.name.toLowerCase().includes(q) && !p.id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [providers, providerFilter, providerSearch]);

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    return models.filter((m) => {
      if (modelProviderFilter !== 'all' && m.providerId !== modelProviderFilter) return false;
      if (modelFreeOnly && m.freeTierStatus !== 'free') return false;
      if (modelCapFilter === 'streaming' && !m.supportsStreaming) return false;
      if (modelCapFilter === 'tool_calling' && !m.supportsToolCalling) return false;
      if (modelCapFilter === 'vision' && !m.supportsVision) return false;
      if (modelCapFilter === 'image_generation' && !m.supportsImageGeneration) return false;
      if (modelCapFilter === 'reasoning' && !m.supportsReasoning) return false;
      if (
        q &&
        !m.modelId.toLowerCase().includes(q) &&
        !m.displayName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [models, modelProviderFilter, modelFreeOnly, modelCapFilter, modelSearch]);

  const filteredOmegaCatalog = useMemo(() => {
    const q = omegaSearch.trim().toLowerCase();
    return omegaCatalog.filter((ep) => {
      if (omegaCapFilter !== 'all' && ep.capabilityType !== omegaCapFilter) return false;
      if (
        q &&
        !ep.route.toLowerCase().includes(q) &&
        !ep.name.toLowerCase().includes(q) &&
        !ep.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [omegaCatalog, omegaCapFilter, omegaSearch]);

  const handleToggleProvider = async (p: ProviderDefinition) => {
    setBusyKey(`prov-toggle-${p.id}`);
    setError(null);
    try {
      await api.updateProvider(p.id, { enabled: !p.enabled });
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle provider.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleActivateVault = async () => {
    setBusyKey('vault-activate');
    setError(null);
    try {
      const res = await api.activateVault();
      setVaultActivation(res);
      setVaultSecretCopied(false);
      await loadAll();
      onDataMutated();
      flashBanner('ATLAS Vault activated. Copy and store your one-time master secret now.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vault activation failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyVault = async () => {
    setBusyKey('vault-verify');
    setError(null);
    try {
      const res = await api.verifyVault();
      setVaultVerifyResult(res);
      await loadAll();
      flashBanner(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Vault verification failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyProvider = async (providerId: string) => {
    setBusyKey(`prov-verify-${providerId}`);
    setError(null);
    try {
      const res = await api.verifyProvider(providerId);
      setVerificationResults((prev) => ({ ...prev, [providerId]: res }));
      flashBanner(`${res.providerName}: ${VERIFICATION_LABELS[res.verificationStatus]} — ${res.message}`);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Provider verification failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyPriorityProviders = async () => {
    setBusyKey('verify-priority');
    setError(null);
    try {
      const res = await api.verifyPriorityProviders();
      const map: Record<string, ProviderVerificationResult> = {};
      for (const item of res.results) {
        map[item.providerId] = item;
      }
      setVerificationResults((prev) => ({ ...prev, ...map }));
      const operationalCount = res.results.filter((r) => r.operational).length;
      flashBanner(
        `Verified ${res.results.length} priority providers: ${operationalCount} operational.`
      );
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Priority provider verification failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleVerifyCoreOmega = async () => {
    setBusyKey('omega-verify-core');
    setError(null);
    try {
      const res = await api.verifyCoreOmegaEndpoints();
      setCoreOmegaResults(res.results);
      const okCount = res.results.filter((r) => r.success).length;
      flashBanner(`Verified 4 core OmegaTech endpoints (${okCount}/4 succeeded).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Core OmegaTech verification failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestKeyless = async (providerId: string) => {
    setBusyKey(`prov-test-${providerId}`);
    setError(null);
    try {
      const res = await api.testProviderConnection(providerId);
      flashBanner(`${providerId}: ${res.message} (${res.latencyMs}ms)`);
      await loadAll();
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDiscoverProvider = async (providerId: string) => {
    setBusyKey(`prov-disc-${providerId}`);
    setError(null);
    try {
      const res = await api.discoverProviderModels(providerId);
      flashBanner(`Synced ${res.discoveredCount} models for ${providerId}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model discovery failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDiscoverAll = async () => {
    setBusyKey('discover-all');
    setError(null);
    try {
      const res = await api.discoverAllModels();
      flashBanner(
        `Refreshed ${res.refreshedProviders.length} providers (${res.totalModelsDiscovered} models synced).`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk model discovery failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddKey = async (e: React.FormEvent, providerId: string) => {
    e.preventDefault();
    setBusyKey(`add-key-${providerId}`);
    setError(null);
    try {
      await api.addProviderKey(providerId, {
        label: keyDraft.label,
        secret: keyDraft.secret,
        ownerType: keyDraft.ownerType,
        priority: keyDraft.priority,
        isPreferred: keyDraft.isPreferred,
        expiresAt: keyDraft.expiresAt || null,
        notes: keyDraft.notes || null,
      });
      setAddingKeyFor(null);
      setKeyDraft({
        label: '',
        secret: '',
        ownerType: 'Personal',
        priority: 10,
        isPreferred: false,
        expiresAt: '',
        notes: '',
      });
      await Promise.all([loadProviderKeys(providerId), loadAll()]);
      onDataMutated();
      flashBanner('API key encrypted and stored in the Multi-Key Vault.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to store API key.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestKey = async (providerId: string, keyId: string) => {
    setBusyKey(`test-key-${keyId}`);
    setError(null);
    try {
      const res = await api.testProviderKey(providerId, keyId);
      flashBanner(res.message);
      await Promise.all([loadProviderKeys(providerId), loadAll()]);
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Key connection test failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveKeyEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingKey) return;
    setBusyKey(`edit-key-${editingKey.keyId}`);
    setError(null);
    try {
      await api.updateProviderKey(editingKey.providerId, editingKey.keyId, {
        label: editingKey.label,
        ownerType: editingKey.ownerType,
        priority: editingKey.priority,
        ...(editingKey.secret.trim() ? { secret: editingKey.secret.trim() } : {}),
      });
      const pid = editingKey.providerId;
      setEditingKey(null);
      await Promise.all([loadProviderKeys(pid), loadAll()]);
      flashBanner('Key configuration updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update key.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateCustomProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('create-custom');
    setError(null);
    try {
      let customHeaders: Record<string, string> | undefined;
      if (customDraft.customHeadersText.trim()) {
        customHeaders = JSON.parse(customDraft.customHeadersText) as Record<string, string>;
      }
      const created = await api.createCustomProvider({
        name: customDraft.name,
        baseUrl: customDraft.baseUrl,
        apiEndpoint: customDraft.apiEndpoint,
        authType: customDraft.authType,
        apiKey: customDraft.apiKey || undefined,
        defaultModel: customDraft.defaultModel || undefined,
        requestFormat: customDraft.requestFormat,
        supportsStreaming: customDraft.supportsStreaming,
        supportsDiscovery: customDraft.supportsDiscovery,
        isLocal: customDraft.isLocal,
        customHeaders,
      });
      setCustomModalOpen(false);
      setCustomDraft({
        name: '',
        baseUrl: '',
        apiEndpoint: '/chat/completions',
        authType: 'bearer',
        apiKey: '',
        defaultModel: '',
        requestFormat: 'openai',
        supportsStreaming: true,
        supportsDiscovery: true,
        isLocal: false,
        customHeadersText: '',
      });
      setExpandedProviderId(created.id);
      await loadAll();
      onDataMutated();
      flashBanner(`Registered custom provider "${created.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register custom provider.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegisterManualModel = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('manual-model');
    setError(null);
    try {
      await api.registerManualModel({
        providerId: manualModelDraft.providerId,
        modelId: manualModelDraft.modelId,
        displayName: manualModelDraft.displayName || undefined,
        description: manualModelDraft.description || undefined,
        contextLength: manualModelDraft.contextLength
          ? Number(manualModelDraft.contextLength)
          : null,
        supportsStreaming: manualModelDraft.supportsStreaming,
        supportsToolCalling: manualModelDraft.supportsToolCalling,
        supportsVision: manualModelDraft.supportsVision,
        supportsImageGeneration: manualModelDraft.supportsImageGeneration,
        supportsReasoning: manualModelDraft.supportsReasoning,
        freeTierStatus: manualModelDraft.freeTierStatus,
      });
      setManualModelOpen(false);
      setManualModelDraft({ ...manualModelDraft, modelId: '', displayName: '', description: '' });
      await loadAll();
      flashBanner('Manual model registered in catalogue.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register model.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleGenerateOmegaImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imgPrompt.trim()) return;
    setBusyKey('omega-image');
    setError(null);
    setImgSaveExecution(null);
    try {
      const res = await api.generateOmegaImage({ prompt: imgPrompt, ratio: imgRatio });
      setImgResult(res);
      setImgSavePath(`images/omega-${Date.now()}.png`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OmegaTech image generation failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleQueueSaveOmegaImage = async () => {
    if (!imgResult) return;
    setBusyKey('omega-save-image');
    setError(null);
    try {
      const record = await api.saveOmegaImageToWorkspace({
        imageUrl: imgResult.imageUrl,
        path: imgSavePath,
      });
      setImgSaveExecution(record);
      onDataMutated();
      flashBanner('Queued workspace image save for explicit operator approval.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue workspace image save.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectOmegaEndpoint = (ep: OmegaEndpointRecord) => {
    setSelectedOmegaRoute(ep);
    const defaultMethod = ep.methods.includes('POST') ? 'POST' : ep.methods[0] || 'GET';
    setOmegaMethod(defaultMethod === 'GET' ? 'GET' : 'POST');
    const defaults: Record<string, unknown> = {};
    for (const p of ep.params) {
      if (p.defaultValue !== undefined) defaults[p.name] = p.defaultValue;
      else if (p.required) defaults[p.name] = p.name.toLowerCase().includes('message') ? 'Reply with OK' : '';
    }
    setOmegaParamJson(JSON.stringify(defaults, null, 2));
  };

  const handleRunOmegaTest = async () => {
    if (!selectedOmegaRoute) return;
    setBusyKey('omega-test');
    setError(null);
    try {
      const params = omegaParamJson.trim()
        ? (JSON.parse(omegaParamJson) as Record<string, unknown>)
        : {};
      const result = await api.testOmegaEndpoint({
        route: selectedOmegaRoute.route,
        method: omegaMethod,
        params,
      });
      setLastOmegaTest(result);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Endpoint test failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateRoute = async (
    taskType: RoutingTaskType,
    patch: Partial<ProviderRouteConfig>
  ) => {
    setBusyKey(`route-${taskType}`);
    setError(null);
    try {
      await api.updateRoute(taskType, patch);
      await loadAll();
      flashBanner(`Updated routing policy for "${taskType}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update route.');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreviewRoute = async () => {
    setBusyKey('preview-route');
    setError(null);
    try {
      const res = await api.previewRoute({
        taskType: previewTask,
        requiresTools: previewReqTools,
      });
      setPreviewResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to preview route.');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-xl border border-[#1E2634] bg-[#11151D]" />
        <div className="h-80 animate-pulse rounded-xl border border-[#1E2634] bg-[#11151D]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#E8ECF4]">
            AI Providers &amp; Key Vault
          </h1>
          <p className="mt-1 text-sm text-[#858FA3]">
            Multi-provider adapter registry, AES-256-GCM encrypted key vault, OmegaTech public API
            explorer, and automatic fallback routing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={busyKey === 'discover-all'}
            onClick={() => void handleDiscoverAll()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1E2634] bg-[#11151D] px-3.5 py-2 text-xs font-medium text-[#E8ECF4] hover:bg-[#171D27] disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[#858FA3] ${busyKey === 'discover-all' ? 'animate-spin' : ''}`}
            />
            <span>Discover Models</span>
          </button>
          <button
            type="button"
            onClick={() => setCustomModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Custom Provider</span>
          </button>
        </div>
      </div>

      {/* Vault Activation & Status Bar */}
      {overview && (
        <div className="space-y-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              {overview.vaultStatus.configured ? (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#35C98A]" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#F0B45C]" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2 font-semibold text-[#E8ECF4]">
                  <span>
                    {overview.vaultStatus.configured
                      ? 'Credential Vault Active (AES-256-GCM)'
                      : 'Credential Vault Not Activated (ATLAS_VAULT_SECRET Missing)'}
                  </span>
                  <span aria-hidden="true" className="text-[#858FA3]">
                    ·
                  </span>
                  <span className="font-mono text-[11px] font-normal text-[#858FA3]">
                    Source: {overview.vaultStatus.source}
                  </span>
                  {overview.vaultStatus.lastVerifiedAt && (
                    <>
                      <span aria-hidden="true" className="text-[#858FA3]">
                        ·
                      </span>
                      <span className="font-mono text-[11px] font-normal text-[#35C98A] tabular-nums">
                        Verified {new Date(overview.vaultStatus.lastVerifiedAt).toLocaleTimeString()}
                      </span>
                    </>
                  )}
                </div>
                <p className="mt-0.5 text-[#858FA3]">
                  {overview.vaultStatus.message} Losing ATLAS_VAULT_SECRET makes encrypted API keys
                  in SQLite unrecoverable.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!overview.vaultStatus.configured ? (
                <button
                  type="button"
                  disabled={busyKey === 'vault-activate'}
                  onClick={() => void handleActivateVault()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-3.5 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50 whitespace-nowrap"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>{busyKey === 'vault-activate' ? 'Generating...' : 'Activate Vault'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyKey === 'vault-verify'}
                  onClick={() => void handleVerifyVault()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2634] bg-[#171D27] px-3 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF] disabled:opacity-50 whitespace-nowrap"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#35C98A]" />
                  <span>
                    {busyKey === 'vault-verify' ? 'Verifying...' : 'Verify Encryption'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {vaultVerifyResult && (
            <div
              className={`rounded-lg border px-3 py-2 font-mono text-[11px] ${
                vaultVerifyResult.ok
                  ? 'border-[#35C98A]/40 bg-[#090B10] text-[#35C98A]'
                  : 'border-[#EF6461]/40 bg-[#090B10] text-[#EF6461]'
              }`}
            >
              {vaultVerifyResult.message} (Checked {vaultVerifyResult.storedKeysChecked} keys ·{' '}
              {new Date(vaultVerifyResult.verifiedAt).toLocaleTimeString()})
            </div>
          )}

          {/* One-Time Master Secret Backup Panel */}
          {vaultActivation?.secretOnce && (
            <div className="space-y-3 rounded-lg border border-[#F0B45C]/50 bg-[#090B10] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#F0B45C]">
                  One-Time Master Secret Generated — Back Up Now
                </span>
                <span className="font-mono text-[11px] text-[#858FA3]">
                  {vaultActivation.persistedToEnvFile
                    ? `Saved to ${vaultActivation.envFilePath}`
                    : 'Stored in server process environment only'}
                </span>
              </div>
              <p className="text-[#B8C1D4]">{vaultActivation.warning}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded border border-[#1E2634] bg-[#11151D] px-3 py-2 font-mono text-xs text-[#E8ECF4]">
                  ATLAS_VAULT_SECRET="{vaultActivation.secretOnce}"
                </code>
                <button
                  type="button"
                  onClick={() => {
                    if (vaultActivation.secretOnce) {
                      void navigator.clipboard.writeText(vaultActivation.secretOnce);
                      setVaultSecretCopied(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2634] bg-[#171D27] px-3 py-2 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF]"
                >
                  {vaultSecretCopied ? (
                    <Check className="h-3.5 w-3.5 text-[#35C98A]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{vaultSecretCopied ? 'Copied' : 'Copy Secret'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVaultActivation(null)}
                  className="rounded-lg bg-[#648BFF] px-3 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
                >
                  Done (Hide Secret)
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* KPI Strip */}
      {overview && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
            <div className="text-xs text-[#858FA3]">Configured Providers</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#E8ECF4] tabular-nums">
              {overview.configuredProviders} / {overview.totalProviders}
            </div>
            <div className="mt-0.5 text-xs text-[#858FA3]">Registry active</div>
          </div>
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
            <div className="text-xs text-[#858FA3]">Healthy / Connected</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#35C98A] tabular-nums">
              {overview.connectedProviders}
            </div>
            <div className="mt-0.5 font-mono text-xs text-[#858FA3] tabular-nums">
              {overview.unavailableProviders} degraded/unavailable
            </div>
          </div>
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
            <div className="text-xs text-[#858FA3]">Multi-Key Vault</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#648BFF] tabular-nums">
              {overview.enabledKeys} / {overview.totalKeys}
            </div>
            <div className="mt-0.5 text-xs text-[#858FA3]">
              {overview.vaultStatus.configured ? 'AES-256-GCM active' : 'Env / Keyless active'}
            </div>
          </div>
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
            <div className="text-xs text-[#858FA3]">Model Catalogue</div>
            <div className="mt-1.5 font-mono text-2xl font-semibold text-[#E8ECF4] tabular-nums">
              {overview.availableModels}
            </div>
            <div className="mt-0.5 font-mono text-xs text-[#35C98A] tabular-nums">
              {overview.freeModels} verified free
            </div>
          </div>
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
            <div className="text-xs text-[#858FA3]">Default Route</div>
            <div className="mt-1.5 truncate font-mono text-sm font-semibold text-[#E8ECF4]">
              {overview.defaultProviderId || 'Auto'}
            </div>
            <div className="mt-1 truncate font-mono text-xs text-[#858FA3]">
              {overview.defaultModelId || 'Dynamic'}
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#1E2634] bg-[#11151D] p-1.5">
        {[
          { id: 'providers' as const, label: 'Providers & Key Vault', icon: KeyRound },
          { id: 'models' as const, label: 'Model Catalogue', icon: Layers },
          { id: 'omega' as const, label: 'OmegaTech & Image Studio', icon: Globe },
          { id: 'routing' as const, label: 'Routing & Fallback', icon: Route },
          { id: 'telemetry' as const, label: 'Health & Usage', icon: Activity },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active ? 'bg-[#171D27] text-[#E8ECF4]' : 'text-[#858FA3] hover:text-[#E8ECF4]'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#648BFF]' : 'text-[#858FA3]'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#EF6461]/40 bg-[#11151D] px-4 py-3 text-xs text-[#EF6461]">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="hover:underline">
            Dismiss
          </button>
        </div>
      )}

      {bannerMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-[#35C98A]/40 bg-[#11151D] px-4 py-3 text-xs text-[#35C98A]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{bannerMsg}</span>
        </div>
      )}

      {/* TAB 1: PROVIDERS & KEY VAULT */}
      {tab === 'providers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'All Providers'],
                  ['priority', 'Priority (8)'],
                  ['configured', 'Configured'],
                  ['keyless', 'Public Keyless'],
                  ['local', 'Local Inference'],
                  ['custom', 'Custom Endpoints'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setProviderFilter(id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    providerFilter === id
                      ? 'bg-[#171D27] text-[#E8ECF4]'
                      : 'text-[#858FA3] hover:text-[#E8ECF4]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyKey === 'verify-priority'}
                onClick={() => void handleVerifyPriorityProviders()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2634] bg-[#171D27] px-3 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF] disabled:opacity-50 whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#35C98A]" />
                <span>
                  {busyKey === 'verify-priority' ? 'Verifying 8...' : 'Verify Priority Providers'}
                </span>
              </button>

              <div className="relative min-w-[200px]">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#858FA3]" />
                <input
                  type="text"
                  value={providerSearch}
                  onChange={(e) => setProviderSearch(e.target.value)}
                  placeholder="Search providers..."
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] py-1.5 pr-3 pl-8 text-xs text-[#E8ECF4] placeholder-[#858FA3]"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {filteredProviders.map((p) => {
              const expanded = expandedProviderId === p.id;
              const keys = keysByProvider[p.id] ?? [];
              const vStatus: ProviderVerificationStatus = p.verificationStatus ?? 'registered';
              const vResult = verificationResults[p.id];
              const needsConfig = vStatus === 'credentials_missing';

              return (
                <div
                  key={p.id}
                  className="overflow-hidden rounded-xl border border-[#1E2634] bg-[#11151D]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <button
                      type="button"
                      onClick={() => setExpandedProviderId(expanded ? null : p.id)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      {expanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-[#648BFF]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-[#858FA3]" />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-sm font-semibold text-[#E8ECF4]">
                            {p.name}
                          </span>
                          {p.isPriority && (
                            <>
                              <span aria-hidden="true" className="text-[#858FA3]">
                                ·
                              </span>
                              <span className="font-mono text-[11px] text-[#648BFF]">Priority</span>
                            </>
                          )}
                          <span aria-hidden="true" className="text-[#858FA3]">
                            ·
                          </span>
                          <span
                            className={`font-mono text-xs ${HEALTH_COLORS[vStatus] ?? 'text-[#858FA3]'}`}
                          >
                            {VERIFICATION_LABELS[vStatus]}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#858FA3]">
                          <span className="max-w-md truncate">{p.baseUrl}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {p.isPublicKeyless
                              ? 'Keyless public API'
                              : p.isLocal
                                ? 'Local inference host'
                                : `${p.enabledKeyCount ?? 0} active keys`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{p.modelCount ?? 0} models</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {needsConfig ? (
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedProviderId(p.id);
                            setAddingKeyFor(p.id);
                          }}
                          className="rounded-lg border border-[#F0B45C]/50 bg-[#F0B45C]/10 px-3 py-1.5 text-xs font-semibold text-[#F0B45C] hover:bg-[#F0B45C]/20 whitespace-nowrap"
                        >
                          Configure
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyKey === `prov-verify-${p.id}`}
                          onClick={() => void handleVerifyProvider(p.id)}
                          className="rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF] disabled:opacity-50 whitespace-nowrap"
                        >
                          {busyKey === `prov-verify-${p.id}` ? 'Verifying...' : 'Verify'}
                        </button>
                      )}

                      {(p.isPublicKeyless || p.isLocal || p.hasEnvKey) && (
                        <button
                          type="button"
                          disabled={busyKey === `prov-test-${p.id}`}
                          onClick={() => void handleTestKeyless(p.id)}
                          className="rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF] disabled:opacity-50 whitespace-nowrap"
                        >
                          {busyKey === `prov-test-${p.id}` ? 'Testing...' : 'Ping'}
                        </button>
                      )}
                      {p.supportsDiscovery && (
                        <button
                          type="button"
                          disabled={busyKey === `prov-disc-${p.id}`}
                          onClick={() => void handleDiscoverProvider(p.id)}
                          className="rounded-lg border border-[#1E2634] bg-[#171D27] px-2.5 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF] disabled:opacity-50 whitespace-nowrap"
                        >
                          {busyKey === `prov-disc-${p.id}` ? 'Syncing...' : 'Sync Models'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggleProvider(p)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                          p.enabled
                            ? 'border-[#35C98A]/40 bg-[#35C98A]/10 text-[#35C98A]'
                            : 'border-[#1E2634] bg-[#090B10] text-[#858FA3]'
                        }`}
                      >
                        {p.enabled ? 'Enabled' : 'Disabled'}
                      </button>
                      {p.isCustom && (
                        <button
                          type="button"
                          onClick={() => {
                            void api.deleteCustomProvider(p.id).then(() => loadAll());
                          }}
                          className="rounded-lg border border-[#1E2634] bg-[#090B10] p-1.5 text-[#858FA3] hover:text-[#EF6461]"
                          aria-label={`Delete ${p.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {vResult && (
                    <div className="border-t border-[#1E2634] bg-[#090B10] px-4 py-2 font-mono text-[11px] text-[#B8C1D4]">
                      <span className={HEALTH_COLORS[vResult.verificationStatus]}>
                        {VERIFICATION_LABELS[vResult.verificationStatus]}
                      </span>
                      {' · '}
                      <span>Auth: {vResult.authOk ? 'OK' : 'Failed'}</span>
                      {' · '}
                      <span>Model: {vResult.verifiedModelId || 'None'}</span>
                      {' · '}
                      <span className="tabular-nums">
                        {vResult.httpStatus ? `HTTP ${vResult.httpStatus} · ` : ''}
                        {vResult.latencyMs}ms
                      </span>
                      {' · '}
                      <span className="text-[#858FA3]">{vResult.message}</span>
                    </div>
                  )}

                  {/* Expanded Multi-Key Vault Drawer */}
                  {expanded && (
                    <div className="space-y-4 border-t border-[#1E2634] bg-[#0D1017] p-4">
                      {p.setupInstructions && (
                        <div className="rounded-lg border border-[#1E2634] bg-[#11151D] px-3.5 py-2.5 text-xs text-[#B8C1D4]">
                          <span className="font-semibold text-[#E8ECF4]">Local Setup Guide: </span>
                          <span className="font-mono text-[11px]">{p.setupInstructions}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-[#858FA3]">
                          <span className="font-semibold text-[#E8ECF4]">Credentials &amp; Config</span>
                          {' · '}
                          <span>
                            Auth: <span className="font-mono">{p.authType}</span>
                          </span>
                          {' · '}
                          <span>
                            Default model:{' '}
                            <span className="font-mono text-[#E8ECF4]">
                              {p.defaultModel || 'None'}
                            </span>
                          </span>
                        </div>

                        {p.authType !== 'keyless' && (
                          <button
                            type="button"
                            onClick={() => setAddingKeyFor(addingKeyFor === p.id ? null : p.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-3 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Add API Key</span>
                          </button>
                        )}
                      </div>

                      {addingKeyFor === p.id && (
                        <form
                          onSubmit={(e) => void handleAddKey(e, p.id)}
                          className="space-y-3 rounded-lg border border-[#1E2634] bg-[#11151D] p-4"
                        >
                          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                            <div>
                              <label className="mb-1 block text-xs text-[#858FA3]">Key Label</label>
                              <input
                                type="text"
                                required
                                placeholder="e.g. Primary Personal Key"
                                value={keyDraft.label}
                                onChange={(e) =>
                                  setKeyDraft({ ...keyDraft, label: e.target.value })
                                }
                                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
                              />
                            </div>
                            <div className="md:col-span-2">
                              <label className="mb-1 block text-xs text-[#858FA3]">
                                API Key Secret{' '}
                                {p.id === 'cloudflare' && '(Format: ACCOUNT_ID::API_TOKEN)'}
                              </label>
                              <input
                                type="password"
                                required
                                autoComplete="off"
                                placeholder="Paste secret key (encrypted server-side with AES-256-GCM)"
                                value={keyDraft.secret}
                                onChange={(e) =>
                                  setKeyDraft({ ...keyDraft, secret: e.target.value })
                                }
                                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 font-mono text-xs text-[#E8ECF4]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
                            <div>
                              <label className="mb-1 block text-xs text-[#858FA3]">Owner Type</label>
                              <select
                                value={keyDraft.ownerType}
                                onChange={(e) =>
                                  setKeyDraft({
                                    ...keyDraft,
                                    ownerType: e.target.value as KeyOwnerType,
                                  })
                                }
                                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#E8ECF4]"
                              >
                                <option value="Personal">Personal</option>
                                <option value="Collaborator">Collaborator</option>
                                <option value="Organization">Organization</option>
                                <option value="Temporary">Temporary</option>
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-xs text-[#858FA3]">
                                Priority (1 = highest)
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={1000}
                                value={keyDraft.priority}
                                onChange={(e) =>
                                  setKeyDraft({
                                    ...keyDraft,
                                    priority: Number(e.target.value) || 10,
                                  })
                                }
                                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#E8ECF4]"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs text-[#858FA3]">
                                Expiration (optional)
                              </label>
                              <input
                                type="date"
                                value={keyDraft.expiresAt}
                                onChange={(e) =>
                                  setKeyDraft({ ...keyDraft, expiresAt: e.target.value })
                                }
                                className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#E8ECF4]"
                              />
                            </div>
                            <label className="flex items-end gap-2 pb-1.5 text-xs text-[#E8ECF4]">
                              <input
                                type="checkbox"
                                checked={keyDraft.isPreferred}
                                onChange={(e) =>
                                  setKeyDraft({ ...keyDraft, isPreferred: e.target.checked })
                                }
                                className="h-4 w-4 accent-[#648BFF]"
                              />
                              <span>Preferred primary key</span>
                            </label>
                          </div>

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setAddingKeyFor(null)}
                              className="rounded-lg border border-[#1E2634] bg-[#171D27] px-3 py-1.5 text-xs text-[#E8ECF4]"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={busyKey === `add-key-${p.id}`}
                              className="rounded-lg bg-[#648BFF] px-4 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
                            >
                              {busyKey === `add-key-${p.id}` ? 'Encrypting...' : 'Encrypt & Store Key'}
                            </button>
                          </div>
                        </form>
                      )}

                      {keys.length === 0 ? (
                        <div className="rounded-lg border border-[#1E2634] bg-[#11151D] px-4 py-4 text-xs text-[#858FA3]">
                          {p.isPublicKeyless
                            ? 'Public keyless provider — no API key required.'
                            : p.isLocal
                              ? `Local provider targeting ${p.baseUrl}. API key is optional.`
                              : 'No API keys stored for this provider yet.'}
                        </div>
                      ) : (
                        <div className="divide-y divide-[#1E2634] rounded-lg border border-[#1E2634] bg-[#11151D]">
                          {keys.map((k) => (
                            <div
                              key={k.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-[#E8ECF4]">{k.label}</span>
                                  {k.isPreferred && (
                                    <span className="inline-flex items-center gap-1 text-[#F0B45C]">
                                      <Star className="h-3 w-3 fill-current" />
                                      Preferred
                                    </span>
                                  )}
                                  {k.isEnvManaged && (
                                    <span className="font-mono text-[11px] text-[#648BFF]">
                                      Env Read-Only
                                    </span>
                                  )}
                                  <span aria-hidden="true" className="text-[#858FA3]">
                                    ·
                                  </span>
                                  <span className="font-mono text-[#858FA3]">{k.maskedKey}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#858FA3]">
                                  <span>{k.ownerType}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="tabular-nums">Priority {k.priority}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className={HEALTH_COLORS[k.connectionStatus]}>
                                    {k.connectionStatus}
                                  </span>
                                  {k.failureReason && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-[#EF6461]">{k.failureReason}</span>
                                    </>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyKey === `test-key-${k.id}`}
                                  onClick={() => void handleTestKey(p.id, k.id)}
                                  className="rounded border border-[#1E2634] bg-[#171D27] px-2.5 py-1 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF]"
                                >
                                  {busyKey === `test-key-${k.id}` ? 'Testing...' : 'Test'}
                                </button>
                                {!k.isEnvManaged && (
                                  <>
                                    {!k.isPreferred && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void api
                                            .updateProviderKey(p.id, k.id, { isPreferred: true })
                                            .then(() => loadProviderKeys(p.id))
                                        }
                                        className="rounded border border-[#1E2634] bg-[#171D27] px-2 py-1 text-xs text-[#858FA3] hover:text-[#E8ECF4]"
                                      >
                                        Prefer
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void api
                                          .updateProviderKey(p.id, k.id, { enabled: !k.enabled })
                                          .then(() => Promise.all([loadProviderKeys(p.id), loadAll()]))
                                      }
                                      className="rounded border border-[#1E2634] bg-[#171D27] px-2 py-1 text-xs text-[#858FA3] hover:text-[#E8ECF4]"
                                    >
                                      {k.enabled ? 'Disable' : 'Enable'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingKey({
                                          providerId: p.id,
                                          keyId: k.id,
                                          label: k.label,
                                          secret: '',
                                          priority: k.priority,
                                          ownerType: k.ownerType,
                                        })
                                      }
                                      className="rounded border border-[#1E2634] bg-[#171D27] px-2 py-1 text-xs text-[#858FA3] hover:text-[#E8ECF4]"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void api
                                          .deleteProviderKey(p.id, k.id)
                                          .then(() => Promise.all([loadProviderKeys(p.id), loadAll()]))
                                      }
                                      className="rounded border border-[#1E2634] bg-[#171D27] p-1 text-[#858FA3] hover:text-[#EF6461]"
                                      aria-label={`Delete key ${k.label}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: MODEL CATALOGUE */}
      {tab === 'models' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={modelProviderFilter}
                onChange={(e) => setModelProviderFilter(e.target.value)}
                className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
              >
                <option value="all">All Providers</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <select
                value={modelCapFilter}
                onChange={(e) => setModelCapFilter(e.target.value)}
                className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
              >
                <option value="all">All Capabilities</option>
                <option value="streaming">Streaming</option>
                <option value="tool_calling">Tool Calling</option>
                <option value="vision">Vision</option>
                <option value="image_generation">Image Generation</option>
                <option value="reasoning">Reasoning</option>
              </select>

              <label className="flex items-center gap-2 px-2 text-xs text-[#E8ECF4]">
                <input
                  type="checkbox"
                  checked={modelFreeOnly}
                  onChange={(e) => setModelFreeOnly(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#35C98A]"
                />
                <span>Verified Free Only</span>
              </label>

              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#858FA3]" />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Search models..."
                  className="rounded-lg border border-[#1E2634] bg-[#090B10] py-1.5 pr-3 pl-8 text-xs text-[#E8ECF4]"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setManualModelOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-3.5 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Register Manual Model</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#1E2634] bg-[#11151D]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2634] bg-[#0D1017] text-[#858FA3]">
                <tr>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Provider</th>
                  <th className="px-4 py-3 font-medium">Capabilities</th>
                  <th className="px-4 py-3 font-medium">Context</th>
                  <th className="px-4 py-3 font-medium">Tier / Pricing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {filteredModels.slice(0, 150).map((m) => (
                  <tr key={m.id} className="hover:bg-[#171D27]/50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-[#E8ECF4]">{m.displayName}</div>
                      <div className="font-mono text-[11px] text-[#858FA3]">{m.modelId}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[#B8C1D4]">{m.providerId}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#858FA3]">
                      {[
                        m.supportsStreaming && 'stream',
                        m.supportsToolCalling && 'tools',
                        m.supportsVision && 'vision',
                        m.supportsImageGeneration && 'image-gen',
                        m.supportsReasoning && 'reasoning',
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'text'}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#B8C1D4]">
                      {m.contextLength ? m.contextLength.toLocaleString() : 'Unknown'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-mono ${
                          m.freeTierStatus === 'free'
                            ? 'text-[#35C98A]'
                            : m.freeTierStatus === 'freemium'
                              ? 'text-[#648BFF]'
                              : m.freeTierStatus === 'paid'
                                ? 'text-[#F0B45C]'
                                : 'text-[#858FA3]'
                        }`}
                      >
                        {m.freeTierStatus}
                      </span>
                      {m.pricing?.promptPerMillionUsd !== null &&
                        m.pricing?.promptPerMillionUsd !== undefined && (
                          <div className="font-mono text-[11px] text-[#858FA3] tabular-nums">
                            ${m.pricing.promptPerMillionUsd}/M in · $
                            {m.pricing.completionPerMillionUsd ?? '?'}/M out
                          </div>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: OMEGATECH PUBLIC API & IMAGE STUDIO */}
      {tab === 'omega' && (
        <div className="space-y-6">
          {/* Image Studio */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <form
              onSubmit={(e) => void handleGenerateOmegaImage(e)}
              className="space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-[#8D7BFF]" />
                  <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                    OmegaTech Image Studio
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#35C98A]">
                  /api/ai/Ai-gen-image · flux_dev · Keyless
                </span>
              </div>

              <div>
                <label className="mb-1 block text-xs text-[#858FA3]">Image Prompt</label>
                <textarea
                  rows={3}
                  required
                  value={imgPrompt}
                  onChange={(e) => setImgPrompt(e.target.value)}
                  placeholder="Describe the image to generate..."
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-sm text-[#E8ECF4]"
                />
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <label className="mb-1 block text-xs text-[#858FA3]">Aspect Ratio</label>
                  <select
                    value={imgRatio}
                    onChange={(e) =>
                      setImgRatio(e.target.value as '1:1' | '16:9' | '9:16' | '4:3' | '3:4')
                    }
                    className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-xs text-[#E8ECF4]"
                  >
                    <option value="1:1">1:1 (Square)</option>
                    <option value="16:9">16:9 (Widescreen)</option>
                    <option value="9:16">9:16 (Portrait)</option>
                    <option value="4:3">4:3 (Landscape)</option>
                    <option value="3:4">3:4 (Vertical)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={busyKey === 'omega-image'}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>{busyKey === 'omega-image' ? 'Generating...' : 'Generate Image'}</span>
                </button>
              </div>
            </form>

            {/* Generated Image Output & Approval-Gated Workspace Save */}
            <div className="flex flex-col justify-between rounded-xl border border-[#1E2634] bg-[#11151D] p-5">
              {imgResult ? (
                <div className="space-y-3">
                  <img
                    src={imgResult.imageUrl}
                    alt={imgResult.prompt}
                    className="max-h-64 w-full rounded-lg border border-[#1E2634] bg-[#090B10] object-contain"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#858FA3]">
                    <span>
                      {imgResult.model} · {imgResult.ratio} · {imgResult.latencyMs}ms
                    </span>
                    {imgResult.bytes && (
                      <span className="tabular-nums">
                        {Math.round(imgResult.bytes / 1024)} KB
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={imgSavePath}
                      onChange={(e) => setImgSavePath(e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 font-mono text-xs text-[#E8ECF4]"
                    />
                    <button
                      type="button"
                      disabled={busyKey === 'omega-save-image'}
                      onClick={() => void handleQueueSaveOmegaImage()}
                      className="rounded-lg border border-[#F0B45C]/60 bg-[#F0B45C]/15 px-3 py-1.5 text-xs font-semibold text-[#F0B45C] hover:bg-[#F0B45C]/25"
                    >
                      Save to Workspace (Requires Approval)
                    </button>
                  </div>

                  {imgSaveExecution && (
                    <div className="flex items-center justify-between rounded-lg border border-[#F0B45C]/40 bg-[#090B10] px-3 py-2 text-xs text-[#F0B45C]">
                      <span>
                        Approval queued ({imgSaveExecution.status}) for{' '}
                        <span className="font-mono">{String(imgSaveExecution.input.path)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('tools')}
                        className="font-semibold underline"
                      >
                        Review in Tools
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center text-xs text-[#858FA3]">
                  <ImageIcon className="mb-2 h-6 w-6 text-[#858FA3]" />
                  <p>Generated OmegaTech images render here with approval-gated workspace saving.</p>
                </div>
              )}
            </div>
          </div>

          {/* Core 4 Endpoint Reliability Matrix */}
          <div className="rounded-xl border border-[#1E2634] bg-[#11151D] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                  OmegaTech Endpoint Reliability Audit
                </h2>
                <p className="text-xs text-[#858FA3]">
                  Live sequential verification of /api/ai/Gpt-4-mini, /api/ai/chatday,
                  /api/ai/gpt-4o-mini, and /api/ai/Ai-gen-image.
                </p>
              </div>
              <button
                type="button"
                disabled={busyKey === 'omega-verify-core'}
                onClick={() => void handleVerifyCoreOmega()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#648BFF] px-3.5 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50 whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {busyKey === 'omega-verify-core'
                    ? 'Verifying 4 Endpoints...'
                    : 'Verify 4 Core Endpoints'}
                </span>
              </button>
            </div>

            {coreOmegaResults && (
              <div className="overflow-x-auto rounded-lg border border-[#1E2634] bg-[#090B10]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#1E2634] text-[#858FA3]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Endpoint</th>
                      <th className="px-3 py-2 font-medium">HTTP</th>
                      <th className="px-3 py-2 font-medium">Latency</th>
                      <th className="px-3 py-2 font-medium">Response Type</th>
                      <th className="px-3 py-2 font-medium">Outcome</th>
                      <th className="px-3 py-2 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634] font-mono text-[11px]">
                    {coreOmegaResults.map((r) => (
                      <tr key={r.id}>
                        <td className="px-3 py-2 text-[#E8ECF4]">{r.route}</td>
                        <td className="px-3 py-2 tabular-nums text-[#B8C1D4]">
                          {r.httpStatus ?? 'ERR'}
                        </td>
                        <td className="px-3 py-2 tabular-nums text-[#B8C1D4]">{r.latencyMs}ms</td>
                        <td className="px-3 py-2 text-[#858FA3]">
                          {r.responseType ?? 'unknown'}
                        </td>
                        <td className="px-3 py-2">
                          <span className={r.success ? 'text-[#35C98A]' : 'text-[#EF6461]'}>
                            {r.success ? 'Success' : r.errorMessage || 'Failed'}
                          </span>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-[#858FA3]">
                          {new Date(r.testedAt).toLocaleTimeString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* OpenAPI Endpoint Explorer & Details Panel */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="space-y-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-4 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                    OmegaTech OpenAPI Endpoint Catalog ({omegaCatalog.length})
                  </h2>
                  <p className="text-xs text-[#858FA3]">
                    Live discovery from api.omegatech.app/openapi.json
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'omega-refresh'}
                  onClick={() => {
                    setBusyKey('omega-refresh');
                    void api
                      .refreshOmegaCatalog()
                      .then((res) => {
                        flashBanner(`Discovered ${res.totalDiscovered} OmegaTech endpoints.`);
                        return loadAll();
                      })
                      .catch((err) =>
                        setError(err instanceof Error ? err.message : 'Discovery failed.')
                      )
                      .finally(() => setBusyKey(null));
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2634] bg-[#171D27] px-3 py-1.5 text-xs font-medium text-[#E8ECF4] hover:border-[#648BFF]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{busyKey === 'omega-refresh' ? 'Refreshing...' : 'Refresh Catalog'}</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  value={omegaCapFilter}
                  onChange={(e) => setOmegaCapFilter(e.target.value)}
                  className="rounded-lg border border-[#1E2634] bg-[#090B10] px-2.5 py-1.5 text-xs text-[#E8ECF4]"
                >
                  <option value="all">All Capabilities</option>
                  <option value="chat">AI Chat (Text)</option>
                  <option value="image_generation">Image Generation (Separate)</option>
                  <option value="media">Media</option>
                  <option value="search">Search</option>
                  <option value="utility">Utility</option>
                </select>
                <input
                  type="text"
                  value={omegaSearch}
                  onChange={(e) => setOmegaSearch(e.target.value)}
                  placeholder="Filter routes..."
                  className="min-w-[200px] flex-1 rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
                />
              </div>

              <div className="max-h-96 overflow-y-auto divide-y divide-[#1E2634] rounded-lg border border-[#1E2634] bg-[#090B10]">
                {filteredOmegaCatalog.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#858FA3]">
                    Click "Refresh Catalog" to fetch the live OmegaTech OpenAPI directory.
                  </div>
                ) : (
                  filteredOmegaCatalog.slice(0, 120).map((ep) => (
                    <button
                      key={ep.route}
                      type="button"
                      onClick={() => handleSelectOmegaEndpoint(ep)}
                      className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-[#171D27]/70 ${
                        selectedOmegaRoute?.route === ep.route ? 'bg-[#171D27]' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#E8ECF4]">
                            {ep.route}
                          </span>
                          <span className="font-mono text-[11px] text-[#858FA3]">
                            {ep.capabilityType}
                          </span>
                          {ep.isMaintenance && (
                            <span className="text-[11px] text-[#F0B45C]">maintenance</span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-[#858FA3]">{ep.description}</div>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px]">
                        <div className={HEALTH_COLORS[ep.healthStatus]}>{ep.healthStatus}</div>
                        {ep.lastHttpStatus && (
                          <div className="text-[#858FA3] tabular-nums">
                            HTTP {ep.lastHttpStatus}
                            {ep.lastLatencyMs ? ` · ${ep.lastLatencyMs}ms` : ''}
                          </div>
                        )}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Endpoint Details Panel & Live Tester */}
            <div className="space-y-3 rounded-xl border border-[#1E2634] bg-[#11151D] p-4">
              <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                Endpoint Details &amp; Live Tester
              </h2>
              {selectedOmegaRoute ? (
                <div className="space-y-3 text-xs">
                  <div className="space-y-1 rounded-lg border border-[#1E2634] bg-[#090B10] p-2.5">
                    <div className="font-mono font-semibold text-[#E8ECF4]">
                      {selectedOmegaRoute.methods.join(' / ')} {selectedOmegaRoute.route}
                    </div>
                    <div className="text-[11px] text-[#858FA3]">
                      {selectedOmegaRoute.description || selectedOmegaRoute.category}
                    </div>
                    {selectedOmegaRoute.lastTestedAt && (
                      <div className="font-mono text-[11px] text-[#B8C1D4] tabular-nums">
                        Last: HTTP {selectedOmegaRoute.lastHttpStatus ?? 'ERR'} ·{' '}
                        {selectedOmegaRoute.lastLatencyMs ?? '?'}ms ·{' '}
                        {selectedOmegaRoute.lastResponseType ?? 'unknown'}
                      </div>
                    )}
                  </div>

                  {/* Request Schema Table */}
                  <div className="space-y-1.5 rounded-lg border border-[#1E2634] bg-[#090B10] p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#E8ECF4]">Request Schema</span>
                      {selectedOmegaRoute.verifiedRequestExample && (
                        <button
                          type="button"
                          onClick={() =>
                            setOmegaParamJson(
                              JSON.stringify(selectedOmegaRoute.verifiedRequestExample, null, 2)
                            )
                          }
                          className="font-mono text-[11px] text-[#648BFF] hover:underline"
                        >
                          Load Verified Example
                        </button>
                      )}
                    </div>
                    {selectedOmegaRoute.params.length === 0 ? (
                      <div className="text-[11px] text-[#858FA3]">
                        No OpenAPI parameters declared; use verified JSON example below.
                      </div>
                    ) : (
                      <div className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                        {selectedOmegaRoute.params.map((prm) => (
                          <div key={prm.name} className="text-[#B8C1D4]">
                            <span className="text-[#E8ECF4]">{prm.name}</span>{' '}
                            <span className="text-[#858FA3]">
                              ({prm.type}
                              {prm.required ? ', required' : ', optional'}
                              {prm.enumValues ? `, enum: ${prm.enumValues.join('|')}` : ''})
                            </span>
                            {prm.description ? (
                              <span className="text-[#858FA3]"> — {prm.description}</span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Response Schema Summary */}
                  {selectedOmegaRoute.responseSchemaSummary && (
                    <div className="rounded-lg border border-[#1E2634] bg-[#090B10] p-2.5 text-[11px]">
                      <div className="font-semibold text-[#E8ECF4]">Response Schema</div>
                      <div className="mt-1 font-mono text-[#B8C1D4]">
                        {selectedOmegaRoute.responseSchemaSummary}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <select
                      value={omegaMethod}
                      onChange={(e) => setOmegaMethod(e.target.value as 'GET' | 'POST')}
                      className="rounded-lg border border-[#1E2634] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-[#E8ECF4]"
                    >
                      <option value="POST">POST</option>
                      <option value="GET">GET</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyKey === 'omega-test'}
                      onClick={() => void handleRunOmegaTest()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#648BFF] px-3 py-1.5 font-semibold text-[#090B10] hover:bg-[#7A9CFF] disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      <span>{busyKey === 'omega-test' ? 'Testing...' : 'Execute Live Test'}</span>
                    </button>
                  </div>
                  <div>
                    <label className="mb-1 block text-[#858FA3]">Request Body / Query JSON</label>
                    <textarea
                      rows={5}
                      value={omegaParamJson}
                      onChange={(e) => setOmegaParamJson(e.target.value)}
                      className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] p-2 font-mono text-[11px] text-[#E8ECF4]"
                    />
                  </div>
                  {lastOmegaTest && (
                    <div className="space-y-1.5 rounded-lg border border-[#1E2634] bg-[#090B10] p-3 font-mono text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={lastOmegaTest.success ? 'text-[#35C98A]' : 'text-[#EF6461]'}
                        >
                          {lastOmegaTest.success ? 'SUCCESS' : 'FAILED'} · HTTP{' '}
                          {lastOmegaTest.httpStatus ?? 'ERR'}
                        </span>
                        <span className="text-[#858FA3] tabular-nums">
                          {lastOmegaTest.latencyMs}ms · {lastOmegaTest.responseType ?? 'unknown'}
                        </span>
                      </div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[#B8C1D4]">
                        {lastOmegaTest.responsePreview}
                      </pre>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[#858FA3]">
                  Select any endpoint from the catalog on the left to inspect its request/response
                  schema and execute a live test.
                </p>
              )}

              {omegaTests.length > 0 && (
                <div className="border-t border-[#1E2634] pt-3">
                  <div className="mb-2 text-xs font-medium text-[#858FA3]">Recent Tests</div>
                  <div className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px]">
                    {omegaTests.slice(0, 8).map((t) => (
                      <div
                        key={t.id}
                        className="flex items-center justify-between gap-2 text-[#B8C1D4]"
                      >
                        <span className="truncate">{t.route}</span>
                        <span
                          className={`shrink-0 tabular-nums ${
                            t.success ? 'text-[#35C98A]' : 'text-[#EF6461]'
                          }`}
                        >
                          {t.httpStatus ?? 'ERR'} · {t.latencyMs}ms
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ROUTING & FALLBACK */}
      {tab === 'routing' && (
        <div className="space-y-6">
          {/* Provider Routing Diagnostics Panel */}
          <div className="space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                  Provider Routing Diagnostics Panel
                </h2>
                <p className="text-xs text-[#858FA3]">
                  Inspect requested task, required capabilities, eligible candidates, excluded
                  providers with reasons, and the final selection decision.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={previewTask}
                  onChange={(e) => setPreviewTask(e.target.value as RoutingTaskType)}
                  className="rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-1.5 text-xs text-[#E8ECF4]"
                >
                  {routes.map((r) => (
                    <option key={r.taskType} value={r.taskType}>
                      {r.taskType}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 text-xs text-[#E8ECF4]">
                  <input
                    type="checkbox"
                    checked={previewReqTools}
                    onChange={(e) => setPreviewReqTools(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#648BFF]"
                  />
                  <span>Require Tool Calling</span>
                </label>
                <button
                  type="button"
                  onClick={() => void handlePreviewRoute()}
                  className="rounded-lg bg-[#648BFF] px-3.5 py-1.5 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
                >
                  Run Diagnostics
                </button>
              </div>
            </div>

            {previewResult && (
              <div className="space-y-3 rounded-lg border border-[#1E2634] bg-[#090B10] p-4 text-xs">
                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#B8C1D4]">
                  <span>Task: {previewResult.requestedTaskType}</span>
                  <span aria-hidden="true">·</span>
                  <span>Mode: {previewResult.mode}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Required: {(previewResult.requiredCapabilities || []).join(', ') || 'text'}
                  </span>
                </div>

                {previewResult.selected ? (
                  <div className="space-y-1">
                    <div>
                      <span className="font-semibold text-[#35C98A]">Selected:</span>{' '}
                      <span className="font-mono text-[#E8ECF4]">
                        {previewResult.selected.providerName} · {previewResult.selected.modelId}
                      </span>{' '}
                      <span className="text-[#858FA3]">
                        ({previewResult.selected.keyLabel || 'Keyless'} ·{' '}
                        {previewResult.selected.supportsStreaming ? 'streaming' : 'non-streaming'}
                        {' · '}
                        {previewResult.selected.supportsToolCalling ? 'tools' : 'no-tools'})
                      </span>
                    </div>
                    {previewResult.selectionReason && (
                      <div className="text-[11px] text-[#858FA3]">
                        Reason: {previewResult.selectionReason}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-[#EF6461]">{previewResult.unavailableReason}</div>
                )}

                {previewResult.candidateProviders && previewResult.candidateProviders.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-[#E8ECF4]">
                      Eligible Candidate Chain ({previewResult.candidateProviders.length})
                    </div>
                    <div className="space-y-1 font-mono text-[11px] text-[#B8C1D4]">
                      {previewResult.candidateProviders.map((c, idx) => (
                        <div key={`${c.providerId}-${c.modelId}-${idx}`}>
                          {idx + 1}. {c.providerName} ({c.modelId}) ·{' '}
                          {c.keyLabel || 'Keyless'} · {c.verificationStatus} ·{' '}
                          {c.supportsStreaming ? 'stream' : 'non-stream'} ·{' '}
                          {c.supportsToolCalling ? 'tools' : 'text-only'} ·{' '}
                          <span className="text-[#858FA3]">{c.reason}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {previewResult.excludedProviders && previewResult.excludedProviders.length > 0 && (
                  <div>
                    <div className="mb-1 text-[11px] font-semibold text-[#858FA3]">
                      Excluded Providers ({previewResult.excludedProviders.length})
                    </div>
                    <div className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px] text-[#858FA3]">
                      {previewResult.excludedProviders.map((ex) => (
                        <div key={ex.providerId}>
                          <span className="text-[#B8C1D4]">{ex.providerName}</span>: {ex.reason}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Task Routing Policies Table */}
          <div className="overflow-x-auto rounded-xl border border-[#1E2634] bg-[#11151D]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2634] bg-[#0D1017] text-[#858FA3]">
                <tr>
                  <th className="px-4 py-3 font-medium">Task Type</th>
                  <th className="px-4 py-3 font-medium">Mode</th>
                  <th className="px-4 py-3 font-medium">Preferred Provider</th>
                  <th className="px-4 py-3 font-medium">Cost Strategy</th>
                  <th className="px-4 py-3 font-medium">Fallback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {routes.map((r) => (
                  <tr key={r.taskType}>
                    <td className="px-4 py-3 font-mono font-semibold text-[#E8ECF4]">
                      {r.taskType}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={r.mode}
                        onChange={(e) =>
                          void handleUpdateRoute(r.taskType, {
                            mode: e.target.value as 'auto' | 'manual',
                          })
                        }
                        className="rounded border border-[#1E2634] bg-[#090B10] px-2 py-1 text-xs text-[#E8ECF4]"
                      >
                        <option value="auto">Auto</option>
                        <option value="manual">Manual</option>
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={r.preferredProviderId ?? ''}
                        onChange={(e) =>
                          void handleUpdateRoute(r.taskType, {
                            preferredProviderId: e.target.value || null,
                          })
                        }
                        className="rounded border border-[#1E2634] bg-[#090B10] px-2 py-1 text-xs text-[#E8ECF4]"
                      >
                        <option value="">Automatic selection</option>
                        {providers
                          .filter((p) => p.enabled)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={r.costPreference}
                        onChange={(e) =>
                          void handleUpdateRoute(r.taskType, {
                            costPreference: e.target.value as CostPreference,
                          })
                        }
                        className="rounded border border-[#1E2634] bg-[#090B10] px-2 py-1 text-xs text-[#E8ECF4]"
                      >
                        <option value="free_first">Free first</option>
                        <option value="balanced">Balanced</option>
                        <option value="quality_first">Quality first</option>
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={r.fallbackEnabled}
                        onChange={(e) =>
                          void handleUpdateRoute(r.taskType, {
                            fallbackEnabled: e.target.checked,
                          })
                        }
                        className="h-4 w-4 accent-[#648BFF]"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: HEALTH & USAGE TELEMETRY */}
      {tab === 'telemetry' && (
        <div className="space-y-6">
          <div className="overflow-x-auto rounded-xl border border-[#1E2634] bg-[#11151D]">
            <div className="border-b border-[#1E2634] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                Provider Usage &amp; Latency (Reported Metrics Only)
              </h2>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2634] bg-[#0D1017] text-[#858FA3]">
                <tr>
                  <th className="px-4 py-3 font-medium">Provider</th>
                  <th className="px-4 py-3 font-medium">Requests</th>
                  <th className="px-4 py-3 font-medium">Success / Fail / 429</th>
                  <th className="px-4 py-3 font-medium">Fallbacks</th>
                  <th className="px-4 py-3 font-medium">Avg Latency</th>
                  <th className="px-4 py-3 font-medium">Tokens Reported</th>
                  <th className="px-4 py-3 font-medium">Cost Reported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {usageSummary.filter((u) => u.requestCount > 0).length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-[#858FA3]">
                      No inference requests logged yet. Start a conversation to populate live
                      provider telemetry.
                    </td>
                  </tr>
                ) : (
                  usageSummary
                    .filter((u) => u.requestCount > 0)
                    .map((u) => (
                      <tr key={u.providerId}>
                        <td className="px-4 py-3 font-medium text-[#E8ECF4]">
                          {u.providerName}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#E8ECF4]">
                          {u.requestCount}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          <span className="text-[#35C98A]">{u.successCount}</span>
                          {' / '}
                          <span className="text-[#EF6461]">{u.failureCount}</span>
                          {' / '}
                          <span className="text-[#F0B45C]">{u.rateLimitCount}</span>
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#B8C1D4]">
                          {u.fallbackCount}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#B8C1D4]">
                          {u.avgLatencyMs !== null ? `${u.avgLatencyMs}ms` : 'Unknown'}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#B8C1D4]">
                          {u.totalTokensReported !== null
                            ? u.totalTokensReported.toLocaleString()
                            : 'Not reported'}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-[#B8C1D4]">
                          {u.totalCostUsdReported !== null
                            ? `$${u.totalCostUsdReported.toFixed(4)}`
                            : 'Not reported'}
                        </td>
                      </tr>
                    ))
                )}
              </tbody>
            </table>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#1E2634] bg-[#11151D]">
            <div className="border-b border-[#1E2634] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-[#E8ECF4]">
                Recent Health Checks &amp; Failover Events
              </h2>
            </div>
            {healthHistory.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-[#858FA3]">
                No health check records yet.
              </div>
            ) : (
              <div className="divide-y divide-[#1E2634] max-h-80 overflow-y-auto">
                {healthHistory.map((h) => (
                  <div
                    key={h.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[#E8ECF4]">
                        {h.providerId}
                      </span>
                      {' · '}
                      <span className={`font-mono ${HEALTH_COLORS[h.status]}`}>{h.status}</span>
                      {h.httpStatus && (
                        <span className="font-mono text-[#858FA3]"> · HTTP {h.httpStatus}</span>
                      )}
                      {h.errorMessage && (
                        <div className="mt-0.5 truncate text-[#EF6461]">{h.errorMessage}</div>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-[#858FA3] tabular-nums">
                      {h.latencyMs !== null ? `${h.latencyMs}ms · ` : ''}
                      {new Date(h.checkedAt).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* EDIT KEY MODAL */}
      {editingKey && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setEditingKey(null)}
        >
          <form
            onSubmit={(e) => void handleSaveKeyEdit(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#E8ECF4]">
                Edit API Key
              </h3>
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="text-[#858FA3] hover:text-[#E8ECF4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[#858FA3]">Label</label>
                <input
                  type="text"
                  required
                  value={editingKey.label}
                  onChange={(e) => setEditingKey({ ...editingKey, label: e.target.value })}
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">
                  Replace Secret (leave blank to keep existing)
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={editingKey.secret}
                  onChange={(e) => setEditingKey({ ...editingKey, secret: e.target.value })}
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[#858FA3]">Owner Type</label>
                  <select
                    value={editingKey.ownerType}
                    onChange={(e) =>
                      setEditingKey({ ...editingKey, ownerType: e.target.value as KeyOwnerType })
                    }
                    className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                  >
                    <option value="Personal">Personal</option>
                    <option value="Collaborator">Collaborator</option>
                    <option value="Organization">Organization</option>
                    <option value="Temporary">Temporary</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[#858FA3]">Priority</label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={editingKey.priority}
                    onChange={(e) =>
                      setEditingKey({ ...editingKey, priority: Number(e.target.value) || 10 })
                    }
                    className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs text-[#E8ECF4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10]"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD CUSTOM PROVIDER MODAL */}
      {customModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setCustomModalOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateCustomProvider(e)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-xl space-y-4 overflow-y-auto rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#E8ECF4]">
                Add Custom Provider Endpoint
              </h3>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="text-[#858FA3] hover:text-[#E8ECF4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
              <div>
                <label className="mb-1 block text-[#858FA3]">Provider Name</label>
                <input
                  type="text"
                  required
                  value={customDraft.name}
                  onChange={(e) => setCustomDraft({ ...customDraft, name: e.target.value })}
                  placeholder="e.g. My vLLM Gateway"
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Base URL</label>
                <input
                  type="url"
                  required
                  value={customDraft.baseUrl}
                  onChange={(e) => setCustomDraft({ ...customDraft, baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">API Endpoint</label>
                <input
                  type="text"
                  value={customDraft.apiEndpoint}
                  onChange={(e) =>
                    setCustomDraft({ ...customDraft, apiEndpoint: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Default Model ID</label>
                <input
                  type="text"
                  value={customDraft.defaultModel}
                  onChange={(e) =>
                    setCustomDraft({ ...customDraft, defaultModel: e.target.value })
                  }
                  placeholder="e.g. llama-3.3-70b"
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Authentication Method</label>
                <select
                  value={customDraft.authType}
                  onChange={(e) =>
                    setCustomDraft({
                      ...customDraft,
                      authType: e.target.value as ProviderDefinition['authType'],
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                >
                  <option value="bearer">Bearer Token</option>
                  <option value="x_api_key">x-api-key Header</option>
                  <option value="keyless">Keyless</option>
                  <option value="none_optional">Optional Key (Local)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Request Format</label>
                <select
                  value={customDraft.requestFormat}
                  onChange={(e) =>
                    setCustomDraft({
                      ...customDraft,
                      requestFormat: e.target.value as 'openai' | 'anthropic' | 'gemini',
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                >
                  <option value="openai">OpenAI-Compatible</option>
                  <option value="anthropic">Anthropic Messages</option>
                  <option value="gemini">Google Gemini</option>
                </select>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[#858FA3]">API Key (optional)</label>
                <input
                  type="password"
                  autoComplete="off"
                  value={customDraft.apiKey}
                  onChange={(e) => setCustomDraft({ ...customDraft, apiKey: e.target.value })}
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">
                  Custom Headers JSON (optional)
                </label>
                <input
                  type="text"
                  value={customDraft.customHeadersText}
                  onChange={(e) =>
                    setCustomDraft({ ...customDraft, customHeadersText: e.target.value })
                  }
                  placeholder='{"X-Custom-Header": "value"}'
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-[#E8ECF4]">
                  <input
                    type="checkbox"
                    checked={customDraft.supportsStreaming}
                    onChange={(e) =>
                      setCustomDraft({ ...customDraft, supportsStreaming: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#648BFF]"
                  />
                  <span>Supports streaming</span>
                </label>
                <label className="flex items-center gap-2 text-[#E8ECF4]">
                  <input
                    type="checkbox"
                    checked={customDraft.supportsDiscovery}
                    onChange={(e) =>
                      setCustomDraft({ ...customDraft, supportsDiscovery: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#648BFF]"
                  />
                  <span>Supports /models discovery</span>
                </label>
                <label className="flex items-center gap-2 text-[#E8ECF4]">
                  <input
                    type="checkbox"
                    checked={customDraft.isLocal}
                    onChange={(e) =>
                      setCustomDraft({ ...customDraft, isLocal: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[#648BFF]"
                  />
                  <span>Local / loopback host</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs text-[#E8ECF4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'create-custom'}
                className="rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10] hover:bg-[#7A9CFF]"
              >
                {busyKey === 'create-custom' ? 'Saving...' : 'Create Provider'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REGISTER MANUAL MODEL MODAL */}
      {manualModelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setManualModelOpen(false)}
        >
          <form
            onSubmit={(e) => void handleRegisterManualModel(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-xl border border-[#1E2634] bg-[#11151D] p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#E8ECF4]">
                Register Manual Model
              </h3>
              <button
                type="button"
                onClick={() => setManualModelOpen(false)}
                className="text-[#858FA3] hover:text-[#E8ECF4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
              <div>
                <label className="mb-1 block text-[#858FA3]">Provider</label>
                <select
                  value={manualModelDraft.providerId}
                  onChange={(e) =>
                    setManualModelDraft({ ...manualModelDraft, providerId: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Model ID</label>
                <input
                  type="text"
                  required
                  value={manualModelDraft.modelId}
                  onChange={(e) =>
                    setManualModelDraft({ ...manualModelDraft, modelId: e.target.value })
                  }
                  placeholder="e.g. deepseek/deepseek-r1:free"
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 font-mono text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Display Name</label>
                <input
                  type="text"
                  value={manualModelDraft.displayName}
                  onChange={(e) =>
                    setManualModelDraft({ ...manualModelDraft, displayName: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[#858FA3]">Tier</label>
                <select
                  value={manualModelDraft.freeTierStatus}
                  onChange={(e) =>
                    setManualModelDraft({
                      ...manualModelDraft,
                      freeTierStatus: e.target.value as ModelRecord['freeTierStatus'],
                    })
                  }
                  className="w-full rounded-lg border border-[#1E2634] bg-[#090B10] px-3 py-2 text-[#E8ECF4]"
                >
                  <option value="unknown">Unknown</option>
                  <option value="free">Free</option>
                  <option value="freemium">Freemium</option>
                  <option value="paid">Paid</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-[#E8ECF4]">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={manualModelDraft.supportsStreaming}
                  onChange={(e) =>
                    setManualModelDraft({
                      ...manualModelDraft,
                      supportsStreaming: e.target.checked,
                    })
                  }
                  className="accent-[#648BFF]"
                />
                <span>Streaming</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={manualModelDraft.supportsToolCalling}
                  onChange={(e) =>
                    setManualModelDraft({
                      ...manualModelDraft,
                      supportsToolCalling: e.target.checked,
                    })
                  }
                  className="accent-[#648BFF]"
                />
                <span>Tool calling</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={manualModelDraft.supportsReasoning}
                  onChange={(e) =>
                    setManualModelDraft({
                      ...manualModelDraft,
                      supportsReasoning: e.target.checked,
                    })
                  }
                  className="accent-[#648BFF]"
                />
                <span>Reasoning</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={manualModelDraft.supportsVision}
                  onChange={(e) =>
                    setManualModelDraft({ ...manualModelDraft, supportsVision: e.target.checked })
                  }
                  className="accent-[#648BFF]"
                />
                <span>Vision</span>
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualModelOpen(false)}
                className="rounded-lg border border-[#1E2634] bg-[#171D27] px-4 py-2 text-xs text-[#E8ECF4]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyKey === 'manual-model'}
                className="rounded-lg bg-[#648BFF] px-4 py-2 text-xs font-semibold text-[#090B10]"
              >
                Save Model
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
