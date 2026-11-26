import type { LocalAgentBridgeStatus } from '../../shared/types.ts';
import { getSettings } from './settingsService.ts';

export function getLocalAgentBridgeStatus(): LocalAgentBridgeStatus {
  const settings = getSettings();

  return {
    connected: false,
    status: 'disconnected',
    protocolVersion: settings.localAgent.protocolVersion,
    endpointUrl: settings.localAgent.endpointUrl,
    lastCheckedAt: new Date().toISOString(),
    message:
      'No Windows Local Agent companion service is connected. Native OS capabilities remain disabled by design in ATLAS Web v0.1.0.',
    capabilities: [
      {
        id: 'windows_fs',
        name: 'Windows File Operations',
        description:
          'Scoped read/write access to explicitly allowlisted Windows directories via the local companion daemon.',
        permissionScope: 'local.fs.allowlisted',
        requiresInteractiveApproval: true,
        supported: false,
      },
      {
        id: 'process_inspection',
        name: 'Process Inspection',
        description:
          'Read-only listing of active processes, resource usage, and service health on the host workstation.',
        permissionScope: 'local.process.read',
        requiresInteractiveApproval: false,
        supported: false,
      },
      {
        id: 'approved_command',
        name: 'Approved Command Execution',
        description:
          'Signed, user-approved execution of constrained shell/PowerShell commands with exit-code telemetry.',
        permissionScope: 'local.exec.approved',
        requiresInteractiveApproval: true,
        supported: false,
      },
      {
        id: 'desktop_automation',
        name: 'Desktop Automation',
        description:
          'Window focus, UI automation, and clipboard workflows mediated by explicit per-session permissions.',
        permissionScope: 'local.ui.automate',
        requiresInteractiveApproval: true,
        supported: false,
      },
      {
        id: 'local_model',
        name: 'Local Model Integration',
        description:
          'Optional routing to local inference runtimes (e.g., Ollama / llama.cpp) running on the host GPU.',
        permissionScope: 'local.inference.route',
        requiresInteractiveApproval: false,
        supported: false,
      },
    ],
  };
}
