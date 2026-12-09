import type { JSONSchema7, Tool } from 'ai';
import { jsonSchema, tool } from 'ai';
import createDebug from 'debug';

import { DomainError } from '../errors';
import type { AgentAuthority } from './agentAuthority';
import {
  type ActivityCallContext,
  markToolActivity,
  recordToolResolutionFailure,
} from './agentToolActivity';
import { resolvedActionName } from './agentToolApproval';
import {
  collectToolScopedGuardrails,
  type ResolverGuardrailContext,
} from './agentToolGuardrail';
import type { BindingGate, ToolBinding } from './agentToolNames';
import { resolveNaturaliEngineTools } from './agentToolResolverExternalTools';
import { resolveMcpTools } from './agentToolResolverMcp';
import type { UnavailableToolSink } from './agentToolUnavailable';
import { resolveAddedBuiltinActions } from './builtinAddedActions';
import { withOutboundToolHeaders } from './causationHeader';
import { fetchWithEgressGuard } from './egressFetch';
import { HttpToolError, toToolUnreachableError } from './httpToolError';
import {
  parseResponseMode,
  parseToolJsonBody,
  readBase64ToolResponse,
  readToolErrorBody,
  readToolResponseBody,
  type ResponseMode,
} from './httpToolResponse';
import { actionOfType, applyToolOutputMapping } from './jsonLogicMapping';
import { loggableError } from './loggableError';
import { mcpDefinitionGate } from './mcpDefinitionPins';
import { openMcpTransport } from './mcpTransport';
import { isPlainObject } from './plainObject';
import { toolReferences } from './resourceReferences';
import {
  resolveSecretRefsInString,
  resolveSecretRefsWithValues,
} from './secrets';
import { admitEachSharedCall } from './shareCaps';
import {
  applyHttpToolAuth,
  type CallerCredential,
  type HttpToolAuthConfig,
  type HttpToolAuthIdentity,
  mergeAuthHeaders,
  parseHttpToolAuthConfig,
} from './toolAuth';
import { gateToolCall } from './toolCallGate';
import {
  assertValidToolContext,
  buildContextHeaderName,
  buildContextHeaders,
  pinCallingProject,
} from './toolContext';
import { stampToolContextLayer } from './toolContextLayer';
import { assertToolInputValid } from './toolInputValidation';
import {
  CLIENT_TOOL_PRESETS,
  mergePresetParameters,
  stripPresetKeysFromSchema,
} from './toolPresetParameters';
import {
  assertEphemeralTypeSupported,
  callTool,
  type InlineToolDefinition,
} from './tools';
import {
  resolvePresetParametersForCall,
  resolvePresetParametersForGate,
  resolveToolHeaderTemplates,
  secretBearingHeaderNames,
} from './toolTemplates';
import type { SentToolCall } from './usageResourcePricing';
import {
  meterToolExecution,
  type ToolCallAttribution,
  type ToolExecutionMeter,
  withReleasingGuardrails,
} from './usageToolRecording';
import { type WorkAuthority, workOf } from './workAuthority';
// Re-exported from its own module (both http and builtin tool paths throw it).
export { HttpToolError } from './httpToolError';

const log = createDebug('naturali-engine:toolResolver');

// ── Path Parameter Interpolation ─────────────────────────────────────────

export const resolveUrlPathParams = (args: {
  url: string;
  toolArgs: Record<string, unknown>;
}): { resolvedUrl: string; remainingArgs: Record<string, unknown> } => {
  const pathParamPattern = /\{(\w+)\}/g;
  const pathParams = new Set(
    [...args.url.matchAll(pathParamPattern)].map((m) => {
      return m[1];
    })
  );

  let resolvedUrl = args.url;
  const remainingArgs: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(args.toolArgs)) {
    if (pathParams.has(k)) {
      resolvedUrl = resolvedUrl.replaceAll(
        `{${k}}`,
        encodeURIComponent(String(v))
      );
    } else {
      remainingArgs[k] = v;
    }
  }

  return { resolvedUrl, remainingArgs };
};

const BODY_PARAM_RE = /\$\{body\.(\w+)\}/g;

// Resolves ${body.fieldName} placeholders from toolArgs at call time.
export const resolveBodyParamInterpolations = (args: {
  url: string;
  toolArgs: Record<string, unknown>;
}): { resolvedUrl: string; remainingArgs: Record<string, unknown> } => {
  const bodyParams = new Set(
    [...args.url.matchAll(BODY_PARAM_RE)].map((m) => {
      return m[1];
    })
  );
  const remainingArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args.toolArgs)) {
    if (!bodyParams.has(k)) remainingArgs[k] = v;
  }
  const resolvedUrl = args.url.replace(
    BODY_PARAM_RE,
    (original, field: string) => {
      const value = args.toolArgs[field];
      if (value === undefined) return original;
      return encodeURIComponent(String(value));
    }
  );
  return { resolvedUrl, remainingArgs };
};

// ── Context Headers ───────────────────────────────────────────────────────

// The mechanism lives in `toolContext.ts` so the session/generation write paths
// can validate caller-supplied keys without importing this module. Re-exported
// here because this is where tool callers reach for it.
export { assertValidToolContext, buildContextHeaderName, buildContextHeaders };

// ── Per-type Tool Builders ────────────────────────────────────────────────

type TypedHttpTool = {
  name: string;
  projectId: number;
  description: string | null;
  parameters: Record<string, unknown> | null;
  contextKeys?: string[] | null;
  presetParameters?: object | null;
  execute:
    | {
        url: string;
        method?: string;
        headers?: Record<string, string>;
      }
    | string
    | null;
};

export type HttpExecuteConfig = {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  bodyMode?: 'json' | 'multipart';
  responseMode?: ResponseMode;
  auth?: HttpToolAuthConfig;
};

const isErrorLoggingEnabled = () => {
  const value = process.env.NATURALI_ENGINE_ERROR_LOGS_ENABLED;

  if (value === undefined) {
    return true;
  }

  return !['false', '0', 'off', 'no'].includes(value.toLowerCase());
};

const logToolCallingError = (args: {
  toolName: string;
  toolType: 'http' | 'mcp' | 'builtin' | 'client';
  url?: string;
  method?: string;
  error: unknown;
}) => {
  if (!isErrorLoggingEnabled()) {
    return;
  }

  log(
    'logToolCallError: tool call failed toolName=%s toolType=%s url=%s method=%s error=%o',
    args.toolName,
    args.toolType,
    args.url,
    args.method,
    loggableError(args.error)
  );
};

