import { ERROR_CODES } from './codes';
import { denialCodeHint } from './denialCodes';
import { docsBaseUrl } from './docsBaseUrl';
import { errorHintOverride } from './hintOverrides';
import { renderHint } from './hintRoutes';

/**
 * The resolution hint carried by every error response, alongside `code` and
 * `message`.
 *
 * A code and a message say *what* went wrong; a client has to decide *what to
 * do next*, and that knowledge lived only in prose docs it had to already know
 * to read. Hints resolve per code, falling back to the HTTP status class, so a
 * code with no explicit entry still answers with something actionable —
 * `resolutions.test.ts` pins that for every code.
 */

/**
 * Where the generated per-code reference page is published, resolved at call
 * time from `docsBaseUrl()` — never a constant, so a deployment that sets
 * `NATURALI_ENGINE_DOCS_BASE_URL` (or a test that sets it per-case) is not stuck with
 * whatever value existed at import time.
 */
export const errorCodesDocsUrl = (): string => {
  return `${docsBaseUrl()}/docs/error-codes`;
};

/**
 * What to do about a specific code, where the status class alone is too vague
 * to act on. Codes not listed here fall back to `STATUS_RESOLUTIONS`. A route
 * is a token, `{{PATCH /agents/{agent_id}}}`, and the OpenAPI document
 * `{{openapi_document}}`, never a literal path (`hintRoutes.ts`).
 */
