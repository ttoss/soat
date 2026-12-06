---
description: 'Overview of naturali engine platform modules exposed through the REST API, MCP server, CLI, and SDK.'
title: Platform
sidebar_label: Platform Overview
slug: /modules
---

# Platform

naturali engine's functionality is organized into **modules**: named resources exposed through the [REST API](/docs/api), [MCP server](/docs/mcp), [CLI](/docs/cli), and [SDK](/docs/sdk). Each page covers the resource, its data model, key concepts, and examples on every client surface.

## Identity & Access

Who can do what, and with which credentials.

- [Users](./users.md) — accounts, roles, and authentication
- [Projects](./projects.md) — the primary resource boundary; almost everything belongs to a project
- [Organizations](./organizations.md) — projects grouped under one owner, with policies capping every check in them
- [IAM & Policies](./iam.md) — how permissions are evaluated
- [Policies](./policies.md) — reusable policy documents granting `resource:Action` permissions
- [API Keys](./api-keys.md) — project-scoped and personal keys with policy attachments
- [Shares](./shares.md) — grant another project actions on one of your tools or agents
- [OAuth](./oauth.md) — the OAuth flow used by MCP connectors

## Storage & Retrieval

Project-scoped data and semantic search.

- [Files](./files.md) — binary file storage
- [Documents](./documents.md) — structured text content with ingestion
- [Embeddings](./embeddings.md) — pgvector embeddings and semantic search
- [Ingestion Rules](./ingestion-rules.md) — automatic processing of uploaded content
- [Knowledge](./knowledge.md) — unified search across documents and memory entries
- [Memories](./memories.md) — durable context stores for agents
- [Metadata Schemas](./metadata-schemas.md) — the structure a resource's metadata must satisfy

## Agents & Conversations

The generation engine and its building blocks.

- [AI Providers](./ai-providers.md) — LLM provider connections and models
- [Agents](./agents.md) — configurable agents with tools and multi-step reasoning
- [Tools](./tools.md) — HTTP, MCP, client-side, and builtin platform tools
- [OAuth Clients](./oauth-clients.md) — your own OAuth apps at third-party providers
- [OAuth Connections](./oauth-connections.md) — per-actor grants that http tools call providers with
- [Sessions](./sessions.md) — the 1↔1 user/agent interface
- [Conversations](./conversations.md) — the multi-party message engine
- [Chats](./chats.md) — raw LLM completions without an agent
- [Actors](./actors.md) — participant identities in conversations
- [Generations](./generations.md) — generation records and async jobs
- [Chains](./chains.md) — continuation chains and the ceilings that stop them

## Orchestration & Automation

Composing agents into workflows and reacting to events.

- [Orchestrations](./orchestrations.md) — deterministic multi-agent graphs with typed state (a pipeline that ends)
- [Workflows & Tasks](./workflows.md) — state-machine definitions and the durable, stateful work items that live in them (an entity that moves between states, including backward)
- [Triggers](./triggers.md) — scheduled and on-demand flow execution
- [Webhooks](./webhooks.md) — HMAC-signed event delivery to external systems
- [Approvals](./approvals.md) — human-decision queue for agent-proposed actions
- [Guardrails](./guardrails.md) — action-class policies that classify each agent tool call

## Declarative Deployment

- [Formations](./formations.md) — define full agent stacks (providers, memories, tools, agents) in JSON/YAML and deploy them with dependency-aware provisioning. See the [Formation Types reference](/docs/formations-types) for every resource type.

## Improvement & Adaptation

How the system changes and what proves it improved; see [The Layers of an Agent System](../agent-system-layers.md#layer-4--the-ratchet).

- [Evaluations](./evaluations.md) — datasets, scorers, and scored runs comparable against a baseline
- [Agent versions](./agents.md#versioning-and-staged-rollout) — append-only config history with staged canary rollout
- [Approvals recurrence view](./approvals.md#recurrence-view) — what human correction keeps coming back, and what to do with it

## Operations

Observability and runtime configuration.

- [Traces](./traces.md) — per-generation trace records: tool calls, latency, token usage
- [Usage](./usage.md) — usage metering and pricing
- [Secrets](./secrets.md) — encrypted secrets for provider keys and tool credentials
- [Docs](./docs.md) — MCP-only tools that give agents access to naturali engine documentation

---

See the [Permissions Reference](/docs/permissions) for the full list of IAM action strings across all modules.