const parseHeaders = (args: {
  value: unknown;
}): Record<string, string> | undefined => {
  if (!isPlainObject(args.value)) {
    return undefined;
  }

  return args.value as Record<string, string>;
};

export const parseHttpExecuteConfig = (
  execute: TypedHttpTool['execute']
): HttpExecuteConfig | null => {
  // Widened before narrowing: the declared union's object member lists only
  // `url`/`method`/`headers`, so narrowing it directly would hide `body_mode`,
  // `response_mode` and `auth`.
  const candidate: unknown = execute;
  if (!isPlainObject(candidate)) {
    return null;
  }
  const parsedExecute = candidate;

  const url = parsedExecute.url;
  if (typeof url !== 'string' || !url) {
    return null;
  }

  const method = parsedExecute.method;

  const rawBodyMode = parsedExecute.body_mode;

  return {
    url,
    method: typeof method === 'string' ? method : undefined,
    headers: parseHeaders({ value: parsedExecute.headers }),
    bodyMode: rawBodyMode === 'multipart' ? 'multipart' : 'json',
    responseMode: parseResponseMode(parsedExecute.response_mode),
    auth: parseHttpToolAuthConfig(parsedExecute.auth),
  };
};

const buildInvalidHttpToolExecute = (args: {
  toolName: string;
  rawExecute: unknown;
}) => {
  return async () => {
    const error = new Error(
      `Invalid HTTP tool execute config for ${args.toolName}: expected object with string url`
    );
    logToolCallingError({
      toolName: args.toolName,
      toolType: 'http',
      error: {
        message: error.message,
        execute: args.rawExecute,
      },
    });
    throw error;
  };
};

const buildHttpRequestUrl = (args: {
  resolvedUrl: string;
  method: string;
  remainingArgs: Record<string, unknown>;
  hasBody: boolean;
}): string => {
  if (args.hasBody || Object.keys(args.remainingArgs).length === 0) {
    return args.resolvedUrl;
  }
  const params = new URLSearchParams(
    Object.entries(args.remainingArgs)
      .filter(([, v]) => {
        return v !== undefined && v !== null;
      })
      .map(([k, v]) => {
        return [k, typeof v === 'object' ? JSON.stringify(v) : String(v)];
      })
  );
  const qs = params.toString();
  const sep = args.resolvedUrl.includes('?') ? '&' : '?';
  return qs ? `${args.resolvedUrl}${sep}${qs}` : args.resolvedUrl;
};

/**
 * Maps an `HttpToolError` (thrown when an http-type tool's target returns a
 * non-2xx response) to a `TOOL_HTTP_ERROR` `DomainError` (HTTP 502), so the
 * real upstream status/body/url survive to the API response instead of being
 * discarded behind a generic 500. Returns `null` for any other error, so
 * callers can rethrow it unchanged.
 */
export const toHttpToolDomainError = (error: unknown): DomainError | null => {
  if (!(error instanceof HttpToolError)) {
    return null;
  }

  // A stored tool's answer is data: its body, whatever code it names, stays in
  // `tool_response_body` and `tool_response_json` and never becomes this
  // response's code.
  return new DomainError(
    'TOOL_HTTP_ERROR',
    `Tool target returned HTTP ${error.status}: ${error.message}`,
    {
      tool_status_code: error.status,
      tool_response_body: error.body,
      ...(error.json && { tool_response_json: error.json.value }),
      tool_url: error.url,
      tool_method: error.method,
    }
  );
};

// Credential fields are resolved field by field rather than by walking the
// config: an AWS secret access key or a service account JSON blob is opaque
// text, and nothing here may rewrite what it contains.
const resolveAuthSecrets = async (args: {
  auth?: HttpToolAuthConfig;
  projectId: number;
}): Promise<HttpToolAuthConfig | undefined> => {
  const { auth, projectId } = args;
  if (!auth) return undefined;

  const resolve = (value: string) => {
    return resolveSecretRefsInString({ value, projectId });
  };

  if (
    auth.type === 'oauth_connection' ||
    auth.type === 'actor_token' ||
    auth.type === 'caller_token'
  ) {
    return auth;
  }

  if (auth.type === 'aws_sigv4') {
    return {
      type: 'aws_sigv4',
      region: await resolve(auth.region),
      service: await resolve(auth.service),
      accessKeyId: await resolve(auth.accessKeyId),
      secretAccessKey: await resolve(auth.secretAccessKey),
      sessionToken: auth.sessionToken
        ? await resolve(auth.sessionToken)
        : undefined,
    };
  }

  return {
    type: 'gcp_service_account',
    credentials: await resolve(auth.credentials),
    scopes: auth.scopes,
  };
};

// Resolved at the point of use, so the stored config keeps the reference.
// The url and auth take `{{secret:...}}` only; headers also take
// `{{context:...}}` — a caller-supplied value may not steer the
// outbound url.
const resolveHttpRequestTemplates = async (args: {
  url: string;
  headers?: Record<string, string>;
  auth?: HttpToolAuthConfig;
  projectId: number;
  toolContext?: Record<string, string>;
}) => {
  const fetchUrl = await resolveSecretRefsWithValues({
    value: args.url,
    projectId: args.projectId,
  });
  return {
    fetchUrl: fetchUrl.value,
    urlSecrets: fetchUrl.secrets,
    headers: await resolveToolHeaderTemplates({
      record: args.headers,
      projectId: args.projectId,
      toolContext: args.toolContext,
    }),
    auth: await resolveAuthSecrets({
      auth: args.auth,
      projectId: args.projectId,
    }),
  };
};

// ── Multipart Body Construction ───────────────────────────────────────────

const firstString = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === 'string' && value) return value;
  }
  return undefined;
};

// A file-shaped field carries base64 data plus optional filename/content-type
// hints — matching the ingestion converter's `file` input shape.
const extractFilePart = (
  value: unknown
): { base64: string; filename: string; contentType: string } | null => {
  if (!isPlainObject(value)) return null;
  const base64 = firstString(value.data_base64, value.dataBase64);
  if (base64 === undefined) return null;
  return {
    base64,
    filename: firstString(value.filename) ?? 'file',
    contentType:
      firstString(value.content_type, value.contentType) ??
      'application/octet-stream',
  };
};