export const ERROR_RESOLUTIONS: Record<string, string> = {
  ORCHESTRATION_APPROVAL_REJECTED:
    'Add a `condition: "rejected"` edge from the node named in `error.meta.node_id` to handle the refusal, or start a new run once the proposal can be approved.',
  ORCHESTRATION_NODE_OUTCOME_UNKNOWN:
    'Check with the service the tool calls whether the request under `error.meta.idempotency_key` took effect; add a `condition: "unknown"` edge from the node in `error.meta.node_id` to route this case in the graph.',
  ORCHESTRATION_APPROVAL_EXPIRED:
    'Add a `condition: "expired"` edge from the node named in `error.meta.node_id` to handle the expiry, or resolve the next approval before it expires (a guardrail or node `expires_in` sets the window).',
  OAUTH_CALLBACK_FAILED:
    'Start the connection again with {{POST /oauth-connections}} and send the person to the new authorize_url; each state is single-use and expires in 10 minutes.',
  OAUTH_IDENTITY_FAILED:
    "Check the OAuth client's identity: `userinfo_url` must answer JSON to the access token its scopes grant, with the account id at `id_path`; then start the sign-in again with {{POST /oauth-connections}}.",
  IDENTITY_ALREADY_LINKED:
    'Sign in with the identity to reach the actor holding it, or unlink it there with {{DELETE /actors/{actor_id}/identities/{identity}}} first.',
  IDENTITY_LAST:
    'Link another identity with {{POST /actors/{actor_id}/identities}} first, or delete the actor.',
  OAUTH_SIGN_IN_CODE_INVALID:
    'Sign the person in again with {{POST /oauth-connections}} and `sign_in: true`; a code works once, for 5 minutes, with a credential of its project.',
  ACTOR_ISSUER_NOT_CONFIGURED:
    'Set `TOOL_ASSERTION_PRIVATE_KEY` on the deployment to an Ed25519 PEM private key; actor tokens are signed with it.',
  ACTOR_MISMATCH:
    'Pass `actor_id` as `meta.actor_id`, the actor the request serves, or omit it on a listing.',
  ACTOR_TOKEN_INVALID:
    'Create a new actor token with {{POST /actor-tokens}} once the person signs in again; a refresh token works once.',
  OAUTH_CONNECTION_REQUIRED:
    'Have the actor reconnect: start an OAuth connection for the `meta` oauth_client_id and actor_id and send the person to its authorize_url.',
  OAUTH_CONNECTION_REFRESH_FAILED:
    'Have the actor reconnect: {{POST /oauth-connections}} for the same oauth_client_id and actor_id.',
  LITERAL_CREDENTIAL:
    'Create the value with `{{POST /secrets}}` and write `{{secret:<secret_id>}}` where the literal was (for example `Authorization: Bearer {{secret:sec_...}}`); `meta.paths` names every field to change.',
  UNAUTHORIZED:
    'Send `Authorization: Bearer <token>` — a user token from `{{POST /users/login}}`, a project API key (`sk_…`), or an OAuth access token. Discovery metadata for the OAuth flow is at `/.well-known/oauth-authorization-server`.',
  FORBIDDEN:
    'The credential authenticated but is not allowed this action. Attach an IAM policy granting the action to the caller, or use a credential that has it.',
  API_KEY_POLICY_BOUNDARY:
    "This API key is narrowed by `policy_ids`. Omit `policy_ids` on create to inherit the key's own boundary, or name a subset of `key_policy_ids`; a wider key requires a credential that carries that permission.",
  CREDENTIAL_NARROWED:
    'Write the key, or consent, with a user token or an API key and no `On-Behalf-Of` header; to consent, use a key with no `policy_ids` of its own.',
  IAM_TOKEN_POLICY_INVALID:
    "Send `policy` as a valid policy document naming known actions, or `policy_ids` naming policies of the key's project or global ones.",
  IAM_TOKEN_ISSUER_NOT_ALLOWED:
    'Issue the token with an API key scoped to the project, never with a user token, an unscoped key or another token.',
  API_KEY_PROJECT_SCOPE:
    "This API key is scoped to a single project and the request targets another one (or none). Omit `project_id` to use the key's own project, or use a credential scoped to the target project, or an unscoped one.",
  RESOURCE_NOT_FOUND:
    'Check the id, and check that the credential can see the project that owns the resource — a resource in another project is indistinguishable from one that does not exist. List the collection to confirm.',
  VALIDATION_FAILED:
    'Fix the request and retry. Unknown fields are rejected outright, so compare the payload against the operation in `{{openapi_document}}`; `meta` names the offending field when the check can identify one, and for an unknown query parameter lists `unknown_query_parameters` and `accepted_query_parameters`.',
  AGENT_TOOL_NOT_OFFERED:
    "Name the tool as the model is offered it, one of `meta.offered_tool_names`: a `builtin` action is `<tool name>_<action>`, and a name two bindings share is prefixed with the binding's name. Update the agent with `{{PATCH /agents/{agent_id}}}`.",
  FORCED_TOOL_CHOICE_CANNOT_STOP:
    'Add `{ "type": "has_tool_call", "tool_name": "<your done tool>" }` to `stop_conditions`, or set `tool_choice` to `"auto"` and force the step you actually care about with `step_rules`. `max_chain_generations` does not satisfy this — it bounds a chain, it never ends a turn.',
  FORMATION_RESOURCE_TYPE_UNREGISTERED:
    'Register the resource type again so its handler can act on the resource, or remove the resource outside the formation.',
  ADMISSION_REFUSED:
    "Read the refusal's own `code` and `message`: the deployment's admission service decides this write, and its answer says what to change.",
  ADMISSION_UNAVAILABLE:
    'Retry later. The deployment operator has to bring its admission service back; the write is refused until it answers.',
  DATABASE_UNAVAILABLE:
    'Retry after the `Retry-After` seconds with backoff. The deployment could not reach its database; the request is not at fault.',
  AUDIT_UNAVAILABLE:
    'Retry the same request after the `Retry-After` seconds. Nothing was applied, so a retry cannot apply it twice.',
  FORMATION_HANDLER_FAILED:
    'A resource type this deployment registered delegates to an external handler, and that handler did not answer. The template is not at fault, so re-deploying it unchanged will fail identically — the deployment operator has to fix the handler (`meta.resource_type` names the type, `meta.request_type` the operation it failed on).',
  DECIDER_AGENT_NOT_TOOL_LESS:
    "Point the decider at an agent with no `tool_bindings` and no `knowledge_config.write_memory_store_id`, or remove them from this one with `{{PATCH /agents/{agent_id}}}`. The agent's `instructions` and knowledge retrieval remain the place for domain context.",
  DECIDER_TOOL_NOT_CALLABLE:
    'Point the decider at an `http`, `pipeline` or `builtin` tool with no `input` or `questions` in its `preset_parameters`; a `builtin` tool names its `action` there. Reach an `mcp` tool through a `pipeline` step, which names its own `action`.',
  DECISION_ANSWER_INVALID:
    "Make the tool answer `{ answers: [{ name, probability | choice | score, probabilities?, confidence? }] }`, one per question, as OpenAI's Decisions API does; map an engine's own fields with the tool's `output_mapping` or a `pipeline` tool's `output`. Then request a new decision.",
  DECISION_NOT_PENDING:
    'Read the decision with {{GET /decisions/{decision_id}}}: a `queued` or `running` one is still with its agent or tool, and a settled one carries its `answers` or `error`. Only a `pending` decision takes an answer.',
  DECISION_EXPIRED:
    'Request a new decision; pass a longer `expires_in`, or a longer `escalation.expires_in` on the decider, to give a person more time.',
  DECIDER_WAITS_ON_PERSON:
    'Point the scorer or node at a decider answered by an agent or a tool, without `escalation` for a playbook node, or change the decider with {{PATCH /deciders/{decider_id}}}.',
  TOOL_HAS_DEPENDENTS:
    'Delete the deciders that name the tool, or point them at another answerer with `{{PATCH /deciders/{decider_id}}}`, then delete the tool. Accepted shares (`meta.accepted_share_count`) are revoked by retrying with `force=true`; ingestion rules (`meta.ingestion_rule_count`) are repointed with `{{PATCH /ingestion-rules/{ingestion_rule_id}}}`, or left without a converter by `force=true`.',
  ACTION_NOT_HELD:
    'Name a target or action you may perform yourself (`meta.action` on `meta.resource`), or have a caller who holds it make the change.',
  EVENT_NOT_REGISTERED:
    'Publish an event the deployment registers in the `events` of its IAM registrations file, or register it there and restart.',
  EVENTS_UNREADABLE:
    'Add each `meta.unread` action to a policy in `policy_ids`, or narrow `events` or `event_resources` to what the policies read.',
  AGENT_RUN_AS_REQUIRES_POLICIES:
    'Give the agent the policies it acts under in `policy_ids`, or set `run_as: caller` so the agent runs as its caller.',
  POLICY_GRANT_NOT_HELD:
    'Attach a policy whose grants you hold in the project, narrowing the grants `meta.ungranted` lists, or have a caller who holds them make the change.',
  POLICY_DENIAL_RESERVED:
    'Remove `denial` from every statement, or have an unrestricted admin write the policy.',
  POLICY_OUTSIDE_PROJECT:
    "Name a policy whose `project_id` is this resource's project, whose `organization_id` is this organization or this key's, or a global one, in place of `meta.policy_id`.",
  POLICY_HAS_DEPENDENTS:
    'Remove the policy from the `policy_ids` of the triggers `meta.sample` lists (`{{PATCH /triggers/{trigger_id}}}`), the agents `meta.agent_sample` lists (`{{PATCH /agents/{agent_id}}}`) the webhooks `meta.webhook_sample` lists (`{{PUT /webhooks/{webhook_id}}}`), the users `meta.user_sample` lists (`{{PUT /users/{user_id}/policies}}`), the organizations `meta.organization_sample` lists (`{{PATCH /organizations/{organization_id}}}`) and the API keys `meta.api_key_sample` lists (`{{PATCH /api-keys/{api_key_id}}}`), or delete them, then delete the policy.',
  ORGANIZATION_HAS_PROJECTS:
    'Take each project out of the organization (`{{DELETE /organizations/{organization_id}/projects/{project_id}}}`), then delete the organization.',
  SHARE_CAP_EXCEEDED:
    "Wait `retry_after` seconds for the share's window to reset, or ask the publisher to raise its cap.",
  SHARE_IN_USE:
    'Repoint or remove the resources `meta.references` lists, or pass `force=true` to revoke anyway and let them degrade.',
  SHARE_REVOKED:
    'A revoked share cannot be used again: ask the publisher for a new share. If the publisher revoked only your acceptance, it must delete that acceptance before you can accept again.',
  PUBLIC_SHARES_DISABLED:
    'Create the share with a project id as `grantee`, or ask the operator to set `SHARES_ALLOW_PUBLIC=true`.',
  GENERATION_INTERRUPTED:
    'Start a new generation; the interrupted one cannot be resumed. Its trace keeps the steps that were recorded before the process stopped.',
  GENERATION_DEADLINE_EXCEEDED:
    'Bound the turn so it finishes within `GENERATION_DEADLINE_MS`: fewer steps (`max_steps`), or tools that answer sooner; an operator can raise the deadline.',
  GENERATION_ABORTED:
    'Nothing to fix in the generation: whatever started it stopped waiting. Start a new generation if its answer is still wanted.',
  DECISION_INTERRUPTED:
    'Request a new decision with `{{POST /deciders/{decider_id}/decisions}}` or `{{POST /decisions}}`; nothing about the interrupted one can be resumed.',
  PROJECT_PAUSED:
    'Resume the project with `{{POST /projects/{project_id}/resume}}` once whatever paused it is resolved; `meta.pause_reason` says why it was paused. Nothing is queued while paused — retry the request after resuming.',
  PROJECT_NOT_PAUSED:
    'Nothing to do: the project is already running. Read `paused_at` on `{{GET /projects/{project_id}}}` before resuming.',
  QUOTA_EXCEEDED:
    'Wait until the window resets — `Retry-After` (seconds) and `meta.resets_at` both carry the time — or raise the quota with `{{PATCH /quotas/{quota_id}}}`.',
  QUOTA_UNENFORCEABLE:
    'Add price book entries covering the models this project runs (`{{PUT /usage/prices}}`), so the cost quota has something to aggregate. To accept unmeasurable spend instead, set `on_unpriced: "allow"` on the quota with `{{PATCH /quotas/{quota_id}}}` (or switch it to `monitor` mode to stop blocking entirely).',
  MODEL_NOT_PRICED:
    'Add price book rows for every `(provider, model, component)` in `meta.unpriced_rows` — globally with `{{PUT /usage/prices}}`, or for one provider instance with `{{PUT /ai-providers/{ai_provider_id}/prices}}`. To run unpriced models again, set `require_priced_model` to `false` with `{{PATCH /projects/{project_id}}}` or `{{PATCH /ai-providers/{ai_provider_id}}}`, whichever set it.',
  QUOTA_STORAGE_EXCEEDED:
    'Delete stored content — files, documents, or memories — until the project is back under the cap; `meta.current_bytes` and `meta.limit` say by how much. Waiting does not help: a storage quota caps a stored total, not a rate. Alternatively raise the cap with `{{PATCH /quotas/{quota_id}}}`, or switch it to `monitor` mode to stop blocking while you measure.',
  TOOL_EGRESS_BLOCKED:
    'The deployment only makes outbound requests to publicly routable addresses, and this destination is not one — `meta.tool_url` names it and `meta.tool_address` the address it resolved to. Point the tool, webhook or provider `base_url` at a public host, or have the operator list this destination in TOOL_EGRESS_ALLOWED_HOSTS. It is not a permissions problem: no policy grants it.',
  TOOL_RESPONSE_TOO_LARGE:
    "The target's answer is over this deployment's ceiling (`meta.max_bytes`). Ask the target for less (a page, a filter, a smaller file), or ask the operator to raise `TOOL_RESPONSE_MAX_BYTES`.",
  BUILTIN_ACTION_FAILED:
    "Read the error's own `code` and `message`: the deployment's builtin action decided this answer, and it says what to change.",
  MCP_TOOL_ERROR:
    'The MCP server answered the call with a failure rather than a result — `meta.mcp_tool` names the tool and `meta.mcp_url` the server, and `meta.upstream_code` the code it answered, when it answered one. The message carries what the server said; fix the arguments or the server-side condition it names, then retry. The call reached the server, so this is not a connectivity or allowlist problem.',
  AI_PROVIDER_ERROR:
    'The upstream model provider failed, not this server. Check the provider credential and the account behind it (credits, rate limits, model access), then retry with backoff.',
  SHARED_AI_PROVIDER_ERROR:
    "The provider another project shares with this one failed, not this server, and its credential and account are the sharing project's. Retry with backoff; a failure that persists is the sharing project's to fix, or move the caller to a provider this project holds.",
  REPLAY_REFUSED:
    'The stored history the turn replays is what the provider refused, so retrying the same session fails the same way. `history_refused`: fork the session at a `position` before the message the provider objects to, within `meta.replayed_window`, with {{POST /sessions/{session_id}/fork}}, or start a new session. `context_too_long`: lower the session `max_context_messages` with {{PATCH /sessions/{session_id}}}, fork, or start a new session. `request_refused`: read the failed generation with {{GET /generations/{generation_id}}}.',
  OUTPUT_SCHEMA_VALIDATION_FAILED:
    'The model answered and the answer does not satisfy `output_schema` — the violated field is named in the message. Retrying the same request bills a second call to reach the same answer; loosen the schema, or make the instructions name the shape the model keeps missing.',
  MAX_STEPS_REACHED:
    'Raise `max_steps` with `{{PATCH /agents/{agent_id}}}`, or make the instructions reach the answer in fewer tool calls. An agent whose `tool_choice` forces a tool cannot answer on its last step: use `"auto"` and force specific steps with `step_rules`.',
  AI_PROVIDER_FUNCTIONALITY_UNSUPPORTED:
    "Do not retry the same request. Send the input in a form the provider takes (`meta.functionality` names what it refused), send it to an agent on another AI provider, or declare the model's `model_input_modalities` so a part it cannot read is refused by name.",
  AI_PROVIDER_MISCONFIGURED:
    "The provider record is missing something it needs to make a call — usually the API key secret or the base URL. A `bedrock` or `vertex` record linking no credential is this too: it would sign with the deployment's own, which only an operator may allow. Update the AI provider and retry.",
  INPUT_MODALITY_UNSUPPORTED:
    "Send the part to a model whose AI provider's `model_input_modalities` lists its modality, or ingest the file and send it as a `document` part, which the model reads as text.",
  INPUT_LIMIT_EXCEEDED:
    "Send a smaller or shorter file, fewer pages or fewer file parts than the model's limit (`meta.max`), split the input across turns, or send it to a model whose AI provider's `model_input_limits` allows it.",
  MEDIA_PARSE_FAILED:
    "Send the audio or video in a container whose duration can be read (WAV, MP3, AAC (ADTS), FLAC, Ogg Opus or Vorbis, MP4, WebM), or send it to a model whose AI provider's `model_input_limits` declares no `max_duration_seconds` for it.",
  MODEL_NOT_OFFERED:
    "Name one of the provider's `model_aliases` (read the AI provider), or have someone who may update it add the alias or clear `model_aliases_only`.",
  EMBEDDING_NOT_CONFIGURED:
    'Knowledge search needs an embedding model. Configure one on the project or the AI provider before ingesting or searching.',
  TOOL_UNREACHABLE:
    "Check the tool's URL and that its host is reachable from the server; the message names the network failure. A timeout or a dropped connection may succeed on retry.",
  EXPRESSION_FAILED:
    'Fix the JSON Logic expression the message names: an unknown operator, or a `throw` the expression reached with the data it was given.',
  INGESTION_FAILED:
    'Read the message for the cause, fix the file or its ingestion rule, and ingest the document again.',
  INGESTION_TIMEOUT:
    'Ingest the document again. A large file or a busy worker can outlast the window; raise `INGESTION_STALL_TIMEOUT_MS` when it does so repeatedly.',
  INGESTION_CALLBACK_INVALID_TOKEN:
    "This endpoint reads no `Authorization` header. Post to `callback.url` from the converter's latest input as given: it carries `callback.token` as the `token` query parameter. A re-ingest issues a new token, and one older than `CONVERSION_STALL_TIMEOUT_MS` is refused.",
  CONVERSION_TIMEOUT:
    "Check that the converter calls back to the document's callback URL, then ingest the document again. Raise `CONVERSION_STALL_TIMEOUT_MS` for a converter that legitimately takes longer.",
  EVAL_SCORING_FAILED:
    "Read the message for the scorer's failure, fix the scorer's configuration, and run the eval again.",
  EVAL_RUN_DEFINITION_MISSING:
    'The run cannot be scored. Start a new run of the eval with {{POST /evals/{eval_id}/runs}}; it records the definition it is scored by.',
  EVAL_RUN_ABANDONED:
    'Start the run again with {{POST /evals/{eval_id}/runs}}. A synchronous run whose client disconnected is abandoned; start a long run with `wait: false` and poll it instead.',
  PROBE_FAILED:
    'Read `meta.failed` for each probe that did not hold, fix the scorer or the probe, check it with {{POST /evals/{eval_id}/probes}}, then start the run again.',
  TOOL_CALL_FAILED:
    'Read `meta` for what the tool raised. The turn went on with the failure as the call result, so fix the tool or its target for the next turn.',
  INTERNAL_ERROR:
    'Retry with backoff. The underlying exception is logged server-side and deliberately never forwarded, so the response carries nothing further to act on.',
  NOT_IMPLEMENTED:
    'The operation exists in the contract but is not implemented on this deployment. Retrying will not change the outcome.',
  REQUEST_REJECTED:
    'The HTTP layer rejected the request before it reached a handler — path, method, content type, or size. The message names the reason; `{{openapi_document}}` lists every path and method.',
  GENERATION_NOT_AWAITING_TOOL_OUTPUTS:
    'Read the generation for its current status. A generation that pauses again answers `requires_action` with new tool call ids; submit outputs for those.',
  GENERATION_ALREADY_IN_PROGRESS:
    'A generation is already running for this target. Poll it to completion, or cancel it, before starting another.',
  SINGLE_SESSION_CONFLICT:
    'The agent allows one open session per actor. Reuse the session named in `meta.session_id`, or close it first.',
  SESSION_EXPIRED:
    "Open a new session; an expired one cannot be revived. Raise the agent's session TTL if this happens sooner than the workload needs.",
  NO_MESSAGE_TO_ANSWER:
    'Add a message first ({{POST /sessions/{session_id}/messages}} or {{POST /conversations/{conversation_id}/messages}}), then generate again.',
  SESSION_CLOSED:
    'The session is closed and accepts no further messages. Open a new one, or fork this one to keep its history.',
  MEMORY_ALREADY_INVALIDATED:
    'The fact is already out of every read. Read the memory by id to see whether a supersede replaced it, and retract the memory that replaced it if that is the one that no longer holds.',
  DOCUMENT_PATH_OUTSIDE_PREFIX:
    'Give a `path` under `meta.path_prefix`; a create without one lands at the project root, outside every narrower pin.',
  DOCUMENT_ALREADY_WITHDRAWN:
    'The document is already out of every default read. To bring it back, restore the version before the withdrawal.',
  TRIGGER_FIRING_ABANDONED:
    'The dispatch did not survive long enough to record an outcome. Check the target named by the trigger for work that ends the process, then re-fire the trigger manually.',
  TASK_MIGRATION_STATE_UNMAPPED:
    'Add `state_map: { "<meta.state>": "<a state the target version declares>" }` to the migration.',
  TASK_DEPENDENCY_CYCLE:
    'Remove one dependency along `meta.path`, or add the dependency the other way round.',
  TASK_DEPENDENCY_SELF: 'Name a different task in `depends_on_task_id`.',
  TASK_DEPENDENCY_TARGET_NOT_FOUND:
    'Name a task of the same project in `depends_on_task_id`.',
  TASK_DEPENDENCY_CLOSED:
    'Add the dependency to an open task; a closed task waits on nothing.',
  TASK_LINK_SELF: 'Name a different task in `to_task_id`.',
  TASK_LINK_TARGET_NOT_FOUND:
    'Name a task of the same project in `to_task_id`.',
  TASK_GRAPH_TOO_LARGE:
    'Narrow the graph with `upstream_of`, `status=open`, `workflow_id` or `metadata`, or page through {{GET /tasks}} with the same filters.',
  TASK_STATE_FULL:
    'Move a task out of the state `meta.state` names, then retry; or raise its `max_tasks` with {{PATCH /workflows/{workflow_id}}} and move the task onto that version with {{POST /tasks/{task_id}/migrate}}.',
  TASK_MIGRATION_CONFLICT:
    'Let the dispatch settle or resolve the pending approval, then migrate again; a closed task stays on its version.',
  VERSION_CONFLICT:
    'Re-read the resource, re-apply the change on top of the version `meta.current_version` names, and retry with that version. A retry of the same body against the same stale version conflicts again.',
  QUERY_TIMEOUT:
    'Narrow the query: on a collection listing, add an equality or `in` condition to `?data=` or a `?tags=` pair so the index narrows the rows a range is evaluated on; on a search, scope it with `document_paths`, `memory_store_ids` or `tags`. Or lower `limit`. Retrying the same query times out again.',
  CONVERSATION_POSITION_CONFLICT:
    'Retry the write unchanged: nothing was stored, and the retry resolves its position again.',
  NAME_CONFLICT:
    'A resource with this name already exists in the project. Pick another name, or update the existing resource instead of creating a second one.',
  IDEMPOTENCY_KEY_REUSED:
    'Send the changed request under a new `idempotency_key`; repeating the original body under this key replays what it already names.',
  PLAYBOOK_VALIDATION_FAILED:
    'Fix every problem `meta.problems` lists and retry. `{{POST /playbooks/validate}}` answers the same check without writing.',
  PLAYBOOK_HAS_CASES:
    'Delete the playbook’s cases first, or keep the playbook and stop creating cases from it.',
  PLAYBOOK_HAS_DEPENDENTS:
    'Remove the upstream from every playbook `meta.playbooks` lists, or delete those playbooks, then retry.',
  PLAYBOOK_CASE_HAS_DEPENDENTS:
    'Delete the cases `meta.cases` lists first; a binding is fixed for the life of the dependent case.',
  PLAYBOOK_CASE_UPSTREAM_INVALID:
    "Read the target version's `definition.upstreams` and pass `upstreams` with one case id per declared name the case does not already bind (all of them at create), each a case of that playbook belonging to the same actor. With `meta.playbook_id`, create the actor's case of that playbook first, then retry.",
  PLAYBOOK_INPUT_INVALID:
    "Read the case's `nodes` for the inputs its version declares and which of them are filled by a person; correct the value to its input's schema.",
  PLAYBOOK_INPUT_CONFLICT:
    'Re-read the case, decide each conflicting field against its current value, and retry with the revisions `meta.conflicts` names.',
  WORK_AUTHORITY_MISSING:
    'Start the work again with a credential that can run it; work runs only under the authority stored when it started.',
  ON_BEHALF_OF_INVALID:
    'Forward the tool assertion of the call being served unchanged, within its lifetime, with the API key of the project it names; or drop the header to write as the key.',
  PLAYBOOK_NODE_NOT_RUNNABLE:
    'Read the case: fill what `missing` names, wait for the nodes `blocked_by` names, or confirm a `confirm` node instead of running it. A `running` node settles on its own; a `waiting` one settles when the task or run its `run` names closes or ends.',
  PLAYBOOK_EXECUTION_INTERRUPTED:
    'Run the node again with `{{POST /playbook-cases/{case_id}/nodes/{node}/run}}` once whatever its executor called is known not to need undoing.',
  PLAYBOOK_CASE_PAUSED:
    'Resume the case with `{{POST /playbook-cases/{case_id}/resume}}`, then retry.',
  PLAYBOOK_CASE_NOT_PAUSED: 'Nothing to do: the case is already running.',
  PLAYBOOK_SELF_WRITE:
    "Return the value as the executor's result instead: it becomes the node's output, which the nodes reading it take as input.",
  PLAYBOOK_NODE_NOT_CONFIRMABLE:
    'Read the case: confirm only a `confirm` node, after filling what `missing` names and once the nodes `blocked_by` names are `done`.',
  PLAYBOOK_NODE_NOT_EXPORTABLE:
    "Wait for the node to settle, or run it again if it `failed`; to export an earlier output, name its `revision` from the case's entries.",
  PLAYBOOK_EXPORT_FAILED:
    "Read the export's `error`, make the transformation's tool answer a file (`execute.response_mode: base64`), and export the node again.",
  PLAYBOOK_EXPORT_FORMAT_MISMATCH:
    "Make the tool answer the content type of the transformation's `format`, or declare the format it produces, and export the node again.",
  PLAYBOOK_EXPORT_INTERRUPTED:
    'Export the node again with `{{POST /playbook-cases/{case_id}/nodes/{node}/exports}}`.',
  PLAYBOOK_CASE_BUSY:
    'Wait for the executions `meta.executions` names to settle — close a workflow task, or let an orchestration run end — then retry the upgrade.',
  PLAYBOOK_EXECUTION_FAILED:
    "Read the execution's `error` and the run it names in `run_id`, fix the executor, and run the node again.",
  ORCHESTRATION_VALIDATION_FAILED:
    'The orchestration graph is not runnable as declared. `meta` names the failing node or edge; `{{POST /orchestrations/validate}}` reports every problem at once.',
  ORCHESTRATION_CYCLE_DETECTED:
    'The graph has a cycle, so no topological order exists. Break the cycle named in `meta` — a loop belongs in a workflow, not a DAG.',
  TRIGGER_INTERVAL_BELOW_FLOOR:
    "Space the `cron`'s firings at least `meta.min_trigger_interval_seconds` apart, or ask an admin to lower the floor with `{{PATCH /projects/{project_id}}}`.",
  ORCHESTRATION_RUN_DEPTH_LIMIT:
    'Nesting is recursing: follow `parent_orchestration_run_id` up from the failed run to find the `sub_orchestration` (or `loop`) node that names a graph already in the chain, and repoint it. If the composition is legitimately this deep, raise the project bound with `{{PATCH /projects/{project_id}}}` (`max_orchestration_run_depth`) — `meta.limit_source` says whether the project or the deployment set the number that refused it.',
  UPLOAD_TOKEN_EXPIRED:
    'Request a fresh upload token; tokens are single-use and short-lived by design.',
  UPLOAD_TOKEN_USED:
    'This upload token has already been redeemed. Request a new one for another upload.',
  UNSUPPORTED_FILE_TYPE:
    "The file's media type has no parser on this deployment. Convert it to a supported type, or add an ingestion rule that does.",
  UPLOAD_TOO_LARGE:
    'Send a file within `meta.limit`. For a larger one, request a token with a larger `max_bytes` from {{POST /files/presigned-url}}, up to the deployment ceiling an operator sets in `FILE_UPLOAD_MAX_BYTES`.',
  UPLOAD_CONTENT_TYPE_MISMATCH:
    'Send the upload with `Content-Type` set to `meta.expected`, or request a token for the type you have from {{POST /files/presigned-url}}.',
  UPLOAD_LENGTH_REQUIRED:
    'Send the body with a `Content-Length` header (a file or buffer body sets it); a streamed body of unknown length cannot be bounded before it is stored.',
  FILE_TOO_LARGE_FOR_SYNC:
    'The file is too large to parse inside the request. Call the same operation without `wait=true` and poll the handle it returns.',
  BOOTSTRAP_ALREADY_COMPLETED:
    'The first admin already exists, so bootstrap is closed for good. Sign in instead, and create further users with `{{POST /users}}`.',
  AGENT_HAS_DEPENDENTS:
    'Delete the deciders that name the agent (`meta.decider_count`), or point them at another agent with `{{PATCH /deciders/{decider_id}}}`; they block deletion even under `force=true`. Generations, traces, accepted shares and ingestion rules block only until `force=true`.',
  AI_PROVIDER_HAS_DEPENDENTS:
    'Delete or repoint the agents, chats, model routes and forwarding AI providers that reference the provider, then delete it; `force` does not override them. Price overrides, usage records and accepted shares (`meta.forcible`) block only until `force=true`, which drops the overrides, unlinks usage history and revokes the shares.',
  FILE_NOT_INGESTIBLE:
    'Upload a copy of the file without `expires_in`, `expires_at` or `delete_after` to ingest it.',
  FILE_CONSUMED:
    'Upload the file again for this generation: a single-use file is read by one generation only.',
  FILE_ALREADY_INGESTED:
    'Re-process the existing document with `{{POST /documents/{document_id}/ingest}}` (`meta.document_id`), or upload a new copy of the file to ingest it separately.',
  CONVERTER_FAILED:
    'The message names the converter and how it failed. A tool converter that defers with `{ status: "pending" }` runs only without `wait=true`; otherwise fix the converter\'s tool or agent and ingest again.',
  ORCHESTRATION_RUN_PAUSED:
    'Resume the run with `{{POST /orchestration-runs/{orchestration_run_id}/resume}}`, then retry.',
  OUTPUT_SCHEMA_STREAMING_UNSUPPORTED:
    'Set `stream` to false, or remove `output_schema` from the agent or the request.',
  SECRET_NOT_DECRYPTABLE:
    'Rotate the secret to replace it, or have the deployment operator restore the original `SECRETS_ENCRYPTION_KEY`, which recovers every secret written under it.',
  INVALID_TOOL_CONTEXT_KEY:
    'Rename the `tool_context` keys in `meta.keys` so each maps to a header of its own.',
  MISSING_TOOL_CONTEXT_KEY:
    'Send a `tool_context` carrying `meta.key`, or call the tool through an entry point that forwards one.',
  SIMILARITY_SOURCE_NOT_EMBEDDED:
    'Retry once the source is embedded: poll {{GET /documents/{document_id}/status}} until a document is `ready`. A source written while the embedding provider was unreachable has no vector until it is re-ingested or rewritten; search with `query` meanwhile. A task is embedded only while the `task_retrieval` of its project is `embed`: set it with {{PATCH /projects/{project_id}}}, then rewrite the task.',
};

