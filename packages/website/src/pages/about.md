---
title: About naturali engine
description: What naturali engine is, who maintains it, how it is licensed, and how it is developed.
---

# About naturali engine

naturali engine: The self-hosted backend for AI applications. Ship the product, not the plumbing. It is a single
Node.js server, backed by PostgreSQL and pgvector, that supplies the parts an
agent needs once it leaves a notebook: durable sessions and conversations,
multi-agent orchestration, knowledge retrieval over your own documents,
long-lived memory, guardrails, IAM, quotas, and traces.

It is **self-hosted software, not a SaaS**. There is no hosted control plane and
no account to create: you run the server and the database, and naturali engine calls
whichever model provider you configure — OpenAI, Anthropic, Google, Bedrock,
Ollama, or any OpenAI-compatible endpoint. This site,
[naturali.ai/engine](https://naturali.ai/engine), serves documentation only; there is no
API behind this domain.

## What it is for

naturali engine earns its place once state, permissions, retrieval, or evidence are
involved. A single stateless completion is better served by calling a provider
directly. The [agent instructions](https://naturali.ai/engine/agents.md) state the boundary precisely,
including the cases where naturali engine is the wrong answer.

Everything is reachable four ways — the REST API, the MCP endpoint, the
`@naturali/engine-sdk` TypeScript client, and the `naturali-engine` CLI — all generated from the same
OpenAPI documents, so an operation that exists in one exists in all of them.

## Who maintains it

naturali engine is built and maintained by
[Triangulos Tecnologia LTDA](https://naturali.ai), the company behind
naturali, which develops it in the open. Development happens entirely on GitHub: issues, pull
requests, and design discussions are public, and releases are published to npm
and Docker Hub from CI.

## License and trademark

naturali engine is released under the
[Apache License 2.0](https://github.com/naturali-ai/engine/blob/main/LICENSE). You may
run it commercially, modify it, and deploy it privately without asking anyone.
The name and logo are covered separately by the
[trademark policy](https://github.com/naturali-ai/engine/blob/main/TRADEMARK.md).

## Where to go next

- [Documentation](/docs/introduction) — concepts, modules, and tutorials
- [Contact](/contact) — how to reach the maintainers
- [Source on GitHub](https://github.com/naturali-ai/engine)
