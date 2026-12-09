#!/bin/sh
# Runs an image's schema step the way a deployer does: a one-off container
# given only tests/schema-step.env, against an empty database, then again on
# the migrated one. Usage: tests/schema-step.sh <image>
set -e

IMAGE="${1:?usage: tests/schema-step.sh <image>}"
DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ENV_FILE="$DIR/schema-step.env"
DB="engine-schema-step-db-$$"

value() {
  sed -n "s/^$1=//p" "$ENV_FILE"
}

cleanup() {
  docker rm -f "$DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --name "$DB" \
  -e POSTGRES_DB="$(value DATABASE_NAME)" \
  -e POSTGRES_USER="$(value DATABASE_USER)" \
  -e POSTGRES_PASSWORD="$(value DATABASE_PASSWORD)" \
  -p "$(value DATABASE_PORT):5432" \
  pgvector/pgvector:0.8.2-pg18-trixie >/dev/null

i=0
until docker exec "$DB" pg_isready -h 127.0.0.1 -U "$(value DATABASE_USER)" -d "$(value DATABASE_NAME)" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "database did not become ready" >&2
    exit 1
  fi
  sleep 1
done

for pass in empty migrated; do
  echo "schema step on the $pass database"
  docker run --rm --network host --env-file "$ENV_FILE" "$IMAGE" \
    node packages/server/dist/migrate.mjs run
done
