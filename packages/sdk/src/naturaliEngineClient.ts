import type { Client } from './generated/client/index.js';
import { createClient, createConfig } from './generated/client/index.js';
import type * as GeneratedSdk from './generated/sdk.gen.js';
import {
  Activity as ActivitySdk,
  ActorIssuer as ActorIssuerSdk,
  Actors as ActorsSdk,
  ActorTokens as ActorTokensSdk,
  Agents as AgentsSdk,
  AgentVersions as AgentVersionsSdk,
  AiProviders as AiProvidersSdk,
  ApiKeys as ApiKeysSdk,
  Approvals as ApprovalsSdk,
  AuditLog as AuditLogSdk,
  Chains as ChainsSdk,
  Chats as ChatsSdk,
  Collections as CollectionsSdk,
  Conversations as ConversationsSdk,
  Deciders as DecidersSdk,
  Documents as DocumentsSdk,
  Embeddings as EmbeddingsSdk,
  Evaluations as EvaluationsSdk,
  Exceptions as ExceptionsSdk,
  Files as FilesSdk,
  Formations as FormationsSdk,
  Generations as GenerationsSdk,
  Guardrails as GuardrailsSdk,
  Iam as IamSdk,
  IngestionRules as IngestionRulesSdk,
  Knowledge as KnowledgeSdk,
  Memories as MemoriesSdk,
  MemoryRules as MemoryRulesSdk,
  MemoryStores as MemoryStoresSdk,
  MetadataSchemas as MetadataSchemasSdk,
  ModelRoutes as ModelRoutesSdk,
  OauthClients as OauthClientsSdk,
  OauthConnections as OauthConnectionsSdk,
  Orchestrations as OrchestrationsSdk,
  Organizations as OrganizationsSdk,
  Playbooks as PlaybooksSdk,
  Policies as PoliciesSdk,
  Projects as ProjectsSdk,
  Quotas as QuotasSdk,
  Secrets as SecretsSdk,
  Sessions as SessionsSdk,
  Shares as SharesSdk,
  Tasks as TasksSdk,
  Tools as ToolsSdk,
  Traces as TracesSdk,
  Triggers as TriggersSdk,
  Usage as UsageSdk,
  Users as UsersSdk,
  Webhooks as WebhooksSdk,
  Workflows as WorkflowsSdk,
} from './generated/sdk.gen.js';

/**
 * Wraps a static SDK class so that all its methods are callable as instance
 * methods, with the given `client` automatically injected into every call.
 *
 * The return type is preserved as `T` (= `typeof <StaticClass>`), so callers
 * get full TypeScript auto-complete and type checking without having to pass
 * `client` themselves.
 */
const bindResource = <T>(SdkClass: T, client: Client): T => {
  return new Proxy(SdkClass as object, {
    get: (target, prop) => {
      const value = (target as Record<string | symbol, unknown>)[
        prop as string | symbol
      ];
      if (typeof value === 'function') {
        return (options?: { client?: Client; [key: string]: unknown }) => {
          return (
            value as (o: { client?: Client; [key: string]: unknown }) => unknown
          )({ ...options, client });
        };
      }
      return value;
    },
  }) as T;
};

export interface NaturaliEngineClientOptions {
  /**
   * Base URL of the naturali engine API host.
   * Defaults to the current origin when not provided.
   *
   * @example 'https://api.example.com'
   */
  baseUrl?: string;
  /**
   * Bearer token (JWT or API key starting with `sk_`) used for authentication.
   * Sets the `Authorization: Bearer <token>` header on every request.
   */
  token?: string;
  /**
   * Custom headers merged into every request. Use this when you need fine-
   * grained control over auth headers or want to pass additional headers.
   */
  headers?: Record<string, string>;
}