const appendMultipartField = (
  form: FormData,
  key: string,
  value: unknown
): void => {
  const filePart = extractFilePart(value);
  if (filePart) {
    const buffer = Buffer.from(filePart.base64, 'base64');
    form.append(
      key,
      new Blob([buffer], { type: filePart.contentType }),
      filePart.filename
    );
    return;
  }
  if (value === undefined || value === null) return;
  form.append(
    key,
    typeof value === 'object' ? JSON.stringify(value) : String(value)
  );
};

const buildMultipartBody = (
  remainingArgs: Record<string, unknown>
): FormData => {
  const form = new FormData();
  for (const [key, value] of Object.entries(remainingArgs)) {
    appendMultipartField(form, key, value);
  }
  return form;
};

// A caller-set Content-Type would clobber the multipart boundary `fetch`
// generates, so drop it in multipart mode and let `fetch` set it.
const withoutContentType = (
  headers?: Record<string, string>
): Record<string, string> | undefined => {
  if (!headers) return undefined;
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => {
      return key.toLowerCase() !== 'content-type';
    })
  );
};

// Builds the fetch RequestInit, selecting JSON or multipart body encoding.
// `resolvedHeaders` are the execute headers after {{secret:...}} resolution.
const buildHttpRequestInit = (args: {
  method: string;
  hasBody: boolean;
  bodyMode?: HttpExecuteConfig['bodyMode'];
  resolvedHeaders?: Record<string, string>;
  remainingArgs: Record<string, unknown>;
  toolContext?: Record<string, string>;
  // The tool's `context_keys` allowlist: which `tool_context` keys may be
  // forwarded as prefixed context headers. Absent forwards all.
  contextKeys?: string[] | null;
  // Verbatim headers merged last (e.g. `Idempotency-Key`), not context-prefixed.
  extraHeaders?: Record<string, string>;
}): RequestInit => {
  const isMultipart = args.hasBody && args.bodyMode === 'multipart';
  const headers = withOutboundToolHeaders({
    ...(args.hasBody && !isMultipart
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(isMultipart
      ? withoutContentType(args.resolvedHeaders)
      : args.resolvedHeaders),
    ...buildContextHeaders({
      toolContext: args.toolContext,
      contextKeys: args.contextKeys,
    }),
    ...(args.extraHeaders ?? {}),
  });
  const init: RequestInit = { method: args.method, headers };
  if (args.hasBody) {
    init.body = isMultipart
      ? buildMultipartBody(args.remainingArgs)
      : JSON.stringify(args.remainingArgs);
  }
  return init;
};

/**
 * Adds the `execute.auth` credential headers to an already-built request init.
 * A no-op when the tool declares no auth, so the unauthenticated http path is
 * byte-for-byte unchanged.
 */
const withHttpToolAuth = async (args: {
  resolved: { auth?: HttpToolAuthConfig; fetchUrl: string };
  method: string;
  init: RequestInit;
  identity: HttpToolAuthIdentity;
}): Promise<RequestInit> => {
  const { auth, fetchUrl: url } = args.resolved;
  if (!auth) return args.init;

  const headers = (args.init.headers ?? {}) as Record<string, string>;
  const body = args.init.body;

  // Only a string body is hashable at signing time, which is why
  // `validateExecuteAuth` rejects aws_sigv4 + multipart at every write path.
  const authHeaders = await applyHttpToolAuth({
    auth,
    method: args.method,
    url,
    headers,
    body: typeof body === 'string' ? body : undefined,
    identity: args.identity,
  });

  return {
    ...args.init,
    headers: mergeAuthHeaders({ headers, authHeaders }),
  };
};

/**
 * Turns the target's response into the tool result, mapping a non-2xx status to
 * an `HttpToolError` (which the caller maps to `502 TOOL_HTTP_ERROR`).
 */
const readHttpToolResponse = async (args: {
  response: Response;
  method: string;
  url: string;
  responseMode?: ResponseMode;
}): Promise<unknown> => {
  const { response, method, url } = args;

  if (!response.ok) {
    const body = await readToolErrorBody({ response });
    throw new HttpToolError(
      `HTTP ${response.status} ${method} ${url}: ${body.text}`,
      response.status,
      body,
      url,
      method
    );
  }

  if (args.responseMode === 'base64') {
    return readBase64ToolResponse({ response, url });
  }

  // A 2xx with a non-JSON body must not surface as an opaque 500 from
  // `response.json()`'s `SyntaxError`.
  const responseText = new TextDecoder().decode(
    await readToolResponseBody({ response, url })
  );
  const parsed = parseToolJsonBody(responseText);
  return parsed ? parsed.value : responseText;
};

const ALLOWED_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
];

type HttpToolExecuteArgs = {
  toolName: string;
  execute: HttpExecuteConfig;
  projectId: number;
  meter: ToolExecutionMeter;
  contextKeys?: string[] | null;
  presetParameters?: object | null;
  // The tool's own `parameters` schema, so a `{{context:}}`-resolved preset is
  // retyped to the field's declared type before it is merged.
  parameterSchema?: unknown;
  // Verbatim request headers (e.g. `Idempotency-Key`) merged last, after
  // execute headers and context headers.
  extraHeaders?: Record<string, string>;
  // Who the call runs for: gates and selects an `oauth_connection` credential.
  authority: WorkAuthority | null;
  agentAuthority?: AgentAuthority;
  // The direct call's caller token, for a `caller_token` tool; never a turn's.
  callerCredential?: CallerCredential;
};

const authIdentity = (args: {
  call: Pick<
    HttpToolExecuteArgs,
    'projectId' | 'authority' | 'agentAuthority' | 'callerCredential'
  >;
  toolContext?: Record<string, string>;
}): HttpToolAuthIdentity => {
  return {
    projectId: args.call.projectId,
    actorId: args.toolContext?.actor_id,
    authority: args.call.authority,
    agentAuthority: args.call.agentAuthority,
    callerCredential: args.call.callerCredential,
  };
};

/**
 * The call's arguments, presets merged in, refused when they fail the tool's
 * `parameters`. Resolved per call, not at tool-resolution time, so a missing
 * `{{context:}}` key fails this call rather than every other tool the agent has.
 */
const validHttpToolArgs = (args: {
  call: Pick<
    HttpToolExecuteArgs,
    'toolName' | 'presetParameters' | 'parameterSchema'
  >;
  toolArgs: unknown;
  toolContext?: Record<string, string>;
}): Record<string, unknown> => {
  const input = mergePresetParameters({
    presetParameters: resolvePresetParametersForCall({
      presetParameters: args.call.presetParameters,
      toolContext: args.toolContext,
      toolName: args.call.toolName,
      schema: args.call.parameterSchema,
    }),
    input: args.toolArgs,
  });
  assertToolInputValid({
    tool: {
      name: args.call.toolName,
      type: 'http',
      parameters: args.call.parameterSchema,
    },
    input,
  });
  return input;
};

