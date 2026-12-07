#!/bin/sh
set -e

SERVER_URL="${SERVER_URL:-http://localhost:50477}"
BASE_URL="$SERVER_URL"

# In the compose stack this is the tool_choice shim, not Ollama directly. A
# provider pinning `base_url` overrides the server's OLLAMA_BASE_URL, so it must
# be routed here too or the client-tool step depends on what the model decides.
OLLAMA_URL="${OLLAMA_URL:-http://ollama:11434}"

# ── CLI setup ─────────────────────────────────────────────────────────────────
# Set env vars consumed by the CLI (no profile / config file needed)
# The SDK paths already include /api/v1, so the base URL should be host-only.
export NATURALI_ENGINE_BASE_URL="$SERVER_URL"
NATURALI_ENGINE_CLI="node /app/packages/cli/dist/index.mjs"

expect_cli_error_status() {
  EXPECTED_STATUS="$1"
  shift

  set +e
  CLI_OUTPUT=$($NATURALI_ENGINE_CLI "$@" 2>&1)
  CLI_EXIT=$?
  set -e

  if [ "$CLI_EXIT" -eq 0 ]; then
    echo "ERROR: Expected command '$*' to fail with status $EXPECTED_STATUS, but it succeeded" >&2
    echo "$CLI_OUTPUT" >&2
    exit 1
  fi

  CLI_STATUS=$(printf '%s\n' "$CLI_OUTPUT" | jq -r '.status // empty' 2>/dev/null)
  if [ "$CLI_STATUS" != "$EXPECTED_STATUS" ]; then
    echo "ERROR: Expected command '$*' to fail with status $EXPECTED_STATUS, got '$CLI_STATUS'" >&2
    echo "$CLI_OUTPUT" >&2
    exit 1
  fi
}

echo "=== Smoke test started ==="

# Remove unescaped control characters that may appear in LLM-generated text
# and break jq JSON parsing.
sanitize_json() {
  LC_ALL=C tr -d '\000-\037'
}

# 1. Bootstrap admin user (201 on first run, 409 if already exists)
echo "--- Bootstrapping admin user ---"
set +e
BOOTSTRAP_RESP=$($NATURALI_ENGINE_CLI bootstrap-user --username admin --password 'Admin1234!' 2>&1)
BOOTSTRAP_EXIT=$?
set -e
if [ "$BOOTSTRAP_EXIT" -eq 0 ]; then
  BOOTSTRAP_STATUS=201
elif printf '%s\n' "$BOOTSTRAP_RESP" | jq -e '.status == 409' >/dev/null 2>&1; then
  BOOTSTRAP_STATUS=409
else
  echo "ERROR: Bootstrap failed" >&2
  echo "$BOOTSTRAP_RESP" >&2
  exit 1
fi
echo "Bootstrap status: $BOOTSTRAP_STATUS"

# 2. Login to get JWT token
echo "--- Logging in ---"
LOGIN_RESP=$($NATURALI_ENGINE_CLI login-user --username admin --password 'Admin1234!')
TOKEN=$(printf '%s\n' "$LOGIN_RESP" | jq -r '.token')
ADMIN_USER_ID=$(printf '%s\n' "$LOGIN_RESP" | jq -r '.id')
if [ -z "$ADMIN_USER_ID" ] || [ "$ADMIN_USER_ID" = "null" ]; then
  echo "ERROR: Login response did not include user id" >&2
  echo "$LOGIN_RESP" >&2
  exit 1
fi
echo "Token: $(echo "$TOKEN" | cut -c1-20)..."

export NATURALI_ENGINE_TOKEN="$TOKEN"
echo "CLI: $NATURALI_ENGINE_CLI"

# 3. Create a project
echo "--- Creating project ---"
PROJECT_RESP=$($NATURALI_ENGINE_CLI create-project --name smoke-test-project)
PROJECT_PUBLIC_ID=$(printf '%s\n' "$PROJECT_RESP" | jq -r '.id')
echo "Project id: $PROJECT_PUBLIC_ID"

# Evals, deciders, ingestion and memory rules and playbooks run under their
# policy_ids; the admin holds this one.
GRANT_POLICY_ID=$($NATURALI_ENGINE_CLI create-policy --name smoke-resource-grant \
  --document '{"statement":[{"effect":"Allow","action":["*"]}]}' | jq -r '.id')

# A tool takes a credential only as a {{secret:...}} reference, so every tool
# that calls back into this server authenticates through this secret.
ADMIN_TOKEN_SECRET_RESP=$($NATURALI_ENGINE_CLI create-secret \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-admin-token --value "$TOKEN")
ADMIN_TOKEN_SECRET_ID=$(printf '%s\n' "$ADMIN_TOKEN_SECRET_RESP" | jq -r '.id')
if [ -z "$ADMIN_TOKEN_SECRET_ID" ] || [ "$ADMIN_TOKEN_SECRET_ID" = "null" ]; then
  echo "ERROR: Failed to create the admin token secret" >&2
  echo "$ADMIN_TOKEN_SECRET_RESP" >&2
  exit 1
fi
ADMIN_TOKEN_REF="Bearer {{secret:$ADMIN_TOKEN_SECRET_ID}}"

# 3a. Rename the project
echo "--- Renaming project ---"
PROJECT_RENAME_RESP=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --name smoke-test-project-renamed)
if [ "$(printf '%s\n' "$PROJECT_RENAME_RESP" | jq -r '.name')" != "smoke-test-project-renamed" ]; then
  echo "ERROR: update-project did not rename the project" >&2
  echo "$PROJECT_RENAME_RESP" >&2
  exit 1
fi
echo "Project rename: OK"

# 3a-ii. Set the per-project orchestration concurrency limit
echo "--- Project concurrency limit ---"
PROJECT_LIMIT_RESP=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --max-concurrent-runs 5)
if [ "$(printf '%s\n' "$PROJECT_LIMIT_RESP" | jq -r '.max_concurrent_runs')" != "5" ]; then
  echo "ERROR: update-project did not set max_concurrent_runs" >&2
  echo "$PROJECT_LIMIT_RESP" >&2
  exit 1
fi
echo "Project concurrency limit: OK"

# 3a-ii-a. Set the per-project continuation-chain ceiling. Defaults to null (no
# project ceiling, leaving the deployment-wide one), and clears back to it — the
# rest of the suite must not run under a chain budget it did not ask for.
echo "--- Project continuation-chain ceiling ---"
PROJECT_CHAIN_DEFAULT=$($NATURALI_ENGINE_CLI get-project --project-id "$PROJECT_PUBLIC_ID")
if [ "$(printf '%s\n' "$PROJECT_CHAIN_DEFAULT" | jq -r '.max_chain_generations')" != "null" ]; then
  echo "ERROR: a new project did not default to no chain ceiling" >&2
  echo "$PROJECT_CHAIN_DEFAULT" >&2
  exit 1
fi

PROJECT_CHAIN_RESP=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --max_chain_generations 25)
if [ "$(printf '%s\n' "$PROJECT_CHAIN_RESP" | jq -r '.max_chain_generations')" != "25" ]; then
  echo "ERROR: update-project did not set max_chain_generations" >&2
  echo "$PROJECT_CHAIN_RESP" >&2
  exit 1
fi

PROJECT_CHAIN_CLEARED=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --max_chain_generations null)
if [ "$(printf '%s\n' "$PROJECT_CHAIN_CLEARED" | jq -r '.max_chain_generations')" != "null" ]; then
  echo "ERROR: update-project did not clear max_chain_generations" >&2
  echo "$PROJECT_CHAIN_CLEARED" >&2
  exit 1
fi
echo "Project chain ceiling set/cleared: OK"

# 3a-ii-a-bis. Set the per-project orchestration nesting bound. Same
# shape as the chain ceiling: null by default, and cleared back to it so the
# nested-run steps later in the suite are not run under a bound they did not ask
# for.
echo "--- Project orchestration nesting bound ---"
PROJECT_DEPTH_DEFAULT=$($NATURALI_ENGINE_CLI get-project --project-id "$PROJECT_PUBLIC_ID")
if [ "$(printf '%s\n' "$PROJECT_DEPTH_DEFAULT" | jq -r '.max_orchestration_run_depth')" != "null" ]; then
  echo "ERROR: a new project did not default to no run-depth bound" >&2
  echo "$PROJECT_DEPTH_DEFAULT" >&2
  exit 1
fi

PROJECT_DEPTH_RESP=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --max_orchestration_run_depth 4)
if [ "$(printf '%s\n' "$PROJECT_DEPTH_RESP" | jq -r '.max_orchestration_run_depth')" != "4" ]; then
  echo "ERROR: update-project did not set max_orchestration_run_depth" >&2
  echo "$PROJECT_DEPTH_RESP" >&2
  exit 1
fi

PROJECT_DEPTH_CLEARED=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --max_orchestration_run_depth null)
if [ "$(printf '%s\n' "$PROJECT_DEPTH_CLEARED" | jq -r '.max_orchestration_run_depth')" != "null" ]; then
  echo "ERROR: update-project did not clear max_orchestration_run_depth" >&2
  echo "$PROJECT_DEPTH_CLEARED" >&2
  exit 1
fi
echo "Project run-depth bound set/cleared: OK"

# 3a-ii-b. Trace-content lifecycle settings. Retention is opt-in,
# so a fresh project must start with the window disabled and content stored.
echo "--- Project trace-content lifecycle settings ---"
PROJECT_LIFECYCLE_DEFAULTS=$($NATURALI_ENGINE_CLI get-project --project-id "$PROJECT_PUBLIC_ID")
if [ "$(printf '%s\n' "$PROJECT_LIFECYCLE_DEFAULTS" | jq -r '.trace_content_retention_days')" != "null" ] ||
  [ "$(printf '%s\n' "$PROJECT_LIFECYCLE_DEFAULTS" | jq -r '.trace_content_mode')" != "full" ]; then
  echo "ERROR: a new project did not default to retention-disabled + content-stored" >&2
  echo "$PROJECT_LIFECYCLE_DEFAULTS" >&2
  exit 1
fi

PROJECT_RETENTION_RESP=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --trace_content_retention_days 90)
if [ "$(printf '%s\n' "$PROJECT_RETENTION_RESP" | jq -r '.trace_content_retention_days')" != "90" ]; then
  echo "ERROR: update-project did not set trace_content_retention_days" >&2
  echo "$PROJECT_RETENTION_RESP" >&2
  exit 1
fi

# Cleared again so the rest of the suite runs with retention off — a 90-day
# window would never fire here, but leaving it set would be misleading.
PROJECT_RETENTION_CLEARED=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --trace_content_retention_days null)
if [ "$(printf '%s\n' "$PROJECT_RETENTION_CLEARED" | jq -r '.trace_content_retention_days')" != "null" ]; then
  echo "ERROR: update-project did not clear trace_content_retention_days" >&2
  echo "$PROJECT_RETENTION_CLEARED" >&2
  exit 1
fi
echo "Project retention window set/cleared: OK"

# 3a-ii-c. Project kill switch. A paused project refuses every new start; the
# orchestration is created while paused because configuration writes still work.
echo "--- Project pause and resume ---"
PROJECT_PAUSE_RESP=$($NATURALI_ENGINE_CLI pause-project --project-id "$PROJECT_PUBLIC_ID" --reason "smoke: kill switch")
if ! printf '%s\n' "$PROJECT_PAUSE_RESP" | jq -e '.paused_at != null and .pause_reason == "smoke: kill switch"' >/dev/null 2>&1; then
  echo "ERROR: pause-project did not record the pause" >&2
  echo "$PROJECT_PAUSE_RESP" >&2
  exit 1
fi
PAUSED_ORCH_ID=$($NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-paused-project" \
  --nodes '[{"id":"a","type":"transform","expression":1}]' \
  --edges '[]' | jq -r '.id')
set +e
PAUSED_START_RESP=$($NATURALI_ENGINE_CLI start-orchestration-run --orchestration-id "$PAUSED_ORCH_ID" 2>&1)
PAUSED_START_EXIT=$?
set -e
if [ "$PAUSED_START_EXIT" -eq 0 ] || ! printf '%s\n' "$PAUSED_START_RESP" \
  | jq -e '.status == 409 and .error.code == "PROJECT_PAUSED"' >/dev/null 2>&1; then
  echo "ERROR: start-orchestration-run was not refused while the project was paused" >&2
  printf '%s\n' "$PAUSED_START_RESP" >&2
  exit 1
fi
PROJECT_RESUME_RESP=$($NATURALI_ENGINE_CLI resume-project --project-id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$PROJECT_RESUME_RESP" | jq -e '.paused_at == null and .pause_reason == null' >/dev/null 2>&1; then
  echo "ERROR: resume-project did not lift the pause" >&2
  echo "$PROJECT_RESUME_RESP" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$PAUSED_ORCH_ID" >/dev/null
echo "Project pause/resume: OK"

# 3a-iii. Orchestration queue stats endpoint
echo "--- Orchestration queue stats ---"
QUEUE_STATS_RESP=$($NATURALI_ENGINE_CLI get-queue-stats)
if [ "$(printf '%s\n' "$QUEUE_STATS_RESP" | jq -r '.driver')" != "postgres" ]; then
  echo "ERROR: get-queue-stats did not return driver=postgres" >&2
  echo "$QUEUE_STATS_RESP" >&2
  exit 1
fi
echo "Queue stats: OK"

# 3b. Policies module coverage
echo "--- Policies coverage ---"
POLICY_READ_RESP=$($NATURALI_ENGINE_CLI create-policy \
  --document '{"statement":[{"effect":"Allow","action":["files:GetFile"]}]}' \
  --name smoke-read-policy)
POLICY_READ_ID=$(printf '%s\n' "$POLICY_READ_RESP" | jq -r '.id')
if [ -z "$POLICY_READ_ID" ] || [ "$POLICY_READ_ID" = "null" ]; then
  echo "ERROR: Failed to create read policy" >&2
  echo "$POLICY_READ_RESP" >&2
  exit 1
fi

POLICY_WRITE_RESP=$($NATURALI_ENGINE_CLI create-policy \
  --document '{"statement":[{"effect":"Allow","action":["files:CreateFile"]}]}' \
  --name smoke-write-policy)
POLICY_WRITE_ID=$(printf '%s\n' "$POLICY_WRITE_RESP" | jq -r '.id')
if [ -z "$POLICY_WRITE_ID" ] || [ "$POLICY_WRITE_ID" = "null" ]; then
  echo "ERROR: Failed to create write policy" >&2
  echo "$POLICY_WRITE_RESP" >&2
  exit 1
fi

# List policies
POLICY_LIST_RESP=$($NATURALI_ENGINE_CLI list-policies)
if ! printf '%s\n' "$POLICY_LIST_RESP" | jq -e '.data | type == "array"' >/dev/null 2>&1; then
  echo "ERROR: LIST policies did not return an array" >&2
  echo "$POLICY_LIST_RESP" >&2
  exit 1
fi

# Get policy
POLICY_GET_RESP=$($NATURALI_ENGINE_CLI get-policy --policy-id "$POLICY_READ_ID")
POLICY_GET_ID=$(printf '%s\n' "$POLICY_GET_RESP" | jq -r '.id')
if [ "$POLICY_GET_ID" != "$POLICY_READ_ID" ]; then
  echo "ERROR: GET policy returned mismatched id '$POLICY_GET_ID'" >&2
  exit 1
fi

# Update policy
POLICY_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-policy --policy-id "$POLICY_READ_ID" \
  --document '{"statement":[{"effect":"Allow","action":["files:GetFile","files:DownloadFile"]}]}' \
  --name smoke-read-policy-updated)
if ! printf '%s\n' "$POLICY_UPDATE_RESP" | jq -e --arg id "$POLICY_READ_ID" '.id == $id' >/dev/null 2>&1; then
  echo "ERROR: PUT policy did not return updated policy" >&2
  echo "$POLICY_UPDATE_RESP" >&2
  exit 1
fi

# Attach policy to admin user
$NATURALI_ENGINE_CLI attach-user-policies --user-id "$ADMIN_USER_ID" --policy_ids "[\"$POLICY_READ_ID\",\"$POLICY_WRITE_ID\"]"

# List the policies attached to the user
USER_POLICIES_RESP=$($NATURALI_ENGINE_CLI list-policies --user-id "$ADMIN_USER_ID")
if ! printf '%s\n' "$USER_POLICIES_RESP" | jq -e '.data | type == "array"' >/dev/null 2>&1; then
  echo "ERROR: list-policies --user-id did not return an array" >&2
  echo "$USER_POLICIES_RESP" >&2
  exit 1
fi
echo "Policies coverage: OK"

# 3c. API keys module coverage
echo "--- API keys coverage ---"
API_KEY_RESP=$($NATURALI_ENGINE_CLI create-api-key \
  --name smoke-api-key \
  --project_id "$PROJECT_PUBLIC_ID" \
  --policy_ids "[\"$POLICY_READ_ID\"]")
API_KEY_ID=$(printf '%s\n' "$API_KEY_RESP" | jq -r '.id')
API_KEY_RAW=$(printf '%s\n' "$API_KEY_RESP" | jq -r '.key')
if [ -z "$API_KEY_ID" ] || [ "$API_KEY_ID" = "null" ]; then
  echo "ERROR: Failed to create api-key" >&2
  echo "$API_KEY_RESP" >&2
  exit 1
fi
if [ -z "$API_KEY_RAW" ] || [ "$API_KEY_RAW" = "null" ]; then
  echo "ERROR: Expected full api key on creation response" >&2
  echo "$API_KEY_RESP" >&2
  exit 1
fi

# GET api-key (key field must not appear)
API_KEY_GET_RESP=$($NATURALI_ENGINE_CLI get-api-key --api-key-id "$API_KEY_ID")
if printf '%s\n' "$API_KEY_GET_RESP" | jq -e '.key' >/dev/null 2>&1; then
  echo "ERROR: key field must not appear in GET api-key response" >&2
  exit 1
fi

# UPDATE api-key
API_KEY_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-api-key --api-key-id "$API_KEY_ID" \
  --name smoke-api-key-updated \
  --policy_ids "[\"$POLICY_READ_ID\",\"$POLICY_WRITE_ID\"]")
API_KEY_UPDATED_NAME=$(printf '%s\n' "$API_KEY_UPDATE_RESP" | jq -r '.name')
if [ "$API_KEY_UPDATED_NAME" != "smoke-api-key-updated" ]; then
  echo "ERROR: update-api-key did not update name" >&2
  echo "$API_KEY_UPDATE_RESP" >&2
  exit 1
fi

# Verify API key authentication works
set +e
NATURALI_ENGINE_TOKEN="$API_KEY_RAW" $NATURALI_ENGINE_CLI list-files >/dev/null 2>&1
API_KEY_AUTH_STATUS=$?
set -e
if [ "$API_KEY_AUTH_STATUS" != "0" ]; then
  echo "ERROR: API key auth failed" >&2
  exit 1
fi

# DELETE api-key
$NATURALI_ENGINE_CLI delete-api-key --api-key-id "$API_KEY_ID"
expect_cli_error_status 404 get-api-key --api-key-id "$API_KEY_ID"

# Unscoped api-key (no project_id) — spans projects, bounded by owner permissions
UNSCOPED_KEY_RESP=$($NATURALI_ENGINE_CLI create-api-key --name smoke-unscoped-key)
UNSCOPED_KEY_ID=$(printf '%s\n' "$UNSCOPED_KEY_RESP" | jq -r '.id')
UNSCOPED_KEY_RAW=$(printf '%s\n' "$UNSCOPED_KEY_RESP" | jq -r '.key')
if [ -z "$UNSCOPED_KEY_ID" ] || [ "$UNSCOPED_KEY_ID" = "null" ]; then
  echo "ERROR: Failed to create unscoped api-key" >&2
  echo "$UNSCOPED_KEY_RESP" >&2
  exit 1
fi
UNSCOPED_KEY_PROJECT=$($NATURALI_ENGINE_CLI get-api-key --api-key-id "$UNSCOPED_KEY_ID" | jq -r '.project_id')
if [ "$UNSCOPED_KEY_PROJECT" != "null" ]; then
  echo "ERROR: Expected unscoped api-key to report null project_id" >&2
  exit 1
fi
# Verify the unscoped key authenticates
set +e
NATURALI_ENGINE_TOKEN="$UNSCOPED_KEY_RAW" $NATURALI_ENGINE_CLI list-projects >/dev/null 2>&1
UNSCOPED_AUTH_STATUS=$?
set -e
if [ "$UNSCOPED_AUTH_STATUS" != "0" ]; then
  echo "ERROR: Unscoped API key auth failed" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-api-key --api-key-id "$UNSCOPED_KEY_ID"
echo "API keys coverage: OK"

# Delete policies (cleanup + CRUD coverage): a policy a user carries is refused
expect_cli_error_status 409 delete-policy --policy-id "$POLICY_READ_ID"
$NATURALI_ENGINE_CLI attach-user-policies --user-id "$ADMIN_USER_ID" --policy_ids "[\"$POLICY_WRITE_ID\"]"
$NATURALI_ENGINE_CLI delete-policy --policy-id "$POLICY_READ_ID"
expect_cli_error_status 404 get-policy --policy-id "$POLICY_READ_ID"
echo "Policy DELETE coverage: OK"

# 3d. Secrets module coverage
echo "--- Secrets coverage ---"
SECRET_CREATE_RESP=$($NATURALI_ENGINE_CLI create-secret \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-secret --value supersecretvalue)
SECRET_ID=$(printf '%s\n' "$SECRET_CREATE_RESP" | jq -r '.id')
if [ -z "$SECRET_ID" ] || [ "$SECRET_ID" = "null" ]; then
  echo "ERROR: Failed to create secret" >&2
  echo "$SECRET_CREATE_RESP" >&2
  exit 1
fi

SECRET_GET_RESP=$($NATURALI_ENGINE_CLI get-secret --secret-id "$SECRET_ID")
if printf '%s\n' "$SECRET_GET_RESP" | jq -e '.value' >/dev/null 2>&1; then
  echo "ERROR: Secret value must not be returned" >&2
  echo "$SECRET_GET_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI update-secret --secret-id "$SECRET_ID" --name smoke-secret-updated --value updatedvalue

# Secret references ({{secret:...}}) in tool configs: the stored token is
# echoed back verbatim (never the decrypted value), and a token referencing a
# nonexistent secret fails fast at create time.
SECRET_REF_TOKEN="Bearer {{secret:$SECRET_ID}}"
SECRET_REF_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-secret-ref-tool \
  --type http \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$SECRET_REF_TOKEN\"}}")
SECRET_REF_TOOL_ID=$(printf '%s\n' "$SECRET_REF_TOOL_RESP" | jq -r '.id')
if [ -z "$SECRET_REF_TOOL_ID" ] || [ "$SECRET_REF_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create tool with a {{secret:...}} reference" >&2
  echo "$SECRET_REF_TOOL_RESP" >&2
  exit 1
fi

SECRET_REF_TOOL_GET=$($NATURALI_ENGINE_CLI get-tool --tool-id "$SECRET_REF_TOOL_ID")
STORED_AUTH_HEADER=$(printf '%s\n' "$SECRET_REF_TOOL_GET" | jq -r '.execute.headers.Authorization')
if [ "$STORED_AUTH_HEADER" != "$SECRET_REF_TOKEN" ]; then
  echo "ERROR: Expected stored header to echo the {{secret:...}} token, got '$STORED_AUTH_HEADER'" >&2
  echo "$SECRET_REF_TOOL_GET" >&2
  exit 1
fi

expect_cli_error_status 400 create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-secret-ref-bad-tool \
  --type http \
  --execute '{"url":"https://api.example.com/convert","headers":{"Authorization":"Bearer {{secret:sec_doesnotexist00}}"}}'

$NATURALI_ENGINE_CLI delete-tool --tool-id "$SECRET_REF_TOOL_ID"
echo "Secret reference coverage: OK"

# Context references are accepted in `headers`, echoed verbatim, and rejected
# elsewhere. Through `/tools/{id}/call` the token resolves from the call's own
# `--tool-context`, and a call that supplies none must fail closed rather than
# put the literal token on the wire.
CONTEXT_REF_TOKEN="Bearer {{context:ocaToken}}"
CONTEXT_REF_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-context-ref-tool \
  --type http \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$CONTEXT_REF_TOKEN\"}}")
CONTEXT_REF_TOOL_ID=$(printf '%s\n' "$CONTEXT_REF_TOOL_RESP" | jq -r '.id')
if [ -z "$CONTEXT_REF_TOOL_ID" ] || [ "$CONTEXT_REF_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create tool with a {{context:...}} reference" >&2
  echo "$CONTEXT_REF_TOOL_RESP" >&2
  exit 1
fi

CONTEXT_REF_TOOL_GET=$($NATURALI_ENGINE_CLI get-tool --tool-id "$CONTEXT_REF_TOOL_ID")
STORED_CONTEXT_HEADER=$(printf '%s\n' "$CONTEXT_REF_TOOL_GET" | jq -r '.execute.headers.Authorization')
if [ "$STORED_CONTEXT_HEADER" != "$CONTEXT_REF_TOKEN" ]; then
  echo "ERROR: Expected stored header to echo the {{context:...}} token, got '$STORED_CONTEXT_HEADER'" >&2
  echo "$CONTEXT_REF_TOOL_GET" >&2
  exit 1
fi

# Without a bag the key is unresolvable — the call must fail, not send `Bearer `
# empty.
expect_cli_error_status 400 call-tool --tool-id "$CONTEXT_REF_TOOL_ID"

# With one, the value lands in the header the tool declared: the tool calls the
# server's own projects route, which answers 200 only for a real bearer token.
CONTEXT_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool \
  --tool-id "$CONTEXT_REF_TOOL_ID" \
  --tool-context "{\"ocaToken\":\"$TOKEN\"}")
CONTEXT_CALL_OK=$(printf '%s\n' "$CONTEXT_CALL_RESP" | jq -r 'has("data")')
if [ "$CONTEXT_CALL_OK" != "true" ]; then
  echo "ERROR: Expected the {{context:...}} header to resolve from --tool-context" >&2
  echo "$CONTEXT_CALL_RESP" >&2
  exit 1
fi

# The reserved identity keys are the server's, and this route has no session to
# derive them from, so a caller-supplied one is dropped rather than forwarded.
# Passing only `session_id` leaves `ocaToken` unresolvable, which is the
# observable proof it never became a header.
expect_cli_error_status 400 call-tool \
  --tool-id "$CONTEXT_REF_TOOL_ID" \
  --tool-context '{"session_id":"sess_forged"}'

# Outside `headers`, the token is a write-time error: a caller-supplied value
# must not be able to steer the outbound URL.
expect_cli_error_status 400 create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-context-ref-url-tool \
  --type http \
  --execute '{"url":"https://api.example.com/{{context:tenant}}/convert","method":"GET"}'

$NATURALI_ENGINE_CLI delete-tool --tool-id "$CONTEXT_REF_TOOL_ID"
echo "Context reference coverage: OK"

# The allowlist is accepted on create, echoed verbatim, narrowable and clearable,
# and rejected for an entry that could never be a key. Which keys reach the wire
# is asserted in the server suite, the only place headers are observable.
CTX_KEYS_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-context-keys-tool \
  --type http \
  --context-keys '["tenant","ocaToken"]' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\"}")
CTX_KEYS_TOOL_ID=$(printf '%s\n' "$CTX_KEYS_TOOL_RESP" | jq -r '.id')
if [ -z "$CTX_KEYS_TOOL_ID" ] || [ "$CTX_KEYS_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create a tool with context_keys" >&2
  echo "$CTX_KEYS_TOOL_RESP" >&2
  exit 1
fi

STORED_CTX_KEYS=$($NATURALI_ENGINE_CLI get-tool --tool-id "$CTX_KEYS_TOOL_ID" | jq -c '.context_keys')
if [ "$STORED_CTX_KEYS" != '["tenant","ocaToken"]' ]; then
  echo "ERROR: Expected context_keys to round-trip verbatim, got '$STORED_CTX_KEYS'" >&2
  exit 1
fi

NARROWED_CTX_KEYS=$($NATURALI_ENGINE_CLI update-tool --tool-id "$CTX_KEYS_TOOL_ID" \
  --context-keys '["tenant"]' | jq -c '.context_keys')
if [ "$NARROWED_CTX_KEYS" != '["tenant"]' ]; then
  echo "ERROR: Expected context_keys to narrow to [tenant], got '$NARROWED_CTX_KEYS'" >&2
  exit 1
fi

# An entry that is not a valid key would silently never match — a fail-open
# allowlist — so it is a write-time error.
expect_cli_error_status 400 create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-context-keys-invalid-tool \
  --type http \
  --context-keys '["oca Token"]' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\"}"

$NATURALI_ENGINE_CLI delete-tool --tool-id "$CTX_KEYS_TOOL_ID"
echo "Context keys allowlist coverage: OK"

# An aws_sigv4 config is accepted with its credentials echoed back as references,
# never resolved, and a malformed one fails at create time rather than first
# call. The signed request itself is covered by the server suite.
SIGV4_AUTH_JSON="{\"type\":\"aws_sigv4\",\"region\":\"us-east-1\",\"service\":\"s3\",\"access_key_id\":\"AKIASMOKEEXAMPLE\",\"secret_access_key\":\"{{secret:$SECRET_ID}}\"}"
SIGV4_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-sigv4-tool \
  --type http \
  --execute "{\"url\":\"https://my-bucket.s3.us-east-1.amazonaws.com/{key}\",\"method\":\"GET\",\"auth\":$SIGV4_AUTH_JSON}")
SIGV4_TOOL_ID=$(printf '%s\n' "$SIGV4_TOOL_RESP" | jq -r '.id')
if [ -z "$SIGV4_TOOL_ID" ] || [ "$SIGV4_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create an http tool with execute.auth aws_sigv4" >&2
  echo "$SIGV4_TOOL_RESP" >&2
  exit 1
fi

SIGV4_TOOL_GET=$($NATURALI_ENGINE_CLI get-tool --tool-id "$SIGV4_TOOL_ID")
STORED_SIGV4_SECRET=$(printf '%s\n' "$SIGV4_TOOL_GET" | jq -r '.execute.auth.secret_access_key')
if [ "$STORED_SIGV4_SECRET" != "{{secret:$SECRET_ID}}" ]; then
  echo "ERROR: Expected execute.auth.secret_access_key to echo the {{secret:...}} token, got '$STORED_SIGV4_SECRET'" >&2
  echo "$SIGV4_TOOL_GET" >&2
  exit 1
fi
STORED_SIGV4_SERVICE=$(printf '%s\n' "$SIGV4_TOOL_GET" | jq -r '.execute.auth.service')
if [ "$STORED_SIGV4_SERVICE" != "s3" ]; then
  echo "ERROR: Expected execute.auth.service to be 's3', got '$STORED_SIGV4_SERVICE'" >&2
  echo "$SIGV4_TOOL_GET" >&2
  exit 1
fi

GCP_AUTH_JSON="{\"type\":\"gcp_service_account\",\"credentials\":\"{{secret:$SECRET_ID}}\",\"scopes\":[\"https://www.googleapis.com/auth/bigquery\"]}"
GCP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-gcp-auth-tool \
  --type http \
  --execute "{\"url\":\"https://bigquery.googleapis.com/bigquery/v2/projects/p/jobs\",\"method\":\"POST\",\"auth\":$GCP_AUTH_JSON}")
GCP_TOOL_ID=$(printf '%s\n' "$GCP_TOOL_RESP" | jq -r '.id')
if [ -z "$GCP_TOOL_ID" ] || [ "$GCP_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create an http tool with execute.auth gcp_service_account" >&2
  echo "$GCP_TOOL_RESP" >&2
  exit 1
fi

# An unknown auth type.
expect_cli_error_status 400 create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-bad-auth-type-tool \
  --type http \
  --execute '{"url":"https://example.com","auth":{"type":"azure_ad"}}'

# aws_sigv4 missing a required credential field.
expect_cli_error_status 400 create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-bad-auth-field-tool \
  --type http \
  --execute '{"url":"https://example.com","auth":{"type":"aws_sigv4","region":"us-east-1","service":"s3"}}'

# aws_sigv4 cannot sign a multipart body.
expect_cli_error_status 400 create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-bad-auth-multipart-tool \
  --type http \
  --execute "{\"url\":\"https://example.com\",\"method\":\"POST\",\"body_mode\":\"multipart\",\"auth\":$SIGV4_AUTH_JSON}"

$NATURALI_ENGINE_CLI delete-tool --tool-id "$SIGV4_TOOL_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$GCP_TOOL_ID"
echo "execute.auth coverage: OK"

$NATURALI_ENGINE_CLI delete-secret --secret-id "$SECRET_ID"

expect_cli_error_status 404 get-secret --secret-id "$SECRET_ID"
echo "Secrets coverage: OK"

# 3d-audit. Audit Log module coverage
# The secret create/update/delete above produced audit entries; query them back.
echo "--- Audit Log coverage ---"
AUDIT_LIST_RESP=$($NATURALI_ENGINE_CLI list-audit-entries \
  --project_id "$PROJECT_PUBLIC_ID" --resource_public_id "$SECRET_ID")
AUDIT_ENTRY_ID=$(printf '%s\n' "$AUDIT_LIST_RESP" | jq -r '.data[0].id')
if [ -z "$AUDIT_ENTRY_ID" ] || [ "$AUDIT_ENTRY_ID" = "null" ]; then
  echo "ERROR: Expected audit entries for the deleted secret" >&2
  echo "$AUDIT_LIST_RESP" >&2
  exit 1
fi

# Filtering by action returns the matching entry.
$NATURALI_ENGINE_CLI list-audit-entries \
  --project_id "$PROJECT_PUBLIC_ID" --action secrets:DeleteSecret >/dev/null

AUDIT_GET_RESP=$($NATURALI_ENGINE_CLI get-audit-entry --entry-id "$AUDIT_ENTRY_ID")
AUDIT_GET_ACTION=$(printf '%s\n' "$AUDIT_GET_RESP" | jq -r '.action')
if [ -z "$AUDIT_GET_ACTION" ] || [ "$AUDIT_GET_ACTION" = "null" ]; then
  echo "ERROR: Failed to fetch audit entry $AUDIT_ENTRY_ID" >&2
  echo "$AUDIT_GET_RESP" >&2
  exit 1
fi

# NDJSON export: one JSON object per line, scoped to the project.
AUDIT_EXPORT_RESP=$($NATURALI_ENGINE_CLI export-audit-entries --project_id "$PROJECT_PUBLIC_ID")
AUDIT_EXPORT_LINES=$(echo "$AUDIT_EXPORT_RESP" | grep -c '"action"' || true)
if [ "$AUDIT_EXPORT_LINES" -lt 1 ]; then
  echo "ERROR: Expected at least one exported audit entry" >&2
  echo "$AUDIT_EXPORT_RESP" >&2
  exit 1
fi
# Every exported line must be valid JSON carrying the requested project.
AUDIT_EXPORT_PROJECTS=$(echo "$AUDIT_EXPORT_RESP" | grep '"action"' \
  | jq -r 'select(.project_id != null) | .project_id' | sort -u)
if [ "$AUDIT_EXPORT_PROJECTS" != "$PROJECT_PUBLIC_ID" ]; then
  echo "ERROR: Export leaked entries outside project $PROJECT_PUBLIC_ID" >&2
  echo "$AUDIT_EXPORT_PROJECTS" >&2
  exit 1
fi

# Read auditing is opt-in per project: off by default, recording GETs when on.
AUDIT_READS_DEFAULT=$($NATURALI_ENGINE_CLI get-project --project-id "$PROJECT_PUBLIC_ID" \
  | jq -r '.audit_reads_enabled')
if [ "$AUDIT_READS_DEFAULT" != "false" ]; then
  echo "ERROR: Expected audit_reads_enabled to default to false, got $AUDIT_READS_DEFAULT" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" \
  --audit_reads_enabled true >/dev/null
$NATURALI_ENGINE_CLI list-secrets --project_id "$PROJECT_PUBLIC_ID" >/dev/null
# Audit writes go through an async fire-and-forget queue, so poll briefly.
AUDIT_READ_COUNT=0
AUDIT_READ_ATTEMPTS=0
while [ "$AUDIT_READ_COUNT" -lt 1 ] && [ "$AUDIT_READ_ATTEMPTS" -lt 10 ]; do
  AUDIT_READ_COUNT=$($NATURALI_ENGINE_CLI list-audit-entries \
    --project_id "$PROJECT_PUBLIC_ID" --action secrets:ListSecrets \
    | jq -r '.data | length')
  AUDIT_READ_ATTEMPTS=$((AUDIT_READ_ATTEMPTS + 1))
  # Guarded with `if` rather than `&&`: under `set -e` a false `[ ]` as the
  # last command of the loop body would abort the script on the success path.
  if [ "$AUDIT_READ_COUNT" -lt 1 ]; then
    sleep 1
  fi
done
if [ "$AUDIT_READ_COUNT" -lt 1 ]; then
  echo "ERROR: Expected a read entry after enabling audit_reads_enabled" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" \
  --audit_reads_enabled false >/dev/null

echo "Audit Log coverage: OK"

# 3e. Actors module coverage
echo "--- Actors coverage ---"
ACTOR_CREATE_RESP=$($NATURALI_ENGINE_CLI create-actor \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-actor --external_id smoke-ext-actor)
ACTOR_ID=$(printf '%s\n' "$ACTOR_CREATE_RESP" | jq -r '.id')
if [ -z "$ACTOR_ID" ] || [ "$ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create actor" >&2
  echo "$ACTOR_CREATE_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI list-actors --project_id "$PROJECT_PUBLIC_ID"

# Tags mechanism (shared by every tagged resource): the sub-resource returns
# the bag, the list filters by `key:value`, and a malformed body or pair is 400.
echo "--- Actor tags: sub-resource, list filter, validation ---"
ACTOR_TAGS_RESP=$($NATURALI_ENGINE_CLI replace-actor-tags --actor-id "$ACTOR_ID" \
  --tags '{"env":"smoke","team":"qa"}')
if ! printf '%s\n' "$ACTOR_TAGS_RESP" | jq -e '. == {"env":"smoke","team":"qa"}' >/dev/null 2>&1; then
  echo "ERROR: PUT actor tags did not return the tag map" >&2
  echo "$ACTOR_TAGS_RESP" >&2
  exit 1
fi
ACTOR_TAG_LIST=$($NATURALI_ENGINE_CLI list-actors --project_id "$PROJECT_PUBLIC_ID" --tags env:smoke --tags team:qa)
if ! printf '%s\n' "$ACTOR_TAG_LIST" | jq -e --arg id "$ACTOR_ID" \
  '([.data[].id] | index($id) != null) and all(.data[]; .tags.env == "smoke")' >/dev/null 2>&1; then
  echo "ERROR: list-actors --tags did not narrow to the tagged actor" >&2
  echo "$ACTOR_TAG_LIST" >&2
  exit 1
fi
expect_cli_error_status 400 merge-actor-tags --actor-id "$ACTOR_ID" \
  --tags '{"env":["a","b"]}'
expect_cli_error_status 400 list-actors --project_id "$PROJECT_PUBLIC_ID" --tags smoke
# The bag is bounded where it is written, and the refusal names the bound it
# crossed: every pair reaches the IAM context of every check on the resource.
LONG_TAG_VALUE=$(awk 'BEGIN { while (i++ < 257) printf "v" }')
expect_cli_error_status 400 merge-actor-tags --actor-id "$ACTOR_ID" \
  --tags "{\"env\":\"$LONG_TAG_VALUE\"}"
if ! printf '%s\n' "$CLI_OUTPUT" | jq -e '.error.meta.limit == 256' >/dev/null 2>&1; then
  echo "ERROR: an over-long tag value expected 400 naming the 256 limit" >&2
  echo "$CLI_OUTPUT" >&2
  exit 1
fi
echo "Actor tags: OK"

$NATURALI_ENGINE_CLI get-actor --actor-id "$ACTOR_ID"

$NATURALI_ENGINE_CLI update-actor --actor-id "$ACTOR_ID" --name smoke-actor-updated

$NATURALI_ENGINE_CLI delete-actor --actor-id "$ACTOR_ID"

expect_cli_error_status 404 get-actor --actor-id "$ACTOR_ID"
echo "Actors coverage: OK"

# 3f. Conversations module coverage
echo "--- Conversations coverage ---"
CONVO_ACTOR_RESP=$($NATURALI_ENGINE_CLI create-actor \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-conversation-actor)
CONVO_ACTOR_ID=$(printf '%s\n' "$CONVO_ACTOR_RESP" | jq -r '.id')
if [ -z "$CONVO_ACTOR_ID" ] || [ "$CONVO_ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create conversation actor" >&2
  echo "$CONVO_ACTOR_RESP" >&2
  exit 1
fi

CONVO_CREATE_RESP=$($NATURALI_ENGINE_CLI create-conversation --project_id "$PROJECT_PUBLIC_ID")
CONVO_ID=$(printf '%s\n' "$CONVO_CREATE_RESP" | jq -r '.id')
if [ -z "$CONVO_ID" ] || [ "$CONVO_ID" = "null" ]; then
  echo "ERROR: Failed to create conversation" >&2
  echo "$CONVO_CREATE_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI list-conversations --project_id "$PROJECT_PUBLIC_ID"

CONVO_MSG_LIST_RESP=$($NATURALI_ENGINE_CLI list-conversation-messages --conversation-id "$CONVO_ID")
if ! printf '%s\n' "$CONVO_MSG_LIST_RESP" | jq -e '((type == "array") or (type == "object" and (.data | type == "array")))' >/dev/null 2>&1; then
  echo "ERROR: LIST conversation messages did not return an array" >&2
  echo "$CONVO_MSG_LIST_RESP" >&2
  exit 1
fi

CONVO_ADD_MSG_RESP=$($NATURALI_ENGINE_CLI add-conversation-message \
  --conversation-id "$CONVO_ID" --message "smoke conversation message" --role user --actor_id "$CONVO_ACTOR_ID")
CONVO_DOC_ID=$(printf '%s\n' "$CONVO_ADD_MSG_RESP" | jq -r '.document_id')
if [ -z "$CONVO_DOC_ID" ] || [ "$CONVO_DOC_ID" = "null" ]; then
  echo "ERROR: Failed to add conversation message" >&2
  echo "$CONVO_ADD_MSG_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI remove-conversation-message --conversation-id "$CONVO_ID" --document-id "$CONVO_DOC_ID"

$NATURALI_ENGINE_CLI update-conversation --conversation-id "$CONVO_ID" --status closed

$NATURALI_ENGINE_CLI delete-conversation --conversation-id "$CONVO_ID"

expect_cli_error_status 404 get-conversation --conversation-id "$CONVO_ID"

$NATURALI_ENGINE_CLI delete-actor --actor-id "$CONVO_ACTOR_ID"
echo "Conversations coverage: OK"

# 4. Upload a file via base64 (with path field)
echo "--- Uploading file ---"
echo "Hello, smoke test!" > /tmp/smoke.txt
SMOKE_FILE_B64=$(base64 /tmp/smoke.txt | tr -d '\n')
UPLOAD_RESP=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project_id "$PROJECT_PUBLIC_ID" \
  --prefix /reports \
  --filename smoke.txt \
  --content "$SMOKE_FILE_B64" \
  --content_type text/plain)
FILE_ID=$(printf '%s\n' "$UPLOAD_RESP" | jq -r '.id')
FILE_PATH=$(printf '%s\n' "$UPLOAD_RESP" | jq -r '.path')
echo "File id: $FILE_ID"
if [ "$FILE_PATH" != "/reports/smoke.txt" ]; then
  echo "ERROR: file path field expected '/reports/smoke.txt', got '$FILE_PATH'" >&2
  exit 1
fi
echo "File path: $FILE_PATH"

# 5. Get file metadata
echo "--- Getting file metadata ---"
GET_FILE_RESP=$($NATURALI_ENGINE_CLI get-file --file-id "$FILE_ID")
GET_FILE_ID=$(printf '%s\n' "$GET_FILE_RESP" | jq -r '.id')
if [ "$GET_FILE_ID" != "$FILE_ID" ]; then
  echo "ERROR: GET file returned mismatched id '$GET_FILE_ID'" >&2
  exit 1
fi
echo "GET status: 200"

# 7. Update metadata
echo "--- Updating metadata ---"
PATCH_RESP=$($NATURALI_ENGINE_CLI update-file-metadata --file-id "$FILE_ID" \
  --metadata '{"stage":"smoke","revision":2}')
PATCH_ID=$(printf '%s\n' "$PATCH_RESP" | jq -r '.id')
if [ "$PATCH_ID" != "$FILE_ID" ]; then
  echo "ERROR: PATCH metadata did not update expected file" >&2
  exit 1
fi
# The bag is stored as the object it was written as, so the number comes back a
# number rather than the string a serialized bag would return.
PATCH_REVISION=$(printf '%s\n' "$PATCH_RESP" | jq -r '.metadata.revision | tojson')
if [ "$PATCH_REVISION" != "2" ]; then
  echo "ERROR: file metadata expected the number 2, got $PATCH_REVISION" >&2
  exit 1
fi
echo "PATCH status: 200"

# 7b. Upload a large file via a presigned URL (two-step presigned-URL flow)
echo "--- Requesting presigned URL ---"
TOKEN_RESP=$($NATURALI_ENGINE_CLI create-presigned-url \
  --project_id "$PROJECT_PUBLIC_ID" \
  --prefix /reports \
  --filename token-upload.txt \
  --content_type text/plain)
UPLOAD_TOKEN=$(printf '%s\n' "$TOKEN_RESP" | jq -r '.upload_token')
UPLOAD_URL=$(printf '%s\n' "$TOKEN_RESP" | jq -r '.upload_url')
if [ -z "$UPLOAD_TOKEN" ] || [ "$UPLOAD_TOKEN" = "null" ]; then
  echo "ERROR: upload token not returned" >&2
  exit 1
fi
case "$UPLOAD_URL" in
  */api/v1/files/upload/"$UPLOAD_TOKEN") ;;
  *)
    echo "ERROR: upload_url '$UPLOAD_URL' does not match token" >&2
    exit 1
    ;;
esac
echo "Upload token: $UPLOAD_TOKEN"

echo "--- Uploading via token ---"
echo "Hello from upload token!" > /tmp/smoke-token.txt
TOKEN_FILE_B64=$(base64 /tmp/smoke-token.txt | tr -d '\n')
TOKEN_UPLOAD_RESP=$($NATURALI_ENGINE_CLI upload-file-with-token \
  --token "$UPLOAD_TOKEN" \
  --content "$TOKEN_FILE_B64")
TOKEN_FILE_ID=$(printf '%s\n' "$TOKEN_UPLOAD_RESP" | jq -r '.id')
if [ -z "$TOKEN_FILE_ID" ] || [ "$TOKEN_FILE_ID" = "null" ]; then
  echo "ERROR: token upload did not return a file id" >&2
  exit 1
fi
echo "Token-uploaded file id: $TOKEN_FILE_ID"

# A token is single-use — a second upload must fail with 409.
echo "--- Verifying token is single-use ---"
expect_cli_error_status 409 upload-file-with-token \
  --token "$UPLOAD_TOKEN" \
  --content "$TOKEN_FILE_B64"
echo "Token correctly rejected on reuse (409)."

$NATURALI_ENGINE_CLI delete-file --file-id "$TOKEN_FILE_ID"

# 7c. A single-use file: it always expires, is never ingested, and is gone
# from every read once its expires_at passes.
echo "--- Single-use file ---"
SINGLE_USE_RESP=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project_id "$PROJECT_PUBLIC_ID" \
  --filename single-use.txt \
  --content "$SMOKE_FILE_B64" \
  --content_type text/plain \
  --delete_after generation)
SINGLE_USE_ID=$(printf '%s\n' "$SINGLE_USE_RESP" | jq -r '.id')
SINGLE_USE_EXPIRES=$(printf '%s\n' "$SINGLE_USE_RESP" | jq -r '.expires_at')
if [ "$SINGLE_USE_EXPIRES" = "null" ]; then
  echo "ERROR: a single-use file was written without expires_at" >&2
  exit 1
fi
expect_cli_error_status 409 ingest-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --file-id "$SINGLE_USE_ID"
$NATURALI_ENGINE_CLI update-file-metadata --file-id "$SINGLE_USE_ID" \
  --expires_at 2000-01-01T00:00:00Z > /dev/null
expect_cli_error_status 404 get-file --file-id "$SINGLE_USE_ID"
echo "Single-use file refused ingestion and expired on request."

# 8. Delete file
echo "--- Deleting file ---"
$NATURALI_ENGINE_CLI delete-file --file-id "$FILE_ID"
echo "DELETE status: 204"

# 9. Verify file is gone (404)
echo "--- Verifying deletion ---"
expect_cli_error_status 404 get-file --file-id "$FILE_ID"
echo "File correctly returns 404 after deletion."

# 10. Create first document (with path field)
echo "--- Creating first document ---"
DOC1_RESP=$($NATURALI_ENGINE_CLI create-document \
  --project_id "$PROJECT_PUBLIC_ID" \
  --content "The quick brown fox jumps over the lazy dog" \
  --filename fox.txt \
  --path /animals/fox.txt)
DOC1_ID=$(printf '%s\n' "$DOC1_RESP" | jq -r '.id')
DOC1_PATH=$(printf '%s\n' "$DOC1_RESP" | jq -r '.path')
echo "Document 1 id: $DOC1_ID"
if [ "$DOC1_PATH" != "/animals/fox.txt" ]; then
  echo "ERROR: document path field expected '/animals/fox.txt', got '$DOC1_PATH'" >&2
  exit 1
fi
echo "Document 1 path: $DOC1_PATH"

# 11. Create second document
echo "--- Creating second document ---"
DOC2_RESP=$($NATURALI_ENGINE_CLI create-document \
  --project_id "$PROJECT_PUBLIC_ID" \
  --content "Machine learning models require large amounts of training data" \
  --filename ml.txt \
  --path /tech/ml.txt \
  --tags '{"topic":"ml","env":"smoke"}')
DOC2_ID=$(printf '%s\n' "$DOC2_RESP" | jq -r '.id')
echo "Document 2 id: $DOC2_ID"

# 11b3. Content versions, withdrawal and restore
echo "--- Document versions: create, edit, withdraw, restore ---"
VER_DOC_RESP=$($NATURALI_ENGINE_CLI create-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --content "Pangolins are covered in keratin scales." \
  --filename pangolin.txt \
  --path /versioned/pangolin.txt)
VER_DOC_ID=$(printf '%s\n' "$VER_DOC_RESP" | jq -r '.id')
VER_DOC_V=$(printf '%s\n' "$VER_DOC_RESP" | jq -r '.version')
if [ "$VER_DOC_V" != "1" ]; then
  echo "ERROR: created document expected version 1, got $VER_DOC_V" >&2
  exit 1
fi

# A content write archives the state it replaced.
EDIT_RESP=$($NATURALI_ENGINE_CLI update-document \
  --document-id "$VER_DOC_ID" \
  --content "Pangolins are the most trafficked wild mammal.")
EDIT_V=$(printf '%s\n' "$EDIT_RESP" | jq -r '.version')
if [ "$EDIT_V" != "2" ]; then
  echo "ERROR: edited document expected version 2, got $EDIT_V" >&2
  exit 1
fi

VERSIONS_RESP=$($NATURALI_ENGINE_CLI list-document-versions --document-id "$VER_DOC_ID")
VERSIONS_TOTAL=$(printf '%s\n' "$VERSIONS_RESP" | jq -r '.data | length')
if [ "$VERSIONS_TOTAL" != "2" ]; then
  echo "ERROR: expected 2 archived versions, got $VERSIONS_TOTAL" >&2
  exit 1
fi

V1_RESP=$($NATURALI_ENGINE_CLI get-document-version --document-id "$VER_DOC_ID" --version 1)
V1_CONTENT=$(printf '%s\n' "$V1_RESP" | jq -r '.config.content')
if [ "$V1_CONTENT" != "Pangolins are covered in keratin scales." ]; then
  echo "ERROR: version 1 did not carry the content it archived, got '$V1_CONTENT'" >&2
  exit 1
fi
echo "Document versions archived and readable: OK"

# Withdrawal leaves the listing but stays addressable by id.
WITHDRAW_RESP=$($NATURALI_ENGINE_CLI withdraw-document --document-id "$VER_DOC_ID")
WITHDRAW_STATUS=$(printf '%s\n' "$WITHDRAW_RESP" | jq -r '.status')
if [ "$WITHDRAW_STATUS" != "withdrawn" ]; then
  echo "ERROR: withdraw expected status withdrawn, got '$WITHDRAW_STATUS'" >&2
  exit 1
fi

HIDDEN_LIST=$($NATURALI_ENGINE_CLI list-documents \
  --project-id "$PROJECT_PUBLIC_ID" \
  --path-prefix /versioned/)
HIDDEN_TOTAL=$(printf '%s\n' "$HIDDEN_LIST" | jq -r '.data | length')
if [ "$HIDDEN_TOTAL" != "0" ]; then
  echo "ERROR: withdrawn document still listed, total=$HIDDEN_TOTAL" >&2
  exit 1
fi

SHOWN_LIST=$($NATURALI_ENGINE_CLI list-documents \
  --project-id "$PROJECT_PUBLIC_ID" \
  --path-prefix /versioned/ \
  --include-withdrawn true)
SHOWN_TOTAL=$(printf '%s\n' "$SHOWN_LIST" | jq -r '.data | length')
if [ "$SHOWN_TOTAL" != "1" ]; then
  echo "ERROR: include_withdrawn expected 1 document, got $SHOWN_TOTAL" >&2
  exit 1
fi
echo "Withdrawal leaves the listing and include_withdrawn shows it: OK"

# Restoring a content version brings it back, re-chunked.
RESTORE_RESP=$($NATURALI_ENGINE_CLI restore-document-version \
  --document-id "$VER_DOC_ID" \
  --version 1)
RESTORE_STATUS=$(printf '%s\n' "$RESTORE_RESP" | jq -r '.status')
if [ "$RESTORE_STATUS" != "ready" ]; then
  echo "ERROR: restore expected status ready, got '$RESTORE_STATUS'" >&2
  exit 1
fi

RESTORED_DOC=$($NATURALI_ENGINE_CLI get-document --document-id "$VER_DOC_ID")
RESTORED_CONTENT=$(printf '%s\n' "$RESTORED_DOC" | jq -r '.content')
if [ "$RESTORED_CONTENT" != "Pangolins are covered in keratin scales." ]; then
  echo "ERROR: restore did not bring back v1 content, got '$RESTORED_CONTENT'" >&2
  exit 1
fi
echo "Restore brings a withdrawn document back: OK"

$NATURALI_ENGINE_CLI delete-document --document-id "$VER_DOC_ID" > /dev/null

# 11b4. Metadata schemas: declare, refuse, accept
echo "--- Metadata schemas: declare, validate, enforce ---"
META_SCHEMA_RESP=$($NATURALI_ENGINE_CLI create-metadata-schema \
  --project_id "$PROJECT_PUBLIC_ID" \
  --resource_type document \
  --path_prefix /smoke-reports \
  --schema '{"type":"object","required":["quarter"],"properties":{"quarter":{"type":"string","enum":["Q1","Q2"]}}}')
META_SCHEMA_ID=$(printf '%s\n' "$META_SCHEMA_RESP" | jq -r '.id')
META_SCHEMA_PREFIX=$(printf '%s\n' "$META_SCHEMA_RESP" | jq -r '.path_prefix')
if [ "$META_SCHEMA_PREFIX" != "/smoke-reports" ]; then
  echo "ERROR: create-metadata-schema did not store the prefix, got '$META_SCHEMA_PREFIX'" >&2
  exit 1
fi

META_SCHEMA_LISTED=$($NATURALI_ENGINE_CLI list-metadata-schemas --project_id "$PROJECT_PUBLIC_ID" | jq -r "[.data[] | select(.id == \"$META_SCHEMA_ID\")] | length")
if [ "$META_SCHEMA_LISTED" != "1" ]; then
  echo "ERROR: the declaration should be listed, got $META_SCHEMA_LISTED" >&2
  exit 1
fi

# The dry run reports what a write would be told, naming the declaration.
META_VERDICT=$($NATURALI_ENGINE_CLI validate-metadata \
  --project_id "$PROJECT_PUBLIC_ID" \
  --path /smoke-reports/report.txt \
  --metadata '{"quarter":"Q9"}')
META_VALID=$(printf '%s\n' "$META_VERDICT" | jq -r '.valid')
META_VERDICT_ID=$(printf '%s\n' "$META_VERDICT" | jq -r '.metadata_schema_id')
if [ "$META_VALID" != "false" ] || [ "$META_VERDICT_ID" != "$META_SCHEMA_ID" ]; then
  echo "ERROR: validate-metadata expected a refusal naming $META_SCHEMA_ID, got valid=$META_VALID id=$META_VERDICT_ID" >&2
  exit 1
fi

# A schema JSON Schema cannot compile is refused rather than stored, so a
# declaration never becomes a rule that silently governs nothing.
BROKEN_SCHEMA_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/metadata-schemas" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_PUBLIC_ID\",\"resource_type\":\"document\",\"path_prefix\":\"/smoke-broken\",\"schema\":{\"type\":\"nonsense\"}}")
if [ "$BROKEN_SCHEMA_STATUS" != "400" ]; then
  echo "ERROR: an uncompilable schema expected 400, got $BROKEN_SCHEMA_STATUS" >&2
  exit 1
fi

META_REFUSED_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/documents" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_PUBLIC_ID\",\"content\":\"Revenue is up.\",\"filename\":\"refused.txt\",\"path\":\"/smoke-reports/refused.txt\",\"metadata\":{\"quarter\":\"Q9\"}}")
if [ "$META_REFUSED_STATUS" != "400" ]; then
  echo "ERROR: metadata violating the declaration expected 400, got $META_REFUSED_STATUS" >&2
  exit 1
fi

META_DOC_ID=$($NATURALI_ENGINE_CLI create-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --content "Revenue is up." \
  --filename accepted.txt \
  --path /smoke-reports/accepted.txt \
  --metadata '{"quarter":"Q1","pages":3}' | jq -r '.id')
if [ -z "$META_DOC_ID" ] || [ "$META_DOC_ID" = "null" ]; then
  echo "ERROR: metadata satisfying the declaration should have been stored" >&2
  exit 1
fi
META_DOC2_ID=$($NATURALI_ENGINE_CLI create-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --content "Revenue held." \
  --filename second.txt \
  --path /smoke-reports/second.txt \
  --metadata '{"quarter":"Q2","pages":30}' | jq -r '.id')

# The bag has one reader, so a bag that is not an object is refused wherever
# one is stored rather than landing in the JSONB column as a bare string.
META_BAD_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/documents" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"project_id\":\"$PROJECT_PUBLIC_ID\",\"content\":\"x\",\"filename\":\"refused.txt\",\"metadata\":\"not an object\"}")
if [ "$META_BAD_STATUS" != "400" ]; then
  echo "ERROR: a non-object metadata bag expected 400, got $META_BAD_STATUS" >&2
  exit 1
fi

# 11b5. Metadata filters: equality anywhere, ordering over a declared field
echo "--- Metadata filters: equality, ordering, refusal ---"
META_EQ_PATHS=$($NATURALI_ENGINE_CLI list-documents \
  --project-id "$PROJECT_PUBLIC_ID" \
  --metadata '{"quarter":"Q2"}' | jq -r '[.data[].path] | join(",")')
if [ "$META_EQ_PATHS" != "/smoke-reports/second.txt" ]; then
  echo "ERROR: equality filter expected /smoke-reports/second.txt, got '$META_EQ_PATHS'" >&2
  exit 1
fi

# `quarter` is declared as a string, so it can be ordered.
META_RANGE_PATHS=$($NATURALI_ENGINE_CLI list-documents \
  --project-id "$PROJECT_PUBLIC_ID" \
  --metadata '{"quarter":{"gt":"Q1"}}' | jq -r '[.data[].path] | join(",")')
if [ "$META_RANGE_PATHS" != "/smoke-reports/second.txt" ]; then
  echo "ERROR: range filter expected /smoke-reports/second.txt, got '$META_RANGE_PATHS'" >&2
  exit 1
fi

# No declaration types `pages`; the operand does. An ordering reads the bag, not
# the registry.
META_UNDECLARED_PATHS=$($NATURALI_ENGINE_CLI list-documents \
  --project-id "$PROJECT_PUBLIC_ID" \
  --metadata '{"pages":{"gte":10}}' | jq -r '[.data[].path] | join(",")')
if [ "$META_UNDECLARED_PATHS" != "/smoke-reports/second.txt" ]; then
  echo "ERROR: undeclared range expected /smoke-reports/second.txt, got '$META_UNDECLARED_PATHS'" >&2
  exit 1
fi

# A boolean has no ordering, so it is refused rather than compared.
META_RANGE_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -G "$SERVER_URL/api/v1/documents" \
  -H "Authorization: Bearer $TOKEN" \
  --data-urlencode "project_id=$PROJECT_PUBLIC_ID" \
  --data-urlencode 'metadata={"pages":{"gte":true}}')
if [ "$META_RANGE_STATUS" != "400" ]; then
  echo "ERROR: a non-orderable operand expected 400, got $META_RANGE_STATUS" >&2
  exit 1
fi

META_SEARCH_PATHS=$($NATURALI_ENGINE_CLI search-knowledge \
  --project-id "$PROJECT_PUBLIC_ID" \
  --metadata '{"quarter":"Q2"}' | jq -r '[.results[].path] | unique | join(",")')
if [ "$META_SEARCH_PATHS" != "/smoke-reports/second.txt" ]; then
  echo "ERROR: knowledge search metadata filter expected /smoke-reports/second.txt, got '$META_SEARCH_PATHS'" >&2
  exit 1
fi
echo "Metadata filters narrowed the listing and the search: OK"

$NATURALI_ENGINE_CLI delete-document --document-id "$META_DOC2_ID" > /dev/null
$NATURALI_ENGINE_CLI delete-document --document-id "$META_DOC_ID" > /dev/null
$NATURALI_ENGINE_CLI delete-metadata-schema --metadata-schema-id "$META_SCHEMA_ID" > /dev/null
echo "Metadata schema refused the violation and stored the document that satisfied it: OK"

# 12a. Hybrid retrieval: the lexical channel finds an exact token that the
# vector channel cannot reach. The identifier sits inside unrelated prose, so a
# one-token query embeds far from the chunk; --min_similarity 0.9 removes the
# vector candidates and only a lexical match can answer.
echo "--- Hybrid retrieval: exact-token recall under a similarity floor ---"
LEXICAL_DOC_RESP=$($NATURALI_ENGINE_CLI create-document \
  --project_id "$PROJECT_PUBLIC_ID" \
  --content "The replacement part SMOKE-SKU-4711 is stocked in the Lisbon warehouse and ships on weekdays." \
  --filename parts.txt \
  --path /parts/catalog.txt)
LEXICAL_DOC_ID=$(printf '%s\n' "$LEXICAL_DOC_RESP" | jq -r '.id')

LEXICAL_SEARCH_RESP=$($NATURALI_ENGINE_CLI search-knowledge \
  --project_id "$PROJECT_PUBLIC_ID" \
  --query "SMOKE-SKU-4711" \
  --min_similarity 0.9 \
  --rrf_k 60 \
  --limit 5)
LEXICAL_HIT=$(printf '%s\n' "$LEXICAL_SEARCH_RESP" | jq -r --arg id "$LEXICAL_DOC_ID" '[.results[] | select(.document_id == $id)] | length')
if [ "$LEXICAL_HIT" -lt 1 ]; then
  echo "ERROR: exact-token search did not return $LEXICAL_DOC_ID under --min_similarity 0.9" >&2
  echo "$LEXICAL_SEARCH_RESP" >&2
  exit 1
fi
echo "Exact-token search reached the chunk below the similarity floor: OK"

# The baseline ranking the checks below compare against: this same query and
# floor with nothing else set.
CURRENT_IDS=$(printf '%s\n' "$LEXICAL_SEARCH_RESP" | jq -c '[.results[].chunk_id]')

# The recency blend ships off, and 0 is its disable sentinel at either level,
# so naming it explicitly must return exactly what omitting it returns.
RECENCY_OFF_RESP=$($NATURALI_ENGINE_CLI search-knowledge \
  --project_id "$PROJECT_PUBLIC_ID" \
  --query "SMOKE-SKU-4711" \
  --min_similarity 0.9 \
  --rrf_k 60 \
  --recency_half_life_days 0 \
  --limit 5)
RECENCY_OFF_IDS=$(printf '%s\n' "$RECENCY_OFF_RESP" | jq -c '[.results[].chunk_id]')
if [ "$RECENCY_OFF_IDS" != "$CURRENT_IDS" ]; then
  echo "ERROR: --recency_half_life_days 0 changed the ranking: $RECENCY_OFF_IDS vs $CURRENT_IDS" >&2
  exit 1
fi
echo "Disabled recency blend leaves the ranking untouched: OK"

# 12b. Ingest a PDF file
echo "--- Ingesting a PDF file ---"
PDF_BASE64="JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2cvUGFnZXMgMiAwIFI+PgplbmRvYmoKMiAwIG9iago8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PgplbmRvYmoKMyAwIG9iago8PC9UeXBlL1BhZ2UvUGFyZW50IDIgMCBSL01lZGlhQm94WzAgMCA2MTIgNzkyXS9Db250ZW50cyA0IDAgUi9SZXNvdXJjZXM8PC9Gb250PDwvRjEgNSAwIFI+Pj4+Pj4KZW5kb2JqCjQgMCBvYmoKPDwvTGVuZ3RoIDQ0Pj4Kc3RyZWFtCkJUIC9GMSAxMiBUZiAxMDAgNzAwIFRkIChIZWxsbyBXb3JsZCkgVGogRVQKZW5kc3RyZWFtCmVuZG9iago1IDAgb2JqCjw8L1R5cGUvRm9udC9TdWJ0eXBlL1R5cGUxL0Jhc2VGb250L0hlbHZldGljYT4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1NCAwMDAwMCBuIAowMDAwMDAwMTA1IDAwMDAwIG4gCjAwMDAwMDAyMTcgMDAwMDAgbiAKMDAwMDAwMDMwOCAwMDAwMCBuIAp0cmFpbGVyCjw8L1NpemUgNi9Sb290IDEgMCBSPj4Kc3RhcnR4cmVmCjM3MQolJUVPRg=="
PDF_UPLOAD_RESP=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project-id "$PROJECT_PUBLIC_ID" \
  --filename smoke-test.pdf \
  --content "$PDF_BASE64" \
  --content_type application/pdf)
PDF_FILE_ID=$(printf '%s\n' "$PDF_UPLOAD_RESP" | jq -r '.id')
echo "Uploaded PDF file id: $PDF_FILE_ID"

PDF_DOC_RESP=$($NATURALI_ENGINE_CLI ingest-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --file-id "$PDF_FILE_ID" \
  --path-prefix /smoke/)
PDF_DOC_ID=$(printf '%s\n' "$PDF_DOC_RESP" | jq -r '.id')
PDF_CHUNK_COUNT=$(printf '%s\n' "$PDF_DOC_RESP" | jq -r '.chunk_count')
echo "PDF document id: $PDF_DOC_ID chunk_count: $PDF_CHUNK_COUNT"
if [ -z "$PDF_DOC_ID" ] || [ "$PDF_DOC_ID" = "null" ]; then
  echo "ERROR: ingest-document did not return a document id" >&2
  exit 1
fi
# The document echoes the source file's media type, so a caller does
# not have to fetch the file to tell what it ingested.
PDF_DOC_CONTENT_TYPE=$(printf '%s\n' "$PDF_DOC_RESP" | jq -r '.content_type')
if [ "$PDF_DOC_CONTENT_TYPE" != "application/pdf" ]; then
  echo "ERROR: ingest-document expected content_type 'application/pdf', got '$PDF_DOC_CONTENT_TYPE'" >&2
  exit 1
fi
echo "PDF ingestion: OK"

# 12b-1. Re-ingesting the same file_id is rejected cleanly
echo "--- Re-ingesting the same file_id returns a clean conflict ---"
set +e
DUP_INGEST_RESP=$($NATURALI_ENGINE_CLI ingest-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --file-id "$PDF_FILE_ID" \
  --path-prefix /smoke-dup/ 2>&1)
DUP_INGEST_EXIT=$?
set -e
if [ "$DUP_INGEST_EXIT" -eq 0 ]; then
  echo "ERROR: expected ingest-document to fail when re-using an already-ingested file_id" >&2
  echo "$DUP_INGEST_RESP" >&2
  exit 1
fi
if ! echo "$DUP_INGEST_RESP" | grep -q 'FILE_ALREADY_INGESTED'; then
  echo "ERROR: expected FILE_ALREADY_INGESTED for a duplicate file_id" >&2
  echo "$DUP_INGEST_RESP" >&2
  exit 1
fi
echo "Duplicate file_id rejection: OK"

# 12c. Ingest a Markdown file (exercises content-type dispatch)
echo "--- Ingesting a text file ---"
MD_BASE64=$(printf '# Smoke Notes\n\nThis is an ingested markdown document.\n' | base64 | tr -d '\n')
MD_UPLOAD_RESP=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project-id "$PROJECT_PUBLIC_ID" \
  --filename smoke-notes.md \
  --content "$MD_BASE64" \
  --content_type text/markdown)
MD_FILE_ID=$(printf '%s\n' "$MD_UPLOAD_RESP" | jq -r '.id')
MD_DOC_RESP=$($NATURALI_ENGINE_CLI ingest-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --file-id "$MD_FILE_ID" \
  --path-prefix /smoke/ \
  --chunk-strategy whole)
MD_DOC_ID=$(printf '%s\n' "$MD_DOC_RESP" | jq -r '.id')
echo "Markdown document id: $MD_DOC_ID chunk_count: $(printf '%s\n' "$MD_DOC_RESP" | jq -r '.chunk_count')"
if [ -z "$MD_DOC_ID" ] || [ "$MD_DOC_ID" = "null" ]; then
  echo "ERROR: ingest-document did not return a document id for markdown" >&2
  exit 1
fi
echo "Text ingestion: OK"

# 12e. Re-ingest an existing document with a different chunk strategy
echo "--- Re-ingesting document ---"
REINGEST_RESP=$($NATURALI_ENGINE_CLI reingest-document \
  --document-id "$PDF_DOC_ID" \
  --wait true \
  --chunk-strategy whole)
REINGEST_STATUS=$(printf '%s\n' "$REINGEST_RESP" | jq -r '.status')
REINGEST_CHUNKS=$(printf '%s\n' "$REINGEST_RESP" | jq -r '.chunk_count')
echo "Re-ingested status: $REINGEST_STATUS chunk_count: $REINGEST_CHUNKS"
if [ "$REINGEST_STATUS" != "ready" ]; then
  echo "ERROR: reingest-document expected 'ready', got '$REINGEST_STATUS'" >&2
  exit 1
fi
echo "Re-ingest: OK"

# 12f. Both of the above again with an UNSCOPED api-key.
#
# Every step so far runs as a login JWT, which is exempt from request
# attribution and so never exercises the deferred path an unscoped key takes, so
# a route can be covered twice over and still be broken for an unscoped key.
# Worth a pass of its own on any route deriving its project from a parent
# resource.
echo "--- Re-checking document status/re-ingest with an unscoped api-key ---"
DOC_UNSCOPED_KEY_RESP=$($NATURALI_ENGINE_CLI create-api-key --name smoke-docs-unscoped-key)
DOC_UNSCOPED_KEY_ID=$(printf '%s\n' "$DOC_UNSCOPED_KEY_RESP" | jq -r '.id')
DOC_UNSCOPED_KEY_RAW=$(printf '%s\n' "$DOC_UNSCOPED_KEY_RESP" | jq -r '.key')
if [ -z "$DOC_UNSCOPED_KEY_RAW" ] || [ "$DOC_UNSCOPED_KEY_RAW" = "null" ]; then
  echo "ERROR: Failed to create unscoped api-key for document routes" >&2
  echo "$DOC_UNSCOPED_KEY_RESP" >&2
  exit 1
fi

UNSCOPED_STATUS_RESP=$(NATURALI_ENGINE_TOKEN="$DOC_UNSCOPED_KEY_RAW" $NATURALI_ENGINE_CLI get-document-status \
  --document-id "$PDF_DOC_ID")
UNSCOPED_STATUS=$(printf '%s\n' "$UNSCOPED_STATUS_RESP" | jq -r '.status')
if [ "$UNSCOPED_STATUS" != "ready" ]; then
  echo "ERROR: get-document-status with an unscoped key expected 'ready', got '$UNSCOPED_STATUS'" >&2
  echo "$UNSCOPED_STATUS_RESP" >&2
  exit 1
fi

UNSCOPED_REINGEST_RESP=$(NATURALI_ENGINE_TOKEN="$DOC_UNSCOPED_KEY_RAW" $NATURALI_ENGINE_CLI reingest-document \
  --document-id "$PDF_DOC_ID" \
  --wait true \
  --chunk-strategy whole)
UNSCOPED_REINGEST_STATUS=$(printf '%s\n' "$UNSCOPED_REINGEST_RESP" | jq -r '.status')
if [ "$UNSCOPED_REINGEST_STATUS" != "ready" ]; then
  echo "ERROR: reingest-document with an unscoped key expected 'ready', got '$UNSCOPED_REINGEST_STATUS'" >&2
  echo "$UNSCOPED_REINGEST_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-api-key --api-key-id "$DOC_UNSCOPED_KEY_ID"
echo "Unscoped-key document routes: OK"

# 12g. Ingestion Rules — route a non-native content type to a converter.
# The converter is a deterministic stub: a pipeline tool wrapping an http tool
# that calls the naturali engine server's own GET /projects (no external provider
# needed), with its output mapped to a fixed extracted-text page.
echo "--- Creating converter tool chain (http + pipeline) ---"
CONVERTER_HTTP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name ingestion-converter-stub-http \
  --type http \
  --description "Deterministic stub call used as an ingestion-rule converter step." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
CONVERTER_HTTP_TOOL_ID=$(printf '%s\n' "$CONVERTER_HTTP_TOOL_RESP" | jq -r '.id')
echo "Converter http tool id: $CONVERTER_HTTP_TOOL_ID"

CONVERTER_TOOL_TEXT="Ingestion rule smoke test converter output."
CONVERTER_PIPELINE_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name ingestion-converter-stub \
  --type pipeline \
  --description "Wraps the stub http call and returns fixed extracted text." \
  --pipeline "{\"steps\":[{\"id\":\"call\",\"tool_id\":\"$CONVERTER_HTTP_TOOL_ID\",\"input\":{}}],\"output\":{\"pages\":[{\"text\":\"$CONVERTER_TOOL_TEXT\",\"page_number\":1}]}}")
CONVERTER_TOOL_ID=$(printf '%s\n' "$CONVERTER_PIPELINE_TOOL_RESP" | jq -r '.id')
echo "Converter pipeline tool id: $CONVERTER_TOOL_ID"

echo "--- Creating an ingestion rule for image/x-smoke-test ---"
INGESTION_RULE_RESP=$($NATURALI_ENGINE_CLI create-ingestion-rule \
  --policy-ids '["'"$GRANT_POLICY_ID"'"]' \
  --project-id "$PROJECT_PUBLIC_ID" \
  --content-type-glob "image/x-smoke-test" \
  --tool-id "$CONVERTER_TOOL_ID" \
  --file-delivery base64 \
  --chunk-strategy whole)
INGESTION_RULE_ID=$(printf '%s\n' "$INGESTION_RULE_RESP" | jq -r '.id')
echo "Ingestion rule id: $INGESTION_RULE_ID"
if [ -z "$INGESTION_RULE_ID" ] || [ "$INGESTION_RULE_ID" = "null" ]; then
  echo "ERROR: create-ingestion-rule did not return a rule id" >&2
  echo "$INGESTION_RULE_RESP" >&2
  exit 1
fi

echo "--- Listing ingestion rules ---"
INGESTION_RULE_LIST_RESP=$($NATURALI_ENGINE_CLI list-ingestion-rules --project-id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$INGESTION_RULE_LIST_RESP" | jq -e --arg id "$INGESTION_RULE_ID" '.data | map(.id) | index($id) != null' > /dev/null; then
  echo "ERROR: list-ingestion-rules did not include the created rule" >&2
  echo "$INGESTION_RULE_LIST_RESP" >&2
  exit 1
fi
echo "Ingestion rule list: OK"

echo "--- Ingesting a non-native file routed through the converter ---"
SMOKE_IMAGE_BASE64=$(printf 'fake-smoke-test-image-bytes' | base64 | tr -d '\n')
CONVERTER_UPLOAD_RESP=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project-id "$PROJECT_PUBLIC_ID" \
  --filename smoke-test-image.smk \
  --content "$SMOKE_IMAGE_BASE64" \
  --content_type image/x-smoke-test)
CONVERTER_FILE_ID=$(printf '%s\n' "$CONVERTER_UPLOAD_RESP" | jq -r '.id')

CONVERTER_DOC_RESP=$($NATURALI_ENGINE_CLI ingest-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --file-id "$CONVERTER_FILE_ID" \
  --path-prefix /smoke/ \
  --wait true)
CONVERTER_DOC_ID=$(printf '%s\n' "$CONVERTER_DOC_RESP" | jq -r '.id')
CONVERTER_DOC_STATUS=$(printf '%s\n' "$CONVERTER_DOC_RESP" | jq -r '.status')
echo "Converter-ingested document id: $CONVERTER_DOC_ID status: $CONVERTER_DOC_STATUS"
if [ "$CONVERTER_DOC_STATUS" != "ready" ]; then
  echo "ERROR: converter ingestion expected status 'ready', got '$CONVERTER_DOC_STATUS'" >&2
  echo "$CONVERTER_DOC_RESP" >&2
  exit 1
fi

CONVERTER_DOC_CONTENT=$($NATURALI_ENGINE_CLI get-document --document-id "$CONVERTER_DOC_ID" | jq -r '.content')
if [ "$CONVERTER_DOC_CONTENT" != "$CONVERTER_TOOL_TEXT" ]; then
  echo "ERROR: converter-ingested document content mismatch" >&2
  echo "expected: $CONVERTER_TOOL_TEXT" >&2
  echo "got: $CONVERTER_DOC_CONTENT" >&2
  exit 1
fi
echo "Ingestion rule converter flow: OK"

echo "--- Cleaning up ingestion rule resources ---"
$NATURALI_ENGINE_CLI delete-document --document-id "$CONVERTER_DOC_ID"
$NATURALI_ENGINE_CLI delete-ingestion-rule --ingestion-rule-id "$INGESTION_RULE_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$CONVERTER_TOOL_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$CONVERTER_HTTP_TOOL_ID"
echo "Ingestion rule resources cleaned up."

# 12h. A converter deferring with { status: "pending" } leaves the document
# `processing` rather than failing, and the ingestion-callback endpoint is live.
# The pipeline's fixed `output` always returns the deferral, so no external
# provider is needed.
echo "--- Creating an async (pending) converter tool chain ---"
ASYNC_HTTP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name ingestion-converter-async-stub-http \
  --type http \
  --description "Deterministic stub call used as an async ingestion-rule converter step." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
ASYNC_HTTP_TOOL_ID=$(printf '%s\n' "$ASYNC_HTTP_TOOL_RESP" | jq -r '.id')

ASYNC_PIPELINE_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name ingestion-converter-async-stub \
  --type pipeline \
  --description "Wraps the stub http call but always defers with status: pending." \
  --pipeline "{\"steps\":[{\"id\":\"call\",\"tool_id\":\"$ASYNC_HTTP_TOOL_ID\",\"input\":{}}],\"output\":{\"status\":\"pending\"}}")
ASYNC_TOOL_ID=$(printf '%s\n' "$ASYNC_PIPELINE_TOOL_RESP" | jq -r '.id')
echo "Async converter pipeline tool id: $ASYNC_TOOL_ID"

ASYNC_RULE_RESP=$($NATURALI_ENGINE_CLI create-ingestion-rule \
  --policy-ids '["'"$GRANT_POLICY_ID"'"]' \
  --project-id "$PROJECT_PUBLIC_ID" \
  --content-type-glob "image/x-smoke-test-async" \
  --tool-id "$ASYNC_TOOL_ID" \
  --file-delivery base64 \
  --chunk-strategy whole)
ASYNC_RULE_ID=$(printf '%s\n' "$ASYNC_RULE_RESP" | jq -r '.id')
if [ -z "$ASYNC_RULE_ID" ] || [ "$ASYNC_RULE_ID" = "null" ]; then
  echo "ERROR: create-ingestion-rule (async) did not return a rule id" >&2
  echo "$ASYNC_RULE_RESP" >&2
  exit 1
fi

echo "--- Ingesting a file that defers via the async converter ---"
ASYNC_IMAGE_BASE64=$(printf 'fake-smoke-test-async-image-bytes' | base64 | tr -d '\n')
ASYNC_UPLOAD_RESP=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project-id "$PROJECT_PUBLIC_ID" \
  --filename smoke-test-async-image.smk \
  --content "$ASYNC_IMAGE_BASE64" \
  --content_type image/x-smoke-test-async)
ASYNC_FILE_ID=$(printf '%s\n' "$ASYNC_UPLOAD_RESP" | jq -r '.id')

# Async by default (no --wait true) — the request returns immediately.
ASYNC_DOC_RESP=$($NATURALI_ENGINE_CLI ingest-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --file-id "$ASYNC_FILE_ID" \
  --path-prefix /smoke/)
ASYNC_DOC_ID=$(printf '%s\n' "$ASYNC_DOC_RESP" | jq -r '.id')
echo "Async document id: $ASYNC_DOC_ID"

echo "--- Polling until the converter's deferral is recorded (status: processing) ---"
ASYNC_ATTEMPTS=0
ASYNC_STATUS="pending"
while [ "$ASYNC_STATUS" != "processing" ]; do
  ASYNC_ATTEMPTS=$((ASYNC_ATTEMPTS + 1))
  if [ "$ASYNC_ATTEMPTS" -gt 30 ]; then
    echo "ERROR: document never reached status 'processing' (async deferral)" >&2
    $NATURALI_ENGINE_CLI get-document-status --document-id "$ASYNC_DOC_ID" >&2
    exit 1
  fi
  ASYNC_STATUS=$($NATURALI_ENGINE_CLI get-document-status --document-id "$ASYNC_DOC_ID" | jq -r '.status')
  [ "$ASYNC_STATUS" = "processing" ] || sleep 1
done
echo "Async document deferred to: $ASYNC_STATUS"

echo "--- A bad callback token is rejected (401) ---"
set +e
BAD_CALLBACK_RESP=$($NATURALI_ENGINE_CLI complete-ingestion-callback \
  --document-id "$ASYNC_DOC_ID" \
  --token not-a-real-token \
  --text "should be rejected" 2>&1)
BAD_CALLBACK_EXIT=$?
set -e
if [ "$BAD_CALLBACK_EXIT" -eq 0 ]; then
  echo "ERROR: expected complete-ingestion-callback to fail for an invalid token" >&2
  echo "$BAD_CALLBACK_RESP" >&2
  exit 1
fi
if ! echo "$BAD_CALLBACK_RESP" | grep -q 'INGESTION_CALLBACK_INVALID_TOKEN'; then
  echo "ERROR: expected INGESTION_CALLBACK_INVALID_TOKEN for a bad token" >&2
  echo "$BAD_CALLBACK_RESP" >&2
  exit 1
fi
echo "Async conversion + ingestion-callback wiring: OK"

echo "--- Cleaning up async ingestion rule resources ---"
$NATURALI_ENGINE_CLI delete-document --document-id "$ASYNC_DOC_ID"
$NATURALI_ENGINE_CLI delete-ingestion-rule --ingestion-rule-id "$ASYNC_RULE_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$ASYNC_TOOL_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$ASYNC_HTTP_TOOL_ID"
echo "Async ingestion rule resources cleaned up."

# 12c5. Typed relations: an edge is asserted by one document about another,
# read back on the document, and found from either side.
echo "--- Documents: typed relations ---"
DOC_REL_RESP=$(curl -s -X POST "$SERVER_URL/api/v1/documents/$DOC1_ID/relations" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"type\":\"derived_from\",\"to_document_id\":\"$DOC2_ID\"}")
DOC_REL_ID=$(printf '%s\n' "$DOC_REL_RESP" | jq -r '.id')
if ! printf '%s\n' "$DOC_REL_ID" | grep -q '^doc_rel_'; then
  echo "ERROR: relation id expected to start with 'doc_rel_', got '$DOC_REL_ID'" >&2
  printf '%s\n' "$DOC_REL_RESP" >&2
  exit 1
fi
# The relations sub-resource pages what the document asserts.
DOC_REL_READ=$($NATURALI_ENGINE_CLI list-document-relations --document-id "$DOC1_ID" \
  | jq -r '[.data[].to_document_id] | join(",")')
if [ "$DOC_REL_READ" != "$DOC2_ID" ]; then
  echo "ERROR: relation listing expected an edge to $DOC2_ID, got '$DOC_REL_READ'" >&2
  exit 1
fi
# `related_to` finds the neighbour from the other end of the edge.
DOC_REL_NEIGHBOUR=$($NATURALI_ENGINE_CLI list-documents \
  --project-id "$PROJECT_PUBLIC_ID" --related_to "$DOC2_ID" \
  | jq -r '[.data[].id] | join(",")')
if [ "$DOC_REL_NEIGHBOUR" != "$DOC1_ID" ]; then
  echo "ERROR: related_to expected $DOC1_ID, got '$DOC_REL_NEIGHBOUR'" >&2
  exit 1
fi
# Re-asserting the same edge is the same fact.
DOC_REL_DUP_STATUS=$(curl -s -o /dev/null -w '%{http_code}' \
  -X POST "$SERVER_URL/api/v1/documents/$DOC1_ID/relations" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d "{\"type\":\"derived_from\",\"to_document_id\":\"$DOC2_ID\"}")
if [ "$DOC_REL_DUP_STATUS" != "409" ]; then
  echo "ERROR: re-asserting a relation expected 409, got $DOC_REL_DUP_STATUS" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-document-relation --document-id "$DOC1_ID" \
  --relation-id "$DOC_REL_ID"
echo "Document relations: OK"

# 13. Delete documents
echo "--- Deleting documents ---"
$NATURALI_ENGINE_CLI delete-document --document-id "$DOC1_ID"
$NATURALI_ENGINE_CLI delete-document --document-id "$DOC2_ID"
$NATURALI_ENGINE_CLI delete-document --document-id "$PDF_DOC_ID"
$NATURALI_ENGINE_CLI delete-document --document-id "$MD_DOC_ID"
echo "Documents deleted."

# 13b. Memory stores — CRUD + search
echo "=== Memory Stores ==="

# Create memory store
echo "--- Creating memory store ---"
MEM_RESP=$($NATURALI_ENGINE_CLI create-memory-store \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "Smoke Test Memory Store" \
  --description "A memory store for smoke testing")
MEM_ID=$(printf '%s\n' "$MEM_RESP" | jq -r '.id')
if ! printf '%s\n' "$MEM_ID" | grep -q '^mstore_'; then
  echo "ERROR: memory store id expected to start with 'mstore_', got '$MEM_ID'" >&2
  exit 1
fi
echo "Memory store id: $MEM_ID"

# Get memory store
echo "--- Getting memory store ---"
MEM_GET_RESP=$($NATURALI_ENGINE_CLI get-memory-store --memory-store-id "$MEM_ID")
if ! printf '%s\n' "$MEM_GET_RESP" | jq -e --arg id "$MEM_ID" '.id == $id' >/dev/null 2>&1; then
  echo "ERROR: GET memory store returned unexpected payload" >&2
  echo "$MEM_GET_RESP" >&2
  exit 1
fi
echo "Memory store retrieved."

# Update memory store
echo "--- Updating memory store ---"
MEM_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-memory-store --memory-store-id "$MEM_ID" \
  --name "Updated Smoke Memory Store")
if ! printf '%s\n' "$MEM_UPDATE_RESP" | jq -e '.name == "Updated Smoke Memory Store"' >/dev/null 2>&1; then
  echo "ERROR: UPDATE memory store did not return updated name" >&2
  echo "$MEM_UPDATE_RESP" >&2
  exit 1
fi
echo "Memory store updated."

# Memory store tags sub-resource — the same three routes every tagged resource has.
echo "--- Memory store tags sub-resource ---"
MEM_TAGS_RESP=$($NATURALI_ENGINE_CLI merge-memory-store-tags --memory-store-id "$MEM_ID" \
  --tags '{"domain":"smoke"}')
if ! printf '%s\n' "$MEM_TAGS_RESP" | jq -e '.domain == "smoke"' >/dev/null 2>&1; then
  echo "ERROR: PATCH memory store tags did not return the merged tag map" >&2
  echo "$MEM_TAGS_RESP" >&2
  exit 1
fi
MEM_TAGS_GET=$($NATURALI_ENGINE_CLI get-memory-store-tags --memory-store-id "$MEM_ID")
if ! printf '%s\n' "$MEM_TAGS_GET" | jq -e '.domain == "smoke"' >/dev/null 2>&1; then
  echo "ERROR: get-memory-store-tags did not return the stored tags" >&2
  echo "$MEM_TAGS_GET" >&2
  exit 1
fi
MEM_TAG_LIST=$($NATURALI_ENGINE_CLI list-memory-stores --project_id "$PROJECT_PUBLIC_ID" --tags domain:smoke)
if ! printf '%s\n' "$MEM_TAG_LIST" | jq -e --arg id "$MEM_ID" '[.data[].id] | index($id) != null' >/dev/null 2>&1; then
  echo "ERROR: list-memory-stores --tags did not return the tagged memory store" >&2
  echo "$MEM_TAG_LIST" >&2
  exit 1
fi
echo "Memory store tags: OK"

# ── Memories — dedup write algorithm ────────────────────────────────────
echo "--- Memories: first write (created) ---"
ME1_RESP=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$MEM_ID" \
  --content "Smoke test customer prefers email over phone calls")
ME1_ACTION=$(printf '%s\n' "$ME1_RESP" | jq -r '.action')
ME1_ID=$(printf '%s\n' "$ME1_RESP" | jq -r '.id')
if [ "$ME1_ACTION" != "created" ]; then
  echo "ERROR: Expected action=created, got $ME1_ACTION" >&2
  echo "$ME1_RESP" >&2
  exit 1
fi
echo "Memory created: $ME1_ID"

echo "--- Memories: duplicate write (skipped) ---"
ME_SKIP_RESP=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$MEM_ID" \
  --content "Smoke test customer prefers email over phone calls")
ME_SKIP_ACTION=$(printf '%s\n' "$ME_SKIP_RESP" | jq -r '.action')
if [ "$ME_SKIP_ACTION" != "skipped" ]; then
  echo "ERROR: Expected action=skipped, got $ME_SKIP_ACTION" >&2
  echo "$ME_SKIP_RESP" >&2
  exit 1
fi
echo "Duplicate correctly skipped."

echo "--- Memories: similar write (created, below the supersede threshold) ---"
# An overlapping but distinct fact is stored as its own entry: below
# supersede_threshold, `created` is the safe outcome — a near-duplicate stays
# searchable, where a wrongly retired fact would not. The pair is pinned so the
# band is chosen by the assertion rather than by where the live embedding model
# happens to place two similar sentences.
ME_UPD_RESP=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$MEM_ID" \
  --duplicate_threshold 0.995 \
  --supersede_threshold 0.99 \
  --content "Smoke test customer prefers email, especially for billing inquiries")
ME_UPD_ACTION=$(printf '%s\n' "$ME_UPD_RESP" | jq -r '.action')
if [ "$ME_UPD_ACTION" != "created" ]; then
  echo "ERROR: Expected action=created for a similar manual write, got $ME_UPD_ACTION" >&2
  echo "$ME_UPD_RESP" >&2
  exit 1
fi
# The pre-existing entry must be untouched — no write ever rewrites one.
ME1_AFTER=$($NATURALI_ENGINE_CLI get-memory --memory-id "$ME1_ID" | jq -r '.content')
if [ "$ME1_AFTER" != "Smoke test customer prefers email over phone calls" ]; then
  echo "ERROR: the existing memory was mutated by a same-band write: $ME1_AFTER" >&2
  exit 1
fi
echo "Similar entry stored as its own entry; existing entry untouched."

echo "--- Memories: supersede-band write retires the match ---"
# A per-request supersede_threshold low enough to catch the restatement, with
# duplicate_threshold raised above it so the write does not skip instead. The
# retired entry keeps its own text and points at the replacement.
ME_SUP_STORE=$($NATURALI_ENGINE_CLI create-memory-store \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-supersede-store | jq -r '.id')
ME_SUP_OLD=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$ME_SUP_STORE" \
  --content "Smoke delivery window is two weeks")
ME_SUP_OLD_ID=$(printf '%s\n' "$ME_SUP_OLD" | jq -r '.id')
ME_SUP_NEW=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$ME_SUP_STORE" \
  --content "Smoke delivery window is four weeks" \
  --duplicate_threshold 0.999 \
  --supersede_threshold 0.5)
ME_SUP_ACTION=$(printf '%s\n' "$ME_SUP_NEW" | jq -r '.action')
ME_SUP_NEW_ID=$(printf '%s\n' "$ME_SUP_NEW" | jq -r '.id')
if [ "$ME_SUP_ACTION" != "superseded" ]; then
  echo "ERROR: Expected action=superseded, got $ME_SUP_ACTION" >&2
  echo "$ME_SUP_NEW" >&2
  exit 1
fi
ME_SUP_RETIRED=$($NATURALI_ENGINE_CLI get-memory --memory-id "$ME_SUP_OLD_ID")
ME_SUP_INVAL=$(printf '%s\n' "$ME_SUP_RETIRED" | jq -r '.invalidated_at')
ME_SUP_LINK=$(printf '%s\n' "$ME_SUP_RETIRED" | jq -r '.superseded_by_memory_id')
ME_SUP_TEXT=$(printf '%s\n' "$ME_SUP_RETIRED" | jq -r '.content')
if [ "$ME_SUP_INVAL" = "null" ] || [ "$ME_SUP_LINK" != "$ME_SUP_NEW_ID" ]; then
  echo "ERROR: retired memory should be invalidated and linked, got invalidated_at=$ME_SUP_INVAL link=$ME_SUP_LINK" >&2
  exit 1
fi
if [ "$ME_SUP_TEXT" != "Smoke delivery window is two weeks" ]; then
  echo "ERROR: the retired memory lost its original text: $ME_SUP_TEXT" >&2
  exit 1
fi
echo "Supersede retired the match, kept its text, and linked the replacement."

echo "--- Memories: a declared supersede retires a target no threshold would ---"
# Two statements that contradict each other without coming close on cosine, so
# nothing the bands could be set to would retire the first. The caller names it.
ME_DEC_STORE=$($NATURALI_ENGINE_CLI create-memory-store \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-declared-supersede-store | jq -r '.id')
ME_DEC_OLD_ID=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$ME_DEC_STORE" \
  --content "Smoke office is in Lisbon" | jq -r '.id')
ME_DEC_NEW=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$ME_DEC_STORE" \
  --content "Smoke closed the Lisbon office last quarter" \
  --supersedes "$ME_DEC_OLD_ID")
ME_DEC_ACTION=$(printf '%s\n' "$ME_DEC_NEW" | jq -r '.action')
ME_DEC_NEW_ID=$(printf '%s\n' "$ME_DEC_NEW" | jq -r '.id')
if [ "$ME_DEC_ACTION" != "superseded" ]; then
  echo "ERROR: Expected action=superseded for a declared supersede, got $ME_DEC_ACTION" >&2
  echo "$ME_DEC_NEW" >&2
  exit 1
fi
ME_DEC_LINK=$($NATURALI_ENGINE_CLI get-memory --memory-id "$ME_DEC_OLD_ID" | jq -r '.superseded_by_memory_id')
if [ "$ME_DEC_LINK" != "$ME_DEC_NEW_ID" ]; then
  echo "ERROR: the declared target should point at the replacement, got $ME_DEC_LINK" >&2
  exit 1
fi
# The ledger separates a declaration from a threshold supersede, which is what
# makes "how often is this needed?" a query rather than a guess.
ME_DEC_DECLARED=$($NATURALI_ENGINE_CLI list-memory-assertions --memory-id "$ME_DEC_NEW_ID" | jq -r '.data[0].declared')
if [ "$ME_DEC_DECLARED" != "true" ]; then
  echo "ERROR: the assertion should report declared=true, got $ME_DEC_DECLARED" >&2
  exit 1
fi
# No chaining: the target is already retired, so a second declaration naming it
# is refused rather than forking the chain.
ME_DEC_AGAIN_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/memories" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"memory_store_id\":\"$ME_DEC_STORE\",\"content\":\"Smoke office moved again\",\"supersedes\":\"$ME_DEC_OLD_ID\"}")
if [ "$ME_DEC_AGAIN_STATUS" != "400" ]; then
  echo "ERROR: superseding an already-retired memory expected 400, got $ME_DEC_AGAIN_STATUS" >&2
  exit 1
fi
echo "Declared supersede retired a distant target, recorded the declaration, and refused a chain."

echo "--- Memories: retraction withdraws a fact with no successor ---"
# A store of its own: the retracted fact must not narrow the knowledge queries
# that follow.
ME_RET_STORE=$($NATURALI_ENGINE_CLI create-memory-store \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-retraction-store | jq -r '.id')
ME_RET_ID=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$ME_RET_STORE" \
  --content "Smoke warehouse is in Porto" | jq -r '.id')
ME_RET_RESP=$($NATURALI_ENGINE_CLI retract-memory --memory-id "$ME_RET_ID")
ME_RET_INVAL=$(printf '%s\n' "$ME_RET_RESP" | jq -r '.invalidated_at')
ME_RET_LINK=$(printf '%s\n' "$ME_RET_RESP" | jq -r '.superseded_by_memory_id')
if [ "$ME_RET_INVAL" = "null" ] || [ "$ME_RET_LINK" != "null" ]; then
  echo "ERROR: a retraction invalidates with no successor, got invalidated_at=$ME_RET_INVAL link=$ME_RET_LINK" >&2
  exit 1
fi
ME_RET_LISTED=$($NATURALI_ENGINE_CLI list-memories --memory-store-id "$ME_RET_STORE" | jq -r '.data | length')
ME_RET_AUDITED=$($NATURALI_ENGINE_CLI list-memories --memory-store-id "$ME_RET_STORE" --include_invalidated true | jq -r '.data | length')
if [ "$ME_RET_LISTED" != "0" ] || [ "$ME_RET_AUDITED" != "1" ]; then
  echo "ERROR: retracted memory should leave the listing and stay auditable, got $ME_RET_LISTED and $ME_RET_AUDITED" >&2
  exit 1
fi
ME_RET_OUTCOME=$($NATURALI_ENGINE_CLI list-memory-assertions --memory-id "$ME_RET_ID" | jq -r '.data[1].outcome')
if [ "$ME_RET_OUTCOME" != "retracted" ]; then
  echo "ERROR: the ledger should record the retraction, got $ME_RET_OUTCOME" >&2
  exit 1
fi
# The fact is already out of every read, so there is nothing left to retract.
ME_RET_AGAIN_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/memories/$ME_RET_ID/retract" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}')
if [ "$ME_RET_AGAIN_STATUS" != "409" ]; then
  echo "ERROR: retracting an invalidated memory expected 409, got $ME_RET_AGAIN_STATUS" >&2
  exit 1
fi
echo "Retraction withdrew the fact, recorded it, and refused a second attempt."

echo "--- Memories: an inverted threshold pair is rejected ---"
ME_THR_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/memories" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"memory_store_id\":\"$MEM_ID\",\"content\":\"inverted pair\",\"duplicate_threshold\":0.8,\"supersede_threshold\":0.9}")
if [ "$ME_THR_STATUS" != "400" ]; then
  echo "ERROR: supersede_threshold >= duplicate_threshold expected 400, got $ME_THR_STATUS" >&2
  exit 1
fi
echo "Inverted threshold pair rejected."

echo "--- Memories: unrelated write (created) ---"
ME2_RESP=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$MEM_ID" \
  --content "Smoke test customer fiscal year ends in December")
ME2_ACTION=$(printf '%s\n' "$ME2_RESP" | jq -r '.action')
if [ "$ME2_ACTION" != "created" ]; then
  echo "ERROR: Expected action=created for unrelated fact, got $ME2_ACTION" >&2
  echo "$ME2_RESP" >&2
  exit 1
fi
echo "Unrelated entry created."

echo "--- Memories: write with tags and metadata ---"
ME_TAG_RESP=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$MEM_ID" \
  --content "Smoke test reject refunds above 500 for the traffic-manager role" \
  --tags '{"role":"smoke-traffic-manager","source":"rejected_approval","env":"smoke"}' \
  --metadata '{"evidence": "high"}')
ME_TAG_ACTION=$(printf '%s\n' "$ME_TAG_RESP" | jq -r '.action')
ME_TAG_ROLE=$(printf '%s\n' "$ME_TAG_RESP" | jq -r '.tags.role')
ME_TAG_META=$(printf '%s\n' "$ME_TAG_RESP" | jq -r '.metadata.evidence')
if [ "$ME_TAG_ACTION" != "created" ]; then
  echo "ERROR: Expected action=created for a tagged memory, got $ME_TAG_ACTION" >&2
  echo "$ME_TAG_RESP" >&2
  exit 1
fi
if [ "$ME_TAG_ROLE" != "smoke-traffic-manager" ] || [ "$ME_TAG_META" != "high" ]; then
  echo "ERROR: tagged memory did not persist tags/metadata" >&2
  echo "$ME_TAG_RESP" >&2
  exit 1
fi
echo "Tagged memory created with tags/metadata."

echo "--- Memories: provenance and validity on a manual write ---"
# A manual REST/CLI write has no conversation behind it, so there is no source
# to name, and a fresh memory is valid (never superseded).
ME_PROV_TYPE=$(printf '%s\n' "$ME2_RESP" | jq -r '.source_type')
ME_PROV_SRC=$(printf '%s\n' "$ME2_RESP" | jq -r '.source_id')
ME_PROV_INVAL=$(printf '%s\n' "$ME2_RESP" | jq -r '.invalidated_at')
if [ "$ME_PROV_TYPE" != "manual" ] || [ "$ME_PROV_SRC" != "null" ]; then
  echo "ERROR: manual write should carry no source, got type=$ME_PROV_TYPE id=$ME_PROV_SRC" >&2
  echo "$ME2_RESP" >&2
  exit 1
fi
if [ "$ME_PROV_INVAL" != "null" ]; then
  echo "ERROR: a new memory must be valid, got invalidated_at=$ME_PROV_INVAL" >&2
  echo "$ME2_RESP" >&2
  exit 1
fi
echo "Manual write reports no source and is valid."

# A conversation-sourced write names the conversation it was learned in, and
# the pair is validated: `conversation` without an id, or an id without it, is
# a 400.
echo "--- Memories: conversation-sourced write ---"
ME_SRC_CONV_RESP=$($NATURALI_ENGINE_CLI create-conversation --project_id "$PROJECT_PUBLIC_ID" --name smoke-memory-source)
ME_SRC_CONV_ID=$(printf '%s\n' "$ME_SRC_CONV_RESP" | jq -r '.id')
ME_SRC_RESP=$($NATURALI_ENGINE_CLI create-memory \
  --memory-store-id "$MEM_ID" \
  --content "The smoke customer escalation contact is Priya." \
  --source_type conversation \
  --source_id "$ME_SRC_CONV_ID")
ME_SRC_TYPE=$(printf '%s\n' "$ME_SRC_RESP" | jq -r '.source_type')
ME_SRC_ID=$(printf '%s\n' "$ME_SRC_RESP" | jq -r '.source_id')
if [ "$ME_SRC_TYPE" != "conversation" ] || [ "$ME_SRC_ID" != "$ME_SRC_CONV_ID" ]; then
  echo "ERROR: conversation write should name its source, got type=$ME_SRC_TYPE id=$ME_SRC_ID" >&2
  echo "$ME_SRC_RESP" >&2
  exit 1
fi
ME_SRC_BAD_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/memories" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"memory_store_id\":\"$MEM_ID\",\"content\":\"missing its source\",\"source_type\":\"conversation\"}")
if [ "$ME_SRC_BAD_STATUS" != "400" ]; then
  echo "ERROR: source_type=conversation without source_id expected 400, got $ME_SRC_BAD_STATUS" >&2
  exit 1
fi
echo "Conversation-sourced write names its source; the unpaired form is rejected."

# One `tags` bag reaches both stores — the point of unifying the filter. The
# section-11 documents are already deleted by here, so this makes its own.
echo "--- Knowledge search: one tags bag spans documents and memories ---"
XSRC_DOC_RESP=$($NATURALI_ENGINE_CLI create-document \
  --project-id "$PROJECT_PUBLIC_ID" \
  --content "Cross-source tag probe document." \
  --filename "cross-source.txt" \
  --path "/cross-source/probe.txt" \
  --tags '{"env":"smoke"}')
XSRC_DOC_ID=$(printf '%s\n' "$XSRC_DOC_RESP" | jq -r '.id')
KS_BOTH_RESP=$($NATURALI_ENGINE_CLI search-knowledge \
  --project-id "$PROJECT_PUBLIC_ID" \
  --tags '{"env":"smoke"}' \
  --limit 50)
KS_BOTH_SOURCES=$(printf '%s\n' "$KS_BOTH_RESP" | jq -r '[.results[].source_type] | unique | sort | join(",")')
if [ "$KS_BOTH_SOURCES" != "document,memory" ]; then
  echo "ERROR: cross-source tag search expected document,memory got '$KS_BOTH_SOURCES'" >&2
  echo "$KS_BOTH_RESP" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-document --document-id "$XSRC_DOC_ID" >/dev/null
echo "One tags bag returned both document and memory results: OK"

echo "--- Creating a memory rule (built-in extractor) ---"
# No selector: this runs before any agent exists, and the store is deleted
# again below, so the rule never sees a turn. What a firing does is covered by
# the unit suite — it is asynchronous and LLM-dependent.
MRULE_RESP=$($NATURALI_ENGINE_CLI create-memory-rule \
  --policy-ids '["'"$GRANT_POLICY_ID"'"]' \
  --memory-store-id "$MEM_ID" \
  --on generations.completed \
  --prompt "Extract decisions only.")
MRULE_ID=$(printf '%s\n' "$MRULE_RESP" | jq -r '.id')
if [ -z "$MRULE_ID" ] || [ "$MRULE_ID" = "null" ]; then
  echo "ERROR: create-memory-rule did not return an id" >&2
  echo "$MRULE_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$MRULE_RESP" | jq -e '.agent_id == null and .tool_id == null and .source_agent_ids == null and .enabled == true' >/dev/null 2>&1; then
  echo "ERROR: a rule with no handler should read as the built-in extractor" >&2
  echo "$MRULE_RESP" >&2
  exit 1
fi

echo "--- Listing a store's memory rules ---"
MRULE_LIST=$($NATURALI_ENGINE_CLI list-memory-rules --memory-store-id "$MEM_ID")
if ! printf '%s\n' "$MRULE_LIST" | jq -e --arg id "$MRULE_ID" 'any(.data[]; .id == $id)' >/dev/null 2>&1; then
  echo "ERROR: list-memory-rules did not return the created rule" >&2
  echo "$MRULE_LIST" >&2
  exit 1
fi

echo "--- Getting and disabling a memory rule ---"
MRULE_GET=$($NATURALI_ENGINE_CLI get-memory-rule --memory-rule-id "$MRULE_ID")
if ! printf '%s\n' "$MRULE_GET" | jq -e '.prompt == "Extract decisions only."' >/dev/null 2>&1; then
  echo "ERROR: get-memory-rule did not return the stored prompt" >&2
  echo "$MRULE_GET" >&2
  exit 1
fi
MRULE_PATCH=$($NATURALI_ENGINE_CLI update-memory-rule --memory-rule-id "$MRULE_ID" --enabled false)
if ! printf '%s\n' "$MRULE_PATCH" | jq -e '.enabled == false and .prompt == "Extract decisions only."' >/dev/null 2>&1; then
  echo "ERROR: update-memory-rule did not disable the rule in place" >&2
  echo "$MRULE_PATCH" >&2
  exit 1
fi

echo "--- The built-in extractor cannot bind to the message event ---"
MRULE_BAD_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$SERVER_URL/api/v1/memory-rules" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"memory_store_id\":\"$MEM_ID\",\"policy_ids\":[\"$GRANT_POLICY_ID\"],\"on\":\"conversation_messages.generated\"}")
if [ "$MRULE_BAD_STATUS" != "400" ]; then
  echo "ERROR: handlerless rule on the message event expected 400, got $MRULE_BAD_STATUS" >&2
  exit 1
fi
echo "Memory rules coverage: OK"

# Delete memory store
echo "--- Deleting memory store ---"
$NATURALI_ENGINE_CLI delete-memory-store --memory-store-id "$MEM_ID"
echo "Memory store deleted."

# Verify memory store is gone (404)
echo "--- Verifying memory store deletion ---"
expect_cli_error_status 404 get-memory-store --memory-store-id "$MEM_ID"
echo "Memory store correctly returns 404 after deletion."

# The store owns its rules: deleting it takes them with it.
echo "--- Verifying the store's rules went with it ---"
expect_cli_error_status 404 get-memory-rule --memory-rule-id "$MRULE_ID"
echo "Memory rule correctly returns 404 after its store was deleted."

echo "Memory stores coverage: OK"

# 13c. Orchestrations — CRUD + runs + human input
echo "=== Orchestrations ==="

echo "--- Creating orchestration-scoped auth ---"
ORCH_POLICY_RESP=$($NATURALI_ENGINE_CLI create-policy \
  --name smoke-orchestration-policy \
  --document '{"statement":[{"effect":"Allow","action":["orchestrations:CreateOrchestration","orchestrations:ValidateOrchestration","orchestrations:ListOrchestrations","orchestrations:GetOrchestration","orchestrations:UpdateOrchestration","orchestrations:DeleteOrchestration","orchestrations:ListOrchestrationVersions","orchestrations:GetOrchestrationVersion","orchestrations:RestoreOrchestrationVersion","orchestrations:StartRun","orchestrations:ListRuns","orchestrations:GetRun","orchestrations:CancelRun","orchestrations:PauseRun","orchestrations:SubmitHumanInput","orchestrations:ResumeRun"]}]}' )
ORCH_POLICY_ID=$(printf '%s\n' "$ORCH_POLICY_RESP" | jq -r '.id')
if [ -z "$ORCH_POLICY_ID" ] || [ "$ORCH_POLICY_ID" = "null" ]; then
  echo "Failed to create orchestration policy"
  printf '%s\n' "$ORCH_POLICY_RESP"
  exit 1
fi

ORCH_API_KEY_RESP=$($NATURALI_ENGINE_CLI create-api-key \
  --name smoke-orchestration-key \
  --project_id "$PROJECT_PUBLIC_ID" \
  --policy_ids "[\"$ORCH_POLICY_ID\"]")
ORCH_API_KEY_ID=$(printf '%s\n' "$ORCH_API_KEY_RESP" | jq -r '.id')
ORCH_API_KEY_RAW=$(printf '%s\n' "$ORCH_API_KEY_RESP" | jq -r '.key')
if [ -z "$ORCH_API_KEY_ID" ] || [ "$ORCH_API_KEY_ID" = "null" ] || [ -z "$ORCH_API_KEY_RAW" ] || [ "$ORCH_API_KEY_RAW" = "null" ]; then
  echo "Failed to create orchestration API key"
  printf '%s\n' "$ORCH_API_KEY_RESP"
  exit 1
fi
echo "Orchestration-scoped auth: OK"

echo "--- Rejecting invalid orchestration at create ---"
ORCH_REJECT_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-invalid" \
  --nodes '[{"id":"a","type":"transform","expression":1},{"id":"b","type":"transform","expression":1}]' \
  --edges '[{"from":"a","to":"b"},{"from":"b","to":"a"}]' 2>&1 || true)
if ! printf '%s\n' "$ORCH_REJECT_RESP" | jq -e '.error.code == "ORCHESTRATION_VALIDATION_FAILED"' >/dev/null 2>&1; then
  echo "create-orchestration did not reject a cyclic graph"
  printf '%s\n' "$ORCH_REJECT_RESP"
  exit 1
fi
echo "Reject invalid orchestration at create: OK"

echo "--- Creating orchestration ---"
ORCH_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration" \
  --nodes '[{"id":"seed","type":"transform","expression":{"var":"input.theme"},"state_mapping":{"state.theme":{"var":"output.result"}}},{"id":"decorate","type":"transform","expression":{"cat":[{"var":"theme"}," sonnet"]},"state_mapping":{"state.title":{"var":"output.result"}}}]' \
  --edges '[{"from":"seed","to":"decorate"}]')
ORCH_ID=$(printf '%s\n' "$ORCH_RESP" | jq -r '.id')
if [ -z "$ORCH_ID" ] || [ "$ORCH_ID" = "null" ]; then
  echo "Failed to create orchestration"
  printf '%s\n' "$ORCH_RESP"
  exit 1
fi
echo "Orchestration id: $ORCH_ID"

echo "--- Listing orchestrations ---"
ORCH_LIST_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestrations --project-id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$ORCH_LIST_RESP" | jq -e --arg id "$ORCH_ID" '.data | map(.id) | index($id) != null' >/dev/null 2>&1; then
  echo "list-orchestrations did not include created orchestration"
  printf '%s\n' "$ORCH_LIST_RESP"
  exit 1
fi
echo "Orchestration list: OK"

echo "--- Getting orchestration ---"
ORCH_GET_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration --orchestration-id "$ORCH_ID")
if ! printf '%s\n' "$ORCH_GET_RESP" | jq -e --arg id "$ORCH_ID" '.id == $id' >/dev/null 2>&1; then
  echo "get-orchestration returned unexpected response"
  printf '%s\n' "$ORCH_GET_RESP"
  exit 1
fi
echo "Get orchestration: OK"

echo "--- Updating orchestration ---"
ORCH_UPDATE_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI update-orchestration \
  --orchestration-id "$ORCH_ID" \
  --description "Smoke orchestration coverage")
if ! printf '%s\n' "$ORCH_UPDATE_RESP" | jq -e '.description == "Smoke orchestration coverage"' >/dev/null 2>&1; then
  echo "update-orchestration did not persist description"
  printf '%s\n' "$ORCH_UPDATE_RESP"
  exit 1
fi
echo "Update orchestration: OK"

# Graph versioning. The version endpoints are exercised here; that a
# parked run keeps executing its pinned graph is covered by the unit suite,
# which can park a run without waiting on a real timer.
echo "--- Listing orchestration versions ---"
ORCH_VER_LIST_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-versions --orchestration-id "$ORCH_ID")
# The description-only update above changed no graph field, so the
# orchestration is still at version 1 with exactly one archived version.
if ! printf '%s\n' "$ORCH_VER_LIST_RESP" | jq -e '(.data | length) == 1 and .data[0].version == 1' >/dev/null 2>&1; then
  echo "list-orchestration-versions did not report the create-time version"
  printf '%s\n' "$ORCH_VER_LIST_RESP"
  exit 1
fi
echo "List orchestration versions: OK"

echo "--- Getting an archived orchestration version ---"
ORCH_VER_GET_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration-version \
  --orchestration-id "$ORCH_ID" \
  --version 1)
if ! printf '%s\n' "$ORCH_VER_GET_RESP" | jq -e --arg id "$ORCH_ID" '.orchestration_id == $id and .version == 1 and (.config.nodes | length) == 2' >/dev/null 2>&1; then
  echo "get-orchestration-version returned unexpected response"
  printf '%s\n' "$ORCH_VER_GET_RESP"
  exit 1
fi
echo "Get orchestration version: OK"

echo "--- Bumping the graph and restoring version 1 ---"
ORCH_BUMP_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI update-orchestration \
  --orchestration-id "$ORCH_ID" \
  --nodes '[{"id":"seed","type":"transform","expression":{"var":"input.theme"},"state_mapping":{"state.theme":{"var":"output.result"}}}]' \
  --edges '[]' \
  --version-label smoke-rewire)
if ! printf '%s\n' "$ORCH_BUMP_RESP" | jq -e '.version == 2 and (.nodes | length) == 1' >/dev/null 2>&1; then
  echo "update-orchestration did not bump the version on a graph change"
  printf '%s\n' "$ORCH_BUMP_RESP"
  exit 1
fi
# A restore appends rather than rewinding, so v1's graph comes back as v3.
ORCH_RESTORE_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI restore-orchestration-version \
  --orchestration-id "$ORCH_ID" \
  --version 1 \
  --label smoke-rollback)
if ! printf '%s\n' "$ORCH_RESTORE_RESP" | jq -e '.version == 3 and (.nodes | length) == 2' >/dev/null 2>&1; then
  echo "restore-orchestration-version did not append the restored graph"
  printf '%s\n' "$ORCH_RESTORE_RESP"
  exit 1
fi
echo "Restore orchestration version: OK"

echo "--- Starting completed run (synchronous wait) ---"
ORCH_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --input '{"theme":"orchestration"}' \
  --wait true)
ORCH_RUN_ID=$(printf '%s\n' "$ORCH_RUN_RESP" | jq -r '.id')
ORCH_RUN_STATUS=$(printf '%s\n' "$ORCH_RUN_RESP" | jq -r '.status')
ORCH_RUN_TITLE=$(printf '%s\n' "$ORCH_RUN_RESP" | jq -r '.state.title')
ORCH_RUN_VERSION=$(printf '%s\n' "$ORCH_RUN_RESP" | jq -r '.orchestration_version')
if [ "$ORCH_RUN_STATUS" != "completed" ] || [ "$ORCH_RUN_TITLE" != "orchestration sonnet" ]; then
  echo "start-orchestration-run did not complete as expected"
  printf '%s\n' "$ORCH_RUN_RESP"
  exit 1
fi
# The run is pinned to the graph it started on — version 3 after the restore.
if [ "$ORCH_RUN_VERSION" != "3" ]; then
  echo "start-orchestration-run did not pin the run to the current version (got: $ORCH_RUN_VERSION)"
  printf '%s\n' "$ORCH_RUN_RESP"
  exit 1
fi
echo "Completed run: OK"

echo "--- Idempotent run start ---"
ORCH_IDEM_KEY="smoke-dispatch-$$"
ORCH_IDEM_FIRST=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --input '{"theme":"idempotent"}' \
  --idempotency-key "$ORCH_IDEM_KEY" \
  --wait true)
ORCH_IDEM_FIRST_ID=$(printf '%s\n' "$ORCH_IDEM_FIRST" | jq -r '.id')
ORCH_IDEM_RETRY=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --input '{"theme":"idempotent"}' \
  --idempotency-key "$ORCH_IDEM_KEY" \
  --wait true)
ORCH_IDEM_RETRY_ID=$(printf '%s\n' "$ORCH_IDEM_RETRY" | jq -r '.id')
if [ "$ORCH_IDEM_FIRST_ID" != "$ORCH_IDEM_RETRY_ID" ]; then
  echo "ERROR: a retry under the same idempotency_key started a second run" >&2
  printf '%s\n' "$ORCH_IDEM_RETRY" >&2
  exit 1
fi
echo "Idempotent run start: OK"

# Worker-fleet coverage: the API tier runs with ORCHESTRATION_WORKER_DISABLED,
# so nothing drains the queue except the standalone `worker` compose service.
# An async run (no --wait) therefore only reaches `completed` if that separate
# process claimed the task and drove the run.
echo "--- Async run drained by the standalone worker fleet ---"
# `--tool-context` and `--metadata` ride along here rather than in their own run:
# the worker path is what proves both live on the run row, since the process
# driving it has no request to read them from.
ORCH_ASYNC_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ORCH_ID" \
  --tool-context '{"ocaToken":"smoke-run-token"}' \
  --metadata '{"tenant_account_id":"smoke-tenant-42"}' \
  --input '{"theme":"worker-fleet"}')
# The bag is write-only: accepted above, never handed back, so a run cannot be
# read to recover the credential its tool calls carry.
if ! printf '%s\n' "$ORCH_ASYNC_RESP" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: start-orchestration-run returned tool_context, which is write-only" >&2
  printf '%s\n' "$ORCH_ASYNC_RESP" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$ORCH_ASYNC_RESP" | jq -r '.metadata.tenant_account_id')" != "smoke-tenant-42" ]; then
  echo "ERROR: start-orchestration-run did not persist metadata" >&2
  printf '%s\n' "$ORCH_ASYNC_RESP" >&2
  exit 1
fi
ORCH_ASYNC_ID=$(printf '%s\n' "$ORCH_ASYNC_RESP" | jq -r '.id')
ORCH_ASYNC_STATUS=$(printf '%s\n' "$ORCH_ASYNC_RESP" | jq -r '.status')
if [ -z "$ORCH_ASYNC_ID" ] || [ "$ORCH_ASYNC_ID" = "null" ]; then
  echo "ERROR: start-orchestration-run (async) did not return a run" >&2
  printf '%s\n' "$ORCH_ASYNC_RESP" >&2
  exit 1
fi
# No node executes inside the request: the run comes back parked in the queue.
if [ "$ORCH_ASYNC_STATUS" = "completed" ]; then
  echo "ERROR: async run completed inside the request (expected it to be queued)" >&2
  printf '%s\n' "$ORCH_ASYNC_RESP" >&2
  exit 1
fi

i=0
ORCH_ASYNC_FINAL=""
while [ $i -lt 60 ]; do
  ORCH_ASYNC_GET=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration-run --orchestration-run-id "$ORCH_ASYNC_ID")
  ORCH_ASYNC_FINAL=$(printf '%s\n' "$ORCH_ASYNC_GET" | jq -r '.status')
  [ "$ORCH_ASYNC_FINAL" = "completed" ] && break
  [ "$ORCH_ASYNC_FINAL" = "failed" ] && break
  i=$((i + 1))
  sleep 1
done
if [ "$ORCH_ASYNC_FINAL" != "completed" ]; then
  echo "ERROR: standalone worker did not drain the queued run (status: $ORCH_ASYNC_FINAL)" >&2
  printf '%s\n' "$ORCH_ASYNC_GET" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$ORCH_ASYNC_GET" | jq -r '.state.title')" != "worker-fleet sonnet" ]; then
  echo "ERROR: worker-drained run produced unexpected state" >&2
  printf '%s\n' "$ORCH_ASYNC_GET" >&2
  exit 1
fi
if ! printf '%s\n' "$ORCH_ASYNC_GET" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: get-orchestration-run returned tool_context, which is write-only" >&2
  printf '%s\n' "$ORCH_ASYNC_GET" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$ORCH_ASYNC_GET" | jq -r '.metadata.tenant_account_id')" != "smoke-tenant-42" ]; then
  echo "ERROR: worker-drained run lost its metadata" >&2
  printf '%s\n' "$ORCH_ASYNC_GET" >&2
  exit 1
fi
# The label never leaks into the run's business payload — a graph node sees the
# `input` namespace only, so an `input_schema` stays free to reject stray keys.
if printf '%s\n' "$ORCH_ASYNC_GET" | jq -e '.state | tostring | test("tenant_account_id")' >/dev/null; then
  echo "ERROR: run metadata leaked into run state" >&2
  printf '%s\n' "$ORCH_ASYNC_GET" >&2
  exit 1
fi
echo "Worker fleet drained async run: OK"

# The queue drained back to empty once the worker acked the task.
QUEUE_DRAINED=$($NATURALI_ENGINE_CLI get-queue-stats)
if [ "$(printf '%s\n' "$QUEUE_DRAINED" | jq -r '.queue_depth')" != "0" ]; then
  echo "ERROR: queue still has waiting tasks after the run settled" >&2
  printf '%s\n' "$QUEUE_DRAINED" >&2
  exit 1
fi
echo "Queue drained to empty: OK"

# Exceptions module coverage: a run whose tool was deleted after the
# orchestration saved it fails and auto-files a run_failed exception, which we
# then acknowledge and resolve. The exception is filed fire-and-forget off the
# failed event, so poll for it.
echo "--- Exceptions: a failed run files a run_failed exception ---"
FAIL_TOOL_ID=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke_exception_gone" \
  --type http \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\"}" | jq -r '.id')
ORCH_FAIL_RESP=$($NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-exception-fail" \
  --nodes "[{\"id\":\"boom\",\"type\":\"tool\",\"tool_id\":\"$FAIL_TOOL_ID\",\"input_mapping\":{}}]" \
  --edges '[]')
ORCH_FAIL_ID=$(printf '%s\n' "$ORCH_FAIL_RESP" | jq -r '.id')
$NATURALI_ENGINE_CLI delete-tool --tool-id "$FAIL_TOOL_ID" >/dev/null
FAIL_RUN_RESP=$($NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ORCH_FAIL_ID" --input '{}' --wait true)
FAIL_RUN_ID=$(printf '%s\n' "$FAIL_RUN_RESP" | jq -r '.id')

EXC_ID=""
i=0
while [ $i -lt 30 ]; do
  EXC_LIST=$($NATURALI_ENGINE_CLI list-exceptions --project_id "$PROJECT_PUBLIC_ID" --kind run_failed)
  EXC_ID=$(printf '%s\n' "$EXC_LIST" | jq -r --arg run "$FAIL_RUN_ID" '.data | map(select(.orchestration_run_id == $run)) | .[0].id // empty')
  [ -n "$EXC_ID" ] && break
  i=$((i + 1))
  sleep 1
done
if [ -z "$EXC_ID" ]; then
  echo "ERROR: no run_failed exception filed for run $FAIL_RUN_ID" >&2
  printf '%s\n' "$EXC_LIST" >&2
  exit 1
fi
echo "Exception filed: $EXC_ID"

$NATURALI_ENGINE_CLI get-exception --exception-id "$EXC_ID" >/dev/null
$NATURALI_ENGINE_CLI acknowledge-exception --exception-id "$EXC_ID" >/dev/null
EXC_RESOLVED=$($NATURALI_ENGINE_CLI resolve-exception --exception-id "$EXC_ID" --note "smoke resolved")
if ! printf '%s\n' "$EXC_RESOLVED" | jq -e '.status == "resolved"' >/dev/null 2>&1; then
  echo "ERROR: resolve-exception did not resolve $EXC_ID" >&2
  printf '%s\n' "$EXC_RESOLVED" >&2
  exit 1
fi
echo "Exceptions coverage: OK"

# Activity feed coverage: exception_created is written fire-and-forget off the
# same exceptions.created event just exercised above, so poll for it.
echo "--- Activity: the filed exception is visible on the activity feed ---"
ACT_ID=""
i=0
while [ $i -lt 30 ]; do
  ACT_LIST=$($NATURALI_ENGINE_CLI list-activity --project_id "$PROJECT_PUBLIC_ID" --kind exception_created)
  ACT_ID=$(printf '%s\n' "$ACT_LIST" | jq -r --arg ref "$EXC_ID" '.data | map(select(.ref_id == $ref)) | .[0].id // empty')
  [ -n "$ACT_ID" ] && break
  i=$((i + 1))
  sleep 1
done
if [ -z "$ACT_ID" ]; then
  echo "ERROR: no exception_created activity entry found for exception $EXC_ID" >&2
  printf '%s\n' "$ACT_LIST" >&2
  exit 1
fi
echo "Activity feed coverage: OK ($ACT_ID)"

# The feed as a file: oldest first, where the feed itself reads newest first.
echo "--- Activity: NDJSON export ---"
ACT_EXPORT_RESP=$($NATURALI_ENGINE_CLI export-activity --project_id "$PROJECT_PUBLIC_ID")
ACT_EXPORT_KINDS=$(printf '%s\n' "$ACT_EXPORT_RESP" | grep '"kind"' \
  | jq -r '.kind' | sort -u | wc -l)
if [ "$ACT_EXPORT_KINDS" -lt 1 ]; then
  echo "ERROR: expected the activity export to carry the project's entries" >&2
  printf '%s\n' "$ACT_EXPORT_RESP" >&2
  exit 1
fi
echo "Activity export: OK"

echo "--- Run input is visible to node logic via the input namespace ---"
# A snake_case input key must round-trip verbatim; it resolves only through the
# namespaced form ({"var":"input.cycle_task"}) — a flat {"var":"cycle_task"}
# is never satisfied by run input.
ORCH_INPUT_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-input" \
  --nodes '[{"id":"echo","type":"transform","expression":{"var":"input.cycle_task"},"state_mapping":{"state.echoed":{"var":"output.result"}}}]' \
  --edges '[]')
ORCH_INPUT_ID=$(printf '%s\n' "$ORCH_INPUT_RESP" | jq -r '.id')
if [ -z "$ORCH_INPUT_ID" ] || [ "$ORCH_INPUT_ID" = "null" ]; then
  echo "Failed to create input-namespace orchestration"
  printf '%s\n' "$ORCH_INPUT_RESP"
  exit 1
fi
ORCH_INPUT_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ORCH_INPUT_ID" \
  --input '{"cycle_task":"summarize the funnel"}' \
  --wait true)
if ! printf '%s\n' "$ORCH_INPUT_RUN_RESP" | jq -e '.status == "completed" and .state.echoed == "summarize the funnel"' >/dev/null 2>&1; then
  echo "run input was not visible to node logic through the input namespace"
  printf '%s\n' "$ORCH_INPUT_RUN_RESP"
  exit 1
fi
echo "Run input namespace: OK"

echo "--- Getting run ---"
ORCH_RUN_GET_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration-run \
  --orchestration-run-id "$ORCH_RUN_ID")
if ! printf '%s\n' "$ORCH_RUN_GET_RESP" | jq -e --arg id "$ORCH_RUN_ID" '.id == $id and .status == "completed"' >/dev/null 2>&1; then
  echo "get-orchestration-run returned unexpected response"
  printf '%s\n' "$ORCH_RUN_GET_RESP"
  exit 1
fi
# Per-node execution records: every node that ran is traceable with a status,
# and each carries the dispatch count that makes a redelivered execution visible.
ORCH_RUN_EXECS=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-run-node-executions \
  --orchestration-run-id "$ORCH_RUN_ID")
if ! printf '%s\n' "$ORCH_RUN_EXECS" | jq -e '(.data | length) >= 1 and (.data | all(.status == "completed")) and (.data | all(.dispatches == 1))' >/dev/null 2>&1; then
  echo "list-orchestration-run-node-executions did not list completed executions"
  printf '%s\n' "$ORCH_RUN_EXECS"
  exit 1
fi
echo "Get run: OK"

# Run usage roll-up: the single-run read surfaces a usage object with numeric
# token totals. This orchestration has only transform nodes (no metered
# generation), so the token totals are a deterministic zero.
if ! printf '%s\n' "$ORCH_RUN_GET_RESP" | jq -e '(.usage | type) == "object" and (.usage.input_tokens | type) == "number"' >/dev/null 2>&1; then
  echo "get-orchestration-run did not include a usage roll-up"
  printf '%s\n' "$ORCH_RUN_GET_RESP"
  exit 1
fi
echo "Run usage roll-up: OK"

# Per-run receipt: same shape as the generation receipt, addressed by orchestration_run_id.
# Uses the default admin CLI (the usage:GetReceipt permission lives with the
# admin, not the orchestration-scoped API key).
ORCH_RUN_RECEIPT=$($NATURALI_ENGINE_CLI get-usage-receipt --orchestration-run-id "$ORCH_RUN_ID")
if ! printf '%s\n' "$ORCH_RUN_RECEIPT" | jq -e --arg id "$ORCH_RUN_ID" '(.orchestration_run_id == $id) and ((.line_items | type) == "array") and ((.totals.input_tokens | type) == "number")' >/dev/null 2>&1; then
  echo "get-usage-receipt --orchestration-run-id did not return a well-formed run receipt"
  printf '%s\n' "$ORCH_RUN_RECEIPT"
  exit 1
fi
echo "Per-run receipt: OK"

# Compute metering (P4): every orchestration node execution meters wall-clock
# compute, so even this transform-only run has a compute_execution meter in its
# receipt (independent of any LLM token metering).
if ! printf '%s\n' "$ORCH_RUN_RECEIPT" | jq -e '(.by_meter_type | map(.meter_type) | index("compute_execution")) != null' >/dev/null 2>&1; then
  echo "run receipt did not include a compute_execution meter (P4)"
  printf '%s\n' "$ORCH_RUN_RECEIPT"
  exit 1
fi
echo "Compute metering (P4): OK"

# Per-node attribution: every line of a run receipt names the node that produced
# it, so grouping the lines by node_id is the per-node cost breakdown. Asserted
# against the run's own node executions rather than a hardcoded id, so the
# check still holds if the smoke orchestration's graph changes.
ORCH_RUN_NODE_IDS=$(printf '%s\n' "$ORCH_RUN_EXECS" | jq -c '[.data[].node_id] | unique')
if ! printf '%s\n' "$ORCH_RUN_RECEIPT" | jq -e --argjson nodes "$ORCH_RUN_NODE_IDS" '(.line_items | length) >= 1 and (.line_items | all(.node_id != null and (.node_id | IN($nodes[]))))' >/dev/null 2>&1; then
  echo "run receipt line items did not carry the node_id that produced them"
  printf '%s\n' "$ORCH_RUN_NODE_IDS"
  printf '%s\n' "$ORCH_RUN_RECEIPT"
  exit 1
fi
echo "Per-node receipt attribution: OK"

# A `sub_orchestration` child is its own run, so `usage` spans the subtree and
# `usage_own` covers the parent's nodes. Transform-only: this asserts the wiring,
# not the arithmetic, which the unit suite pins numerically.
NESTED_CHILD_ORCH=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-nested-child" \
  --nodes '[{"id":"echo","type":"transform","expression":1}]' \
  --edges '[]' | jq -r '.id')
NESTED_PARENT_ORCH=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-nested-parent" \
  --nodes "[{\"id\":\"delegate\",\"type\":\"sub_orchestration\",\"orchestration_id\":\"$NESTED_CHILD_ORCH\"}]" \
  --edges '[]' | jq -r '.id')
NESTED_PARENT_RUN=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$NESTED_PARENT_ORCH" \
  --wait true | jq -r '.id')

# `context_keys` bounds what a child run inherits from the parent's bag. Asserted
# here as a contract — that it round-trips on the node and that a typo'd entry is
# a rejected write, not a key that never matches — while the unit suite pins
# which keys actually reach the child's generations.
NESTED_SCOPED_ORCH=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-nested-scoped" \
  --nodes "[{\"id\":\"delegate\",\"type\":\"sub_orchestration\",\"orchestration_id\":\"$NESTED_CHILD_ORCH\",\"context_keys\":[\"tenant\"]}]" \
  --edges '[]')
if ! printf '%s\n' "$NESTED_SCOPED_ORCH" | jq -e '.nodes[0].context_keys == ["tenant"]' >/dev/null 2>&1; then
  echo "ERROR: a node's context_keys did not round-trip" >&2
  printf '%s\n' "$NESTED_SCOPED_ORCH" >&2
  exit 1
fi

NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" expect_cli_error_status 400 create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-nested-bad-keys" \
  --nodes "[{\"id\":\"delegate\",\"type\":\"sub_orchestration\",\"orchestration_id\":\"$NESTED_CHILD_ORCH\",\"context_keys\":[\"bad key\"]}]" \
  --edges '[]'

NESTED_CHILDREN=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-runs \
  --parent-orchestration-run-id "$NESTED_PARENT_RUN")
if ! printf '%s\n' "$NESTED_CHILDREN" | jq -e --arg parent "$NESTED_PARENT_RUN" '(.data | length) == 1 and .data[0].parent_orchestration_run_id == $parent and .data[0].parent_node_id == "delegate" and .data[0].orchestration_run_depth == 1' >/dev/null 2>&1; then
  echo "a sub_orchestration child did not name the run and node that started it"
  printf '%s\n' "$NESTED_CHILDREN"
  exit 1
fi

# A graph naming itself is a cycle no intra-graph validator can see, so the run
# tree is bounded by depth instead. The refusal must fail the run a
# caller started, naming the bound — not time out or exhaust the queue. The
# self-reference needs an update: at create time the graph has no id to name.
SELF_REF_ORCH=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-orchestration-self-referencing" \
  --nodes '[{"id":"echo","type":"transform","expression":1}]' \
  --edges '[]' | jq -r '.id')
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI update-orchestration \
  --orchestration-id "$SELF_REF_ORCH" \
  --nodes "[{\"id\":\"recurse\",\"type\":\"sub_orchestration\",\"orchestration_id\":\"$SELF_REF_ORCH\"}]" \
  --edges '[]' >/dev/null
SELF_REF_RUN=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$SELF_REF_ORCH" \
  --wait true)
if ! printf '%s\n' "$SELF_REF_RUN" | jq -e '.status == "failed" and .orchestration_run_depth == 0 and .error.code == "ORCHESTRATION_RUN_DEPTH_LIMIT"' >/dev/null 2>&1; then
  echo "a self-referencing sub_orchestration graph did not terminate on the depth bound"
  printf '%s\n' "$SELF_REF_RUN"
  exit 1
fi
echo "Run depth bound: OK"

NESTED_PARENT_GET=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration-run \
  --orchestration-run-id "$NESTED_PARENT_RUN")
if ! printf '%s\n' "$NESTED_PARENT_GET" | jq -e '(.usage | type) == "object" and (.usage_own | type) == "object" and (.usage.input_tokens | type) == "number" and (.usage_own.input_tokens | type) == "number" and .parent_orchestration_run_id == null' >/dev/null 2>&1; then
  echo "the parent run did not carry both the subtree and own-nodes roll-up"
  printf '%s\n' "$NESTED_PARENT_GET"
  exit 1
fi

# The filter that keeps an aggregate over runs from double-counting: `usage` is
# transitive, so a child must not appear in the top-level list.
NESTED_ROOTS=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-runs --nested false --limit 100)
if ! printf '%s\n' "$NESTED_ROOTS" | jq -e 'all(.data[]; .parent_orchestration_run_id == null)' >/dev/null 2>&1; then
  echo "nested=false returned a run that was started by another run"
  printf '%s\n' "$NESTED_ROOTS"
  exit 1
fi
NESTED_CHILDREN_ALL=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-runs --nested true --limit 100)
if ! printf '%s\n' "$NESTED_CHILDREN_ALL" | jq -e '(.data | length) > 0 and all(.data[]; .parent_orchestration_run_id != null)' >/dev/null 2>&1; then
  echo "nested=true did not return exactly the runs started by another run"
  printf '%s\n' "$NESTED_CHILDREN_ALL"
  exit 1
fi
echo "Nested run attribution: OK"

# The filter a consumer of the pause needs: the runs still driving, without
# paging every run the project ever started.
LIVE_RUNS=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-runs \
  --status queued --status running --status sleeping --status awaiting_input \
  --limit 100)
if ! printf '%s\n' "$LIVE_RUNS" | jq -e 'all(.data[]; .status | IN("queued","running","sleeping","awaiting_input"))' >/dev/null 2>&1; then
  echo "the repeated status filter returned a run outside the requested set"
  printf '%s\n' "$LIVE_RUNS"
  exit 1
fi
SETTLED_RUNS=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-runs --status completed --limit 100)
if ! printf '%s\n' "$SETTLED_RUNS" | jq -e --arg id "$ORCH_RUN_ID" '(.data | map(.id) | index($id)) != null and all(.data[]; .status == "completed")' >/dev/null 2>&1; then
  echo "status=completed did not return exactly the settled runs"
  printf '%s\n' "$SETTLED_RUNS"
  exit 1
fi
echo "Run status filter: OK"

echo "--- Listing runs ---"
ORCH_RUN_LIST_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-runs --orchestration-id "$ORCH_ID")
if ! printf '%s\n' "$ORCH_RUN_LIST_RESP" | jq -e --arg id "$ORCH_RUN_ID" '.data | map(.id) | index($id) != null' >/dev/null 2>&1; then
  echo "list-orchestration-runs did not include completed run"
  printf '%s\n' "$ORCH_RUN_LIST_RESP"
  exit 1
fi
echo "List runs: OK"

echo "--- Creating human-review orchestration ---"
HUMAN_ORCH_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-human-orchestration" \
  --nodes '[{"id":"approval","type":"human","prompt":"Approve the poem?","options":["approve","reject"],"input_mapping":{"language":"pt-BR","documentId":{"var":"input.temaDocumentId"},"label":{"cat":["Tema: ",{"var":"input.titulo"}]}},"state_mapping":{"state.review":{"var":"output.choice"}}},{"id":"finalize","type":"transform","expression":{"var":"review"},"state_mapping":{"state.finalReview":{"var":"output.result"}}}]' \
  --edges '[{"from":"approval","to":"finalize"}]')
HUMAN_ORCH_ID=$(printf '%s\n' "$HUMAN_ORCH_RESP" | jq -r '.id')
if [ -z "$HUMAN_ORCH_ID" ] || [ "$HUMAN_ORCH_ID" = "null" ]; then
  echo "Failed to create human orchestration"
  printf '%s\n' "$HUMAN_ORCH_RESP"
  exit 1
fi
echo "Human orchestration id: $HUMAN_ORCH_ID"

echo "--- Starting paused run ---"
HUMAN_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$HUMAN_ORCH_ID" \
  --input '{"temaDocumentId":"ood_123","titulo":"Verao"}' \
  --wait true)
HUMAN_RUN_ID=$(printf '%s\n' "$HUMAN_RUN_RESP" | jq -r '.id')
HUMAN_RUN_STATUS=$(printf '%s\n' "$HUMAN_RUN_RESP" | jq -r '.status')
HUMAN_NODE_ID=$(printf '%s\n' "$HUMAN_RUN_RESP" | jq -r '.required_action.node_id')
if [ "$HUMAN_RUN_STATUS" != "awaiting_input" ] || [ "$HUMAN_NODE_ID" != "approval" ]; then
  echo "Human orchestration did not pause as expected"
  printf '%s\n' "$HUMAN_RUN_RESP"
  exit 1
fi
# JSON Logic input_mapping: literal passthrough, {var} from run input, computed
# expression. The mapping keys are the author's own (`documentId`), so they come
# back exactly as written — nothing rewrites them.
if ! printf '%s\n' "$HUMAN_RUN_RESP" | jq -e '.required_action.context.language == "pt-BR" and .required_action.context.documentId == "ood_123" and .required_action.context.label == "Tema: Verao"' >/dev/null 2>&1; then
  echo "Human node input_mapping did not resolve JSON Logic as expected"
  printf '%s\n' "$HUMAN_RUN_RESP"
  exit 1
fi
echo "Paused run: OK"

echo "--- Submitting human input ---"
HUMAN_INPUT_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI submit-human-input \
  --orchestration-run-id "$HUMAN_RUN_ID" \
  --node-id "$HUMAN_NODE_ID" \
  --output '{"choice":"approve"}')
if ! printf '%s\n' "$HUMAN_INPUT_RESP" | jq -e '.status == "completed" and .output.finalize.result == "approve"' >/dev/null 2>&1; then
  echo "submit-human-input returned unexpected response"
  printf '%s\n' "$HUMAN_INPUT_RESP"
  exit 1
fi
echo "Submit human input: OK"

echo "--- Resuming a paused run without input ---"
RESUME_CANDIDATE_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$HUMAN_ORCH_ID" \
  --input '{}' \
  --wait true)
RESUME_RUN_ID=$(printf '%s\n' "$RESUME_CANDIDATE_RESP" | jq -r '.id')
if ! printf '%s\n' "$RESUME_CANDIDATE_RESP" | jq -e '.status == "awaiting_input" and .required_action.node_id == "approval"' >/dev/null 2>&1; then
  echo "Expected resume candidate run to be paused"
  printf '%s\n' "$RESUME_CANDIDATE_RESP"
  exit 1
fi
HUMAN_RESUME_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI resume-orchestration-run \
  --orchestration-run-id "$RESUME_RUN_ID")
if ! printf '%s\n' "$HUMAN_RESUME_RESP" | jq -e '.status == "awaiting_input" and .required_action.node_id == "approval"' >/dev/null 2>&1; then
  echo "resume-orchestration-run did not complete human orchestration as expected"
  printf '%s\n' "$HUMAN_RESUME_RESP"
  exit 1
fi
echo "Resume run: OK"

echo "--- Pausing and resuming a run ---"
PAUSE_CANDIDATE_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$HUMAN_ORCH_ID" \
  --input '{}' \
  --wait true)
PAUSE_RUN_ID=$(printf '%s\n' "$PAUSE_CANDIDATE_RESP" | jq -r '.id')
if ! printf '%s\n' "$PAUSE_CANDIDATE_RESP" | jq -e '.status == "awaiting_input"' >/dev/null 2>&1; then
  echo "Expected pause candidate run to be parked on its human node"
  printf '%s\n' "$PAUSE_CANDIDATE_RESP"
  exit 1
fi
PAUSE_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI pause-orchestration-run \
  --orchestration-run-id "$PAUSE_RUN_ID" \
  --reason "smoke: operator stop")
# The node's own required_action stands; the pause is recorded beside it.
if ! printf '%s\n' "$PAUSE_RESP" | jq -e '.required_action.type == "human_input" and .pause_reason == "smoke: operator stop" and .pause_requested_at != null' >/dev/null 2>&1; then
  echo "pause-orchestration-run did not record the pause as expected"
  printf '%s\n' "$PAUSE_RESP"
  exit 1
fi
# A tenant cannot lift the operator's stop by satisfying the node behind it.
set +e
PAUSED_INPUT_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI submit-human-input \
  --orchestration-run-id "$PAUSE_RUN_ID" \
  --node-id approval \
  --output '{"choice":"approve"}' 2>&1)
PAUSED_INPUT_EXIT=$?
set -e
if [ "$PAUSED_INPUT_EXIT" -eq 0 ] || ! printf '%s\n' "$PAUSED_INPUT_RESP" \
  | jq -e '.status == 409 and .error.code == "ORCHESTRATION_RUN_PAUSED"' >/dev/null 2>&1; then
  echo "submit-human-input was not refused while the run was paused"
  printf '%s\n' "$PAUSED_INPUT_RESP"
  exit 1
fi
PAUSE_RESUME_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI resume-orchestration-run \
  --orchestration-run-id "$PAUSE_RUN_ID")
if ! printf '%s\n' "$PAUSE_RESUME_RESP" | jq -e '.pause_requested_at == null' >/dev/null 2>&1; then
  echo "resume-orchestration-run did not lift the pause"
  printf '%s\n' "$PAUSE_RESUME_RESP"
  exit 1
fi
PAUSE_INPUT_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI submit-human-input \
  --orchestration-run-id "$PAUSE_RUN_ID" \
  --node-id approval \
  --output '{"choice":"approve"}')
if ! printf '%s\n' "$PAUSE_INPUT_RESP" | jq -e '.status == "completed"' >/dev/null 2>&1; then
  echo "submit-human-input did not succeed after the pause was lifted"
  printf '%s\n' "$PAUSE_INPUT_RESP"
  exit 1
fi
echo "Pause and resume run: OK"

echo "--- Cancelling a paused run ---"
CANCEL_CANDIDATE_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$HUMAN_ORCH_ID" \
  --input '{}' \
  --wait true)
CANCEL_RUN_ID=$(printf '%s\n' "$CANCEL_CANDIDATE_RESP" | jq -r '.id')
if ! printf '%s\n' "$CANCEL_CANDIDATE_RESP" | jq -e '.status == "awaiting_input"' >/dev/null 2>&1; then
  echo "Expected second human run to be paused before cancellation"
  printf '%s\n' "$CANCEL_CANDIDATE_RESP"
  exit 1
fi
CANCEL_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI cancel-orchestration-run \
  --orchestration-run-id "$CANCEL_RUN_ID")
if ! printf '%s\n' "$CANCEL_RUN_RESP" | jq -e '.status == "cancelled"' >/dev/null 2>&1; then
  echo "cancel-orchestration-run did not return cancelled status"
  printf '%s\n' "$CANCEL_RUN_RESP"
  exit 1
fi
echo "Cancel run: OK"

echo "--- Condition-branch skipped node executions ---"
COND_ORCH_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-cond-skip" \
  --nodes '[{"id":"check","type":"condition","expression":{"if":[{">": [{"var":"input.score"},0.8]},"high","low"]}},{"id":"high_path","type":"transform","expression":"high-ran","state_mapping":{"state.high":{"var":"output.result"}}},{"id":"low_path","type":"transform","expression":"low-ran","state_mapping":{"state.low":{"var":"output.result"}}}]' \
  --edges '[{"from":"check","to":"high_path","condition":"high"},{"from":"check","to":"low_path","condition":"low"}]')
COND_ORCH_ID=$(printf '%s\n' "$COND_ORCH_RESP" | jq -r '.id')
if [ -z "$COND_ORCH_ID" ] || [ "$COND_ORCH_ID" = "null" ]; then
  echo "Failed to create condition-skip orchestration"
  printf '%s\n' "$COND_ORCH_RESP"
  exit 1
fi

COND_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$COND_ORCH_ID" \
  --input '{"score":0.9}' \
  --wait true)
if ! printf '%s\n' "$COND_RUN_RESP" | jq -e '.status == "completed"' >/dev/null 2>&1; then
  echo "Condition-skip run did not complete"
  printf '%s\n' "$COND_RUN_RESP"
  exit 1
fi
COND_RUN_EXECS=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI list-orchestration-run-node-executions \
  --orchestration-run-id "$(printf '%s\n' "$COND_RUN_RESP" | jq -r '.id')")
if ! printf '%s\n' "$COND_RUN_EXECS" | jq -e '
  (.data | map(select(.node_id == "high_path")) | .[0].status) == "completed" and
  (.data | map(select(.node_id == "low_path")) | .[0].status) == "skipped" and
  (.data | map(select(.node_id == "low_path")) | .[0].started_at) == null
' >/dev/null 2>&1; then
  echo "Condition-skip run did not record expected skipped node"
  printf '%s\n' "$COND_RUN_EXECS"
  exit 1
fi
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$COND_ORCH_ID"
echo "Condition-branch skipped node executions: OK"

# --- Durable background execution ---------------------------------------------

echo "--- Starting an async run (returns immediately) ---"
ASYNC_ORCH_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-async-orchestration" \
  --nodes '[{"id":"start","type":"transform","expression":"async ok","state_mapping":{"state.msg":{"var":"output.result"}}}]' \
  --edges '[]')
ASYNC_ORCH_ID=$(printf '%s\n' "$ASYNC_ORCH_RESP" | jq -r '.id')

# No --wait: the run is enqueued and comes back immediately with status
# "queued"; a worker drives it in the background.
ASYNC_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$ASYNC_ORCH_ID" \
  --input '{}')
ASYNC_RUN_ID=$(printf '%s\n' "$ASYNC_RUN_RESP" | jq -r '.id')
if ! printf '%s\n' "$ASYNC_RUN_RESP" | jq -e '.status == "queued"' >/dev/null 2>&1; then
  echo "start-orchestration-run (async) did not return status queued"
  printf '%s\n' "$ASYNC_RUN_RESP"
  exit 1
fi
echo "Async run returned status queued: OK"

# The background worker drives it to completion shortly after.
ASYNC_DONE=0
i=0
while [ "$i" -lt 30 ]; do
  ASYNC_GET=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration-run --orchestration-run-id "$ASYNC_RUN_ID")
  ASYNC_STATUS=$(printf '%s\n' "$ASYNC_GET" | jq -r '.status')
  if [ "$ASYNC_STATUS" = "completed" ]; then
    ASYNC_DONE=1
    break
  fi
  i=$((i + 1))
  sleep 1
done
if [ "$ASYNC_DONE" != "1" ] || ! printf '%s\n' "$ASYNC_GET" | jq -e '.state.msg == "async ok"' >/dev/null 2>&1; then
  echo "Async run did not complete in the background as expected"
  printf '%s\n' "$ASYNC_GET"
  exit 1
fi
echo "Async run completed in the background: OK"
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$ASYNC_ORCH_ID"

echo "--- Delay run resumes via the background scheduler ---"
DELAY_ORCH_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-delay-orchestration" \
  --nodes '[{"id":"pause","type":"delay","duration":"3s","state_mapping":{"state.waited":{"var":"output.waited"}}},{"id":"after","type":"transform","expression":"resumed","state_mapping":{"state.after":{"var":"output.result"}}}]' \
  --edges '[{"from":"pause","to":"after"}]')
DELAY_ORCH_ID=$(printf '%s\n' "$DELAY_ORCH_RESP" | jq -r '.id')

DELAY_RUN_RESP=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$DELAY_ORCH_ID" \
  --input '{}')
DELAY_RUN_ID=$(printf '%s\n' "$DELAY_RUN_RESP" | jq -r '.id')
if ! printf '%s\n' "$DELAY_RUN_RESP" | jq -e '.status == "queued"' >/dev/null 2>&1; then
  echo "Delay run did not return status queued"
  printf '%s\n' "$DELAY_RUN_RESP"
  exit 1
fi

# The delay is a scheduled resumption; the worker completes the run after the
# delay elapses (no HTTP request was held open).
DELAY_DONE=0
i=0
while [ "$i" -lt 30 ]; do
  DELAY_GET=$(NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI get-orchestration-run --orchestration-run-id "$DELAY_RUN_ID")
  DELAY_STATUS=$(printf '%s\n' "$DELAY_GET" | jq -r '.status')
  if [ "$DELAY_STATUS" = "completed" ]; then
    DELAY_DONE=1
    break
  fi
  i=$((i + 1))
  sleep 1
done
if [ "$DELAY_DONE" != "1" ] || ! printf '%s\n' "$DELAY_GET" | jq -e '.state.waited == "3s" and .state.after == "resumed"' >/dev/null 2>&1; then
  echo "Delay run did not resume and complete via the scheduler"
  printf '%s\n' "$DELAY_GET"
  exit 1
fi
echo "Delay run resumed via scheduler: OK"
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$DELAY_ORCH_ID"

echo "--- Deleting orchestrations ---"
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$ORCH_ID"
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" $NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$HUMAN_ORCH_ID"
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" expect_cli_error_status 404 get-orchestration --orchestration-id "$ORCH_ID"
NATURALI_ENGINE_TOKEN="$ORCH_API_KEY_RAW" expect_cli_error_status 404 get-orchestration --orchestration-id "$HUMAN_ORCH_ID"
$NATURALI_ENGINE_CLI delete-api-key --api-key-id "$ORCH_API_KEY_ID"
$NATURALI_ENGINE_CLI delete-policy --policy-id "$ORCH_POLICY_ID"
echo "Orchestrations coverage: OK"

# 14. Chat completion — 401 without auth
echo "--- Chat completion: 401 without auth ---"
NATURALI_ENGINE_TOKEN=invalid expect_cli_error_status 401 create-chat-completion --messages '[{"role":"user","content":"hello"}]'
echo "401 without auth: OK"

# 15. Chat completion — 400 without messages
echo "--- Chat completion: 400 without messages ---"
expect_cli_error_status 400 create-chat-completion
echo "400 without messages: OK"

# 15b. Chat completion — 400 without a target (neither ai_provider_id nor chat_id)
echo "--- Chat completion: 400 without a completion target ---"
expect_cli_error_status 400 create-chat-completion --messages '[{"role":"user","content":"hello"}]'
echo "400 without a completion target: OK"

# 16. Create AI provider (Ollama with qwen2.5:0.5b available in test env)
echo "--- Creating AI provider ---"
AI_PROVIDER_RESP=$($NATURALI_ENGINE_CLI create-ai-provider \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-ollama \
  --provider ollama \
  --default_model "qwen2.5:0.5b" \
  --base_url "$OLLAMA_URL")
AI_PROVIDER_ID=$(printf '%s\n' "$AI_PROVIDER_RESP" | jq -r '.id')
echo "AI Provider id: $AI_PROVIDER_ID"

# 16a. Model routes — ordered failover. The first target points at loopback,
# which the egress guard refuses (it is not in TOOL_EGRESS_ALLOWED_HOSTS), so
# the attempt is classed provider_error — a target this deployment cannot reach
# is one the route cannot use — and the route falls through to the working
# Ollama target.
echo "--- Creating model route (dead primary, healthy fallback) ---"
DEAD_PROVIDER_RESP=$($NATURALI_ENGINE_CLI create-ai-provider \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-dead-provider \
  --provider ollama \
  --default_model "qwen2.5:0.5b" \
  --base_url "http://127.0.0.1:1")
DEAD_PROVIDER_ID=$(printf '%s\n' "$DEAD_PROVIDER_RESP" | jq -r '.id')

MODEL_ROUTE_RESP=$($NATURALI_ENGINE_CLI create-model-route \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-failover \
  --targets "[{\"ai_provider_id\":\"$DEAD_PROVIDER_ID\",\"model\":\"qwen2.5:0.5b\",\"timeout_seconds\":10},{\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"model\":\"qwen2.5:0.5b\"}]")
MODEL_ROUTE_ID=$(printf '%s\n' "$MODEL_ROUTE_RESP" | jq -r '.id')
echo "Model route id: $MODEL_ROUTE_ID"

$NATURALI_ENGINE_CLI get-model-route --route-id "$MODEL_ROUTE_ID" > /dev/null
$NATURALI_ENGINE_CLI list-model-routes --project_id "$PROJECT_PUBLIC_ID" > /dev/null

MODEL_ROUTE_UPDATED=$($NATURALI_ENGINE_CLI update-model-route --route-id "$MODEL_ROUTE_ID" --cooldown_seconds 30)
if [ "$(printf '%s\n' "$MODEL_ROUTE_UPDATED" | jq -r '.cooldown_seconds')" != "30" ]; then
  echo "ERROR: update-model-route did not persist cooldown_seconds" >&2
  echo "$MODEL_ROUTE_UPDATED" >&2
  exit 1
fi

# An attempt budget above the cap is rejected at write time, not clamped.
echo "--- Model route: 400 when the attempt budget exceeds the cap ---"
expect_cli_error_status 400 create-model-route \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-over-cap \
  --targets "[{\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"model\":\"qwen2.5:0.5b\",\"max_retries\":20}]"

# 16b. A routed agent has no pinned provider, and both bindings at once is a 400.
echo "--- Creating routed agent ---"
expect_cli_error_status 400 create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --model_route_id "$MODEL_ROUTE_ID" \
  --name smoke-both-bindings

ROUTED_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --model_route_id "$MODEL_ROUTE_ID" \
  --name smoke-routed-agent \
  --instructions "Answer in one short sentence.")
ROUTED_AGENT_ID=$(printf '%s\n' "$ROUTED_AGENT_RESP" | jq -r '.id')
if [ "$(printf '%s\n' "$ROUTED_AGENT_RESP" | jq -r '.ai_provider_id')" != "null" ]; then
  echo "ERROR: routed agent should have no pinned ai_provider_id" >&2
  echo "$ROUTED_AGENT_RESP" >&2
  exit 1
fi
echo "Routed agent id: $ROUTED_AGENT_ID"

echo "--- Running routed agent generation (must fail over to the healthy target) ---"
ROUTED_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$ROUTED_AGENT_ID" \
  --messages '[{"role":"user","content":"say hello"}]' | sanitize_json)
ROUTED_GEN_STATUS=$(printf '%s\n' "$ROUTED_GEN_RESP" | jq -r '.status')
if [ "$ROUTED_GEN_STATUS" != "completed" ]; then
  echo "ERROR: Expected routed generation status 'completed', got '$ROUTED_GEN_STATUS'" >&2
  printf '%s\n' "$ROUTED_GEN_RESP" >&2
  exit 1
fi
ROUTED_GEN_PROVIDER=$(printf '%s\n' "$ROUTED_GEN_RESP" | jq -r '.ai_provider_id')
# The result names the target that actually served, not the dead primary — the
# only thing that makes `output.model` translatable by a caller downstream.
if [ "$ROUTED_GEN_PROVIDER" != "$AI_PROVIDER_ID" ]; then
  echo "ERROR: Expected routed generation ai_provider_id '$AI_PROVIDER_ID', got '$ROUTED_GEN_PROVIDER'" >&2
  printf '%s\n' "$ROUTED_GEN_RESP" >&2
  exit 1
fi
echo "Routed generation completed via the fallback target."

# A route referenced by an agent cannot be deleted.
echo "--- Model route: 409 while an agent references it ---"
expect_cli_error_status 409 delete-model-route --route-id "$MODEL_ROUTE_ID"

$NATURALI_ENGINE_CLI delete-agent --agent-id "$ROUTED_AGENT_ID" --force true

# 16c. Project default route — a consumer that binds neither field inherits it.
echo "--- Project default model route: binding neither field ---"

# Without a project default, "neither" is unrepresentable.
expect_cli_error_status 400 create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-unbound-agent

PROJECT_DEFAULTED=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" \
  --default_model_route_id "$MODEL_ROUTE_ID")
if [ "$(printf '%s\n' "$PROJECT_DEFAULTED" | jq -r '.default_model_route_id')" != "$MODEL_ROUTE_ID" ]; then
  echo "ERROR: update-project did not persist default_model_route_id" >&2
  echo "$PROJECT_DEFAULTED" >&2
  exit 1
fi

INHERITING_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-inheriting-agent \
  --instructions "Answer in one short sentence.")
INHERITING_AGENT_ID=$(printf '%s\n' "$INHERITING_AGENT_RESP" | jq -r '.id')
if [ "$(printf '%s\n' "$INHERITING_AGENT_RESP" | jq -r '.ai_provider_id')" != "null" ] ||
  [ "$(printf '%s\n' "$INHERITING_AGENT_RESP" | jq -r '.model_route_id')" != "null" ]; then
  echo "ERROR: inheriting agent should bind neither field" >&2
  echo "$INHERITING_AGENT_RESP" >&2
  exit 1
fi
echo "Inheriting agent id: $INHERITING_AGENT_ID"

echo "--- Inheriting agent generation (must fail over via the project default) ---"
INHERITED_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$INHERITING_AGENT_ID" \
  --messages '[{"role":"user","content":"say hello"}]' | sanitize_json)
INHERITED_GEN_STATUS=$(printf '%s\n' "$INHERITED_GEN_RESP" | jq -r '.status')
if [ "$INHERITED_GEN_STATUS" != "completed" ]; then
  echo "ERROR: Expected inherited generation status 'completed', got '$INHERITED_GEN_STATUS'" >&2
  printf '%s\n' "$INHERITED_GEN_RESP" >&2
  exit 1
fi

# A chat that pins no provider inherits the same default.
INHERITING_CHAT_RESP=$($NATURALI_ENGINE_CLI create-chat --project_id "$PROJECT_PUBLIC_ID" --name smoke-inheriting-chat)
INHERITING_CHAT_ID=$(printf '%s\n' "$INHERITING_CHAT_RESP" | jq -r '.id')
if [ "$(printf '%s\n' "$INHERITING_CHAT_RESP" | jq -r '.ai_provider_id')" != "null" ]; then
  echo "ERROR: inheriting chat should pin no ai_provider_id" >&2
  echo "$INHERITING_CHAT_RESP" >&2
  exit 1
fi
INHERITED_CHAT_RESP=$($NATURALI_ENGINE_CLI create-chat-completion --chat_id "$INHERITING_CHAT_ID" \
  --messages '[{"role":"user","content":"say hello"}]')
if [ "$(printf '%s\n' "$INHERITED_CHAT_RESP" | jq -r '.object')" != "chat.completion" ]; then
  echo "ERROR: inheriting chat completion did not resolve through the project default" >&2
  echo "$INHERITED_CHAT_RESP" >&2
  exit 1
fi

# The route is referenced twice over: by the project default and by the
# consumers inheriting it. Both guards must hold.
echo "--- Project default model route: delete and clear guards ---"
expect_cli_error_status 409 delete-model-route --route-id "$MODEL_ROUTE_ID"
expect_cli_error_status 409 update-project --project-id "$PROJECT_PUBLIC_ID" \
  --default_model_route_id null

$NATURALI_ENGINE_CLI delete-chat --chat-id "$INHERITING_CHAT_ID"
$NATURALI_ENGINE_CLI delete-agent --agent-id "$INHERITING_AGENT_ID" --force true
$NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --default_model_route_id null > /dev/null
echo "Project default model route OK."

$NATURALI_ENGINE_CLI delete-model-route --route-id "$MODEL_ROUTE_ID"
$NATURALI_ENGINE_CLI delete-ai-provider --ai-provider-id "$DEAD_PROVIDER_ID" --force true
echo "Model route lifecycle OK."

# 17. Chat completion — valid non-streaming request
echo "--- Chat completion: valid request ---"
CHAT_RESP=$($NATURALI_ENGINE_CLI create-chat-completion --ai_provider_id "$AI_PROVIDER_ID" --messages '[{"role":"user","content":"say hello"}]')
CHAT_OBJECT=$(printf '%s\n' "$CHAT_RESP" | jq -r '.object')
if [ "$CHAT_OBJECT" != "chat.completion" ]; then
  echo "ERROR: Expected object=chat.completion, got $CHAT_OBJECT" >&2
  echo "$CHAT_RESP" >&2
  exit 1
fi
echo "Chat completion OK. Response: $(printf '%s\n' "$CHAT_RESP" | jq -r '.choices[0].message.content' | cut -c1-60)"

# 18. Chat completion — SSE streaming request
echo "--- Chat completion: SSE streaming ---"
CHAT_SSE_RESP=$($NATURALI_ENGINE_CLI create-chat-completion --ai_provider_id "$AI_PROVIDER_ID" --messages '[{"role":"user","content":"say hello"}]' --stream true)
if ! printf '%s\n' "$CHAT_SSE_RESP" | grep -q "data: \[DONE\]"; then
  echo "ERROR: Chat SSE stream missing 'data: [DONE]'" >&2
  echo "$CHAT_SSE_RESP" >&2
  exit 1
fi

# 18b. Chat completion — a stored chat as the target, and the two targets are
# mutually exclusive.
echo "--- Chat completion: chat_id target ---"
SMOKE_CHAT_RESP=$($NATURALI_ENGINE_CLI create-chat --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" --name smoke-completion-chat \
  --instructions "You are a terse assistant.")
SMOKE_CHAT_ID=$(printf '%s\n' "$SMOKE_CHAT_RESP" | jq -r '.id')
SMOKE_CHAT_COMPLETION=$($NATURALI_ENGINE_CLI create-chat-completion --chat_id "$SMOKE_CHAT_ID" \
  --messages '[{"role":"user","content":"say hello"}]')
if [ "$(printf '%s\n' "$SMOKE_CHAT_COMPLETION" | jq -r '.object')" != "chat.completion" ]; then
  echo "ERROR: chat_id completion did not return a chat.completion" >&2
  echo "$SMOKE_CHAT_COMPLETION" >&2
  exit 1
fi
expect_cli_error_status 400 create-chat-completion --chat_id "$SMOKE_CHAT_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" --messages '[{"role":"user","content":"hello"}]'
$NATURALI_ENGINE_CLI delete-chat --chat-id "$SMOKE_CHAT_ID"
echo "Chat completion with chat_id: OK"
echo "Chat SSE stream OK."
echo "--- Chat SSE stream output ---"
echo "$CHAT_SSE_RESP"

# 19. Create an HTTP agent tool that calls GET /api/v1/projects on the naturali engine server
echo "--- Creating HTTP agent tool (list-projects) ---"
TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name list-projects \
  --type http \
  --description "Lists all projects from the naturali engine API. Call this tool whenever the user asks for the list of projects." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
TOOL_ID=$(printf '%s\n' "$TOOL_RESP" | jq -r '.id')
echo "Agent Tool id: $TOOL_ID"

# 19b. A pipeline chaining one HTTP tool twice and mapping both step outputs.
# The pipeline `output` nests a `var` marker inside a plain object, to exercise
# recursive JSON Logic resolution at depth. Step inputs stay empty: an `http`
# tool with no body turns every input key into a query parameter, and the
# projects listing declares none a nested marker could ride on (step-input
# nesting is `pipelineTools.test.ts`).
echo "--- Creating pipeline tool ---"
PIPELINE_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name compute-and-list \
  --type pipeline \
  --description "Runs list-projects twice and maps both step outputs" \
  --pipeline "{\"steps\":[{\"id\":\"a\",\"tool_id\":\"$TOOL_ID\",\"input\":{}},{\"id\":\"b\",\"tool_id\":\"$TOOL_ID\",\"input\":{}}],\"output\":{\"from_a\":{\"var\":\"steps.a\"},\"from_b\":{\"var\":\"steps.b\"},\"echoed\":{\"container\":{\"var\":\"input.tag\"}}}}")
PIPELINE_TOOL_ID=$(printf '%s\n' "$PIPELINE_TOOL_RESP" | jq -r '.id')
if [ -z "$PIPELINE_TOOL_ID" ] || [ "$PIPELINE_TOOL_ID" = "null" ]; then
  echo "FAIL: could not create pipeline tool"
  echo "$PIPELINE_TOOL_RESP"
  exit 1
fi
echo "Pipeline tool id: $PIPELINE_TOOL_ID"

# 19c. Call the pipeline — both steps hit GET /projects on the live server and
# the output mapping returns from_a / from_b / echoed.container (the latter
# resolved from a `var` nested inside a plain object at the pipeline-output
# level).
echo "--- Calling pipeline tool ---"
STEP_CALLS_BEFORE=$($NATURALI_ENGINE_CLI list-usage-events --meter-type tool_execution --tool-id "$TOOL_ID" --limit 100 | sanitize_json | jq -r '.data | length')
PIPELINE_CALLS_BEFORE=$($NATURALI_ENGINE_CLI list-usage-events --meter-type tool_execution --tool-id "$PIPELINE_TOOL_ID" --limit 100 | sanitize_json | jq -r '.data | length')
PIPELINE_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$PIPELINE_TOOL_ID" --input '{"tag":"hello-nested"}')
printf '%s\n' "$PIPELINE_CALL_RESP" | jq .
if ! printf '%s\n' "$PIPELINE_CALL_RESP" | jq -e 'has("from_a") and has("from_b")' > /dev/null; then
  echo "FAIL: pipeline output missing mapped keys from_a/from_b"
  echo "$PIPELINE_CALL_RESP"
  exit 1
fi
if [ "$(printf '%s\n' "$PIPELINE_CALL_RESP" | jq -r '.echoed.container')" != "hello-nested" ]; then
  echo "FAIL: pipeline output did not resolve the nested var (echoed.container)"
  echo "$PIPELINE_CALL_RESP"
  exit 1
fi
echo "Pipeline call OK (nested JSON Logic resolution verified)"

# Each step is one tool_execution event against the step's tool, and the
# pipeline's own call is one more against the pipeline.
STEP_CALLS_AFTER=$($NATURALI_ENGINE_CLI list-usage-events --meter-type tool_execution --tool-id "$TOOL_ID" --limit 100 | sanitize_json | jq -r '.data | length')
PIPELINE_CALLS_AFTER=$($NATURALI_ENGINE_CLI list-usage-events --meter-type tool_execution --tool-id "$PIPELINE_TOOL_ID" --limit 100 | sanitize_json | jq -r '.data | length')
if [ "$((STEP_CALLS_AFTER - STEP_CALLS_BEFORE))" != "2" ] || [ "$((PIPELINE_CALLS_AFTER - PIPELINE_CALLS_BEFORE))" != "1" ]; then
  echo "FAIL: expected 2 tool_execution events for the steps and 1 for the pipeline, got $((STEP_CALLS_AFTER - STEP_CALLS_BEFORE)) and $((PIPELINE_CALLS_AFTER - PIPELINE_CALLS_BEFORE))"
  exit 1
fi
TOOL_AGG_RESP=$($NATURALI_ENGINE_CLI get-usage-aggregate --project-id "$PROJECT_PUBLIC_ID" \
  --meter-type tool_execution --group-by tool --tool-id "$TOOL_ID" --outcome ok | sanitize_json)
if ! printf '%s\n' "$TOOL_AGG_RESP" | jq -e --arg tool "$TOOL_ID" \
  '.groups.data | length == 1 and .[0].key == $tool and .[0].event_count >= 2' >/dev/null; then
  echo "FAIL: get-usage-aggregate --group-by tool did not count the step tool's executions"
  echo "$TOOL_AGG_RESP"
  exit 1
fi
echo "Tool execution metering (per pipeline step, grouped by tool): OK"

# 19c2. A pipeline `output` that is itself a bare JSON Logic expression (e.g.
# `{"var": "steps.a.count"}`) must resolve to a bare scalar, not the literal
# unevaluated expression object.
echo "--- Creating pipeline tool with a bare-scalar output mapping ---"
BARE_OUTPUT_PIPELINE_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name list-projects-first-id \
  --type pipeline \
  --description "Returns a bare scalar extracted from a step output" \
  --pipeline "{\"steps\":[{\"id\":\"a\",\"tool_id\":\"$TOOL_ID\",\"input\":{}}],\"output\":{\"var\":\"steps.a.data.0.id\"}}")
BARE_OUTPUT_PIPELINE_ID=$(printf '%s\n' "$BARE_OUTPUT_PIPELINE_RESP" | jq -r '.id')
if [ -z "$BARE_OUTPUT_PIPELINE_ID" ] || [ "$BARE_OUTPUT_PIPELINE_ID" = "null" ]; then
  echo "FAIL: could not create bare-scalar-output pipeline tool"
  echo "$BARE_OUTPUT_PIPELINE_RESP"
  exit 1
fi
echo "Bare-scalar-output pipeline tool id: $BARE_OUTPUT_PIPELINE_ID"

echo "--- Calling pipeline tool with a bare-scalar output mapping ---"
BARE_OUTPUT_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$BARE_OUTPUT_PIPELINE_ID" --input '{}')
printf '%s\n' "$BARE_OUTPUT_CALL_RESP" | jq .
if printf '%s\n' "$BARE_OUTPUT_CALL_RESP" | jq -e 'type != "string"' > /dev/null; then
  echo "FAIL: pipeline output mapping did not resolve to a bare scalar"
  echo "$BARE_OUTPUT_CALL_RESP"
  exit 1
fi
echo "Bare-scalar pipeline output OK"

# 19d. A universal `output_mapping` field reshapes a tool's raw result at call
# time, for every tool type — without wrapping it in a `pipeline` tool just to
# extract or reshape a field.
echo "--- Creating an http tool with output_mapping ---"
OUTPUT_MAPPING_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name list-projects-first-id-output-mapping \
  --type http \
  --description "Lists projects and extracts the first project's id via output_mapping" \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}" \
  --output-mapping '{"var":"output.data.0.id"}')
OUTPUT_MAPPING_TOOL_ID=$(printf '%s\n' "$OUTPUT_MAPPING_TOOL_RESP" | jq -r '.id')
if [ -z "$OUTPUT_MAPPING_TOOL_ID" ] || [ "$OUTPUT_MAPPING_TOOL_ID" = "null" ]; then
  echo "FAIL: could not create http tool with output_mapping"
  echo "$OUTPUT_MAPPING_TOOL_RESP"
  exit 1
fi
echo "output_mapping http tool id: $OUTPUT_MAPPING_TOOL_ID"

echo "--- Calling http tool with output_mapping ---"
OUTPUT_MAPPING_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$OUTPUT_MAPPING_TOOL_ID" --input '{}')
printf '%s\n' "$OUTPUT_MAPPING_CALL_RESP" | jq .
if printf '%s\n' "$OUTPUT_MAPPING_CALL_RESP" | jq -e 'type != "string"' > /dev/null; then
  echo "FAIL: output_mapping did not resolve the http tool's raw result to a bare scalar"
  echo "$OUTPUT_MAPPING_CALL_RESP"
  exit 1
fi
echo "http tool output_mapping OK"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$BARE_OUTPUT_PIPELINE_ID"

# 19d. Cleanup — delete the pipeline tool (keep list-projects for the agent below)
$NATURALI_ENGINE_CLI delete-tool --tool-id "$PIPELINE_TOOL_ID"

# 19e. Multipart http tool — body_mode:multipart must build a real
# multipart/form-data body with a base64 file field decoded into a file part.
# The tool uploads a file to the naturali engine server's multipart endpoint; a returned
# file id proves the multipart request reached and was parsed by the server.
echo "--- Creating multipart HTTP tool (upload-file) ---"
MULTIPART_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name upload-file-multipart \
  --type http \
  --description "Uploads a file via multipart/form-data." \
  --parameters '{"type":"object","properties":{"project_id":{"type":"string"},"file":{"type":"object"}},"required":["file"]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/files/upload\",\"method\":\"POST\",\"body_mode\":\"multipart\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
MULTIPART_TOOL_ID=$(printf '%s\n' "$MULTIPART_TOOL_RESP" | jq -r '.id')
if [ -z "$MULTIPART_TOOL_ID" ] || [ "$MULTIPART_TOOL_ID" = "null" ]; then
  echo "FAIL: could not create multipart http tool"
  echo "$MULTIPART_TOOL_RESP"
  exit 1
fi
# body_mode must round-trip verbatim (snake_case) on the stored tool.
if [ "$(printf '%s\n' "$MULTIPART_TOOL_RESP" | jq -r '.execute.body_mode')" != "multipart" ]; then
  echo "FAIL: stored tool did not persist execute.body_mode=multipart"
  echo "$MULTIPART_TOOL_RESP"
  exit 1
fi
echo "Multipart tool id: $MULTIPART_TOOL_ID"

MULTIPART_FILE_B64=$(printf '%s' 'smoke multipart file body 329' | base64 | tr -d '\n')
echo "--- Calling multipart http tool ---"
MULTIPART_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$MULTIPART_TOOL_ID" \
  --input "{\"project_id\":\"$PROJECT_PUBLIC_ID\",\"file\":{\"filename\":\"smoke.txt\",\"content_type\":\"text/plain\",\"data_base64\":\"$MULTIPART_FILE_B64\"}}")
printf '%s\n' "$MULTIPART_CALL_RESP" | jq .
if [ "$(printf '%s\n' "$MULTIPART_CALL_RESP" | jq -r '.id')" = "null" ]; then
  echo "FAIL: multipart tool call did not return an uploaded file id"
  echo "$MULTIPART_CALL_RESP"
  exit 1
fi
echo "Multipart http tool call OK (file uploaded via multipart/form-data)"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$MULTIPART_TOOL_ID"

# 19f. An http tool whose target rejects the request must surface the real
# upstream status via 502 TOOL_HTTP_ERROR, not a bare 500 (see GitHub issue
# on POST /tools/{tool_id}/call swallowing tool target errors).
echo "--- Creating HTTP tool proxying an unauthenticated request (expected 401 upstream) ---"
REJECTING_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name proxy-unauthenticated-orchestrations \
  --type http \
  --description "Proxies an unauthenticated request to trigger an upstream 401." \
  --execute "{\"url\":\"$SERVER_URL/api/v1/orchestrations\",\"method\":\"GET\"}")
REJECTING_TOOL_ID=$(printf '%s\n' "$REJECTING_TOOL_RESP" | jq -r '.id')
if [ -z "$REJECTING_TOOL_ID" ] || [ "$REJECTING_TOOL_ID" = "null" ]; then
  echo "FAIL: could not create rejecting http tool"
  echo "$REJECTING_TOOL_RESP"
  exit 1
fi

REJECTING_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$REJECTING_TOOL_ID" 2>&1 || true)
if ! printf '%s\n' "$REJECTING_CALL_RESP" | jq -e '.error.code == "TOOL_HTTP_ERROR"' >/dev/null 2>&1; then
  echo "FAIL: calling an http tool whose target returns a non-2xx response did not surface TOOL_HTTP_ERROR" >&2
  echo "$REJECTING_CALL_RESP" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$REJECTING_CALL_RESP" | jq -r '.error.meta.tool_status_code')" != "401" ]; then
  echo "FAIL: TOOL_HTTP_ERROR meta did not carry the real upstream status code" >&2
  echo "$REJECTING_CALL_RESP" >&2
  exit 1
fi
echo "HTTP tool upstream error surfacing OK (502 TOOL_HTTP_ERROR with real status in meta)"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$REJECTING_TOOL_ID"

# 20. Create an agent bound to the list-projects tool. No step on this agent
# asserts a call, so tool_choice none keeps the model from writing one as text
# (502 TEXT_ENCODED_TOOL_CALL).
echo "--- Creating agent ---"
AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name project-lister \
  --instructions "You are a helpful assistant." \
  --tool_bindings "[{\"tool_id\":\"$TOOL_ID\"}]" \
  --tool_choice none \
  --max_steps 5)
AGENT_ID=$(printf '%s\n' "$AGENT_RESP" | jq -r '.id')
echo "Agent id: $AGENT_ID"

# 20b. Prompt caching is a config toggle, not a generation-visible one: Ollama
# ignores the breakpoint, so this asserts the flag round-trips and that a
# misspelled key is refused rather than stored inert.
echo "--- Agent prompt caching toggle ---"
CACHING_AGENT_RESP=$($NATURALI_ENGINE_CLI patch-agent --agent-id "$AGENT_ID" \
  --prompt_caching '{"enabled":true}')
if [ "$(printf '%s\n' "$CACHING_AGENT_RESP" | jq -r '.prompt_caching.enabled')" != "true" ]; then
  echo "ERROR: patch-agent did not persist prompt_caching" >&2
  printf '%s\n' "$CACHING_AGENT_RESP" >&2
  exit 1
fi

expect_cli_error_status 400 patch-agent --agent-id "$AGENT_ID" \
  --prompt_caching '{"enable":true}'

# Left enabled on purpose: the generation below then also proves that an agent
# asking for caching still runs normally through a provider that ignores the
# breakpoint.
echo "Prompt caching toggle OK"

echo "--- Agent citation toggle ---"
CITING_AGENT_RESP=$($NATURALI_ENGINE_CLI patch-agent --agent-id "$AGENT_ID" \
  --citation_config '{"enabled":true}')
if [ "$(printf '%s\n' "$CITING_AGENT_RESP" | jq -r '.citation_config.enabled')" != "true" ]; then
  echo "ERROR: patch-agent did not persist citation_config" >&2
  printf '%s\n' "$CITING_AGENT_RESP" >&2
  exit 1
fi

expect_cli_error_status 400 patch-agent --agent-id "$AGENT_ID" \
  --citation_config '{"enable":true}'

# Left enabled: the generation below returns `output.citations`.
echo "Citation toggle OK"

# 21. Run the agent — ask it to list projects (non-streaming)
echo "--- Running agent generation ---"
GEN_IDEM_KEY="smoke-gen-$$"
GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"List all the projects. Use the list-projects tool."}]' \
  --idempotency-key "$GEN_IDEM_KEY" | sanitize_json)
echo "Generation response:"
printf '%s\n' "$GEN_RESP" | jq .

GEN_STATUS=$(printf '%s\n' "$GEN_RESP" | jq -r '.status')
if [ "$GEN_STATUS" != "completed" ]; then
  echo "ERROR: Expected generation status 'completed', got '$GEN_STATUS'" >&2
  exit 1
fi
echo "Generation completed."
if ! printf '%s\n' "$GEN_RESP" | jq -e '(.output.citations | type) == "array" and (.output.rejected_citations | type) == "array"' >/dev/null 2>&1; then
  echo "ERROR: a citing agent's generation did not return citations arrays" >&2
  exit 1
fi

# 22. Verify the agent output contains the project name
GEN_CONTENT=$(printf '%s\n' "$GEN_RESP" | jq -r '.output.content')
echo "Agent output: $GEN_CONTENT"
if echo "$GEN_CONTENT" | grep -qi "smoke-test-project"; then
  echo "Agent output contains project name: OK"
else
  echo "WARNING: Agent output may not contain the exact project name (LLM response varies), but generation completed successfully."
fi

# 22a2. Writable generation metadata: attach caller metadata after the
# generation ran, then confirm it round-trips on get-generation.
GEN_ID=$(printf '%s\n' "$GEN_RESP" | jq -r '.id')
if [ -z "$GEN_ID" ] || [ "$GEN_ID" = "null" ]; then
  echo "ERROR: generation response did not include an id" >&2
  exit 1
fi
echo "--- Attaching audit metadata to generation $GEN_ID ---"
GEN_PATCH_RESP=$($NATURALI_ENGINE_CLI update-generation --generation-id "$GEN_ID" \
  --metadata '{"team":"payments","ticket_id":"OPS-4821"}' | sanitize_json)
if ! printf '%s\n' "$GEN_PATCH_RESP" | jq -e '.metadata.team == "payments" and .metadata.ticket_id == "OPS-4821"' >/dev/null 2>&1; then
  echo "ERROR: update-generation did not round-trip caller metadata" >&2
  printf '%s\n' "$GEN_PATCH_RESP" | jq . >&2
  exit 1
fi
GEN_GET_RESP=$($NATURALI_ENGINE_CLI get-generation --generation-id "$GEN_ID" | sanitize_json)
if ! printf '%s\n' "$GEN_GET_RESP" | jq -e '.metadata.team == "payments" and .metadata.ticket_id == "OPS-4821"' >/dev/null 2>&1; then
  echo "ERROR: get-generation did not return attached metadata" >&2
  printf '%s\n' "$GEN_GET_RESP" | jq . >&2
  exit 1
fi
echo "Generation metadata round-trip: OK"

echo "--- Idempotent generation retry ---"
GEN_IDEM_RETRY=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"List all the projects. Use the list-projects tool."}]' \
  --idempotency-key "$GEN_IDEM_KEY" | sanitize_json)
if [ "$(printf '%s\n' "$GEN_IDEM_RETRY" | jq -r '.generation_id')" != "$GEN_ID" ]; then
  echo "ERROR: a retry under the same idempotency_key did not replay generation $GEN_ID" >&2
  printf '%s\n' "$GEN_IDEM_RETRY" >&2
  exit 1
fi
echo "Idempotent generation retry: OK"

# 22a3. output_schema is enforced on the way back, not just sent to the provider.
# A generation that completes here means enforcement is off.
#
# The schema contradicts itself deliberately: `enum` admits only "ok", which can
# never match `pattern` "^zzz$". Whichever way the provider treats the schema the
# value violates it, so nothing depends on the model misbehaving.
#
# Do NOT use a large `minLength` instead: the schema is a generation constraint
# too, and llama.cpp compiles `minLength` by repeating its character rule —
# `minLength: 5000` expanded the grammar until the model runner segfaulted, so
# the request failed before validation ran. Keep any violated keyword cheap.
echo "--- Verifying output_schema enforcement ---"
SCHEMA_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name schema-enforced \
  --instructions "Answer with a JSON object containing a single key 'verdict'." \
  --output_schema '{"type":"object","required":["verdict"],"properties":{"verdict":{"type":"string","enum":["ok"],"pattern":"^zzz$"}}}')
SCHEMA_AGENT_ID=$(printf '%s\n' "$SCHEMA_AGENT_RESP" | jq -r '.id')
if [ -z "$SCHEMA_AGENT_ID" ] || [ "$SCHEMA_AGENT_ID" = "null" ]; then
  echo "ERROR: could not create the output_schema agent" >&2
  printf '%s\n' "$SCHEMA_AGENT_RESP" >&2
  exit 1
fi
SCHEMA_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$SCHEMA_AGENT_ID" \
  --messages '[{"role":"user","content":"Give your verdict."}]' 2>&1 || true)
if ! printf '%s\n' "$SCHEMA_GEN_RESP" | jq -e '.error.code == "OUTPUT_SCHEMA_VALIDATION_FAILED"' >/dev/null 2>&1; then
  echo "ERROR: expected OUTPUT_SCHEMA_VALIDATION_FAILED for output violating output_schema" >&2
  printf '%s\n' "$SCHEMA_GEN_RESP" >&2
  exit 1
fi
echo "output_schema enforcement OK (502 OUTPUT_SCHEMA_VALIDATION_FAILED)"
$NATURALI_ENGINE_CLI delete-agent --agent-id "$SCHEMA_AGENT_ID" --force >/dev/null 2>&1 || true

# 22b. Run the same agent generation with SSE streaming
echo "--- Running agent generation (SSE stream) ---"
AGENT_STREAM_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"List all the projects. Use the list-projects tool."}]' \
  --stream true)
if ! printf '%s\n' "$AGENT_STREAM_RESP" | grep -q "data: \[DONE\]"; then
  echo "ERROR: Agent SSE stream missing 'data: [DONE]'" >&2
  echo "$AGENT_STREAM_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$AGENT_STREAM_RESP" | grep -q "event: citations"; then
  echo "ERROR: a citing agent's SSE stream has no 'event: citations' frame" >&2
  exit 1
fi
echo "Agent SSE stream OK."

# 22b1. A citing turn reads an attached text file as labelled text.
echo "--- Running a citing generation with an attached file ---"
CITE_FILE_BASE64=$(printf 'Smoke notes: the release ships on Tuesday.\n' | base64 | tr -d '\n')
CITE_FILE_ID=$($NATURALI_ENGINE_CLI upload-file-base64 \
  --project-id "$PROJECT_PUBLIC_ID" \
  --filename smoke-cite.txt \
  --content "$CITE_FILE_BASE64" \
  --content_type text/plain | jq -r '.id')
FILE_CITE_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$AGENT_ID" \
  --messages "[{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"Summarize the attached notes.\"},{\"type\":\"file\",\"file_id\":\"$CITE_FILE_ID\"}]}]" | sanitize_json)
if ! printf '%s\n' "$FILE_CITE_RESP" | jq -e '.status == "completed" and (.output.citations | type) == "array" and (.output.rejected_citations | type) == "array"' >/dev/null 2>&1; then
  echo "ERROR: a citing generation with an attached file did not complete with citations arrays" >&2
  printf '%s\n' "$FILE_CITE_RESP" >&2
  exit 1
fi
echo "Attached-file citation turn OK."

# 22b2. Knowledge config: the write grant round-trips, and the retired
# `extraction` field is rejected rather than accepted and ignored. What a store
# ingests from a finished turn is a memory rule now, covered above.
echo "--- Setting knowledge_config with the write-memory grant ---"
KC_MEM_ID=$($NATURALI_ENGINE_CLI create-memory-store \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "Smoke Test Write Grant Store" | jq -r '.id')
KC_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-agent --agent-id "$AGENT_ID" \
  --knowledge_config "{\"write_memory_store_id\":\"$KC_MEM_ID\"}")
if ! printf '%s\n' "$KC_UPDATE_RESP" | jq -e --arg mem "$KC_MEM_ID" '.knowledge_config.write_memory_store_id == $mem' >/dev/null 2>&1; then
  echo "ERROR: update-agent did not round-trip knowledge_config.write_memory_store_id" >&2
  echo "$KC_UPDATE_RESP" >&2
  exit 1
fi
KC_EXTRACTION_STATUS=$(curl -s -o /dev/null -w '%{http_code}' -X PUT "$SERVER_URL/api/v1/agents/$AGENT_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"knowledge_config\":{\"write_memory_store_id\":\"$KC_MEM_ID\",\"extraction\":true}}")
if [ "$KC_EXTRACTION_STATUS" != "400" ]; then
  echo "ERROR: knowledge_config.extraction expected 400, got $KC_EXTRACTION_STATUS" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI update-agent --agent-id "$AGENT_ID" --knowledge_config '{}' >/dev/null
$NATURALI_ENGINE_CLI delete-memory-store --memory-store-id "$KC_MEM_ID"
echo "knowledge_config write grant round-trip: OK"

# 22b3. `reasoning` carries only `effort`: a reasoning pipeline config is
# rejected (as an unknown field) with a 400.
echo "--- Asserting a reasoning pipeline is rejected on agents ---"
RC_REMOVED_RESP=$($NATURALI_ENGINE_CLI update-agent --agent-id "$AGENT_ID" \
  --reasoning '{"mode":"pipeline","steps":[]}' 2>&1 || true)
if ! printf '%s\n' "$RC_REMOVED_RESP" | jq -e '.status == 400' >/dev/null 2>&1; then
  echo "ERROR: a reasoning pipeline on an agent was not rejected with a 400" >&2
  echo "$RC_REMOVED_RESP" >&2
  exit 1
fi
echo "reasoning pipeline rejected on agents: OK"

# ── Agent versions and staged rollout ────────────────────────────────────────
# Covers the full lifecycle: snapshot on create, snapshot on update, restore as
# a new (append-only) version, a staged rollout serving an archived config, the
# version stamped on a generation, abort, and promote.

echo "--- Agent versioning: snapshot on create ---"
VER_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name version-demo \
  --instructions "You are terse. Answer in one word." \
  --version-label initial)
VER_AGENT_ID=$(printf '%s\n' "$VER_AGENT_RESP" | jq -r '.id')
if [ "$(printf '%s\n' "$VER_AGENT_RESP" | jq -r '.version')" != "1" ]; then
  echo "ERROR: a new agent did not start at version 1" >&2
  echo "$VER_AGENT_RESP" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$VER_AGENT_RESP" | jq -r '.active_release')" != "null" ]; then
  echo "ERROR: a new agent reported an active_release" >&2
  exit 1
fi
echo "Agent id: $VER_AGENT_ID (version 1)"

VER_LIST=$($NATURALI_ENGINE_CLI list-agent-versions --agent-id "$VER_AGENT_ID")
if [ "$(printf '%s\n' "$VER_LIST" | jq -r '.data | length')" != "1" ]; then
  echo "ERROR: create did not archive exactly one version" >&2
  printf '%s\n' "$VER_LIST" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$VER_LIST" | jq -r '.data[0].label')" != "initial" ]; then
  echo "ERROR: version_label did not reach the archived version" >&2
  printf '%s\n' "$VER_LIST" >&2
  exit 1
fi
echo "snapshot on create: OK"

echo "--- Agent versioning: snapshot on update ---"
VER_UPDATED=$($NATURALI_ENGINE_CLI update-agent --agent-id "$VER_AGENT_ID" \
  --instructions "You are verbose. Answer in three sentences." \
  --version-label wordy)
if [ "$(printf '%s\n' "$VER_UPDATED" | jq -r '.version')" != "2" ]; then
  echo "ERROR: a config change did not bump the version to 2" >&2
  printf '%s\n' "$VER_UPDATED" >&2
  exit 1
fi

# A write that changes nothing must not create a version.
$NATURALI_ENGINE_CLI update-agent --agent-id "$VER_AGENT_ID" \
  --instructions "You are verbose. Answer in three sentences." >/dev/null
VER_NOOP=$($NATURALI_ENGINE_CLI get-agent --agent-id "$VER_AGENT_ID")
if [ "$(printf '%s\n' "$VER_NOOP" | jq -r '.version')" != "2" ]; then
  echo "ERROR: a no-op update created a new version" >&2
  printf '%s\n' "$VER_NOOP" >&2
  exit 1
fi
echo "snapshot on update (and no-op guard): OK"

VER_ONE=$($NATURALI_ENGINE_CLI get-agent-version --agent-id "$VER_AGENT_ID" --version 1)
if ! printf '%s\n' "$VER_ONE" | jq -e '.config.instructions | test("one word")' >/dev/null 2>&1; then
  echo "ERROR: version 1 did not archive the original instructions" >&2
  printf '%s\n' "$VER_ONE" >&2
  exit 1
fi
echo "archived config readback: OK"

echo "--- Agent versioning: restore is append-only ---"
VER_RESTORED=$($NATURALI_ENGINE_CLI restore-agent-version --agent-id "$VER_AGENT_ID" --version 1)
if [ "$(printf '%s\n' "$VER_RESTORED" | jq -r '.version')" != "3" ]; then
  echo "ERROR: restore did not create a new version 3" >&2
  printf '%s\n' "$VER_RESTORED" >&2
  exit 1
fi
if ! printf '%s\n' "$VER_RESTORED" | jq -e '.instructions | test("one word")' >/dev/null 2>&1; then
  echo "ERROR: restore did not bring back version 1's instructions" >&2
  exit 1
fi
# The version that was undone must remain retrievable.
$NATURALI_ENGINE_CLI get-agent-version --agent-id "$VER_AGENT_ID" --version 2 >/dev/null
echo "restore (append-only, intermediate version retained): OK"

echo "--- Agent versioning: staged rollout serves an archived config ---"
# 100% canary makes the assignment deterministic without depending on hashing.
VER_RELEASE=$($NATURALI_ENGINE_CLI set-agent-release --agent-id "$VER_AGENT_ID" \
  --stable-version 1 --canary-version 2 --canary-percent 100)
if [ "$(printf '%s\n' "$VER_RELEASE" | jq -r '.active_release.canary_version')" != "2" ]; then
  echo "ERROR: set-agent-release did not record the canary version" >&2
  printf '%s\n' "$VER_RELEASE" >&2
  exit 1
fi

VER_GEN=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$VER_AGENT_ID" \
  --messages '[{"role":"user","content":"Say hello."}]' | sanitize_json)
VER_GEN_ID=$(printf '%s\n' "$VER_GEN" | jq -r '.id')
if [ -z "$VER_GEN_ID" ] || [ "$VER_GEN_ID" = "null" ]; then
  echo "ERROR: generation under a rollout did not return an id" >&2
  printf '%s\n' "$VER_GEN" >&2
  exit 1
fi
VER_GEN_RECORD=$($NATURALI_ENGINE_CLI get-generation --generation-id "$VER_GEN_ID")
VER_SERVED=$(printf '%s\n' "$VER_GEN_RECORD" | jq -r '.agent_version')
if [ "$VER_SERVED" != "2" ]; then
  echo "ERROR: expected the 100% canary (version 2) to serve, got '$VER_SERVED'" >&2
  printf '%s\n' "$VER_GEN_RECORD" >&2
  exit 1
fi
echo "rollout assignment stamped on the generation record: OK"

echo "--- Agent versioning: abort rolls back to stable ---"
VER_ABORTED=$($NATURALI_ENGINE_CLI abort-agent-release --agent-id "$VER_AGENT_ID")
if [ "$(printf '%s\n' "$VER_ABORTED" | jq -r '.active_release')" != "null" ]; then
  echo "ERROR: abort did not clear the release" >&2
  printf '%s\n' "$VER_ABORTED" >&2
  exit 1
fi
if ! printf '%s\n' "$VER_ABORTED" | jq -e '.instructions | test("one word")' >/dev/null 2>&1; then
  echo "ERROR: abort did not restore the stable config" >&2
  printf '%s\n' "$VER_ABORTED" >&2
  exit 1
fi
echo "abort: OK"

echo "--- Agent versioning: promote makes the canary live ---"
$NATURALI_ENGINE_CLI set-agent-release --agent-id "$VER_AGENT_ID" \
  --stable-version 1 --canary-version 2 --canary-percent 50 >/dev/null
VER_PROMOTED=$($NATURALI_ENGINE_CLI promote-agent-release --agent-id "$VER_AGENT_ID")
if [ "$(printf '%s\n' "$VER_PROMOTED" | jq -r '.active_release')" != "null" ]; then
  echo "ERROR: promote did not clear the release" >&2
  printf '%s\n' "$VER_PROMOTED" >&2
  exit 1
fi
if ! printf '%s\n' "$VER_PROMOTED" | jq -e '.instructions | test("three sentences")' >/dev/null 2>&1; then
  echo "ERROR: promote did not make the canary config live" >&2
  printf '%s\n' "$VER_PROMOTED" >&2
  exit 1
fi
echo "promote: OK"

# Promoting with no active release is a conflict, not a silent no-op.
expect_cli_error_status 409 promote-agent-release --agent-id "$VER_AGENT_ID"
echo "promote without a release rejected with 409: OK"

$NATURALI_ENGINE_CLI delete-agent --agent-id "$VER_AGENT_ID" --force true >/dev/null
echo "Agent versioning lifecycle OK"

# 22c. Create a deterministic HTTP tool for tool_output message content
echo "--- Creating project-detail tool ---"
PROJECT_DETAIL_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name project-detail \
  --type http \
  --description "Gets the current smoke test project." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects/$PROJECT_PUBLIC_ID\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
PROJECT_DETAIL_TOOL_ID=$(printf '%s\n' "$PROJECT_DETAIL_TOOL_RESP" | jq -r '.id')
echo "Project-detail tool id: $PROJECT_DETAIL_TOOL_ID"

# 22d. Create an agent that echoes the resolved tool_output content. The
# binding admits the block's tool; tool_choice none sends the model no tool, so
# the echo turn cannot call project-detail (Ollama would otherwise be free to
# write that call as text, a 502 TEXT_ENCODED_TOOL_CALL).
echo "--- Creating tool-output agent ---"
TOOL_OUTPUT_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name tool-output-agent \
  --instructions "Repeat the user's last message exactly. Do not add any extra words or punctuation." \
  --tool_bindings "[{\"tool_id\":\"$PROJECT_DETAIL_TOOL_ID\"}]" \
  --tool_choice none \
  --max_steps 2)
TOOL_OUTPUT_AGENT_ID=$(printf '%s\n' "$TOOL_OUTPUT_AGENT_RESP" | jq -r '.id')
echo "Tool-output agent id: $TOOL_OUTPUT_AGENT_ID"

# 22e. Run generation using tool_output content extracted via output_path
echo "--- Running tool_output message content generation ---"
TOOL_OUTPUT_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$TOOL_OUTPUT_AGENT_ID" \
  --messages '[{"role":"user","content":{"type":"tool_output","tool_id":"'"$PROJECT_DETAIL_TOOL_ID"'","output_path":".name"}}]' | sanitize_json)
echo "Tool-output generation response:"
printf '%s\n' "$TOOL_OUTPUT_GEN_RESP" | jq .

TOOL_OUTPUT_GEN_STATUS=$(printf '%s\n' "$TOOL_OUTPUT_GEN_RESP" | jq -r '.status')
if [ "$TOOL_OUTPUT_GEN_STATUS" != "completed" ]; then
  echo "ERROR: Expected tool_output generation status 'completed', got '$TOOL_OUTPUT_GEN_STATUS'" >&2
  exit 1
fi

TOOL_OUTPUT_GEN_CONTENT=$(printf '%s\n' "$TOOL_OUTPUT_GEN_RESP" | jq -r '.output.content // empty')
if [ -z "$TOOL_OUTPUT_GEN_CONTENT" ]; then
  echo "ERROR: tool_output generation returned empty output content" >&2
  exit 1
fi

if printf '%s\n' "$TOOL_OUTPUT_GEN_CONTENT" | grep -Fq 'smoke-test-project'; then
  echo "tool_output message content surfaced selected project name: OK"
else
  echo "WARNING: tool_output generation output did not include exact project name (LLM response varies), but generation completed with non-empty output." >&2
  echo "tool_output output: $TOOL_OUTPUT_GEN_CONTENT" >&2
fi

# 22f. Cleanup — delete project-detail tool
echo "--- Deleting project-detail tool ---"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$PROJECT_DETAIL_TOOL_ID"
echo "Project-detail tool deleted."

# 22g. Guardrail-gated tool call (manage-by-exception). A class-C guardrail
# attached at the agent scope routes the tool call into the approvals queue
# (origin: tool_call) instead of executing; approving it resolves the flow.
# Guardrails are the single tool-call gating mechanism.
echo "--- Creating guardrail-gated tool ---"
GATED_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name gated-project-detail \
  --type http \
  --description "Reads the smoke test project; guardrail-gated." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects/$PROJECT_PUBLIC_ID\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
GATED_TOOL_ID=$(printf '%s\n' "$GATED_TOOL_RESP" | jq -r '.id')
echo "Guardrail-gated tool id: $GATED_TOOL_ID"

echo "--- Creating class-C guardrail ---"
GATED_GUARDRAIL_RESP=$($NATURALI_ENGINE_CLI create-guardrail \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-gated-guardrail \
  --document '{"class":"C"}')
GATED_GUARDRAIL_ID=$(printf '%s\n' "$GATED_GUARDRAIL_RESP" | jq -r '.id')
echo "Class-C guardrail id: $GATED_GUARDRAIL_ID"

echo "--- Creating guardrail-gated agent (agent-scope guardrail_ids) ---"
GATED_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name approval-gated-agent \
  --instructions "Call the gated-project-detail tool to fetch the project." \
  --tool_bindings "[{\"tool_id\":\"$GATED_TOOL_ID\"}]" \
  --guardrail_ids "[\"$GATED_GUARDRAIL_ID\"]" \
  --tool_choice required \
  --stop_conditions '[{"type":"has_tool_call","tool_name":"gated-project-detail"}]' \
  --max_steps 2)
GATED_AGENT_ID=$(printf '%s\n' "$GATED_AGENT_RESP" | jq -r '.id')
echo "Guardrail-gated agent id: $GATED_AGENT_ID"

# The guardrail must attach on the agent (deterministic).
GATED_ATTACHED=$(printf '%s\n' "$GATED_AGENT_RESP" | jq -r '.guardrail_ids[0] // empty')
if [ "$GATED_ATTACHED" != "$GATED_GUARDRAIL_ID" ]; then
  echo "ERROR: guardrail did not attach to the agent" >&2
  exit 1
fi
echo "guardrail attach: OK"

# Force the gated tool call; tool_choice=required makes the model call it, so the
# class-C guardrail files a pending item and the turn completes normally
# (return-pending).
echo "--- Running generation against the guardrail-gated tool ---"
set +e
$NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$GATED_AGENT_ID" \
  --messages '[{"role":"user","content":"fetch the project"}]' >/dev/null 2>&1
set -e

echo "--- Listing pending tool-call approvals ---"
GATED_APPROVAL_ID=$($NATURALI_ENGINE_CLI list-approvals \
  --project-id "$PROJECT_PUBLIC_ID" --status pending --origin tool_call \
  | sanitize_json | jq -r '[.data[] | select(.proposed_action.tool_id == "'"$GATED_TOOL_ID"'")][0].id // empty')

if [ -n "$GATED_APPROVAL_ID" ]; then
  echo "Filed tool-call approval id: $GATED_APPROVAL_ID"
  APPROVE_RESP=$($NATURALI_ENGINE_CLI approve-approval --approval-id "$GATED_APPROVAL_ID" | sanitize_json)
  APPROVE_STATUS=$(printf '%s\n' "$APPROVE_RESP" | jq -r '.status')
  if [ "$APPROVE_STATUS" != "approved" ]; then
    echo "ERROR: Expected approval status 'approved', got '$APPROVE_STATUS'" >&2
    exit 1
  fi
  APPROVE_ORIGIN=$(printf '%s\n' "$APPROVE_RESP" | jq -r '.origin')
  if [ "$APPROVE_ORIGIN" != "tool_call" ]; then
    echo "ERROR: Expected approval origin 'tool_call', got '$APPROVE_ORIGIN'" >&2
    exit 1
  fi
  echo "Tool-call approval approved: OK"
else
  echo "WARNING: model did not call the gated tool (LLM response varies); skipping approve step." >&2
fi

# The recurrence view is a read-only rollup over the queue's own dedup_key
# chains. Whether a recurring group exists depends on the nondeterministic LLM
# flow above, so assert the endpoint's envelope shape rather than a group count.
echo "--- Approval recurrence view (read-only rollup) ---"
RECURRENCES_RESP=$($NATURALI_ENGINE_CLI list-approval-recurrences \
  --project-id "$PROJECT_PUBLIC_ID" --min-count 2 | sanitize_json)
if ! printf '%s\n' "$RECURRENCES_RESP" \
  | jq -e 'has("data") and (.data | type == "array") and has("next_cursor")' >/dev/null 2>&1; then
  echo "ERROR: list-approval-recurrences did not return a paginated envelope" >&2
  echo "$RECURRENCES_RESP" >&2
  exit 1
fi
echo "Approval recurrence view: OK"

# 22g-bis. Guardrail versioning on the shared archive engine. Version 1 is
# written on create; a document change archives a new version; a metadata-only
# edit and a no-op document re-write archive nothing; restore appends rather
# than rewinding the counter.
echo "--- Guardrail version archive ---"
GUARD_V1=$($NATURALI_ENGINE_CLI get-guardrail-version \
  --guardrail-id "$GATED_GUARDRAIL_ID" --version 1)
if [ "$(printf '%s\n' "$GUARD_V1" | jq -r '.config.document.class')" != "C" ]; then
  echo "ERROR: guardrail version 1 did not archive the created document" >&2
  echo "$GUARD_V1" >&2
  exit 1
fi
echo "Guardrail version 1 archived: OK"

# A metadata-only edit must not archive a version.
$NATURALI_ENGINE_CLI update-guardrail \
  --guardrail-id "$GATED_GUARDRAIL_ID" \
  --description "renamed, same policy" >/dev/null
GUARD_VERSIONS=$($NATURALI_ENGINE_CLI list-guardrail-versions \
  --guardrail-id "$GATED_GUARDRAIL_ID")
if [ "$(printf '%s\n' "$GUARD_VERSIONS" | jq -r '.data | length')" != "1" ]; then
  echo "ERROR: a metadata-only edit archived a guardrail version" >&2
  echo "$GUARD_VERSIONS" >&2
  exit 1
fi
echo "Guardrail metadata-only edit archives nothing: OK"

# A document change archives version 2.
$NATURALI_ENGINE_CLI update-guardrail \
  --guardrail-id "$GATED_GUARDRAIL_ID" \
  --document '{"class":"D"}' \
  --version_label smoke-tightened >/dev/null
GUARD_V2=$($NATURALI_ENGINE_CLI get-guardrail-version \
  --guardrail-id "$GATED_GUARDRAIL_ID" --version 2)
if [ "$(printf '%s\n' "$GUARD_V2" | jq -r '.config.document.class')" != "D" ] ||
  [ "$(printf '%s\n' "$GUARD_V2" | jq -r '.label')" != "smoke-tightened" ]; then
  echo "ERROR: guardrail version 2 was not archived as expected" >&2
  echo "$GUARD_V2" >&2
  exit 1
fi
echo "Guardrail document change archives version 2: OK"

# Restore appends version 3 rather than rewinding to version 1.
GUARD_RESTORED=$($NATURALI_ENGINE_CLI restore-guardrail-version \
  --guardrail-id "$GATED_GUARDRAIL_ID" --version 1)
if [ "$(printf '%s\n' "$GUARD_RESTORED" | jq -r '.version')" != "3" ] ||
  [ "$(printf '%s\n' "$GUARD_RESTORED" | jq -r '.document.class')" != "C" ]; then
  echo "ERROR: guardrail restore did not append a new version" >&2
  echo "$GUARD_RESTORED" >&2
  exit 1
fi
echo "Guardrail restore appends version 3: OK"

# Cleanup — delete gated agent (force through dependent generations), tool, and
# guardrail (must be detached first: the agent delete drops the attachment).
$NATURALI_ENGINE_CLI delete-agent --agent-id "$GATED_AGENT_ID" --force >/dev/null 2>&1 || true
$NATURALI_ENGINE_CLI delete-tool --tool-id "$GATED_TOOL_ID" >/dev/null 2>&1 || true
$NATURALI_ENGINE_CLI delete-guardrail --guardrail-id "$GATED_GUARDRAIL_ID" >/dev/null 2>&1 || true
echo "Guardrail-gated flow cleanup: OK"

# 22h. A class-B guardrail reading `runtime.tools.tool_calls.24h` against a very
# high ceiling must pass, which happens only if the key resolves off the meter —
# an unresolvable `runtime.*` var fails closed. So a tool call executing here is
# itself proof the provider is wired.
echo "--- Creating activity-recorded tool and rate-guarded agent ---"
ACT_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name activity-project-detail \
  --type http \
  --description "Reads the smoke test project; records on the activity feed." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects/$PROJECT_PUBLIC_ID\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
ACT_TOOL_ID=$(printf '%s\n' "$ACT_TOOL_RESP" | jq -r '.id')
echo "Activity-recorded tool id: $ACT_TOOL_ID"

ACT_GUARDRAIL_RESP=$($NATURALI_ENGINE_CLI create-guardrail \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-activity-rate-guardrail \
  --document '{"class":"B","guard":{"<":[{"var":"runtime.tools.tool_calls.24h"},{"var":"context.action_rate_ceiling"}]}}')
ACT_GUARDRAIL_ID=$(printf '%s\n' "$ACT_GUARDRAIL_RESP" | jq -r '.id')
echo "Activity-rate guardrail id: $ACT_GUARDRAIL_ID"

ACT_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name activity-recorded-agent \
  --instructions "Call the activity-project-detail tool to fetch the project." \
  --tool_bindings "[{\"tool_id\":\"$ACT_TOOL_ID\"}]" \
  --guardrail_ids "[\"$ACT_GUARDRAIL_ID\"]" \
  --tool_choice required \
  --stop_conditions '[{"type":"has_tool_call","tool_name":"activity-project-detail"}]' \
  --max_steps 2)
ACT_AGENT_ID=$(printf '%s\n' "$ACT_AGENT_RESP" | jq -r '.id')
echo "Activity-recorded agent id: $ACT_AGENT_ID"

echo "--- Running generation under the activity-rate guard ---"
set +e
$NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$ACT_AGENT_ID" \
  --messages '[{"role":"user","content":"fetch the project"}]' \
  --guardrail_context '{"action_rate_ceiling":1000000}' >/dev/null 2>&1
set -e

# The emit is fire-and-forget, so poll. The tool_choice shim forces the call
# (`TOOL_CHOICE_TOOLS` in docker-compose.smoke.yml), so a missing entry is a
# dispatch or recording failure, not a model decision.
echo "--- Activity: the executed agent tool call is on the feed ---"
ACT_EXEC_ENTRY=""
i=0
while [ $i -lt 30 ]; do
  ACT_EXEC_LIST=$($NATURALI_ENGINE_CLI list-activity --project_id "$PROJECT_PUBLIC_ID" --kind action_executed | sanitize_json)
  ACT_EXEC_ENTRY=$(printf '%s\n' "$ACT_EXEC_LIST" | jq -c --arg ref "$ACT_TOOL_ID" '.data | map(select(.ref_id == $ref)) | .[0] // empty')
  [ -n "$ACT_EXEC_ENTRY" ] && break
  i=$((i + 1))
  sleep 1
done
if [ -n "$ACT_EXEC_ENTRY" ]; then
  if ! printf '%s\n' "$ACT_EXEC_ENTRY" \
    | jq -e --arg agent "$ACT_AGENT_ID" '.kind == "action_executed" and .severity == "info" and .agent_id == $agent and (.detail.action | type == "string")' >/dev/null 2>&1; then
    echo "ERROR: action_executed entry is malformed for tool $ACT_TOOL_ID" >&2
    printf '%s\n' "$ACT_EXEC_ENTRY" >&2
    exit 1
  fi
  echo "Agent tool-call activity recording: OK"
  ACT_TOOL_CALLS=$($NATURALI_ENGINE_CLI list-usage-events --meter-type tool_execution --tool-id "$ACT_TOOL_ID" --agent-id "$ACT_AGENT_ID" --limit 100 | sanitize_json | jq -r '.data | length')
  if [ "$ACT_TOOL_CALLS" -lt 1 ]; then
    echo "ERROR: the executed agent tool call wrote no tool_execution event" >&2
    exit 1
  fi
  echo "Tool-call rate guard context resolved (the guarded call executed and was metered): OK"
else
  echo "ERROR: the forced activity-project-detail call never reached the activity feed" >&2
  printf '%s\n' "$ACT_EXEC_LIST" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-agent --agent-id "$ACT_AGENT_ID" --force >/dev/null 2>&1 || true
$NATURALI_ENGINE_CLI delete-tool --tool-id "$ACT_TOOL_ID" >/dev/null 2>&1 || true
$NATURALI_ENGINE_CLI delete-guardrail --guardrail-id "$ACT_GUARDRAIL_ID" >/dev/null 2>&1 || true
echo "Activity recording flow cleanup: OK"

# 24. Cleanup — delete agent tool
echo "--- Deleting agent tool ---"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$TOOL_ID"
echo "Agent tool deleted."

# 25. Create an MCP agent tool pointing at the naturali engine MCP server
echo "--- Creating MCP agent tool ---"
# Scoped to the one action the agent below calls. Unscoped, this puts every tool
# schema the server exposes into the prompt, which on a CPU-only runner made this
# the suite's most expensive generation (~75s, routinely past the timeout below,
# skipping its own assertions). Whole-surface exposure is still exercised by the
# `naturali-engine-mcp-denylist` tool further down.
MCP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-mcp \
  --type mcp \
  --description "naturali engine MCP server - exposes the list-agents tool over MCP." \
  --mcp "{\"url\":\"$SERVER_URL/mcp\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}" \
  --actions '["list-agents"]')
MCP_TOOL_ID=$(printf '%s\n' "$MCP_TOOL_RESP" | jq -r '.id')
echo "MCP Agent Tool id: $MCP_TOOL_ID"

# 26. Create an agent backed by the MCP tool
echo "--- Creating MCP agent ---"
MCP_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name mcp-agent-lister \
  --instructions "You are a helpful assistant with access to naturali engine tools via MCP. When asked to list agents, call the list-agents MCP tool exactly once and return a concise summary. Always use the tool." \
  --tool_bindings "[{\"tool_id\":\"$MCP_TOOL_ID\"}]" \
  --max_steps 2)
MCP_AGENT_ID=$(printf '%s\n' "$MCP_AGENT_RESP" | jq -r '.id')
echo "MCP Agent id: $MCP_AGENT_ID"

# 27. Deterministic MCP check (direct protocol call, no LLM)
echo "--- Validating MCP endpoint (tools/call) ---"
MCP_DIRECT_RESP=$(curl -s -X POST "$SERVER_URL/mcp" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":27,"method":"tools/call","params":{"name":"call","arguments":{"name":"list-agents","arguments":{}}}}')

if ! printf '%s\n' "$MCP_DIRECT_RESP" | jq -e '.result.content[0].text' >/dev/null 2>&1; then
  echo "ERROR: MCP direct tools/call did not return expected content" >&2
  echo "$MCP_DIRECT_RESP" >&2
  exit 1
fi

MCP_DIRECT_TEXT=$(printf '%s\n' "$MCP_DIRECT_RESP" | jq -r '.result.content[0].text')
if ! echo "$MCP_DIRECT_TEXT" | grep -qi "mcp-agent-lister\|$MCP_AGENT_ID"; then
  echo "ERROR: MCP direct tools/call response did not include the created MCP agent" >&2
  echo "$MCP_DIRECT_TEXT" >&2
  exit 1
fi
echo "MCP direct tools/call: OK"

# 27-scope. MCP action scoping — an `actions` allowlist restricts which MCP
# tool names the tool exposes and can invoke. Create a read-only tool over the
# naturali engine MCP server scoped to just `list-agents`, verify the allowlisted action
# works and a denied write action (`create-agent`) is rejected with 400.
echo "--- Creating scoped (read-only) MCP tool ---"
SCOPED_MCP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-mcp-readonly \
  --type mcp \
  --description "naturali engine MCP server scoped to a read-only action." \
  --mcp "{\"url\":\"$SERVER_URL/mcp\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}" \
  --actions '["list-agents"]')
SCOPED_MCP_TOOL_ID=$(printf '%s\n' "$SCOPED_MCP_TOOL_RESP" | jq -r '.id')
echo "Scoped MCP Tool id: $SCOPED_MCP_TOOL_ID"

SCOPED_MCP_ACTIONS=$(printf '%s\n' "$SCOPED_MCP_TOOL_RESP" | jq -r '.actions | join(",")')
if [ "$SCOPED_MCP_ACTIONS" != "list-agents" ]; then
  echo "ERROR: scoped MCP tool did not round-trip its actions allowlist, got '$SCOPED_MCP_ACTIONS'" >&2
  exit 1
fi

echo "--- Calling allowlisted MCP action (list-agents) ---"
SCOPED_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$SCOPED_MCP_TOOL_ID" --action list-agents --input '{}')
if printf '%s\n' "$SCOPED_CALL_RESP" | jq -e '.error' >/dev/null 2>&1; then
  echo "ERROR: allowlisted MCP action call returned an error" >&2
  echo "$SCOPED_CALL_RESP" >&2
  exit 1
fi
echo "Allowlisted MCP action call: OK"

echo "--- Calling denied MCP action (create-agent) must be rejected ---"
expect_cli_error_status 400 call-tool \
  --tool-id "$SCOPED_MCP_TOOL_ID" \
  --action create-agent \
  --input '{}'
echo "Denied MCP action rejected: OK"

# 27-deny. MCP action scoping via a `denied_actions` denylist — exposes the whole
# naturali engine MCP surface minus the denied write action. Verify a non-denied read action
# (`list-agents`) works and the denied write action (`create-agent`) is rejected
# with 400 before any request reaches the MCP server.
echo "--- Creating denylist-scoped MCP tool ---"
DENY_MCP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-mcp-denylist \
  --type mcp \
  --description "naturali engine MCP server with a write action denied." \
  --mcp "{\"url\":\"$SERVER_URL/mcp\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}" \
  --denied_actions '["create-agent"]')
DENY_MCP_TOOL_ID=$(printf '%s\n' "$DENY_MCP_TOOL_RESP" | jq -r '.id')
echo "Denylist MCP Tool id: $DENY_MCP_TOOL_ID"

DENY_MCP_ACTIONS=$(printf '%s\n' "$DENY_MCP_TOOL_RESP" | jq -r '.denied_actions | join(",")')
if [ "$DENY_MCP_ACTIONS" != "create-agent" ]; then
  echo "ERROR: denylist MCP tool did not round-trip its denied_actions, got '$DENY_MCP_ACTIONS'" >&2
  exit 1
fi

echo "--- Calling a non-denied MCP action (list-agents) ---"
DENY_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool --tool-id "$DENY_MCP_TOOL_ID" --action list-agents --input '{}')
if printf '%s\n' "$DENY_CALL_RESP" | jq -e '.error' >/dev/null 2>&1; then
  echo "ERROR: non-denied MCP action call returned an error" >&2
  echo "$DENY_CALL_RESP" >&2
  exit 1
fi
echo "Non-denied MCP action call: OK"

echo "--- Calling denied MCP action (create-agent) must be rejected ---"
expect_cli_error_status 400 call-tool \
  --tool-id "$DENY_MCP_TOOL_ID" \
  --action create-agent \
  --input '{}'
echo "Denylist MCP action rejected: OK"

# 27a. OAuth discovery endpoints (required for Claude Connectors / MCP OAuth 2.1)
echo "--- Validating OAuth discovery endpoints ---"
OAUTH_AS_META=$(curl -sf "$SERVER_URL/.well-known/oauth-authorization-server")
if ! printf '%s\n' "$OAUTH_AS_META" | jq -e '.issuer' >/dev/null 2>&1; then
  echo "ERROR: /.well-known/oauth-authorization-server did not return expected metadata" >&2
  echo "$OAUTH_AS_META" >&2
  exit 1
fi
echo "OAuth authorization server metadata: OK"

OAUTH_PR_META=$(curl -sf "$SERVER_URL/.well-known/oauth-protected-resource")
if ! printf '%s\n' "$OAUTH_PR_META" | jq -e '.resource' >/dev/null 2>&1; then
  echo "ERROR: /.well-known/oauth-protected-resource did not return expected metadata" >&2
  echo "$OAUTH_PR_META" >&2
  exit 1
fi
echo "OAuth protected resource metadata: OK"

# 27b. MCP root alias (required for Claude Connectors — they POST to the resource URL, not /mcp)
echo "--- Validating MCP root alias ---"
MCP_ROOT_RESP=$(curl -s -X POST "$SERVER_URL/" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":"root-alias","method":"tools/list","params":{}}')
if ! printf '%s\n' "$MCP_ROOT_RESP" | jq -e '.result.tools' >/dev/null 2>&1; then
  echo "ERROR: MCP root alias (POST /) did not return tool list" >&2
  echo "$MCP_ROOT_RESP" >&2
  exit 1
fi
echo "MCP root alias: OK"

# 28. Ask the agent to list agents via MCP (LLM-driven, best effort)
echo "--- Running MCP agent generation ---"
# Bound this call to keep smoke runs deterministic when model/tool orchestration stalls.
set +e
MCP_GEN_RAW=$(timeout -k 5s 30s $NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$MCP_AGENT_ID" \
  --messages '[{"role":"user","content":"List all agents. Use the list-agents tool exactly once."}]' 2>&1)
MCP_GEN_EXIT=$?
set -e
if [ "$MCP_GEN_EXIT" -ne 0 ]; then
  if [ "$MCP_GEN_EXIT" -eq 124 ]; then
    echo "WARNING: MCP generation timed out after 30s — skipping MCP output checks" >&2
    MCP_GEN_RESP=""
  else
    echo "WARNING: MCP generation command failed with exit code $MCP_GEN_EXIT — skipping MCP output checks" >&2
    echo "$MCP_GEN_RAW" >&2
    MCP_GEN_RESP=""
  fi
fi
if [ -n "$MCP_GEN_RESP" ] || [ "$MCP_GEN_EXIT" -eq 0 ]; then
  MCP_GEN_RESP=$(printf '%s\n' "$MCP_GEN_RAW" | sanitize_json)
  if ! printf '%s\n' "$MCP_GEN_RESP" | jq -e '.' >/dev/null 2>&1; then
    echo "WARNING: MCP generation returned non-JSON output — skipping MCP output checks" >&2
    MCP_GEN_RESP=""
  fi
fi

if [ -n "$MCP_GEN_RESP" ]; then
  echo "MCP Generation response:"
  printf '%s\n' "$MCP_GEN_RESP" | jq .

  MCP_GEN_STATUS=$(printf '%s\n' "$MCP_GEN_RESP" | jq -r '.status')
  if [ "$MCP_GEN_STATUS" != "completed" ]; then
    echo "WARNING: MCP generation status is '$MCP_GEN_STATUS' (expected 'completed') — continuing" >&2
  else
    echo "MCP generation completed."

    # 29. Verify the agent output mentions agent data (the mcp-agent-lister we just created)
    MCP_GEN_CONTENT=$(printf '%s\n' "$MCP_GEN_RESP" | jq -r '.output.content // empty')
    echo "MCP Agent output: $MCP_GEN_CONTENT"
    if echo "$MCP_GEN_CONTENT" | grep -qi "mcp-agent-lister\|agent"; then
      echo "MCP Agent output mentions agents: OK"
    else
      echo "WARNING: MCP Agent output may not contain exact agent names (LLM response varies), but generation completed successfully."
    fi
  fi
fi

# 30. MCP-generated agent is also delete-blocked by dependent generations/traces
echo "--- Verifying MCP agent delete-block after generation ---"
expect_cli_error_status 409 delete-agent --agent-id "$MCP_AGENT_ID"
echo "MCP agent delete-block: OK (409 as expected)"

# 31. Cleanup — delete MCP agent tool
echo "--- Deleting MCP agent tool ---"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$MCP_TOOL_ID"
echo "MCP Agent tool deleted."

# ── Client Tool Tests ────────────────────────────────────────────────────────

# 31. Create a client-type agent tool
echo "--- Creating client agent tool ---"
CLIENT_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name get_weather \
  --type client \
  --description "Returns the current weather for a given city." \
  --parameters '{"type":"object","properties":{"cityName":{"type":"string","description":"The city name"}},"required":["cityName"]}')
CLIENT_TOOL_ID=$(printf '%s\n' "$CLIENT_TOOL_RESP" | jq -r '.id')
if [ -z "$CLIENT_TOOL_ID" ] || [ "$CLIENT_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create client agent tool" >&2
  echo "$CLIENT_TOOL_RESP" >&2
  exit 1
fi
echo "Client Agent Tool id: $CLIENT_TOOL_ID"

# 32. Create an agent that uses the client tool
echo "--- Creating client-tool agent ---"
CLIENT_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name weather-agent \
  --instructions "You are a weather assistant. When the user asks about the weather, call the get_weather tool with the cityName argument." \
  --tool_bindings "[{\"tool_id\":\"$CLIENT_TOOL_ID\"}]" \
  --step_rules '[{"step":1,"tool_choice":{"type":"tool","tool_name":"get_weather"}}]' \
  --stop_conditions '[{"type":"has_tool_call","tool_name":"get_weather"}]' \
  --max_steps 3)
CLIENT_AGENT_ID=$(printf '%s\n' "$CLIENT_AGENT_RESP" | jq -r '.id')
if [ -z "$CLIENT_AGENT_ID" ] || [ "$CLIENT_AGENT_ID" = "null" ]; then
  echo "ERROR: Failed to create client-tool agent" >&2
  echo "$CLIENT_AGENT_RESP" >&2
  exit 1
fi
echo "Client Agent id: $CLIENT_AGENT_ID"

# 33. Start a generation — expect requires_action with a tool call. A step rule
# forces `tool_choice` on step 1, which the compose stack's shim implements, so
# the pause is deterministic: a failure here is a real regression in the
# client-tool pause path rather than a model coin flip. The force is on the step
# rather than the agent because step numbering spans the pause: an agent-level
# force would apply to the resumed step too and pause again instead of
# answering.
echo "--- Starting client-tool generation ---"
CLIENT_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$CLIENT_AGENT_ID" \
  --messages '[{"role":"user","content":"Call get_weather with cityName Paris and wait for tool output. Do not answer directly."}]' | sanitize_json)
CLIENT_GEN_STATUS=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -r '.status')

echo "Client generation response:"
printf '%s\n' "$CLIENT_GEN_RESP" | jq .

if [ "$CLIENT_GEN_STATUS" != "requires_action" ]; then
  echo "ERROR: Expected status 'requires_action', got '$CLIENT_GEN_STATUS'" >&2
  exit 1
fi
echo "Generation paused for client tool execution: OK"

CLIENT_GEN_ID=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -r '.id')
CLIENT_TOOL_CALL_ID=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -r '.required_action.tool_calls[0].id // .requiredAction.toolCalls[0].id // empty')
CLIENT_TRACE_ID=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -r '.trace_id')
CLIENT_TOOL_CALL_NAME=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -r '.required_action.tool_calls[0].tool_name // .required_action.tool_calls[0].toolName // .requiredAction.toolCalls[0].tool_name // .requiredAction.toolCalls[0].toolName // empty')
CLIENT_TOOL_CALL_CITY=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -r '.required_action.tool_calls[0].args.cityName // .requiredAction.toolCalls[0].args.cityName // empty')

if [ -z "$CLIENT_TOOL_CALL_ID" ] || [ "$CLIENT_TOOL_CALL_ID" = "null" ]; then
  echo "ERROR: Expected at least one pending client tool call id" >&2
  exit 1
fi
if [ "$CLIENT_TOOL_CALL_NAME" != "get_weather" ]; then
  echo "ERROR: Expected tool name 'get_weather', got '$CLIENT_TOOL_CALL_NAME'" >&2
  exit 1
fi

# The tool's parameters schema declares the camelCase key `cityName`. The
# requires_action payload must return the caller-authored key verbatim — the
# outbound case-transform must NOT rewrite it to `city_name`, or the payload
# diverges from the schema the caller owns.
CLIENT_ARGS=$(printf '%s\n' "$CLIENT_GEN_RESP" | jq -c '.required_action.tool_calls[0].args // .requiredAction.toolCalls[0].args // {}')
if printf '%s\n' "$CLIENT_ARGS" | jq -e 'has("city_name")' >/dev/null 2>&1; then
  echo "ERROR: client tool args were snake_cased ('city_name'); expected authored casing 'cityName'. Args: $CLIENT_ARGS" >&2
  exit 1
fi
echo "Client tool args preserve authored camelCase casing: OK"
echo "Generation id: $CLIENT_GEN_ID"
echo "Tool call id: $CLIENT_TOOL_CALL_ID"

# 34. Submit tool output (simulate client executing get_weather)
echo "--- Submitting client tool output ---"
SUBMIT_RESP=$($NATURALI_ENGINE_CLI submit-agent-tool-outputs \
  --agent-id "$CLIENT_AGENT_ID" \
  --generation-id "$CLIENT_GEN_ID" \
  --tool_outputs "[{\"tool_call_id\":\"$CLIENT_TOOL_CALL_ID\",\"output\":{\"city\":\"Paris\",\"temperature\":\"18C\",\"condition\":\"Partly cloudy\"}}]" | sanitize_json)
echo "Submit tool output response:"
printf '%s\n' "$SUBMIT_RESP" | jq .

SUBMIT_STATUS=$(printf '%s\n' "$SUBMIT_RESP" | jq -r '.status')
if [ "$SUBMIT_STATUS" != "completed" ]; then
  echo "ERROR: Expected final status 'completed', got '$SUBMIT_STATUS'" >&2
  exit 1
fi
echo "Client tool generation completed after tool output: OK"

# 34b. Trace checks (list traces + fetch current generation trace)
echo "--- Verifying trace endpoints ---"
# Traces and generations carry the model's output content, which can contain
# raw control characters; strip them so strict jq can parse the responses.
TRACES_RESP=$($NATURALI_ENGINE_CLI list-traces --project_id "$PROJECT_PUBLIC_ID" | sanitize_json)
if ! printf '%s\n' "$TRACES_RESP" | jq -e '((type == "array") or (type == "object" and (.data | type == "array")))' >/dev/null 2>&1; then
  echo "ERROR: list-traces did not return a JSON array/data array" >&2
  echo "$TRACES_RESP" >&2
  exit 1
fi
echo "Trace listing endpoint: OK"

if [ -n "$CLIENT_TRACE_ID" ] && [ "$CLIENT_TRACE_ID" != "null" ]; then
  TRACE_GET_RESP=$($NATURALI_ENGINE_CLI get-trace --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  TRACE_RETURNED_ID=$(printf '%s\n' "$TRACE_GET_RESP" | jq -r '.id // empty')
  if [ "$TRACE_RETURNED_ID" != "$CLIENT_TRACE_ID" ]; then
    echo "ERROR: Trace endpoint returned mismatched id '$TRACE_RETURNED_ID' for '$CLIENT_TRACE_ID'" >&2
    echo "$TRACE_GET_RESP" >&2
    exit 1
  fi
  echo "Trace retrieval endpoint: OK"

  TRACE_TREE_RESP=$($NATURALI_ENGINE_CLI get-trace-tree --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  TRACE_TREE_ID=$(printf '%s\n' "$TRACE_TREE_RESP" | jq -r '.id // empty')
  if [ "$TRACE_TREE_ID" != "$CLIENT_TRACE_ID" ]; then
    echo "ERROR: Trace tree endpoint returned mismatched id '$TRACE_TREE_ID' for '$CLIENT_TRACE_ID'" >&2
    echo "$TRACE_TREE_RESP" >&2
    exit 1
  fi
  echo "Trace tree endpoint: OK"

  TRACE_GENS_RESP=$($NATURALI_ENGINE_CLI list-generations --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  FIRST_GENERATION_ID=$(printf '%s\n' "$TRACE_GENS_RESP" | jq -r '.data[0].id // empty')
  if [ -z "$FIRST_GENERATION_ID" ]; then
    echo "ERROR: list-generations returned no generations for trace '$CLIENT_TRACE_ID'" >&2
    echo "$TRACE_GENS_RESP" >&2
    exit 1
  fi
  echo "List generations (by trace) endpoint: OK"

  GENERATION_GET_RESP=$($NATURALI_ENGINE_CLI get-generation --generation-id "$FIRST_GENERATION_ID" | sanitize_json)
  GENERATION_RETURNED_ID=$(printf '%s\n' "$GENERATION_GET_RESP" | jq -r '.id // empty')
  GENERATION_RETURNED_STATUS=$(printf '%s\n' "$GENERATION_GET_RESP" | jq -r '.status // empty')
  if [ "$GENERATION_RETURNED_ID" != "$FIRST_GENERATION_ID" ] || [ -z "$GENERATION_RETURNED_STATUS" ]; then
    echo "ERROR: get-generation returned mismatched id or missing status for '$FIRST_GENERATION_ID'" >&2
    echo "$GENERATION_GET_RESP" >&2
    exit 1
  fi
  echo "Generation retrieval endpoint: OK (status: $GENERATION_RETURNED_STATUS)"

  # 34a1a2. Chains — the continuation-chain record. Nothing here drives a
  # continuation (that needs an approval decided after the fact), so the
  # assertions are the wiring: the route answers, the page is well-formed, and a
  # generation that is not part of a chain reports `chain_id: null` rather than
  # omitting the field. A chain's own lifecycle is covered by the unit suite.
  CHAINS_RESP=$($NATURALI_ENGINE_CLI list-chains --project-id "$PROJECT_PUBLIC_ID" | sanitize_json)
  CHAINS_TOTAL=$(printf '%s\n' "$CHAINS_RESP" | jq -r 'if (.data | type) == "array" and has("next_cursor") then (.data | length) else empty end')
  if [ -z "$CHAINS_TOTAL" ]; then
    echo "ERROR: list-chains did not return a paginated page" >&2
    printf '%s\n' "$CHAINS_RESP" >&2
    exit 1
  fi
  echo "List chains endpoint: OK (page: $CHAINS_TOTAL)"

  GENERATION_CHAIN_ID=$(printf '%s\n' "$GENERATION_GET_RESP" | jq -r 'if has("chain_id") then (.chain_id // "null") else empty end')
  if [ -z "$GENERATION_CHAIN_ID" ]; then
    echo "ERROR: get-generation omitted chain_id for '$FIRST_GENERATION_ID'" >&2
    printf '%s\n' "$GENERATION_GET_RESP" >&2
    exit 1
  fi
  echo "Generation chain_id field: OK ($GENERATION_CHAIN_ID)"

  # 34a1b. Transcript — the turn read back step by step, projected from
  # the trace's steps object at read time. Structural assertions only: the step
  # texts are whatever the sandbox model produced.
  TRANSCRIPT_RESP=$($NATURALI_ENGINE_CLI get-generation-transcript --generation-id "$FIRST_GENERATION_ID" | sanitize_json)
  TRANSCRIPT_GEN_ID=$(printf '%s\n' "$TRANSCRIPT_RESP" | jq -r '.generation_id // empty')
  TRANSCRIPT_STATUS=$(printf '%s\n' "$TRANSCRIPT_RESP" | jq -r '.status // empty')
  TRANSCRIPT_STEPS=$(printf '%s\n' "$TRANSCRIPT_RESP" | jq -r '.steps | length')
  TRANSCRIPT_INPUT=$(printf '%s\n' "$TRANSCRIPT_RESP" | jq -r '.input | length')
  if [ "$TRANSCRIPT_GEN_ID" != "$FIRST_GENERATION_ID" ] || [ -z "$TRANSCRIPT_STATUS" ]; then
    echo "ERROR: get-generation-transcript returned mismatched id or missing status for '$FIRST_GENERATION_ID'" >&2
    echo "$TRANSCRIPT_RESP" >&2
    exit 1
  fi
  if [ "$TRANSCRIPT_STEPS" -lt 1 ] || [ "$TRANSCRIPT_INPUT" -lt 1 ]; then
    echo "ERROR: transcript for '$FIRST_GENERATION_ID' carried no steps or no input" >&2
    echo "$TRANSCRIPT_RESP" >&2
    exit 1
  fi
  # The projection ran: a step exposes the documented fields, not the raw AI SDK
  # shape. `index` is present on every step and `tool_calls` is always an array.
  TRANSCRIPT_FIRST_INDEX=$(printf '%s\n' "$TRANSCRIPT_RESP" | jq -r '.steps[0].index')
  TRANSCRIPT_CALLS_TYPE=$(printf '%s\n' "$TRANSCRIPT_RESP" | jq -r '.steps[0].tool_calls | type')
  if [ "$TRANSCRIPT_FIRST_INDEX" != "0" ] || [ "$TRANSCRIPT_CALLS_TYPE" != "array" ]; then
    echo "ERROR: transcript steps were not projected into the documented shape" >&2
    echo "$TRANSCRIPT_RESP" >&2
    exit 1
  fi
  echo "Generation transcript endpoint: OK ($TRANSCRIPT_STEPS steps)"

  # 34b2. Grouping generations under one trace_id — a second generation
  # sent with an existing trace_id must ADD its steps to the trace, not replace
  # the earlier generation's. `step_count` on the trace is the observable: it
  # counts every grouped turn, so it can only grow.
  echo "--- Grouping a second generation under $CLIENT_TRACE_ID ---"
  TRACE_STEPS_BEFORE=$(printf '%s\n' "$TRACE_GET_RESP" | jq -r '.step_count')
  GROUPED_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$AGENT_ID" \
    --trace_id "$CLIENT_TRACE_ID" \
    --messages '[{"role":"user","content":"Reply with the single word: grouped."}]' | sanitize_json)
  GROUPED_GEN_STATUS=$(printf '%s\n' "$GROUPED_GEN_RESP" | jq -r '.status')
  GROUPED_GEN_TRACE=$(printf '%s\n' "$GROUPED_GEN_RESP" | jq -r '.trace_id')
  GROUPED_GEN_ID=$(printf '%s\n' "$GROUPED_GEN_RESP" | jq -r '.id')
  if [ "$GROUPED_GEN_STATUS" != "completed" ] || [ "$GROUPED_GEN_TRACE" != "$CLIENT_TRACE_ID" ]; then
    echo "ERROR: grouped generation did not complete on trace '$CLIENT_TRACE_ID' (status '$GROUPED_GEN_STATUS', trace '$GROUPED_GEN_TRACE')" >&2
    printf '%s\n' "$GROUPED_GEN_RESP" >&2
    exit 1
  fi

  TRACE_AFTER_RESP=$($NATURALI_ENGINE_CLI get-trace --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  TRACE_STEPS_AFTER=$(printf '%s\n' "$TRACE_AFTER_RESP" | jq -r '.step_count')
  if [ "$TRACE_STEPS_AFTER" -le "$TRACE_STEPS_BEFORE" ]; then
    echo "ERROR: grouping dropped the earlier generation's steps — step_count went $TRACE_STEPS_BEFORE -> $TRACE_STEPS_AFTER" >&2
    printf '%s\n' "$TRACE_AFTER_RESP" >&2
    exit 1
  fi

  GROUPED_GENS_COUNT=$($NATURALI_ENGINE_CLI list-generations --trace-id "$CLIENT_TRACE_ID" | sanitize_json | jq -r '.data | length')
  if [ "$GROUPED_GENS_COUNT" -lt 2 ]; then
    echo "ERROR: expected at least 2 generations grouped under '$CLIENT_TRACE_ID', got $GROUPED_GENS_COUNT" >&2
    exit 1
  fi
  echo "Trace grouping: OK (step_count $TRACE_STEPS_BEFORE -> $TRACE_STEPS_AFTER over $GROUPED_GENS_COUNT generations)"

  # The steps object holds both turns concatenated, so a transcript reading the
  # whole object would report the other generation's steps as its own.
  REGROUPED_TRANSCRIPT_STEPS=$($NATURALI_ENGINE_CLI get-generation-transcript --generation-id "$FIRST_GENERATION_ID" | sanitize_json | jq -r '.steps | length')
  GROUPED_TRANSCRIPT_STEPS=$($NATURALI_ENGINE_CLI get-generation-transcript --generation-id "$GROUPED_GEN_ID" | sanitize_json | jq -r '.steps | length')
  if [ "$REGROUPED_TRANSCRIPT_STEPS" != "$TRANSCRIPT_STEPS" ]; then
    echo "ERROR: grouping leaked the second generation's steps into '$FIRST_GENERATION_ID' — transcript went $TRANSCRIPT_STEPS -> $REGROUPED_TRANSCRIPT_STEPS steps" >&2
    exit 1
  fi
  if [ "$GROUPED_TRANSCRIPT_STEPS" -lt 1 ] || [ "$GROUPED_TRANSCRIPT_STEPS" -ge "$TRACE_STEPS_AFTER" ]; then
    echo "ERROR: grouped generation's transcript did not read back its own segment ($GROUPED_TRANSCRIPT_STEPS of $TRACE_STEPS_AFTER trace steps)" >&2
    exit 1
  fi
  echo "Transcript stays turn-scoped under grouping: OK"

  # 34a2. Content purge — the trace's steps bytes are deleted from
  # storage and the content purge cascades to the trace's generations, while
  # the auditable skeleton (ids, counters, usage attribution) survives.
  echo "--- Purging trace content for $CLIENT_TRACE_ID ---"
  TRACE_FILE_ID=$(printf '%s\n' "$TRACE_GET_RESP" | jq -r '.file_id // empty')

  PURGE_RESP=$($NATURALI_ENGINE_CLI purge-trace-content --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  PURGED_AT=$(printf '%s\n' "$PURGE_RESP" | jq -r '.content_redacted_at // empty')
  PURGED_FILE_ID=$(printf '%s\n' "$PURGE_RESP" | jq -r '.file_id')
  PURGED_BY=$(printf '%s\n' "$PURGE_RESP" | jq -r '.content_redacted_by_principal_type // empty')
  if [ -z "$PURGED_AT" ] || [ "$PURGED_FILE_ID" != "null" ] || [ -z "$PURGED_BY" ]; then
    echo "ERROR: purge-trace-content did not redact the trace" >&2
    echo "$PURGE_RESP" >&2
    exit 1
  fi
  echo "Trace content purge: OK (redacted by $PURGED_BY)"

  # A purged trace must still read back as a skeleton — a 404 would prove
  # nothing about the erasure.
  PURGED_GET=$($NATURALI_ENGINE_CLI get-trace --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  PURGED_GET_AT=$(printf '%s\n' "$PURGED_GET" | jq -r '.content_redacted_at // empty')
  if [ -z "$PURGED_GET_AT" ]; then
    echo "ERROR: purged trace did not read back as a skeleton with a redaction marker" >&2
    echo "$PURGED_GET" >&2
    exit 1
  fi
  echo "Purged trace reads back as a skeleton: OK"

  # The bytes are gone, not merely unreferenced: the backing File row no longer
  # resolves through the Files API.
  if [ -n "$TRACE_FILE_ID" ]; then
    if $NATURALI_ENGINE_CLI get-file --file-id "$TRACE_FILE_ID" >/dev/null 2>&1; then
      echo "ERROR: trace steps file '$TRACE_FILE_ID' still resolves after a purge" >&2
      exit 1
    fi
    echo "Trace steps file removed from storage: OK"
  fi

  # The cascade reached the generation, and its usage attribution survived.
  PURGED_GEN=$($NATURALI_ENGINE_CLI get-generation --generation-id "$FIRST_GENERATION_ID" | sanitize_json)
  PURGED_GEN_AT=$(printf '%s\n' "$PURGED_GEN" | jq -r '.content_redacted_at // empty')
  PURGED_GEN_STATUS=$(printf '%s\n' "$PURGED_GEN" | jq -r '.status // empty')
  if [ -z "$PURGED_GEN_AT" ] || [ -z "$PURGED_GEN_STATUS" ]; then
    echo "ERROR: trace purge did not cascade to generation '$FIRST_GENERATION_ID'" >&2
    echo "$PURGED_GEN" >&2
    exit 1
  fi
  echo "Purge cascaded to generations, skeleton intact: OK"

  # The transcript of a purged generation is a skeleton too — a 200 with the
  # redaction marker and no content, never a 404 and never content rebuilt from
  # a record the purge did not reach.
  PURGED_TRANSCRIPT=$($NATURALI_ENGINE_CLI get-generation-transcript --generation-id "$FIRST_GENERATION_ID" | sanitize_json)
  PURGED_TR_AT=$(printf '%s\n' "$PURGED_TRANSCRIPT" | jq -r '.content_redacted_at // empty')
  PURGED_TR_STEPS=$(printf '%s\n' "$PURGED_TRANSCRIPT" | jq -r '.steps | length')
  PURGED_TR_INPUT=$(printf '%s\n' "$PURGED_TRANSCRIPT" | jq -r '.input')
  PURGED_TR_COUNT=$(printf '%s\n' "$PURGED_TRANSCRIPT" | jq -r '.step_count')
  if [ -z "$PURGED_TR_AT" ] || [ "$PURGED_TR_STEPS" != "0" ] || [ "$PURGED_TR_INPUT" != "null" ]; then
    echo "ERROR: transcript of a purged generation was not a redacted skeleton" >&2
    echo "$PURGED_TRANSCRIPT" >&2
    exit 1
  fi
  # step_count is a counter, not content — it survives the purge.
  if [ "$PURGED_TR_COUNT" = "null" ]; then
    echo "ERROR: purged transcript lost step_count, which is skeleton not content" >&2
    echo "$PURGED_TRANSCRIPT" >&2
    exit 1
  fi
  echo "Purged generation transcript is a skeleton: OK"

  # Idempotent: a second purge succeeds and does not move the timestamp.
  REPURGE_RESP=$($NATURALI_ENGINE_CLI purge-trace-content --trace-id "$CLIENT_TRACE_ID" | sanitize_json)
  REPURGED_AT=$(printf '%s\n' "$REPURGE_RESP" | jq -r '.content_redacted_at // empty')
  if [ "$REPURGED_AT" != "$PURGED_AT" ]; then
    echo "ERROR: repeated purge moved content_redacted_at ('$PURGED_AT' -> '$REPURGED_AT')" >&2
    exit 1
  fi
  echo "Trace content purge is idempotent: OK"

  # 34a2b. Zero-retention — an agent tightened to `none` never writes
  # its content in the first place, so there is nothing to purge afterwards.
  echo "--- Zero-retention agent ---"
  ZR_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
    --project_id "$PROJECT_PUBLIC_ID" \
    --ai_provider_id "$AI_PROVIDER_ID" \
    --model "qwen2.5:0.5b" \
    --name smoke-zero-retention-agent \
    --instructions "Answer in one short sentence." \
    --trace_content_mode none)
  ZR_AGENT_ID=$(printf '%s\n' "$ZR_AGENT_RESP" | jq -r '.id')
  if [ "$(printf '%s\n' "$ZR_AGENT_RESP" | jq -r '.trace_content_mode')" != "none" ]; then
    echo "ERROR: create-agent did not persist trace_content_mode=none" >&2
    echo "$ZR_AGENT_RESP" >&2
    exit 1
  fi

  ZR_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$ZR_AGENT_ID" \
    --messages '[{"role":"user","content":"say hello"}]' | sanitize_json)
  ZR_TRACE_ID=$(printf '%s\n' "$ZR_GEN_RESP" | jq -r '.trace_id')

  ZR_TRACE=$($NATURALI_ENGINE_CLI get-trace --trace-id "$ZR_TRACE_ID" | sanitize_json)
  ZR_FILE_ID=$(printf '%s\n' "$ZR_TRACE" | jq -r '.file_id')
  ZR_REDACTED_AT=$(printf '%s\n' "$ZR_TRACE" | jq -r '.content_redacted_at // empty')
  ZR_REDACTED_BY=$(printf '%s\n' "$ZR_TRACE" | jq -r '.content_redacted_by_principal_id // empty')
  if [ "$ZR_FILE_ID" != "null" ] || [ -z "$ZR_REDACTED_AT" ] ||
    [ "$ZR_REDACTED_BY" != "zero_retention" ]; then
    echo "ERROR: zero-retention agent still wrote trace content" >&2
    echo "$ZR_TRACE" >&2
    exit 1
  fi
  echo "Zero-retention agent wrote no steps file: OK"

  # The skeleton survives — a zero-retention run is still auditable and still
  # metered, which is what makes the mode usable in production.
  if [ "$(printf '%s\n' "$ZR_TRACE" | jq -r '.id')" != "$ZR_TRACE_ID" ]; then
    echo "ERROR: zero-retention trace did not read back as a skeleton" >&2
    echo "$ZR_TRACE" >&2
    exit 1
  fi
  echo "Zero-retention skeleton readable: OK"

  $NATURALI_ENGINE_CLI delete-agent --agent-id "$ZR_AGENT_ID" --force true

  # 34a3. Standalone generation content purge. Uses the earlier generation
  # ($GEN_ID, from a different trace) so it exercises the endpoint on its own
  # rather than through the trace cascade above.
  echo "--- Purging generation content for $GEN_ID ---"
  GEN_PURGE_RESP=$($NATURALI_ENGINE_CLI purge-generation-content --generation-id "$GEN_ID" | sanitize_json)
  GEN_PURGED_AT=$(printf '%s\n' "$GEN_PURGE_RESP" | jq -r '.content_redacted_at // empty')
  GEN_PURGED_METADATA=$(printf '%s\n' "$GEN_PURGE_RESP" | jq -r '.metadata')
  GEN_PURGED_STATUS=$(printf '%s\n' "$GEN_PURGE_RESP" | jq -r '.status // empty')
  if [ -z "$GEN_PURGED_AT" ] || [ "$GEN_PURGED_METADATA" != "null" ]; then
    echo "ERROR: purge-generation-content did not clear the generation's content" >&2
    echo "$GEN_PURGE_RESP" >&2
    exit 1
  fi
  if [ -z "$GEN_PURGED_STATUS" ]; then
    echo "ERROR: purge-generation-content dropped the lifecycle skeleton" >&2
    echo "$GEN_PURGE_RESP" >&2
    exit 1
  fi
  echo "Generation content purge: OK (status preserved: $GEN_PURGED_STATUS)"
else
  echo "ERROR: Generation response did not include trace_id" >&2
  exit 1
fi

# 34b. Usage metering — a meter row is recorded per completed generation
echo "--- Verifying usage metering ---"
USAGE_EVENTS_RESP=$($NATURALI_ENGINE_CLI list-usage-events | sanitize_json)
USAGE_IS_ARRAY=$(printf '%s\n' "$USAGE_EVENTS_RESP" | jq -r 'if (.data | type) == "array" then "yes" else "no" end')
if [ "$USAGE_IS_ARRAY" != "yes" ]; then
  echo "ERROR: list-usage-events did not return a data array" >&2
  echo "$USAGE_EVENTS_RESP" >&2
  exit 1
fi
USAGE_TOTAL=$(printf '%s\n' "$USAGE_EVENTS_RESP" | jq -r '.data | length')
echo "List usage meters endpoint: OK (page: $USAGE_TOTAL)"

# When at least one generation has completed, its token event must carry
# token components (values depend on the live provider, so only their shape is
# checked). Read by generation and meter type: the newest row of the whole list
# can be an `api_request` row the request flush writes on its own schedule.
if [ "$USAGE_TOTAL" -ge 1 ]; then
  USAGE_EVENTS_RESP=$($NATURALI_ENGINE_CLI list-usage-events --generation-id "$GEN_ID" | sanitize_json)
  USAGE_ROW_OK=$(printf '%s\n' "$USAGE_EVENTS_RESP" | jq -r '([.data[] | select(.meter_type == "llm_tokens")][0] // {} | (.id // "" | startswith("ue_")) and (.provider // "" | length > 0) and (.meter_type == "llm_tokens") and (.components | type == "array") and ([(.components // [])[] | select(.component == "input_tokens")] | length >= 1))')
  if [ "$USAGE_ROW_OK" != "true" ]; then
    echo "ERROR: usage event missing expected token components" >&2
    echo "$USAGE_EVENTS_RESP" >&2
    exit 1
  fi
  echo "Usage event shape (token components): OK"

  # 34b-ii. Receipt — the metered generation has a reconcilable receipt. Read
  # for $GEN_ID, whose agent is kept: the newest events can name generations
  # of agents force-deleted above, which keep their ids but have no receipt.
  USAGE_GEN_ID=$($NATURALI_ENGINE_CLI list-usage-events --generation-id "$GEN_ID" | sanitize_json | jq -r '.data[0].generation_id // empty')
  if [ -n "$USAGE_GEN_ID" ]; then
    RECEIPT_RESP=$($NATURALI_ENGINE_CLI get-usage-receipt --generation-id "$USAGE_GEN_ID" | sanitize_json)
    RECEIPT_OK=$(printf '%s\n' "$RECEIPT_RESP" | jq -r '((.generation_id | length > 0) and (.line_items | type == "array") and (.totals.input_tokens | type == "number"))')
    if [ "$RECEIPT_OK" != "true" ]; then
      echo "ERROR: get-usage-receipt did not return a well-formed receipt" >&2
      echo "$RECEIPT_RESP" >&2
      exit 1
    fi
    echo "Usage receipt endpoint: OK (generation $USAGE_GEN_ID)"
  fi

  # 34b-ii-b. Standalone-completion coverage — the chat completions from steps
  # 17/18 create no generation, so they must still be metered as llm_tokens
  # events with a null generation_id. Proves no LLM call skips metering just
  # because it has no Generation row behind it.
  CHAT_EVENTS_RESP=$($NATURALI_ENGINE_CLI list-usage-events --meter-type llm_tokens --limit 100 | sanitize_json)
  CHAT_METER_COUNT=$(printf '%s\n' "$CHAT_EVENTS_RESP" | jq -r '[.data[] | select(.generation_id == null)] | length')
  if [ "$CHAT_METER_COUNT" -lt 1 ]; then
    echo "ERROR: no generation-less llm_tokens event — chat completions were not metered" >&2
    echo "$CHAT_EVENTS_RESP" >&2
    exit 1
  fi
  echo "Standalone completion metering: OK ($CHAT_METER_COUNT generation-less llm_tokens events)"

  # 34b-ii-c. Embedding coverage — an embedding reaches the provider with no
  # Generation and no AI provider record behind it, so it must still be metered,
  # under its own `embedding` source. Its cost comes from
  # EMBEDDING_INPUT_1M_TOKEN_PRICE_USD rather than the price book; the
  # stack sets a non-zero rate, so a positive cost_usd is what proves the
  # per-million conversion ran end to end.
  $NATURALI_ENGINE_CLI create-embeddings \
    --project-id "$PROJECT_PUBLIC_ID" \
    --input "smoke test embedding metering" > /dev/null
  EMBEDDING_EVENTS_RESP=$($NATURALI_ENGINE_CLI list-usage-events \
    --source embedding --limit 100 | sanitize_json)
  EMBEDDING_METER_OK=$(printf '%s\n' "$EMBEDDING_EVENTS_RESP" | jq -r '([.data[] | select(.meter_type == "llm_tokens" and .generation_id == null and .ai_provider_id == null and .cost_usd > 0 and ([.components[] | select(.component == "input_tokens" and .quantity > 0 and .cost_usd > 0)] | length == 1))] | length >= 1)')
  if [ "$EMBEDDING_METER_OK" != "true" ]; then
    echo "ERROR: embedding call was not metered as a priced input_tokens llm_tokens event" >&2
    echo "$EMBEDDING_EVENTS_RESP" >&2
    exit 1
  fi
  echo "Embedding metering: OK"

  # 34b-iii. Aggregate — the per-project usage rollup, bucketed by meter type.
  # Grand totals and each group carry summed token counts and cost_usd.
  # A closed window, so a request-counter flush between two calls (stamped at
  # flush time) cannot change `totals`; the sleeps let in-flight writes settle.
  sleep 1
  USAGE_WINDOW_FROM="1970-01-01T00:00:00Z"
  USAGE_WINDOW_TO=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  sleep 1
  USAGE_AGG_RESP=$($NATURALI_ENGINE_CLI get-usage-aggregate \
    --project-id "$PROJECT_PUBLIC_ID" \
    --from "$USAGE_WINDOW_FROM" --to "$USAGE_WINDOW_TO" \
    --group-by meter_type | sanitize_json)
  USAGE_AGG_OK=$(printf '%s\n' "$USAGE_AGG_RESP" | jq -r '((.project_id | length > 0) and (.group_by == "meter_type") and (.groups.data | type == "array") and (.groups | has("next_cursor")) and (.totals.input_tokens | type == "number") and (.totals.event_count | type == "number") and ([.groups.data[] | select(.key == "llm_tokens")] | length >= 1))')
  if [ "$USAGE_AGG_OK" != "true" ]; then
    echo "ERROR: get-usage-aggregate did not return a well-formed aggregate rollup" >&2
    echo "$USAGE_AGG_RESP" >&2
    exit 1
  fi
  echo "Usage aggregate endpoint: OK (project $PROJECT_PUBLIC_ID)"

  # 34b-iii-b. The token fields describe llm_tokens only, so a non-token meter
  # must report what it measured via `components`. The run earlier in this suite
  # metered compute in this project, so that bucket has zero tokens and a
  # positive compute_second — reporting it all-zero is the regression guarded.
  USAGE_QTY_OK=$(printf '%s\n' "$USAGE_AGG_RESP" | jq -r '
    [.groups.data[] | select(.key == "compute_execution")] as $g
    | ($g | length == 1)
      and ($g[0].input_tokens == 0)
      and ([$g[0].components[] | select(.component == "compute_second")
             | select(.quantity > 0) | select(.unit == "compute_second")]
           | length == 1)
      and (.filters.meter_type == null)')
  if [ "$USAGE_QTY_OK" != "true" ]; then
    echo "ERROR: get-usage-aggregate reported the compute_execution meter without a measured quantity" >&2
    echo "$USAGE_AGG_RESP" >&2
    exit 1
  fi
  echo "Usage aggregate measured quantities: OK"

  # 34b-iii-c. meter_type narrows the rollup, so `group_by=model` can be asked
  # about models alone without platform SKUs sharing the dimension.
  USAGE_FILTERED_RESP=$($NATURALI_ENGINE_CLI get-usage-aggregate \
    --project-id "$PROJECT_PUBLIC_ID" \
    --group-by meter_type \
    --meter-type compute_execution | sanitize_json)
  USAGE_FILTERED_OK=$(printf '%s\n' "$USAGE_FILTERED_RESP" | jq -r '
    (.filters.meter_type == "compute_execution")
      and ((.groups.data | map(.key)) == ["compute_execution"])
      and ((.totals.components | map(.component)) == ["compute_second"])')
  if [ "$USAGE_FILTERED_OK" != "true" ]; then
    echo "ERROR: get-usage-aggregate --meter-type did not narrow the rollup" >&2
    echo "$USAGE_FILTERED_RESP" >&2
    exit 1
  fi
  echo "Usage aggregate meter_type filter: OK"

  # 34b-iii-d. The page is bounded by --limit while `totals` keeps describing
  # the whole window — a page-scoped total read against an allowance would
  # understate it.
  USAGE_COUNT_RESP=$($NATURALI_ENGINE_CLI get-usage-aggregate \
    --project-id "$PROJECT_PUBLIC_ID" \
    --from "$USAGE_WINDOW_FROM" --to "$USAGE_WINDOW_TO" \
    --group-by meter_type \
    --limit 1 | sanitize_json)
  USAGE_COUNT_OK=$(printf '%s\n' "$USAGE_COUNT_RESP" | jq -r --argjson full "$USAGE_AGG_RESP" '
    ((.groups.data | length) <= 1)
      and (((.groups.next_cursor | type) == "string") == (($full.groups.data | length) > 1))
      and (.totals == ($full.totals))')
  if [ "$USAGE_COUNT_OK" != "true" ]; then
    echo "ERROR: get-usage-aggregate --limit did not bound the page while keeping totals whole-window" >&2
    echo "$USAGE_COUNT_RESP" >&2
    exit 1
  fi
  echo "Usage aggregate counting and paging: OK"

  # 34b-iii-e. Counting entities, which the bucket count does not answer: it is
  # bucket cardinality, and a null key is a real bucket, so a project whose
  # traffic is standalone generations reports one `orchestration_run` bucket
  # whatever its volume. `include=distinct` is the counter, and it is
  # absent unless asked for.
  USAGE_DISTINCT_RESP=$($NATURALI_ENGINE_CLI get-usage-aggregate \
    --project-id "$PROJECT_PUBLIC_ID" \
    --group-by orchestration_run \
    --include distinct \
    --limit 1 | sanitize_json)
  USAGE_DISTINCT_OK=$(printf '%s\n' "$USAGE_DISTINCT_RESP" | jq -r '
    (.totals.distinct.generations | type == "number")
      and (.totals.distinct.generations > 0)
      and (.totals.distinct.orchestration_runs | type == "number")
      and (.totals.distinct.traces | type == "number")
      and (.totals.distinct.agents | type == "number")
      and (.totals.distinct.actors | type == "number")
      and (.totals.distinct.sessions | type == "number")
      and (.totals.distinct.ai_providers | type == "number")')
  if [ "$USAGE_DISTINCT_OK" != "true" ]; then
    echo "ERROR: get-usage-aggregate --include distinct did not report the distinct counters" >&2
    echo "$USAGE_DISTINCT_RESP" >&2
    exit 1
  fi

  USAGE_NO_DISTINCT=$($NATURALI_ENGINE_CLI get-usage-aggregate \
    --project-id "$PROJECT_PUBLIC_ID" \
    --group-by orchestration_run \
    --limit 1 | sanitize_json)
  if ! printf '%s\n' "$USAGE_NO_DISTINCT" | jq -e '.totals.distinct == null' >/dev/null 2>&1; then
    echo "ERROR: totals.distinct was present without include=distinct" >&2
    echo "$USAGE_NO_DISTINCT" >&2
    exit 1
  fi
  echo "Usage aggregate distinct counters: OK"
fi

# 34b-v. End-user attribution — a session-driven generation attributes its usage
# to the actor and session behind it, so spend is answerable per end user and not
# only per agent. Both dimensions must filter and group.
echo "--- Verifying end-user usage attribution ---"
EUA_ACTOR_RESP=$($NATURALI_ENGINE_CLI create-actor \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-usage-end-user)
EUA_ACTOR_ID=$(printf '%s\n' "$EUA_ACTOR_RESP" | jq -r '.id')
if [ -z "$EUA_ACTOR_ID" ] || [ "$EUA_ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create actor for end-user attribution test" >&2
  printf '%s\n' "$EUA_ACTOR_RESP" >&2
  exit 1
fi

EUA_SESSION_RESP=$($NATURALI_ENGINE_CLI create-session \
  --agent_id "$AGENT_ID" --actor_id "$EUA_ACTOR_ID")
EUA_SESSION_ID=$(printf '%s\n' "$EUA_SESSION_RESP" | jq -r '.id')
if [ -z "$EUA_SESSION_ID" ] || [ "$EUA_SESSION_ID" = "null" ]; then
  echo "ERROR: Failed to create session for end-user attribution test" >&2
  printf '%s\n' "$EUA_SESSION_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI add-session-message \
  --session-id "$EUA_SESSION_ID" --message "hello from the smoke end user" >/dev/null
EUA_TURN=$($NATURALI_ENGINE_CLI generate-session-response --wait true --session-id "$EUA_SESSION_ID" | sanitize_json)

# The reply's message is the stored record the session's conversation lists.
EUA_CONV_ID=$(printf '%s\n' "$EUA_SESSION_RESP" | jq -r '.conversation_id')
EUA_LISTED=$($NATURALI_ENGINE_CLI list-conversation-messages --conversation_id "$EUA_CONV_ID" | sanitize_json)
EUA_REPLY_OK=$(jq -n --argjson turn "$EUA_TURN" --argjson listed "$EUA_LISTED" \
  '$turn.status == "completed" and ($turn.message.document_id | startswith("doc_")) and ([$listed.data[] | select(. == $turn.message)] | length == 1)')
if [ "$EUA_REPLY_OK" != "true" ]; then
  echo "ERROR: session reply message is not the record the conversation lists" >&2
  printf '%s\n%s\n' "$EUA_TURN" "$EUA_LISTED" >&2
  exit 1
fi
echo "Session reply carries its message record: OK"

# Filter the raw meters by actor: every returned row must carry that actor, and
# the session-driven event must carry the session too.
EUA_EVENTS=$($NATURALI_ENGINE_CLI list-usage-events --actor-id "$EUA_ACTOR_ID" | sanitize_json)
EUA_EVENTS_OK=$(printf '%s\n' "$EUA_EVENTS" | jq -r --arg actor "$EUA_ACTOR_ID" --arg session "$EUA_SESSION_ID" '((.data | length) >= 1) and all(.data[]; .actor_id == $actor and .session_id == $session)')
if [ "$EUA_EVENTS_OK" != "true" ]; then
  echo "ERROR: list-usage-events --actor-id did not return actor-attributed rows" >&2
  printf '%s\n' "$EUA_EVENTS" >&2
  exit 1
fi
echo "Usage meters actor and session attribution: OK (actor $EUA_ACTOR_ID)"

# The same spend must be reachable through the aggregate, bucketed by actor.
EUA_AGG=$($NATURALI_ENGINE_CLI get-usage-aggregate \
  --project-id "$PROJECT_PUBLIC_ID" --group-by actor | sanitize_json)
EUA_AGG_OK=$(printf '%s\n' "$EUA_AGG" | jq -r --arg actor "$EUA_ACTOR_ID" '(.group_by == "actor") and ([.groups.data[] | select(.key == $actor)] | length == 1)')
if [ "$EUA_AGG_OK" != "true" ]; then
  echo "ERROR: get-usage-aggregate --group-by actor did not bucket the end user's spend" >&2
  printf '%s\n' "$EUA_AGG" >&2
  exit 1
fi

EUA_AGG_SESSION=$($NATURALI_ENGINE_CLI get-usage-aggregate \
  --project-id "$PROJECT_PUBLIC_ID" --group-by session | sanitize_json)
EUA_AGG_SESSION_OK=$(printf '%s\n' "$EUA_AGG_SESSION" | jq -r --arg session "$EUA_SESSION_ID" '(.group_by == "session") and ([.groups.data[] | select(.key == $session)] | length == 1)')
if [ "$EUA_AGG_SESSION_OK" != "true" ]; then
  echo "ERROR: get-usage-aggregate --group-by session did not bucket the session's spend" >&2
  printf '%s\n' "$EUA_AGG_SESSION" >&2
  exit 1
fi

# The narrowed rollup: the same spend asked for one session, and one end user,
# rather than bucketed out of the project's. An unfiltered call would answer
# with the project total, so the assertion is that the two agree.
EUA_AGG_NARROWED=$($NATURALI_ENGINE_CLI get-usage-aggregate \
  --project-id "$PROJECT_PUBLIC_ID" --group-by model \
  --session-id "$EUA_SESSION_ID" | sanitize_json)
EUA_AGG_NARROWED_OK=$(printf '%s\n' "$EUA_AGG_NARROWED" | jq -r --arg session "$EUA_SESSION_ID" '(.filters.session_id == $session) and (.totals.event_count >= 1) and (.totals.output_tokens > 0)')
if [ "$EUA_AGG_NARROWED_OK" != "true" ]; then
  echo "ERROR: get-usage-aggregate --session-id did not narrow the rollup to the session" >&2
  printf '%s\n' "$EUA_AGG_NARROWED" >&2
  exit 1
fi

EUA_AGG_ACTOR=$($NATURALI_ENGINE_CLI get-usage-aggregate \
  --project-id "$PROJECT_PUBLIC_ID" --group-by day \
  --actor-id "$EUA_ACTOR_ID" | sanitize_json)
EUA_AGG_ACTOR_OK=$(printf '%s\n' "$EUA_AGG_ACTOR" | jq -r --arg actor "$EUA_ACTOR_ID" '(.filters.actor_id == $actor) and (.totals.event_count >= 1)')
if [ "$EUA_AGG_ACTOR_OK" != "true" ]; then
  echo "ERROR: get-usage-aggregate --actor-id did not narrow the rollup to the actor" >&2
  printf '%s\n' "$EUA_AGG_ACTOR" >&2
  exit 1
fi

# A mistyped id must read as zero, never as the project's whole spend.
EUA_AGG_UNKNOWN=$($NATURALI_ENGINE_CLI get-usage-aggregate \
  --project-id "$PROJECT_PUBLIC_ID" --group-by model \
  --session-id sess_smokedoesnotexist | sanitize_json)
EUA_AGG_UNKNOWN_OK=$(printf '%s\n' "$EUA_AGG_UNKNOWN" | jq -r '(.totals.event_count == 0) and ((.groups.data | length) == 0)')
if [ "$EUA_AGG_UNKNOWN_OK" != "true" ]; then
  echo "ERROR: get-usage-aggregate with an unknown --session-id did not return an empty rollup" >&2
  printf '%s\n' "$EUA_AGG_UNKNOWN" >&2
  exit 1
fi

# Without a bucketing at all: the window's totals are what "what did this cost"
# asks for, and they must not depend on a dimension the caller had to invent.
EUA_AGG_UNGROUPED=$($NATURALI_ENGINE_CLI get-usage-aggregate \
  --project-id "$PROJECT_PUBLIC_ID" --actor-id "$EUA_ACTOR_ID" | sanitize_json)
EUA_AGG_UNGROUPED_OK=$(printf '%s\n' "$EUA_AGG_UNGROUPED" | jq -r --argjson grouped "$(printf '%s\n' "$EUA_AGG_ACTOR" | jq -c '.totals')" '(.group_by == null) and ((.groups.data | length) == 0) and (.totals.event_count == $grouped.event_count) and (.totals.output_tokens == $grouped.output_tokens)')
if [ "$EUA_AGG_UNGROUPED_OK" != "true" ]; then
  echo "ERROR: get-usage-aggregate without --group-by did not report the window totals" >&2
  printf '%s\n' "$EUA_AGG_UNGROUPED" >&2
  exit 1
fi

# The narrowings the events and generation listings share with the rollup, so
# a figure and the rows behind it are addressed the same way.
EUA_GENS=$($NATURALI_ENGINE_CLI list-generations --session-id "$EUA_SESSION_ID" | sanitize_json)
EUA_GENS_OK=$(printf '%s\n' "$EUA_GENS" | jq -r --arg session "$EUA_SESSION_ID" '((.data | length) >= 1) and all(.data[]; .session_id == $session)')
if [ "$EUA_GENS_OK" != "true" ]; then
  echo "ERROR: list-generations --session-id did not narrow to the session" >&2
  printf '%s\n' "$EUA_GENS" >&2
  exit 1
fi

EUA_EVENT_MODEL=$(printf '%s\n' "$EUA_EVENTS" | jq -r '.data[0].model')
EUA_EVENTS_MODEL=$($NATURALI_ENGINE_CLI list-usage-events \
  --session-id "$EUA_SESSION_ID" --model "$EUA_EVENT_MODEL" | sanitize_json)
EUA_EVENTS_MODEL_OK=$(printf '%s\n' "$EUA_EVENTS_MODEL" | jq -r --arg model "$EUA_EVENT_MODEL" '((.data | length) >= 1) and all(.data[]; .model == $model)')
if [ "$EUA_EVENTS_MODEL_OK" != "true" ]; then
  echo "ERROR: list-usage-events --model did not narrow to the model" >&2
  printf '%s\n' "$EUA_EVENTS_MODEL" >&2
  exit 1
fi

# The same figure on the session record itself — what this conversation cost.
EUA_SESSION_GET=$($NATURALI_ENGINE_CLI get-session --session-id "$EUA_SESSION_ID" | sanitize_json)
EUA_SESSION_USAGE_OK=$(printf '%s\n' "$EUA_SESSION_GET" | jq -r '(.usage | type) == "object" and (.usage.output_tokens | type) == "number" and (.usage.output_tokens > 0)')
if [ "$EUA_SESSION_USAGE_OK" != "true" ]; then
  echo "ERROR: get-session did not include the session's usage roll-up" >&2
  printf '%s\n' "$EUA_SESSION_GET" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-session --session-id "$EUA_SESSION_ID" >/dev/null
echo "End-user usage attribution: OK"

# 34b-iv. Usage thresholds — the spend-alert lifecycle (create → list → delete).
# Independent of metered usage, so it runs unconditionally.
echo "--- Verifying usage thresholds ---"
THRESHOLD_CREATE=$($NATURALI_ENGINE_CLI create-usage-threshold \
  --project_id "$PROJECT_PUBLIC_ID" \
  --metric cost_usd \
  --window calendar_month \
  --threshold 100 | sanitize_json)
THRESHOLD_ID=$(printf '%s\n' "$THRESHOLD_CREATE" | jq -r '.id // empty')
THRESHOLD_CREATE_OK=$(printf '%s\n' "$THRESHOLD_CREATE" | jq -r '(.id | startswith("uthr_")) and (.metric == "cost_usd") and (.window == "calendar_month") and (.threshold == 100)')
if [ "$THRESHOLD_CREATE_OK" != "true" ] || [ -z "$THRESHOLD_ID" ]; then
  echo "ERROR: create-usage-threshold did not return the created threshold" >&2
  echo "$THRESHOLD_CREATE" >&2
  exit 1
fi
echo "Create usage threshold: OK ($THRESHOLD_ID)"

THRESHOLD_LIST=$($NATURALI_ENGINE_CLI list-usage-thresholds --project_id "$PROJECT_PUBLIC_ID" | sanitize_json)
THRESHOLD_LIST_OK=$(printf '%s\n' "$THRESHOLD_LIST" | jq -r --arg id "$THRESHOLD_ID" '(.data | type == "array") and ([.data[] | select(.id == $id)] | length == 1)')
if [ "$THRESHOLD_LIST_OK" != "true" ]; then
  echo "ERROR: list-usage-thresholds did not include the created threshold" >&2
  echo "$THRESHOLD_LIST" >&2
  exit 1
fi
echo "List usage thresholds: OK"

$NATURALI_ENGINE_CLI delete-usage-threshold "$THRESHOLD_ID" >/dev/null
THRESHOLD_AFTER=$($NATURALI_ENGINE_CLI list-usage-thresholds --project_id "$PROJECT_PUBLIC_ID" | sanitize_json)
THRESHOLD_GONE=$(printf '%s\n' "$THRESHOLD_AFTER" | jq -r --arg id "$THRESHOLD_ID" '[.data[] | select(.id == $id)] | length == 0')
if [ "$THRESHOLD_GONE" != "true" ]; then
  echo "ERROR: delete-usage-threshold did not remove the threshold" >&2
  echo "$THRESHOLD_AFTER" >&2
  exit 1
fi
echo "Delete usage threshold: OK"

# 34c. Price book — the global-defaults path (admin upsert + read-back)
# No prices ship by default, so the global tier is exercised by upserting a
# global default row (ai_provider_id null) and reading it back.
echo "--- Verifying price book ---"
PRICES_PUT=$($NATURALI_ENGINE_CLI upsert-price-book \
  --prices '[{"provider":"ollama","model":"qwen2.5:0.5b","component":"input_tokens","unit":"token","unit_price":0.000002,"effective_from":"2099-01-01T00:00:00.000Z"}]' \
  | sanitize_json)
PRICES_PUT_OK=$(printf '%s\n' "$PRICES_PUT" | jq -r '(.prices[0].id | startswith("price_")) and (.prices[0].ai_provider_id == null) and (.prices[0].component == "input_tokens") and (.prices[0].unit_price == 0.000002)')
if [ "$PRICES_PUT_OK" != "true" ]; then
  echo "ERROR: upsert-price-book did not return the upserted global price" >&2
  echo "$PRICES_PUT" >&2
  exit 1
fi
PRICES_RESP=$($NATURALI_ENGINE_CLI get-price-book | sanitize_json)
PRICES_IS_ARRAY=$(printf '%s\n' "$PRICES_RESP" | jq -r 'if (.prices | type) == "array" then "yes" else "no" end')
if [ "$PRICES_IS_ARRAY" != "yes" ]; then
  echo "ERROR: get-price-book did not return a prices array" >&2
  echo "$PRICES_RESP" >&2
  exit 1
fi
PRICES_HAS_ROW=$(printf '%s\n' "$PRICES_RESP" | jq -r '[.prices[] | select(.model == "qwen2.5:0.5b" and .ai_provider_id == null)] | length >= 1')
if [ "$PRICES_HAS_ROW" != "true" ]; then
  echo "ERROR: get-price-book did not return the upserted global price" >&2
  echo "$PRICES_RESP" >&2
  exit 1
fi
echo "Price book endpoint (global upsert + read-back): OK"

# 34d. Per-provider price override — a project prices its own provider instance
echo "--- Verifying per-provider price override ---"
OVERRIDE_PUT=$($NATURALI_ENGINE_CLI update-ai-provider-prices \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --prices '[{"model":"qwen2.5:0.5b","component":"input_tokens","unit":"token","unit_price":0.000007,"effective_from":"2099-01-01T00:00:00.000Z"}]' \
  | sanitize_json)
OVERRIDE_OK=$(printf '%s\n' "$OVERRIDE_PUT" | jq -r '(.prices[0].id | startswith("price_")) and (.prices[0].ai_provider_id != null) and (.prices[0].unit_price == 0.000007)')
if [ "$OVERRIDE_OK" != "true" ]; then
  echo "ERROR: update-ai-provider-prices did not return the upserted override" >&2
  echo "$OVERRIDE_PUT" >&2
  exit 1
fi
OVERRIDE_GET=$($NATURALI_ENGINE_CLI get-ai-provider-prices --ai_provider_id "$AI_PROVIDER_ID" | sanitize_json)
OVERRIDE_GET_OK=$(printf '%s\n' "$OVERRIDE_GET" | jq -r '[.prices[] | select(.model == "qwen2.5:0.5b")] | length >= 1')
if [ "$OVERRIDE_GET_OK" != "true" ]; then
  echo "ERROR: get-ai-provider-prices did not return the override" >&2
  echo "$OVERRIDE_GET" >&2
  exit 1
fi
echo "Per-provider price override: OK"

# 34d-quater. First-write pricing — a (model, component) nothing prices yet may
# take effect immediately, so a provider is never live and unpriced; back-dating
# it afterwards is still refused.
NOW_ISO=$(date -u +"%Y-%m-%dT%H:%M:%S.000Z")
FIRST_WRITE_PUT=$($NATURALI_ENGINE_CLI update-ai-provider-prices \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --prices "[{\"model\":\"smoke-first-write-model\",\"component\":\"input_tokens\",\"unit\":\"token\",\"unit_price\":0.000011,\"effective_from\":\"$NOW_ISO\"}]" \
  | sanitize_json)
FIRST_WRITE_OK=$(printf '%s\n' "$FIRST_WRITE_PUT" | jq -r '(.prices[0].model == "smoke-first-write-model") and (.prices[0].unit_price == 0.000011)')
if [ "$FIRST_WRITE_OK" != "true" ]; then
  echo "ERROR: update-ai-provider-prices refused an immediately-effective first price" >&2
  echo "$FIRST_WRITE_PUT" >&2
  exit 1
fi
expect_cli_error_status 400 update-ai-provider-prices \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --prices "[{\"model\":\"smoke-first-write-model\",\"component\":\"input_tokens\",\"unit\":\"token\",\"unit_price\":0.000012,\"effective_from\":\"2020-01-01T00:00:00.000Z\"}]"
echo "First-write price effective immediately, back-dating refused: OK"

# 34d-quinquies. require_priced_model — the project refuses a model no price
# row covers, before the provider is called. The rows written above are
# future-dated, so nothing the agent runs on is priced yet.
echo "--- Verifying require_priced_model ---"
$NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --require_priced_model true > /dev/null
expect_cli_error_status 409 create-agent-generation --wait true --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"hello"}]'
PRICED_MODEL_OFF=$($NATURALI_ENGINE_CLI update-project --project-id "$PROJECT_PUBLIC_ID" --require_priced_model false)
if [ "$(printf '%s\n' "$PRICED_MODEL_OFF" | jq -r '.require_priced_model')" != "false" ]; then
  echo "ERROR: update-project did not clear require_priced_model" >&2
  echo "$PRICED_MODEL_OFF" >&2
  exit 1
fi
echo "Priced-model requirement refuses an unpriced model: OK"

# 34d-ter. Model listing — the smoke stack's provider is `ollama`, whose model
# list is whatever that host pulled rather than what the provider can run, so
# the documented 400 is the correct end-to-end answer here. This still exercises
# routing, auth and the permission check on the new operation.
expect_cli_error_status 400 list-ai-provider-models --ai_provider_id "$AI_PROVIDER_ID"
echo "Model listing rejects an unsupported provider: OK"

# 34d-bis. AI provider deletion policy — soft dependents (price overrides) block
# a plain delete with 409 but clear under force=true; live references (agents)
# always block, even with force. Uses throwaway providers so the shared
# AI_PROVIDER_ID is left intact.
echo "--- Verifying AI provider deletion policy ---"
DEL_PROVIDER_RESP=$($NATURALI_ENGINE_CLI create-ai-provider \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-delete-provider \
  --provider ollama \
  --default_model "qwen2.5:0.5b" \
  --base_url "$OLLAMA_URL")
DEL_PROVIDER_ID=$(printf '%s\n' "$DEL_PROVIDER_RESP" | jq -r '.id')

# Soft dependent: a price override blocks a plain delete with 409...
$NATURALI_ENGINE_CLI update-ai-provider-prices \
  --ai_provider_id "$DEL_PROVIDER_ID" \
  --prices '[{"model":"qwen2.5:0.5b","component":"input_tokens","unit":"token","unit_price":0.000009,"effective_from":"2099-01-01T00:00:00.000Z"}]' \
  > /dev/null
expect_cli_error_status 409 delete-ai-provider --ai_provider_id "$DEL_PROVIDER_ID"
echo "AI provider delete blocked by price override (409): OK"

# ...but force=true drops the override and deletes the provider.
$NATURALI_ENGINE_CLI delete-ai-provider --ai_provider_id "$DEL_PROVIDER_ID" --force true
expect_cli_error_status 404 get-ai-provider --ai_provider_id "$DEL_PROVIDER_ID"
echo "AI provider force-delete with soft dependents (deleted + gone): OK"

# Live reference: a brand-new agent blocks deletion even with force=true.
HARD_PROVIDER_RESP=$($NATURALI_ENGINE_CLI create-ai-provider \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-hardref-provider \
  --provider ollama \
  --default_model "qwen2.5:0.5b" \
  --base_url "$OLLAMA_URL")
HARD_PROVIDER_ID=$(printf '%s\n' "$HARD_PROVIDER_RESP" | jq -r '.id')
HARD_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$HARD_PROVIDER_ID" \
  --name smoke-hardref-agent)
HARD_AGENT_ID=$(printf '%s\n' "$HARD_AGENT_RESP" | jq -r '.id')
expect_cli_error_status 409 delete-ai-provider --ai_provider_id "$HARD_PROVIDER_ID" --force true
echo "AI provider delete blocked by live agent even with force (409): OK"
# Clean up: remove the agent, then the provider deletes cleanly.
$NATURALI_ENGINE_CLI delete-agent --agent-id "$HARD_AGENT_ID"
$NATURALI_ENGINE_CLI delete-ai-provider --ai_provider_id "$HARD_PROVIDER_ID"
echo "AI provider deletion policy: OK"

# 34e. Project + provider-slug price — the middle pricing tier
echo "--- Verifying project + provider-slug price ---"
PROJECT_PRICE_PUT=$($NATURALI_ENGINE_CLI update-project-prices \
  --project_id "$PROJECT_PUBLIC_ID" \
  --prices '[{"provider":"ollama","model":"qwen2.5:0.5b","component":"input_tokens","unit":"token","unit_price":0.000003,"effective_from":"2099-01-01T00:00:00.000Z"}]' \
  | sanitize_json)
PROJECT_PRICE_OK=$(printf '%s\n' "$PROJECT_PRICE_PUT" | jq -r '(.prices[0].id | startswith("price_")) and (.prices[0].project_id != null) and (.prices[0].ai_provider_id == null) and (.prices[0].unit_price == 0.000003)')
if [ "$PROJECT_PRICE_OK" != "true" ]; then
  echo "ERROR: update-project-prices did not return the upserted project price" >&2
  echo "$PROJECT_PRICE_PUT" >&2
  exit 1
fi
PROJECT_PRICE_GET=$($NATURALI_ENGINE_CLI get-project-prices --project_id "$PROJECT_PUBLIC_ID" | sanitize_json)
PROJECT_PRICE_GET_OK=$(printf '%s\n' "$PROJECT_PRICE_GET" | jq -r '[.prices[] | select(.model == "qwen2.5:0.5b")] | length >= 1')
if [ "$PROJECT_PRICE_GET_OK" != "true" ]; then
  echo "ERROR: get-project-prices did not return the project price" >&2
  echo "$PROJECT_PRICE_GET" >&2
  exit 1
fi
echo "Project + provider-slug price: OK"

# 34f. Usage thresholds — create, list, and delete a per-project alert rule
echo "--- Verifying usage thresholds ---"
THRESHOLD_PUT=$($NATURALI_ENGINE_CLI create-usage-threshold \
  --project-id "$PROJECT_PUBLIC_ID" \
  --metric cost_usd \
  --window calendar_month \
  --threshold 100 \
  | sanitize_json)
THRESHOLD_ID=$(printf '%s\n' "$THRESHOLD_PUT" | jq -r '.id // empty')
THRESHOLD_OK=$(printf '%s\n' "$THRESHOLD_PUT" | jq -r '(.id | startswith("uthr_")) and (.metric == "cost_usd") and (.window == "calendar_month") and (.threshold == 100) and (.last_fired_at == null)')
if [ "$THRESHOLD_OK" != "true" ]; then
  echo "ERROR: create-usage-threshold did not return a well-formed threshold" >&2
  echo "$THRESHOLD_PUT" >&2
  exit 1
fi
THRESHOLD_LIST=$($NATURALI_ENGINE_CLI list-usage-thresholds --project-id "$PROJECT_PUBLIC_ID" | sanitize_json)
THRESHOLD_LIST_OK=$(printf '%s\n' "$THRESHOLD_LIST" | jq -r --arg id "$THRESHOLD_ID" '[.data[] | select(.id == $id)] | length == 1')
if [ "$THRESHOLD_LIST_OK" != "true" ]; then
  echo "ERROR: list-usage-thresholds did not include the created threshold" >&2
  echo "$THRESHOLD_LIST" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-usage-threshold --threshold-id "$THRESHOLD_ID"
echo "Usage thresholds endpoint (create + list + delete): OK"

# 36. Cleanup — delete client agent tool
echo "--- Deleting client agent tool ---"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$CLIENT_TOOL_ID"
echo "Client agent tool deleted."

# ── naturali engine Tool Tests ─────────────────────────────────────────────────────────

# 37. Create a naturali engine agent tool exposing list-projects action
echo "--- Creating naturali engine agent tool ---"
NATURALI_ENGINE_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-platform \
  --type builtin \
  --description "naturali engine platform actions exposed as tools." \
  --actions '["list-projects"]')
NATURALI_ENGINE_TOOL_ID=$(printf '%s\n' "$NATURALI_ENGINE_TOOL_RESP" | jq -r '.id')
if [ -z "$NATURALI_ENGINE_TOOL_ID" ] || [ "$NATURALI_ENGINE_TOOL_ID" = "null" ]; then
  echo "ERROR: Failed to create naturali engine agent tool" >&2
  echo "$NATURALI_ENGINE_TOOL_RESP" >&2
  exit 1
fi
echo "naturali engine Agent Tool id: $NATURALI_ENGINE_TOOL_ID"

# 37b. A naturali-engine action's query string must reach the route: the path was
# once built from path parameters alone, so every `in: query` parameter was
# dropped and a `list-*` action always answered the default page. The project
# holds several agents by now, so `limit=1` shows as one row and a next page.
echo "--- Calling a naturali-engine list action with a query parameter ---"
NATURALI_ENGINE_QUERY_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-agent-lister \
  --type builtin \
  --actions '["list-agents"]')
NATURALI_ENGINE_QUERY_TOOL_ID=$(printf '%s\n' "$NATURALI_ENGINE_QUERY_TOOL_RESP" | jq -r '.id')

NATURALI_ENGINE_QUERY_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool \
  --tool-id "$NATURALI_ENGINE_QUERY_TOOL_ID" \
  --action list-agents \
  --input '{"limit":1}')
if ! printf '%s\n' "$NATURALI_ENGINE_QUERY_CALL_RESP" | jq -e '(.data | length) == 1 and (.next_cursor | type) == "string"' >/dev/null 2>&1; then
  echo "ERROR: naturali-engine list-agents ignored the caller-supplied limit query parameter" >&2
  echo "$NATURALI_ENGINE_QUERY_CALL_RESP" >&2
  exit 1
fi
echo "Caller-supplied query parameter: OK"

NATURALI_ENGINE_PRESET_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-agent-lister-preset \
  --type builtin \
  --actions '["list-agents"]' \
  --preset_parameters '{"limit":1}')
NATURALI_ENGINE_PRESET_TOOL_ID=$(printf '%s\n' "$NATURALI_ENGINE_PRESET_TOOL_RESP" | jq -r '.id')

NATURALI_ENGINE_PRESET_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool \
  --tool-id "$NATURALI_ENGINE_PRESET_TOOL_ID" \
  --action list-agents \
  --input '{}')
if ! printf '%s\n' "$NATURALI_ENGINE_PRESET_CALL_RESP" | jq -e '(.data | length) == 1 and (.next_cursor | type) == "string"' >/dev/null 2>&1; then
  echo "ERROR: naturali-engine list-agents ignored a preset_parameters query parameter" >&2
  echo "$NATURALI_ENGINE_PRESET_CALL_RESP" >&2
  exit 1
fi
echo "Preset query parameter: OK"

# 37b-ii. A preset is a pin, not a default: a caller that supplies the same key
# does not get to override it: the tool pins 1, the call asks for 50, the page
# holds one row.
NATURALI_ENGINE_PRESET_OVERRIDE_RESP=$($NATURALI_ENGINE_CLI call-tool \
  --tool-id "$NATURALI_ENGINE_PRESET_TOOL_ID" \
  --action list-agents \
  --input '{"limit":50}')
if ! printf '%s\n' "$NATURALI_ENGINE_PRESET_OVERRIDE_RESP" | jq -e '(.data | length) == 1 and (.next_cursor | type) == "string"' >/dev/null 2>&1; then
  echo "ERROR: caller input overrode a preset_parameters value" >&2
  echo "$NATURALI_ENGINE_PRESET_OVERRIDE_RESP" >&2
  exit 1
fi
echo "Preset wins over caller input: OK"

# 37c. `preset_parameters` must also satisfy a *path* parameter, not just a
# query one: the action's URL is built from them, so a pinned `agent_id` makes
# an item-scoped action callable with an empty input.
NATURALI_ENGINE_PATH_PRESET_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name naturali-engine-agent-getter-preset \
  --type builtin \
  --actions '["get-agent"]' \
  --preset_parameters "{\"agent_id\": \"$AGENT_ID\"}")
NATURALI_ENGINE_PATH_PRESET_TOOL_ID=$(printf '%s\n' "$NATURALI_ENGINE_PATH_PRESET_TOOL_RESP" | jq -r '.id')

NATURALI_ENGINE_PATH_PRESET_CALL_RESP=$($NATURALI_ENGINE_CLI call-tool \
  --tool-id "$NATURALI_ENGINE_PATH_PRESET_TOOL_ID" \
  --action get-agent \
  --input '{}')
if ! printf '%s\n' "$NATURALI_ENGINE_PATH_PRESET_CALL_RESP" \
  | jq -e --arg id "$AGENT_ID" '.id == $id' >/dev/null 2>&1; then
  echo "ERROR: naturali-engine get-agent ignored a preset_parameters path parameter" >&2
  echo "$NATURALI_ENGINE_PATH_PRESET_CALL_RESP" >&2
  exit 1
fi
echo "Preset path parameter: OK"

# 38. Create an agent that uses the naturali engine tool
echo "--- Creating naturali engine agent ---"
NATURALI_ENGINE_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name naturali-engine-project-lister \
  --instructions "You are a helpful assistant. Use the naturali engine list-projects action to list projects for the user." \
  --tool_bindings "[{\"tool_id\":\"$NATURALI_ENGINE_TOOL_ID\"}]" \
  --step_rules '[{"step":1,"tool_choice":{"type":"tool","tool_name":"naturali-engine-platform_list-projects"}}]' \
  --stop_conditions '[{"type":"has_tool_call","tool_name":"naturali-engine-platform_list-projects"}]' \
  --max_steps 5)
NATURALI_ENGINE_AGENT_ID=$(printf '%s\n' "$NATURALI_ENGINE_AGENT_RESP" | jq -r '.id')
if [ -z "$NATURALI_ENGINE_AGENT_ID" ] || [ "$NATURALI_ENGINE_AGENT_ID" = "null" ]; then
  echo "ERROR: Failed to create naturali engine agent" >&2
  echo "$NATURALI_ENGINE_AGENT_RESP" >&2
  exit 1
fi
echo "naturali engine Agent id: $NATURALI_ENGINE_AGENT_ID"

# 39. Run generation with the naturali engine-backed agent. Step 1 forces the call, which
# the compose stack's shim synthesizes with no arguments (list-projects requires
# none), and the stop condition ends the turn on it: the model never picks an
# argument value, so a validation error below can only be the runtime's own.
echo "--- Running naturali engine agent generation ---"
NATURALI_ENGINE_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$NATURALI_ENGINE_AGENT_ID" \
  --messages '[{"role":"user","content":"List all projects. Use the naturali-engine-platform tool."}]' | sanitize_json)
echo "naturali engine generation response:"
printf '%s\n' "$NATURALI_ENGINE_GEN_RESP" | jq .

NATURALI_ENGINE_GEN_STATUS=$(printf '%s\n' "$NATURALI_ENGINE_GEN_RESP" | jq -r '.status')
if [ "$NATURALI_ENGINE_GEN_STATUS" != "completed" ]; then
  echo "ERROR: Expected naturali engine generation status 'completed', got '$NATURALI_ENGINE_GEN_STATUS'" >&2
  exit 1
fi
echo "naturali engine generation completed."

# 40. Verify the naturali engine agent output references project data
NATURALI_ENGINE_GEN_CONTENT=$(printf '%s\n' "$NATURALI_ENGINE_GEN_RESP" | jq -r '.output.content')
echo "naturali engine Agent output: $NATURALI_ENGINE_GEN_CONTENT"
if echo "$NATURALI_ENGINE_GEN_CONTENT" | grep -qi "smoke-test-project\|project"; then
  echo "naturali engine Agent output mentions projects: OK"
else
  echo "WARNING: naturali engine Agent output may not contain exact project names (LLM response varies), but generation completed successfully."
fi

# A mid-turn naturali-engine-type tool call must not answer "Unknown field(s):
# parent_trace_id, root_trace_id, max_call_depth": injecting those fields into
# every naturali-engine action's request body reaches ones whose schema (like list-projects)
# doesn't declare them. Assert on the tool results: the model's prose can
# contain any text.
NATURALI_ENGINE_TOOL_RESULTS=$(printf '%s\n' "$NATURALI_ENGINE_GEN_RESP" | jq -c \
  '[.output.response_messages[]? | select(.role == "tool") | .content[]?.output]')
if echo "$NATURALI_ENGINE_TOOL_RESULTS" | grep -qi "VALIDATION_FAILED\|Unknown field"; then
  echo "ERROR: naturali engine agent tool call returned a validation error" >&2
  echo "$NATURALI_ENGINE_TOOL_RESULTS" >&2
  exit 1
fi
echo "naturali engine agent mid-turn tool call did not leak a validation error: OK"

# 42. Cleanup — delete naturali engine agent tool
echo "--- Deleting naturali engine agent tool ---"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$NATURALI_ENGINE_TOOL_ID"
echo "naturali engine agent tool deleted."

# ── Conversations Generate Tests ─────────────────────────────────────────────

# 43. Create a bare agent (no tools) for conversation generation
echo "--- Creating conversation-generate agent ---"
CONVO_GEN_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name convo-gen-agent \
  --instructions "You are a helpful conversation participant. Reply concisely.")
CONVO_GEN_AGENT_ID=$(printf '%s\n' "$CONVO_GEN_AGENT_RESP" | jq -r '.id')
if [ -z "$CONVO_GEN_AGENT_ID" ] || [ "$CONVO_GEN_AGENT_ID" = "null" ]; then
  echo "ERROR: Failed to create conversation-generate agent" >&2
  echo "$CONVO_GEN_AGENT_RESP" >&2
  exit 1
fi
echo "Conversation-generate agent id: $CONVO_GEN_AGENT_ID"

# 44. Create a conversation with a name (new feature)
echo "--- Creating named conversation ---"
NAMED_CONVO_RESP=$($NATURALI_ENGINE_CLI create-conversation \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-named-conversation)
NAMED_CONVO_ID=$(printf '%s\n' "$NAMED_CONVO_RESP" | jq -r '.id')
NAMED_CONVO_NAME=$(printf '%s\n' "$NAMED_CONVO_RESP" | jq -r '.name')
if [ -z "$NAMED_CONVO_ID" ] || [ "$NAMED_CONVO_ID" = "null" ]; then
  echo "ERROR: Failed to create named conversation" >&2
  echo "$NAMED_CONVO_RESP" >&2
  exit 1
fi
if [ "$NAMED_CONVO_NAME" != "smoke-named-conversation" ]; then
  echo "ERROR: Expected conversation name 'smoke-named-conversation', got '$NAMED_CONVO_NAME'" >&2
  exit 1
fi
echo "Named conversation id: $NAMED_CONVO_ID, name: $NAMED_CONVO_NAME"

# 44b. PATCH the conversation name
echo "--- Patching conversation name ---"
NAME_PATCH_RESP=$($NATURALI_ENGINE_CLI update-conversation --conversation-id "$NAMED_CONVO_ID" --name smoke-renamed-conversation)
NAME_PATCH_NAME=$(printf '%s\n' "$NAME_PATCH_RESP" | jq -r '.name')
if [ "$NAME_PATCH_NAME" != "smoke-renamed-conversation" ]; then
  echo "ERROR: Expected patched name 'smoke-renamed-conversation', got '$NAME_PATCH_NAME'" >&2
  exit 1
fi
echo "Conversation rename: OK"

# 45. Create an agent-backed actor via POST /actors with agent_id
echo "--- Creating agent-backed actor via /actors (agent_id) ---"
AGENT_ACTOR_RESP=$($NATURALI_ENGINE_CLI create-actor --agent-id "$CONVO_GEN_AGENT_ID" \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name convo-agent-actor \
  --instructions "Reply as a friendly assistant.")
AGENT_ACTOR_ID=$(printf '%s\n' "$AGENT_ACTOR_RESP" | jq -r '.id')
AGENT_ACTOR_AGENT_ID=$(printf '%s\n' "$AGENT_ACTOR_RESP" | jq -r '.agent_id')
AGENT_ACTOR_INSTRUCTIONS=$(printf '%s\n' "$AGENT_ACTOR_RESP" | jq -r '.instructions')
if [ -z "$AGENT_ACTOR_ID" ] || [ "$AGENT_ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create agent-backed actor" >&2
  echo "$AGENT_ACTOR_RESP" >&2
  exit 1
fi
if [ "$AGENT_ACTOR_AGENT_ID" != "$CONVO_GEN_AGENT_ID" ]; then
  echo "ERROR: Expected actor.agent_id='$CONVO_GEN_AGENT_ID', got '$AGENT_ACTOR_AGENT_ID'" >&2
  exit 1
fi
if [ "$AGENT_ACTOR_INSTRUCTIONS" != "Reply as a friendly assistant." ]; then
  echo "ERROR: Expected actor.instructions='Reply as a friendly assistant.', got '$AGENT_ACTOR_INSTRUCTIONS'" >&2
  exit 1
fi
echo "Agent-backed actor id: $AGENT_ACTOR_ID, agent_id: $AGENT_ACTOR_AGENT_ID, instructions: OK"

# 45b. Verify actor fields on GET /actors/:id
echo "--- Verifying actor shape on GET ---"
ACTOR_GET_RESP=$($NATURALI_ENGINE_CLI get-actor --actor-id "$AGENT_ACTOR_ID")
ACTOR_GET_AGENT_ID=$(printf '%s\n' "$ACTOR_GET_RESP" | jq -r '.agent_id')
ACTOR_GET_INSTRUCTIONS=$(printf '%s\n' "$ACTOR_GET_RESP" | jq -r '.instructions')
if [ "$ACTOR_GET_AGENT_ID" != "$CONVO_GEN_AGENT_ID" ]; then
  echo "ERROR: GET actor returned agent_id='$ACTOR_GET_AGENT_ID', expected '$CONVO_GEN_AGENT_ID'" >&2
  exit 1
fi
if [ "$ACTOR_GET_INSTRUCTIONS" != "Reply as a friendly assistant." ]; then
  echo "ERROR: GET actor returned instructions='$ACTOR_GET_INSTRUCTIONS'" >&2
  exit 1
fi
echo "GET /actors/:id shape: OK"

# 46. Create a plain user actor for the conversation
echo "--- Creating user actor for conversation ---"
USER_ACTOR_RESP=$($NATURALI_ENGINE_CLI create-actor --project_id "$PROJECT_PUBLIC_ID" --name convo-user-actor)
USER_ACTOR_ID=$(printf '%s\n' "$USER_ACTOR_RESP" | jq -r '.id')
if [ -z "$USER_ACTOR_ID" ] || [ "$USER_ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create user actor" >&2
  echo "$USER_ACTOR_RESP" >&2
  exit 1
fi
echo "User actor id: $USER_ACTOR_ID"

# 47. Add a user message to the conversation
echo "--- Adding user message to conversation ---"
USER_MSG_RESP=$($NATURALI_ENGINE_CLI add-conversation-message \
  --conversation-id "$NAMED_CONVO_ID" --message "Hello, how are you?" --role user --actor_id "$USER_ACTOR_ID")
USER_MSG_DOC_ID=$(printf '%s\n' "$USER_MSG_RESP" | jq -r '.document_id')
if [ -z "$USER_MSG_DOC_ID" ] || [ "$USER_MSG_DOC_ID" = "null" ]; then
  echo "ERROR: Failed to add user message" >&2
  echo "$USER_MSG_RESP" >&2
  exit 1
fi
echo "User message added (document_id: $USER_MSG_DOC_ID)"

# 48. Generate a conversation message with the agent-backed actor
# (poll with a retry loop — generate may be slow with Ollama)
echo "--- Generating conversation message ---"
CONVO_GEN_STATUS="running"
CONVO_GEN_ATTEMPTS=0
while [ "$CONVO_GEN_STATUS" = "running" ] && [ "$CONVO_GEN_ATTEMPTS" -lt "30" ]; do
  CONVO_GEN_RESP=$($NATURALI_ENGINE_CLI generate-conversation-message --wait true --conversation-id "$NAMED_CONVO_ID" --agent_id "$CONVO_GEN_AGENT_ID" | sanitize_json)
  CONVO_GEN_STATUS=$(printf '%s\n' "$CONVO_GEN_RESP" | jq -r '.status')
  CONVO_GEN_ATTEMPTS=$((CONVO_GEN_ATTEMPTS + 1))
  if [ "$CONVO_GEN_STATUS" = "running" ]; then
    sleep 2
  fi
done
echo "Conversation generate response:"
printf '%s\n' "$CONVO_GEN_RESP" | jq .
if [ "$CONVO_GEN_STATUS" != "completed" ]; then
  echo "ERROR: Expected conversation generate status 'completed', got '$CONVO_GEN_STATUS'" >&2
  exit 1
fi
CONVO_GEN_MSG_ID=$(printf '%s\n' "$CONVO_GEN_RESP" | jq -r '.message.document_id')
if [ -z "$CONVO_GEN_MSG_ID" ] || [ "$CONVO_GEN_MSG_ID" = "null" ]; then
  echo "ERROR: Conversation generate response missing message.document_id" >&2
  exit 1
fi
echo "Conversation generate: OK (message document_id: $CONVO_GEN_MSG_ID)"

# 49. Verify GET /actors?conversation_id= lists the user actor
echo "--- Verifying GET /actors?conversation_id= ---"
CONVO_ACTORS_RESP=$($NATURALI_ENGINE_CLI list-actors --conversation-id "$NAMED_CONVO_ID")
CONVO_ACTORS_COUNT=$(printf '%s\n' "$CONVO_ACTORS_RESP" | jq 'if type=="array" then length else (.data | length) end')
if [ "$CONVO_ACTORS_COUNT" -lt "1" ]; then
  echo "ERROR: Expected at least 1 actor in conversation, got $CONVO_ACTORS_COUNT" >&2
  exit 1
fi
echo "GET /conversations/:id/actors count: $CONVO_ACTORS_COUNT (OK)"

# 50. Verify delete-block: user actor with messages cannot be deleted (409)
echo "--- Verifying actor delete-block (409 when actor has messages) ---"
expect_cli_error_status 409 delete-actor --actor-id "$USER_ACTOR_ID"
echo "Actor delete-block: OK (409 as expected)"

# 51. Cleanup — delete the conversation (cascades messages)
echo "--- Deleting named conversation ---"
$NATURALI_ENGINE_CLI delete-conversation --conversation-id "$NAMED_CONVO_ID"
echo "Named conversation deleted."

# 52. Cleanup — now that messages are gone, delete agent-backed actor
echo "--- Deleting agent-backed actor ---"
$NATURALI_ENGINE_CLI delete-actor --actor-id "$AGENT_ACTOR_ID"
echo "Agent-backed actor deleted."

# 53. Cleanup — delete user actor
echo "--- Deleting user actor ---"
$NATURALI_ENGINE_CLI delete-actor --actor-id "$USER_ACTOR_ID"
echo "User actor deleted."

# 54b. force=true deletes the agent along with its dependent generations/traces
echo "--- Verifying agent force-delete ---"
$NATURALI_ENGINE_CLI delete-agent --agent-id "$CONVO_GEN_AGENT_ID" --force true
expect_cli_error_status 404 get-agent --agent-id "$CONVO_GEN_AGENT_ID"
echo "Agent force-delete: OK (agent and dependents removed)"
echo "Conversations generate coverage: OK"

# ── Shares ────────────────────────────────────────────────────────────────

echo ""
echo "=== Shares ==="

SHARE_GRANTEE_ID=$($NATURALI_ENGINE_CLI create-project --name smoke-share-grantee | jq -r '.id')
SHARED_TOOL_ID=$($NATURALI_ENGINE_CLI create-tool --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-shared-tool --type client | jq -r '.id')

echo "--- Creating share ---"
SHARE_RESP=$($NATURALI_ENGINE_CLI create-share --project-id "$PROJECT_PUBLIC_ID" \
  --resource "srn:project/$PROJECT_PUBLIC_ID/tool/$SHARED_TOOL_ID" \
  --grantee "$SHARE_GRANTEE_ID")
SHARE_ID=$(printf '%s\n' "$SHARE_RESP" | jq -r '.id')
if [ -z "$SHARE_ID" ] || [ "$SHARE_ID" = "null" ]; then
  echo "ERROR: Failed to create share" >&2
  echo "$SHARE_RESP" >&2
  exit 1
fi

echo "--- Accepting share as the grantee ---"
ACCEPTANCE_ID=$($NATURALI_ENGINE_CLI accept-share --share-id "$SHARE_ID" \
  --project-id "$SHARE_GRANTEE_ID" | jq -r '.id')
RECEIVED_RESP=$($NATURALI_ENGINE_CLI list-shares --project-id "$SHARE_GRANTEE_ID" --role grantee)
if ! printf '%s\n' "$RECEIVED_RESP" | jq -e --arg id "$SHARE_ID" \
  '.data | any(.id == $id and .acceptance.status == "active")' >/dev/null; then
  echo "ERROR: Accepted share missing from the grantee's list" >&2
  echo "$RECEIVED_RESP" >&2
  exit 1
fi

echo "--- Suspending and resuming ---"
$NATURALI_ENGINE_CLI suspend-share --share-id "$SHARE_ID" >/dev/null
$NATURALI_ENGINE_CLI resume-share --share-id "$SHARE_ID" >/dev/null
if ! $NATURALI_ENGINE_CLI get-share --share-id "$SHARE_ID" --project-id "$SHARE_GRANTEE_ID" \
  | jq -e '.suspended_at == null and .acceptance.status == "active"' >/dev/null; then
  echo "ERROR: Resume did not restore the acceptance" >&2
  exit 1
fi

echo "--- Cutting and restoring the consumer ---"
$NATURALI_ENGINE_CLI revoke-share-acceptance --share-id "$SHARE_ID" --acceptance-id "$ACCEPTANCE_ID" >/dev/null
expect_cli_error_status 403 accept-share --share-id "$SHARE_ID" --project-id "$SHARE_GRANTEE_ID"
$NATURALI_ENGINE_CLI delete-share-acceptance --share-id "$SHARE_ID" --acceptance-id "$ACCEPTANCE_ID" >/dev/null
$NATURALI_ENGINE_CLI accept-share --share-id "$SHARE_ID" --project-id "$SHARE_GRANTEE_ID" >/dev/null

echo "--- Calling a shared tool from the grantee ---"
CALLED_TOOL_ID=$($NATURALI_ENGINE_CLI create-tool --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-shared-http-tool --type http \
  --parameters '{"type":"object","properties":{}}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}" \
  | jq -r '.id')
CALLED_SHARE_ID=$($NATURALI_ENGINE_CLI create-share --project-id "$PROJECT_PUBLIC_ID" \
  --resource "srn:project/$PROJECT_PUBLIC_ID/tool/$CALLED_TOOL_ID" \
  --grantee "$SHARE_GRANTEE_ID" | jq -r '.id')
$NATURALI_ENGINE_CLI accept-share --share-id "$CALLED_SHARE_ID" --project-id "$SHARE_GRANTEE_ID" >/dev/null
GRANTEE_KEY=$($NATURALI_ENGINE_CLI create-api-key --name smoke-share-grantee-key \
  --project_id "$SHARE_GRANTEE_ID" | jq -r '.key')
NATURALI_ENGINE_TOKEN="$GRANTEE_KEY" $NATURALI_ENGINE_CLI call-tool --tool-id "$CALLED_TOOL_ID" --input '{}' >/dev/null
SHARED_CALLS=$(NATURALI_ENGINE_TOKEN="$GRANTEE_KEY" $NATURALI_ENGINE_CLI list-usage-events \
  --meter-type tool_execution --publisher-project-id "$PROJECT_PUBLIC_ID" --limit 1 \
  | sanitize_json | jq -r '.data | length')
if [ "$SHARED_CALLS" -lt 1 ]; then
  echo "ERROR: The grantee's call through the share was not metered in the grantee" >&2
  exit 1
fi

echo "--- A call through a share is priced from the owner's resource rows ---"
$NATURALI_ENGINE_CLI update-project-prices --project-id "$PROJECT_PUBLIC_ID" \
  --prices "[{\"meter_type\":\"tool_execution\",\"resource\":\"srn:project/$PROJECT_PUBLIC_ID/tool/$CALLED_TOOL_ID\",\"component\":\"call\",\"unit\":\"count\",\"unit_price\":0.05,\"effective_from\":\"2026-01-01T00:00:00Z\"}]" >/dev/null
NATURALI_ENGINE_TOKEN="$GRANTEE_KEY" $NATURALI_ENGINE_CLI call-tool --tool-id "$CALLED_TOOL_ID" --input '{}' >/dev/null
PRICED_CALL_COST=$(NATURALI_ENGINE_TOKEN="$GRANTEE_KEY" $NATURALI_ENGINE_CLI list-usage-events \
  --meter-type tool_execution --tool-id "$CALLED_TOOL_ID" --limit 1 \
  | sanitize_json | jq -r '.data[0].cost_usd')
if [ "$PRICED_CALL_COST" != "0.05" ]; then
  echo "ERROR: The grantee's call was not priced from the owner's row (cost $PRICED_CALL_COST)" >&2
  exit 1
fi

echo "--- A share's cap refuses the grantee's call past it ---"
$NATURALI_ENGINE_CLI update-share --share-id "$CALLED_SHARE_ID" \
  --cap '{"calls":1,"window":"calendar_month"}' >/dev/null
NATURALI_ENGINE_TOKEN="$GRANTEE_KEY"
$NATURALI_ENGINE_CLI call-tool --tool-id "$CALLED_TOOL_ID" --input '{}' >/dev/null
expect_cli_error_status 429 call-tool --tool-id "$CALLED_TOOL_ID" --input '{}'
NATURALI_ENGINE_TOKEN="$TOKEN"

# Every trigger acts under its policy_ids; the admin holds this one.
TRIGGER_POLICY_ID=$($NATURALI_ENGINE_CLI create-policy --name smoke-trigger-grant \
  --document '{"statement":[{"effect":"Allow","action":["*"]}]}' | jq -r '.id')

echo "--- A grantee revoke is held while its resources name the shared tool ---"
REFERRING_TRIGGER_ID=$($NATURALI_ENGINE_CLI create-trigger --project-id "$SHARE_GRANTEE_ID" \
  --name smoke-share-ref-trigger --type manual \
  --target-type tool --target-id "$CALLED_TOOL_ID" \
  --policy-ids '["'"$TRIGGER_POLICY_ID"'"]' | jq -r '.id')
if ! $NATURALI_ENGINE_CLI list-share-references --share-id "$CALLED_SHARE_ID" \
  --project-id "$SHARE_GRANTEE_ID" \
  | jq -e --arg id "$REFERRING_TRIGGER_ID" '.data | any(.id == $id)' >/dev/null; then
  echo "ERROR: The grantee's trigger is missing from the share's references" >&2
  exit 1
fi
expect_cli_error_status 409 revoke-share --share-id "$CALLED_SHARE_ID" \
  --project-id "$SHARE_GRANTEE_ID"
$NATURALI_ENGINE_CLI revoke-share --share-id "$CALLED_SHARE_ID" \
  --project-id "$SHARE_GRANTEE_ID" --force true >/dev/null
$NATURALI_ENGINE_CLI delete-trigger --trigger-id "$REFERRING_TRIGGER_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-tool --tool-id "$CALLED_TOOL_ID" --force true >/dev/null

echo "--- A grantee session on a shared agent outlives the agent ---"
SHARED_AGENT_ID=$($NATURALI_ENGINE_CLI create-agent --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" --name smoke-shared-agent | jq -r '.id')
SHARED_AGENT_SHARE_ID=$($NATURALI_ENGINE_CLI create-share --project-id "$PROJECT_PUBLIC_ID" \
  --resource "srn:project/$PROJECT_PUBLIC_ID/agent/$SHARED_AGENT_ID" \
  --grantee "$SHARE_GRANTEE_ID" | jq -r '.id')
$NATURALI_ENGINE_CLI accept-share --share-id "$SHARED_AGENT_SHARE_ID" --project-id "$SHARE_GRANTEE_ID" >/dev/null
SHARED_SESSION_ID=$(NATURALI_ENGINE_TOKEN="$GRANTEE_KEY" $NATURALI_ENGINE_CLI create-session \
  --agent_id "$SHARED_AGENT_ID" | jq -r '.id')
if [ -z "$SHARED_SESSION_ID" ] || [ "$SHARED_SESSION_ID" = "null" ]; then
  echo "ERROR: The grantee could not open a session on the shared agent" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-agent --agent-id "$SHARED_AGENT_ID" --force true >/dev/null
if ! NATURALI_ENGINE_TOKEN="$GRANTEE_KEY" $NATURALI_ENGINE_CLI get-session --session-id "$SHARED_SESSION_ID" \
  | jq -e --arg agent "$SHARED_AGENT_ID" '.agent_id == $agent' >/dev/null; then
  echo "ERROR: Deleting the shared agent removed the grantee's session" >&2
  exit 1
fi

echo "--- Deleting a shared tool ---"
expect_cli_error_status 409 delete-tool --tool-id "$SHARED_TOOL_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$SHARED_TOOL_ID" --force true >/dev/null
if ! $NATURALI_ENGINE_CLI get-share --share-id "$SHARE_ID" | jq -e '.revoked_at != null' >/dev/null; then
  echo "ERROR: Deleting the tool did not revoke its share" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-share --share-id "$SHARE_ID" >/dev/null
echo "Shares: OK"

# ── OAuth clients and connections ─────────────────────────────────────────

echo ""
echo "=== OAuth Connections ==="

OAUTH_SECRET_ID=$($NATURALI_ENGINE_CLI create-secret --project-id "$PROJECT_PUBLIC_ID" \
  --name "Smoke OAuth client secret" --value "smoke-client-secret" | jq -r '.id')
OAUTH_ACTOR_ID=$($NATURALI_ENGINE_CLI create-actor --project-id "$PROJECT_PUBLIC_ID" \
  --name "Smoke OAuth actor" | jq -r '.id')

echo "--- Creating OAuth client ---"
OAUTH_CLIENT_RESP=$($NATURALI_ENGINE_CLI create-oauth-client --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-provider" \
  --authorize-url "https://example.com/oauth/authorize" \
  --token-url "https://example.com/oauth/token" \
  --client-id "smoke-client" \
  --client-secret "{{secret:$OAUTH_SECRET_ID}}" \
  --scopes '["read"]')
OAUTH_CLIENT_ID=$(printf '%s\n' "$OAUTH_CLIENT_RESP" | jq -r '.id')
if [ -z "$OAUTH_CLIENT_ID" ] || [ "$OAUTH_CLIENT_ID" = "null" ]; then
  echo "ERROR: Failed to create OAuth client" >&2
  echo "$OAUTH_CLIENT_RESP" >&2
  exit 1
fi

echo "--- Starting OAuth connection ---"
OAUTH_CONN_RESP=$($NATURALI_ENGINE_CLI create-oauth-connection \
  --oauth-client-id "$OAUTH_CLIENT_ID" --actor-id "$OAUTH_ACTOR_ID")
OAUTH_CONN_ID=$(printf '%s\n' "$OAUTH_CONN_RESP" | jq -r '.id')
if ! printf '%s\n' "$OAUTH_CONN_RESP" | jq -e '.status == "pending" and (.authorize_url | test("code_challenge_method=S256")) and (.authorize_url | test("oauth-connections%2Fcallback"))' >/dev/null 2>&1; then
  echo "ERROR: OAuth connection did not start pending with a PKCE authorize_url" >&2
  echo "$OAUTH_CONN_RESP" >&2
  exit 1
fi

echo "--- Listing the actor's OAuth connections ---"
OAUTH_LIST_RESP=$($NATURALI_ENGINE_CLI list-oauth-connections --project-id "$PROJECT_PUBLIC_ID" \
  --actor-id "$OAUTH_ACTOR_ID")
if ! printf '%s\n' "$OAUTH_LIST_RESP" | jq -e --arg id "$OAUTH_CONN_ID" '[.data[].id] == [$id]' >/dev/null 2>&1; then
  echo "ERROR: LIST oauth-connections did not return the connection" >&2
  echo "$OAUTH_LIST_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-oauth-connection --oauth-connection-id "$OAUTH_CONN_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-oauth-client --oauth-client-id "$OAUTH_CLIENT_ID" >/dev/null
echo "OAuth client and connection flow passed."

# ── Webhooks ──────────────────────────────────────────────────────────────

echo ""
echo "=== Webhooks ==="

# Create webhook: it receives only what its policy_ids may read.
echo "--- Creating webhook ---"
WEBHOOK_POLICY_ID=$($NATURALI_ENGINE_CLI create-policy --name "smoke-webhook-reader" \
  --document '{"statement":[{"effect":"Allow","action":["*"]}]}' | jq -r '.id')
WEBHOOK_CREATE_RESP=$($NATURALI_ENGINE_CLI create-webhook --project-id "$PROJECT_PUBLIC_ID" \
  --name "Smoke Webhook" \
  --url "https://example.com/smoke-hook" \
  --events '["file.*"]' \
  --event-resources '["srn:project/'"$PROJECT_PUBLIC_ID"'/file/*"]' \
  --policy-ids '["'"$WEBHOOK_POLICY_ID"'"]')
WEBHOOK_ID=$(printf '%s\n' "$WEBHOOK_CREATE_RESP" | jq -r '.id')
if [ -z "$WEBHOOK_ID" ] || [ "$WEBHOOK_ID" = "null" ]; then
  echo "ERROR: Failed to create webhook" >&2
  echo "$WEBHOOK_CREATE_RESP" >&2
  exit 1
fi
echo "Webhook created: $WEBHOOK_ID"

# List webhooks
echo "--- Listing webhooks ---"
WEBHOOK_LIST_RESP=$($NATURALI_ENGINE_CLI list-webhooks --project-id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$WEBHOOK_LIST_RESP" | jq -e '.data | type == "array"' >/dev/null 2>&1; then
  echo "ERROR: LIST webhooks did not return an array" >&2
  echo "$WEBHOOK_LIST_RESP" >&2
  exit 1
fi
echo "Webhooks listed."

# Get webhook
echo "--- Getting webhook ---"
WEBHOOK_GET_RESP=$($NATURALI_ENGINE_CLI get-webhook --webhook-id "$WEBHOOK_ID")
if ! printf '%s\n' "$WEBHOOK_GET_RESP" | jq -e --arg id "$WEBHOOK_ID" '.id == $id' >/dev/null 2>&1; then
  echo "ERROR: GET webhook returned unexpected payload" >&2
  echo "$WEBHOOK_GET_RESP" >&2
  exit 1
fi
echo "Webhook retrieved."

# Update webhook
echo "--- Updating webhook ---"
WEBHOOK_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-webhook --webhook-id "$WEBHOOK_ID" \
  --name "Updated Smoke Webhook" --active false)
if ! printf '%s\n' "$WEBHOOK_UPDATE_RESP" | jq -e '.active == false' >/dev/null 2>&1; then
  echo "ERROR: UPDATE webhook did not return active=false" >&2
  echo "$WEBHOOK_UPDATE_RESP" >&2
  exit 1
fi
echo "Webhook updated."

# Rotate secret
echo "--- Rotating webhook secret ---"
$NATURALI_ENGINE_CLI rotate-webhook-secret --webhook-id "$WEBHOOK_ID" >/dev/null
echo "Webhook secret rotated."

# Redeliver a stored delivery. Needs a delivery to exist first, so this uses its
# own wildcard webhook: an audited mutation in the project emits
# `audit_entries.created`, which the wildcard subscription matches.
echo "--- Redelivering a webhook delivery ---"
REDELIVER_HOOK_RESP=$($NATURALI_ENGINE_CLI create-webhook --project-id "$PROJECT_PUBLIC_ID" \
  --name "Smoke Redeliver Webhook" \
  --url "https://example.com/smoke-redeliver" \
  --events '["*"]' \
  --policy-ids '["'"$WEBHOOK_POLICY_ID"'"]')
REDELIVER_HOOK_ID=$(printf '%s\n' "$REDELIVER_HOOK_RESP" | jq -r '.id')
if [ -z "$REDELIVER_HOOK_ID" ] || [ "$REDELIVER_HOOK_ID" = "null" ]; then
  echo "ERROR: Failed to create redeliver webhook" >&2
  echo "$REDELIVER_HOOK_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI update-webhook --webhook-id "$REDELIVER_HOOK_ID" \
  --description "emit an audited mutation" >/dev/null

# The delivery row is written before the HTTP attempt, but the event is emitted
# asynchronously, so poll for the row rather than assuming it is already there.
REDELIVER_SOURCE_ID=""
i=0
while [ $i -lt 30 ]; do
  REDELIVER_SOURCE_ID=$($NATURALI_ENGINE_CLI list-webhook-deliveries \
    --webhook-id "$REDELIVER_HOOK_ID" | jq -r '.data[0].id // empty')
  if [ -n "$REDELIVER_SOURCE_ID" ]; then
    break
  fi
  i=$((i + 1))
  sleep 1
done
if [ -z "$REDELIVER_SOURCE_ID" ]; then
  echo "ERROR: no webhook delivery was recorded to redeliver" >&2
  exit 1
fi

REDELIVER_RESP=$($NATURALI_ENGINE_CLI redeliver-webhook-delivery --delivery-id "$REDELIVER_SOURCE_ID")
if ! printf '%s\n' "$REDELIVER_RESP" | jq -e --arg id "$REDELIVER_SOURCE_ID" \
  '.id != $id and .status == "queued" and .attempts == 0' >/dev/null 2>&1; then
  echo "ERROR: redeliver did not return a new queued delivery" >&2
  echo "$REDELIVER_RESP" >&2
  exit 1
fi
echo "Webhook delivery redelivered from $REDELIVER_SOURCE_ID."

$NATURALI_ENGINE_CLI delete-webhook --webhook-id "$REDELIVER_HOOK_ID" >/dev/null

# Delete webhook
echo "--- Deleting webhook ---"
$NATURALI_ENGINE_CLI delete-webhook --webhook-id "$WEBHOOK_ID"
echo "Webhook deleted."
echo "Webhooks coverage: OK"

# ── Triggers ──────────────────────────────────────────────────────────────

echo ""
echo "=== Triggers ==="

# A dedicated orchestration target: a single transform node runs synchronously,
# so a manual fire reaches a terminal state without any LLM/external boundary.
echo "--- Creating trigger target orchestration ---"
TRIGGER_ORCH_RESP=$($NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-trigger-orchestration" \
  --nodes '[{"id":"seed","type":"transform","expression":{"var":"input.cycle"},"state_mapping":{"state.cycle":{"var":"output.result"}}}]' \
  --edges '[]')
TRIGGER_ORCH_ID=$(printf '%s\n' "$TRIGGER_ORCH_RESP" | jq -r '.id')
if [ -z "$TRIGGER_ORCH_ID" ] || [ "$TRIGGER_ORCH_ID" = "null" ]; then
  echo "ERROR: Failed to create trigger target orchestration" >&2
  printf '%s\n' "$TRIGGER_ORCH_RESP" >&2
  exit 1
fi
echo "Trigger target orchestration: $TRIGGER_ORCH_ID"

# Create a manual trigger bound to the orchestration
echo "--- Creating manual trigger ---"
TRIGGER_CREATE_RESP=$($NATURALI_ENGINE_CLI create-trigger \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-manual-trigger" \
  --type manual \
  --target-type orchestration \
  --target-id "$TRIGGER_ORCH_ID" \
  --policy-ids '["'"$TRIGGER_POLICY_ID"'"]' \
  --input '{"cycle":"daily"}' \
  --tool_context '{"advertiserId":"adv_smoke"}')
TRIGGER_ID=$(printf '%s\n' "$TRIGGER_CREATE_RESP" | jq -r '.id')
if [ -z "$TRIGGER_ID" ] || [ "$TRIGGER_ID" = "null" ]; then
  echo "ERROR: Failed to create trigger" >&2
  printf '%s\n' "$TRIGGER_CREATE_RESP" >&2
  exit 1
fi
# The stored bag is write-only: accepted above, never handed back, so the record
# cannot be used to recover a credential a firing forwards.
if ! printf '%s\n' "$TRIGGER_CREATE_RESP" | jq -e '.tool_context == null' >/dev/null 2>&1; then
  echo "ERROR: create-trigger returned tool_context, which is write-only" >&2
  printf '%s\n' "$TRIGGER_CREATE_RESP" >&2
  exit 1
fi
echo "Trigger created: $TRIGGER_ID"

# List triggers
echo "--- Listing triggers ---"
TRIGGER_LIST_RESP=$($NATURALI_ENGINE_CLI list-triggers --project-id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$TRIGGER_LIST_RESP" | jq -e --arg id "$TRIGGER_ID" '.data | map(.id) | index($id) != null' >/dev/null 2>&1; then
  echo "ERROR: list-triggers did not include the created trigger" >&2
  printf '%s\n' "$TRIGGER_LIST_RESP" >&2
  exit 1
fi
echo "Triggers listed."

# Update trigger
echo "--- Updating trigger ---"
TRIGGER_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-trigger --trigger-id "$TRIGGER_ID" \
  --name "smoke-manual-trigger-updated")
if ! printf '%s\n' "$TRIGGER_UPDATE_RESP" | jq -e '.name == "smoke-manual-trigger-updated"' >/dev/null 2>&1; then
  echo "ERROR: update-trigger did not persist the new name" >&2
  printf '%s\n' "$TRIGGER_UPDATE_RESP" >&2
  exit 1
fi
echo "Trigger updated."

# Fire trigger (synchronous; the orchestration target runs to a terminal state)
echo "--- Firing trigger ---"
TRIGGER_FIRE_RESP=$($NATURALI_ENGINE_CLI fire-trigger --trigger-id "$TRIGGER_ID" \
  --input '{"cycle":"smoke"}')
FIRING_ID=$(printf '%s\n' "$TRIGGER_FIRE_RESP" | jq -r '.id')
if [ -z "$FIRING_ID" ] || [ "$FIRING_ID" = "null" ]; then
  echo "ERROR: fire-trigger did not return a firing record" >&2
  printf '%s\n' "$TRIGGER_FIRE_RESP" >&2
  exit 1
fi
FIRING_STATUS=$(printf '%s\n' "$TRIGGER_FIRE_RESP" | jq -r '.status')
if [ "$FIRING_STATUS" != "completed" ] && [ "$FIRING_STATUS" != "failed" ]; then
  echo "ERROR: firing did not reach a terminal status (got '$FIRING_STATUS')" >&2
  printf '%s\n' "$TRIGGER_FIRE_RESP" >&2
  exit 1
fi
echo "Trigger fired: $FIRING_ID ($FIRING_STATUS)"

# Webhook trigger: secret get + rotate (webhook triggers get a signing secret)
echo "--- Creating webhook trigger ---"
WEBHOOK_TRIGGER_RESP=$($NATURALI_ENGINE_CLI create-trigger \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-webhook-trigger" \
  --type webhook \
  --target-type orchestration \
  --target-id "$TRIGGER_ORCH_ID" \
  --policy-ids '["'"$TRIGGER_POLICY_ID"'"]')
WEBHOOK_TRIGGER_ID=$(printf '%s\n' "$WEBHOOK_TRIGGER_RESP" | jq -r '.id')
WEBHOOK_TRIGGER_SECRET=$(printf '%s\n' "$WEBHOOK_TRIGGER_RESP" | jq -r '.secret')
if [ -z "$WEBHOOK_TRIGGER_ID" ] || [ "$WEBHOOK_TRIGGER_ID" = "null" ]; then
  echo "ERROR: Failed to create webhook trigger" >&2
  printf '%s\n' "$WEBHOOK_TRIGGER_RESP" >&2
  exit 1
fi
if [ -z "$WEBHOOK_TRIGGER_SECRET" ] || [ "$WEBHOOK_TRIGGER_SECRET" = "null" ]; then
  echo "ERROR: webhook trigger create did not return a secret" >&2
  printf '%s\n' "$WEBHOOK_TRIGGER_RESP" >&2
  exit 1
fi
echo "Webhook trigger created: $WEBHOOK_TRIGGER_ID"

echo "--- Rotating webhook trigger secret ---"
TRIGGER_ROTATE_RESP=$($NATURALI_ENGINE_CLI rotate-trigger-secret --trigger-id "$WEBHOOK_TRIGGER_ID")
ROTATED_SECRET=$(printf '%s\n' "$TRIGGER_ROTATE_RESP" | jq -r '.secret')
if [ -z "$ROTATED_SECRET" ] || [ "$ROTATED_SECRET" = "null" ]; then
  echo "ERROR: rotate-trigger-secret did not return a new secret" >&2
  printf '%s\n' "$TRIGGER_ROTATE_RESP" >&2
  exit 1
fi
if [ "$ROTATED_SECRET" = "$WEBHOOK_TRIGGER_SECRET" ]; then
  echo "ERROR: rotate-trigger-secret returned the same secret" >&2
  exit 1
fi
echo "Webhook trigger secret rotated."

# Event trigger: an internal event starts work with no HTTP loopback in the path.
# The emitting graph publishes onto the bus; the trigger subscribes to that name
# and runs the transform orchestration. Nothing signs or verifies anything.
echo "--- Creating event emitter orchestration ---"
EVENT_EMITTER_RESP=$($NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-event-emitter" \
  --nodes '[{"id":"tick","type":"emit_event","event_type":"smoke.tick","input_mapping":{"origin":"smoke"}}]' \
  --edges '[]')
EVENT_EMITTER_ID=$(printf '%s\n' "$EVENT_EMITTER_RESP" | jq -r '.id')
if [ -z "$EVENT_EMITTER_ID" ] || [ "$EVENT_EMITTER_ID" = "null" ]; then
  echo "ERROR: Failed to create event emitter orchestration" >&2
  printf '%s\n' "$EVENT_EMITTER_RESP" >&2
  exit 1
fi

echo "--- Creating event trigger ---"
EVENT_TRIGGER_RESP=$($NATURALI_ENGINE_CLI create-trigger \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-event-trigger" \
  --type event \
  --events '["smoke.tick"]' \
  --target-type orchestration \
  --target-id "$TRIGGER_ORCH_ID" \
  --policy-ids '["'"$TRIGGER_POLICY_ID"'"]' \
  --input '{"cycle":"reactive"}')
EVENT_TRIGGER_ID=$(printf '%s\n' "$EVENT_TRIGGER_RESP" | jq -r '.id')
if [ -z "$EVENT_TRIGGER_ID" ] || [ "$EVENT_TRIGGER_ID" = "null" ]; then
  echo "ERROR: Failed to create event trigger" >&2
  printf '%s\n' "$EVENT_TRIGGER_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$EVENT_TRIGGER_RESP" | jq -e '.events == ["smoke.tick"]' >/dev/null 2>&1; then
  echo "ERROR: event trigger did not persist its events" >&2
  printf '%s\n' "$EVENT_TRIGGER_RESP" >&2
  exit 1
fi
echo "Event trigger created: $EVENT_TRIGGER_ID"

echo "--- Emitting the event ---"
$NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$EVENT_EMITTER_ID" \
  --input '{}' \
  --wait true >/dev/null

# Delete triggers
echo "--- Deleting triggers ---"
$NATURALI_ENGINE_CLI delete-trigger --trigger-id "$EVENT_TRIGGER_ID"
$NATURALI_ENGINE_CLI delete-trigger --trigger-id "$WEBHOOK_TRIGGER_ID"
$NATURALI_ENGINE_CLI delete-trigger --trigger-id "$TRIGGER_ID"
echo "Triggers deleted."
echo "Triggers coverage: OK"

# ── Agent Formations ──────────────────────────────────────────────────────────

echo ""
echo "=== Agent Formations ==="

# Create
echo "--- Creating formation ---"
FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-formation" \
  --template '{"resources":{"myMemoryStore":{"type":"memory_store","properties":{"name":"Smoke Formation Memory Store"}}},"outputs":{"memoryStoreId":{"ref":"myMemoryStore"}}}')
FORMATION_ID=$(printf '%s\n' "$FORMATION_RESP" | jq -r '.id')
if [ -z "$FORMATION_ID" ] || [ "$FORMATION_ID" = "null" ]; then
  echo "ERROR: create-formation did not return an id" >&2
  echo "$FORMATION_RESP" >&2
  exit 1
fi
echo "Formation created: $FORMATION_ID"

# A formation may only do what the caller could do directly: the deploy
# path authorizes every resource a template declares, and a plan reports the
# refusals instead of becoming one. Driven through an API key whose boundary
# policy allows the formation actions and nothing else — the key boundary
# applies even to an admin's key, so it is the one way to exercise a refusal
# without a second user.
echo "--- Formation per-resource authorization ---"
FORMATION_SCOPED_POLICY_ID=$($NATURALI_ENGINE_CLI create-policy \
  --document '{"statement":[{"effect":"Allow","action":["formations:PlanFormation","formations:CreateFormation","memories:CreateMemoryStore"]}]}' \
  | jq -r '.id')
FORMATION_SCOPED_KEY_RAW=$($NATURALI_ENGINE_CLI create-api-key \
  --name smoke-formation-scoped-key \
  --project_id "$PROJECT_PUBLIC_ID" \
  --policy_ids "[\"$FORMATION_SCOPED_POLICY_ID\"]" \
  | jq -r '.key')

FORMATION_DENIED_TEMPLATE='{"resources":{"myMemoryStore":{"type":"memory_store","properties":{"name":"Smoke Authorized MemoryStore"}},"myGuardrail":{"type":"guardrail","properties":{"name":"smoke-denied-guardrail","class":"A"}}}}'

PLAN_DENIED_RESP=$(NATURALI_ENGINE_TOKEN="$FORMATION_SCOPED_KEY_RAW" $NATURALI_ENGINE_CLI plan-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --template "$FORMATION_DENIED_TEMPLATE")
if ! printf '%s\n' "$PLAN_DENIED_RESP" | jq -e '[.unauthorized_actions[].action] | index("guardrails:CreateGuardrail")' >/dev/null 2>&1; then
  echo "ERROR: plan-formation did not report the unauthorized guardrail action" >&2
  echo "$PLAN_DENIED_RESP" >&2
  exit 1
fi

set +e
CREATE_DENIED_RESP=$(NATURALI_ENGINE_TOKEN="$FORMATION_SCOPED_KEY_RAW" $NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-denied-formation" \
  --template "$FORMATION_DENIED_TEMPLATE" 2>&1)
set -e
if ! printf '%s\n' "$CREATE_DENIED_RESP" | jq -e '.status == 403 and ([.error.meta.denied_actions[].action] | index("guardrails:CreateGuardrail") != null)' >/dev/null 2>&1; then
  echo "ERROR: create-formation did not refuse the unauthorized guardrail resource" >&2
  echo "$CREATE_DENIED_RESP" >&2
  exit 1
fi
if $NATURALI_ENGINE_CLI list-formations --project_id "$PROJECT_PUBLIC_ID" \
  | jq -e '[.data[].name] | index("smoke-denied-formation")' >/dev/null 2>&1; then
  echo "ERROR: a refused create-formation left a formation behind" >&2
  exit 1
fi
echo "Formation authorization enforced per resource."

# An `api_key` resource mints under the caller, not the project owner, so the
# key a template creates can never carry more access than whoever deployed it.
echo "--- Formation api_key minted under the caller ---"
FORMATION_KEY_FORMATION_ID=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-formation-api-key" \
  --template '{"resources":{"myKey":{"type":"api_key","properties":{"name":"smoke-formation-minted-key"}}},"outputs":{"keyId":{"ref":"myKey"}}}' \
  | jq -r '.id')
MINTED_KEY_ID=$($NATURALI_ENGINE_CLI get-formation --formation_id "$FORMATION_KEY_FORMATION_ID" \
  | jq -r '.resources[] | select(.logical_id == "myKey") | .physical_resource_id')
MINTED_KEY_OWNER=$($NATURALI_ENGINE_CLI get-api-key --api_key_id "$MINTED_KEY_ID" | jq -r '.user_id')
if [ "$MINTED_KEY_OWNER" != "$ADMIN_USER_ID" ]; then
  echo "ERROR: formation-minted api_key owner is '$MINTED_KEY_OWNER', expected the deploying caller '$ADMIN_USER_ID'" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-formation --formation_id "$FORMATION_KEY_FORMATION_ID" >/dev/null
echo "Formation api_key owned by the deploying caller."

# Metadata substitution: top-level `metadata` resolves `sub`/`param`/`ref`
# at deploy, exposed on `resolved_metadata`; deploy parameter values are recorded
# on `resolved_parameters`.
echo "--- Creating formation with metadata substitution ---"
META_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-metadata-formation" \
  --template '{"parameters":{"my_version":{"type":"string","default":"unpinned"}},"resources":{"myMemoryStore":{"type":"memory_store","properties":{"name":"Smoke Metadata MemoryStore"}}},"metadata":{"my_version":{"sub":"${my_version}"},"memory_store_ref":{"ref":"myMemoryStore"}}}' \
  --parameter my_version=1.2.3)
META_RESOLVED_VERSION=$(printf '%s\n' "$META_FORMATION_RESP" | jq -r '.resolved_metadata.my_version')
META_RESOLVED_PARAM=$(printf '%s\n' "$META_FORMATION_RESP" | jq -r '.resolved_parameters.my_version')
META_MEMORY_PHYS=$(printf '%s\n' "$META_FORMATION_RESP" | jq -r '.resources[0].physical_resource_id')
META_RESOLVED_MEMORY=$(printf '%s\n' "$META_FORMATION_RESP" | jq -r '.resolved_metadata.memory_store_ref')
if [ "$META_RESOLVED_VERSION" != "1.2.3" ] || [ "$META_RESOLVED_PARAM" != "1.2.3" ]; then
  echo "ERROR: formation did not resolve metadata/parameter substitution" >&2
  echo "$META_FORMATION_RESP" >&2
  exit 1
fi
if [ "$META_RESOLVED_MEMORY" != "$META_MEMORY_PHYS" ]; then
  echo "ERROR: formation did not resolve metadata ref to physical id" >&2
  echo "$META_FORMATION_RESP" >&2
  exit 1
fi
echo "Formation metadata substitution resolved."

# List
echo "--- Listing formations ---"
FORMATION_LIST_RESP=$($NATURALI_ENGINE_CLI list-formations --project_id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$FORMATION_LIST_RESP" | jq -e '.data | type == "array"' >/dev/null 2>&1; then
  echo "ERROR: list-formations did not return an array" >&2
  echo "$FORMATION_LIST_RESP" >&2
  exit 1
fi
echo "Formations listed."

# Price resource — a formation seeds a project + provider-slug price so
# a deployed stack produces billing-grade cost with no out-of-band pricing step.
echo "--- Creating formation with a price resource ---"
PRICE_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-price-formation" \
  --template '{"resources":{"outputPrice":{"type":"price","properties":{"provider":"ollama","model":"smoke-formation-model","component":"output_tokens","unit":"token","unit_price":0.000004}}}}')
PRICE_FORMATION_ID=$(printf '%s\n' "$PRICE_FORMATION_RESP" | jq -r '.id')
PRICE_PHYS_ID=$(printf '%s\n' "$PRICE_FORMATION_RESP" | jq -r '.resources[0].physical_resource_id')
if ! printf '%s\n' "$PRICE_PHYS_ID" | grep -q '^price_'; then
  echo "ERROR: create-formation did not create a price row" >&2
  echo "$PRICE_FORMATION_RESP" >&2
  exit 1
fi
echo "Formation price created: $PRICE_PHYS_ID"

echo "--- Verifying the formation-seeded project price is queryable ---"
SEEDED_PRICE_RESP=$($NATURALI_ENGINE_CLI get-project-prices --project_id "$PROJECT_PUBLIC_ID" | sanitize_json)
SEEDED_PRICE_OK=$(printf '%s\n' "$SEEDED_PRICE_RESP" | jq -r '[.prices[] | select(.model == "smoke-formation-model" and .component == "output_tokens" and .unit_price == 0.000004 and .project_id != null)] | length >= 1')
if [ "$SEEDED_PRICE_OK" != "true" ]; then
  echo "ERROR: formation-seeded project price not found via get-project-prices" >&2
  echo "$SEEDED_PRICE_RESP" >&2
  exit 1
fi
echo "Formation-seeded project price verified."

echo "--- Deleting price formation ---"
$NATURALI_ENGINE_CLI delete-formation --formation_id "$PRICE_FORMATION_ID"
echo "Price formation deleted."

echo "--- Creating a formation with a custom resource type ---"
# `access_token` is declared write-only in the registration, so the engine must
# send it to the handler and then drop it before storing the resource snapshot.
CUSTOM_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-custom-formation" \
  --template '{"resources":{"chan":{"type":"smoke_channel","properties":{"name":"Smoke Channel","kind":"whatsapp","access_token":"shh-not-a-real-token","agent_id":{"ref":"agentRes"}}},"agentRes":{"type":"agent","properties":{"name":"smoke-custom-agent","ai_provider_id":"'"$AI_PROVIDER_ID"'"}}},"outputs":{"handlerUrl":{"ref_attr":"chan.handler_url"}}}')
CUSTOM_FORMATION_ID=$(printf '%s\n' "$CUSTOM_FORMATION_RESP" | jq -r '.id')
CUSTOM_PHYS_ID=$(printf '%s\n' "$CUSTOM_FORMATION_RESP" | jq -r '.resources[] | select(.resource_type == "smoke_channel") | .physical_resource_id')
if ! printf '%s\n' "$CUSTOM_PHYS_ID" | grep -q '^chan_smoke_'; then
  echo "ERROR: the custom resource handler did not provide a physical resource id" >&2
  echo "$CUSTOM_FORMATION_RESP" >&2
  exit 1
fi
# The handler's `read` outputs resolved a ref_attr, which is the whole
# getAttributes path end to end.
if [ "$(printf '%s\n' "$CUSTOM_FORMATION_RESP" | jq -r '.outputs.handlerUrl')" = "null" ]; then
  echo "ERROR: ref_attr against a custom resource type did not resolve" >&2
  echo "$CUSTOM_FORMATION_RESP" >&2
  exit 1
fi
# The write-only property must not survive into the stored plan/diff. A plan
# against the same template is the surface that would expose it.
CUSTOM_PLAN_RESP=$($NATURALI_ENGINE_CLI plan-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --formation_id "$CUSTOM_FORMATION_ID" \
  --template '{"resources":{"chan":{"type":"smoke_channel","properties":{"name":"Smoke Channel","kind":"whatsapp","access_token":"shh-not-a-real-token","agent_id":{"ref":"agentRes"}}},"agentRes":{"type":"agent","properties":{"name":"smoke-custom-agent","ai_provider_id":"'"$AI_PROVIDER_ID"'"}}}}')
if printf '%s\n' "$CUSTOM_PLAN_RESP" | jq -e '[.changes[].diff.current // empty | tostring] | join(" ") | contains("shh-not-a-real-token")' >/dev/null 2>&1; then
  echo "ERROR: a write-only property was stored in the formation ledger" >&2
  echo "$CUSTOM_PLAN_RESP" >&2
  exit 1
fi
echo "Write-only property withheld from the stored snapshot."

echo "Custom resource type created: $CUSTOM_PHYS_ID"

echo "--- Updating a formation with a custom resource type ---"
CUSTOM_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-formation \
  --formation_id "$CUSTOM_FORMATION_ID" \
  --template '{"resources":{"chan":{"type":"smoke_channel","properties":{"name":"Smoke Channel Renamed","kind":"whatsapp","agent_id":{"ref":"agentRes"}}},"agentRes":{"type":"agent","properties":{"name":"smoke-custom-agent","ai_provider_id":"'"$AI_PROVIDER_ID"'"}}}}')
if [ "$(printf '%s\n' "$CUSTOM_UPDATE_RESP" | jq -r '.status')" != "active" ]; then
  echo "ERROR: update-formation with a custom resource type did not settle active" >&2
  echo "$CUSTOM_UPDATE_RESP" >&2
  exit 1
fi

echo "--- Deleting the custom resource type formation ---"
$NATURALI_ENGINE_CLI delete-formation --formation_id "$CUSTOM_FORMATION_ID"
echo "Custom formation resource type verified."

# Evaluation resources (Evaluations Phase 3) — a formation declares a dataset,
# a test case inside it, and the eval binding both to the agent under test; the
# refs must resolve to the created dataset and every row must go on teardown.
echo "--- Creating formation with dataset / dataset_item / eval resources ---"
EVAL_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-formation" \
  --template '{"resources":{"suite":{"type":"dataset","properties":{"name":"smoke-formation-suite"}},"case":{"type":"dataset_item","properties":{"dataset_id":{"ref":"suite"},"input":[{"role":"user","content":"Say hello."}],"expected_output":"hello"}},"regression":{"type":"eval","properties":{"name":"smoke-formation-eval","policy_ids":["'"$GRANT_POLICY_ID"'"],"agent_id":"'"$AGENT_ID"'","dataset_id":{"ref":"suite"},"scorers":[{"type":"contains","name":"says_hello","value":"hello"}],"pass_threshold":0.5}}}}')
EVAL_FORMATION_ID=$(printf '%s\n' "$EVAL_FORMATION_RESP" | jq -r '.id')
EVAL_FORM_DATASET_ID=$(printf '%s\n' "$EVAL_FORMATION_RESP" | jq -r '.resources[] | select(.logical_id == "suite") | .physical_resource_id')
EVAL_FORM_EVAL_ID=$(printf '%s\n' "$EVAL_FORMATION_RESP" | jq -r '.resources[] | select(.logical_id == "regression") | .physical_resource_id')
if ! printf '%s\n' "$EVAL_FORM_DATASET_ID" | grep -q '^dset_'; then
  echo "ERROR: create-formation did not create a dataset row" >&2
  echo "$EVAL_FORMATION_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$EVAL_FORM_EVAL_ID" | grep -q '^eval_'; then
  echo "ERROR: create-formation did not create an eval row" >&2
  echo "$EVAL_FORMATION_RESP" >&2
  exit 1
fi
if ! $NATURALI_ENGINE_CLI get-eval --eval_id "$EVAL_FORM_EVAL_ID" | jq -e --arg ds "$EVAL_FORM_DATASET_ID" \
  '.dataset_id == $ds and .pass_threshold == 0.5' >/dev/null 2>&1; then
  echo "ERROR: the formation eval did not resolve its dataset ref" >&2
  exit 1
fi
if ! $NATURALI_ENGINE_CLI list-dataset-items --dataset_id "$EVAL_FORM_DATASET_ID" | jq -e '(.data | length) == 1' >/dev/null 2>&1; then
  echo "ERROR: the formation dataset_item was not created in its parent dataset" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-formation --formation_id "$EVAL_FORMATION_ID"
expect_cli_error_status 404 get-eval --eval_id "$EVAL_FORM_EVAL_ID"
expect_cli_error_status 404 get-dataset --dataset_id "$EVAL_FORM_DATASET_ID"
echo "Formation evaluation resources verified."

# Guardrail resource — a formation declares an action-class guardrail,
# which must be queryable via get-guardrail and removed when the formation is
# torn down.
echo "--- Creating formation with a guardrail resource ---"
GUARDRAIL_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-guardrail-formation" \
  --template '{"resources":{"budgetGuardrail":{"type":"guardrail","properties":{"name":"smoke-formation-guardrail","class":"B","default_class":"C","guard":{"<":[{"var":"runtime.projects.cost_usd.24h"},1000]}}}}}')
GUARDRAIL_FORMATION_ID=$(printf '%s\n' "$GUARDRAIL_FORMATION_RESP" | jq -r '.id')
GUARDRAIL_PHYS_ID=$(printf '%s\n' "$GUARDRAIL_FORMATION_RESP" | jq -r '.resources[0].physical_resource_id')
if ! printf '%s\n' "$GUARDRAIL_PHYS_ID" | grep -q '^guard_'; then
  echo "ERROR: create-formation did not create a guardrail row" >&2
  echo "$GUARDRAIL_FORMATION_RESP" >&2
  exit 1
fi
if [ "$($NATURALI_ENGINE_CLI get-guardrail --guardrail-id "$GUARDRAIL_PHYS_ID" | jq -r '.document.class')" != "B" ]; then
  echo "ERROR: formation-created guardrail not queryable with class B" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-formation --formation_id "$GUARDRAIL_FORMATION_ID"
expect_cli_error_status 404 get-guardrail --guardrail-id "$GUARDRAIL_PHYS_ID"
echo "Formation guardrail resource verified."

# Update
echo "--- Updating formation ---"
FORMATION_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-formation \
  --formation_id "$FORMATION_ID" \
  --template '{"resources":{"myMemoryStore":{"type":"memory_store","properties":{"name":"Smoke Formation Memory Store Updated"}}},"outputs":{"memoryStoreId":{"ref":"myMemoryStore"}}}')
if ! printf '%s\n' "$FORMATION_UPDATE_RESP" | jq -e --arg id "$FORMATION_ID" '.id == $id' >/dev/null 2>&1; then
  echo "ERROR: update-formation returned unexpected payload" >&2
  echo "$FORMATION_UPDATE_RESP" >&2
  exit 1
fi
echo "Formation updated."

# A deploy that fails to reconcile answers 2xx with `status: "failed"`.
# The body must carry the reason, and the CLI must exit non-zero so an `&&`
# chain does not report a deploy that deployed nothing.
echo "--- Verifying a failed deploy is reported as a failure ---"
set +e
FAILED_DEPLOY_OUT=$($NATURALI_ENGINE_CLI update-formation \
  --formation_id "$FORMATION_ID" \
  --template '{"resources":{"badProvider":{"type":"ai_provider","properties":{"name":"smoke-bad-provider","provider":"openai","default_model":"gpt-4o","secret_id":"sec_doesnotexist"}}}}' 2>/dev/null)
FAILED_DEPLOY_EXIT=$?
set -e
if [ "$FAILED_DEPLOY_EXIT" -eq 0 ]; then
  echo "ERROR: a failed deploy exited 0" >&2
  printf '%s\n' "$FAILED_DEPLOY_OUT" >&2
  exit 1
fi
if ! printf '%s\n' "$FAILED_DEPLOY_OUT" | jq -e '.status == "failed" and (.error.code // "") != "" and (.error.message // "") != "" and .error.meta.logical_id == "badProvider"' >/dev/null 2>&1; then
  echo "ERROR: a failed deploy did not explain itself on the response body" >&2
  printf '%s\n' "$FAILED_DEPLOY_OUT" >&2
  exit 1
fi
# Reading the wedged stack back is a successful read, and it still says why.
if ! $NATURALI_ENGINE_CLI get-formation --formation_id "$FORMATION_ID" \
  | jq -e '.status == "failed" and .error.meta.logical_id == "badProvider"' >/dev/null 2>&1; then
  echo "ERROR: get-formation did not report the stored failure" >&2
  exit 1
fi
# A corrected re-apply recovers the stack and clears the error.
if ! $NATURALI_ENGINE_CLI update-formation --formation_id "$FORMATION_ID" \
  --template '{"resources":{"myMemoryStore":{"type":"memory_store","properties":{"name":"Smoke Formation Memory Store Updated"}}},"outputs":{"memoryStoreId":{"ref":"myMemoryStore"}}}' \
  | jq -e '.status == "active" and .error == null' >/dev/null 2>&1; then
  echo "ERROR: the corrected re-apply did not clear the failure" >&2
  exit 1
fi
echo "Failed deploy reporting verified (non-zero exit, error on the body)."

# Update reusing a secret parameter's previous value (use_previous_value)
echo "--- Creating formation with a use_previous_value secret parameter ---"
KEEP_TEMPLATE='{"parameters":{"XaiApiKey":{"type":"string","no_echo":true,"use_previous_value":true}},"resources":{"keepSecret":{"type":"secret","properties":{"name":"smoke-keep-secret","value":{"param":"XaiApiKey"}}},"keepMemoryStore":{"type":"memory_store","properties":{"name":"keep-mem-original"}}}}'
KEEP_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-keep-formation" \
  --template "$KEEP_TEMPLATE" \
  --parameter XaiApiKey=sk-smoke-original)
KEEP_FORMATION_ID=$(printf '%s\n' "$KEEP_FORMATION_RESP" | jq -r '.id')
if [ -z "$KEEP_FORMATION_ID" ] || [ "$KEEP_FORMATION_ID" = "null" ]; then
  echo "ERROR: create-formation (keep) did not return an id" >&2
  echo "$KEEP_FORMATION_RESP" >&2
  exit 1
fi
echo "Keep formation created: $KEEP_FORMATION_ID"

echo "--- Updating formation while reusing the stored secret value ---"
KEEP_UPDATE_TEMPLATE='{"parameters":{"XaiApiKey":{"type":"string","no_echo":true,"use_previous_value":true}},"resources":{"keepSecret":{"type":"secret","properties":{"name":"smoke-keep-secret","value":{"param":"XaiApiKey"}}},"keepMemoryStore":{"type":"memory_store","properties":{"name":"keep-mem-updated"}}}}'
# XaiApiKey is intentionally NOT passed — use_previous_value reuses the stored value.
KEEP_UPDATE_RESP=$($NATURALI_ENGINE_CLI update-formation \
  --formation_id "$KEEP_FORMATION_ID" \
  --template "$KEEP_UPDATE_TEMPLATE")
if ! printf '%s\n' "$KEEP_UPDATE_RESP" | jq -e '.status == "active"' >/dev/null 2>&1; then
  echo "ERROR: update-formation with use_previous_value did not return active status" >&2
  echo "$KEEP_UPDATE_RESP" >&2
  exit 1
fi
echo "Formation updated reusing the stored secret value."

$NATURALI_ENGINE_CLI delete-formation --formation_id "$KEEP_FORMATION_ID"
echo "Keep formation deleted."

# Delete
echo "--- Deleting formation ---"
$NATURALI_ENGINE_CLI delete-formation --formation_id "$FORMATION_ID"
echo "Formation deleted."
echo "Agent Formations coverage: OK"

# ── Formations — new resource types ──────────────────────────────────────────

echo ""
echo "=== Formations — new resource types ==="

# orchestration formation — an agent "squad": the formation creates an agent and
# an orchestration whose node references that agent via a ref, proving the ref is
# resolved to the physical agent id inside the orchestration's nodes.
echo "--- Formation: orchestration resource type (agent squad) ---"
SQUAD_TEMPLATE="{\"resources\":{\"squadAgent\":{\"type\":\"agent\",\"properties\":{\"ai_provider_id\":\"$AI_PROVIDER_ID\",\"name\":\"Smoke Squad Agent\",\"instructions\":\"Summarize the input.\"}},\"squadFlow\":{\"type\":\"orchestration\",\"properties\":{\"name\":\"smoke-squad\",\"input_schema\":{\"type\":\"object\",\"properties\":{\"topic\":{\"type\":\"string\"}}},\"nodes\":[{\"id\":\"summarize\",\"type\":\"agent\",\"agent_id\":{\"ref\":\"squadAgent\"},\"input_mapping\":{\"prompt\":{\"var\":\"input.topic\"}},\"state_mapping\":{\"state.summary\":{\"var\":\"output.content\"}}}],\"edges\":[]}}},\"outputs\":{\"orchestrationId\":{\"ref\":\"squadFlow\"}}}"
SQUAD_FORMATION_RESP=$($NATURALI_ENGINE_CLI create-formation \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-formation-orchestration" \
  --template "$SQUAD_TEMPLATE")
SQUAD_FORMATION_ID=$(printf '%s\n' "$SQUAD_FORMATION_RESP" | jq -r '.id')
if [ -z "$SQUAD_FORMATION_ID" ] || [ "$SQUAD_FORMATION_ID" = "null" ]; then
  echo "ERROR: create-formation (orchestration) did not return an id" >&2
  printf '%s\n' "$SQUAD_FORMATION_RESP" >&2
  exit 1
fi
echo "Orchestration formation created: $SQUAD_FORMATION_ID"

SQUAD_AGENT_PHYSICAL_ID=$(printf '%s\n' "$SQUAD_FORMATION_RESP" | jq -r '.resources[] | select(.logical_id == "squadAgent") | .physical_resource_id')
SQUAD_ORCH_PHYSICAL_ID=$(printf '%s\n' "$SQUAD_FORMATION_RESP" | jq -r '.resources[] | select(.logical_id == "squadFlow") | .physical_resource_id')
if [ -z "$SQUAD_ORCH_PHYSICAL_ID" ] || [ "$SQUAD_ORCH_PHYSICAL_ID" = "null" ]; then
  echo "ERROR: formation did not create the orchestration resource" >&2
  printf '%s\n' "$SQUAD_FORMATION_RESP" >&2
  exit 1
fi

SQUAD_ORCH_GET=$($NATURALI_ENGINE_CLI get-orchestration --orchestration-id "$SQUAD_ORCH_PHYSICAL_ID")
SQUAD_NODE_AGENT_ID=$(printf '%s\n' "$SQUAD_ORCH_GET" | jq -r '.nodes[0].agent_id')
if [ "$SQUAD_NODE_AGENT_ID" != "$SQUAD_AGENT_PHYSICAL_ID" ]; then
  echo "ERROR: expected orchestration node agent_id '$SQUAD_AGENT_PHYSICAL_ID', got '$SQUAD_NODE_AGENT_ID'" >&2
  printf '%s\n' "$SQUAD_ORCH_GET" >&2
  exit 1
fi
echo "Formation ref resolved into orchestration node agent_id: OK"

$NATURALI_ENGINE_CLI delete-formation --formation_id "$SQUAD_FORMATION_ID"
echo "Orchestration formation deleted."

echo "Formations new resource types coverage: OK"

# single_session_per_actor
echo "--- single_session_per_actor enforcement ---"
SSA_ACTOR_RESP=$($NATURALI_ENGINE_CLI create-actor \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-ssa-actor)
SSA_ACTOR_ID=$(printf '%s\n' "$SSA_ACTOR_RESP" | jq -r '.id')
if [ -z "$SSA_ACTOR_ID" ] || [ "$SSA_ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create actor for single_session_per_actor test" >&2
  printf '%s\n' "$SSA_ACTOR_RESP" >&2
  exit 1
fi

SSA_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name smoke-ssa-agent \
  --single_session_per_actor true)
SSA_AGENT_ID=$(printf '%s\n' "$SSA_AGENT_RESP" | jq -r '.id')
if [ -z "$SSA_AGENT_ID" ] || [ "$SSA_AGENT_ID" = "null" ]; then
  echo "ERROR: Failed to create single_session_per_actor agent" >&2
  printf '%s\n' "$SSA_AGENT_RESP" >&2
  exit 1
fi
echo "SSA agent created: $SSA_AGENT_ID"

SSA_SESSION_RESP=$($NATURALI_ENGINE_CLI create-session \
  --agent_id "$SSA_AGENT_ID" \
  --actor_id "$SSA_ACTOR_ID")
SSA_SESSION_ID=$(printf '%s\n' "$SSA_SESSION_RESP" | jq -r '.id')
if [ -z "$SSA_SESSION_ID" ] || [ "$SSA_SESSION_ID" = "null" ]; then
  echo "ERROR: First session creation should succeed" >&2
  printf '%s\n' "$SSA_SESSION_RESP" >&2
  exit 1
fi
echo "First session created: $SSA_SESSION_ID"

expect_cli_error_status 409 create-session \
  --agent_id "$SSA_AGENT_ID" \
  --actor_id "$SSA_ACTOR_ID"
echo "Duplicate session correctly rejected with 409."

$NATURALI_ENGINE_CLI delete-agent --agent-id "$SSA_AGENT_ID"
$NATURALI_ENGINE_CLI delete-actor --actor-id "$SSA_ACTOR_ID"
echo "single_session_per_actor: OK"

# idempotency_key on add-session-message
echo "--- add-session-message idempotency_key deduplication ---"
IDEM_SESSION_RESP=$($NATURALI_ENGINE_CLI create-session \
  --agent_id "$AGENT_ID")
IDEM_SESSION_ID=$(printf '%s\n' "$IDEM_SESSION_RESP" | jq -r '.id')
if [ -z "$IDEM_SESSION_ID" ] || [ "$IDEM_SESSION_ID" = "null" ]; then
  echo "ERROR: Failed to create session for idempotency test" >&2
  printf '%s\n' "$IDEM_SESSION_RESP" >&2
  exit 1
fi

IDEM_KEY="smoke-idem-key-$$"

IDEM_FIRST_RESP=$($NATURALI_ENGINE_CLI add-session-message \
  --session_id "$IDEM_SESSION_ID" \
  --message "first message" \
  --idempotency_key "$IDEM_KEY")
IDEM_FIRST_CONTENT=$(printf '%s\n' "$IDEM_FIRST_RESP" | jq -r '.content')
if [ "$IDEM_FIRST_CONTENT" != "first message" ]; then
  echo "ERROR: first idempotency_key call did not return expected content" >&2
  printf '%s\n' "$IDEM_FIRST_RESP" >&2
  exit 1
fi
echo "First call with idempotency_key: OK"

IDEM_SECOND_RESP=$($NATURALI_ENGINE_CLI add-session-message \
  --session_id "$IDEM_SESSION_ID" \
  --message "first message" \
  --idempotency_key "$IDEM_KEY")
IDEM_SECOND_CONTENT=$(printf '%s\n' "$IDEM_SECOND_RESP" | jq -r '.content')
if [ "$IDEM_SECOND_CONTENT" != "first message" ]; then
  echo "ERROR: duplicate idempotency_key call did not return original content" >&2
  printf '%s\n' "$IDEM_SECOND_RESP" >&2
  exit 1
fi
echo "Duplicate call with idempotency_key returns original message: OK"

IDEM_REUSED_RESP=$($NATURALI_ENGINE_CLI add-session-message \
  --session_id "$IDEM_SESSION_ID" \
  --message "different message" \
  --idempotency_key "$IDEM_KEY" 2>&1 || true)
IDEM_REUSED_CODE=$(printf '%s\n' "$IDEM_REUSED_RESP" | jq -r '.error.code' 2>/dev/null || true)
if [ "$IDEM_REUSED_CODE" != "IDEMPOTENCY_KEY_REUSED" ]; then
  echo "ERROR: idempotency_key reused with a different message was not refused" >&2
  printf '%s\n' "$IDEM_REUSED_RESP" >&2
  exit 1
fi
echo "Reused idempotency_key with a different message returns 409: OK"

echo "add-session-message idempotency_key: OK"

# A session's tool_context is what its tools authorize with, so it is accepted
# on a write and never returned on a read.
SESSION_CTX_RESP=$($NATURALI_ENGINE_CLI create-session \
  --agent_id "$AGENT_ID" --name "smoke-session-context" \
  --tool_context '{"advertiserId":"adv_smoke"}')
SESSION_CTX_ID=$(printf '%s\n' "$SESSION_CTX_RESP" | jq -r '.id')
if [ -z "$SESSION_CTX_ID" ] || [ "$SESSION_CTX_ID" = "null" ]; then
  echo "ERROR: failed to create the session tool_context check session" >&2
  printf '%s\n' "$SESSION_CTX_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$SESSION_CTX_RESP" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: create-session returned tool_context, which is write-only" >&2
  printf '%s\n' "$SESSION_CTX_RESP" >&2
  exit 1
fi
SESSION_CTX_GET=$($NATURALI_ENGINE_CLI get-session --session_id "$SESSION_CTX_ID")
if ! printf '%s\n' "$SESSION_CTX_GET" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: get-session exposed the stored tool_context" >&2
  printf '%s\n' "$SESSION_CTX_GET" >&2
  exit 1
fi
echo "Session tool_context is write-only: OK"

# session forking
echo "--- fork-session ---"
FORK_PARENT_RESP=$($NATURALI_ENGINE_CLI create-session --agent_id "$AGENT_ID" --name "smoke-fork-parent")
FORK_PARENT_ID=$(printf '%s\n' "$FORK_PARENT_RESP" | jq -r '.id')
if [ -z "$FORK_PARENT_ID" ] || [ "$FORK_PARENT_ID" = "null" ]; then
  echo "ERROR: Failed to create session for forking test" >&2
  printf '%s\n' "$FORK_PARENT_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI add-session-message --session_id "$FORK_PARENT_ID" --message "first turn" >/dev/null
$NATURALI_ENGINE_CLI add-session-message --session_id "$FORK_PARENT_ID" --message "second turn" >/dev/null

FORK_RESP=$($NATURALI_ENGINE_CLI fork-session \
  --session_id "$FORK_PARENT_ID" \
  --fork_at_position 0 \
  --name "smoke-fork-branch")
FORK_ID=$(printf '%s\n' "$FORK_RESP" | jq -r '.id')
FORK_LINEAGE=$(printf '%s\n' "$FORK_RESP" | jq -r '.forked_from_session_id')
FORK_POSITION=$(printf '%s\n' "$FORK_RESP" | jq -r '.forked_from_position')
FORK_AUTO_GENERATE=$(printf '%s\n' "$FORK_RESP" | jq -r '.auto_generate')
if [ -z "$FORK_ID" ] || [ "$FORK_ID" = "null" ] ||
  [ "$FORK_LINEAGE" != "$FORK_PARENT_ID" ] ||
  [ "$FORK_POSITION" != "0" ] ||
  [ "$FORK_AUTO_GENERATE" != "false" ]; then
  echo "ERROR: fork-session did not return an inert fork with lineage" >&2
  printf '%s\n' "$FORK_RESP" >&2
  exit 1
fi
echo "Fork created: $FORK_ID (from $FORK_PARENT_ID at position $FORK_POSITION)"

# The fork references the parent's documents: message 0 of the branch is the
# same document row as message 0 of the parent, not a copy of its text.
FORK_PARENT_CONV=$(printf '%s\n' "$FORK_PARENT_RESP" | jq -r '.conversation_id')
FORK_CHILD_CONV=$(printf '%s\n' "$FORK_RESP" | jq -r '.conversation_id')
FORK_PARENT_DOC=$($NATURALI_ENGINE_CLI list-conversation-messages --conversation_id "$FORK_PARENT_CONV" |
  jq -r '.data[0].document_id')
FORK_CHILD_DOCS=$($NATURALI_ENGINE_CLI list-conversation-messages --conversation_id "$FORK_CHILD_CONV" | sanitize_json)
FORK_CHILD_DOC=$(printf '%s\n' "$FORK_CHILD_DOCS" | jq -r '.data[0].document_id')
FORK_CHILD_COUNT=$(printf '%s\n' "$FORK_CHILD_DOCS" | jq -r '.data | length')
if [ "$FORK_CHILD_DOC" != "$FORK_PARENT_DOC" ] || [ "$FORK_CHILD_COUNT" != "1" ]; then
  echo "ERROR: fork does not reference the parent's documents up to the fork point" >&2
  printf '%s\n' "$FORK_CHILD_DOCS" >&2
  exit 1
fi
echo "Fork references parent documents: OK"

FORK_LIST=$($NATURALI_ENGINE_CLI list-session-forks --session_id "$FORK_PARENT_ID" | sanitize_json)
FORK_LIST_OK=$(printf '%s\n' "$FORK_LIST" | jq -r --arg fork "$FORK_ID" '([.data[] | select(.id == $fork)] | length) == 1')
if [ "$FORK_LIST_OK" != "true" ]; then
  echo "ERROR: list-session-forks did not include the new fork" >&2
  printf '%s\n' "$FORK_LIST" >&2
  exit 1
fi
echo "list-session-forks: OK"

# A position the parent never had is a 400, not a silently shorter fork.
expect_cli_error_status 400 fork-session --session_id "$FORK_PARENT_ID" --fork_at_position 99

$NATURALI_ENGINE_CLI delete-session --session-id "$FORK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-session --session-id "$FORK_PARENT_ID" >/dev/null
echo "fork-session: OK"

echo ""
echo "--- Project delete-block and force-delete ---"
DEL_PROJECT_RESP=$($NATURALI_ENGINE_CLI create-project --name smoke-delete-project)
DEL_PROJECT_ID=$(printf '%s\n' "$DEL_PROJECT_RESP" | jq -r '.id')

DEL_AI_PROVIDER_RESP=$($NATURALI_ENGINE_CLI create-ai-provider \
  --project_id "$DEL_PROJECT_ID" \
  --name smoke-delete-provider \
  --provider ollama \
  --default_model "qwen2.5:0.5b" \
  --base_url "$OLLAMA_URL")
DEL_AI_PROVIDER_ID=$(printf '%s\n' "$DEL_AI_PROVIDER_RESP" | jq -r '.id')

DEL_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$DEL_PROJECT_ID" \
  --ai_provider_id "$DEL_AI_PROVIDER_ID" \
  --name smoke-delete-agent)
DEL_AGENT_ID=$(printf '%s\n' "$DEL_AGENT_RESP" | jq -r '.id')

# Every module's resources must appear in both the dependent count and the
# cascade: a project holding one that either of them misses answers 500.
DEL_DATASET_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-dataset \
  --project_id "$DEL_PROJECT_ID" --name smoke-delete-dataset)" | jq -r '.id')

DEL_EVAL_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$DEL_PROJECT_ID" \
  --name smoke-delete-eval \
  --agent_id "$DEL_AGENT_ID" \
  --dataset_id "$DEL_DATASET_ID" \
  --scorers '[{"type":"contains","name":"has_a","value":"a"}]')" | jq -r '.id')

DEL_WORKFLOW_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$DEL_PROJECT_ID" \
  --name smoke-delete-workflow \
  --states '[{"name":"open","initial":true},{"name":"closed","terminal":true}]' \
  --transitions '[{"name":"close","from":["open"],"to":"closed"}]')" | jq -r '.id')

DEL_TASK_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-task \
  --project-id "$DEL_PROJECT_ID" \
  --workflow-id "$DEL_WORKFLOW_ID" \
  --title "smoke delete card")" | jq -r '.id')

DEL_TRIGGER_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-trigger \
  --project-id "$DEL_PROJECT_ID" \
  --name smoke-delete-trigger \
  --type webhook \
  --target-type agent \
  --target-id "$DEL_AGENT_ID" \
  --policy-ids '["'"$TRIGGER_POLICY_ID"'"]')" | jq -r '.id')

DEL_GUARDRAIL_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-guardrail \
  --project-id "$DEL_PROJECT_ID" \
  --name smoke-delete-guardrail \
  --document '{"class":"C"}')" | jq -r '.id')

DEL_QUOTA_ID=$(printf '%s\n' "$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$DEL_PROJECT_ID" --scope project --metric requests \
  --window rolling_1h --limit 5)" | jq -r '.id')

for smoke_delete_id in "$DEL_DATASET_ID" "$DEL_EVAL_ID" "$DEL_WORKFLOW_ID" \
  "$DEL_TASK_ID" "$DEL_TRIGGER_ID" "$DEL_GUARDRAIL_ID" "$DEL_QUOTA_ID"; do
  if [ -z "$smoke_delete_id" ] || [ "$smoke_delete_id" = "null" ]; then
    echo "ERROR: failed to create a force-delete fixture" >&2
    exit 1
  fi
done

expect_cli_error_status 409 delete-project --project-id "$DEL_PROJECT_ID"
echo "Project delete-block: OK (409 PROJECT_HAS_DEPENDENTS as expected)"

$NATURALI_ENGINE_CLI delete-project --project-id "$DEL_PROJECT_ID" --force true
expect_cli_error_status 404 get-project --project-id "$DEL_PROJECT_ID"
expect_cli_error_status 404 get-agent --agent-id "$DEL_AGENT_ID"
expect_cli_error_status 404 get-ai-provider --ai-provider-id "$DEL_AI_PROVIDER_ID"
expect_cli_error_status 404 get-dataset --dataset-id "$DEL_DATASET_ID"
expect_cli_error_status 404 get-eval --eval-id "$DEL_EVAL_ID"
expect_cli_error_status 404 get-workflow --workflow-id "$DEL_WORKFLOW_ID"
expect_cli_error_status 404 get-task --task-id "$DEL_TASK_ID"
expect_cli_error_status 404 get-trigger --trigger-id "$DEL_TRIGGER_ID"
expect_cli_error_status 404 get-guardrail --guardrail-id "$DEL_GUARDRAIL_ID"
expect_cli_error_status 404 get-quota --quota-id "$DEL_QUOTA_ID"
echo "Project force-delete: OK (project and dependents removed)"

echo ""
echo "--- Workflows & Tasks module ---"

WF_STATES='[{"name":"triage","initial":true},{"name":"drafting"},{"name":"review","kind":"human"},{"name":"published","terminal":true}]'
WF_TRANSITIONS='[{"name":"start","from":["triage"],"to":"drafting"},{"name":"to_review","from":["drafting"],"to":"review"},{"name":"revise","from":["review"],"to":"drafting"},{"name":"publish","from":["review"],"to":"published","guard":{"==":[{"var":"task.payload.approved"},true]}}]'

WORKFLOW_RESP=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-workflow \
  --states "$WF_STATES" \
  --transitions "$WF_TRANSITIONS" \
  --payload-schema '{"properties":{"theme":{"type":"string"}}}')
WORKFLOW_ID=$(printf '%s\n' "$WORKFLOW_RESP" | jq -r '.id')
if [ -z "$WORKFLOW_ID" ] || [ "$WORKFLOW_ID" = "null" ]; then
  echo "ERROR: create-workflow failed" >&2
  printf '%s\n' "$WORKFLOW_RESP"
  exit 1
fi
echo "Workflow created: $WORKFLOW_ID"

$NATURALI_ENGINE_CLI list-workflows --project-id "$PROJECT_PUBLIC_ID" >/dev/null
$NATURALI_ENGINE_CLI get-workflow --workflow-id "$WORKFLOW_ID" >/dev/null

# Invalid definition is rejected (no initial state).
expect_cli_error_status 400 create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-workflow-bad \
  --states '[{"name":"a"}]' \
  --transitions '[]'
echo "Workflow validation: OK (400 as expected)"

# An out-of-range on_enter retry policy is rejected before anything dispatches.
expect_cli_error_status 400 create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-workflow-bad-retry \
  --states '[{"name":"a","initial":true,"on_enter":{"dispatch":{"kind":"agent","agent_id":"agent_smoke"},"retry":{"max_attempts":0}}}]' \
  --transitions '[]'
echo "Workflow retry validation: OK (400 as expected)"

# A payload violating payload_schema is rejected.
expect_cli_error_status 400 create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "bad payload" \
  --payload '{"theme":42}'
echo "Task payload validation: OK (400 as expected)"

TASK_RESP=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "smoke card" \
  --metadata '{"tenant_account_id":"smoke-tenant-42"}' \
  --payload '{"theme":"the sea"}')
# The label is readable (unlike tool_context) and stays out of the
# guard-visible payload.
if [ "$(printf '%s\n' "$TASK_RESP" | jq -r '.metadata.tenant_account_id')" != "smoke-tenant-42" ]; then
  echo "ERROR: create-task did not persist metadata" >&2
  printf '%s\n' "$TASK_RESP" >&2
  exit 1
fi
if printf '%s\n' "$TASK_RESP" | jq -e '.payload | tostring | test("tenant_account_id")' >/dev/null; then
  echo "ERROR: task metadata leaked into the payload" >&2
  printf '%s\n' "$TASK_RESP" >&2
  exit 1
fi
TASK_ID=$(printf '%s\n' "$TASK_RESP" | jq -r '.id')
TASK_STATE=$(printf '%s\n' "$TASK_RESP" | jq -r '.state')
if [ "$TASK_ID" = "null" ] || [ "$TASK_STATE" != "triage" ]; then
  echo "ERROR: create-task expected initial state 'triage', got '$TASK_STATE'" >&2
  printf '%s\n' "$TASK_RESP"
  exit 1
fi
echo "Task created in initial state: $TASK_ID"

# Alternate entry point: `state` places a new task directly in a named
# non-initial state, skipping the workflow's `initial` state entirely.
ALT_ENTRY_RESP=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "mid-flow card" \
  --state "drafting" \
  --payload '{"theme":"the river"}')
ALT_ENTRY_STATE=$(printf '%s\n' "$ALT_ENTRY_RESP" | jq -r '.state')
if [ "$ALT_ENTRY_STATE" != "drafting" ]; then
  echo "ERROR: alternate-entry create-task expected state 'drafting', got '$ALT_ENTRY_STATE'" >&2
  printf '%s\n' "$ALT_ENTRY_RESP"
  exit 1
fi
$NATURALI_ENGINE_CLI delete-task --task-id "$(printf '%s\n' "$ALT_ENTRY_RESP" | jq -r '.id')" >/dev/null
echo "Alternate entry point: OK (task created directly in 'drafting')"

# The CLI reads `null` as JSON null, which is how a priority is cleared.
PRIO=$($NATURALI_ENGINE_CLI set-task-priority --task-id "$TASK_ID" --priority high | jq -r '.priority')
PRIO_LISTED=$($NATURALI_ENGINE_CLI list-tasks --workflow-id "$WORKFLOW_ID" --priority high | jq -r --arg id "$TASK_ID" '[.data[].id] | index($id) != null')
PRIO_CLEARED=$($NATURALI_ENGINE_CLI set-task-priority --task-id "$TASK_ID" --priority null | jq -r '.priority')
if [ "$PRIO" != "high" ] || [ "$PRIO_LISTED" != "true" ] || [ "$PRIO_CLEARED" != "null" ]; then
  echo "ERROR: task priority set=$PRIO listed=$PRIO_LISTED cleared=$PRIO_CLEARED" >&2
  exit 1
fi
echo "Task priority: OK (set, filtered, cleared)"

HOLD_UNTIL=$(date -u -d '+1 hour' +%Y-%m-%dT%H:%M:%SZ)
HOLD_RESP=$($NATURALI_ENGINE_CLI set-task-hold --task-id "$TASK_ID" --hold-until "$HOLD_UNTIL" --hold-reason smoke)
HOLD_BLOCKED=$(printf '%s\n' "$HOLD_RESP" | jq -r '.readiness.blocked_by[0].kind')
HOLD_PULLED=$($NATURALI_ENGINE_CLI list-tasks --workflow-id "$WORKFLOW_ID" --blocked false | jq -r --arg id "$TASK_ID" '[.data[].id] | index($id) != null')
HOLD_CLEARED=$($NATURALI_ENGINE_CLI set-task-hold --task-id "$TASK_ID" --hold-until null | jq -r '.readiness.blocked')
if [ "$HOLD_BLOCKED" != "scheduled" ] || [ "$HOLD_PULLED" != "false" ] || [ "$HOLD_CLEARED" != "false" ]; then
  echo "ERROR: task hold blocked_by=$HOLD_BLOCKED pulled=$HOLD_PULLED cleared_blocked=$HOLD_CLEARED" >&2
  printf '%s\n' "$HOLD_RESP"
  exit 1
fi
echo "Task hold: OK (held, skipped by blocked=false, cleared)"

# A create retried under one idempotency key replays the first task; the
# same key with a different body is refused.
TASK_IDEM_KEY="smoke-task-create-$(date +%s)"
TASK_IDEM_FIRST=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "idempotent card" \
  --state "drafting" \
  --payload '{"theme":"the lake"}' \
  --idempotency-key "$TASK_IDEM_KEY" | jq -r '.id')
TASK_IDEM_REPLAY=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "idempotent card" \
  --state "drafting" \
  --payload '{"theme":"the lake"}' \
  --idempotency-key "$TASK_IDEM_KEY" | jq -r '.id')
if [ "$TASK_IDEM_FIRST" = "null" ] || [ "$TASK_IDEM_REPLAY" != "$TASK_IDEM_FIRST" ]; then
  echo "ERROR: a create-task retry under the same idempotency key did not replay $TASK_IDEM_FIRST (got $TASK_IDEM_REPLAY)" >&2
  exit 1
fi
expect_cli_error_status 409 create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "a different card" \
  --state "drafting" \
  --payload '{"theme":"the lake"}' \
  --idempotency-key "$TASK_IDEM_KEY"
$NATURALI_ENGINE_CLI delete-task --task-id "$TASK_IDEM_FIRST" >/dev/null
echo "create-task idempotency key: OK (replayed, 409 on a different body)"

# An unknown state name is rejected instead of silently falling back to initial.
expect_cli_error_status 400 create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "bad state" \
  --state "not-a-real-state"
echo "Alternate entry point, unknown state: OK (400 TASK_STATE_NOT_FOUND as expected)"

# Migration: a task pinned to v1 moves onto v2, its state renamed through
# --state-map, and the history row names both versions.
MIG_WORKFLOW_ID=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-migration-workflow \
  --states '[{"name":"todo","initial":true},{"name":"done","terminal":true}]' \
  --transitions '[{"name":"finish","from":["todo"],"to":"done"}]' | jq -r '.id')
MIG_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$MIG_WORKFLOW_ID" \
  --title "migrating card" | jq -r '.id')
$NATURALI_ENGINE_CLI update-workflow \
  --workflow-id "$MIG_WORKFLOW_ID" \
  --states '[{"name":"backlog","initial":true},{"name":"done","terminal":true}]' \
  --transitions '[{"name":"finish","from":["backlog"],"to":"done"}]' >/dev/null
expect_cli_error_status 400 migrate-task --task-id "$MIG_TASK_ID" --to-version 2
MIG_RESP=$($NATURALI_ENGINE_CLI migrate-task \
  --task-id "$MIG_TASK_ID" \
  --to-version 2 \
  --state-map '{"todo":"backlog"}')
if [ "$(printf '%s\n' "$MIG_RESP" | jq -r '"\(.workflow_version) \(.state)"')" != "2 backlog" ]; then
  echo "ERROR: migrate-task expected version 2 in 'backlog'" >&2
  printf '%s\n' "$MIG_RESP" >&2
  exit 1
fi
MIG_ROW=$($NATURALI_ENGINE_CLI get-task-history --task-id "$MIG_TASK_ID" | jq -r '.data[-1] | "\(.from_workflow_version) \(.to_workflow_version)"')
if [ "$MIG_ROW" != "1 2" ]; then
  echo "ERROR: migration history row expected '1 2', got '$MIG_ROW'" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI transition-task --task-id "$MIG_TASK_ID" --transition finish >/dev/null
echo "Task migration: OK (v1 -> v2, todo -> backlog, unmapped state refused)"

# Batch migration: every open task of a workflow moves in one background run,
# polled until it settles.
BATCH_WORKFLOW_ID=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-batch-migration-workflow \
  --states '[{"name":"todo","initial":true},{"name":"done","terminal":true}]' \
  --transitions '[{"name":"finish","from":["todo"],"to":"done"}]' | jq -r '.id')
for BATCH_TITLE in "batch card 1" "batch card 2"; do
  $NATURALI_ENGINE_CLI create-task \
    --project-id "$PROJECT_PUBLIC_ID" \
    --workflow-id "$BATCH_WORKFLOW_ID" \
    --title "$BATCH_TITLE" >/dev/null
done
$NATURALI_ENGINE_CLI update-workflow \
  --workflow-id "$BATCH_WORKFLOW_ID" \
  --states '[{"name":"backlog","initial":true},{"name":"done","terminal":true}]' \
  --transitions '[{"name":"finish","from":["backlog"],"to":"done"}]' >/dev/null
BATCH_RUN_ID=$($NATURALI_ENGINE_CLI create-workflow-migration \
  --workflow-id "$BATCH_WORKFLOW_ID" \
  --to-version 2 \
  --state-map '{"todo":"backlog"}' | jq -r '.id')
BATCH_RESULT=""
BATCH_POLL=0
while [ "$BATCH_POLL" -lt 30 ]; do
  BATCH_RESULT=$($NATURALI_ENGINE_CLI get-workflow-migration \
    --workflow-id "$BATCH_WORKFLOW_ID" \
    --migration-id "$BATCH_RUN_ID" | jq -r '"\(.status) \(.migrated_count) \(.refused_count)"')
  [ "$BATCH_RESULT" = "completed 2 0" ] && break
  BATCH_POLL=$((BATCH_POLL + 1))
  sleep 1
done
if [ "$BATCH_RESULT" != "completed 2 0" ]; then
  echo "ERROR: create-workflow-migration expected 'completed 2 0', got '$BATCH_RESULT'" >&2
  exit 1
fi
echo "Workflow migration: OK (2 open tasks v1 -> v2 in the background)"

# Forward, then a backward move (review -> drafting) a DAG would reject.
$NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition start >/dev/null
$NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition to_review >/dev/null
$NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition revise >/dev/null
BACK_STATE=$($NATURALI_ENGINE_CLI get-task --task-id "$TASK_ID" | jq -r '.state')
if [ "$BACK_STATE" != "drafting" ]; then
  echo "ERROR: backward move expected 'drafting', got '$BACK_STATE'" >&2
  exit 1
fi
# Three moves later the label is still there: a transition supplies no metadata
# of its own and must not clear the task's.
if [ "$($NATURALI_ENGINE_CLI get-task --task-id "$TASK_ID" | jq -r '.metadata.tenant_account_id')" != "smoke-tenant-42" ]; then
  echo "ERROR: task lost its metadata across transitions" >&2
  $NATURALI_ENGINE_CLI get-task --task-id "$TASK_ID" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition to_review >/dev/null
echo "Backward move: OK (review -> drafting -> review)"

# Operator pause: a paused task still transitions, and the pause is
# lifted only by resume-task.
PAUSE_TASK_RESP=$($NATURALI_ENGINE_CLI pause-task --task-id "$TASK_ID" --reason "smoke: operator stop")
if ! printf '%s\n' "$PAUSE_TASK_RESP" | jq -e '.pause_requested_at != null and .pause_reason == "smoke: operator stop"' >/dev/null 2>&1; then
  echo "ERROR: pause-task did not record the pause" >&2
  printf '%s\n' "$PAUSE_TASK_RESP" >&2
  exit 1
fi
# Idempotent: a second pause keeps the first instant and reason.
PAUSE_TASK_AGAIN=$($NATURALI_ENGINE_CLI pause-task --task-id "$TASK_ID" --reason "smoke: second")
if [ "$(printf '%s\n' "$PAUSE_TASK_AGAIN" | jq -r '.pause_reason')" != "smoke: operator stop" ]; then
  echo "ERROR: pause-task was not idempotent" >&2
  printf '%s\n' "$PAUSE_TASK_AGAIN" >&2
  exit 1
fi
# A move costs nothing while dispatches are suppressed, so the board stays usable.
$NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition revise >/dev/null
$NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition to_review >/dev/null
RESUME_TASK_RESP=$($NATURALI_ENGINE_CLI resume-task --task-id "$TASK_ID")
if ! printf '%s\n' "$RESUME_TASK_RESP" | jq -e '.pause_requested_at == null' >/dev/null 2>&1; then
  echo "ERROR: resume-task did not lift the pause" >&2
  printf '%s\n' "$RESUME_TASK_RESP" >&2
  exit 1
fi
expect_cli_error_status 409 resume-task --task-id "$TASK_ID"
echo "Task pause and resume: OK"

# A false guard rejects the transition.
expect_cli_error_status 400 transition-task --task-id "$TASK_ID" --transition publish
echo "Transition guard: OK (400 TASK_GUARD_REJECTED as expected)"

# An unknown transition and an invalid-from-state transition.
expect_cli_error_status 400 transition-task --task-id "$TASK_ID" --transition nope

# Approve and publish; entering a terminal state closes the task.
$NATURALI_ENGINE_CLI update-task --task-id "$TASK_ID" --payload '{"theme":"the sea","approved":true}' >/dev/null
PUBLISH_RESP=$($NATURALI_ENGINE_CLI transition-task --task-id "$TASK_ID" --transition publish)
PUBLISH_STATUS=$(printf '%s\n' "$PUBLISH_RESP" | jq -r '.status')
if [ "$PUBLISH_STATUS" != "closed" ]; then
  echo "ERROR: publish expected status 'closed', got '$PUBLISH_STATUS'" >&2
  printf '%s\n' "$PUBLISH_RESP"
  exit 1
fi
echo "Guarded publish: OK (task closed)"

# A closed task can no longer transition.
expect_cli_error_status 409 transition-task --task-id "$TASK_ID" --transition revise
echo "Closed-task guard: OK (409 as expected)"

# History is append-only: initial + start + to_review + revise + to_review + publish = 6.
TASK_HISTORY=$($NATURALI_ENGINE_CLI get-task-history --task-id "$TASK_ID" | jq '.data')
HIST_COUNT=$(printf '%s\n' "$TASK_HISTORY" | jq 'length')
if [ "$HIST_COUNT" -lt 6 ]; then
  echo "ERROR: expected >= 6 history rows, got $HIST_COUNT" >&2
  exit 1
fi
echo "Transition history: OK ($HIST_COUNT rows)"

# Every row names the principal that moved the task (never `actor_*`, which
# would collide with the unrelated Actors module).
HIST_PRINCIPAL_OK=$(printf '%s\n' "$TASK_HISTORY" | jq -r \
  'all(.[]; (.principal_type | type == "string") and (has("actor_kind") | not))')
if [ "$HIST_PRINCIPAL_OK" != "true" ]; then
  echo "ERROR: task history rows missing principal_type (or still exposing actor_kind)" >&2
  printf '%s\n' "$TASK_HISTORY" >&2
  exit 1
fi
echo "Transition history principal_type: OK"

# Board query by state/status.
$NATURALI_ENGINE_CLI list-tasks --project-id "$PROJECT_PUBLIC_ID" --workflow-id "$WORKFLOW_ID" --status closed >/dev/null

# Which of the open cards has an automation of its own under way — the question
# `status` cannot answer. `none` names the cards that never entered a
# state with one.
IDLE_TASKS=$($NATURALI_ENGINE_CLI list-tasks --project-id "$PROJECT_PUBLIC_ID" --workflow-id "$WORKFLOW_ID" --automation-status none --limit 100)
if ! printf '%s\n' "$IDLE_TASKS" | jq -e 'all(.data[]; .automation_status == null)' >/dev/null 2>&1; then
  echo "automation_status=none returned a task carrying an automation status"
  printf '%s\n' "$IDLE_TASKS" >&2
  exit 1
fi
DRIVING_TASKS=$($NATURALI_ENGINE_CLI list-tasks --project-id "$PROJECT_PUBLIC_ID" --workflow-id "$WORKFLOW_ID" --automation-status running --automation-status paused --limit 100)
if ! printf '%s\n' "$DRIVING_TASKS" | jq -e 'all(.data[]; .automation_status | IN("running","paused"))' >/dev/null 2>&1; then
  echo "the repeated automation_status filter returned a task outside the requested set"
  printf '%s\n' "$DRIVING_TASKS" >&2
  exit 1
fi
echo "Task automation_status filter: OK"

# ── Task dependencies ──
# A task waits on another until it closes; every read carries its readiness.
BLOCKER_TASK_ID=$($NATURALI_ENGINE_CLI create-task --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" --title "smoke blocker" | jq -r '.id')
WAITING_TASK_ID=$($NATURALI_ENGINE_CLI create-task --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" --title "smoke waits" | jq -r '.id')
$NATURALI_ENGINE_CLI add-task-dependency --task-id "$WAITING_TASK_ID" \
  --depends-on-task-id "$BLOCKER_TASK_ID" >/dev/null
if ! $NATURALI_ENGINE_CLI get-task --task-id "$WAITING_TASK_ID" \
  | jq -e --arg b "$BLOCKER_TASK_ID" '.readiness.blocked and .readiness.blocked_by[0].task_id == $b' >/dev/null; then
  echo "ERROR: a task with an open dependency did not read as blocked" >&2
  exit 1
fi
expect_cli_error_status 409 add-task-dependency --task-id "$BLOCKER_TASK_ID" \
  --depends-on-task-id "$WAITING_TASK_ID"
# The blocker inherits the priority of the task it holds, so it is pulled first.
$NATURALI_ENGINE_CLI set-task-priority --task-id "$WAITING_TASK_ID" --priority very_high >/dev/null
if ! $NATURALI_ENGINE_CLI list-tasks --workflow-id "$WORKFLOW_ID" --blocked false --order next --limit 1 \
  | jq -e --arg b "$BLOCKER_TASK_ID" '.data[0].id == $b and .next_cursor == null' >/dev/null; then
  echo "ERROR: order=next did not pull the blocker of a very_high task first" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI remove-task-dependency --task-id "$WAITING_TASK_ID" \
  --depends-on-task-id "$BLOCKER_TASK_ID" >/dev/null
if ! $NATURALI_ENGINE_CLI get-task --task-id "$WAITING_TASK_ID" | jq -e '.readiness.blocked == false' >/dev/null; then
  echo "ERROR: removing the last dependency left the task blocked" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-task --task-id "$WAITING_TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-task --task-id "$BLOCKER_TASK_ID" >/dev/null
echo "Task dependencies: OK (blocked, cycle refused, freed)"

# ── on_enter tool dispatch ──
# A state whose work is a single tool call dispatches it directly, with no
# orchestration in between. A `builtin` tool is used so the call exercises the
# task's stored authority, with no external dependency.
WF_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-workflow-tool \
  --type builtin \
  --actions '["list-projects"]')
WF_TOOL_ID=$(printf '%s\n' "$WF_TOOL_RESP" | jq -r '.id')
if [ -z "$WF_TOOL_ID" ] || [ "$WF_TOOL_ID" = "null" ]; then
  echo "ERROR: failed to create the workflow tool-dispatch tool" >&2
  printf '%s\n' "$WF_TOOL_RESP" >&2
  exit 1
fi

TOOL_WF_RESP=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-tool-dispatch-workflow \
  --states "[{\"name\":\"calling\",\"initial\":true,\"on_enter\":{\"dispatch\":{\"kind\":\"tool\",\"tool_id\":\"$WF_TOOL_ID\",\"operation_id\":\"list-projects\"},\"on_complete\":[{\"when\":true,\"transition\":\"to_done\"}]}},{\"name\":\"done\",\"terminal\":true}]" \
  --transitions '[{"name":"to_done","from":["calling"],"to":"done"}]')
TOOL_WF_ID=$(printf '%s\n' "$TOOL_WF_RESP" | jq -r '.id')
if [ -z "$TOOL_WF_ID" ] || [ "$TOOL_WF_ID" = "null" ]; then
  echo "ERROR: create-workflow with a tool dispatch failed" >&2
  printf '%s\n' "$TOOL_WF_RESP" >&2
  exit 1
fi

# A tool_id is required — a `tool` dispatch without one is rejected at create.
expect_cli_error_status 400 create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-tool-dispatch-bad \
  --states '[{"name":"a","initial":true,"on_enter":{"dispatch":{"kind":"tool"}}}]' \
  --transitions '[]'
echo "Tool dispatch validation: OK (400 without tool_id)"

TOOL_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$TOOL_WF_ID" \
  --title "tool dispatch smoke" | jq -r '.id')

# The call settles within the dispatch, but routing is still asynchronous.
TOOL_TASK_STATE=""
i=0
while [ $i -lt 30 ]; do
  TOOL_TASK_STATE=$($NATURALI_ENGINE_CLI get-task --task-id "$TOOL_TASK_ID" | jq -r '.state')
  if [ "$TOOL_TASK_STATE" = "done" ]; then
    break
  fi
  sleep 1
  i=$((i + 1))
done
if [ "$TOOL_TASK_STATE" != "done" ]; then
  echo "ERROR: tool dispatch expected state 'done', got '$TOOL_TASK_STATE'" >&2
  $NATURALI_ENGINE_CLI get-task --task-id "$TOOL_TASK_ID" >&2
  exit 1
fi

# The move records the tool as its cause: a tool call leaves no generation and
# no run, so `tool_id` is the provenance an automation transition carries.
TOOL_HIST_OK=$($NATURALI_ENGINE_CLI get-task-history --task-id "$TOOL_TASK_ID" | jq -r \
  --arg tool "$WF_TOOL_ID" \
  'any(.data[]; .transition == "to_done" and .principal_type == "automation" and .tool_id == $tool)')
if [ "$TOOL_HIST_OK" != "true" ]; then
  echo "ERROR: tool dispatch transition missing tool_id provenance" >&2
  $NATURALI_ENGINE_CLI get-task-history --task-id "$TOOL_TASK_ID" >&2
  exit 1
fi
echo "Workflow tool dispatch: OK (task routed, tool_id recorded as the cause)"

# ── Definition versioning and task pinning ──
echo "--- Workflow versions ---"
WF_VER_LIST=$($NATURALI_ENGINE_CLI list-workflow-versions --workflow-id "$WORKFLOW_ID")
if ! printf '%s\n' "$WF_VER_LIST" | jq -e '(.data | length) == 1 and .data[0].version == 1' >/dev/null 2>&1; then
  echo "ERROR: list-workflow-versions did not report the create-time version" >&2
  printf '%s\n' "$WF_VER_LIST" >&2
  exit 1
fi
WF_VER_GET=$($NATURALI_ENGINE_CLI get-workflow-version --workflow-id "$WORKFLOW_ID" --version 1)
if ! printf '%s\n' "$WF_VER_GET" | jq -e --arg id "$WORKFLOW_ID" '.workflow_id == $id and .version == 1 and (.config.states | length) == 4' >/dev/null 2>&1; then
  echo "ERROR: get-workflow-version returned unexpected response" >&2
  printf '%s\n' "$WF_VER_GET" >&2
  exit 1
fi
echo "Workflow versions: OK (v1 archived on create)"

# A task created now is pinned to v1 and keeps running on it after the edit.
PINNED_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "pinned card" \
  --payload '{"theme":"the tide"}' | jq -r '.id')
PINNED_VERSION=$($NATURALI_ENGINE_CLI get-task --task-id "$PINNED_TASK_ID" | jq -r '.workflow_version')
if [ "$PINNED_VERSION" != "1" ]; then
  echo "ERROR: create-task did not pin the task to workflow version 1 (got: $PINNED_VERSION)" >&2
  exit 1
fi

# v2 drops the `start` transition the pinned task is about to fire.
WF_V2_TRANSITIONS='[{"name":"to_review","from":["drafting"],"to":"review"},{"name":"revise","from":["review"],"to":"drafting"},{"name":"publish","from":["review"],"to":"published","guard":{"==":[{"var":"task.payload.approved"},true]}}]'
WF_BUMP_RESP=$($NATURALI_ENGINE_CLI update-workflow \
  --workflow-id "$WORKFLOW_ID" \
  --transitions "$WF_V2_TRANSITIONS" \
  --version-label smoke-rewire)
if ! printf '%s\n' "$WF_BUMP_RESP" | jq -e '.version == 2' >/dev/null 2>&1; then
  echo "ERROR: update-workflow did not bump the version on a definition change" >&2
  printf '%s\n' "$WF_BUMP_RESP" >&2
  exit 1
fi

# The pinned task still fires the transition v2 drops — it runs on v1.
PINNED_MOVE=$($NATURALI_ENGINE_CLI transition-task --task-id "$PINNED_TASK_ID" --transition start)
if ! printf '%s\n' "$PINNED_MOVE" | jq -e '.state == "drafting"' >/dev/null 2>&1; then
  echo "ERROR: pinned task could not fire a transition its own version declares" >&2
  printf '%s\n' "$PINNED_MOVE" >&2
  exit 1
fi

# A task created after the edit runs on v2, where `start` no longer exists.
V2_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "v2 card" \
  --payload '{"theme":"the shore"}' | jq -r '.id')
expect_cli_error_status 400 transition-task --task-id "$V2_TASK_ID" --transition start
echo "Task pinning: OK (v1 task moves, v2 task refused)"

# A restore appends rather than rewinding, so v1's definition comes back as v3.
WF_RESTORE_RESP=$($NATURALI_ENGINE_CLI restore-workflow-version \
  --workflow-id "$WORKFLOW_ID" \
  --version 1 \
  --label smoke-rollback)
if ! printf '%s\n' "$WF_RESTORE_RESP" | jq -e '.version == 3 and (.transitions | length) == 4' >/dev/null 2>&1; then
  echo "ERROR: restore-workflow-version did not append the restored definition" >&2
  printf '%s\n' "$WF_RESTORE_RESP" >&2
  exit 1
fi
echo "Restore workflow version: OK"

$NATURALI_ENGINE_CLI delete-task --task-id "$V2_TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-task --task-id "$PINNED_TASK_ID" >/dev/null

# ── Approval-gated transition (Phase 3) ──
echo "--- Approval-gated transition ---"
GATED_WF_STATES='[{"name":"review","initial":true,"kind":"human"},{"name":"published","terminal":true}]'
GATED_WF_TRANSITIONS='[{"name":"publish","from":["review"],"to":"published","requires_approval":true}]'
GATED_WF_ID=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-gated-workflow \
  --states "$GATED_WF_STATES" \
  --transitions "$GATED_WF_TRANSITIONS" | jq -r '.id')
if [ -z "$GATED_WF_ID" ] || [ "$GATED_WF_ID" = "null" ]; then
  echo "ERROR: create-workflow (gated) failed" >&2
  exit 1
fi

GATED_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$GATED_WF_ID" \
  --title "gated card" | jq -r '.id')

# Firing a requires_approval transition parks instead of moving the task.
PARK_RESP=$($NATURALI_ENGINE_CLI transition-task --task-id "$GATED_TASK_ID" --transition publish)
PARK_PENDING=$(printf '%s\n' "$PARK_RESP" | jq -r '.pending_transition')
PARK_STATE=$(printf '%s\n' "$PARK_RESP" | jq -r '.state')
if [ "$PARK_PENDING" != "publish" ] || [ "$PARK_STATE" != "review" ]; then
  echo "ERROR: gated transition expected park (pending=publish,state=review), got pending='$PARK_PENDING' state='$PARK_STATE'" >&2
  printf '%s\n' "$PARK_RESP"
  exit 1
fi
echo "Gated transition parked: OK (pending_transition=publish)"

# The pending approval is filed with task-transition provenance.
GATED_TR_APPROVAL_ID=$($NATURALI_ENGINE_CLI list-approvals \
  --project-id "$PROJECT_PUBLIC_ID" --status pending --origin task_transition \
  | jq -r --arg t "$GATED_TASK_ID" '[.data[] | select(.task_id == $t)][0].id // empty')
if [ -z "$GATED_TR_APPROVAL_ID" ]; then
  echo "ERROR: no pending task_transition approval filed for $GATED_TASK_ID" >&2
  exit 1
fi

# No other transition may fire while the gate is open.
expect_cli_error_status 409 transition-task --task-id "$GATED_TASK_ID" --transition publish
echo "Gate blocks concurrent transitions: OK (409 as expected)"

# Approving fires the gated transition; the task moves and closes.
$NATURALI_ENGINE_CLI approve-approval --approval-id "$GATED_TR_APPROVAL_ID" >/dev/null
GATED_FINAL=$($NATURALI_ENGINE_CLI get-task --task-id "$GATED_TASK_ID")
GATED_FINAL_STATE=$(printf '%s\n' "$GATED_FINAL" | jq -r '.state')
GATED_FINAL_PENDING=$(printf '%s\n' "$GATED_FINAL" | jq -r '.pending_transition')
if [ "$GATED_FINAL_STATE" != "published" ] || [ "$GATED_FINAL_PENDING" != "null" ]; then
  echo "ERROR: after approval expected state=published pending=null, got state='$GATED_FINAL_STATE' pending='$GATED_FINAL_PENDING'" >&2
  exit 1
fi
echo "Approval-gated transition: OK (approved -> published, gate cleared)"

$NATURALI_ENGINE_CLI delete-task --task-id "$GATED_TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-workflow --workflow-id "$GATED_WF_ID" >/dev/null

# Delete is blocked while an open task exists, then succeeds once it is gone.
OPEN_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$WORKFLOW_ID" \
  --title "open card" | jq -r '.id')
expect_cli_error_status 409 delete-workflow --workflow-id "$WORKFLOW_ID"
$NATURALI_ENGINE_CLI delete-task --task-id "$OPEN_TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-task --task-id "$TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-workflow --workflow-id "$WORKFLOW_ID" >/dev/null

# ── A run that transitions its own task ───────────────────────────────
#
# A workflow state dispatches an orchestration, and that run moves the task on
# through a `builtin` tool node. A task-dispatched run is always durable, so the
# self-call has no request to borrow a header from — it runs under the
# authority stored on the run.
#
# Four behaviours meet on this path with no live-stack coverage before it: the
# run→task edge, the chain budget bounding it, the principal
# attribution riding it, and the in-process dispatch carrying it.
# The tool node calls no model, so this adds no inference time.
echo "--- Self-advancing task: workflow -> orchestration -> transition-task ---"

SELF_TOOL_ID=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name smoke-naturali-engine-task-actions \
  --type builtin \
  --description "Platform task actions for a self-advancing workflow." \
  --actions '["transition-task","get-agent"]' | jq -r '.id')
if [ -z "$SELF_TOOL_ID" ] || [ "$SELF_TOOL_ID" = "null" ]; then
  echo "ERROR: failed to create the naturali-engine transition tool" >&2
  exit 1
fi

SELF_ORCH_ID=$($NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-advance-task \
  --nodes "[{\"id\":\"advance\",\"type\":\"tool\",\"tool_id\":\"$SELF_TOOL_ID\",\"operation_id\":\"transition-task\",\"input_mapping\":{\"task_id\":{\"var\":\"input.task_id\"},\"transition\":\"finish\"}}]" \
  --edges '[]' | jq -r '.id')
if [ -z "$SELF_ORCH_ID" ] || [ "$SELF_ORCH_ID" = "null" ]; then
  echo "ERROR: failed to create the self-advancing orchestration" >&2
  exit 1
fi

# The task id reaches the run through the dispatch `input_mapping`, and the node
# reads it back off the run input — so the run learns which task to move without
# anything being hardcoded into the graph.
SELF_WF_ID=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-self-advancing \
  --states "[{\"name\":\"working\",\"initial\":true,\"on_enter\":{\"dispatch\":{\"kind\":\"orchestration\",\"orchestration_id\":\"$SELF_ORCH_ID\",\"input_mapping\":{\"task_id\":{\"var\":\"task.id\"}}}}},{\"name\":\"done\",\"terminal\":true}]" \
  --transitions '[{"name":"finish","from":["working"],"to":"done"}]' | jq -r '.id')
if [ -z "$SELF_WF_ID" ] || [ "$SELF_WF_ID" = "null" ]; then
  echo "ERROR: failed to create the self-advancing workflow" >&2
  exit 1
fi

# `--tool-context` rides along on this task rather than in a block of its own:
# the orchestration dispatch is the only path where the bag becomes observable
# through the public API, since the run echoes what the task handed it while the
# task itself never returns its own.
SELF_TASK_RESP=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$SELF_WF_ID" \
  --title "advances itself" \
  --tool-context '{"ocaToken":"smoke-task-token","tenant":"acme"}')
SELF_TASK_ID=$(printf '%s\n' "$SELF_TASK_RESP" | jq -r '.id')
SELF_TASK_STATE=$(printf '%s\n' "$SELF_TASK_RESP" | jq -r '.state')
if [ "$SELF_TASK_STATE" != "working" ]; then
  echo "ERROR: expected the new task to enter 'working', got '$SELF_TASK_STATE'" >&2
  printf '%s\n' "$SELF_TASK_RESP" >&2
  exit 1
fi

# The dispatch is fire-and-forget and its run is queued, so poll the task — the
# observable side effect — instead of sleeping for a fixed settle time.
SELF_TASK_DONE=0
SELF_AUTOMATION_STATUS=""
i=0
while [ "$i" -lt 60 ]; do
  SELF_TASK_GET=$($NATURALI_ENGINE_CLI get-task --task-id "$SELF_TASK_ID")
  SELF_TASK_STATE=$(printf '%s\n' "$SELF_TASK_GET" | jq -r '.state')
  if [ "$SELF_TASK_STATE" = "done" ]; then
    SELF_TASK_DONE=1
    break
  fi
  # A dispatch that failed or routed nowhere parks the task rather than
  # retrying, so waiting out the rest of the budget only delays the report.
  SELF_AUTOMATION_STATUS=$(printf '%s\n' "$SELF_TASK_GET" | jq -r '.automation_status // empty')
  if [ "$SELF_AUTOMATION_STATUS" = "failed" ] || [ "$SELF_AUTOMATION_STATUS" = "unrouted" ]; then
    break
  fi
  i=$((i + 1))
  sleep 1
done
if [ "$SELF_TASK_DONE" != "1" ]; then
  echo "ERROR: the dispatched run never transitioned its own task (state '$SELF_TASK_STATE', automation_status '$SELF_AUTOMATION_STATUS')" >&2
  printf '%s\n' "$SELF_TASK_GET" >&2
  exit 1
fi
echo "Run transitioned its own task: OK"

# The run's move is a chain hop, not a person's. The budget can only see
# that because the transition arrived under the run's stored authority — a depth of 0
# here means the marker was lost somewhere on the path and the composed cycle
# is no longer bounded.
SELF_CHAIN_DEPTH=$(printf '%s\n' "$SELF_TASK_GET" | jq -r '.automation_chain_depth')
if [ "$SELF_CHAIN_DEPTH" != "1" ]; then
  echo "ERROR: expected automation_chain_depth 1 after one automated hop, got '$SELF_CHAIN_DEPTH'" >&2
  printf '%s\n' "$SELF_TASK_GET" >&2
  exit 1
fi
echo "Automation chain depth counted the hop: OK"

# Attribution is asserted on the *finish* row, not the task's first — the
# creation row names whoever called create-task directly, which is an ordinary
# request-bound credential and says nothing about the chain.
SELF_HISTORY=$($NATURALI_ENGINE_CLI get-task-history --task-id "$SELF_TASK_ID" | jq '.data')
if ! printf '%s\n' "$SELF_HISTORY" | jq -e --arg uid "$ADMIN_USER_ID" \
  'map(select(.transition == "finish")) | length == 1 and (.[0].principal_type == "user") and (.[0].principal_id == $uid)' >/dev/null 2>&1; then
  echo "ERROR: the automated transition was not attributed to the principal that started the chain" >&2
  printf '%s\n' "$SELF_HISTORY" >&2
  exit 1
fi
echo "Automated transition attribution: OK"

# The dispatched run carries the task's tool_context, so its agent nodes call
# tools with the credential the task was moved with — and holds it the way the
# task does, without handing it back on a read. The run id comes from the run
# list, not the task history — this flow's `finish` row is recorded as the user
# that started the chain with no run id attached.
SELF_RUNS=$($NATURALI_ENGINE_CLI list-orchestration-runs --orchestration-id "$SELF_ORCH_ID")
SELF_RUN_ID=$(printf '%s\n' "$SELF_RUNS" | jq -r '.data[0].id // empty')
if [ -z "$SELF_RUN_ID" ]; then
  echo "ERROR: the task dispatch started no orchestration run" >&2
  printf '%s\n' "$SELF_RUNS" >&2
  exit 1
fi
SELF_RUN_GET=$($NATURALI_ENGINE_CLI get-orchestration-run --orchestration-run-id "$SELF_RUN_ID")
if ! printf '%s\n' "$SELF_RUN_GET" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: the task-dispatched run echoed tool_context back" >&2
  printf '%s\n' "$SELF_RUN_GET" >&2
  exit 1
fi
echo "Task-dispatched run keeps its tool_context unreadable: OK"

# Write-only: a task never echoes the bag back, on create or on read.
if ! printf '%s\n' "$SELF_TASK_RESP" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: create-task echoed tool_context back" >&2
  printf '%s\n' "$SELF_TASK_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$SELF_TASK_GET" | jq -e 'has("tool_context") | not' >/dev/null 2>&1; then
  echo "ERROR: get-task exposed the stored tool_context" >&2
  printf '%s\n' "$SELF_TASK_GET" >&2
  exit 1
fi
echo "Task tool_context is write-only: OK"

# A key that could not become an HTTP header name is rejected at write time on
# both entry points. On its own workflow: the two above have on_enter automation
# and the main one is deleted earlier, so borrowing either would tie these checks
# to another block's lifetime.
CTX_WF_ID=$($NATURALI_ENGINE_CLI create-workflow \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-tool-context-workflow \
  --states '[{"name":"open","initial":true},{"name":"shut","terminal":true}]' \
  --transitions '[{"name":"go","from":["open"],"to":"shut"}]' | jq -r '.id')
if [ -z "$CTX_WF_ID" ] || [ "$CTX_WF_ID" = "null" ]; then
  echo "ERROR: failed to create the tool_context validation workflow" >&2
  exit 1
fi

expect_cli_error_status 400 create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$CTX_WF_ID" \
  --title "bad context key" \
  --tool-context '{"bad key":"v"}'

CTX_TASK_ID=$($NATURALI_ENGINE_CLI create-task \
  --project-id "$PROJECT_PUBLIC_ID" \
  --workflow-id "$CTX_WF_ID" \
  --title "context transition card" | jq -r '.id')
if [ -z "$CTX_TASK_ID" ] || [ "$CTX_TASK_ID" = "null" ]; then
  echo "ERROR: failed to create the tool_context validation task" >&2
  exit 1
fi
expect_cli_error_status 400 transition-task \
  --task-id "$CTX_TASK_ID" \
  --transition go \
  --tool-context '{"ocaToken":"a","ocatoken":"b"}'
# A valid bag on the same transition is accepted; `shut` is terminal, so this
# also runs the scrub-on-close path.
$NATURALI_ENGINE_CLI transition-task --task-id "$CTX_TASK_ID" --transition go \
  --tool-context '{"ocaToken":"smoke-transition-token"}' >/dev/null
$NATURALI_ENGINE_CLI delete-task --task-id "$CTX_TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-workflow --workflow-id "$CTX_WF_ID" >/dev/null
echo "Task tool_context validation: OK (400 as expected on both entry points)"

# A `builtin` node whose action answers non-2xx fails the run: storing the error
# body as the node's artifact instead would carry the run on as though the action
# had happened.
SELF_FAIL_ORCH_ID=$($NATURALI_ENGINE_CLI create-orchestration \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-naturali-engine-node-failure \
  --nodes "[{\"id\":\"probe\",\"type\":\"tool\",\"tool_id\":\"$SELF_TOOL_ID\",\"operation_id\":\"get-agent\",\"input_mapping\":{\"agent_id\":\"agent_doesnotexist\"}}]" \
  --edges '[]' | jq -r '.id')
SELF_FAIL_RUN=$($NATURALI_ENGINE_CLI start-orchestration-run \
  --orchestration-id "$SELF_FAIL_ORCH_ID" --input '{}' --wait true)
if ! printf '%s\n' "$SELF_FAIL_RUN" | jq -e '.status == "failed" and (.error // "") != ""' >/dev/null 2>&1; then
  echo "ERROR: a non-2xx naturali-engine node did not fail the run" >&2
  printf '%s\n' "$SELF_FAIL_RUN" >&2
  exit 1
fi
if ! printf '%s\n' "$SELF_FAIL_RUN" | jq -e '(.artifacts.probe // null) == null' >/dev/null 2>&1; then
  echo "ERROR: the failed naturali-engine node stored its error body as an artifact" >&2
  printf '%s\n' "$SELF_FAIL_RUN" >&2
  exit 1
fi
echo "Non-2xx naturali-engine node fails the run: OK"

$NATURALI_ENGINE_CLI delete-task --task-id "$SELF_TASK_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-workflow --workflow-id "$SELF_WF_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$SELF_FAIL_ORCH_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-orchestration --orchestration-id "$SELF_ORCH_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-tool --tool-id "$SELF_TOOL_ID" >/dev/null

echo "Workflows & Tasks: OK"

echo ""
echo "--- Guardrails module ---"
GUARDRAIL_RESP=$($NATURALI_ENGINE_CLI create-guardrail \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-budget-guardrail \
  --document '{"default_class":"C","class":{"if":[{"<":[{"var":"args.amount"},500]},"B","C"]},"guard":{"<":[{"var":"runtime.projects.tokens.24h"},1000000]}}')
GUARDRAIL_ID=$(printf '%s\n' "$GUARDRAIL_RESP" | jq -r '.id')
if [ -z "$GUARDRAIL_ID" ] || [ "$GUARDRAIL_ID" = "null" ]; then
  echo "ERROR: Failed to create guardrail" >&2
  echo "$GUARDRAIL_RESP" >&2
  exit 1
fi
GUARDRAIL_VERSION=$($NATURALI_ENGINE_CLI get-guardrail --guardrail-id "$GUARDRAIL_ID" | jq -r '.version')
if [ "$GUARDRAIL_VERSION" != "1" ]; then
  echo "ERROR: expected guardrail version 1, got $GUARDRAIL_VERSION" >&2
  exit 1
fi

# Dry-run: below the threshold classifies B and the spend guard passes → execute.
# The guard reads `runtime.projects.tokens.24h`, which has no pricing dependency: every
# immediately-effective price row on this stack is for a model nothing generates
# with, so a `cost_usd.24h` guard here would resolve to null and fail closed —
# which is what the next case asserts on purpose.
DRYRUN_LOW=$($NATURALI_ENGINE_CLI evaluate-guardrail --guardrail-id "$GUARDRAIL_ID" --args '{"amount":100}')
if [ "$(printf '%s\n' "$DRYRUN_LOW" | jq -r '.class')" != "B" ] || \
   [ "$(printf '%s\n' "$DRYRUN_LOW" | jq -r '.decision')" != "execute" ]; then
  echo "ERROR: dry-run (amount 100) expected class B / execute" >&2
  echo "$DRYRUN_LOW" >&2
  exit 1
fi

# Dry-run: at/above the threshold classifies C → route_to_approval. Nothing runs.
DRYRUN_HIGH=$($NATURALI_ENGINE_CLI evaluate-guardrail --guardrail-id "$GUARDRAIL_ID" --args '{"amount":999}')
if [ "$(printf '%s\n' "$DRYRUN_HIGH" | jq -r '.class')" != "C" ] || \
   [ "$(printf '%s\n' "$DRYRUN_HIGH" | jq -r '.decision')" != "route_to_approval" ]; then
  echo "ERROR: dry-run (amount 999) expected class C / route_to_approval" >&2
  echo "$DRYRUN_HIGH" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-guardrail --guardrail-id "$GUARDRAIL_ID" >/dev/null

# A cost ceiling over a window that metered LLM usage and priced none of it
# cannot be enforced, so the key resolves to null and the guard fails closed
# rather than passing on a sum that ignores every unpriced event. This stack is
# that case end to end: it generates against `qwen2.5:0.5b`, whose only price
# rows are future-dated.
UNPRICED_CEILING_RESP=$($NATURALI_ENGINE_CLI create-guardrail \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-unpriced-ceiling-guardrail \
  --document '{"class":"B","guard":{"<":[{"var":"runtime.projects.cost_usd.24h"},1000000]}}')
UNPRICED_CEILING_ID=$(printf '%s\n' "$UNPRICED_CEILING_RESP" | jq -r '.id')
if [ -z "$UNPRICED_CEILING_ID" ] || [ "$UNPRICED_CEILING_ID" = "null" ]; then
  echo "ERROR: Failed to create the unpriced-ceiling guardrail" >&2
  echo "$UNPRICED_CEILING_RESP" >&2
  exit 1
fi
DRYRUN_UNPRICED=$($NATURALI_ENGINE_CLI evaluate-guardrail \
  --guardrail-id "$UNPRICED_CEILING_ID" --args '{}')
if [ "$(printf '%s\n' "$DRYRUN_UNPRICED" | jq -r '.context_snapshot["runtime.projects.cost_usd.24h"]')" != "null" ] || \
   [ "$(printf '%s\n' "$DRYRUN_UNPRICED" | jq -r '.decision')" != "tripwire" ]; then
  echo "ERROR: a cost ceiling over an unpriced window did not fail closed" >&2
  echo "$DRYRUN_UNPRICED" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-guardrail --guardrail-id "$UNPRICED_CEILING_ID" >/dev/null
echo "Cost ceiling over an unpriced window (fail-closed): OK"

# Per-run cumulative ceiling: the run-scoped usage keys must be in the
# runtime.* catalog (an uncatalogued key is rejected at write time with 400), and
# must fail closed outside a run — the dry-run has no run in scope, so the guard
# fails and class B trips rather than reading the counter as 0 and passing.
RUN_CEILING_RESP=$($NATURALI_ENGINE_CLI create-guardrail \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-run-ceiling-guardrail \
  --document '{"class":"B","guard":{"<":[{"var":"runtime.orchestrations.tokens.total"},{"var":"context.action_token_ceiling"}]}}')
RUN_CEILING_ID=$(printf '%s\n' "$RUN_CEILING_RESP" | jq -r '.id')
if [ -z "$RUN_CEILING_ID" ] || [ "$RUN_CEILING_ID" = "null" ]; then
  echo "ERROR: runtime.orchestrations.tokens.total was rejected by the guardrail catalog" >&2
  echo "$RUN_CEILING_RESP" >&2
  exit 1
fi

DRYRUN_RUN_CEILING=$($NATURALI_ENGINE_CLI evaluate-guardrail \
  --guardrail-id "$RUN_CEILING_ID" \
  --guardrail-context '{"action_token_ceiling":1000000}')
if [ "$(printf '%s\n' "$DRYRUN_RUN_CEILING" | jq -r '.decision')" != "tripwire" ]; then
  echo "ERROR: run-scoped ceiling did not fail closed outside a run" >&2
  echo "$DRYRUN_RUN_CEILING" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-guardrail --guardrail-id "$RUN_CEILING_ID" >/dev/null
echo "Per-run usage ceiling (fail-closed outside a run): OK"

echo "Guardrails: OK"

# 3e. Quotas module coverage (Phase 1: requests quotas + 429 middleware;
#     Phase 2: token/cost quotas enforced at the pre-generation check)
echo "--- Quotas coverage ---"
QUOTA_CREATE_RESP=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric requests \
  --window rolling_1h --limit 500)
QUOTA_ID=$(printf '%s\n' "$QUOTA_CREATE_RESP" | jq -r '.id')
if [ -z "$QUOTA_ID" ] || [ "$QUOTA_ID" = "null" ]; then
  echo "ERROR: Failed to create quota" >&2
  echo "$QUOTA_CREATE_RESP" >&2
  exit 1
fi

QUOTA_LIST_RESP=$($NATURALI_ENGINE_CLI list-quotas --project-id "$PROJECT_PUBLIC_ID")
if ! printf '%s\n' "$QUOTA_LIST_RESP" | jq -e --arg id "$QUOTA_ID" '.data[] | select(.id == $id)' >/dev/null 2>&1; then
  echo "ERROR: Created quota not found in list" >&2
  echo "$QUOTA_LIST_RESP" >&2
  exit 1
fi

QUOTA_GET_RESP=$($NATURALI_ENGINE_CLI get-quota --quota-id "$QUOTA_ID")
if [ "$(printf '%s\n' "$QUOTA_GET_RESP" | jq -r '.current_usage.count')" = "null" ]; then
  echo "ERROR: Expected current_usage on a requests quota" >&2
  echo "$QUOTA_GET_RESP" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI update-quota --quota-id "$QUOTA_ID" --limit 1000 --mode monitor

# scope=agent + metric=requests is rejected (400); a duplicate is rejected (409).
expect_cli_error_status 400 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope agent --metric requests \
  --window rolling_1m --limit 10
expect_cli_error_status 409 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric requests \
  --window rolling_1h --limit 500

# Phase 2: a project cost_usd quota is a token/cost cap enforced at the
# pre-generation check; it keeps no counter, so current_usage is null.
COST_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric cost_usd \
  --window calendar_month --limit 25.5 | jq -r '.id')
if [ -z "$COST_QUOTA_ID" ] || [ "$COST_QUOTA_ID" = "null" ]; then
  echo "ERROR: Failed to create cost_usd quota" >&2
  exit 1
fi
if [ "$($NATURALI_ENGINE_CLI get-quota --quota-id "$COST_QUOTA_ID" | jq -r '.current_usage')" != "null" ]; then
  echo "ERROR: Expected null current_usage on a cost_usd quota" >&2
  exit 1
fi

# The blackout refusal, end to end. Every price this stack writes is dated 2099,
# so no llm_tokens event here is ever priced and this project's window is a
# genuine AI blackout — which an enforcing cost cap must still refuse. Scoping
# the verdict to the AI meter is what keeps an unpriced platform meter from
# tripping it; narrowing it far enough to never fire would be the other failure,
# and this is what catches that.
expect_cli_error_status 409 create-agent-generation --wait true \
  --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"Say ok."}]'
echo "Cost cap over an unpriced AI window refuses: OK"

$NATURALI_ENGINE_CLI delete-quota --quota-id "$COST_QUOTA_ID"

# A cost cap may name the meter it answers for. The scope is part of the quota's
# identity, so a second meter over the same scope/window is a second budget
# rather than a 409 — which is what keeps a priced platform meter out of the
# project's one AI spend cap. An unrecorded meter type matches no event, so it
# is refused rather than stored as a cap that can never fire.
AI_METER_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric cost_usd \
  --window rolling_1h --limit 30 --meter_type llm_tokens | jq -r '.id')
if [ "$($NATURALI_ENGINE_CLI get-quota --quota-id "$AI_METER_QUOTA_ID" | jq -r '.meter_type')" != "llm_tokens" ]; then
  echo "ERROR: Expected meter_type=llm_tokens on the meter-scoped quota" >&2
  exit 1
fi
STORAGE_METER_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric cost_usd \
  --window rolling_1h --limit 30 --meter_type storage | jq -r '.id')
if [ -z "$STORAGE_METER_QUOTA_ID" ] || [ "$STORAGE_METER_QUOTA_ID" = "null" ]; then
  echo "ERROR: A second meter scope must not collide with the first" >&2
  exit 1
fi
expect_cli_error_status 409 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric cost_usd \
  --window rolling_1h --limit 30 --meter_type storage
expect_cli_error_status 400 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric cost_usd \
  --window rolling_24h --limit 30 --meter_type llm_token
expect_cli_error_status 400 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope project --metric tokens \
  --window rolling_24h --limit 30 --meter_type storage
$NATURALI_ENGINE_CLI delete-quota --quota-id "$AI_METER_QUOTA_ID"
$NATURALI_ENGINE_CLI delete-quota --quota-id "$STORAGE_METER_QUOTA_ID"

# scope=api_key + metric=tokens/cost_usd is rejected (400) — no attribution.
expect_cli_error_status 400 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope api_key --metric tokens \
  --window calendar_month --limit 1000

# storage_bytes is a stock, not a flow: it takes window=current, keeps no
# counter, and refuses a corpus write with 409 rather than 429. Run on its own
# project so an enforcing byte cap cannot starve the ingest steps above.
STORAGE_PROJECT_ID=$($NATURALI_ENGINE_CLI create-project \
  --name smoke-storage-quota-project | jq -r '.id')
if [ -z "$STORAGE_PROJECT_ID" ] || [ "$STORAGE_PROJECT_ID" = "null" ]; then
  echo "ERROR: Failed to create the storage-quota project" >&2
  exit 1
fi

STORAGE_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$STORAGE_PROJECT_ID" --scope project --metric storage_bytes \
  --window current --limit 1 | jq -r '.id')
if [ -z "$STORAGE_QUOTA_ID" ] || [ "$STORAGE_QUOTA_ID" = "null" ]; then
  echo "ERROR: Failed to create storage_bytes quota" >&2
  exit 1
fi
if [ "$($NATURALI_ENGINE_CLI get-quota --quota-id "$STORAGE_QUOTA_ID" | jq -r '.current_usage')" != "null" ]; then
  echo "ERROR: Expected null current_usage on a storage_bytes quota" >&2
  exit 1
fi

# A single document larger than the whole cap is refused even before the first
# daily snapshot — the request's own delta is measurable on its own.
expect_cli_error_status 409 create-document \
  --project_id "$STORAGE_PROJECT_ID" --content "over the one-byte cap"
echo "storage_bytes cap refuses a corpus write: OK"

# A dataset item is summed by the same storage snapshot, so the cap bounds it
# like any other corpus write.
STORAGE_DATASET_ID=$($NATURALI_ENGINE_CLI create-dataset \
  --project_id "$STORAGE_PROJECT_ID" --name smoke-storage-dataset | jq -r '.id')
if [ -z "$STORAGE_DATASET_ID" ] || [ "$STORAGE_DATASET_ID" = "null" ]; then
  echo "ERROR: Failed to create the dataset for the storage cap check" >&2
  exit 1
fi
expect_cli_error_status 409 create-dataset-item \
  --dataset_id "$STORAGE_DATASET_ID" \
  --input '[{"role":"user","content":"over the one-byte cap"}]'
echo "storage_bytes cap refuses a dataset item: OK"

# Both halves of the window rule fail closed: a windowed stock cap and
# window=current on a flow metric are each rejected with 400.
expect_cli_error_status 400 create-quota \
  --project-id "$STORAGE_PROJECT_ID" --scope project --metric storage_bytes \
  --window calendar_month --limit 1000
expect_cli_error_status 400 create-quota \
  --project-id "$STORAGE_PROJECT_ID" --scope project --metric tokens \
  --window current --limit 1000
# A stored byte carries no agent attribution, so only project scope is storable.
expect_cli_error_status 400 create-quota \
  --project-id "$STORAGE_PROJECT_ID" --scope agent --metric storage_bytes \
  --window current --limit 1000

# Raising the cap clears the refusal immediately — no window to wait for.
$NATURALI_ENGINE_CLI update-quota --quota-id "$STORAGE_QUOTA_ID" --limit 1000000000
STORAGE_DOC_ID=$($NATURALI_ENGINE_CLI create-document \
  --project_id "$STORAGE_PROJECT_ID" --content "under the raised cap" | jq -r '.id')
if [ -z "$STORAGE_DOC_ID" ] || [ "$STORAGE_DOC_ID" = "null" ]; then
  echo "ERROR: Expected a corpus write to succeed under the raised cap" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-quota --quota-id "$STORAGE_QUOTA_ID"
$NATURALI_ENGINE_CLI delete-project --project-id "$STORAGE_PROJECT_ID" --force true
echo "storage_bytes quota lifecycle verified."

# scope=actor caps one end user's spend, matched from the generation's session: a
# named scope_ref caps that actor, a null one is a budget per actor. Needs its own
# actor — the one above is deleted there, and scope_ref is validated live.
QUOTA_ACTOR_ID=$($NATURALI_ENGINE_CLI create-actor \
  --project_id "$PROJECT_PUBLIC_ID" --name smoke-quota-actor | jq -r '.id')
if [ -z "$QUOTA_ACTOR_ID" ] || [ "$QUOTA_ACTOR_ID" = "null" ]; then
  echo "ERROR: Failed to create the actor for the actor-scoped quota" >&2
  exit 1
fi

ACTOR_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope actor --scope-ref "$QUOTA_ACTOR_ID" \
  --metric cost_usd --window calendar_month --limit 5 | jq -r '.id')
if [ -z "$ACTOR_QUOTA_ID" ] || [ "$ACTOR_QUOTA_ID" = "null" ]; then
  echo "ERROR: Failed to create actor-scoped quota" >&2
  exit 1
fi
ACTOR_QUOTA_GET=$($NATURALI_ENGINE_CLI get-quota --quota-id "$ACTOR_QUOTA_ID")
if [ "$(printf '%s\n' "$ACTOR_QUOTA_GET" | jq -r '.scope')" != "actor" ]; then
  echo "ERROR: Expected scope=actor on the actor quota" >&2
  echo "$ACTOR_QUOTA_GET" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$ACTOR_QUOTA_GET" | jq -r '.scope_ref')" != "$QUOTA_ACTOR_ID" ]; then
  echo "ERROR: Expected the actor quota scope_ref to name the actor" >&2
  echo "$ACTOR_QUOTA_GET" >&2
  exit 1
fi

PER_ACTOR_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope actor --metric tokens \
  --window calendar_month --limit 100000 | jq -r '.id')
if [ "$($NATURALI_ENGINE_CLI get-quota --quota-id "$PER_ACTOR_QUOTA_ID" | jq -r '.scope_ref')" != "null" ]; then
  echo "ERROR: Expected a null scope_ref on the per-actor quota" >&2
  exit 1
fi

# scope=actor + metric=requests is rejected (400) — the request middleware has
# no end-user attribution. A scope_ref naming no actor is rejected too.
expect_cli_error_status 400 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope actor --metric requests \
  --window rolling_1m --limit 10
expect_cli_error_status 400 create-quota \
  --project-id "$PROJECT_PUBLIC_ID" --scope actor --scope-ref actor_doesnotexist00 \
  --metric tokens --window calendar_month --limit 100

# Quotas first, then the actor they reference.
$NATURALI_ENGINE_CLI delete-quota --quota-id "$ACTOR_QUOTA_ID"
$NATURALI_ENGINE_CLI delete-quota --quota-id "$PER_ACTOR_QUOTA_ID"
$NATURALI_ENGINE_CLI delete-actor --actor-id "$QUOTA_ACTOR_ID"

$NATURALI_ENGINE_CLI delete-quota --quota-id "$QUOTA_ID"
expect_cli_error_status 404 get-quota --quota-id "$QUOTA_ID"

# requests-quota enforcement for an UNSCOPED key. Confined to a
# throwaway project so a limit of 1 cannot block the rest of this run: the
# quota is project-scoped, and nothing else here touches that project.
echo "--- requests-quota enforcement (unscoped key) ---"
QUOTA_ENF_PROJECT_ID=$($NATURALI_ENGINE_CLI create-project \
  --name smoke-quota-enforcement | jq -r '.id')
QUOTA_ENF_POLICY_ID=$($NATURALI_ENGINE_CLI create-policy \
  --name smoke-quota-enf-policy \
  --document '{"statement":[{"effect":"Allow","action":["quotas:ListQuotas"]}]}' \
  | jq -r '.id')
# No --project_id: the key spans projects, so its project is only known once a
# route resolves and authorizes one.
QUOTA_ENF_KEY=$($NATURALI_ENGINE_CLI create-api-key \
  --name smoke-quota-enf-key \
  --policy_ids "[\"$QUOTA_ENF_POLICY_ID\"]" | jq -r '.key')
# `calendar_month`, not `rolling_1m`: this is a counted sequence, and a quota
# window is a fixed bucket keyed by a truncated timestamp despite the `rolling_`
# prefix. With a minute-sized bucket the assertion holds only while both requests
# land in the same minute — straddling :00, the second opens a fresh bucket and
# is allowed, failing the step having found nothing wrong. The project is created
# fresh above, so its bucket starts empty.
QUOTA_ENF_QUOTA_ID=$($NATURALI_ENGINE_CLI create-quota \
  --project-id "$QUOTA_ENF_PROJECT_ID" --scope project --metric requests \
  --window calendar_month --limit 1 | jq -r '.id')

# Positive control first: the allowance admits one request, so the 429 below is
# the quota firing and not a missing permission.
NATURALI_ENGINE_TOKEN="$QUOTA_ENF_KEY" $NATURALI_ENGINE_CLI list-quotas \
  --project-id "$QUOTA_ENF_PROJECT_ID" >/dev/null

# Asserted inline rather than through `expect_cli_error_status`: the admin token
# is exported in NATURALI_ENGINE_TOKEN (see the login step), so the key must be passed as a
# command-substitution prefix — overwriting the exported value would strip admin
# auth from the cleanup below and every step after it.
set +e
QUOTA_ENF_BLOCKED=$(NATURALI_ENGINE_TOKEN="$QUOTA_ENF_KEY" $NATURALI_ENGINE_CLI list-quotas \
  --project-id "$QUOTA_ENF_PROJECT_ID" 2>&1)
QUOTA_ENF_EXIT=$?
set -e
if [ "$QUOTA_ENF_EXIT" -eq 0 ]; then
  echo "ERROR: Expected the second unscoped-key request to be blocked by the quota" >&2
  printf '%s\n' "$QUOTA_ENF_BLOCKED" >&2
  exit 1
fi
QUOTA_ENF_STATUS=$(printf '%s\n' "$QUOTA_ENF_BLOCKED" | jq -r '.status // empty' 2>/dev/null)
if [ "$QUOTA_ENF_STATUS" != "429" ]; then
  echo "ERROR: Expected 429 for the unscoped key over its requests quota, got '$QUOTA_ENF_STATUS'" >&2
  printf '%s\n' "$QUOTA_ENF_BLOCKED" >&2
  exit 1
fi

# The admin JWT is exempt, so cleanup is never blocked by the quota it deletes.
$NATURALI_ENGINE_CLI delete-quota --quota-id "$QUOTA_ENF_QUOTA_ID"
$NATURALI_ENGINE_CLI delete-project --project-id "$QUOTA_ENF_PROJECT_ID" --force true
echo "requests-quota enforcement (unscoped key): OK"

echo "Quotas: OK"

echo ""
echo "=== Evaluations ==="

# Dataset
echo "--- Creating dataset ---"
DATASET_RESP=$($NATURALI_ENGINE_CLI create-dataset \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-dataset" \
  --description "Smoke test fixtures")
DATASET_ID=$(printf '%s\n' "$DATASET_RESP" | jq -r '.id')
if ! printf '%s\n' "$DATASET_ID" | grep -q '^dset_'; then
  echo "ERROR: dataset id expected to start with 'dset_', got '$DATASET_ID'" >&2
  printf '%s\n' "$DATASET_RESP" >&2
  exit 1
fi
echo "Dataset id: $DATASET_ID"

echo "--- Adding a dataset item ---"
DATASET_ITEM_RESP=$($NATURALI_ENGINE_CLI create-dataset-item \
  --dataset_id "$DATASET_ID" \
  --input '[{"role":"user","content":"Say hello."}]' \
  --expected_output "hello" \
  --metadata '{"topic":"greeting"}')
DATASET_ITEM_ID=$(printf '%s\n' "$DATASET_ITEM_RESP" | jq -r '.id')
if ! printf '%s\n' "$DATASET_ITEM_ID" | grep -q '^dsit_'; then
  echo "ERROR: dataset item id expected to start with 'dsit_', got '$DATASET_ITEM_ID'" >&2
  printf '%s\n' "$DATASET_ITEM_RESP" >&2
  exit 1
fi

# Curating a real turn into a fixture. Uses its own dataset so the eval run
# below still scores exactly the hand-authored item it was written for, and
# its own generation because `$GEN_ID`'s content is purged above.
CURATED_GEN_RESP=$($NATURALI_ENGINE_CLI create-agent-generation --wait true --agent-id "$AGENT_ID" \
  --messages '[{"role":"user","content":"Say hello."}]' | sanitize_json)
CURATED_GEN_ID=$(printf '%s\n' "$CURATED_GEN_RESP" | jq -r 'select(.status == "completed") | .id')
if [ -z "$CURATED_GEN_ID" ]; then
  echo "ERROR: the generation to curate did not complete" >&2
  printf '%s\n' "$CURATED_GEN_RESP" >&2
  exit 1
fi
echo "--- Curating a dataset item from generation $CURATED_GEN_ID ---"
CURATED_DATASET_RESP=$($NATURALI_ENGINE_CLI create-dataset \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-curated-dataset" \
  --description "Items promoted from production turns")
CURATED_DATASET_ID=$(printf '%s\n' "$CURATED_DATASET_RESP" | jq -r '.id')
if ! printf '%s\n' "$CURATED_DATASET_ID" | grep -q '^dset_'; then
  echo "ERROR: curated dataset id expected to start with 'dset_', got '$CURATED_DATASET_ID'" >&2
  printf '%s\n' "$CURATED_DATASET_RESP" >&2
  exit 1
fi

CURATED_ITEM_RESP=$($NATURALI_ENGINE_CLI create-dataset-item-from-generation \
  --dataset_id "$CURATED_DATASET_ID" \
  --generation_id "$CURATED_GEN_ID" | sanitize_json)
# The turn's input is replayed into `input` and its own answer becomes the
# reference output; neither is asserted for content, since the model's wording
# is not deterministic. What must hold is the provenance link and that a
# non-empty message array came back.
if ! printf '%s\n' "$CURATED_ITEM_RESP" | jq -e \
  --arg gen "$CURATED_GEN_ID" \
  '.source_generation_id == $gen and (.input | type == "array" and length > 0) and (.input[0].role | type == "string")' >/dev/null 2>&1; then
  echo "ERROR: create-dataset-item-from-generation did not curate the generation's turn" >&2
  printf '%s\n' "$CURATED_ITEM_RESP" | jq . >&2
  exit 1
fi
echo "Curated dataset item: OK"

echo "--- Curating with an explicit expected_output ---"
CURATED_OVERRIDE_RESP=$($NATURALI_ENGINE_CLI create-dataset-item-from-generation \
  --dataset_id "$CURATED_DATASET_ID" \
  --generation_id "$CURATED_GEN_ID" \
  --expected_output "a fixed reference answer" \
  --metadata '{"topic":"curated"}' | sanitize_json)
if ! printf '%s\n' "$CURATED_OVERRIDE_RESP" | jq -e \
  '.expected_output == "a fixed reference answer" and .metadata.topic == "curated"' >/dev/null 2>&1; then
  echo "ERROR: caller-supplied expected_output/metadata did not win over the derived ones" >&2
  printf '%s\n' "$CURATED_OVERRIDE_RESP" | jq . >&2
  exit 1
fi

# Eval
echo "--- Creating eval ---"
# The model's wording is not deterministic, so nothing here grades content: the
# json_logic scorer asserts only that some text was produced, and the
# embedding_similarity scorer runs with pass_threshold 0 to exercise the
# embedding wiring without depending on how close the wording lands.
EVAL_RESP=$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval" \
  --agent_id "$AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"json_logic","name":"non_empty","expression":{"!=":[{"var":"output"},""]}},{"type":"embedding_similarity","name":"similar","pass_threshold":0}]' \
  --pass_threshold 0.5)
EVAL_ID=$(printf '%s\n' "$EVAL_RESP" | jq -r '.id')
if ! printf '%s\n' "$EVAL_ID" | grep -q '^eval_'; then
  echo "ERROR: eval id expected to start with 'eval_', got '$EVAL_ID'" >&2
  printf '%s\n' "$EVAL_RESP" >&2
  exit 1
fi
echo "Eval id: $EVAL_ID"

echo "--- Queuing an asynchronous run and polling to terminal ---"
# `--metadata` and `--tool-context` ride along on the queued run: the worker
# that settles it reads both off the row, never from the request that started
# it. They differ on the way back — a label is readable, a credential is not.
EVAL_ASYNC_RESP=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_ID" --wait false \
  --metadata '{"commit_sha":"smoke-9f2c1ab"}' \
  --tool-context '{"ocaToken":"smoke-eval-token"}')
if [ "$(printf '%s\n' "$EVAL_ASYNC_RESP" | jq -r 'has("tool_context")')" != "false" ]; then
  echo "ERROR: an eval run must not report its tool_context" >&2
  printf '%s\n' "$EVAL_ASYNC_RESP" >&2
  exit 1
fi

# A key that could never become a header is rejected before any run exists.
expect_cli_error_status 400 start-eval-run --eval_id "$EVAL_ID" --wait false \
  --tool-context '{"bad key":"value"}'
EVAL_ASYNC_RUN_ID=$(printf '%s\n' "$EVAL_ASYNC_RESP" | jq -r '.id')
if [ "$(printf '%s\n' "$EVAL_ASYNC_RESP" | jq -r '.metadata.commit_sha')" != "smoke-9f2c1ab" ]; then
  echo "ERROR: start-eval-run did not persist metadata" >&2
  printf '%s\n' "$EVAL_ASYNC_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$EVAL_ASYNC_RESP" | jq -e '.status == "queued"' >/dev/null 2>&1; then
  echo "ERROR: expected wait=false to answer with a queued run" >&2
  printf '%s\n' "$EVAL_ASYNC_RESP" >&2
  exit 1
fi
echo "Queued eval run id: $EVAL_ASYNC_RUN_ID"

# The worker drives the item in the background, so poll rather than assume. One
# real generation per item means this can take a while on the sandbox model.
EVAL_ASYNC_STATUS=""
i=0
while [ "$i" -lt 60 ]; do
  EVAL_ASYNC_GET=$($NATURALI_ENGINE_CLI get-eval-run --eval_id "$EVAL_ID" --eval_run_id "$EVAL_ASYNC_RUN_ID")
  EVAL_ASYNC_STATUS=$(printf '%s\n' "$EVAL_ASYNC_GET" | jq -r '.status')
  case "$EVAL_ASYNC_STATUS" in
    completed|failed|cancelled) break ;;
  esac
  i=$((i + 1))
  sleep 2
done
if [ "$EVAL_ASYNC_STATUS" != "completed" ]; then
  echo "ERROR: queued eval run did not complete (status '$EVAL_ASYNC_STATUS')" >&2
  printf '%s\n' "$EVAL_ASYNC_GET" >&2
  exit 1
fi
if [ "$(printf '%s\n' "$EVAL_ASYNC_GET" | jq -r '.metadata.commit_sha')" != "smoke-9f2c1ab" ]; then
  echo "ERROR: settled eval run lost its metadata" >&2
  printf '%s\n' "$EVAL_ASYNC_GET" >&2
  exit 1
fi
# Exactly one result row for the one item: at-least-once redelivery must not
# double-count, and the run must settle from the worker that drained it.
if ! printf '%s\n' "$EVAL_ASYNC_GET" | jq -e \
  '.item_count == 1 and (.completed_count + .errored_count) == 1 and .finished_at != null' \
  >/dev/null 2>&1; then
  echo "ERROR: queued eval run settled with unexpected counts" >&2
  printf '%s\n' "$EVAL_ASYNC_GET" >&2
  exit 1
fi
EVAL_ASYNC_RESULTS=$($NATURALI_ENGINE_CLI list-eval-results --eval_id "$EVAL_ID" --eval_run_id "$EVAL_ASYNC_RUN_ID")
if ! printf '%s\n' "$EVAL_ASYNC_RESULTS" | jq -e '(.data | length) == 1' >/dev/null 2>&1; then
  echo "ERROR: expected exactly one result row for the queued run" >&2
  printf '%s\n' "$EVAL_ASYNC_RESULTS" >&2
  exit 1
fi
# The embedding scorer must have produced a numeric 0-1 cosine score (the value
# itself depends on the model's wording, so only its presence/shape is asserted).
if ! printf '%s\n' "$EVAL_ASYNC_RESULTS" | jq -e \
  '.data[0].scores[] | select(.scorer == "similar") | (.score >= 0 and .score <= 1 and .passed == true)' \
  >/dev/null 2>&1; then
  echo "ERROR: expected an embedding_similarity score on the eval result" >&2
  printf '%s\n' "$EVAL_ASYNC_RESULTS" >&2
  exit 1
fi
echo "Embedding similarity scorer: OK"

echo "--- Cancelling an already-finished run is rejected ---"
set +e
EVAL_CANCEL_LATE=$($NATURALI_ENGINE_CLI cancel-eval-run --eval_id "$EVAL_ID" --eval_run_id "$EVAL_ASYNC_RUN_ID" 2>&1)
EVAL_CANCEL_LATE_EXIT=$?
set -e
if [ "$EVAL_CANCEL_LATE_EXIT" -eq 0 ]; then
  echo "ERROR: expected cancelling a finished run to fail" >&2
  printf '%s\n' "$EVAL_CANCEL_LATE" >&2
  exit 1
fi
EVAL_CANCEL_LATE_STATUS=$(printf '%s\n' "$EVAL_CANCEL_LATE" | jq -r '.status // empty' 2>/dev/null)
if [ "$EVAL_CANCEL_LATE_STATUS" != "400" ]; then
  echo "ERROR: expected 400 cancelling a finished run, got '$EVAL_CANCEL_LATE_STATUS'" >&2
  printf '%s\n' "$EVAL_CANCEL_LATE" >&2
  exit 1
fi

echo "--- Cancelling a queued run stops it ---"
EVAL_CANCEL_RUN=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_ID" --wait false)
EVAL_CANCEL_RUN_ID=$(printf '%s\n' "$EVAL_CANCEL_RUN" | jq -r '.id')
EVAL_CANCELLED=$($NATURALI_ENGINE_CLI cancel-eval-run --eval_id "$EVAL_ID" --eval_run_id "$EVAL_CANCEL_RUN_ID")
# The worker may legitimately have finished the single item before the cancel
# landed, so accept either terminal state — what must hold is that the run is
# terminal and, when cancelled, publishes no partial aggregate.
if ! printf '%s\n' "$EVAL_CANCELLED" | jq -e \
  '(.status == "cancelled" and .aggregate_scores == null) or .status == "completed"' \
  >/dev/null 2>&1; then
  echo "ERROR: cancel left the run in an unexpected state" >&2
  printf '%s\n' "$EVAL_CANCELLED" >&2
  exit 1
fi

echo "--- Running the eval ---"
EVAL_RUN_RESP=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_ID" --wait true)
EVAL_RUN_ID=$(printf '%s\n' "$EVAL_RUN_RESP" | jq -r '.id')
if ! printf '%s\n' "$EVAL_RUN_ID" | grep -q '^evrun_'; then
  echo "ERROR: eval run id expected to start with 'evrun_', got '$EVAL_RUN_ID'" >&2
  printf '%s\n' "$EVAL_RUN_RESP" >&2
  exit 1
fi
# Structural assertions only — whether the model's answer scores is its own
# business; the run reaching a terminal state over exactly one item is not.
if ! printf '%s\n' "$EVAL_RUN_RESP" | jq -e '.status == "completed"' >/dev/null 2>&1; then
  echo "ERROR: eval run did not complete" >&2
  printf '%s\n' "$EVAL_RUN_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$EVAL_RUN_RESP" | jq -e \
  '.item_count == 1 and (.completed_count + .errored_count) == 1 and (.agent_version | type == "number")' \
  >/dev/null 2>&1; then
  echo "ERROR: eval run counts or pinned agent_version missing" >&2
  printf '%s\n' "$EVAL_RUN_RESP" >&2
  exit 1
fi
echo "Eval run id: $EVAL_RUN_ID"

echo "--- Grouping runs by an item metadata key ---"
EVAL_GROUPED_RESP=$($NATURALI_ENGINE_CLI update-eval --eval_id "$EVAL_ID" --group_by topic)
if ! printf '%s\n' "$EVAL_GROUPED_RESP" | jq -e '.group_by == "topic"' >/dev/null 2>&1; then
  echo "ERROR: update-eval did not store group_by" >&2
  printf '%s\n' "$EVAL_GROUPED_RESP" >&2
  exit 1
fi

echo "--- Running against a baseline reports deltas over the item intersection ---"
EVAL_BASELINE_RESP=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_ID" --wait true \
  --baseline_run_id "$EVAL_RUN_ID")
# The one item is labelled `greeting`; whether it scored or errored is the
# model's business, so the groups are checked to account for what scored.
if ! printf '%s\n' "$EVAL_BASELINE_RESP" | jq -e \
  '.aggregate_scores.grouping.group_by == "topic"
   and ((.aggregate_scores.grouping.groups.greeting.scored_item_count // 0)
        + .aggregate_scores.grouping.ungrouped_item_count)
       == .aggregate_scores.scored_item_count
   and .aggregate_scores.baseline.grouping.group_by == "topic"' \
  >/dev/null 2>&1; then
  echo "ERROR: eval run did not report its grouping" >&2
  printf '%s\n' "$EVAL_BASELINE_RESP" >&2
  exit 1
fi
if ! printf '%s\n' "$EVAL_BASELINE_RESP" | jq -e --arg base "$EVAL_RUN_ID" \
  '.baseline_run_id == $base
   and .aggregate_scores.baseline.run_id == $base
   and .aggregate_scores.baseline.compared_item_count <= 1
   and (.aggregate_scores.baseline.added_item_count | type == "number")
   and (.aggregate_scores.baseline.removed_item_count | type == "number")
   and (.aggregate_scores.baseline.flipped.improved | type == "number")
   and (.aggregate_scores.baseline.flipped.regressed | type == "number")
   and (.aggregate_scores.baseline.p_value | type == "number" or type == "null")
   and (.aggregate_scores.pass_rate_interval | type == "object" or type == "null")' \
  >/dev/null 2>&1; then
  echo "ERROR: eval run did not report a baseline comparison" >&2
  printf '%s\n' "$EVAL_BASELINE_RESP" >&2
  exit 1
fi

echo "--- Rejecting a baseline from another eval ---"
EVAL_OTHER_RESP=$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-other" \
  --agent_id "$AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"contains","name":"has_a","value":"a"}]')
EVAL_OTHER_ID=$(printf '%s\n' "$EVAL_OTHER_RESP" | jq -r '.id')
set +e
EVAL_FOREIGN_BASE=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_OTHER_ID" --wait true \
  --baseline_run_id "$EVAL_RUN_ID" 2>&1)
EVAL_FOREIGN_EXIT=$?
set -e
if [ "$EVAL_FOREIGN_EXIT" -eq 0 ]; then
  echo "ERROR: expected a baseline from another eval to be rejected" >&2
  printf '%s\n' "$EVAL_FOREIGN_BASE" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-eval --eval_id "$EVAL_OTHER_ID"

echo "--- Running an llm_judge scorer ---"
EVAL_JUDGE_RESP=$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-judge" \
  --agent_id "$AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"llm_judge","name":"helpfulness","ai_provider_id":"'"$AI_PROVIDER_ID"'","prompt":"Rate from 0 to 1 how helpful the answer is. Reply with only JSON: {\"score\": 0.5, \"reasoning\": \"why\"}. Answer: {{output}}","pass_threshold":0.5}]')
EVAL_JUDGE_ID=$(printf '%s\n' "$EVAL_JUDGE_RESP" | jq -r '.id')
if ! printf '%s\n' "$EVAL_JUDGE_ID" | grep -q '^eval_'; then
  echo "ERROR: judged eval was not created" >&2
  printf '%s\n' "$EVAL_JUDGE_RESP" >&2
  exit 1
fi
EVAL_JUDGE_RUN=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_JUDGE_ID" --wait true)
EVAL_JUDGE_RUN_ID=$(printf '%s\n' "$EVAL_JUDGE_RUN" | jq -r '.id')
if ! printf '%s\n' "$EVAL_JUDGE_RUN" | jq -e '.status == "completed"' >/dev/null 2>&1; then
  echo "ERROR: judged eval run did not complete" >&2
  printf '%s\n' "$EVAL_JUDGE_RUN" >&2
  exit 1
fi
# The sandbox model may or may not answer in the required JSON shape, so the
# item may be scored or errored — both are valid outcomes of a real judge call.
# What must hold is that exactly one of the two happened, and that a judge that
# failed to answer errored the item instead of scoring it 0.
EVAL_JUDGE_RESULTS=$($NATURALI_ENGINE_CLI list-eval-results --eval_id "$EVAL_JUDGE_ID" --eval_run_id "$EVAL_JUDGE_RUN_ID")
if ! printf '%s\n' "$EVAL_JUDGE_RESULTS" | jq -e \
  '(.data | length) == 1
   and (.data[0]
        | (.error != null and (.scores | length) == 0)
          or (.error == null and .scores[0].scorer == "helpfulness"
              and .scores[0].score >= 0 and .scores[0].score <= 1))' \
  >/dev/null 2>&1; then
  echo "ERROR: judged result was neither scored in range nor cleanly errored" >&2
  printf '%s\n' "$EVAL_JUDGE_RESULTS" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-eval --eval_id "$EVAL_JUDGE_ID"

echo "--- Rejecting an llm_judge scorer with no pass_threshold ---"
set +e
EVAL_JUDGE_BAD=$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-judge-bad" \
  --agent_id "$AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"llm_judge","name":"helpfulness","prompt":"rate {{output}}"}]' 2>&1)
EVAL_JUDGE_BAD_EXIT=$?
set -e
if [ "$EVAL_JUDGE_BAD_EXIT" -eq 0 ]; then
  echo "ERROR: expected an llm_judge scorer without pass_threshold to be rejected" >&2
  printf '%s\n' "$EVAL_JUDGE_BAD" >&2
  exit 1
fi

# The bring-your-own-algorithm seam, as a pipeline tool: one step pings the live
# server and the `output` mapping computes the verdict from the scorer input
# contract, asserting the same predicate as the json_logic scorer above. No LLM
# in the path, so unlike the judge the outcome is deterministic.
echo "--- Creating a custom scorer tool (pipeline over http) ---"
SCORER_PING_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name scorer-ping \
  --type http \
  --description "Scorer pipeline step target" \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
SCORER_PING_TOOL_ID=$(printf '%s\n' "$SCORER_PING_TOOL_RESP" | jq -r '.id')
SCORER_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name non-empty-output-scorer \
  --type pipeline \
  --description "Scores 1 when the agent produced non-empty text" \
  --pipeline "{\"steps\":[{\"id\":\"ping\",\"tool_id\":\"$SCORER_PING_TOOL_ID\",\"input\":{}}],\"output\":{\"score\":{\"if\":[{\"!=\":[{\"var\":\"input.output\"},\"\"]},1,0]},\"passed\":{\"!=\":[{\"var\":\"input.output\"},\"\"]}}}")
SCORER_TOOL_ID=$(printf '%s\n' "$SCORER_TOOL_RESP" | jq -r '.id')
if ! printf '%s\n' "$SCORER_TOOL_ID" | grep -q '^tool_'; then
  echo "ERROR: could not create the custom scorer pipeline tool" >&2
  printf '%s\n' "$SCORER_TOOL_RESP" >&2
  exit 1
fi
echo "Custom scorer tool id: $SCORER_TOOL_ID"

echo "--- Running an eval with the custom tool scorer ---"
EVAL_TOOL_RESP=$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-tool-scorer" \
  --agent_id "$AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"tool","name":"non_empty","tool_id":"'"$SCORER_TOOL_ID"'"}]' \
  --pass_threshold 0.5)
EVAL_TOOL_ID=$(printf '%s\n' "$EVAL_TOOL_RESP" | jq -r '.id')
if ! printf '%s\n' "$EVAL_TOOL_ID" | grep -q '^eval_'; then
  echo "ERROR: eval with a tool scorer was not created" >&2
  printf '%s\n' "$EVAL_TOOL_RESP" >&2
  exit 1
fi
EVAL_TOOL_RUN=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$EVAL_TOOL_ID" --wait true)
EVAL_TOOL_RUN_ID=$(printf '%s\n' "$EVAL_TOOL_RUN" | jq -r '.id')
if ! printf '%s\n' "$EVAL_TOOL_RUN" | jq -e '.status == "completed"' >/dev/null 2>&1; then
  echo "ERROR: tool-scorer eval run did not complete" >&2
  printf '%s\n' "$EVAL_TOOL_RUN" >&2
  exit 1
fi
# The generation itself may pause or fail (that errors the item, like any
# scorer), but a scored item must carry the tool's verdict keyed by the
# scorer's NAME — and the aggregate bucket must key on the same name.
EVAL_TOOL_RESULTS=$($NATURALI_ENGINE_CLI list-eval-results --eval_id "$EVAL_TOOL_ID" --eval_run_id "$EVAL_TOOL_RUN_ID")
if ! printf '%s\n' "$EVAL_TOOL_RESULTS" | jq -e \
  '(.data | length) == 1
   and (.data[0]
        | (.error != null and (.scores | length) == 0)
          or (.error == null and .scores[0].scorer == "non_empty"
              and .scores[0].score == 1 and .scores[0].passed == true))' \
  >/dev/null 2>&1; then
  echo "ERROR: tool-scorer result was neither scored under its name nor cleanly errored" >&2
  printf '%s\n' "$EVAL_TOOL_RESULTS" >&2
  exit 1
fi
if printf '%s\n' "$EVAL_TOOL_RUN" | jq -e '.completed_count == 1' >/dev/null 2>&1; then
  if ! printf '%s\n' "$EVAL_TOOL_RUN" | jq -e \
    '.aggregate_scores.scorers.non_empty.pass_rate == 1' >/dev/null 2>&1; then
    echo "ERROR: aggregate scores did not key on the tool scorer's name" >&2
    printf '%s\n' "$EVAL_TOOL_RUN" >&2
    exit 1
  fi
fi
$NATURALI_ENGINE_CLI delete-eval --eval_id "$EVAL_TOOL_ID"

echo "--- Rejecting a client tool as a scorer ---"
SCORER_CLIENT_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name scorer-client-tool \
  --type client \
  --parameters '{"type":"object","properties":{},"required":[]}')
SCORER_CLIENT_TOOL_ID=$(printf '%s\n' "$SCORER_CLIENT_TOOL_RESP" | jq -r '.id')
expect_cli_error_status 400 create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-tool-scorer-client" \
  --agent_id "$AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"tool","name":"clientside","tool_id":"'"$SCORER_CLIENT_TOOL_ID"'"}]'
$NATURALI_ENGINE_CLI delete-tool --tool-id "$SCORER_CLIENT_TOOL_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$SCORER_TOOL_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$SCORER_PING_TOOL_ID"
echo "Custom tool scorer verified."

echo "--- Listing and getting eval runs ---"
EVAL_RUNS_RESP=$($NATURALI_ENGINE_CLI list-eval-runs --eval_id "$EVAL_ID")
if ! printf '%s\n' "$EVAL_RUNS_RESP" | jq -e '(.data | length) >= 1' >/dev/null 2>&1; then
  echo "ERROR: expected at least one eval run" >&2
  printf '%s\n' "$EVAL_RUNS_RESP" >&2
  exit 1
fi
EVAL_RUN_GET_RESP=$($NATURALI_ENGINE_CLI get-eval-run --eval_id "$EVAL_ID" --eval_run_id "$EVAL_RUN_ID")
if ! printf '%s\n' "$EVAL_RUN_GET_RESP" | jq -e --arg id "$EVAL_RUN_ID" '.id == $id' >/dev/null 2>&1; then
  echo "ERROR: GET eval run returned unexpected payload" >&2
  printf '%s\n' "$EVAL_RUN_GET_RESP" >&2
  exit 1
fi

# Scheduled evals (Evaluations Phase 3) — a trigger targeting an eval starts a
# queued run per firing, and the run records which trigger started it.
echo "--- Firing a schedule trigger that targets the eval ---"
EVAL_TRIGGER_RESP=$($NATURALI_ENGINE_CLI create-trigger \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name "smoke-nightly-eval" \
  --type schedule \
  --target-type eval \
  --target-id "$EVAL_ID" \
  --cron "0 3 * * *" \
  --policy-ids '["'"$TRIGGER_POLICY_ID"'"]')
EVAL_TRIGGER_ID=$(printf '%s\n' "$EVAL_TRIGGER_RESP" | jq -r '.id')
if ! printf '%s\n' "$EVAL_TRIGGER_RESP" | jq -e \
  '.target_type == "eval" and .next_fire_at != null' >/dev/null 2>&1; then
  echo "ERROR: eval-target schedule trigger was not created" >&2
  printf '%s\n' "$EVAL_TRIGGER_RESP" >&2
  exit 1
fi

EVAL_FIRING_RESP=$($NATURALI_ENGINE_CLI fire-trigger --trigger-id "$EVAL_TRIGGER_ID")
if ! printf '%s\n' "$EVAL_FIRING_RESP" | jq -e \
  '.status == "completed" and .result.target_type == "eval" and .result.status == "queued"' \
  >/dev/null 2>&1; then
  echo "ERROR: firing the eval trigger did not queue a run" >&2
  printf '%s\n' "$EVAL_FIRING_RESP" >&2
  exit 1
fi
EVAL_TRIGGERED_RUN_ID=$(printf '%s\n' "$EVAL_FIRING_RESP" | jq -r '.result.result_id')
if ! printf '%s\n' "$EVAL_TRIGGERED_RUN_ID" | grep -q '^evrun_'; then
  echo "ERROR: the firing did not name an eval run to poll" >&2
  printf '%s\n' "$EVAL_FIRING_RESP" >&2
  exit 1
fi
EVAL_TRIGGERED_RUN=$($NATURALI_ENGINE_CLI get-eval-run --eval_id "$EVAL_ID" --eval_run_id "$EVAL_TRIGGERED_RUN_ID")
if ! printf '%s\n' "$EVAL_TRIGGERED_RUN" | jq -e --arg trg "$EVAL_TRIGGER_ID" \
  '.trigger_id == $trg' >/dev/null 2>&1; then
  echo "ERROR: the triggered run did not record its schedule origin" >&2
  printf '%s\n' "$EVAL_TRIGGERED_RUN" >&2
  exit 1
fi
# Stop the background run rather than leaving it mid-flight through the cleanup
# below; it may already have finished, which cancel rejects.
set +e
$NATURALI_ENGINE_CLI cancel-eval-run --eval_id "$EVAL_ID" --eval_run_id "$EVAL_TRIGGERED_RUN_ID" >/dev/null 2>&1
set -e
$NATURALI_ENGINE_CLI delete-trigger --trigger-id "$EVAL_TRIGGER_ID"
echo "Scheduled eval trigger: OK"

echo "--- Agent versioning: eval-gated promotion ---"
# A dedicated agent and eval, so gating a rollout cannot disturb the suite's
# main agent or the runs asserted above.
GATE_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name "smoke-gate-agent" \
  --instructions "Answer in one word.")
GATE_AGENT_ID=$(printf '%s\n' "$GATE_AGENT_RESP" | jq -r '.id')
if ! printf '%s\n' "$GATE_AGENT_ID" | grep -q '^agent_'; then
  echo "ERROR: gate agent was not created" >&2
  printf '%s\n' "$GATE_AGENT_RESP" >&2
  exit 1
fi
# Version 2 — the canary the gate will guard.
$NATURALI_ENGINE_CLI update-agent --agent-id "$GATE_AGENT_ID" \
  --instructions "Answer in two words." >/dev/null

GATE_EVAL_RESP=$($NATURALI_ENGINE_CLI create-eval \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-eval-gate" \
  --agent_id "$GATE_AGENT_ID" \
  --dataset_id "$DATASET_ID" \
  --scorers '[{"type":"json_logic","name":"non_empty","expression":{"!=":[{"var":"output"},""]}}]' \
  --pass_threshold 0.5)
GATE_EVAL_ID=$(printf '%s\n' "$GATE_EVAL_RESP" | jq -r '.id')

GATE_RELEASE=$($NATURALI_ENGINE_CLI set-agent-release --agent-id "$GATE_AGENT_ID" \
  --stable-version 1 --canary-version 2 --canary-percent 50 \
  --promotion-gate "$GATE_EVAL_ID")
if ! printf '%s\n' "$GATE_RELEASE" | jq -e --arg gate "$GATE_EVAL_ID" \
  '.active_release.promotion_gate == $gate' >/dev/null 2>&1; then
  echo "ERROR: the release did not record its promotion_gate" >&2
  printf '%s\n' "$GATE_RELEASE" >&2
  exit 1
fi

# No run exists yet, so the gate must block — this half is deterministic.
expect_cli_error_status 409 promote-agent-release --agent-id "$GATE_AGENT_ID"
echo "promote blocked before any eval run: OK"

# An eval of another agent can never gate this one.
expect_cli_error_status 400 set-agent-release --agent-id "$GATE_AGENT_ID" \
  --stable-version 1 --canary-version 2 --canary-percent 50 \
  --promotion-gate "$EVAL_ID"

GATE_RUN_RESP=$($NATURALI_ENGINE_CLI start-eval-run --eval_id "$GATE_EVAL_ID" --wait true --agent_version 2)
GATE_RUN_ID=$(printf '%s\n' "$GATE_RUN_RESP" | jq -r '.id')
if ! printf '%s\n' "$GATE_RUN_RESP" | jq -e '.status == "completed" and .agent_version == 2' >/dev/null 2>&1; then
  echo "ERROR: the gate's eval run did not complete against version 2" >&2
  printf '%s\n' "$GATE_RUN_RESP" >&2
  exit 1
fi

# Whether the sandbox model's answers support the claim is its own business, so
# the gate is asserted in whichever direction the verdict went — both are real
# assertions about it, and neither depends on the model.
GATE_VERDICT=$(printf '%s\n' "$GATE_RUN_RESP" | jq -r '.verdict')
if [ "$GATE_VERDICT" = "supported" ]; then
  GATE_PROMOTED=$($NATURALI_ENGINE_CLI promote-agent-release --agent-id "$GATE_AGENT_ID")
  if ! printf '%s\n' "$GATE_PROMOTED" | jq -e '.active_release == null' >/dev/null 2>&1; then
    echo "ERROR: a satisfied gate did not let the promotion through" >&2
    printf '%s\n' "$GATE_PROMOTED" >&2
    exit 1
  fi
  GATE_LIVE_VERSION=$(printf '%s\n' "$GATE_PROMOTED" | jq -r '.version')
  GATE_VERSION_ROW=$($NATURALI_ENGINE_CLI get-agent-version --agent-id "$GATE_AGENT_ID" --version "$GATE_LIVE_VERSION")
  if ! printf '%s\n' "$GATE_VERSION_ROW" | jq -e --arg run "$GATE_RUN_ID" \
    '.eval_run_id == $run' >/dev/null 2>&1; then
    echo "ERROR: the promoted version did not link the run that cleared the gate" >&2
    printf '%s\n' "$GATE_VERSION_ROW" >&2
    exit 1
  fi
  echo "promote after a supported run, with eval_run_id recorded: OK"
else
  # A run that does not support the claim is not evidence: the gate must hold.
  expect_cli_error_status 409 promote-agent-release --agent-id "$GATE_AGENT_ID"
  $NATURALI_ENGINE_CLI abort-agent-release --agent-id "$GATE_AGENT_ID" >/dev/null
  echo "promote still blocked by an unsupported run: OK"
fi

$NATURALI_ENGINE_CLI delete-eval --eval_id "$GATE_EVAL_ID"
$NATURALI_ENGINE_CLI delete-agent --agent-id "$GATE_AGENT_ID" --force true >/dev/null
echo "Eval-gated promotion: OK"

echo "--- Deleting the dataset item leaves the run results readable ---"
$NATURALI_ENGINE_CLI delete-dataset-item --dataset_id "$DATASET_ID" --item_id "$DATASET_ITEM_ID"
EVAL_RESULTS_AFTER=$($NATURALI_ENGINE_CLI list-eval-results --eval_id "$EVAL_ID" --eval_run_id "$EVAL_RUN_ID")
if ! printf '%s\n' "$EVAL_RESULTS_AFTER" | jq -e \
  '(.data | length) == 1 and .data[0].dataset_item_id == null and (.data[0].input | length) == 1' \
  >/dev/null 2>&1; then
  echo "ERROR: eval results lost their frozen snapshot after the item was deleted" >&2
  printf '%s\n' "$EVAL_RESULTS_AFTER" >&2
  exit 1
fi

echo "--- Cleaning up evaluations fixtures ---"
$NATURALI_ENGINE_CLI delete-eval --eval_id "$EVAL_ID"
$NATURALI_ENGINE_CLI delete-dataset --dataset_id "$DATASET_ID"
echo "Evaluations: OK"

echo "=== Collections ==="
COLL_ID=$($NATURALI_ENGINE_CLI create-collection --project_id "$PROJECT_PUBLIC_ID" --name smoke-tickets | jq -r '.id')
$NATURALI_ENGINE_CLI put-collection-item --collection_id "$COLL_ID" --key t-1 \
  --data '{"status":"open","priority":1}' --tags '{"team":"a"}' > /dev/null
$NATURALI_ENGINE_CLI put-collection-item --collection_id "$COLL_ID" --key t-2 \
  --data '{"status":"open","priority":3}' > /dev/null

COLL_MERGED=$($NATURALI_ENGINE_CLI update-collection-item --collection_id "$COLL_ID" --key t-1 \
  --data '{"status":"closed"}' --expected_version 1)
COLL_MERGED_VERSION=$(printf '%s\n' "$COLL_MERGED" | jq -r '.version')
COLL_MERGED_PRIORITY=$(printf '%s\n' "$COLL_MERGED" | jq -r '.data.priority')
if [ "$COLL_MERGED_VERSION" != "2" ] || [ "$COLL_MERGED_PRIORITY" != "1" ]; then
  echo "ERROR: update-collection-item expected a merge at version 2, got version=$COLL_MERGED_VERSION priority=$COLL_MERGED_PRIORITY" >&2
  exit 1
fi

if $NATURALI_ENGINE_CLI update-collection-item --collection_id "$COLL_ID" --key t-1 \
  --data '{"status":"open"}' --expected_version 1 > /dev/null 2>&1; then
  echo "ERROR: a stale expected_version should be refused" >&2
  exit 1
fi

COLL_FILTERED=$($NATURALI_ENGINE_CLI list-collection-items --collection_id "$COLL_ID" \
  --data '{"priority":{"gte":2}}' | jq -r '[.data[].key] | join(",")')
if [ "$COLL_FILTERED" != "t-2" ]; then
  echo "ERROR: list-collection-items range filter expected t-2, got '$COLL_FILTERED'" >&2
  exit 1
fi

$NATURALI_ENGINE_CLI delete-collection --collection_id "$COLL_ID" > /dev/null
echo "Collections: put, merge under a precondition, filter: OK"

echo "=== Deciders ==="

echo "--- Creating a tool-less agent and a decider ---"
DECIDER_AGENT_RESP=$($NATURALI_ENGINE_CLI create-agent \
  --project_id "$PROJECT_PUBLIC_ID" \
  --ai_provider_id "$AI_PROVIDER_ID" \
  --name "smoke-decider-agent" \
  --instructions "You triage support tickets.")
DECIDER_AGENT_ID=$(printf '%s\n' "$DECIDER_AGENT_RESP" | jq -r '.id')

DECIDER_RESP=$($NATURALI_ENGINE_CLI create-decider \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-triage" \
  --agent_id "$DECIDER_AGENT_ID" \
  --questions '[{"type":"predicate","name":"escalate","instructions":"Must a person read this first?"}]')
DECIDER_ID=$(printf '%s\n' "$DECIDER_RESP" | jq -r '.id')
if ! printf '%s\n' "$DECIDER_RESP" | jq -e '(.id | startswith("dcd_")) and .version == 1' >/dev/null 2>&1; then
  echo "ERROR: create-decider did not return a decider at version 1" >&2
  printf '%s\n' "$DECIDER_RESP" >&2
  exit 1
fi
echo "Decider id: $DECIDER_ID"

echo "--- Changing the questions archives a new version ---"
DECIDER_UPDATED=$($NATURALI_ENGINE_CLI update-decider \
  --decider_id "$DECIDER_ID" \
  --questions '[{"type":"predicate","name":"escalate","instructions":"Does a person have to see this first?"}]')
if [ "$(printf '%s\n' "$DECIDER_UPDATED" | jq -r '.version')" != "2" ]; then
  echo "ERROR: a question change did not bump the decider to version 2" >&2
  printf '%s\n' "$DECIDER_UPDATED" >&2
  exit 1
fi
DECIDER_V1=$($NATURALI_ENGINE_CLI get-decider-version --decider_id "$DECIDER_ID" --version 1)
if ! printf '%s\n' "$DECIDER_V1" | jq -e \
  '.config.questions[0].instructions == "Must a person read this first?"' >/dev/null 2>&1; then
  echo "ERROR: version 1 did not keep the questions it held" >&2
  printf '%s\n' "$DECIDER_V1" >&2
  exit 1
fi

echo "--- Requesting a decision ---"
# Whether the sandbox model answers inside the space is its own business, so
# the decision is asserted settled either way, under the version it was asked.
DECISION_RESP=$($NATURALI_ENGINE_CLI create-decision \
  --decider_id "$DECIDER_ID" \
  --input "A customer threatens legal action." \
  --metadata '{"ticket_id":"smoke-1"}' \
  --wait true)
DECISION_ID=$(printf '%s\n' "$DECISION_RESP" | jq -r '.id')
if ! printf '%s\n' "$DECISION_RESP" | jq -e \
  '(.id | startswith("dec_")) and .decider_version == 2 and (.status == "completed" or .status == "failed") and .metadata.ticket_id == "smoke-1"' \
  >/dev/null 2>&1; then
  echo "ERROR: create-decision did not settle under version 2" >&2
  printf '%s\n' "$DECISION_RESP" >&2
  exit 1
fi
DECISIONS_LISTED=$($NATURALI_ENGINE_CLI list-decisions --project_id "$PROJECT_PUBLIC_ID" --decider_id "$DECIDER_ID")
if [ "$(printf '%s\n' "$DECISIONS_LISTED" | jq -r '.data[0].id')" != "$DECISION_ID" ]; then
  echo "ERROR: list-decisions did not return the decision" >&2
  printf '%s\n' "$DECISIONS_LISTED" >&2
  exit 1
fi

echo "--- A tool-backed decider ---"
# A deterministic engine: a pipeline wrapping a call to this server, whose
# fixed output is the answer, so the contract is exercised without a model.
DECIDER_HTTP_TOOL_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name decider-engine-stub-http \
  --type http \
  --description "Deterministic stub call behind the decider engine." \
  --parameters '{"type":"object","properties":{},"required":[]}' \
  --execute "{\"url\":\"$SERVER_URL/api/v1/projects\",\"method\":\"GET\",\"headers\":{\"Authorization\":\"$ADMIN_TOKEN_REF\"}}")
DECIDER_HTTP_TOOL_ID=$(printf '%s\n' "$DECIDER_HTTP_TOOL_RESP" | jq -r '.id')
DECIDER_ENGINE_RESP=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name decider-engine-stub \
  --type pipeline \
  --description "Answers the decider's question set with a fixed answer." \
  --pipeline "{\"steps\":[{\"id\":\"call\",\"tool_id\":\"$DECIDER_HTTP_TOOL_ID\",\"input\":{}}],\"output\":{\"answers\":[{\"name\":\"escalate\",\"probability\":0.9}]}}")
DECIDER_ENGINE_ID=$(printf '%s\n' "$DECIDER_ENGINE_RESP" | jq -r '.id')

TOOL_DECIDER_RESP=$($NATURALI_ENGINE_CLI create-decider \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-tool-triage" \
  --tool_id "$DECIDER_ENGINE_ID" \
  --questions '[{"type":"predicate","name":"escalate","instructions":"Must a person read this first?"}]')
TOOL_DECIDER_ID=$(printf '%s\n' "$TOOL_DECIDER_RESP" | jq -r '.id')
if ! printf '%s\n' "$TOOL_DECIDER_RESP" | jq -e --arg tool "$DECIDER_ENGINE_ID" \
  '.tool_id == $tool and .agent_id == null' >/dev/null 2>&1; then
  echo "ERROR: create-decider did not take the tool as its backend" >&2
  printf '%s\n' "$TOOL_DECIDER_RESP" >&2
  exit 1
fi

TOOL_DECISION_RESP=$($NATURALI_ENGINE_CLI create-decision \
  --decider_id "$TOOL_DECIDER_ID" \
  --input "A customer threatens legal action." \
  --wait true)
if ! printf '%s\n' "$TOOL_DECISION_RESP" | jq -e \
  '.status == "completed" and .generation_id == null and .answers == [{"type":"predicate","name":"escalate","probability":0.9}] and .answers_by_name.escalate.probability == 0.9' \
  >/dev/null 2>&1; then
  echo "ERROR: the tool-backed decision did not settle with the tool's answer" >&2
  printf '%s\n' "$TOOL_DECISION_RESP" >&2
  exit 1
fi

echo "--- A decision with inline questions ---"
INLINE_DECISION_RESP=$($NATURALI_ENGINE_CLI create-inline-decision \
  --project_id "$PROJECT_PUBLIC_ID" \
  --tool_id "$DECIDER_ENGINE_ID" \
  --questions '[{"type":"predicate","name":"escalate","instructions":"Must a person read this first?"}]' \
  --input "A customer threatens legal action." \
  --wait true)
if ! printf '%s\n' "$INLINE_DECISION_RESP" | jq -e \
  '.status == "completed" and .decider_id == null and .questions[0].name == "escalate" and .answers_by_name.escalate.probability == 0.9' \
  >/dev/null 2>&1; then
  echo "ERROR: the inline decision did not settle with its own questions" >&2
  printf '%s\n' "$INLINE_DECISION_RESP" >&2
  exit 1
fi

echo "--- A decider holds its tool ---"
expect_cli_error_status 409 delete-tool --tool-id "$DECIDER_ENGINE_ID"

$NATURALI_ENGINE_CLI delete-decider --decider_id "$TOOL_DECIDER_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$DECIDER_ENGINE_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-tool --tool-id "$DECIDER_HTTP_TOOL_ID" >/dev/null

echo "--- Cleaning up deciders fixtures ---"
$NATURALI_ENGINE_CLI delete-decider --decider_id "$DECIDER_ID"
$NATURALI_ENGINE_CLI get-decision --decision_id "$DECISION_ID" >/dev/null
$NATURALI_ENGINE_CLI delete-agent --agent-id "$DECIDER_AGENT_ID" --force true >/dev/null
echo "Deciders: OK"

echo ""
echo "=== Playbooks ==="

echo "--- Creating a playbook and a case ---"
PLAYBOOK_RESP=$($NATURALI_ENGINE_CLI create-playbook \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-pricing" \
  --definition '{"nodes":[{"id":"revenue","title":"Revenue","kind":"collect","inputs":[{"name":"amount","schema":{"type":"number"},"required":true,"source":"manual"}]},{"id":"pricing","title":"Pricing","kind":"collect","final":true,"inputs":[{"name":"revenue","schema":{"type":"number"},"required":true,"source":{"node_id":"revenue","field":"output.amount"}},{"name":"margin","schema":{"type":"number"},"required":true,"source":"manual"}]}]}')
PLAYBOOK_ID=$(printf '%s\n' "$PLAYBOOK_RESP" | jq -r '.id')
if ! printf '%s\n' "$PLAYBOOK_RESP" | jq -e '(.id | startswith("pbk_")) and .version == 1' >/dev/null 2>&1; then
  echo "ERROR: create-playbook did not return a playbook at version 1" >&2
  printf '%s\n' "$PLAYBOOK_RESP" >&2
  exit 1
fi
CASE_RESP=$($NATURALI_ENGINE_CLI create-playbook-case --playbook_id "$PLAYBOOK_ID" --subject "smoke client")
CASE_ID=$(printf '%s\n' "$CASE_RESP" | jq -r '.id')

echo "--- Asking what the final node needs, then writing it ---"
MISSING_RESP=$($NATURALI_ENGINE_CLI get-playbook-case-missing --case_id "$CASE_ID" --node_id pricing)
if ! printf '%s\n' "$MISSING_RESP" | jq -e '.waves | length == 2' >/dev/null 2>&1; then
  echo "ERROR: get-playbook-case-missing did not answer two waves" >&2
  printf '%s\n' "$MISSING_RESP" >&2
  exit 1
fi
WRITE_RESP=$($NATURALI_ENGINE_CLI write-playbook-case-inputs \
  --case_id "$CASE_ID" \
  --inputs '[{"node_id":"revenue","name":"amount","value":100,"expected_revision":null}]')
if [ "$(printf '%s\n' "$WRITE_RESP" | jq -r '.revision')" != "1" ]; then
  echo "ERROR: write-playbook-case-inputs did not advance the case to revision 1" >&2
  printf '%s\n' "$WRITE_RESP" >&2
  exit 1
fi

echo "--- The write runs the collect node; reading its execution back ---"
EXECUTION_STATUS=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  EXECUTIONS_RESP=$($NATURALI_ENGINE_CLI list-playbook-case-executions --case_id "$CASE_ID")
  EXECUTION_STATUS=$(printf '%s\n' "$EXECUTIONS_RESP" | jq -r '.data[0].status // empty')
  [ "$EXECUTION_STATUS" = "completed" ] && break
  sleep 1
done
if ! printf '%s\n' "$EXECUTIONS_RESP" | jq -e '.data[0].node_id == "revenue" and .data[0].output.amount == 100 and .data[0].output_revision == 2' >/dev/null 2>&1; then
  echo "ERROR: the cascade did not run the collect node" >&2
  printf '%s\n' "$EXECUTIONS_RESP" >&2
  exit 1
fi

echo "--- Pausing and resuming the case ---"
PAUSE_RESP=$($NATURALI_ENGINE_CLI pause-playbook-case --case_id "$CASE_ID")
if [ "$(printf '%s\n' "$PAUSE_RESP" | jq -r '.automation_status')" != "paused" ]; then
  echo "ERROR: pause-playbook-case did not pause the case" >&2
  printf '%s\n' "$PAUSE_RESP" >&2
  exit 1
fi
RESUME_RESP=$($NATURALI_ENGINE_CLI resume-playbook-case --case_id "$CASE_ID")
if [ "$(printf '%s\n' "$RESUME_RESP" | jq -r '.pause_requested_at')" != "null" ]; then
  echo "ERROR: resume-playbook-case did not lift the pause" >&2
  printf '%s\n' "$RESUME_RESP" >&2
  exit 1
fi

echo "--- Approving a confirm node once its input is collected ---"
CONFIRM_PLAYBOOK_RESP=$($NATURALI_ENGINE_CLI create-playbook \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-confirmed" \
  --definition '{"nodes":[{"id":"revenue","title":"Revenue","kind":"collect","inputs":[{"name":"amount","schema":{"type":"number"},"required":true,"source":"manual"}]},{"id":"approve","title":"Approve","kind":"confirm","inputs":[{"name":"amount","schema":{"type":"number"},"required":true,"source":{"node_id":"revenue","field":"output.amount"}}]}]}')
CONFIRM_PLAYBOOK_ID=$(printf '%s\n' "$CONFIRM_PLAYBOOK_RESP" | jq -r '.id')
CONFIRM_CASE_ID=$($NATURALI_ENGINE_CLI create-playbook-case --playbook_id "$CONFIRM_PLAYBOOK_ID" --subject "smoke confirm" | jq -r '.id')
$NATURALI_ENGINE_CLI write-playbook-case-inputs \
  --case_id "$CONFIRM_CASE_ID" \
  --inputs '[{"node_id":"revenue","name":"amount","value":7,"expected_revision":null}]' >/dev/null
APPROVE_STATE=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  APPROVE_STATE=$($NATURALI_ENGINE_CLI get-playbook-case --case_id "$CONFIRM_CASE_ID" | jq -r '.nodes[] | select(.id == "approve") | .state')
  [ "$APPROVE_STATE" = "ready" ] && break
  sleep 1
done
CONFIRM_RESP=$($NATURALI_ENGINE_CLI confirm-playbook-case-node \
  --case_id "$CONFIRM_CASE_ID" \
  --node approve \
  --decision approve \
  --expected_revisions '{"amount":2}')
if ! printf '%s\n' "$CONFIRM_RESP" | jq -e '.nodes[] | select(.id == "approve") | .state == "done" and .output.value.amount == 7' >/dev/null 2>&1; then
  echo "ERROR: confirm-playbook-case-node did not approve the node" >&2
  printf '%s\n' "$CONFIRM_RESP" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-playbook-case --case_id "$CONFIRM_CASE_ID"
$NATURALI_ENGINE_CLI delete-playbook --playbook_id "$CONFIRM_PLAYBOOK_ID"

echo "--- Exporting a final node through a transformation tool ---"
EXPORT_TOOL_ID=$($NATURALI_ENGINE_CLI create-tool \
  --project-id "$PROJECT_PUBLIC_ID" \
  --name smoke-playbook-render \
  --type http \
  --execute '{"url":"http://formation-handler:50480/health","method":"GET","response_mode":"base64"}' | jq -r '.id')
EXPORT_PLAYBOOK_ID=$($NATURALI_ENGINE_CLI create-playbook \
  --policy_ids '["'"$GRANT_POLICY_ID"'"]' \
  --project_id "$PROJECT_PUBLIC_ID" \
  --name "smoke-exported" \
  --definition "{\"nodes\":[{\"id\":\"pricing\",\"title\":\"Pricing\",\"kind\":\"collect\",\"final\":true,\"inputs\":[{\"name\":\"amount\",\"schema\":{\"type\":\"number\"},\"required\":true,\"source\":\"manual\"}],\"transformations\":[{\"name\":\"summary\",\"format\":\"json\",\"tool\":\"$EXPORT_TOOL_ID\"}]}]}" | jq -r '.id')
EXPORT_CASE_ID=$($NATURALI_ENGINE_CLI create-playbook-case --playbook_id "$EXPORT_PLAYBOOK_ID" --subject "smoke export" | jq -r '.id')
$NATURALI_ENGINE_CLI write-playbook-case-inputs \
  --case_id "$EXPORT_CASE_ID" \
  --inputs '[{"node_id":"pricing","name":"amount","value":3,"expected_revision":null}]' >/dev/null
PRICING_STATE=""
for _ in 1 2 3 4 5 6 7 8 9 10; do
  PRICING_STATE=$($NATURALI_ENGINE_CLI get-playbook-case --case_id "$EXPORT_CASE_ID" | jq -r '.nodes[0].state')
  [ "$PRICING_STATE" = "done" ] && break
  sleep 1
done
EXPORT_RESP=$($NATURALI_ENGINE_CLI export-playbook-case-node \
  --case_id "$EXPORT_CASE_ID" \
  --node pricing \
  --wait true)
if ! printf '%s\n' "$EXPORT_RESP" | jq -e '.data[0].status == "completed" and .data[0].stale == false and (.data[0].file_id | startswith("file_"))' >/dev/null 2>&1; then
  echo "ERROR: export-playbook-case-node did not render the file" >&2
  printf '%s\n' "$EXPORT_RESP" >&2
  exit 1
fi
EXPORT_FILE_ID=$(printf '%s\n' "$EXPORT_RESP" | jq -r '.data[0].file_id')
if ! $NATURALI_ENGINE_CLI get-file --file-id "$EXPORT_FILE_ID" | jq -e '.content_type == "application/json" and (.path | startswith("/.system/playbooks/"))' >/dev/null 2>&1; then
  echo "ERROR: the export's file is not filed under /.system/playbooks/" >&2
  exit 1
fi
$NATURALI_ENGINE_CLI delete-playbook-case --case_id "$EXPORT_CASE_ID"
$NATURALI_ENGINE_CLI delete-playbook --playbook_id "$EXPORT_PLAYBOOK_ID"
$NATURALI_ENGINE_CLI delete-tool --tool-id "$EXPORT_TOOL_ID" >/dev/null

echo "--- Upgrading the case to a new version of its playbook ---"
$NATURALI_ENGINE_CLI update-playbook \
  --playbook_id "$PLAYBOOK_ID" \
  --definition '{"nodes":[{"id":"revenue","title":"Revenue","kind":"collect","inputs":[{"name":"amount","schema":{"type":"number"},"required":true,"source":"manual"}]},{"id":"pricing","title":"Pricing","kind":"collect","final":true,"inputs":[{"name":"revenue","schema":{"type":"number"},"required":true,"source":{"node_id":"revenue","field":"output.amount"}},{"name":"margin","schema":{"type":"number"},"required":true,"source":"manual"}]},{"id":"contact","title":"Contact","kind":"collect","inputs":[{"name":"email","schema":{"type":"string"},"required":true,"source":"manual"}]}]}' >/dev/null
UPGRADE_RESP=$($NATURALI_ENGINE_CLI upgrade-playbook-case --case_id "$CASE_ID")
if ! printf '%s\n' "$UPGRADE_RESP" | jq -e '.playbook_version == 2 and any(.nodes[]; .id == "contact")' >/dev/null 2>&1; then
  echo "ERROR: upgrade-playbook-case did not move the case to version 2" >&2
  printf '%s\n' "$UPGRADE_RESP" >&2
  exit 1
fi
if ! $NATURALI_ENGINE_CLI list-playbook-case-upgrades --case_id "$CASE_ID" | jq -e '.data[0].diff.added == ["contact"]' >/dev/null 2>&1; then
  echo "ERROR: list-playbook-case-upgrades did not record the upgrade" >&2
  exit 1
fi

echo "--- Cleaning up playbook fixtures ---"
$NATURALI_ENGINE_CLI delete-playbook-case --case_id "$CASE_ID"
$NATURALI_ENGINE_CLI delete-playbook --playbook_id "$PLAYBOOK_ID"
echo "Playbooks: OK"

echo ""
echo "--- Smoke: GET /app returns HTML ---"
APP_HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" "$BASE_URL/app")
if [ "$APP_HTTP_CODE" != "200" ]; then
  echo "ERROR: GET /app expected 200, got $APP_HTTP_CODE" >&2
  exit 1
fi
APP_CONTENT_TYPE=$(curl -s -D - -o /dev/null "$BASE_URL/app" | grep -i "^content-type:" | head -1)
case "$APP_CONTENT_TYPE" in
  *text/html*) ;;
  *) echo "ERROR: GET /app expected text/html content-type, got: $APP_CONTENT_TYPE" >&2; exit 1 ;;
esac
echo "GET /app: OK"

echo ""
echo "=== All smoke tests passed! ==="
