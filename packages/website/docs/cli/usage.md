---
description: "Common naturali engine CLI workflows and command examples for agents, sessions, projects, and more."
sidebar_position: 2
---

# CLI Usage Examples

All examples assume a configured profile ([setup](./introduction.md)).

## Configure a Profile

```bash
naturali-engine configure
# Base URL: http://localhost:5047
# Token (hidden): <your-jwt-or-sdk-key>
```

Multiple environments:

```bash
naturali-engine configure --profile prod
# Base URL: https://api.example.com
# Token (hidden): sk_...

naturali-engine --profile prod list-actors --project-id proj_01
```

## List All Commands

```bash
naturali-engine list-commands
```

## Users

```bash
naturali-engine bootstrap-user --username admin --password supersecret
naturali-engine login-user --username admin --password supersecret
```

## Projects

```bash
# Create a project
naturali-engine create-project --name "My Project"

# List all projects
naturali-engine list-projects

# Get a specific project
naturali-engine get-project --project-id proj_01
```

## Actors

```bash
# List actors for a project
naturali-engine list-actors --project-id proj_01

# Create an actor
naturali-engine create-actor --name "Support Bot" --project-id proj_01

# Get a specific actor
naturali-engine get-actor --actor-id actor_01

# Delete an actor
naturali-engine delete-actor --actor-id actor_01
```

## Files

```bash
# List files in a project
naturali-engine list-files --project-id proj_01

# Get a specific file
naturali-engine get-file --file-id file_01

# Delete a file
naturali-engine delete-file --file-id file_01
```

## Testing Webhooks Locally

`naturali-engine listen` receives outbound [Webhook](../modules/webhooks.md) deliveries and inbound [Trigger](../modules/triggers.md) `X-Naturali-Engine-Signature` payloads on a local HTTP server:

```bash
naturali-engine listen --port 8787 --path /webhook --secret "$WEBHOOK_SECRET"
# Listening for naturali engine webhooks on http://localhost:8787/webhook
```

Point a webhook's `url` (or a `webhook`-type trigger's target, via a tunnel such as `ngrok`) at this address.

- `--port` — port to listen on (default `8787`)
- `--path` — request path to accept (default `/webhook`)
- `--secret` — verify the payload's signature against this webhook/trigger secret, read from `X-Naturali-Engine-Signature` (`t=<unix>,v1=<hex>`, an HMAC-SHA256 of `<t>.<body>`); a mismatch or any other value is rejected with `401`
- `--filter` — only print events matching a pattern, e.g. `generations.*,files.*` (comma-separated, trailing `*` wildcard)
- `--json` — print one JSON object per line instead of a human-readable block

Each accepted delivery prints `event_type`, `delivery_id`, signature validity (with `--secret`), then the pretty-printed payload.

## Passing Body Fields

REST field names in kebab-case; path parameters keep resource-specific names:

```bash
naturali-engine create-actor --name "My Bot" --project-id proj_01
naturali-engine update-actor --actor-id actor_01 --name "Renamed Bot"
```

## JSON Output

Every command prints the API response as JSON:

```bash
naturali-engine get-actor --actor-id actor_01
# {
#   "id": "actor_01",
#   "name": "Support Bot",
#   "type": "ai",
#   ...
# }
```

Pipe to `jq`:

```bash
naturali-engine list-actors --project-id proj_01 | jq '.[].name'
```