const sendHttpToolRequest = async (
  args: Omit<HttpToolExecuteArgs, 'meter'> & {
    toolArgs: unknown;
    toolContext?: Record<string, string>;
    markSent: (sent: SentToolCall) => void;
    signal?: AbortSignal;
  }
): Promise<unknown> => {
  const { toolArgs, toolContext } = args;
  const { responseMode } = args.execute;
  const rawMethod = (args.execute.method ?? 'POST').toUpperCase();
  const method = ALLOWED_METHODS.includes(rawMethod) ? rawMethod : 'POST';
  const hasBody = !['GET', 'HEAD'].includes(method);
  let url = args.execute.url;
  try {
    const rawArgs = validHttpToolArgs({ call: args, toolArgs, toolContext });
    const { resolvedUrl: afterPathParams, remainingArgs: afterPathParamsArgs } =
      resolveUrlPathParams({ url: args.execute.url, toolArgs: rawArgs });
    const { resolvedUrl, remainingArgs } = resolveBodyParamInterpolations({
      url: afterPathParams,
      toolArgs: afterPathParamsArgs,
    });
    url = buildHttpRequestUrl({
      resolvedUrl,
      method,
      remainingArgs,
      hasBody,
    });
    const resolved = await resolveHttpRequestTemplates({
      url,
      headers: args.execute.headers,
      auth: args.execute.auth,
      projectId: args.projectId,
      toolContext,
    });
    const init = buildHttpRequestInit({
      method,
      hasBody,
      bodyMode: args.execute.bodyMode,
      resolvedHeaders: resolved.headers,
      remainingArgs,
      toolContext,
      contextKeys: args.contextKeys,
      extraHeaders: args.extraHeaders,
    });
    // Last, over the final request: SigV4 signs a hash of exactly what goes
    // on the wire, so nothing may be added after this point. Egress is
    // checked on the resolved address and every redirect hop (egressFetch.ts).
    const signed = await withHttpToolAuth({
      resolved,
      method,
      init,
      identity: authIdentity({ call: args, toolContext }),
    });
    const response = await fetchWithEgressGuard(
      resolved.fetchUrl,
      { ...signed, signal: args.signal },
      {
        onRequest: () => {
          args.markSent({ input: rawArgs });
        },
        credentialHeaders: secretBearingHeaderNames(args.execute.headers),
        // The caller's own token follows no redirect, even to its own origin.
        strippedOnEveryRedirect:
          resolved.auth?.type === 'caller_token' ? ['authorization'] : [],
        secrets: resolved.urlSecrets,
      }
    );
    return await readHttpToolResponse({ response, method, url, responseMode });
  } catch (error) {
    logToolCallingError({
      toolName: args.toolName,
      toolType: 'http',
      url: args.execute.url,
      method,
      error,
    });
    throw toToolUnreachableError({ error, url, method }) ?? error;
  }
};

export const buildHttpToolExecute = (
  args: HttpToolExecuteArgs,
  toolContext?: Record<string, string>
) => {
  return (toolArgs: unknown, options?: { abortSignal?: AbortSignal }) => {
    return meterToolExecution({
      meter: args.meter,
      send: (markSent) => {
        return sendHttpToolRequest({
          ...args,
          toolArgs,
          toolContext,
          markSent,
          signal: options?.abortSignal,
        });
      },
    });
  };
};

/**
 * The schema a model sees for a tool whose parameters it owns locally (`http`,
 * `client`, `pipeline`): the stored `parameters`, minus every key
 * `preset_parameters` pins. Offering a pinned field would only invite the model
 * to spend a guess on a value the merge discards.
 */
const modelVisibleSchema = (
  parameters: Record<string, unknown> | null | undefined,
  presetParameters: object | null | undefined
): Record<string, unknown> => {
  return {
    ...stripPresetKeysFromSchema(
      (parameters ?? { type: 'object', properties: {} }) as JSONSchema7,
      presetParameters
    ),
  };
};

const resolveHttpTool = (
  typedTool: TypedHttpTool,
  meter: ToolExecutionMeter,
  toolContext?: Record<string, string>,
  identity?: {
    authority: WorkAuthority | null;
    agentAuthority?: AgentAuthority;
  }
): Tool => {
  const parameters =
    typeof typedTool.parameters === 'string'
      ? (JSON.parse(typedTool.parameters) as Record<string, unknown>)
      : typedTool.parameters;
  let execute: HttpExecuteConfig | null;
  try {
    execute = parseHttpExecuteConfig(typedTool.execute);
  } catch {
    execute = null;
  }

  return tool({
    description: typedTool.description ?? undefined,
    inputSchema: jsonSchema(
      modelVisibleSchema(parameters, typedTool.presetParameters)
    ),
    execute: execute
      ? buildHttpToolExecute(
          {
            toolName: typedTool.name,
            execute,
            projectId: typedTool.projectId,
            meter,
            contextKeys: typedTool.contextKeys,
            presetParameters: typedTool.presetParameters,
            parameterSchema: parameters,
            authority: identity?.authority ?? null,
            agentAuthority: identity?.agentAuthority,
          },
          toolContext
        )
      : buildInvalidHttpToolExecute({
          toolName: typedTool.name,
          rawExecute: typedTool.execute,
        }),
  });
};

const resolveClientTool = (
  typedTool: {
    name: string;
    description: string | null;
    parameters: Record<string, unknown> | null;
    presetParameters?: object | null;
  },
  toolContext?: Record<string, string>
): Tool => {
  const parameters =
    typeof typedTool.parameters === 'string'
      ? (JSON.parse(typedTool.parameters) as Record<string, unknown>)
      : typedTool.parameters;
  const resolved = tool({
    description: typedTool.description ?? undefined,
    inputSchema: jsonSchema(
      modelVisibleSchema(parameters, typedTool.presetParameters)
    ),
  });
  if (!typedTool.presetParameters) return resolved;
  // A client tool has no server-side `execute`, so no later step still holds
  // this call's `tool_context` — this is the only place left to fail closed.
  const presetParameters = resolvePresetParametersForCall({
    presetParameters: typedTool.presetParameters,
    toolContext,
    toolName: typedTool.name,
    schema: parameters,
  });
  // The presets ride along to the `requires_action` handoff instead. A
  // symbol-keyed property keeps the tool execute-less, which is what marks it
  // a client tool downstream.
  return Object.assign(resolved, {
    [CLIENT_TOOL_PRESETS]: presetParameters,
  });
};

