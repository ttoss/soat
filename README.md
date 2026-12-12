# naturali engine

The self-hosted backend for AI applications. Ship the product, not the plumbing.

<p align="center">
  <img src="./packages/website/static/img/architecture.svg" alt="naturali engine architecture" width="100%">
</p>

[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Docker Image Version](https://img.shields.io/docker/v/naturali/engine?label=docker)](https://hub.docker.com/r/naturali/engine)
[![Docker Pulls](https://img.shields.io/docker/pulls/naturali/engine)](https://hub.docker.com/r/naturali/engine)

**naturali engine** is open-source infrastructure for building AI applications. One self-hostable Node.js server gives you IAM, file and document storage with vector search, multimodal ingestion, conversational memory, agent orchestration, DAG-based multi-agent workflows, retrieval-augmented generation, guardrails and human approvals, usage metering and quotas, versioned agents with canary rollout, declarative stack deployment, a built-in web console, and a full Model Context Protocol server with first-party OAuth — backed by PostgreSQL.

You bring the product. naturali engine handles the infrastructure layer.

## Why naturali engine?

Shipping AI applications means rebuilding the same infrastructure on every project: users, API keys, encrypted secrets, file storage, embeddings, conversation history, agent tool calling, traces, observability. naturali engine solves all of it once and exposes it through four equivalent surfaces — REST, MCP, CLI, and TypeScript SDK — plus a built-in web console on top of them, so the same operation runs the same way whether you call it from a backend, Claude Desktop, a CI script, the bundled UI, or your own frontend.

naturali engine organizes that surface around the [four layers of an agent system](https://naturali.ai/engine/docs/agent-system-layers): the **harness** (what an agent can reach and what it is forbidden), the **loop** (what proves a run did the job), the **graph** (what is allowed to happen next), and the **ratchet** (what proves a change to the agent was an improvement). All four are shipped — see [The ratchet](#the-ratchet-governing-change-itself) for the layer that governs change itself.

## Highlights

- **Identity & access** — users, projects, JWTs, project keys, personal API keys, and reusable [IAM policy documents](https://naturali.ai/engine/docs/modules/iam) enforced consistently on every surface.
- **Files, documents, memories & knowledge** — pgvector-backed semantic search across documents and memory entries, with memory containers that keep durable context for agents. See [Files](https://naturali.ai/engine/docs/modules/files), [Documents](https://naturali.ai/engine/docs/modules/documents), [Memories](https://naturali.ai/engine/docs/modules/memories), and [Knowledge](https://naturali.ai/engine/docs/modules/knowledge).
- **Multimodal ingestion** — [Ingestion Rules](https://naturali.ai/engine/docs/modules/ingestion-rules) route images, audio, and scanned PDFs through converter tools or multimodal agents (OCR, speech-to-text, vision) into the same document search pipeline.
- **Agents that actually do things** — tool-calling reasoning loops with HTTP, MCP, client-side, and builtin platform tools, including multi-agent workflows where agents invoke other agents. See [Agents](https://naturali.ai/engine/docs/modules/agents).
- **Deterministic orchestrations** — [Orchestrations](https://naturali.ai/engine/docs/modules/orchestrations) chain agents, tools, and knowledge lookups into DAG-based workflows with parallel execution rounds, conditional branching, delays, polling, and loops.
- **Declarative deployments** — [Formations](https://naturali.ai/engine/docs/modules/formations) let you define providers, memories, tools, agents, and orchestrations in a single template and deploy in dependency order.
- **Sessions** — a 1-user ↔ 1-agent interface that hides actors and conversations. Two API calls take a user from message to answer. See [Sessions](https://naturali.ai/engine/docs/modules/sessions).
- **Direct LLM completions** — an OpenAI-compatible chat completions endpoint with SSE streaming, stateless or with stored per-chat configuration, for when you don't need an agent at all. See [Chats](https://naturali.ai/engine/docs/modules/chats).
- **Async generations** — kick off long-running agent runs, poll for status, or fire a webhook on completion.
- **Operations** — encrypted secrets, HMAC-signed webhooks with event-pattern subscriptions, and trace records for every generation. See [Webhooks](https://naturali.ai/engine/docs/modules/webhooks) and [Traces](https://naturali.ai/engine/docs/modules/traces).
- **Guardrails & approvals** — [Guardrails](https://naturali.ai/engine/docs/modules/guardrails) classify every agent tool call from its actual arguments, deterministically, before anything touches the outside world; risky actions wait on a person's [approval](https://naturali.ai/engine/docs/modules/deciders#approvals), a decision with frozen evidence and hard expiry.
- **Budgets & metering** — [Quotas](https://naturali.ai/engine/docs/modules/quotas) fail closed on request, token, or cost caps; [Usage](https://naturali.ai/engine/docs/modules/usage) meters every LLM call, node execution, and stored byte with alert thresholds.
- **Versioned agents with canary rollout** — every config change is archived as an append-only [agent version](https://naturali.ai/engine/docs/modules/agents), a deterministic stable/canary split stages rollouts, and every generation records the version that served it.
- **Evaluations & eval-gated promotion** — [datasets, scorers, and scored runs](https://naturali.ai/engine/docs/modules/evaluations) of the real agent turn "did this change make it worse?" into a verdict read on the pass rate's interval — supported, refuted or insufficient — and a release's promotion gate holds a canary back until its newest run against that canary reads supported.
- **MCP native** — every operation is automatically available as an MCP tool, and naturali engine acts as a first-party OAuth 2.1 authorization server so MCP clients like Claude Desktop, Cursor, and VS Code connect with the standard authorize + PKCE flow. See [MCP docs](https://naturali.ai/engine/docs/mcp) and [OAuth](https://naturali.ai/engine/docs/modules/oauth).

## The ratchet: governing change itself

An agent platform that only records what agents _did_ cannot tell you whether the next change makes them _better_. naturali engine's fourth layer is the **ratchet** — the layer that governs change itself: produce a verdict from evidence, gate the change on the verdict, keep history append-only so nothing slides backward silently. The framing lives in [The Layers of an Agent System](https://naturali.ai/engine/docs/agent-system-layers), and the loop is shipped end to end:

- **[Agent versions](https://naturali.ai/engine/docs/modules/agents#versioning-and-staged-rollout)** — append-only config history with one-call restore, a deterministic stable/canary split, and served-version stamping on every generation.
- **[Evaluations](https://naturali.ai/engine/docs/modules/evaluations)** — datasets, deterministic and LLM-judge scorers, and scored runs of the real agent, comparable against a baseline and schedulable on a cron: "did this change make the agent worse?" as a verdict the sample size can support: supported, refuted or insufficient.
- **[Eval-gated promotion](https://naturali.ai/engine/docs/modules/agents#eval-gated-promotion)** — a canary that promotes on a supported eval run against that canary instead of a hunch.
- **[Decision recurrences](https://naturali.ai/engine/docs/modules/deciders#recurrences)** — surfaces repeated human corrections so the same fix stops being applied by hand.

The stance behind all of it: the platform owns the queue, the recurrence signal, and the verdict; a human owns the judgment. Promotion is never automatic. See [`docs/roadmap.md`](./docs/roadmap.md) for what comes next.

## Documentation

**[Read the full documentation](https://naturali.ai/engine/docs/introduction)** — quick start, key concepts, module reference, API, MCP, CLI, and SDK guides.

## Getting Started

The fastest path is Docker Compose:

```bash
git clone https://github.com/naturali-ai/engine.git
cd naturali-engine
```

Follow the **[Getting Started Guide](https://naturali.ai/engine/docs/getting-started)** to bring up the server and database in under five minutes.

## Client surfaces

| Surface               | Best for                                                | Docs                            |
| --------------------- | ------------------------------------------------------- | ------------------------------- |
| **REST API**          | Backend services and custom integrations                | https://naturali.ai/engine/docs/api |
| **MCP server**        | Claude Desktop, Cursor, and other MCP-aware AI runtimes | https://naturali.ai/engine/docs/mcp |
| **CLI** (`naturali-engine`)      | Scripts, CI pipelines, and local exploration            | https://naturali.ai/engine/docs/cli |
| **SDK** (`@naturali/engine-sdk`) | TypeScript and JavaScript applications                  | https://naturali.ai/engine/docs/sdk |
| **Web app**           | Browsing and managing resources from the browser        | Served by the server at `/app`  |

All five hit the same business logic and the same permission engine.

## Repository layout

This is a monorepo managed with pnpm and Turbo:

- `packages/server` — the naturali engine server (REST + MCP, business logic, permissions)
- `packages/postgresdb` — Sequelize models and database utilities
- `packages/sdk` — TypeScript SDK generated from the OpenAPI specs
- `packages/cli` — the `naturali-engine` command-line client
- `packages/app` — the web UI (React), served by the server at `/app`
- `packages/website` — the documentation site (Docusaurus)

## Maintainer

naturali engine is created and maintained by Pedro Arantes. Questions, feedback or anything else: reach out on X at [@arantespp](https://x.com/arantespp).

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md) for the workflow, the quality bar, and what changing a module involves. Run the tests with `pnpm --filter @naturali/engine-server test` and the smoke suite with `pnpm run -w smoke-tests`.

Found a security issue? Please report it privately — see [SECURITY.md](./SECURITY.md).

## License

Apache 2.0 — see the [LICENSE](LICENSE) and [NOTICE](NOTICE) files for details. Releases published before the relicensing remain available under the MIT License. naturali engine is not monetized: there is no paid tier and no feature withheld from this repository.

The license covers the code, not the name. For use of "naturali engine" and the logo, see [TRADEMARK.md](./TRADEMARK.md).

## Acknowledgments

- [ttoss](https://ttoss.dev) — for `@ttoss/http-server` and `@ttoss/http-server-mcp`
- [pgvector](https://github.com/pgvector/pgvector) — PostgreSQL vector similarity search
- [Ollama](https://ollama.com) — local LLM and embedding models
