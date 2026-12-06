#!/bin/bash
# Run tutorial validation for all (or one) tutorials, skipping entries listed in
# IGNORE_FILE. Usage: bash /run-tutorials.sh
#
# Environment:
#   NATURALI_ENGINE_BASE_URL    Server base URL (required)
#   TUTORIAL_ID      Run only this tutorial, by filename without .md
#   TUTORIAL_SHARD   Run only shard i of n of the sorted list, as i/n
#   TUTORIALS_DIR    Directory of *.md tutorials (default: /tutorials)
#   IGNORE_FILE      Path to .tutorialsignore
#   TUTORIALS_SH     Path to tutorials-tests.sh
#   VERBOSE          Set to 1 for verbose output

set -e

NATURALI_ENGINE_BASE_URL="${NATURALI_ENGINE_BASE_URL:?NATURALI_ENGINE_BASE_URL is required}"
TUTORIALS_DIR="${TUTORIALS_DIR:-/tutorials}"
IGNORE_FILE="${IGNORE_FILE:-/repo/tests/.tutorialsignore}"
TUTORIALS_SH="${TUTORIALS_SH:-/tutorials-tests.sh}"
VERBOSE="${VERBOSE:-0}"

# ---------------------------------------------------------------------------
# Build ignore set from IGNORE_FILE (strip comments and blank lines).
# ---------------------------------------------------------------------------
declare -A IGNORED
if [[ -f "$IGNORE_FILE" ]]; then
  while IFS= read -r line; do
    # strip leading/trailing whitespace
    line=$(echo "$line" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
    [[ -z "$line" || "$line" =~ ^# ]] && continue
    IGNORED["$line"]=1
  done < "$IGNORE_FILE"
fi

# ---------------------------------------------------------------------------
# Collect tutorial files.
# ---------------------------------------------------------------------------
declare -a TO_RUN

if [[ -n "$TUTORIAL_ID" ]]; then
  # Run a single specific tutorial
  target="${TUTORIALS_DIR}/${TUTORIAL_ID}.md"
  if [[ ! -f "$target" ]]; then
    echo "ERROR: Tutorial not found: $target" >&2
    exit 1
  fi
  TO_RUN=("$target")
else
  # Discover all *.md files, sort for deterministic order
  while IFS= read -r -d '' file; do
    base=$(basename "$file" .md)
    if [[ -n "${IGNORED[$base]}" ]]; then
      echo "(skipping ignored tutorial: $base)"
      continue
    fi
    TO_RUN+=("$file")
  done < <(find "$TUTORIALS_DIR" -maxdepth 1 -name '*.md' -print0 | sort -z)
fi

# ---------------------------------------------------------------------------
# TUTORIAL_SHARD=i/n keeps every n-th tutorial of the sorted list, starting at
# the i-th: each CI shard gets its own server and Ollama, which is the
# bottleneck the tutorials share inside one container.
# ---------------------------------------------------------------------------
if [[ -n "$TUTORIAL_SHARD" ]]; then
  if [[ ! "$TUTORIAL_SHARD" =~ ^([0-9]+)/([0-9]+)$ ]] ||
    ((BASH_REMATCH[2] < 1 || BASH_REMATCH[1] < 1 || BASH_REMATCH[1] > BASH_REMATCH[2])); then
    echo "ERROR: TUTORIAL_SHARD must be i/n with 1 <= i <= n, got: $TUTORIAL_SHARD" >&2
    exit 1
  fi
  shard_index=$((BASH_REMATCH[1] - 1))
  shard_total=${BASH_REMATCH[2]}
  declare -a SHARD
  for i in "${!TO_RUN[@]}"; do
    if ((i % shard_total == shard_index)); then
      SHARD+=("${TO_RUN[$i]}")
    fi
  done
  TO_RUN=("${SHARD[@]}")
  echo "(shard $TUTORIAL_SHARD)"
fi

if [[ ${#TO_RUN[@]} -eq 0 ]]; then
  echo "No tutorials to run."
  exit 0
fi

echo "=========================================="
echo "Tutorials to run: ${#TO_RUN[@]}"
for f in "${TO_RUN[@]}"; do echo "  - $(basename "$f")"; done
echo "=========================================="
echo ""

# ---------------------------------------------------------------------------
# Bootstrap admin user (idempotent — 409 is fine).
# ---------------------------------------------------------------------------
echo "=== Bootstrapping admin user ==="
STATUS=$(curl -s -o /dev/null -w "%{http_code}" \
  -X POST "${NATURALI_ENGINE_BASE_URL}/api/v1/users/bootstrap" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"Admin1234!"}')
if [ "$STATUS" = "201" ] || [ "$STATUS" = "409" ]; then
  echo "Bootstrap status: $STATUS — ok"
else
  echo "ERROR: Bootstrap returned HTTP $STATUS" >&2
  exit 1
fi
echo ""

# ---------------------------------------------------------------------------
# Run tutorials in parallel, each with an isolated HOME to avoid profile
# file races (tutorials write ~/.naturali-engine/config.json during login/configure).
# ---------------------------------------------------------------------------
LOG_DIR=$(mktemp -d)
declare -A PIDS  # name → pid
declare -A LOGS  # name → log file

for tutorial in "${TO_RUN[@]}"; do
  name=$(basename "$tutorial" .md)
  log="${LOG_DIR}/${name}.log"
  LOGS["$name"]="$log"
  tutorial_home=$(mktemp -d)
  (
    HOME="$tutorial_home" bash "$TUTORIALS_SH" "$tutorial"
  ) >"$log" 2>&1 &
  PIDS["$name"]=$!
  echo "Started tutorial: $name (pid ${PIDS[$name]})"
done

echo ""

# ---------------------------------------------------------------------------
# Wait for all and collect results.
# ---------------------------------------------------------------------------
PASS=0
FAIL=0
FAILED_TUTORIALS=()

for name in "${!PIDS[@]}"; do
  pid="${PIDS[$name]}"
  set +e
  wait "$pid"
  rc=$?
  set -e
  echo "=========================================="
  echo "Tutorial: $name"
  echo "=========================================="
  cat "${LOGS[$name]}"
  if [[ $rc -eq 0 ]]; then
    echo ""
    echo "✅ $name passed"
    PASS=$((PASS + 1))
  else
    echo ""
    echo "❌ $name FAILED (exit $rc)"
    FAIL=$((FAIL + 1))
    FAILED_TUTORIALS+=("$name")
  fi
  echo ""
done

rm -rf "$LOG_DIR"

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo "=========================================="
echo "Results: $PASS passed, $FAIL failed"
if [[ ${#FAILED_TUTORIALS[@]} -gt 0 ]]; then
  echo "Failed tutorials:"
  for t in "${FAILED_TUTORIALS[@]}"; do echo "  - $t"; done
  echo "=========================================="
  exit 1
fi
echo "All tutorials passed."
echo "=========================================="
