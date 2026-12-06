import { API_KEY_RAW_PREFIX } from '@naturali/engine-postgresdb';
import type { App } from '@ttoss/http-server';
import {
  createMcpRouter,
  McpServer,
  registerTools,
  type Tool,
} from '@ttoss/http-server-mcp';

import { version } from '../../package.json' with { type: 'json' };
import { getDocPage, getDocsIndex } from '../lib/docs';
import {
  buildNaturaliEngineActionTarget,
  naturaliEngineMcpTools,
} from '../lib/naturaliEngineTools';
import { onBehalfOfHeaderName } from '../lib/onBehalfOf';
import { ISSUER } from '../lib/serverIssuer';
import { BEARER_TOKEN_TYPES, verifyToken } from '../lib/signedTokens';
import { verifyApiKeyToken } from '../middleware/auth';
import { dispatchMcpApiRequest } from './dispatchApi';
import { toMcpText } from './toMcpText';

const mcpServer = new McpServer({
  name: 'naturali-engine',
  title: 'naturali engine',
  version,
  description:
    'The self-hosted backend for AI applications. Ship the product, not the plumbing. LLMs docs: https://naturali.ai/engine/llms.txt',
  websiteUrl: 'https://naturali.ai/engine',
  icons: [
    {
      src: 'https://naturali.ai/engine/img/brand/naturali-engine-icon-512.png',
      mimeType: 'image/png',
    },
  ],
});

/**
 * One tool per REST operation, each argument checked against its full schema
 * before the request: a bad call is refused naming the argument, not answered
 * with whatever the route makes of it.
 */
export const mcpOperationTools: Tool[] = naturaliEngineMcpTools.map((tool) => {
  return {
    name: tool.name,
    description: tool.description,
    summary: `${tool.method} ${tool.pathTemplate} — ${tool.description}`,
    ...(tool.tags.length > 0 ? { tags: tool.tags } : {}),
    inputSchema: tool.inputSchema,
    validateArguments: true,
    handler: async (args: Record<string, unknown>) => {
      const data = await dispatchMcpApiRequest({
        method: tool.method,
        url: buildNaturaliEngineActionTarget({ def: tool, args }),
        body: tool.body ? tool.body(args) : undefined,
      });
      return { content: [{ type: 'text' as const, text: toMcpText(data) }] };
    },
  };
});

// ── Docs tools (MCP-only, not backed by REST) ─────────────────────────────

const getDocsTool: Tool = {
  name: 'get-docs',
  description:
    'Returns the naturali engine documentation index in llms.txt format. The response lists all available documentation pages with their URLs. Use get-doc-page with a URL from this index to read a specific page.',
  inputSchema: { type: 'object' as const, properties: {} },
  handler: async () => {
    const content = await getDocsIndex();
    return { content: [{ type: 'text' as const, text: content }] };
  },
};

const getDocPageTool: Tool = {
  name: 'get-doc-page',
  description:
    'Fetches the full content of a naturali engine documentation page by URL. Use get-docs first to obtain the list of valid page URLs.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      url: {
        type: 'string',
        description:
          'Full URL of the documentation page (must be from the naturali engine documentation site)',
      },
    },
    required: ['url'],
  },
  validateArguments: true,
  handler: async (args: Record<string, unknown>) => {
    const content = await getDocPage({ url: args.url as string });
    return { content: [{ type: 'text' as const, text: content }] };
  },
};

/** Where an agent starts, so they stay on `tools/list` beside the proxies. */
const STANDALONE_TOOLS = new Set([getDocsTool.name, getDocPageTool.name]);

// Deferred behind `search` / `describe` / `call`: three definitions in a
// client's context instead of every operation's schema. An `mcp` binding over
// this server applies its lists to the tool a `call` targets
// (`mcpDeferredProxy.ts`).
registerTools({
  server: mcpServer,
  tools: [...mcpOperationTools, getDocsTool, getDocPageTool],
  defer: {
    except: ({ tool }) => {
      return STANDALONE_TOOLS.has(tool.name);
    },
  },
});

const mcpRouter = createMcpRouter(mcpServer, {
  aliases: ['/'],
  // No `apiBaseUrl`: it configures the framework's own `apiCall`, and no tool
  // here calls the API over HTTP; a loopback URL would invite the next one to.
  getApiHeaders: (ctx) => {
    // Read back inside each tool handler through `getApiHeaders()`
    // (`dispatchMcpApiRequest`); the handlers receive only tool arguments.
    // The caller's own credential, and the assertion capping it, re-verified
    // by the in-process request exactly as on the wire.
    const headers: Record<string, string> = {};
    for (const name of [
      'authorization',
      onBehalfOfHeaderName().toLowerCase(),
    ]) {
      const value = ctx.headers?.[name];
      if (typeof value === 'string') headers[name] = value;
    }
    return headers;
  },
  auth: {
    verifyToken: async (token) => {
      // Verifying the token here admits the caller to the MCP surface; it does
      // not authorize the action. The tool handler still enforces per-request
      // authorization with this same bearer token.
      if (token.startsWith(API_KEY_RAW_PREFIX)) {
        const apiKeyPayload = await verifyApiKeyToken(token);
        if (!apiKeyPayload) throw new Error('Invalid token');
        return apiKeyPayload;
      }
      const payload = verifyToken({ token, accept: BEARER_TOKEN_TYPES });
      if (!payload) throw new Error('Invalid token');
      return payload;
    },
    // Including `initialize`: the default leaves the handshake
    // unauthenticated, so OAuth-aware clients treat the server as public and
    // never start the flow, then break when `notifications/initialized` 401s.
    // Challenging on `initialize` is what triggers OAuth discovery.
    publicMethods: [],
    resourceServerUrl: ISSUER,
    authorizationServerUrl: ISSUER,
    resourceMetadataUrl: `${ISSUER}/.well-known/oauth-protected-resource`,
  },
});

export const setupMcpMiddleware = (app: App) => {
  app.use(mcpRouter.routes());
  app.use(mcpRouter.allowedMethods());
};
