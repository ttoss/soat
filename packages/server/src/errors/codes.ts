export const ERROR_CODES = {
  RESOURCE_NOT_FOUND: {
    httpStatus: 404,
    description: 'The requested resource does not exist or is not accessible.',
  },
  AGENT_RUN_AS_REQUIRES_POLICIES: {
    httpStatus: 400,
    description:
      'An agent with `run_as: agent` acts under its `policy_ids` alone, so it needs at least one. Returned by a create, an edit or a version restore that would leave a `run_as: agent` agent with `policy_ids` absent, `null` or empty.',
  },
  AGENT_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced agent does not exist.',
  },
  ACTOR_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced actor does not exist.',
  },
  ACTOR_ISSUER_NOT_CONFIGURED: {
    httpStatus: 503,
    description:
      'The deployment configures no signing key (`TOOL_ASSERTION_PRIVATE_KEY`), so it cannot issue an actor token: an http-type tool with `execute.auth` `actor_token` and every actor token write are refused.',
  },
  ACTOR_MISMATCH: {
    httpStatus: 400,
    description:
      "A request serving an actor (an actor access token, a session turn of the actor, an `On-Behalf-Of` assertion naming it) reaches only that actor's sessions, conversations, memories and playbook cases: a create must name it in `actor_id`, and a listing's `actor_id` may name no other. `meta.actor_id` is the actor served.",
  },
  ACTOR_TOKEN_INVALID: {
    httpStatus: 401,
    description:
      'A refresh token that is unknown, expired, already refreshed away or of a revoked actor token. Presenting one already refreshed away revokes its actor token.',
  },
  OAUTH_CLIENT_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced OAuth client does not exist.',
  },
  OAUTH_CALLBACK_FAILED: {
    httpStatus: 400,
    description:
      'An OAuth connection callback could not connect: the `state` is unknown, already used or expired, the provider refused the authorization, or its token endpoint refused the code.',
  },
  OAUTH_IDENTITY_FAILED: {
    httpStatus: 400,
    description:
      "A sign-in could not read the person's account: the OAuth client declares no `identity`, its `userinfo_url` refused the new access token or did not answer JSON, or the answer holds no account id at `id_path`. The callback redirects with `status=failed` and no `sign_in_code`.",
  },
  OAUTH_SIGN_IN_CODE_INVALID: {
    httpStatus: 400,
    description:
      "A `sign_in_code` is unknown, already spent, expired, or of another project than the caller's.",
  },
  OAUTH_CONNECTION_REQUIRED: {
    httpStatus: 409,
    description:
      'An http-type tool with `execute.auth` `oauth_connection` ran for an actor holding no `connected` connection through its `oauth_client_id`: none was made, it was disconnected, or the provider refused its refresh. The error `meta` carries `oauth_client_id`, `actor_id` and, when one exists, `oauth_connection_id`. Distinct from `TOOL_AUTH_FAILED`, a credential the provider could not issue.',
  },
  OAUTH_CONNECTION_REFRESH_FAILED: {
    httpStatus: 502,
    description:
      "The provider refused to refresh an OAuth connection's access token; the connection is `disconnected` until the actor connects again.",
  },
  SESSION_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced session does not exist.',
  },
  MEMORY_STORE_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced memory store does not exist.',
  },
  CHAT_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced chat does not exist.',
  },
  AI_PROVIDER_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced AI provider does not exist.',
  },
  TOOL_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced tool does not exist.',
  },
  POLICY_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced policy does not exist.',
  },
  POLICY_OUTSIDE_PROJECT: {
    httpStatus: 400,
    description:
      "A `policy_ids` entry names a policy of another project or organization. A resource may carry only its own project's policies and global ones; only an organization and its keys carry that organization's policies. `meta.policy_id` names it.",
  },
  AI_PROVIDER_ERROR: {
    httpStatus: 502,
    description:
      'The upstream AI provider returned an error (e.g. insufficient credits, rate limit, or the provider is unreachable). `meta.provider_status_code` is the status the provider answered with and `meta.provider_response_body` its body, each when the provider sent one; a forwarding provider keeps the status only. A failed generation adds its `generation_id` and `trace_id`.',
  },
  SHARED_AI_PROVIDER_ERROR: {
    httpStatus: 502,
    description:
      "An AI provider another project shares with this one failed. The vendor's status and body are the sharing project's and are not relayed.",
  },
  REPLAY_REFUSED: {
    httpStatus: 502,
    description:
      'The AI provider refused a turn that replays a conversation. `meta.cause` classifies it from the provider status and error text (`history_refused`, `context_too_long`, `request_refused`) and `meta.replayed_window` names the first and last conversation `position` the turn sent. The provider text is not relayed.',
  },
  GENERATION_FAILED: {
    httpStatus: 500,
    description:
      'An unexpected error occurred during agent generation. Check the trace for details.',
  },
  NO_MESSAGE_TO_ANSWER: {
    httpStatus: 400,
    description:
      'The turn carries no `user` or `assistant` message for the agent to answer, such as a session or conversation with no message yet. Refused before a generation is recorded.',
  },
  GENERATION_NOT_FOUND: {
    httpStatus: 404,
    description:
      'The generation does not exist or is not accessible to the caller.',
  },
  GENERATION_NOT_AWAITING_TOOL_OUTPUTS: {
    httpStatus: 409,
    description:
      'The generation is not paused on client tool calls: it never paused, or its outputs were already submitted and it resumed. Tool outputs are accepted once per pause.',
  },
  GENERATION_NOT_COMPLETED: {
    httpStatus: 409,
    description:
      'The generation has not completed, so it has no finished turn: it cannot be curated into a dataset item, and an eval item whose generation settled in another status (a `requires_action` pause, for one) is recorded with this code rather than scored. `meta.status` is the status it settled in.',
  },
  EVAL_SCORING_FAILED: {
    httpStatus: 500,
    description:
      "Recorded on an eval result, never returned by a request: a scorer could not grade the item's output for a reason no more specific code names. The item is excluded from the aggregates rather than scored 0.",
  },
  EVAL_RUN_DEFINITION_MISSING: {
    httpStatus: 500,
    description:
      "Recorded as a failed eval run's `error`, never returned by a request: the run recorded no definition to score its items by, so it settled `failed` rather than read the eval's current scorers.",
  },
  EVAL_RUN_ABANDONED: {
    httpStatus: 500,
    description:
      "Recorded as a failed eval run's `error`, never returned by a request: the run went quiet past the reaper's grace period with items missing and no outstanding work, so nothing would complete it. `meta.result_count` is how many items have a result and `meta.item_count` how many the run has.",
  },
  PROBE_FAILED: {
    httpStatus: 400,
    description:
      "A probe of the eval's criteria did not hold: its criterion's scorers did not give the verdict the probe declares, so the scorers do not measure what the criterion says. Returned by a synchronous run, which is settled `failed` before its first item; a queued run settles `failed` in the worker instead. `meta.eval_run_id` names the run and `meta.failed` each probe (`criterion`, `index`, `expected`, `passed`). A scorer that cannot grade a probe fails the run with its own error, not this one.",
  },
  GENERATION_CONTENT_UNAVAILABLE: {
    httpStatus: 409,
    description:
      "The generation's content was never stored (the agent or project runs with trace_content_mode 'none') or has since been purged, so the turn cannot be replayed or curated.",
  },
  GENERATION_INPUT_NOT_REPRODUCIBLE: {
    httpStatus: 409,
    description:
      'The generation is a conversation turn, and a conversation message it read has since been deleted, or one was inserted among them, so its input cannot be rebuilt or curated.',
  },
  SINGLE_SESSION_CONFLICT: {
    httpStatus: 409,
    description:
      'An open session already exists for this actor. Use the existing session or close it first.',
  },
  GENERATION_ALREADY_IN_PROGRESS: {
    httpStatus: 409,
    description:
      'A generation is already in progress for this session. Wait for it to complete before starting a new one.',
  },
  GENERATION_INTERRUPTED: {
    httpStatus: 500,
    description:
      'The generation lost its lease (`GENERATION_LEASE_TTL_MS`, two minutes by default) before it settled: the process running it stopped renewing it and the sweep failed the generation, or a process found its lease gone and cancelled its run. A model call cannot be resumed mid-flight; start a new generation.',
  },
  GENERATION_DEADLINE_EXCEEDED: {
    httpStatus: 500,
    description:
      'A running generation segment ran past its deadline (`GENERATION_DEADLINE_MS`, thirty minutes by default) and was cancelled, the model call and every tool call it was waiting on included. `meta.deadline_ms` is the limit that applied.',
  },
  GENERATION_ABORTED: {
    httpStatus: 409,
    description:
      'A running generation segment was stopped because the work waiting on it stopped waiting: a `builtin` call whose generation segment was abandoned (a deadline, a lease lost, a superseding request), or a session turn superseded by a newer request. The model call and every tool call it was waiting on stop with it.',
  },
  SESSION_EXPIRED: {
    httpStatus: 410,
    description:
      'The session has expired due to inactivity. Open a new session to continue.',
  },
  SESSION_CLOSED: {
    httpStatus: 409,
    description:
      'The session is closed and does not accept new messages or generation requests. Open a new session to continue.',
  },
  AGENT_AND_CHAT_EXCLUSIVE: {
    httpStatus: 400,
    description:
      'An actor cannot have both an agent_id and a chat_id assigned simultaneously. Set one or the other, not both.',
  },
  SIMILARITY_SOURCE_NOT_EMBEDDED: {
    httpStatus: 409,
    description:
      'The document, memory or task named by a `similar_to_*` source has no embedding yet: its ingestion has not finished, the embedding provider was unreachable when it was written, or the task is in a project whose `task_retrieval` is `none`.',
  },
  DOCUMENT_RELATION_EXISTS: {
    httpStatus: 409,
    description:
      'That relation is already asserted between the two documents. Re-asserting the same edge is the same fact, so there is nothing to add.',
  },
  NAME_CONFLICT: {
    httpStatus: 409,
    description:
      'A resource with this name already exists in the project. Use a different name.',
  },
  SECRET_NOT_FOUND: {
    httpStatus: 400,
    description:
      'A secret referenced by a {{secret:...}} token does not exist in this project.',
  },
  LITERAL_CREDENTIAL: {
    httpStatus: 400,
    description:
      'A tool definition carries a credential as a literal value: a credential-named header, a secret field under execute.auth, or a credential-named query parameter in a url. Store it as a secret and write a {{secret:sec_...}} reference (or a {{context:<key>}} reference in a header) instead.',
  },
  INVALID_TEMPLATE_TOKEN: {
    httpStatus: 400,
    description:
      'A {{...}} double-curly token was found that is not a {{secret:sec_...}} or {{context:<key>}} reference, or a {{context:<key>}} token was found outside execute.headers / mcp.headers. Double curly braces are reserved for those two reference kinds; use single braces ({param}) for URL path parameters.',
  },
  MISSING_TOOL_CONTEXT_KEY: {
    httpStatus: 400,
    description:
      'A tool header references a {{context:<key>}} token whose key is not present in the tool_context for this call. The call is failed rather than sending the header with an empty value.',
  },
  INVALID_TOOL_CONTEXT_KEY: {
    httpStatus: 400,
    description:
      "A tool_context key cannot be used as an HTTP header name. Keys are forwarded verbatim as <prefix><key> headers, where the prefix is the deployment's NATURALI_ENGINE_HEADER_PREFIX followed by Context- (X-Naturali-Engine-Context- by default), so a key may only contain letters, digits and the characters !#$%&'*+-.^_`|~, and two keys must not map to the same header name (header names are case-insensitive).",
  },
  SECRET_NOT_DECRYPTABLE: {
    httpStatus: 500,
    description:
      'A stored trigger or webhook secret could not be decrypted — SECRETS_ENCRYPTION_KEY has changed since it was written. Rotating the secret replaces it; restoring the original key recovers every secret written under it.',
  },
  SECRET_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'The secret is referenced by one or more AI providers and cannot be deleted. Use force=true to delete dependents as well.',
  },
  AI_PROVIDER_FUNCTIONALITY_UNSUPPORTED: {
    httpStatus: 400,
    description:
      "The AI provider's adapter cannot express the request for its API — for example a `file` part of a media type the API does not take — and refused it before the provider was called. `meta.functionality` names what it cannot send. The same request fails the same way on every retry.",
  },
  AI_PROVIDER_MISCONFIGURED: {
    httpStatus: 400,
    description:
      "The AI provider record is missing configuration the provider type requires — for example a `vertex` provider with no Google Cloud project in `config.project` and no service-account key file linked as its secret, a `bedrock`/`vertex` record that links no credential at all on a deployment that does not let a record use the deployment's own, or one whose linked secret holds no usable credential.",
  },
  MODEL_LISTING_UNSUPPORTED: {
    httpStatus: 400,
    description:
      'The AI provider type cannot enumerate the models it can run. Azure lists deployments an operator named rather than models, and Ollama lists whatever was pulled onto that host, so neither answers the question.',
  },
  MODEL_LISTING_FAILED: {
    httpStatus: 502,
    description:
      "The provider rejected the model listing request, or answered it with something other than JSON or with more than 8 MiB. The provider's own status and message are carried in the error message.",
  },
  AI_PROVIDER_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'The AI provider still has dependents. Live references (chats, agents, model-route targets, AI providers whose model_aliases forward to it) always block deletion and must be deleted or repointed first. Soft dependents (price overrides, usage records, accepted shares) block only until force=true, which drops the overrides, unlinks usage history and revokes the shares. The error meta reports the counts, a sample of offending IDs, and a `forcible` flag.',
  },
  AGENT_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      "The agent is referenced by one or more generations, traces, deciders, accepted shares or ingestion rules and cannot be deleted. `meta.decider_count` names the deciders, which block deletion even under `force=true` and must be deleted or repointed first; generations, traces, accepted shares (`meta.accepted_share_count`) and its own project's ingestion rules (`meta.ingestion_rule_count`) block only until `force=true`, which revokes the shares and leaves the rules naming a converter that is gone.",
  },
  DECIDER_AGENT_NOT_TOOL_LESS: {
    httpStatus: 400,
    description:
      'The agent a decider evaluates with has a tool surface: a tool binding left active by `active_tool_ids`, or a `knowledge_config.write_memory_store_id`. A decision has no resume route, and a tool call during evaluation would take a side effect the decision cannot record, so a decider agent carries no tools. Knowledge retrieval stays available.',
  },
  DECISION_INTERRUPTED: {
    httpStatus: 500,
    description:
      "Recorded on a decision, never returned by a request: the process evaluating it stopped before it settled. The decision is not re-run; request a new one. Under its decider's `escalation`, the decision waits on a person instead, with this error in `escalated_from`.",
  },
  DECISION_NOT_PENDING: {
    httpStatus: 409,
    description:
      'The decision is not waiting on a person: it is still being evaluated by its agent or tool, or it already settled. Only a `pending` decision takes an answer. `meta.status` names its status.',
  },
  DECISION_EXPIRED: {
    httpStatus: 409,
    description:
      'The decision passed its `expires_at` unanswered, or its decider was deleted while it waited, and settled as `expired`. It can never be answered; request a new one.',
  },
  DECIDER_WAITS_ON_PERSON: {
    httpStatus: 400,
    description:
      'The decider can leave a decision waiting on a person — its answerer is a person, or it declares `escalation` — and the caller needs the decision settled within the call: an eval `decider` scorer refuses a person answerer, and a playbook `decider` executor refuses both. `meta.decider_id` names the decider.',
  },
  DECIDER_TOOL_NOT_CALLABLE: {
    httpStatus: 400,
    description:
      "The tool a decider evaluates with cannot answer a decision: a `client` tool has no caller to hand the call to, and an `mcp` tool, or a `builtin` tool whose `preset_parameters` name no `action`, needs an `action` a decider does not carry. A tool whose `preset_parameters` pin `input` or `questions` is refused too, since presets are merged over the call input and would replace the caller's input or the questions. `meta.tool_id` names the tool, with `meta.type` or `meta.pinned`.",
  },
  DECISION_ANSWER_INVALID: {
    httpStatus: 502,
    description:
      "Recorded on a decision, never returned by a request: the tool answered outside the contract — not a JSON object with an `answers` array, an answer missing, repeated or naming no question, a value outside the question's answer space, a probability or confidence outside 0–1, or a field the contract does not define. The message names the answer and the field.",
  },
  TOOL_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      "The tool answers one or more deciders, or another project has accepted a share of it, and it cannot be deleted. `meta.decider_count` counts the deciders, which block even under `force=true`: delete them or point them at another answerer first. `meta.accepted_share_count` counts the accepted shares and `meta.ingestion_rule_count` the ingestion rules of the tool's own project converting with it; both block only until `force=true`, which revokes the shares and leaves the rules naming a converter that is gone.",
  },
  SHARE_CAP_EXCEEDED: {
    httpStatus: 429,
    description:
      "The call reached another project's tool or agent through a share whose `cap` is spent for the current window, so nothing ran and nothing was metered. The response carries a `Retry-After` header, and `meta` names the share, its `calls` and `window`, `resets_at` and `retry_after`.",
  },
  SHARE_IN_USE: {
    httpStatus: 409,
    description:
      'The grantee project still names the shared resource. `meta.references` lists each of its resources that does; revoking the acceptance leaves them degraded.',
  },
  SHARE_REVOKED: {
    httpStatus: 403,
    description:
      "The share was revoked by its publisher, or the publisher revoked this project's acceptance of it. A revoked share accepts nothing and cannot be suspended or resumed; a revoked acceptance refuses a new accept from the same project until the publisher deletes it.",
  },
  PUBLIC_SHARES_DISABLED: {
    httpStatus: 403,
    description:
      'A share with `grantee: "*"` offers the resource to every project, which this deployment does not allow. Name one grantee project, or set `SHARES_ALLOW_PUBLIC=true` on the server.',
  },
  PROMOTION_GATE_UNMET: {
    httpStatus: 409,
    description:
      "The claim verdict of the newest completed run of the release's promotion_gate against the canary version of this agent does not read supported, or there is no such run. The claim verdict is the run's verdict made worse by the production and run-age rules the run records. Run the eval with agent_version pinned to the canary, with enough items for its interval to clear the threshold and its evidence rules met, or abort the rollout.",
  },
  PROMOTION_CLAIM_UNMET: {
    httpStatus: 409,
    description:
      "The stable version's run supports a claim the canary version does not support: the canary's claim verdict on that eval (its newest completed run, with the live and age rules the run records) does not read supported, or it holds no claim of that eval (no run, or a run that carries no claim). Run the eval with agent_version pinned to the canary, name the eval in the release's released_claims to give the claim up, or abort the rollout.",
  },
  NO_ACTIVE_RELEASE: {
    httpStatus: 409,
    description:
      'The agent has no active release to promote or abort. Set one with PUT /agents/{agent_id}/release first.',
  },
  PROJECT_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'The project has one or more dependent resources (agents, ai providers, tools, etc.) and cannot be deleted. Use force=true to delete dependents as well.',
  },
  POLICY_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'The policy is in the `policy_ids` of one or more triggers, agents, webhooks, users, organizations, API keys, evals, deciders, ingestion rules, memory rules or playbooks, and cannot be deleted; an actor token naming it is revoked with it instead. `meta.triggers` counts the triggers and `meta.sample` lists up to five trigger IDs; `meta.<carrier>s` and `meta.<carrier>_sample` do the same for each other carrier (`agents`, `webhooks`, `users`, `organizations`, `api_keys`, `evals`, `deciders`, `ingestion_rules`, `memory_rules`, `playbooks`).',
  },
  ORGANIZATION_HAS_PROJECTS: {
    httpStatus: 409,
    description:
      'The organization holds one or more projects and cannot be deleted. `meta.projects` counts them.',
  },
  PROJECT_PAUSED: {
    httpStatus: 409,
    description:
      'The project is paused, so nothing new starts in it: no generation, chat completion, tool call, orchestration run, eval run, decision or trigger firing, and no resume of a run or task the pause holds. Reads and configuration writes still work. `meta` carries `project_id`, `paused_at` and `pause_reason`.',
  },
  PROJECT_NOT_PAUSED: {
    httpStatus: 409,
    description: 'The project carries no pause, so there is nothing to resume.',
  },
  RESERVED_TAG_KEY: {
    httpStatus: 400,
    description:
      "The tag key is reserved: keys starting with 'system.' are written by the platform to record which conversation, actor, agent and role a row came from, and cannot be set by a caller.",
  },
  RESERVED_PATH: {
    httpStatus: 400,
    description:
      "The path is under '/.system/', which is reserved for files and documents the platform writes on your behalf. Choose a path outside it.",
  },
  FILE_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'The file is referenced by one or more records and cannot be deleted. Delete the dependent records first.',
  },
  ACTOR_HAS_MESSAGES: {
    httpStatus: 409,
    description: 'The actor has linked session messages and cannot be deleted.',
  },
  IDENTITY_ALREADY_LINKED: {
    httpStatus: 409,
    description:
      'The sign-in identity is linked to another actor of the project.',
  },
  IDENTITY_LAST: {
    httpStatus: 400,
    description:
      "The identity is the actor's last; an actor keeps at least one.",
  },
  FORBIDDEN: {
    httpStatus: 403,
    description:
      "The action is refused by someone's policies: the caller's credential or what narrows it (an IAM token's bound, an `On-Behalf-Of` assertion's authority or its generation's execution identity), an agent's or a trigger's `policy_ids`, or a formation's deployer. `meta.action` and `meta.resource` name what was denied and `meta.denied_by` (`type`, `id`) whose policies denied it; the message names all three. When the deciding `Deny` statement carries a `denial`, the response answers its `code` (one the deployment declares) and `message`, with its `meta` beside these fields.",
  },
  API_KEY_POLICY_BOUNDARY: {
    httpStatus: 403,
    description:
      'The credential is an API key narrowed by `policy_ids`, and the request would write an API key outside that boundary: no `policy_ids`, an empty list, or a policy the credential does not carry. A narrowed key may only mint or update keys whose `policy_ids` are a non-empty subset of its own. The error meta reports `key_policy_ids` and `requested_policy_ids`.',
  },
  POLICY_GRANT_NOT_HELD: {
    httpStatus: 403,
    description:
      "The request creates or edits a resource carrying a policy (an agent, trigger, webhook or user), or edits a policy one carries, and the policy grants a permission the caller does not hold in that resource's project. A resource acting under a policy may do no more than whoever last wrote it. `meta.ungranted` lists each grant not held: `policy_id`, `statement` index, `action` and `resource`.",
  },
  POLICY_DENIAL_RESERVED: {
    httpStatus: 403,
    description:
      'The policy document carries a statement `denial`, which only an unrestricted admin may write: a denial decides the code every caller under the policy reads.',
  },
  ACTION_NOT_HELD: {
    httpStatus: 403,
    description:
      'The resource being created or edited would perform an action the caller may not: start a target (an agent, tool, orchestration, eval, decider or workflow) or grant a shared action. A resource that acts later may do no more than whoever writes it. `meta` names the `action` and the `resource`. A refusing `Deny` that carries a `denial` answers that denial instead.',
  },
  IAM_TOKEN_POLICY_INVALID: {
    httpStatus: 400,
    description:
      "An IAM token request names a bound that cannot be held: `policy` is not a valid policy document or names an unknown action (its `meta.errors` say why), or `policy_ids` names a policy that is neither one of the issuing key's project nor a global one.",
  },
  IAM_TOKEN_ISSUER_NOT_ALLOWED: {
    httpStatus: 403,
    description:
      'Only an API key scoped to one project, or an organization key for `project_id` in its organization, issues an IAM token. A user token, an unscoped key, a project-scoped token (OAuth or IAM), a project key naming another project and a request carrying `On-Behalf-Of` are refused.',
  },
  CREDENTIAL_NARROWED: {
    httpStatus: 403,
    description:
      "The request is narrowed beyond its credential's own grant (an OAuth access token, an IAM token, an `On-Behalf-Of` assertion, or a call durable work makes under its stored authority), and a credential it wrote would outlive that narrowing. Such a request never creates or updates an API key, directly or through an `api_key` formation resource; consenting to an OAuth client also needs a credential its own `policy_ids` do not narrow.",
  },
  API_KEY_PROJECT_SCOPE: {
    httpStatus: 403,
    description:
      'The credential (API key or OAuth token) is bound to one project and the request targets a different one. This project binding is a hard boundary that the owner’s admin role does not lift — admin only relaxes the project create/delete gate, never the per-credential project scope for resource operations. Mint a key scoped to the target project (or an unscoped key) to operate there. The error meta reports `scoped_project` and `requested_project`.',
  },
  UNAUTHORIZED: {
    httpStatus: 401,
    description: 'Authentication is required or the token is invalid.',
  },
  VALIDATION_FAILED: {
    httpStatus: 400,
    description: 'The request body or query string failed validation.',
  },
  FORCED_TOOL_CHOICE_CANNOT_STOP: {
    httpStatus: 400,
    description:
      'The agent forces tool use on every step (`tool_choice: "required"`, or the `{ type: "tool" }` object form) but declares no `has_tool_call` stop condition, so no turn it runs could ever end by answering — only by exhausting `max_steps`. Declare the terminal condition, or drop the forcing to `"auto"` and force a specific step with `step_rules` instead.',
  },
  AGENT_TOOL_NOT_OFFERED: {
    httpStatus: 400,
    description:
      "The agent's `tool_choice`, a `step_rules[].tool_choice` or a `has_tool_call` stop condition names a tool the agent does not offer under that name. Refused on the agent write when the offered names are known without a tool server's listing, and at generation start otherwise; `meta.offered_tool_names` lists the names it offers.",
  },
  SYSTEM_MESSAGE_NOT_ALLOWED: {
    httpStatus: 400,
    description:
      'A `role: "system"` entry was supplied in `messages`. System content never travels as a message on any naturali engine surface — it goes in the `instructions` field instead — the same name on every surface (a completion request, a Chat, an Agent). Mirrors the AI SDK, whose `allowSystemInMessages` defaults to false because a system entry in a caller-supplied array is a prompt-injection vector.',
  },
  TOOL_CALL_NOT_SUPPORTED: {
    httpStatus: 422,
    description:
      'This tool type cannot be invoked server-side. Client tools must be executed by the calling client.',
  },
  ORCHESTRATION_NOT_FOUND: {
    httpStatus: 404,
    description: 'The orchestration does not exist or is not accessible.',
  },
  ORCHESTRATION_RUN_NOT_FOUND: {
    httpStatus: 404,
    description: 'The orchestration run does not exist or is not accessible.',
  },
  ORCHESTRATION_NODE_FAILED: {
    httpStatus: 422,
    description: 'A node in the orchestration run failed to execute.',
  },
  ORCHESTRATION_VALIDATION_FAILED: {
    httpStatus: 400,
    description:
      'The orchestration graph is invalid (e.g. a dangling edge, a node missing a required field, a cycle, or an input_mapping that references a state key no upstream node writes).',
  },
  FORMATION_MISSING_PARAMETERS: {
    httpStatus: 400,
    description:
      'The formation template declares one or more required parameters (no default, not satisfied by use_previous_value) that were not supplied or were provided as an empty string.',
  },
  FORMATION_INVALID_PARAMETERS: {
    httpStatus: 400,
    description:
      "A supplied parameter value does not parse as the parameter's declared `type`: a `number` takes a numeric string, a `list` a JSON array. `meta.details` names each parameter.",
  },
  FORMATION_DELETE_FAILED: {
    httpStatus: 409,
    description:
      "One or more of the formation's resources could not be deleted, so the stack is left in `delete_failed`. `meta.failures` names each blocking resource (its logical id, type, and the underlying error) — the common case is a resource the platform refuses to delete on its own, such as an agent that has generation or trace history. Resolve those, then delete the formation again.",
  },
  FORMATION_REPLACE_CLEANUP_FAILED: {
    httpStatus: 500,
    description:
      "A deploy replaced a resource — the handler answered a new `physical_resource_id` — and the superseded resource could not be deleted, so it is still live while the formation's ledger already points at the replacement. The deploy itself succeeded: the desired state is realised, and this is carried on the formation (and on its operation) rather than thrown, so it never appears as a response status. `meta.failures` names each un-deleted resource as `{ logical_id, resource_type, physical_resource_id, error }`. Each one stays on the formation as pending cleanup and is retried on the next deploy and on teardown; resolve whatever refused the delete and deploy again.",
  },
  ADMISSION_REFUSED: {
    httpStatus: 403,
    description:
      "The deployment's registered admission service refused this write. The response carries the service's own status, `code`, `message`, `meta` and, when it sends one, `hint`, not this code; this entry documents where such an answer comes from. A builtin action's non-2xx answer with no error envelope is this code itself, its `meta` carrying `tool_status_code`, `tool_action` and `tool_method`.",
  },
  ADMISSION_UNAVAILABLE: {
    httpStatus: 502,
    description:
      "The deployment's registered admission service is asked about this write and did not answer: it was unreachable, timed out, answered a status outside 2xx and 4xx, or refused with a body outside the protocol. The write did not happen. `meta.action` names the write.",
  },
  DATABASE_UNAVAILABLE: {
    httpStatus: 503,
    description:
      'The server could not reach its database, or could not get a connection to it in time, so the request was not served. A `Retry-After` header says when to retry.',
  },
  AUDIT_UNAVAILABLE: {
    httpStatus: 503,
    description:
      'The audit log could not store the entry this request needs before it acts, so the request did nothing. A `Retry-After` header says when to retry; retrying is safe.',
  },
  FORMATION_HANDLER_FAILED: {
    httpStatus: 502,
    description:
      "A resource type registered by the deployment operator delegates its lifecycle to an external HTTP handler, and that handler did not answer successfully — it returned a non-2xx status, timed out, was unreachable, or replied with a body the protocol does not allow (a create with no `physical_resource_id`, for instance). `meta.resource_type` and `meta.request_type` name the type and the operation, and the handler's own message is relayed when it sent one. This is an operator-side failure: the template is not at fault and re-deploying it unchanged will fail the same way until the handler is fixed.",
  },
  FORMATION_RESOURCE_TYPE_UNREGISTERED: {
    httpStatus: 409,
    description:
      'The formation holds a resource whose type the deployment no longer registers, so the platform has no handler to act on it. `meta.resource_type` names the type.',
  },
  FORMATION_INVALID_METADATA: {
    httpStatus: 400,
    description:
      'The formation-level `metadata` field contains a `sub`/`param`/`ref`/`ref_attr` substitution expression. That field is a static annotation bag and is never resolved; put deploy-time substitutions in the template top-level `metadata` block instead.',
  },
  ORCHESTRATION_CYCLE_DETECTED: {
    httpStatus: 422,
    description:
      'The orchestration graph contains a cycle. Cycles are not supported.',
  },
  ORCHESTRATION_RUN_NOT_CANCELLABLE: {
    httpStatus: 409,
    description:
      'The orchestration run is already in a terminal state and cannot be cancelled.',
  },
  IDEMPOTENCY_KEY_REUSED: {
    httpStatus: 409,
    description:
      'The idempotency key is already claimed by a run, generation, session message or task transition sent from a different request. A key names one request, so a caller that changed the body and kept the key has a bug; send the new request under a new key, or repeat the original body to replay what the key already names.',
  },
  ORCHESTRATION_RUN_NOT_AWAITING_INPUT: {
    httpStatus: 409,
    description: 'The orchestration run is not awaiting input.',
  },
  ORCHESTRATION_RUN_NOT_PAUSABLE: {
    httpStatus: 409,
    description:
      "The orchestration run has already settled, so there is nothing left to pause. Unlike cancel, a pause keeps the run's last checkpoint and the existing resume route re-drives it from there — so it only applies to a run that is queued, running, sleeping or awaiting input.",
  },
  ORCHESTRATION_RUN_PAUSED: {
    httpStatus: 409,
    description:
      'An operator pause is in force on the run, so the requested action was refused. An operator pause has no payload to supply, and a pause standing behind a human or approval node must not be lifted by satisfying it — resume the run first, then submit.',
  },
  ORCHESTRATION_HUMAN_NODE_MISMATCH: {
    httpStatus: 400,
    description:
      'The specified node is not the active human node waiting for input.',
  },
  ORCHESTRATION_NESTED_RUN_FAILED: {
    httpStatus: 422,
    description:
      "A `loop` / `sub_orchestration` child run settled in a non-success terminal status (failed, cancelled, or expired) carrying no code of its own, so the node that started it failed too. A child that carries a code fails its parent under that code instead, so the cause reaches the run a caller reads. Matches ORCHESTRATION_DISPATCH_FAILED, the same rule for a workflow on_enter dispatch's run.",
  },
  LOOP_ITEM_TOOL_CONTEXT_INVALID: {
    httpStatus: 422,
    description:
      "A `loop` node's `item_tool_context` value evaluated to something other than a string or `null` for an item, so that item's child run could not be given a `tool_context`. Under `on_item_error: fail` the node fails before any child starts; under `collect` the item's entry in `results` carries this code.",
  },
  ORCHESTRATION_RUN_DEPTH_LIMIT: {
    httpStatus: 409,
    description:
      "Starting the next `loop` / `sub_orchestration` child run would nest past the depth bound, so it was refused. This bounds a cycle no intra-graph validator can see — a graph whose `sub_orchestration` node names itself, directly or through a cycle of two graphs — which the orchestration cycle validator (intra-graph, and excluding loop nodes deliberately) cannot detect. The bound is the smaller of MAX_ORCHESTRATION_RUN_DEPTH (default 10) and the project's `max_orchestration_run_depth`; the error meta names the depth reached, the limit, and which of the two set it.",
  },
  ORCHESTRATION_MAX_ITERATIONS_EXCEEDED: {
    httpStatus: 422,
    description:
      'The orchestration run exceeded the maximum number of iterations.',
  },
  ORCHESTRATION_POLL_EXHAUSTED: {
    httpStatus: 422,
    description:
      'A poll node reached its attempt limit without its exit condition becoming true (only raised when fail_on_timeout is set).',
  },
  ORCHESTRATION_APPROVAL_REJECTED: {
    httpStatus: 422,
    description:
      'An approval-gated orchestration node (an `approval` node, or a `tool` node a class-C guardrail held) was rejected, and no `condition: "rejected"` edge leaves the node, so the run failed. The error `meta` names the `approval_id` and `node_id`. A `rejected` edge routes the refusal instead.',
  },
  ORCHESTRATION_NODE_OUTCOME_UNKNOWN: {
    httpStatus: 422,
    description:
      'A `tool` node declaring `on_interrupted: "unknown"` was found started with no recorded result (its worker stopped mid-call), so whether the call took effect is not known and it is not made again. No `condition: "unknown"` edge leaves the node, so the run failed. The error `meta` names the `node_id` and the `idempotency_key` the call was sent under.',
  },
  ORCHESTRATION_APPROVAL_EXPIRED: {
    httpStatus: 422,
    description:
      'An approval-gated orchestration node (an `approval` node, or a `tool` node a class-C guardrail held) expired undecided, and no `condition: "expired"` edge leaves the node, so the run failed. The error `meta` names the `approval_id` and `node_id`. An `expired` edge routes the expiry instead.',
  },
  ORCHESTRATION_DISPATCH_FAILED: {
    httpStatus: 422,
    description:
      "A workflow on_enter dispatch's orchestration run settled in a non-success terminal status (failed, cancelled, or expired).",
  },
  TOOL_DISPATCH_FAILED: {
    httpStatus: 422,
    description:
      'A tool call was settled by a guardrail before it ran — blocked (class D or a class-B tripwire), or routed to human approval (class C) on a path with nowhere to park. The error `meta` carries the `tool_id` and the `outcome` that settled it. Raised on every dispatch that cannot await sign-off: a direct `POST /tools/{tool_id}/call`, a pipeline step, a trigger firing a tool target, and a workflow on_enter `tool` dispatch. Reach the tool through an agent or an orchestration instead when it is approval-gated: both can park on the approval and resume from it.',
  },
  EMBEDDING_NOT_CONFIGURED: {
    httpStatus: 503,
    description:
      'The embedding service is not configured. Set EMBEDDING_PROVIDER and EMBEDDING_MODEL environment variables.',
  },
  PDF_PARSE_FAILED: {
    httpStatus: 400,
    description:
      'The uploaded file could not be parsed as a PDF. Ensure the file is a valid PDF document.',
  },
  FILE_PARSE_FAILED: {
    httpStatus: 400,
    description: 'The referenced file contains no extractable text.',
  },
  FILE_NOT_FOUND: {
    httpStatus: 400,
    description: 'The referenced file does not exist.',
  },
  INGESTION_FAILED: {
    httpStatus: 500,
    description:
      'Recorded on a document, never returned by a request: its ingestion failed for a reason no more specific code names. The message carries the failure.',
  },
  INGESTION_TIMEOUT: {
    httpStatus: 500,
    description:
      'Recorded on a document, never returned by a request: its ingestion made no progress within `INGESTION_STALL_TIMEOUT_MS` (five minutes by default), so the next read marked it failed.',
  },
  CONVERSION_TIMEOUT: {
    httpStatus: 500,
    description:
      'Recorded on a document, never returned by a request: its converter deferred with `{ status: "pending" }` and did not call back within `CONVERSION_STALL_TIMEOUT_MS` (thirty minutes by default), so the next read marked it failed.',
  },
  UPLOAD_TOKEN_NOT_FOUND: {
    httpStatus: 404,
    description: 'The upload token does not exist.',
  },
  UPLOAD_TOKEN_EXPIRED: {
    httpStatus: 410,
    description: 'The upload token has expired. Request a new one.',
  },
  UPLOAD_TOKEN_USED: {
    httpStatus: 409,
    description: 'The upload token has already been used.',
  },
  UNSUPPORTED_FILE_TYPE: {
    httpStatus: 400,
    description:
      'The referenced file has a content type that cannot be ingested. Supported types: application/pdf, text/plain, text/markdown.',
  },
  INVALID_OUTPUT_SCHEMA: {
    httpStatus: 400,
    description:
      'The agent output_schema is invalid — it must be a JSON Schema object.',
  },
  OUTPUT_SCHEMA_STREAMING_UNSUPPORTED: {
    httpStatus: 400,
    description:
      'Streaming generation does not support output_schema. Set stream to false, or remove output_schema from the agent/request.',
  },
  OUTPUT_SCHEMA_VALIDATION_FAILED: {
    httpStatus: 502,
    description:
      'The model returned an object that does not satisfy the agent output_schema (or was not valid JSON at all). Upstream-caused like AI_PROVIDER_ERROR: the request was well-formed, the model output was not.',
  },
  MAX_STEPS_REACHED: {
    httpStatus: 422,
    description:
      'An agent with an output_schema spent every step of max_steps without producing the object: its last allowed step answered without it, or its tool_choice forces a tool, so no step could answer. `meta.max_steps` names the budget.',
  },
  TEXT_ENCODED_TOOL_CALL: {
    httpStatus: 502,
    description:
      'The model wrote a tool invocation as plain assistant text (e.g. a ```json block containing {"name": "<a bound tool>", "arguments": {…}}) instead of making a structured tool call, so the tool never ran. Upstream-caused like AI_PROVIDER_ERROR: returning that text as the answer would be a silent data-integrity failure, so the generation fails instead.',
  },
  UPLOAD_TOO_LARGE: {
    httpStatus: 413,
    description:
      "The upload exceeds its byte ceiling: the upload token's `max_bytes`, or the deployment's (`FILE_UPLOAD_MAX_BYTES`, 25 MB by default). `meta.limit` is the ceiling that refused it. Nothing was stored, and a token refused this way can still be used.",
  },
  UPLOAD_CONTENT_TYPE_MISMATCH: {
    httpStatus: 415,
    description:
      "The upload's content type is not the one its upload token fixes (`meta.expected`). Nothing was stored, and the token can still be used.",
  },
  UPLOAD_LENGTH_REQUIRED: {
    httpStatus: 411,
    description:
      'A raw-body upload must declare its size in `Content-Length`; a chunked body is refused before it is read.',
  },
  FILE_TOO_LARGE_FOR_SYNC: {
    httpStatus: 413,
    description:
      'The file is too large to ingest synchronously. Retry without `?wait=true` to run ingestion in the background and poll the document status.',
  },
  FILE_NOT_INGESTIBLE: {
    httpStatus: 409,
    description:
      'The file has a lifetime (`expires_at` or `delete_after`), and a file with a lifetime is never made into a document.',
  },
  FILE_CONSUMED: {
    httpStatus: 409,
    description:
      'The file is single use (`delete_after: "generation"`) and another generation already claimed it (`meta.generation_id`). It is deleted when that generation settles.',
  },
  FILE_ALREADY_INGESTED: {
    httpStatus: 409,
    description:
      'The file already backs a Document (a file can only be ingested once). Use POST /documents/{document_id}/ingest to re-process the existing document, or upload a new copy of the file to ingest it under a different path/strategy.',
  },
  PIPELINE_INVALID_STEP: {
    httpStatus: 400,
    description:
      'The pipeline tool configuration is invalid (e.g. no steps and no `output`, a duplicate or malformed step id, a missing tool reference, a forward reference to a later step, or a step that targets a client tool).',
  },
  PIPELINE_STEP_FAILED: {
    httpStatus: 422,
    description: 'A step in the pipeline tool failed to execute.',
  },
  PIPELINE_DEPTH_EXCEEDED: {
    httpStatus: 422,
    description:
      'The pipeline tool exceeded the maximum nested execution depth (pipelines calling pipelines).',
  },
  INGESTION_RULE_VALIDATION_FAILED: {
    httpStatus: 400,
    description:
      'The ingestion rule configuration is invalid (e.g. tool_id and agent_id are both set or both missing, the converter tool is a client tool, a naturali-engine/mcp converter tool is missing an action, content_type_glob is not a valid MIME type glob, or preset_parameters contains the reserved key "file" or "callback").',
  },
  MEMORY_RULE_VALIDATION_FAILED: {
    httpStatus: 400,
    description:
      'The memory rule configuration is invalid (e.g. agent_id and tool_id are both set, `on` is not a supported event, the built-in extractor is bound to conversation_messages.generated, an extractor override is combined with a handler, or source_agent_ids is not an array of agent ids).',
  },
  INGESTION_RULE_GLOB_CONFLICT: {
    httpStatus: 409,
    description:
      'An ingestion rule for this content_type_glob already exists in the project.',
  },
  CONVERTER_FAILED: {
    httpStatus: 422,
    description:
      'The ingestion converter (tool or agent) failed to run, an agent converter returned an async deferral (unsupported — agent converters are always awaited inline), or a tool converter returned an async deferral during synchronous ingestion (`?wait=true`, which cannot wait for a callback).',
  },
  CONVERTER_OUTPUT_INVALID: {
    httpStatus: 422,
    description:
      'The ingestion converter returned an unrecognized output shape. Expected a string, `{ pages: [{ text, page_number }] }`, or `{ status: "pending" }`.',
  },
  FILE_DOWNLOAD_URL_NOT_CONFIGURED: {
    httpStatus: 500,
    description:
      'An ingestion rule with file_delivery: download_url requires NATURALI_ENGINE_BASE_URL to be set — the URL is fetched by an external converter that cannot resolve a relative or localhost address.',
  },
  FILE_STORAGE_MISCONFIGURED: {
    httpStatus: 500,
    description:
      'The file storage backend is not configured correctly — an unknown FILES_STORAGE_PROVIDER, an unsupported storage type, or a missing required variable (e.g. FILES_STORAGE_DIR for local, FILES_S3_BUCKET for s3).',
  },
  QUEUE_DRIVER_MISCONFIGURED: {
    httpStatus: 500,
    description:
      'The orchestration queue driver is not configured correctly — an unknown ORCHESTRATION_QUEUE_DRIVER, or a missing required variable for the selected driver (e.g. ORCHESTRATION_QUEUE_SQS_QUEUE_URL for sqs).',
  },
  INGESTION_CALLBACK_INVALID_TOKEN: {
    httpStatus: 401,
    description:
      'The ingestion-callback token is missing, malformed, expired, or does not match the target document.',
  },
  INGESTION_CALLBACK_CONFLICT: {
    httpStatus: 409,
    description:
      'The document is no longer awaiting this conversion attempt — it already completed, timed out, or was superseded by a re-ingest.',
  },
  TOOL_EGRESS_BLOCKED: {
    httpStatus: 403,
    description:
      "An outbound request the deployment makes to a URL a tenant chose — an http- or mcp-type tool's target, a webhook's `url`, an AI provider's `base_url`, a service-account key file's `token_uri` — names a destination that is not publicly routable: a loopback, private, link-local (cloud metadata), CGNAT, documentation, IPv6 ULA or site-local, Teredo or 6to4 address, or a local name (`localhost`, `*.local`, `*.internal`), and the deployment's TOOL_EGRESS_ALLOWED_HOSTS does not list it. Also returned when a hostname resolves to such an address, when a redirect leads to one, when the scheme is not http/https, or when the redirect chain is too long. The error `meta` carries `tool_url`, a `{{secret:}}` value in it shown as its reference, and, when known, the offending `tool_address`. A webhook delivery refused this way is closed rather than retried, with the reason on the delivery row.",
  },
  TOOL_HTTP_ERROR: {
    httpStatus: 502,
    description:
      "An http-type tool's target returned a non-2xx response. The error `meta` carries `tool_status_code`, `tool_response_body` (the body as text, cut to `TOOL_RESPONSE_MAX_BYTES`), `tool_response_json` (the body parsed, present only when the whole body is JSON), `tool_url` and `tool_method`. The body is the target's data: a code it names is never this response's code.",
  },
  BUILTIN_ACTION_FAILED: {
    httpStatus: 502,
    description:
      "A builtin action answered an error whose code this API does not define, such as an admission refusal or an error from an action the deployment adds. The response carries the action's own status, `code`, `message` and `meta`, as its REST answer does, not this code; this entry documents where such an answer comes from. A builtin action's non-2xx answer with no error envelope is this code itself, its `meta` carrying `tool_status_code`, `tool_action` and `tool_method`.",
  },
  TOOL_RESPONSE_TOO_LARGE: {
    httpStatus: 502,
    description:
      "An http or mcp tool answered 2xx with a body over the deployment's ceiling (`TOOL_RESPONSE_MAX_BYTES`, the file upload ceiling by default), in either `response_mode`. The body is refused while it streams, so nothing was buffered. A non-2xx body over the ceiling is cut to it and stays `TOOL_HTTP_ERROR`. The error `meta` carries `tool_url` and `max_bytes`.",
  },
  MCP_TOOL_ERROR: {
    httpStatus: 502,
    description:
      "An mcp-type tool call reached the MCP server and came back a failure: a JSON-RPC `error` member, or a result the server flagged `isError`. Also a `GET /tools/{tool_id}/actions` whose `tools/list` failed or could not be read. The error `meta` carries `mcp_tool` and `mcp_url`; when the failed result carries a REST error envelope as `structuredContent` (`{ status, error: { code, message, meta } }`), also `upstream_status`, `upstream_code`, `upstream_message` and `upstream_meta`. The server's code is never this response's: it does not change how this API routes or retries the call. Distinct from `TOOL_HTTP_ERROR`, which is the transport itself refusing the call.",
  },
  TOOL_CALL_FAILED: {
    httpStatus: 500,
    description:
      "Recorded on a generation transcript's tool result, never returned by a request: a tool call made during the turn failed with an error that carries no code of its own, and the model received the failure as the call's result. `meta` carries the fields the thrown error held (`name`, an HTTP tool's `status`, `url`, `body`, …).",
  },
  TOOL_UNREACHABLE: {
    httpStatus: 502,
    description:
      "An http-type tool call never got a response: the target's host did not resolve, refused or dropped the connection, or timed out. The message names the network failure and the error `meta` carries the URL and method. Distinct from `TOOL_HTTP_ERROR`, which is the target answering with a non-2xx status.",
  },
  TOOL_AUTH_FAILED: {
    httpStatus: 502,
    description:
      "An http-type tool's `execute.auth` credentials could not be turned into a request credential — malformed service account JSON, an unusable private key, a token endpoint that rejected the assertion or was unavailable, an `oauth_connection` or `actor_token` tool run with no actor, or a `caller_token` tool called without the caller's token or toward an origin the call does not list (`meta.reason`). An actor with no connected connection is `OAUTH_CONNECTION_REQUIRED`. The error `meta` carries the token endpoint's status and body when it responded. Distinct from `TOOL_HTTP_ERROR`, which is the tool's own target rejecting the call.",
  },
  EXPRESSION_FAILED: {
    httpStatus: 422,
    description:
      'A JSON Logic expression failed to evaluate: it names an operator the engine does not know, or it ran a `throw`. The message carries what the expression threw.',
  },
  INVALID_CRON_EXPRESSION: {
    httpStatus: 400,
    description:
      'The cron expression is invalid. Triggers require a strict 5-field cron expression evaluated in UTC.',
  },
  TRIGGER_INTERVAL_BELOW_FLOOR: {
    httpStatus: 400,
    description:
      "A schedule trigger's `cron` fires more often than its project's `min_trigger_interval_seconds` allows. Returned by a trigger create or update on every path; `meta` carries `min_trigger_interval_seconds`, the `interval_seconds` measured between the cron's two closest firings, and the `cron`.",
  },
  TRIGGER_CAUSATION_LIMIT: {
    httpStatus: 409,
    description:
      'An event trigger refused to extend the causal chain that reached it — it is already in the chain, or the chain has run too deep.',
  },
  EVENTS_UNREADABLE: {
    httpStatus: 400,
    description:
      "An event subscriber's (an event trigger's or a webhook's) `policy_ids` cannot read the resources of an event type it subscribes to, so it would never receive those events. `meta.unread` lists each platform namespace left unread: `namespace`, the read `action` and the `resource` it is checked on.",
  },
  EVENT_NOT_REGISTERED: {
    httpStatus: 400,
    description:
      'The event published into a project is not one the deployment registered. A platform event is emitted by the platform itself and is never published.',
  },
  INVALID_EVENT_PATTERN: {
    httpStatus: 400,
    description:
      "The event pattern is invalid. An event trigger subscribes with '*', 'prefix.*', or an exact event name, and a pattern in a platform namespace must match a registered event.",
  },
  TRIGGER_TYPE_IMMUTABLE: {
    httpStatus: 400,
    description: 'A trigger’s type cannot be changed after creation.',
  },
  TRIGGER_TARGET_NOT_FOUND: {
    httpStatus: 400,
    description:
      'The trigger target does not exist in the project, or its type does not match target_type.',
  },
  TRIGGER_ACTION_NOT_ALLOWED: {
    httpStatus: 400,
    description:
      'A trigger field is incompatible with its type: `action` is only valid for tool targets (and required for naturali-engine/mcp tools), and `cron` is required for schedule triggers and rejected otherwise.',
  },
  TRIGGER_INPUT_INVALID: {
    httpStatus: 400,
    description:
      'The effective input is invalid for the target: an empty agent input, an orchestration input_schema violation (`meta.violations` lists each `{ path, message }`, `path` a JSON Pointer into the input), or a workflow target input whose `transition`, `from_state`, `match` or `payload` is missing, malformed, or names a transition that does not leave `from_state`.',
  },
  TRIGGER_NOT_ACTIVE: {
    httpStatus: 409,
    description: 'The trigger is inactive and cannot fire.',
  },
  WORK_AUTHORITY_MISSING: {
    httpStatus: 409,
    description:
      'The work holds no stored authority to run under: its starter, or the user an authority names, no longer exists, or it was written before work stored one.',
  },
  TRIGGER_RECURSION_FORBIDDEN: {
    httpStatus: 403,
    description:
      'A trigger-scoped credential cannot fire a trigger, preventing unbounded trigger→trigger loops.',
  },
  HOOK_PAYLOAD_TOO_LARGE: {
    httpStatus: 413,
    description: 'The inbound hook request body exceeds the 1 MiB limit.',
  },
  HOOK_INVALID_JSON: {
    httpStatus: 400,
    description: 'The inbound hook request body is not valid JSON.',
  },
  HOOK_DELIVERY_REPLAYED: {
    httpStatus: 409,
    description:
      'The inbound hook already accepted a delivery with this timestamped signature. A new delivery is signed at its own timestamp.',
  },
  APPROVAL_NOT_FOUND: {
    httpStatus: 404,
    description: 'The approval item does not exist or is not accessible.',
  },
  APPROVAL_ALREADY_RESOLVED: {
    httpStatus: 409,
    description:
      'The approval item has already been resolved (approved, rejected, or expired) and cannot be resolved again.',
  },
  APPROVAL_EXPIRED: {
    httpStatus: 409,
    description:
      'The approval item has expired and can never execute. Its supporting evidence is stale; a fresh proposal is required.',
  },
  APPROVAL_REASON_REQUIRED: {
    httpStatus: 400,
    description: 'A reason is required when rejecting an approval item.',
  },
  CHAIN_NOT_FOUND: {
    httpStatus: 404,
    description: 'The continuation chain does not exist or is not accessible.',
  },
  EXCEPTION_NOT_FOUND: {
    httpStatus: 404,
    description: 'The exception item does not exist or is not accessible.',
  },
  EXCEPTION_ALREADY_RESOLVED: {
    httpStatus: 409,
    description:
      'The exception item has already been resolved and cannot be acknowledged or resolved again.',
  },
  APPROVAL_INVALID_EDIT: {
    httpStatus: 400,
    description:
      "The edited arguments supplied on edit-then-approve must be a JSON object, must satisfy the tool's own `parameters` schema (a native tool's own input rules), and are accepted only on an approval that proposes an action.",
  },
  INVALID_CURSOR: {
    httpStatus: 400,
    description:
      'The list cursor is malformed, or was issued for a list with other filters.',
  },
  WORKFLOW_NOT_FOUND: {
    httpStatus: 404,
    description: 'The workflow does not exist or is not accessible.',
  },
  WORKFLOW_MIGRATION_NOT_FOUND: {
    httpStatus: 404,
    description:
      'The workflow migration does not exist, or belongs to another workflow.',
  },
  WORKFLOW_VALIDATION_FAILED: {
    httpStatus: 400,
    description:
      'The workflow definition is invalid (e.g. duplicate state names, not exactly one initial state, a transition referencing an unknown state, a malformed guard, or an on_enter dispatch missing its target).',
  },
  WORKFLOW_HAS_OPEN_TASKS: {
    httpStatus: 409,
    description:
      'The workflow has one or more open tasks and cannot be deleted.',
  },
  PLAYBOOK_VALIDATION_FAILED: {
    httpStatus: 400,
    description:
      'The playbook definition is invalid: a duplicate node or input, an input reading a missing node or field, an executor on a node that may not have one or missing from one that must, transformations on a non-final node, two transformations of one name on a node, a cycle, or an upstream that is declared twice, names no playbook of the project, reads the playbook back, or lacks the node or field pulled from it. `meta.problems` lists every one.',
  },
  PLAYBOOK_HAS_CASES: {
    httpStatus: 409,
    description:
      'The playbook has cases and cannot be deleted; a case is the record of what was filled against it.',
  },
  PLAYBOOK_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'Another playbook declares this one as an upstream and cannot be deleted while it does. `meta.playbooks` lists them.',
  },
  PLAYBOOK_CASE_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      'Other cases are bound to this case as their upstream and read what it holds, so it cannot be deleted while they exist. `meta.cases` lists them.',
  },
  PLAYBOOK_CASE_UPSTREAM_INVALID: {
    httpStatus: 400,
    description:
      "A case's `upstreams`, at create or upgrade, must bind every upstream its playbook version declares that the case does not already bind, and only those, each to a case of the declared playbook in the same project, with the same `actor_id`, that the caller may read. With `reuse_existing`, a declared upstream left out binds the actor's oldest case of its playbook; when the actor has none, `meta.upstream` and `meta.playbook_id` name the case to create first.",
  },
  PLAYBOOK_INPUT_INVALID: {
    httpStatus: 400,
    description:
      "An input write names a node or input the case's playbook version does not declare, an input that reads another node, or a value its input's schema refuses. As a case's `upgrade_error`, `meta.inputs` names each stored manual input the new version's schema refuses.",
  },
  PLAYBOOK_INPUT_CONFLICT: {
    httpStatus: 409,
    description:
      "An input write's `expected_revision` is not the field's current revision: someone wrote it since it was read. `meta.conflicts` lists each field with both revisions; nothing in the batch was written.",
  },
  PLAYBOOK_NODE_NOT_RUNNABLE: {
    httpStatus: 409,
    description:
      'The node cannot run now: it is a `confirm` node, a required input is unset or reads a node that is not `done`, or it is already `running` or `waiting` on the task or run it started. `meta` carries the `state`, `missing` and `blocked_by`.',
  },
  PLAYBOOK_EXECUTION_INTERRUPTED: {
    httpStatus: 500,
    description:
      "Recorded on an execution, never returned by a request: the process running the node's agent, tool or decider stopped before it settled. It is not run again on its own, so a call with side effects never runs twice; run the node again.",
  },
  PLAYBOOK_CASE_PAUSED: {
    httpStatus: 409,
    description:
      'The case is paused, so none of its nodes starts: neither the cascade nor a run of one node. Executions already in flight settle. Resume the case first.',
  },
  PLAYBOOK_CASE_NOT_PAUSED: {
    httpStatus: 409,
    description: 'The case carries no pause, so there is nothing to resume.',
  },
  ON_BEHALF_OF_INVALID: {
    httpStatus: 400,
    description:
      'The `On-Behalf-Of` header is not an unexpired tool assertion this deployment signed (`meta.reason: unverified`), the request is not made with an API key scoped to the project the assertion names (`meta.reason: project`), or the assertion carries no authority this deployment can read (`meta.reason: bound`).',
  },
  PLAYBOOK_SELF_WRITE: {
    httpStatus: 403,
    description:
      "A write into a case from the work it, or a case reading it as an upstream, is running: a call made under the stored authority of such a case, of one of its executions in flight, or of the task or orchestration run one started, or a project key sending the `On-Behalf-Of` of a tool call such work or such an execution's generation made. An executor's output reaches its case only as the node's output.",
  },
  PLAYBOOK_NODE_NOT_CONFIRMABLE: {
    httpStatus: 409,
    description:
      'The node cannot be confirmed: it is not a `confirm` node, or a required input is unset or reads a node that is not `done`. `meta` carries the `state`, `missing` and `blocked_by`.',
  },
  PLAYBOOK_NODE_NOT_EXPORTABLE: {
    httpStatus: 409,
    description:
      'An export of the latest revision of a node that is not `done`: it has no output yet, or its output is `stale`, `running` or `failed`. `meta` carries the `state`. Name a `revision` to export an earlier output.',
  },
  PLAYBOOK_EXPORT_FAILED: {
    httpStatus: 422,
    description:
      "Recorded on an export, never returned by a request: the transformation's tool failed, or answered no file. A tool answers a file with `execute.response_mode: base64`.",
  },
  PLAYBOOK_EXPORT_FORMAT_MISMATCH: {
    httpStatus: 422,
    description:
      "Recorded on an export, never returned by a request: the transformation's tool answered a file whose content type is not its `format`'s. `meta` carries both.",
  },
  PLAYBOOK_EXPORT_INTERRUPTED: {
    httpStatus: 500,
    description:
      'Recorded on an export, never returned by a request: the process rendering it stopped before it settled. It is not rendered again on its own; export the node again.',
  },
  PLAYBOOK_CASE_BUSY: {
    httpStatus: 409,
    description:
      'An upgrade of a case while one of its executions is running: it would settle against nodes the new version may not have. `meta.executions` names each by `id` and `node`.',
  },
  PLAYBOOK_EXECUTION_FAILED: {
    httpStatus: 422,
    description:
      "A node's executor settled without a value the node can hold as its output: an agent that returned neither text nor an object, a decision or orchestration run that failed, or a task closed without a payload. Recorded on the execution's `error`, never answered by a request.",
  },
  TASK_NOT_FOUND: {
    httpStatus: 404,
    description: 'The task does not exist or is not accessible.',
  },
  TASK_PAYLOAD_INVALID: {
    httpStatus: 400,
    description:
      "The task payload does not satisfy the workflow's payload_schema, validated as JSON Schema. `meta.violations` lists each `{ path, message }`, `path` a JSON Pointer into the payload.",
  },
  TASK_TRANSITION_NOT_FOUND: {
    httpStatus: 400,
    description: 'The named transition does not exist in the workflow.',
  },
  TASK_STATE_NOT_FOUND: {
    httpStatus: 400,
    description:
      "A task create request's `state`, or a migration's `state_map` target, does not name a declared state of the workflow version. `meta.state` names it.",
  },
  TASK_MIGRATION_STATE_UNMAPPED: {
    httpStatus: 400,
    description:
      "The task's current state is not declared by the target workflow version and the migration's `state_map` does not map it. `meta.state` names it.",
  },
  TASK_DEPENDENCY_CYCLE: {
    httpStatus: 409,
    description:
      'The task the dependency names already depends, directly or through others, on the task it would block. `meta.path` lists the task ids around the cycle.',
  },
  TASK_DEPENDENCY_SELF: {
    httpStatus: 400,
    description: 'A task cannot depend on itself.',
  },
  TASK_DEPENDENCY_TARGET_NOT_FOUND: {
    httpStatus: 400,
    description:
      'The task named by `depends_on_task_id` does not exist in the project of the task it would block.',
  },
  TASK_DEPENDENCY_CLOSED: {
    httpStatus: 409,
    description: 'A closed task cannot gain a dependency.',
  },
  TASK_LINK_SELF: {
    httpStatus: 400,
    description: 'A task cannot link to itself.',
  },
  TASK_LINK_TARGET_NOT_FOUND: {
    httpStatus: 400,
    description:
      'The task named by `to_task_id` does not exist in the project of the task the link starts from.',
  },
  TASK_GRAPH_TOO_LARGE: {
    httpStatus: 422,
    description:
      'The task graph the filters select holds more tasks than one answer carries; a graph is never truncated. `meta.count` is how many it holds and `meta.limit` the ceiling, `TASK_GRAPH_LIMIT` (default 500).',
  },
  TASK_MIGRATION_CONFLICT: {
    httpStatus: 409,
    description:
      'The task cannot change workflow version now: it is closed, has a transition pending approval (`meta.pending_transition`), or has a dispatch in flight whose routing belongs to the version it was dispatched under.',
  },
  WORKFLOW_VERSION_NOT_FOUND: {
    httpStatus: 400,
    description:
      'The workflow has no version with that number. `meta.version` names it; list the workflow versions to see which exist.',
  },
  MEMORY_ALREADY_INVALIDATED: {
    httpStatus: 409,
    description:
      'The memory no longer holds — a retraction or a supersede already invalidated it — so there is nothing to retract. `meta.memory_id` names it; read it by id to see which.',
  },
  DOCUMENT_PATH_OUTSIDE_PREFIX: {
    httpStatus: 400,
    description:
      'The write would file the document outside the directory the call is pinned to with `path_prefix`. `meta.path` is where it would land and `meta.path_prefix` the pin.',
  },
  DOCUMENT_ALREADY_WITHDRAWN: {
    httpStatus: 409,
    description:
      'The document is already withdrawn, so there is nothing to take out. Restore an earlier version to bring it back.',
  },
  TRIGGER_FIRING_ABANDONED: {
    httpStatus: 500,
    description:
      "An event firing was interrupted without reaching a result, repeatedly, and is not attempted again. `meta.attempts` is how many starts it had. It appears as a firing's recorded `error`, never as a response: by the time it is written there is nobody left to answer.",
  },
  VERSION_CONFLICT: {
    httpStatus: 409,
    description:
      'The write named a version other than the one the resource currently holds, or a concurrent write took that version first. `meta.current_version` is the version in force, and `meta.expected_version` the one the request named. Nothing was written: re-read the resource, rebase the change on what it now holds, and retry against the version `meta.current_version` names.',
  },
  QUERY_TIMEOUT: {
    httpStatus: 422,
    description:
      'A query ran past its statement timeout and was cancelled: a collection item listing (`COLLECTION_QUERY_TIMEOUT_MS`, five seconds by default), or a knowledge or memory search (`KNOWLEDGE_QUERY_TIMEOUT_MS`, thirty seconds by default). On a collection, equality and `in` on `?data=` and `?tags=` are answered by an index; a range is evaluated row by row. `meta.timeout_ms` is the limit that applied.',
  },
  CONVERSATION_POSITION_CONFLICT: {
    httpStatus: 409,
    description:
      "Another write took the message's `position` in the conversation at the same time. Nothing was written: retry the write.",
  },
  TASK_GUARD_REJECTED: {
    httpStatus: 400,
    description: 'The transition guard evaluated to false for this task.',
  },
  TASK_STATE_FULL: {
    httpStatus: 409,
    description:
      'The state the task would enter already holds its `max_tasks` open tasks, counted across every version of the workflow. `meta.state` names the state and `meta.max_tasks` its limit. The task stays where it was; a task leaving the state frees a slot.',
  },
  TASK_TRANSITION_CONFLICT: {
    httpStatus: 409,
    description:
      'A concurrent change made the requested transition invalid from the current state, or the task is already closed.',
  },
  TASK_NOT_PAUSABLE: {
    httpStatus: 409,
    description:
      'The task is closed, so there is no automation left to pause. A workflow has no run object, so an operator pause lands on its instance — the task — and suppresses every state dispatch until it is resumed.',
  },
  TASK_NOT_PAUSED: {
    httpStatus: 409,
    description:
      'The task carries no operator pause, so there is nothing to resume. Resuming is only how a pause is lifted; a task that is merely idle is advanced by firing a transition.',
  },
  TASK_AUTOMATION_PROVENANCE_MISSING: {
    httpStatus: 500,
    description:
      'An automation-caused transition was about to be persisted with no recorded cause: principal_id, generation_id, and orchestration_run_id would all be null. This is a writer bug, not a valid degraded record — the transition is rejected instead of being silently written.',
  },
  TASK_AUTOMATION_CHAIN_LIMIT: {
    httpStatus: 409,
    description:
      'The task has run too many machine-driven transitions back-to-back with no outside intervention, and the next one was refused. This bounds a cycle composed across modules — a workflow state dispatching work that transitions the task back into that same state — which neither the orchestration cycle validator (intra-graph) nor the workflow itself (where revisiting states is deliberate) can see. Any move by a person, a plain API key, or an approval resolution resets the chain. The ceiling is TASK_AUTOMATION_CHAIN_LIMIT (default 50).',
  },
  GUARDRAIL_NOT_FOUND: {
    httpStatus: 400,
    description:
      'A guardrail referenced by a `guardrail_ids` attachment does not exist in the project.',
  },
  GUARDRAIL_HAS_REFERENCES: {
    httpStatus: 409,
    description:
      'The guardrail is still attached to one or more tools, agents, or projects (`guardrail_ids`) and cannot be deleted. Detach every reference first (requires guardrails:DetachGuardrail). The error meta lists the referencing resources by scope.',
  },
  QUOTA_EXCEEDED: {
    httpStatus: 429,
    description:
      'An enforced quota has been exceeded for the request scope. The response carries a `Retry-After` header (seconds until the window resets) and a `meta` block naming the breached quota, metric, limit, window, and reset time.',
  },
  QUOTA_UNENFORCEABLE: {
    httpStatus: 409,
    description:
      'An enforced `cost_usd` quota with `on_unpriced: "block"` (the default) cannot be evaluated: the current window holds a pricing blackout — several metered events, none of them priced — so the aggregate is `0` however much was actually spent. The cap refuses the generation rather than waving through spend it cannot measure. No `Retry-After` is sent — the window resetting changes nothing; configure pricing for the models in use, or set the quota\'s `on_unpriced` to `"allow"` to accept unmeasurable spend explicitly.',
  },
  QUOTA_STORAGE_EXCEEDED: {
    httpStatus: 409,
    description:
      "An enforced `storage_bytes` quota is exceeded: the project's stored footprint — files, document chunks (text and vector), memories and collection items — is already over the byte limit, and the write would have added to it. No `Retry-After` is sent, and the refusal is a 409 rather than a 429, because a stock is not a rate: no window reset clears it and waiting changes nothing. The error meta carries `current_bytes` (the last daily snapshot plus the request's own delta) beside `limit`, so the caller knows how much to delete. Raised at the corpus write paths — file upload/create, document create, document ingest and re-ingest, memory create, collection item put and update.",
  },
  QUOTA_CONFLICT: {
    httpStatus: 409,
    description:
      'A quota with the same (project, scope, scope_ref, metric, window) already exists. The all-enforce precedence rule makes duplicates pure redundancy, so a duplicate is rejected instead of stored.',
  },
  MODEL_NOT_PRICED: {
    httpStatus: 409,
    description:
      'The project, or the AI provider a candidate model runs on, has `require_priced_model` set and no price-book row covers a billable token component of the model this call would run on (an agent generation, a chat completion, a memory extraction or an `llm_judge` scorer), so the spend it would incur could not be measured. The check runs before the provider is called: nothing is sent, spent or metered. `meta.unpriced_rows` names each `(provider, model, component)` to price. A call bound to a model route is held to every target it may fail over to, not just the first. Price the rows, or clear `require_priced_model` on the project or the provider to accept unmeasurable spend.',
  },
  INPUT_MODALITY_UNSUPPORTED: {
    httpStatus: 400,
    description:
      "The model declares the input modalities it accepts, in its AI provider's `model_input_modalities`, and a message part is of a modality it lacks. Refused before the provider is called. `meta.model` names the model (or the model route when none of its targets accepts the input) and `meta.modalities` the refused modalities.",
  },
  INPUT_LIMIT_EXCEEDED: {
    httpStatus: 400,
    description:
      "The model declares a limit on its input, in its AI provider's `model_input_limits`, and the request exceeds it: a file part over `max_bytes` for its modality, an audio or video part over `max_duration_seconds`, a PDF over `max_pages`, or more file parts than `max_parts`. Refused before the provider is called. `meta.model` names the model, `meta.limit` the limit, `meta.modality` the part's modality, `meta.max` the declared limit, `meta.value` what the request carries and `meta.part` the part (`message_index` among the conversation's messages, never counting the system prompt, `part_index`, `content_index` inside a tool result, `file_id` when it names a stored file).",
  },
  MEDIA_PARSE_FAILED: {
    httpStatus: 400,
    description:
      "The model declares `max_duration_seconds` for an audio or video part, in its AI provider's `model_input_limits`, and the part's duration cannot be read from its bytes (WAV, MP3, AAC (ADTS), FLAC, Ogg Opus or Vorbis, MP4/MOV/M4A, Matroska/WebM). Refused before the provider is called. `meta` names the `model`, the `limit`, the part's `modality` and the `part`.",
  },
  MODEL_NOT_OFFERED: {
    httpStatus: 400,
    description:
      'The AI provider is set to `model_aliases_only` and the model is not one of its `model_aliases`. `meta.ai_provider_id` names the provider and `meta.model` the refused name.',
  },
  MODEL_ROUTE_NOT_FOUND: {
    httpStatus: 400,
    description: 'A referenced model route does not exist in the project.',
  },
  MODEL_ROUTE_HAS_DEPENDENTS: {
    httpStatus: 409,
    description:
      "The model route is referenced by one or more agents, or is a project's default_model_route_id, and cannot be deleted. Repoint or delete the referencing consumers first; the error meta reports the counts and a sample of agent IDs.",
  },
  PROJECT_DEFAULT_ROUTE_INHERITED: {
    httpStatus: 409,
    description:
      "A project's default_model_route_id cannot be cleared while consumers that bind neither an AI provider nor a model route inherit it — clearing it would leave them with no resolvable model. Repointing the default to another route is always allowed; the error meta reports the count and a sample of inheriting resource IDs.",
  },
  BOOTSTRAP_ALREADY_COMPLETED: {
    httpStatus: 409,
    description:
      'The instance already has at least one user, so the one-time bootstrap of the first admin cannot run again.',
  },
  NOT_IMPLEMENTED: {
    httpStatus: 501,
    description:
      'The request is well-formed but names an option this API version does not implement.',
  },
  REQUEST_REJECTED: {
    httpStatus: 400,
    description:
      'The HTTP framework rejected the request before it reached a handler — a path no route matches, an unsupported method, a payload over the size limit, a malformed request line. The accompanying message carries the specific reason, and the response status is the one the framework chose rather than this default.',
  },
  INTERNAL_ERROR: {
    httpStatus: 500,
    description:
      'An unhandled server-side failure. The message is always the constant "Internal Server Error" — the underlying exception is logged, never returned, so this error carries no detail a caller can act on beyond retrying.',
  },
} as const satisfies Record<
  string,
  { httpStatus: number; description: string }
>;

export type ErrorCode = keyof typeof ERROR_CODES;
