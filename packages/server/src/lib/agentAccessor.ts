/**
 * The agent's two shapes — the loaded DB row and the mapped wire object — and
 * the scoped accessor between them.
 *
 * Shared by `agents.ts` (CRUD + mapping) and `agentDelete.ts` (the cascade), so
 * neither has to import the other — splitting the 120-line delete out of the
 * CRUD module is only free of a new cycle because the accessor lives here.
 */
import { db } from '../db';
import type { AgentRunAs } from './agentRunAs';
import type { WireAgentToolBinding } from './agentToolBindings';
import type { ResourceIncludes } from './modelIncludes';
import type { ActiveRelease } from './releaseAssignment';
import { makeResourceAccessor } from './resourceAccessor';

export type MappedAgent = {
  id: string;
  srn: string;
  project_id: string;
  /** Null when the agent resolves its model through `model_route_id` instead. */
  ai_provider_id: string | null;
  /** Null when the agent pins a provider through `ai_provider_id` instead. */
  model_route_id: string | null;
  name: string | null;
  instructions: string | null;
  model: string | null;
  tool_bindings: WireAgentToolBinding[] | null;
  max_steps: number | null;
  tool_choice: string | object | null;
  stop_conditions: object[] | null;
  active_tool_ids: string[] | null;
  step_rules: object[] | null;
  /** Policies capping every generation; see `attachedPolicies.ts`. */
  policy_ids: string[] | null;
  /** What `policy_ids` are; see `agentRunAs.ts`. */
  run_as: AgentRunAs;
  temperature: number | null;
  max_output_tokens: number | null;
  /** `{ effort }` — see `agentModelSettings.ts`. Null is the model's default. */
  reasoning: object | null;
  knowledge_config: object | null;
  output_schema: object | null;
  /** `{ enabled }` — see `promptCaching.ts`. Null is off. */
  prompt_caching: object | null;
  /** `{ enabled }` — see `citations.ts`. Null is off. */
  citation_config: object | null;
  max_context_messages: number | null;
  single_session_per_actor: boolean;
  trace_content_mode: string | null;
  /** `terminate` (the default when null) or `react` — see `agentApprovalExpiry`. */
  on_approval_expiry: string | null;
  timezone: string;
  guardrail_ids: string[] | null;
  /** Current config version; starts at 1 and bumps on every config change. */
  version: number;
  /** Staged rollout in progress, or null when all traffic serves this config. */
  active_release: ActiveRelease | null;
  created_at: Date;
  updated_at: Date;
};

export const getAgentIncludes = (): ResourceIncludes => {
  return [
    { model: db.Project, as: 'project' },
    { model: db.AiProvider, as: 'aiProvider' },
    { model: db.ModelRoute, as: 'modelRoute' },
  ];
};

export type AgentRow = InstanceType<typeof db.Agent> & {
  project: InstanceType<typeof db.Project>;
  aiProvider: InstanceType<typeof db.AiProvider> | null;
  modelRoute: InstanceType<typeof db.ModelRoute> | null;
};

export const agents = makeResourceAccessor<AgentRow>({
  model: () => {
    return db.Agent;
  },
  includes: getAgentIncludes,
  label: 'Agent',
});