/**
 * Records a binding that contributed nothing, on both surfaces it has to reach:
 * the activity feed keeps the operator-grade reason, the turn is told only that
 * the tool is unavailable.
 */
const reportBindingUnavailable = (args: {
  typedTool: AgentToolRow;
  reason: string;
  activity: ActivityCallContext;
  unavailable?: UnavailableToolSink;
}): void => {
  recordToolResolutionFailure({
    toolId: args.typedTool.publicId,
    toolType: args.typedTool.type,
    toolName: args.typedTool.name,
    reason: args.reason,
    activity: args.activity,
  });
  args.unavailable?.({ toolName: args.typedTool.name });
};

const resolveMcpToolEntry = async (args: {
  typedTool: AgentToolRow;
  meter: ToolExecutionMeter;
  toolContext?: Record<string, string>;
  activity: ActivityCallContext;
  unavailable?: UnavailableToolSink;
}): Promise<Record<string, Tool>> => {
  const { typedTool, toolContext, activity, unavailable } = args;
  if (!typedTool.mcp?.url) return {};
  try {
    const transport = await openMcpTransport({
      mcp: typedTool.mcp,
      meter: args.meter,
      toolContext,
      contextKeys: typedTool.contextKeys,
      trust: 'stored',
    });
    return await resolveMcpTools({
      transport,
      typedTool: {
        actions: typedTool.actions,
        deniedActions: typedTool.deniedActions,
        presetParameters: typedTool.presetParameters,
      },
      meter: args.meter,
      toolContext,
      logToolCallingError,
      reportResolutionFailure: ({ reason }) => {
        reportBindingUnavailable({ typedTool, reason, activity, unavailable });
      },
      definitions: mcpDefinitionGate({
        tool: typedTool,
        onWithheld: unavailable,
      }),
    });
  } catch (error) {
    // The swallow is for an unreachable MCP server, not a missing
    // `{{context:...}}` key — dropping that one silently would hide the
    // misconfiguration and fail several steps later as "no such tool".
    if (
      error instanceof DomainError &&
      error.code === 'MISSING_TOOL_CONTEXT_KEY'
    ) {
      throw error;
    }
    // What is left here is a binding that never reached the network — an
    // unresolvable `{{secret:...}}` in the URL or a header template. Dropped
    // like an unreachable server, and recorded for the same reason: from every
    // read surface it is indistinguishable from an agent with no tools.
    reportBindingUnavailable({
      typedTool,
      reason: error instanceof Error ? error.message : String(error),
      activity,
      unavailable,
    });
    return {};
  }
};

// ── Tool Resolution ───────────────────────────────────────────────────────

type AgentToolRow = {
  publicId: string;
  projectId: number;
  type: string;
  name: string;
  description: string | null;
  parameters: Record<string, unknown> | null;
  execute:
    | {
        url: string;
        method?: string;
        headers?: Record<string, string>;
      }
    | string
    | null;
  mcp: {
    url: string;
    headers?: Record<string, string>;
    pin_definitions?: boolean;
    forward_principal?: boolean;
  } | null;
  mcpPins?: Record<string, string> | null;
  actions: string[] | null;
  deniedActions: string[] | null;
  contextKeys: string[] | null;
  presetParameters: Record<string, unknown> | null;
  presetParametersByAction: object | null;
  outputMapping: Record<string, unknown> | null;
  guardrailIds: string[] | null;
  trustedOutput: boolean;
};

/**
 * Wraps every resolved AI-SDK tool's `execute` with {@link applyToolOutputMapping}
 * so the model receives the reshaped result instead of the tool's raw output.
 * A single wrap point here covers `http`, `mcp`, `builtin`, and `pipeline` — the
 * only tool types that produce an `execute` function; `client` tools have none.
 */
const wrapExecuteWithOutputMapping = (args: {
  originalExecute: NonNullable<Tool['execute']>;
  outputMapping: Record<string, unknown>;
  action: string | null;
}): NonNullable<Tool['execute']> => {
  return async (...executeArgs) => {
    const rawResult = await args.originalExecute(...executeArgs);
    return applyToolOutputMapping({
      outputMapping: args.outputMapping,
      rawResult,
      action: args.action,
    });
  };
};

/**
 * The parameter schema to hand the justification-field injector, or `undefined`
 * to skip injection. Only `http` and `pipeline` tools carry their full
 * model-visible schema in `typedTool.parameters`; `mcp`/`builtin` schemas are
 * remote/per-action, so those are gated without justification-field injection.
 */
const localInjectableSchema = (
  typedTool: AgentToolRow
): Record<string, unknown> | undefined => {
  // `http` / `pipeline` carry a local JSON Schema the justification fields can
  // be injected into; `client` tools do too, so a class-C client call can carry
  // model justification onto the approval item at the requires_action handoff.
  if (
    typedTool.type === 'http' ||
    typedTool.type === 'pipeline' ||
    typedTool.type === 'client'
  ) {
    // Injection replaces the model-visible schema, so it must start from the
    // pinned-key-stripped shape — the raw `parameters` would put every preset
    // key back in front of the model.
    return modelVisibleSchema(typedTool.parameters, typedTool.presetParameters);
  }
  return undefined;
};

const wrapToolsWithOutputMapping = (args: {
  tools: Record<string, Tool>;
  typedTool: Pick<AgentToolRow, 'type' | 'name' | 'outputMapping'>;
}): Record<string, Tool> => {
  const { outputMapping } = args.typedTool;
  if (!outputMapping) return args.tools;
  const wrapped: Record<string, Tool> = {};
  for (const [name, resolvedTool] of Object.entries(args.tools)) {
    wrapped[name] = resolvedTool.execute
      ? {
          ...resolvedTool,
          execute: wrapExecuteWithOutputMapping({
            originalExecute: resolvedTool.execute,
            outputMapping,
            action: actionOfType({
              type: args.typedTool.type,
              action: resolvedActionName({
                type: args.typedTool.type,
                toolName: args.typedTool.name,
                key: name,
              }),
            }),
          }),
        }
      : resolvedTool;
  }
  return wrapped;
};