/**
 * The fallback hint for a status class. Deliberately short and generic: it is
 * the hint a code gets when nothing more specific is known about it, so it must
 * be true of every code that shares the status.
 */
export const STATUS_RESOLUTIONS: Record<number, string> = {
  400: 'Fix the request and retry — the payload, parameters, or referenced ids are invalid. Compare the request against the operation in `{{openapi_document}}`.',
  401: 'Authenticate the request: send a valid bearer token or project API key in the `Authorization` header.',
  403: 'The credential is authenticated but lacks this action, or is scoped to another project. Grant the action in an IAM policy, or use a credential that has it.',
  404: 'Check the id and the project the credential can see, then retry. Listing the collection confirms whether the resource exists.',
  409: 'The request is well-formed but the resource is not in a state that allows it. Resolve the conflicting state named in the message, then retry.',
  410: 'The resource existed and is gone for good. Create a new one; retrying against this id will keep failing.',
  411: 'Send the request with a `Content-Length` header; this route bounds the body by its declared size before reading it.',
  413: 'The payload exceeds the accepted size. Send less in one request, or use the upload flow for large bodies.',
  415: 'Send the body with the content type the operation accepts; the message names it.',
  422: 'The request was accepted and then could not be carried out. The failure is in the work, not the request shape — read `meta` and the trace for which step failed before retrying.',
  429: 'Back off and retry after the window named by `Retry-After`.',
  500: 'Retry with backoff. If it persists, the server log carries the detail the response deliberately omits.',
  501: 'Not implemented on this deployment. Retrying will not change the outcome.',
  502: 'An upstream dependency failed rather than this server itself. Retry with backoff and check that dependency.',
  503: 'A capability this operation needs is not configured on this deployment. Configure it — the message names which — rather than retrying.',
};

