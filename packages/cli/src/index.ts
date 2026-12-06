/* eslint-disable no-console */
import { createServer } from 'node:http';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import input from '@inquirer/input';
import password from '@inquirer/password';
import * as sdk from '@naturali/engine-sdk';
import { program } from 'commander';

import pkg from '../package.json' with { type: 'json' };
import {
  applyWrapperForCommand,
  buildArrayFlagValue,
  extractPositionalArgs,
  getWrapperHelpFlags,
  parseFlagValue,
  parseUnknownWithRepeats,
  resolveFailureMessage,
} from './cli-wrappers/index.js';
import { resolveClient, writeProfile } from './config.js';
import { routes } from './generated/routes.js';
import { kebabToSnake, toCanonical, toKebab } from './naming.js';
import { findUnknownFlags } from './validateFlags.js';
import { inspectDeliverySignature } from './webhookSignature.js';

/**
 * Renders a command's payload for stdout.
 *
 * A response the SDK could not parse as JSON (the NDJSON audit export, a file
 * download) arrives as a Blob, which `JSON.stringify` collapses to `{}` — those
 * are printed as their own bytes instead.
 *
 * Everything else keeps going through `JSON.stringify`, **including a plain
 * string**: a JSON body may legitimately *be* a bare string (a `call-tool`
 * response whose output mapping yields a scalar), and callers pipe that into
 * `jq`, which needs the quotes to parse it.
 */
const formatResultData = async (data: unknown): Promise<string> => {
  if (data instanceof Blob) return data.text();
  return JSON.stringify(data, null, 2);
};

const normalizeSymbol = (name: string) => {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
};

/** Resolve SDK service exports even when generated names differ by acronym casing. */
const resolveServiceClass = (serviceClassName: string) => {
  const sdkExports = sdk as Record<string, unknown>;

  const exactMatch = sdkExports[serviceClassName];
  if (exactMatch) return exactMatch;

  const normalizedTarget = normalizeSymbol(serviceClassName);

  const fuzzyMatches = Object.entries(sdkExports).filter(
    ([exportName, value]) => {
      return Boolean(value) && normalizeSymbol(exportName) === normalizedTarget;
    }
  );

  if (fuzzyMatches.length === 1) {
    return fuzzyMatches[0][1];
  }

  return undefined;
};

program
  .name('naturali-engine')
  .description('naturali engine CLI')
  .version(pkg.version)
  .option('-p, --profile <name>', 'config profile to use');

program.addHelpText(
  'after',
  '\nTip: Run `naturali-engine <command> --help` to see command-specific flags and docs.'
);

// ── configure ────────────────────────────────────────────────────────────────

program
  .command('configure')
  .description(
    'Save credentials to a named profile (~/.naturali-engine/config.json)'
  )
  .option('-p, --profile <name>', 'profile name', 'default')
  .action(async (opts) => {
    const baseUrl = await input({
      message: 'Base URL:',
    });
    const token = await password({ message: 'Token (hidden):' });
    writeProfile(opts.profile, { baseUrl, token });

    console.log(`Profile "${opts.profile}" saved.`);
  });

// ── list-commands ─────────────────────────────────────────────────────────────

program
  .command('list-commands')
  .description('List all available API commands')
  .action(() => {
    const pad = Math.max(
      ...Object.keys(routes).map((k) => {
        return k.length;
      })
    );
    for (const [cmd, r] of Object.entries(routes).sort()) {
      console.log(`  ${cmd.padEnd(pad)}  ${r.description}`);
    }
  });

const matchesFilter = (eventType: string, filter: string) => {
  const patterns = filter
    .split(',')
    .map((part) => {
      return part.trim();
    })
    .filter(Boolean);

  if (patterns.length === 0) return true;

  return patterns.some((pattern) => {
    if (pattern === '*') return true;
    if (pattern.endsWith('*')) {
      return eventType.startsWith(pattern.slice(0, -1));
    }
    return eventType === pattern;
  });
};

// ── listen ──────────────────────────────────────────────────────────────────