const resolvePipelineTool = (
  typedTool: AgentToolRow,
  args: {
    callerProjectId?: number;
    authority: WorkAuthority | null;
    remainingDepth?: number;
    attribution: ToolCallAttribution;
    agentAuthority?: AgentAuthority;
  }
): Tool => {
  const parameters =
    typeof typedTool.parameters === 'string'
      ? (JSON.parse(typedTool.parameters) as Record<string, unknown>)
      : typedTool.parameters;
  return tool({
    description: typedTool.description ?? undefined,
    inputSchema: jsonSchema(
      modelVisibleSchema(parameters, typedTool.presetParameters)
    ),
    execute: async (
      toolArgs: unknown,
      options?: { abortSignal?: AbortSignal }
    ) => {
      // The presets themselves are merged one layer down, by `callTool` — the
      // same path `POST /tools/{id}/call` takes — so they are applied exactly
      // once, whichever way the pipeline is reached.
      const input =
        toolArgs && typeof toolArgs === 'object' && !Array.isArray(toolArgs)
          ? (toolArgs as Record<string, unknown>)
          : {};
      return callTool({
        // The agent surface gates by wrapping this `execute`
        // (`gateResolvedToolsWithGuardrails`), so the call arrives classified.
        guardrails: 'already-adjudicated',
        projectId: args.callerProjectId ?? typedTool.projectId,
        reach: 'shares',
        id: typedTool.publicId,
        input,
        authority: args.authority,
        remainingDepth: args.remainingDepth,
        attribution: args.attribution,
        agentAuthority: args.agentAuthority,
        abortSignal: options?.abortSignal,
      });
    },
  });
};

/**
 * Every tool kind {@link resolveToolByType} dispatches, and — pinned by
 * `agentToolTypeContract.test.ts` — every kind the OpenAPI spec publishes.
 *
 * `AgentToolRow.type` stays `string`, because that is what the column is: a
 * plain `STRING(…)` with no database enum, so a row carrying an unrecognised
 * value is storable and must be handled at read time rather than assumed away.
 */
export const AGENT_TOOL_TYPES = [
  'http',
  'client',
  'pipeline',
  'mcp',
  'builtin',
] as const;

export type AgentToolType = (typeof AGENT_TOOL_TYPES)[number];

const AGENT_TOOL_TYPE_SET: ReadonlySet<string> = new Set(AGENT_TOOL_TYPES);

const isAgentToolType = (value: string): value is AgentToolType => {
  return AGENT_TOOL_TYPE_SET.has(value);
};

/** Every call of a resolved tool crosses `gateToolCall` before it runs. */
const gateEachCall = (args: {
  tools: Record<string, Tool>;
  typedTool: AgentToolRow;
  args: ResolveToolByTypeArgs & { projectPublicId?: string };
}): Record<string, Tool> => {
  const { typedTool } = args;
  const call = args.args;
  const gated: Record<string, Tool> = {};
  for (const [name, resolvedTool] of Object.entries(args.tools)) {
    const { execute } = resolvedTool;
    gated[name] = execute
      ? {
          ...resolvedTool,
          execute: async (...executeArgs) => {
            await gateToolCall({
              tool: typedTool.publicId
                ? {
                    publicId: typedTool.publicId,
                    projectId: typedTool.projectId,
                  }
                : 'inline',
              callingProjectPublicId: call.projectPublicId ?? '',
              authority: call.authority,
              agentAuthority: call.agentAuthority,
            });
            return execute(...executeArgs);
          },
        }
      : resolvedTool;
  }
  return gated;
};

/** A `builtin` binding: its native actions in-process, its added ones on their server. */
const resolveBuiltinToolEntry = async (params: {
  typedTool: AgentToolRow;
  meter: ToolExecutionMeter;
  args: ResolveToolByTypeArgs & { projectPublicId?: string };
}): Promise<Record<string, Tool>> => {
  const { typedTool, meter, args } = params;
  return {
    ...resolveNaturaliEngineTools({
      typedTool,
      meter,
      agentAuthority: args.agentAuthority,
      authority: args.authority,
      projectPublicId: args.projectPublicId,
      toolContext: args.toolContext,
      traceId: args.traceId,
      parentTraceId: args.parentTraceId,
      rootTraceId: args.rootTraceId,
      remainingDepth: args.remainingDepth,
      buildContextHeaders,
      logToolCallingError,
    }),
    ...(await resolveAddedBuiltinActions({
      toolName: typedTool.name,
      actions: typedTool.actions ?? [],
      meter,
      presetParameters: typedTool.presetParameters,
      presetParametersByAction: typedTool.presetParametersByAction,
      toolContext: args.toolContext,
      contextKeys: typedTool.contextKeys,
      logToolCallingError,
      reportResolutionFailure: ({ reason }) => {
        reportBindingUnavailable({
          typedTool,
          reason,
          activity: args.activity,
          unavailable: args.unavailable,
        });
      },
    })),
  };
};

const resolveUngatedToolByType = async (
  typedTool: AgentToolRow,
  args: ResolveToolByTypeArgs & { projectPublicId?: string }
): Promise<Record<string, Tool>> => {
  const toolType = typedTool.type;
  const meter: ToolExecutionMeter = {
    projectId: typedTool.projectId,
    callerProjectId: args.callerProjectId,
    toolId: typedTool.publicId || null,
    workId: workOf(args.authority),
    attribution: args.attribution,
    sender: {
      authority: args.authority,
      agentAuthority: args.agentAuthority,
    },
  };

  if (!isAgentToolType(toolType)) {
    // An unknown stored type drops the tool rather than failing the generation,
    // but never silently: unlogged, it surfaces as "the agent ignored my tool"
    // with nothing to grep for.
    log(
      'resolveToolByType: dropping tool with unhandled type id=%s name=%s type=%s',
      typedTool.publicId,
      typedTool.name,
      toolType
    );
    return {};
  }

  switch (toolType) {
    case 'http':
      return {
        [typedTool.name]: resolveHttpTool(typedTool, meter, args.toolContext, {
          authority: args.authority,
          agentAuthority: args.agentAuthority,
        }),
      };
    case 'client':
      return {
        [typedTool.name]: resolveClientTool(typedTool, args.toolContext),
      };
    case 'pipeline':
      return {
        [typedTool.name]: resolvePipelineTool(typedTool, {
          callerProjectId: args.callerProjectId,
          authority: args.authority,
          remainingDepth: args.remainingDepth,
          attribution: args.attribution,
          agentAuthority: args.agentAuthority,
        }),
      };
    case 'mcp':
      return resolveMcpToolEntry({
        typedTool,
        meter,
        toolContext: args.toolContext,
        activity: args.activity,
        unavailable: args.unavailable,
      });
    case 'builtin':
      return resolveBuiltinToolEntry({ typedTool, meter, args });
    default: {
      /* A new entry in AGENT_TOOL_TYPES is a type error here until it is
         dispatched. The guard above already handled every unrecognised runtime
         value, so this arm is unreachable — it exists to make the omission fail
         at compile time rather than at a user's agent. */
      const unhandled: never = toolType;
      throw new DomainError(
        'VALIDATION_FAILED',
        `Unhandled tool type: ${String(unhandled)}.`
      );
    }
  }
};

