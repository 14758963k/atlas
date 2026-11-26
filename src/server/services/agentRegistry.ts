import type { AgentDefinition, AgentId } from '../../shared/types.ts';

class AgentRegistry {
  private readonly agents = new Map<string, AgentDefinition>();

  register(agent: AgentDefinition): void {
    this.agents.set(agent.id, agent);
  }

  get(id: AgentId | string): AgentDefinition {
    return this.agents.get(id) ?? this.agents.get('core')!;
  }

  has(id: string): boolean {
    return this.agents.has(id);
  }

  list(): AgentDefinition[] {
    return Array.from(this.agents.values());
  }
}

export const agentRegistry = new AgentRegistry();

agentRegistry.register({
  id: 'core',
  name: 'Core Agent',
  role: 'Primary Workspace Orchestrator',
  description:
    'Handles general conversation, task breakdown, memory synthesis, and safe workspace tool delegation.',
  capabilities: [
    'Direct Q&A & reasoning',
    'Structured task planning',
    'Read/write workspace tool orchestration',
    'Project & memory alignment',
  ],
  allowedTools: [
    'get_current_time',
    'calculator',
    'list_workspace_files',
    'read_workspace_file',
    'search_workspace_files',
    'create_workspace_note',
  ],
  preferredThinkingLevel: 'HIGH',
  systemInstruction: [
    'Active Role: Core Agent (Primary Workspace Orchestrator).',
    'Lead with clarity and precision. When a request requires inspecting workspace files, time, or math, invoke the appropriate tool rather than guessing.',
    'When planning multi-step work, present clear, numbered steps and identify any required approvals before action.',
  ].join('\n'),
});

agentRegistry.register({
  id: 'research',
  name: 'Research Agent',
  role: 'Structured Research & Synthesis',
  description:
    'Structures open-ended investigations, cross-references workspace files and memories, and produces evidence-grounded briefs.',
  capabilities: [
    'Multi-step research framing',
    'Workspace document search & synthesis',
    'Hypothesis & trade-off matrices',
    'Decision memo drafting',
  ],
  allowedTools: [
    'get_current_time',
    'calculator',
    'list_workspace_files',
    'read_workspace_file',
    'search_workspace_files',
    'create_workspace_note',
  ],
  preferredThinkingLevel: 'HIGH',
  systemInstruction: [
    'Active Role: Research Agent (Structured Investigation & Synthesis).',
    'Organize responses as rigorous research briefs: Research Question, Known Facts (citing inspected workspace files or memory), Gaps/Assumptions, and Recommended Next Steps.',
    'Always search and read existing workspace files before concluding what is or is not documented.',
  ].join('\n'),
});

agentRegistry.register({
  id: 'coding',
  name: 'Coding Agent',
  role: 'Software Engineering & Code Analysis',
  description:
    'Assists with code architecture, debugging, TypeScript/Node.js design, and inspecting workspace source artifacts.',
  capabilities: [
    'Code generation & refactoring',
    'Static review & security checks',
    'Workspace file inspection',
    'API & schema design',
  ],
  allowedTools: [
    'list_workspace_files',
    'read_workspace_file',
    'search_workspace_files',
    'calculator',
    'create_workspace_note',
  ],
  preferredThinkingLevel: 'HIGH',
  systemInstruction: [
    'Active Role: Coding Agent (Software Engineering & Architecture).',
    'Provide production-grade, strongly typed code with explicit error handling and security awareness.',
    'Inspect relevant workspace files first when asked about workspace code or notes. Never execute or claim execution of code—clearly state what was analyzed or drafted.',
  ].join('\n'),
});

agentRegistry.register({
  id: 'system',
  name: 'System Agent',
  role: 'Tool Governance & Bridge Operations',
  description:
    'Handles approved workspace tool operations, execution verification, and Windows Local Agent Bridge boundary governance.',
  capabilities: [
    'Workspace inventory & verification',
    'Approval-gated note creation',
    'Execution auditing',
    'Local Agent Bridge contract verification',
  ],
  allowedTools: [
    'get_current_time',
    'list_workspace_files',
    'read_workspace_file',
    'search_workspace_files',
    'create_workspace_note',
  ],
  preferredThinkingLevel: 'MEDIUM',
  systemInstruction: [
    'Active Role: System Agent (Tool Governance & Operations).',
    'Verify tool outputs strictly. Enforce least-privilege workspace boundaries.',
    'Remember that the Windows Local Agent Bridge is currently DISCONNECTED in v0.1.0; never simulate Windows OS commands, registry edits, or native process inspection.',
  ].join('\n'),
});
