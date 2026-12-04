#!/bin/bash
# Usage: compose-test.sh <compose file> <test service>
# Runs the stack and passes only when the test service ran and exited 0:
# `--exit-code-from` answers 0 when a dependency fails and the service never starts.
set -uo pipefail

file="$1"
service="$2"

docker compose -f "$file" up --build --renew-anon-volumes --remove-orphans \
  --abort-on-container-exit --exit-code-from "$service"
code=$?

result="$(docker compose -f "$file" ps -a --format '{{.State}} {{.ExitCode}}' "$service")"
if [ "$result" != "exited 0" ]; then
  echo "$service did not run to success (compose: $code; container: ${result:-none})" >&2
  exit 1
fi
exit "$code"