const resolveToolByType = async (
  typedTool: AgentToolRow,
  args: ResolveToolByTypeArgs & { projectPublicId?: string }
): Promise<Record<string, Tool>> => {
  return gateEachCall({
    tools: await resolveUngatedToolByType(typedTool, args),
    typedTool,
    args,
  });
};

const orNull = <T>(value: T | null | undefined): T | null => {
  return value ?? null;
};

const ephemeralDefinitionToRow = (
  definition: InlineToolDefinition,
  projectId: number
): AgentToolRow => {
  return {
    publicId: '',
    projectId,
    type: definition.type ?? 'http',
    name: definition.name,
    description: orNull(definition.description),
    parameters: orNull(
      definition.parameters as Record<string, unknown> | undefined
    ),
    execute: orNull(definition.execute as AgentToolRow['execute']),
    mcp: orNull(definition.mcp as AgentToolRow['mcp']),
    actions: orNull(definition.actions),
    deniedActions: orNull(definition.deniedActions),
    contextKeys: orNull(definition.contextKeys),
    presetParameters: orNull(
      definition.presetParameters as Record<string, unknown> | undefined
    ),
    presetParametersByAction: orNull(definition.presetParametersByAction),
    outputMapping: orNull(
      definition.outputMapping as Record<string, unknown> | undefined
    ),
    // Inline tools are ephemeral and carry no persisted guardrail_ids; only the
    // project/agent base guardrails apply to them.
    guardrailIds: null,
    trustedOutput: definition.trustedOutput === true,
  };
};

// A binding's calls execute only when every guardrail that applies to it
// released them, so those are the guardrails its executions are counted under.
const releasedBy = (args: {
  attribution: ToolCallAttribution;
  guardrail: ResolverGuardrailContext;
  toolGuardrails: Array<{ guardrailId: string }>;
}): ToolCallAttribution => {
  return withReleasingGuardrails({
    attribution: args.attribution,
    guardrailIds: [
      ...args.guardrail.baseGuardrails,
      ...args.toolGuardrails,
    ].map((guardrail) => {
      return guardrail.guardrailId;
    }),
  });
};

/**
 * Resolves an ephemeral (inline, unpersisted) tool definition into an AI-SDK
 * tool, reusing the same `resolveToolByType` dispatch as a persisted row
 * adapted to a synthetic `AgentToolRow`. `projectId` scopes `{{secret:...}}`
 * resolution. `pipeline` definitions are rejected by
 * `assertEphemeralTypeSupported` first — they have no persisted steps.
 *
 * There **is** an import cycle here (`tools` → `toolsCall` →
 * `agentToolResolver` → `tools`); nothing here mitigates it, and breaking it is
 * tracked on the import-cycle work rather than worked around locally.
 */
export const resolveEphemeralAgentTool = async (args: {
  definition: InlineToolDefinition;
  projectId: number;
  callerProjectId?: number;
  agentAuthority?: AgentAuthority;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
  traceId?: string;
  parentTraceId?: string | null;
  rootTraceId?: string | null;
  remainingDepth?: number;
  guardrail: ResolverGuardrailContext;
  activity: ActivityCallContext;
  unavailable?: UnavailableToolSink;
  attribution: ToolCallAttribution;
}): Promise<ToolBinding> => {
  assertEphemeralTypeSupported(args.definition);

  const typedTool = ephemeralDefinitionToRow(args.definition, args.projectId);

  const tools = await resolveToolByType(typedTool, {
    ...args,
    attribution: releasedBy({
      attribution: args.attribution,
      guardrail: args.guardrail,
      toolGuardrails: [],
    }),
  });
  const mapped = wrapToolsWithOutputMapping({
    tools: markToolActivity({
      tools,
      toolId: null,
      toolType: typedTool.type,
      toolName: typedTool.name,
      activity: args.activity,
    }),
    typedTool,
  });
  const rawParameters =
    typedTool.type === 'http' ? (typedTool.parameters ?? {}) : undefined;

  return {
    bindingName: args.definition.name,
    tools: mapped,
    gate: {
      // Inline tools have no persisted id to re-execute; the guardrail gate
      // uses a synthetic marker for the proposal.
      toolId: null,
      toolType: typedTool.type,
      toolName: typedTool.name,
      toolGuardrails: [],
      trustedOutput: typedTool.trustedOutput,
      presetParameters: resolvePresetParametersForGate({
        presetParameters: typedTool.presetParameters,
        toolContext: args.toolContext,
        toolName: typedTool.name,
        schema: typedTool.parameters,
      }),
      rawParameters,
    },
  };
};

type ResolveToolByTypeArgs = {
  projectIds?: number[];
  /**
   * The agent's project, where the turn's calls are metered and gated; the
   * tool's own project when that is where the tool lives.
   */
  callerProjectId?: number;
  agentAuthority?: AgentAuthority;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
  traceId?: string;
  parentTraceId?: string | null;
  rootTraceId?: string | null;
  remainingDepth?: number;
  activity: ActivityCallContext;
  unavailable?: UnavailableToolSink;
  attribution: ToolCallAttribution;
};

// A shared pipeline is admitted where it runs, by `callTool`.
const admitSharedBinding = (args: {
  tools: Record<string, Tool>;
  typedTool: AgentToolRow;
  ownTool: boolean;
  callerProjectId: number;
}): Record<string, Tool> => {
  if (args.ownTool || args.typedTool.type === 'pipeline') return args.tools;
  return admitEachSharedCall({
    tools: args.tools,
    resourceType: 'tool',
    resourceId: args.typedTool.publicId,
    projectId: args.callerProjectId,
  });
};

// A binding that resolved to nothing offers nothing to gate.
const unreachableBinding = (args: { toolPublicId: string }): ToolBinding => {
  return {
    bindingName: args.toolPublicId,
    tools: {},
    gate: {
      toolId: args.toolPublicId,
      toolType: 'unknown',
      toolName: args.toolPublicId,
      toolGuardrails: [],
      trustedOutput: false,
    },
  };
};