program
  .command('listen')
  .description('Start a local webhook listener for testing deliveries')
  .option('--port <number>', 'port to listen on', '8787')
  .option('--path <path>', 'request path to accept', '/webhook')
  .option(
    '--secret <secret>',
    'verify the delivery signature with this webhook secret'
  )
  .option(
    '--filter <pattern>',
    'filter event type(s), supports prefix wildcard and comma separation (e.g. generations.*,files.*)'
  )
  .option('--json', 'print one JSON object per line')
  // eslint-disable-next-line max-lines-per-function
  .action((opts) => {
    const port = Number(opts.port);
    const path = opts.path as string;
    const secret = opts.secret as string | undefined;
    const filter = opts.filter as string | undefined;
    const asJson = Boolean(opts.json);

    if (!Number.isInteger(port) || port <= 0) {
      console.error('Invalid port. Use a positive integer.');
      process.exit(1);
    }

    const server = createServer((req, res) => {
      if (req.method !== 'POST' || req.url !== path) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }

      const chunks: Buffer[] = [];

      req.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });

      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        const header = (name: string) => {
          return String(req.headers[`x-naturali-engine-${name}`] ?? 'unknown');
        };
        const eventType = header('event');
        const deliveryId = header('delivery');

        if (filter && !matchesFilter(eventType, filter)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, skipped: true }));
          return;
        }

        let parsedPayload: unknown = rawBody;
        try {
          parsedPayload = JSON.parse(rawBody);
        } catch {
          // Keep raw body when payload is not valid JSON.
        }

        const inspected = inspectDeliverySignature({
          secret,
          payload: rawBody,
          headers: req.headers,
        });

        const record = {
          timestamp: new Date().toISOString(),
          event_type: eventType,
          delivery_id: deliveryId,
          signature: inspected.signature,
          signature_valid: inspected.valid,
          payload: parsedPayload,
        };

        if (asJson) {
          console.log(JSON.stringify(record));
        } else {
          console.log('--- webhook received ---');
          console.log('event_type:', eventType);
          console.log('delivery_id:', deliveryId);
          if (secret) {
            console.log('signature_valid:', inspected.valid);
          }
          console.log('payload:', JSON.stringify(parsedPayload, null, 2));
        }

        const responseStatus = secret && inspected.valid === false ? 401 : 200;
        res.writeHead(responseStatus, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: responseStatus === 200,
            event_type: eventType,
            delivery_id: deliveryId,
            signature_valid: inspected.valid,
          })
        );
      });
    });

    server.listen(port, () => {
      console.log(
        `Listening for naturali engine webhooks on http://localhost:${port}${path}`
      );
      if (filter) {
        console.log(`Filter: ${filter}`);
      }
      if (secret) {
        console.log('Signature verification: enabled');
      }
    });

    process.on('SIGINT', () => {
      server.close(() => {
        process.exit(0);
      });
    });
  });

// ── dynamic dispatch ──────────────────────────────────────────────────────────