/**
 * The last-resort hint, for a code the registry does not know — `resolutionFor`
 * takes a plain string so the docs generators and log lines can call it, which
 * means "not a registered code" is a reachable input, not a defensive branch.
 */
export const DEFAULT_RESOLUTION = (): string => {
  return `Read \`code\` against the catalog at ${docsBaseUrl()}/errors.json to decide how to proceed.`;
};

/**
 * Built once from the registry. Keyed by plain string so a caller that only has
 * the code as text — the docs generators, a log line — can look it up without
 * narrowing to `ErrorCode` first.
 */
const STATUS_BY_CODE = new Map<string, number>(
  Object.entries(ERROR_CODES).map(([code, entry]) => {
    return [code, entry.httpStatus];
  })
);

const hintTemplateFor = (args: { code: string; wireCode?: string }): string => {
  const declaredDenial =
    args.wireCode === undefined ? undefined : denialCodeHint(args.wireCode);
  const chosen =
    declaredDenial ??
    errorHintOverride({ code: args.code }) ??
    ERROR_RESOLUTIONS[args.code];
  if (chosen) return chosen;

  const status = STATUS_BY_CODE.get(args.code);
  return (
    (status !== undefined ? STATUS_RESOLUTIONS[status] : undefined) ??
    DEFAULT_RESOLUTION()
  );
};

/**
 * What a caller should do about `code`, rendered under the deployment's route
 * prefix. Never empty — the deployment's override, else an explicit entry,
 * else the status-class fallback, else `DEFAULT_RESOLUTION`.
 */
export const resolutionFor = (args: {
  code: string;
  /** A wire code the deployment declares as a denial code takes its hint. */
  wireCode?: string;
}): string => {
  return renderHint({ template: hintTemplateFor(args) });
};

/** The reference-page anchor for `code`, as an absolute URL. */
export const docsUrlFor = (args: { code: string }): string => {
  return `${errorCodesDocsUrl()}#${args.code.toLowerCase()}`;
};