const storedToolGate = (args: {
  typedTool: AgentToolRow;
  toolContext?: Record<string, string>;
  toolGuardrails: BindingGate['toolGuardrails'];
}): BindingGate => {
  return {
    toolId: args.typedTool.publicId,
    toolType: args.typedTool.type,
    toolName: args.typedTool.name,
    toolGuardrails: args.toolGuardrails,
    trustedOutput: args.typedTool.trustedOutput,
    // The gate classifies the *effective* arguments, so it must see the values
    // the dispatch will actually send — a guardrail comparing a pinned account
    // against `{{context:ocaAdAccountId}}` gates nothing.
    presetParameters: resolvePresetParametersForGate({
      presetParameters: args.typedTool.presetParameters,
      toolContext: args.toolContext,
      toolName: args.typedTool.name,
      schema: args.typedTool.parameters,
    }),
    rawParameters: localInjectableSchema(args.typedTool),
  };
};

// Resolves one persisted-tool binding into its output-mapped AI-SDK tools and
// what the gate needs to gate them. Extracted so `resolveAgentToolBindings`
// stays within its complexity budget.
const resolveReferenceBinding = async (args: {
  toolPublicId: string;
  projectId: number;
  callerProjectId: number;
  projectPublicId?: string;
  resolveArgs: ResolveToolByTypeArgs;
  guardrail: ResolverGuardrailContext;
  activity: ActivityCallContext;
}): Promise<ToolBinding> => {
  // The agent's project, never the caller's scope: a credential reaching
  // several projects must not widen what an agent's binding resolves to.
  const agentTool = await toolReferences.find({
    id: args.toolPublicId,
    projectId: args.projectId,
    reach: 'shares',
  });
  if (!agentTool) {
    // A tool that left the reach — a share suspended or revoked, or the tool
    // gone — drops like an unreachable one, and says so on both surfaces.
    recordToolResolutionFailure({
      toolId: args.toolPublicId,
      toolType: 'unknown',
      toolName: args.toolPublicId,
      reason:
        "The tool is not in the agent's project and no accepted share reaches it.",
      activity: args.activity,
    });
    args.resolveArgs.unavailable?.({ toolName: args.toolPublicId });
    return unreachableBinding({ toolPublicId: args.toolPublicId });
  }

  const typedTool = agentTool as unknown as AgentToolRow;
  const ownTool = typedTool.projectId === args.callerProjectId;
  // A shared tool's own guardrails name guardrails in its owner's project; the
  // agent's project and agent guardrails govern the call instead.
  const toolGuardrails = await collectToolScopedGuardrails({
    projectId: args.guardrail.projectId,
    toolGuardrailIds: ownTool ? typedTool.guardrailIds : null,
  });
  const toolContext = pinCallingProject({
    toolContext: args.resolveArgs.toolContext,
    callingProjectPublicId: ownTool ? null : (args.projectPublicId ?? null),
  });
  const resolved = await resolveToolByType(typedTool, {
    ...args.resolveArgs,
    toolContext,
    callerProjectId: args.callerProjectId,
    activity: args.activity,
    attribution: releasedBy({
      attribution: args.resolveArgs.attribution,
      guardrail: args.guardrail,
      toolGuardrails,
    }),
  });
  const tools = admitSharedBinding({
    tools: markToolActivity({
      tools: resolved,
      toolId: typedTool.publicId,
      toolType: typedTool.type,
      toolName: typedTool.name,
      activity: args.activity,
    }),
    typedTool,
    ownTool,
    callerProjectId: args.callerProjectId,
  });
  // Pipeline tools delegate execution to `callTool` (tools.ts), which already
  // applies `outputMapping` to its return value — wrapping again here would
  // double-apply the mapping.
  const mapped =
    typedTool.type === 'pipeline'
      ? tools
      : wrapToolsWithOutputMapping({ tools, typedTool });

  return {
    bindingName: typedTool.name,
    tools: mapped,
    gate: storedToolGate({ typedTool, toolContext, toolGuardrails }),
  };
};

export const resolveAgentToolBindings = async (args: {
  toolIds: string[];
  tools: InlineToolDefinition[];
  /** The agent's project: every binding resolves in it. */
  projectId: number;
  /**
   * The project the turn runs in, where its calls are gated and metered: the
   * agent's own, or a grantee's running a shared agent.
   */
  callerProjectId: number;
  /**
   * The generation's project on the wire. Pins `project_id` on every builtin
   * action that names one, so the model cannot move the call to another
   * project the caller's bearer happens to reach.
   */
  projectPublicId?: string;
  projectIds?: number[];
  agentAuthority?: AgentAuthority;
  authority: WorkAuthority | null;
  toolContext?: Record<string, string>;
  traceId?: string;
  parentTraceId?: string | null;
  rootTraceId?: string | null;
  remainingDepth?: number;
  // Per-generation guardrail-gate context. Each binding declares its gate;
  // `gateAndMergeBindings` applies it.
  guardrail: ResolverGuardrailContext;
  // Identity a successful tool call is attributed to on the activity feed
  // (approvals PRD Phase 4).
  activity: ActivityCallContext;
  // Reports each binding that contributed nothing, so the turn can be told the
  // tool exists and could not be reached.
  unavailable?: UnavailableToolSink;
  // Who the turn's tool executions are metered against.
  attribution: ToolCallAttribution;
}): Promise<ToolBinding[]> => {
  const bindings: ToolBinding[] = [];
  const toolContext = stampToolContextLayer({
    toolContext: args.toolContext,
    authority: args.authority,
  });

  for (const toolPublicId of args.toolIds) {
    bindings.push(
      await resolveReferenceBinding({
        toolPublicId,
        projectId: args.projectId,
        callerProjectId: args.callerProjectId,
        projectPublicId: args.projectPublicId,
        resolveArgs: { ...args, toolContext },
        guardrail: args.guardrail,
        activity: args.activity,
      })
    );
  }

  for (const definition of args.tools) {
    const ephemeral = await resolveEphemeralAgentTool({
      definition,
      projectId: args.projectId,
      callerProjectId: args.callerProjectId,
      agentAuthority: args.agentAuthority,
      authority: args.authority,
      toolContext,
      traceId: args.traceId,
      parentTraceId: args.parentTraceId,
      rootTraceId: args.rootTraceId,
      remainingDepth: args.remainingDepth,
      guardrail: args.guardrail,
      activity: args.activity,
      unavailable: args.unavailable,
      attribution: args.attribution,
    });
    bindings.push(ephemeral);
  }

  return bindings;
};