/**
 * Stripe-style naturali engine client. Create an instance once and reuse it:
 *
 * ```ts
 * import { NaturaliEngineClient } from '@naturali/engine-sdk';
 *
 * const naturaliEngine = new NaturaliEngineClient({ baseUrl: 'https://api.example.com', token: 'sk_...' });
 *
 * const { data, error } = await naturaliEngine.sessions.addSessionMessage({
 *   path: { agent_id: AGENT_ID, session_id: SESSION_ID },
 *   body: { message: 'What is the capital of France?' },
 * });
 * ```
 *
 * One property per API resource, each mirroring the corresponding static class
 * from the generated SDK — identical signatures, types and return values, only
 * without having to supply `client`.
 *
 * The list is exhaustive by construction: `NoUnregisteredResource` at the bottom
 * of this file fails `pnpm typecheck` when a spec adds a resource this class
 * does not expose.
 */
export class NaturaliEngineClient {
  readonly activity: typeof ActivitySdk;
  readonly actorIssuer: typeof ActorIssuerSdk;
  readonly actors: typeof ActorsSdk;
  readonly actorTokens: typeof ActorTokensSdk;
  readonly agents: typeof AgentsSdk;
  readonly agentVersions: typeof AgentVersionsSdk;
  readonly aiProviders: typeof AiProvidersSdk;
  readonly apiKeys: typeof ApiKeysSdk;
  readonly approvals: typeof ApprovalsSdk;
  readonly auditLog: typeof AuditLogSdk;
  readonly chains: typeof ChainsSdk;
  readonly chats: typeof ChatsSdk;
  readonly collections: typeof CollectionsSdk;
  readonly conversations: typeof ConversationsSdk;
  readonly deciders: typeof DecidersSdk;
  readonly documents: typeof DocumentsSdk;
  readonly embeddings: typeof EmbeddingsSdk;
  readonly evaluations: typeof EvaluationsSdk;
  readonly exceptions: typeof ExceptionsSdk;
  readonly files: typeof FilesSdk;
  readonly formations: typeof FormationsSdk;
  readonly generations: typeof GenerationsSdk;
  readonly organizations: typeof OrganizationsSdk;
  readonly guardrails: typeof GuardrailsSdk;
  readonly iam: typeof IamSdk;
  readonly ingestionRules: typeof IngestionRulesSdk;
  readonly knowledge: typeof KnowledgeSdk;
  readonly memories: typeof MemoriesSdk;
  readonly memoryRules: typeof MemoryRulesSdk;
  readonly memoryStores: typeof MemoryStoresSdk;
  readonly metadataSchemas: typeof MetadataSchemasSdk;
  readonly modelRoutes: typeof ModelRoutesSdk;
  readonly oauthClients: typeof OauthClientsSdk;
  readonly oauthConnections: typeof OauthConnectionsSdk;
  readonly orchestrations: typeof OrchestrationsSdk;
  readonly playbooks: typeof PlaybooksSdk;
  readonly policies: typeof PoliciesSdk;
  readonly projects: typeof ProjectsSdk;
  readonly quotas: typeof QuotasSdk;
  readonly secrets: typeof SecretsSdk;
  readonly sessions: typeof SessionsSdk;
  readonly shares: typeof SharesSdk;
  readonly tasks: typeof TasksSdk;
  readonly tools: typeof ToolsSdk;
  readonly traces: typeof TracesSdk;
  readonly triggers: typeof TriggersSdk;
  readonly usage: typeof UsageSdk;
  readonly users: typeof UsersSdk;
  readonly webhooks: typeof WebhooksSdk;
  readonly workflows: typeof WorkflowsSdk;

