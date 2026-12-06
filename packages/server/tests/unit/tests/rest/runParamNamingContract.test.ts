import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load as parseYaml } from 'js-yaml';

/**
 * A parameter that names a *run* is qualified by the resource the run belongs
 * to — `eval_run_id`, `orchestration_run_id` — never a
 * bare `run_id`.
 *
 * naturali engine has three unrelated run concepts, and a parameter name is not a local
 * detail: it is the SDK argument, the CLI flag (`--eval_run_id`), and the MCP
 * tool argument, all generated verbatim from the spec's own property name
 * (`.claude/rules/case-convention.md`). A bare `--run_id` on one command and
 * `--orchestration_run_id` on the next reads as two spellings of one thing, so
 * the wrong id gets pasted into the wrong flag — and the failure is a `404` at
 * runtime, not a compile error.
 *
 * The response side already qualifies: `EvalResult.eval_run_id` and
 * `AgentVersion.eval_run_id` name the same value the path parameter takes. This
 * check keeps the parameter matching the field rather than drifting back.
 *
 * Static on the specs, like the other contract tests here: the drift it guards
 * is a convention break that would pass a new endpoint's own tests perfectly.
 */

const SPEC_DIR = join(__dirname, '../../../../src/rest/openapi/v1');

type ParameterSpec = {
  name?: string;
  in?: string;
  $ref?: string;
};

type OperationSpec = {
  parameters?: ParameterSpec[];
};

/**
 * A path item holds its methods alongside `parameters` (shared by every method
 * on the path), so its values are not uniformly operations — hence `unknown`
 * plus a guard rather than a cast.
 */
type PathItem = { parameters?: ParameterSpec[] } & Record<string, unknown>;

type SpecDocument = {
  paths?: Record<string, PathItem>;
  components?: { parameters?: Record<string, ParameterSpec> };
};

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

const asOperation = (value: unknown): OperationSpec | null => {
  return typeof value === 'object' && value !== null ? value : null;
};

/**
 * A parameter may be declared inline or pulled from `components/parameters`
 * (orchestrations does the latter). Both reach the generated clients as the
 * same flag, so both have to be checked.
 */
const resolveParameter = (args: {
  param: ParameterSpec;
  doc: SpecDocument;
}): ParameterSpec => {
  const { param, doc } = args;
  if (!param.$ref) return param;

  const key = param.$ref.split('/').pop();
  return (key ? doc.components?.parameters?.[key] : undefined) ?? param;
};

/** The named parameters one operation declares, inline or via `$ref`. */
const parametersInOperation = (args: {
  label: string;
  pathItem: PathItem;
  operation: OperationSpec;
  doc: SpecDocument;
}): Array<{ label: string; name: string }> => {
  const { label, pathItem, operation, doc } = args;
  const declared = [
    ...(pathItem.parameters ?? []),
    ...(operation.parameters ?? []),
  ];

  return declared
    .map((declaredParam) => {
      return resolveParameter({ param: declaredParam, doc });
    })
    .filter((param): param is ParameterSpec & { name: string } => {
      return Boolean(param.name);
    })
    .map((param) => {
      return { label, name: param.name };
    });
};

/** Every named parameter across one path's methods. */
const parametersInPathItem = (args: {
  file: string;
  path: string;
  pathItem: PathItem;
  doc: SpecDocument;
}): Array<{ label: string; name: string }> => {
  const { file, path, pathItem, doc } = args;

  return Object.entries(pathItem)
    .filter(([method]) => {
      return HTTP_METHODS.has(method);
    })
    .flatMap(([method, value]) => {
      const operation = asOperation(value);
      if (!operation) return [];
      return parametersInOperation({
        label: `${method.toUpperCase()} ${path} (${file})`,
        pathItem,
        operation,
        doc,
      });
    });
};

/** Every declared parameter in one spec file, flattened with its origin. */
const parametersInFile = (
  file: string
): Array<{ label: string; name: string }> => {
  const doc = parseYaml(
    readFileSync(join(SPEC_DIR, file), 'utf-8')
  ) as SpecDocument;

  return Object.entries(doc.paths ?? {}).flatMap(([path, pathItem]) => {
    return parametersInPathItem({ file, path, pathItem, doc });
  });
};

/** Every declared parameter across the v1 specs, flattened with its origin. */
const allParameters = (): Array<{ label: string; name: string }> => {
  return readdirSync(SPEC_DIR)
    .filter((name) => {
      return name.endsWith('.yaml');
    })
    .flatMap(parametersInFile);
};

describe('run parameter naming contract', () => {
  test('the specs declare run parameters at all', () => {
    // A guard on the guard: if the run endpoints ever disappear from the specs
    // the check below would pass vacuously.
    const runParams = allParameters().filter(({ name }) => {
      return name.endsWith('run_id');
    });

    expect(runParams.length).toBeGreaterThanOrEqual(5);
  });

  test('no parameter is named a bare `run_id`', () => {
    const offenders = allParameters()
      .filter(({ name }) => {
        return name === 'run_id';
      })
      .map(({ label }) => {
        return label;
      });

    expect(offenders).toEqual([]);
  });

  test('every run parameter is qualified by its own resource', () => {
    // A suffix, not an exact name: a parameter may narrow a qualified id further
    // and still say which kind of run it means. A bare `run_id`, or a
    // `parent_run_id` qualifying nothing, still fails.
    const QUALIFIED = ['eval_run_id', 'orchestration_run_id'];

    const offenders = allParameters()
      .filter(({ name }) => {
        return (
          name.endsWith('run_id') &&
          !QUALIFIED.some((qualified) => {
            return name.endsWith(qualified);
          })
        );
      })
      .map(({ label, name }) => {
        return `${name} — ${label}`;
      });

    expect(offenders).toEqual([]);
  });
});