program
  .argument('[command]', 'API command in kebab-case (e.g. list-actors)')
  .argument('[args...]')
  .allowUnknownOption()
  .passThroughOptions()

  // eslint-disable-next-line complexity, max-lines-per-function, sonarjs/cognitive-complexity
  .action(async (commandName) => {
    if (!commandName) {
      program.help();
      return;
    }

    const route = routes[commandName];
    if (!route) {
      console.error(`Unknown command: ${commandName}`);
      console.error(`Run "naturali-engine list-commands" to list commands.`);
      process.exit(1);
    }

    // Collect flags from everything after the command name
    const rawIdx = process.argv.indexOf(commandName);
    const rawArgs = rawIdx >= 0 ? process.argv.slice(rawIdx + 1) : [];
    if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
      const wrapperFlags = getWrapperHelpFlags(commandName);
      const allFlags = [
        ...route.flags,
        ...wrapperFlags.map((f) => {
          return { ...f, in: 'wrapper' as const };
        }),
      ];
      console.log(`\nUsage: naturali-engine ${commandName} [flags]\n`);
      console.log(`  ${route.description}\n`);
      console.log(`  Module docs: ${route.moduleDocsUrl}\n`);
      if (allFlags.length > 0) {
        console.log('Flags:');
        for (const f of allFlags) {
          const req = f.required ? ' [required]' : '';
          const desc = f.description ? `  ${f.description}` : '';
          console.log(`  --${toKebab(f.name)}  <${f.type}>${req}${desc}`);
        }
      }
      process.exit(0);
    }
    const parsedFlags = parseUnknownWithRepeats({ cliArgs: rawArgs });
    const wrapped = applyWrapperForCommand({
      commandName,
      route,
      parsedFlags,
    });
    const flags = wrapped.flags.single;
    const repeatedFlags = wrapped.flags.repeated;

    // So array-typed body params serialize as JSON arrays, not a bare scalar:
    // `--document_paths /playbooks/` would otherwise reach the API as a string
    // and blow up server-side array handling.
    const flagTypeByCanonical = new Map<string, string>(
      route.flags.map((f) => {
        return [toCanonical(f.name), f.type];
      })
    );

    // A flag naming no parameter of this command is an error, not something to
    // forward — see `findUnknownFlags` for why the server cannot catch it.
    const unknownFlagErrors = findUnknownFlags({
      commandName,
      route,
      flagKeys: Object.keys(flags),
    });
    if (unknownFlagErrors.length > 0) {
      for (const line of unknownFlagErrors) console.error(line);
      process.exit(1);
    }

    // Split flags into path / query / body
    const pathArgs: Record<string, unknown> = {};
    const queryArgs: Record<string, unknown> = {};
    const bodyArgs: Record<string, unknown> = {};
    // A body that names no property arrives whole in one flag, not as a field.
    const rootBodyFlag = route.flags.find((f) => {
      return f.in === 'body-root';
    });
    let rootBody: { value: unknown } | undefined;

    for (const [flagKey, val] of Object.entries(flags)) {
      if (flagKey === 'profile' || flagKey === 'id') continue;
      const canonical = toCanonical(flagKey);
      const declaredType = flagTypeByCanonical.get(canonical);
      const parsedValue =
        declaredType === 'array'
          ? buildArrayFlagValue(repeatedFlags[flagKey] ?? [val])
          : parseFlagValue(val, declaredType);
      const pathParam = route.pathParams.find((p) => {
        return toCanonical(p) === canonical;
      });
      const queryParam = route.queryParams.find((p) => {
        return toCanonical(p) === canonical;
      });

      if (pathParam) {
        pathArgs[pathParam] = parsedValue;
      } else if (rootBodyFlag && canonical === toCanonical(rootBodyFlag.name)) {
        rootBody = { value: parsedValue };
      } else if (queryParam) {
        queryArgs[queryParam] = parsedValue;
      } else if (route.httpMethod === 'get') {
        // GET requests can never carry a body — fetch rejects it outright —
        // so route any flag the spec didn't declare as a query param into
        // the query string instead of silently crashing the command.
        queryArgs[kebabToSnake(flagKey)] = parsedValue;
      } else {
        bodyArgs[kebabToSnake(flagKey)] = parsedValue;
      }
    }

    // Only when the command has exactly one path parameter and no specific
    // flag filled it. Ambiguous cases are left to the check below.
    const positionalArgs = extractPositionalArgs({ cliArgs: rawArgs });
    const idAlias = flags['id'] ?? positionalArgs[0];
    const solePathParam = route.pathParams.length === 1 && route.pathParams[0];
    if (
      idAlias !== undefined &&
      solePathParam &&
      !(solePathParam in pathArgs)
    ) {
      pathArgs[solePathParam] = parseFlagValue(
        idAlias,
        flagTypeByCanonical.get(toCanonical(solePathParam))
      );
    }

    // Never send a request with an unresolved `{param}` placeholder still in
    // the URL — fail fast with a clear, actionable message instead.
    const missingPathParams = route.pathParams.filter((p) => {
      return !(p in pathArgs);
    });
    if (missingPathParams.length > 0) {
      console.error(
        `Missing required path parameter(s): ${missingPathParams.join(', ')}.\n` +
          `Provide with --${missingPathParams[0]} <value>, --id <value>, or a positional argument: naturali-engine ${commandName} <id>`
      );
      process.exit(1);
    }

    const profileOpt =
      flags['profile'] ?? program.opts<{ profile?: string }>().profile;
    const client = resolveClient(profileOpt);

    const serviceClass = resolveServiceClass(route.serviceClass);
    if (!serviceClass) {
      console.error(`SDK class "${route.serviceClass}" not found.`);
      process.exit(1);
    }

    const method = (serviceClass as Record<string, unknown>)[route.operationId];
    if (typeof method !== 'function') {
      console.error(
        `Method "${route.operationId}" not found on ${route.serviceClass}.`
      );
      process.exit(1);
    }

    const callOpts: Record<string, unknown> = { client };
    if (Object.keys(wrapped.forcedBody).length) {
      Object.assign(bodyArgs, wrapped.forcedBody);
    }

    if (Object.keys(pathArgs).length) callOpts['path'] = pathArgs;
    if (Object.keys(queryArgs).length) callOpts['query'] = queryArgs;
    if (Object.keys(bodyArgs).length) callOpts['body'] = bodyArgs;
    if (rootBody) {
      if (Object.keys(bodyArgs).length) {
        console.error(
          `Unknown flag(s) ${Object.keys(bodyArgs)
            .map((key) => {
              return `--${toKebab(key)}`;
            })
            .join(
              ', '
            )}: '${commandName}' sends its whole body in --${toKebab(rootBodyFlag?.name ?? '')}.`
        );
        process.exit(1);
      }
      callOpts['body'] = rootBody.value;
    }

    const result = await method(callOpts);

    if (result.error) {
      const status =
        result.response && 'status' in result.response
          ? result.response.status
          : undefined;
      const rawError = result.error;
      // Spread the API error response body directly to avoid double-nesting.
      // The API returns { error: ... } as the top-level body shape, so wrapping
      // it again in { error: rawError } would produce { error: { error: ... } }.
      const errorOutput =
        rawError instanceof Error
          ? {
              status,
              error: { name: rawError.name, message: rawError.message },
            }
          : typeof rawError === 'object' && rawError !== null
            ? { status, ...(rawError as Record<string, unknown>) }
            : { status, error: rawError };
      console.error(JSON.stringify(errorOutput, null, 2));
      process.exit(1);
    }

    console.log(await formatResultData(result.data));

    // A 2xx whose body reports its own operation as failed still exits
    // non-zero. The payload is printed first, so `$(…)` capture and `| jq`
    // pipelines are unaffected — only the exit code changes.
    const failure = resolveFailureMessage({
      commandName,
      data: result.data,
    });
    if (failure) {
      console.error(failure);
      process.exit(1);
    }
  });

export const runCli = async (args: string[]) => {
  const previousArgv = process.argv;
  process.argv = args;

  try {
    await program.parseAsync(args);
  } finally {
    process.argv = previousArgv;
  }
};

const isMainModule = (() => {
  if (!process.argv[1]) return false;

  return nodePath.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
})();

if (isMainModule) {
  void runCli(process.argv);
}