  constructor({ baseUrl, token, headers }: NaturaliEngineClientOptions = {}) {
    const authHeaders: Record<string, string> = token
      ? { Authorization: `Bearer ${token}` }
      : {};

    const httpClient = createClient(
      createConfig({
        baseUrl: baseUrl ?? '',
        headers: { ...authHeaders, ...headers },
      })
    );

    this.activity = bindResource(ActivitySdk, httpClient);
    this.actorIssuer = bindResource(ActorIssuerSdk, httpClient);
    this.actors = bindResource(ActorsSdk, httpClient);
    this.actorTokens = bindResource(ActorTokensSdk, httpClient);
    this.agents = bindResource(AgentsSdk, httpClient);
    this.agentVersions = bindResource(AgentVersionsSdk, httpClient);
    this.aiProviders = bindResource(AiProvidersSdk, httpClient);
    this.apiKeys = bindResource(ApiKeysSdk, httpClient);
    this.approvals = bindResource(ApprovalsSdk, httpClient);
    this.auditLog = bindResource(AuditLogSdk, httpClient);
    this.chains = bindResource(ChainsSdk, httpClient);
    this.chats = bindResource(ChatsSdk, httpClient);
    this.collections = bindResource(CollectionsSdk, httpClient);
    this.conversations = bindResource(ConversationsSdk, httpClient);
    this.deciders = bindResource(DecidersSdk, httpClient);
    this.documents = bindResource(DocumentsSdk, httpClient);
    this.embeddings = bindResource(EmbeddingsSdk, httpClient);
    this.evaluations = bindResource(EvaluationsSdk, httpClient);
    this.exceptions = bindResource(ExceptionsSdk, httpClient);
    this.files = bindResource(FilesSdk, httpClient);
    this.formations = bindResource(FormationsSdk, httpClient);
    this.generations = bindResource(GenerationsSdk, httpClient);
    this.organizations = bindResource(OrganizationsSdk, httpClient);
    this.guardrails = bindResource(GuardrailsSdk, httpClient);
    this.iam = bindResource(IamSdk, httpClient);
    this.ingestionRules = bindResource(IngestionRulesSdk, httpClient);
    this.knowledge = bindResource(KnowledgeSdk, httpClient);
    this.memories = bindResource(MemoriesSdk, httpClient);
    this.memoryRules = bindResource(MemoryRulesSdk, httpClient);
    this.memoryStores = bindResource(MemoryStoresSdk, httpClient);
    this.metadataSchemas = bindResource(MetadataSchemasSdk, httpClient);
    this.modelRoutes = bindResource(ModelRoutesSdk, httpClient);
    this.oauthClients = bindResource(OauthClientsSdk, httpClient);
    this.oauthConnections = bindResource(OauthConnectionsSdk, httpClient);
    this.orchestrations = bindResource(OrchestrationsSdk, httpClient);
    this.playbooks = bindResource(PlaybooksSdk, httpClient);
    this.policies = bindResource(PoliciesSdk, httpClient);
    this.projects = bindResource(ProjectsSdk, httpClient);
    this.quotas = bindResource(QuotasSdk, httpClient);
    this.secrets = bindResource(SecretsSdk, httpClient);
    this.sessions = bindResource(SessionsSdk, httpClient);
    this.shares = bindResource(SharesSdk, httpClient);
    this.tasks = bindResource(TasksSdk, httpClient);
    this.tools = bindResource(ToolsSdk, httpClient);
    this.traces = bindResource(TracesSdk, httpClient);
    this.triggers = bindResource(TriggersSdk, httpClient);
    this.usage = bindResource(UsageSdk, httpClient);
    this.users = bindResource(UsersSdk, httpClient);
    this.webhooks = bindResource(WebhooksSdk, httpClient);
    this.workflows = bindResource(WorkflowsSdk, httpClient);
  }
}

/**
 * Every resource class the generator emits, keyed the way `NaturaliEngineClient` exposes
 * it (`Evaluations` → `evaluations`, `AgentVersions` → `agentVersions`).
 */
type GeneratedResourceKey = Uncapitalize<
  Extract<
    {
      [
        K in keyof typeof GeneratedSdk
      ]: (typeof GeneratedSdk)[K] extends abstract new (
        ...args: never[]
      ) => unknown
        ? K
        : never;
    }[keyof typeof GeneratedSdk],
    string
  >
>;

/**
 * Fails `pnpm typecheck` when a generated resource is missing from
 * `NaturaliEngineClient`, naming the missing keys in the error.
 *
 * The property list above is written out by hand so the class reads clearly and
 * its `.d.ts` stays stable; this keeps that list honest. Fifteen resources had
 * drifted off it — `evaluations`, `agentVersions` and `generations` among them,
 * all referenced by tutorials — and nothing failed, because a missing property
 * is only ever discovered by a caller reaching for it.
 */
export type NoUnregisteredResource<
  T extends never = Exclude<GeneratedResourceKey, keyof NaturaliEngineClient>,
> = T;
