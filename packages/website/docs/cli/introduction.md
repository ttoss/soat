---
description: "The @naturali/engine-cli command-line interface for the naturali engine REST API, with every operation auto-generated as a sub-command from the OpenAPI specs."
sidebar_position: 1
slug: /cli
---

# naturali engine CLI

`@naturali/engine-cli` exposes every naturali engine REST API operation as a sub-command generated from the OpenAPI specs.

## Installation

```bash
npm install -g @naturali/engine-cli
# or
pnpm add -g @naturali/engine-cli
```

## Authentication

```bash
naturali-engine configure
```

| Prompt   | Description                                            |
| -------- | ------------------------------------------------------ |
| Base URL | URL of your naturali engine server (e.g. `http://localhost:5047`) |
| Token    | JWT session token (from `login-user`) or `sk_`-prefixed API key (from `create-api-key`) |

```bash
naturali-engine configure --profile prod
```

Profiles are stored in `~/.naturali-engine/config.json`.

## Global Options

| Option                 | Description                                    |
| ---------------------- | ---------------------------------------------- |
| `-p, --profile <name>` | Use a named profile from `~/.naturali-engine/config.json` |
| `-V, --version`        | Print the CLI version                          |
| `-h, --help`           | Display help for any command                   |

## Environment Variables

Take precedence over stored profiles.

| Variable        | Description                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| `NATURALI_ENGINE_BASE_URL` | Server base URL. When set together with `NATURALI_ENGINE_TOKEN`, skips profile lookup entirely. When set alone, overrides the base URL of the resolved profile. |
| `NATURALI_ENGINE_TOKEN`    | Bearer token — JWT session token or `sk_`-prefixed API key. Must be set together with `NATURALI_ENGINE_BASE_URL` to skip profile lookup entirely. |
| `NATURALI_ENGINE_PROFILE`  | Name of the profile to use when no `--profile` flag is passed.                                                   |

## Available Commands

| Command         | Description                                      |
| --------------- | ------------------------------------------------ |
| `configure`     | Add or update a profile in `~/.naturali-engine/config.json` |
| `list-commands` | Print all available API commands                 |
| _any operation_ | Call the corresponding REST API operation        |

Complete list: [Commands Reference](./commands.md).
