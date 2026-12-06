---
description: "naturali engine exposes every resource as Model Context Protocol (MCP) tools that Claude, Copilot, and any MCP client can call directly."
sidebar_position: 1
slug: /mcp
---

# MCP Server

naturali engine exposes every resource as [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) tools for Claude Desktop, GitHub Copilot, and any MCP-compatible client.

## Endpoint

```
POST http://<your-server>:5047/mcp
```

## Protocol Details

| Property     | Value                                                                                 |
| ------------ | ------------------------------------------------------------------------------------- |
| Transport    | Streamable HTTP (JSON responses)                                                      |
| HTTP methods | `POST /mcp` — send JSON-RPC requests/notifications; `DELETE /mcp` — terminate session |
| Content-Type | `application/json`                                                                    |
| Accept       | `application/json, text/event-stream`                                                 |
| Session mode | Stateless (a fresh transport is created per HTTP request)                             |

`enableJsonResponse: true`: no SSE streaming, every response is a plain JSON body. Same port and process as the REST API.

## Authentication

Every MCP request carries a JWT session token or an `sk_`-prefixed API key as a Bearer token:

```
Authorization: Bearer <token>
```

Session token: [`POST /api/v1/users/login`](/docs/api/users/login-user). Project-scoped API key: [`POST /api/v1/api-keys`](/docs/api/api-keys/create-api-key) ([Projects module](/docs/modules/projects)).

Authentication admits the caller to `/mcp`; every tool call is still evaluated against the caller's policies at call time.

## Finding and Calling Tools

`tools/list` answers five tools, not one per operation, so a client holds a few small definitions instead of every operation's schema:

| Tool | What it does |
| --- | --- |
| `search` | Finds operations by keyword, optionally by tag, and returns each one's name and summary. `limit` is 1–50. |
| `describe` | Returns the full definition of operations by name, including the input schema. |
| `call` | Runs one operation by name with its arguments. |
| `get-docs` | Returns the documentation index. |
| `get-doc-page` | Returns one documentation page. |

An operation's name is its `operationId` in kebab-case: [`GET /api/v1/agents`](/docs/api/agents/list-agents) is `list-agents`, run as `call` with `{ "name": "list-agents", "arguments": {} }`. An unknown name answers suggestions, and a refused call carries the input schema, so a call made without `describe` corrects itself in one retry.

## How a Tool Call Is Served

A tool call runs **inside the server process**, through the same middleware stack and route handler as the REST call: permission checks, field validation, audit logging, request metering, quotas, and the snake_case response contract apply identically; the server never reaches itself over the network. Each tool's input schema is its operation's full request schema — types, bounds, enums, nested fields — and arguments are checked against it first: a missing, mistyped, out-of-range or undeclared argument is refused by name without reaching the API. A failed tool call is returned as an `isError` result, never as data: its text is one line, `CODE: message`, from the API's own error, and its `structuredContent` is the full REST error envelope, `{ status, error: { code, message, meta } }`, so a client branches on `error.code` without parsing text. An action that answers `204 No Content` (every `delete-*`) returns an empty result.

## What Is Not Exposed as a Tool

A tool call returns one JSON value; REST operations that cannot are absent:

| Operation                                | Why                                                | Use instead                              |
| ---------------------------------------- | -------------------------------------------------- | ---------------------------------------- |
| `download-file`                          | Streams raw bytes, which have no JSON form          | `download-file-base64`                   |
| `export-audit-entries`                   | Streams an unbounded NDJSON dump                    | `list-audit-entries` (paged)             |
| `stream: true` on `create-agent-generation` | Server-sent events need a channel a tool call lacks | the same tool without `stream`           |

All remain available over REST, the SDK, and the CLI.

## Available Modules

Every module is exposed. Complete list: [Tools Reference](./tools.md).
