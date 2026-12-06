import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  DEFAULT_RESOLUTION,
  docsUrlFor,
  ERROR_CODES,
  ERROR_RESOLUTIONS,
  type ErrorCode,
  resolutionFor,
  STATUS_RESOLUTIONS,
} from 'src/errors';
import {
  buildErrorHintsExport,
  ERROR_HINTS_EXPORT_PATH,
} from 'src/errors/hintExport';
import { hintRoutes, renderHint } from 'src/errors/hintRoutes';
import { getMergedOpenApiSpec } from 'src/lib/openapiSpec';

/**
 * A direct test: the registry is a pure lookup over 120+ codes, and the
 * property that matters — *every* code answers with something actionable — is
 * one no REST test can establish, since reaching each code through HTTP would
 * mean provoking 120 distinct failures.
 */
describe('error resolutions', () => {
  const codes = Object.keys(ERROR_CODES) as ErrorCode[];

  test('every registered code resolves to a non-empty hint', () => {
    const empty = codes.filter((code) => {
      return resolutionFor({ code }).trim().length === 0;
    });

    expect(empty).toEqual([]);
  });

  test('every hint is a sentence, not a label', () => {
    const tooShort = codes.filter((code) => {
      return resolutionFor({ code }).length < 30;
    });

    expect(tooShort).toEqual([]);
  });

  test('an explicit entry wins over the status-class fallback', () => {
    expect(resolutionFor({ code: 'UNAUTHORIZED' })).toBe(
      renderHint({ template: ERROR_RESOLUTIONS.UNAUTHORIZED })
    );
    expect(resolutionFor({ code: 'UNAUTHORIZED' })).not.toBe(
      STATUS_RESOLUTIONS[401]
    );
  });

  test('a code without an explicit entry falls back to its status class', () => {
    // AGENT_NOT_FOUND is a 400 in the registry and carries no explicit entry.
    expect(ERROR_RESOLUTIONS.AGENT_NOT_FOUND).toBeUndefined();
    expect(ERROR_CODES.AGENT_NOT_FOUND.httpStatus).toBe(400);
    expect(resolutionFor({ code: 'AGENT_NOT_FOUND' })).toBe(
      renderHint({ template: STATUS_RESOLUTIONS[400] })
    );
  });

  test('every explicit entry names a code that still exists', () => {
    const stale = Object.keys(ERROR_RESOLUTIONS).filter((code) => {
      return !(code in ERROR_CODES);
    });

    expect(stale).toEqual([]);
  });

  test('every status class used by the registry has a fallback hint', () => {
    const uncovered = [
      ...new Set(
        codes.map((code) => {
          return ERROR_CODES[code].httpStatus;
        })
      ),
    ].filter((status) => {
      return STATUS_RESOLUTIONS[status] === undefined;
    });

    expect(uncovered).toEqual([]);
  });

  test('a code the registry does not know still gets a hint', () => {
    // `resolutionFor` takes a plain string, so the docs generators and log
    // lines can call it with text that is not a registered code — and an empty
    // hint would be worse than a generic one, since a caller reading `hint`
    // would find nothing there.
    expect(resolutionFor({ code: 'NOT_A_REGISTERED_CODE' })).toBe(
      DEFAULT_RESOLUTION()
    );
    expect(DEFAULT_RESOLUTION()).toMatch(/errors\.json/);
  });

  test('the docs URL is the reference-page anchor for the code', () => {
    expect(docsUrlFor({ code: 'QUOTA_EXCEEDED' })).toBe(
      'https://naturali.ai/engine/docs/error-codes#quota_exceeded'
    );
  });

  test('every code produces a distinct docs anchor', () => {
    const urls = codes.map((code) => {
      return docsUrlFor({ code });
    });

    expect(new Set(urls).size).toBe(codes.length);
  });

  /**
   * A deployment that fronts naturali engine and relays its error envelope must be able
   * to point `hint` and `docs_url` at its own documentation instead of
   * naturali.ai/engine. `NATURALI_ENGINE_DOCS_BASE_URL` is the self-hosting knob for the MCP
   * docs tools (`src/lib/docs.ts`); this pins that the error envelope reads
   * the same one.
   */
  describe('with NATURALI_ENGINE_DOCS_BASE_URL set', () => {
    const ORIGINAL_ENV = process.env.NATURALI_ENGINE_DOCS_BASE_URL;

    beforeEach(() => {
      process.env.NATURALI_ENGINE_DOCS_BASE_URL = 'https://docs.example.com';
    });

    afterEach(() => {
      if (ORIGINAL_ENV === undefined) {
        delete process.env.NATURALI_ENGINE_DOCS_BASE_URL;
      } else {
        process.env.NATURALI_ENGINE_DOCS_BASE_URL = ORIGINAL_ENV;
      }
    });

    test('docsUrlFor is rebased', () => {
      expect(docsUrlFor({ code: 'QUOTA_EXCEEDED' })).toBe(
        'https://docs.example.com/docs/error-codes#quota_exceeded'
      );
    });

    test('the default resolution is rebased', () => {
      expect(DEFAULT_RESOLUTION()).toBe(
        'Read `code` against the catalog at https://docs.example.com/errors.json to decide how to proceed.'
      );
    });
  });

  /**
   * Every hint the registry serves must be relayable by a deployment that
   * fronts naturali engine — naming the product or hardcoding a URL that is not derived
   * from `NATURALI_ENGINE_DOCS_BASE_URL` would leak the substrate onto that deployment's
   * own error responses. This is the guard that keeps the property true as the
   * registry grows: it fails on the *next* hint that names naturali engine.
   */
  test('no hint names naturali engine or hardcodes a URL', () => {
    // The default base legitimately contains "naturali-engine", so checking it would flag
    // the configured case too. A non-default base isolates the property: text a
    // deployment cannot relocate.
    const original = process.env.NATURALI_ENGINE_DOCS_BASE_URL;
    process.env.NATURALI_ENGINE_DOCS_BASE_URL = 'https://docs.example.com';
    let allHints: string[];
    try {
      allHints = [
        ...Object.values(ERROR_RESOLUTIONS),
        ...Object.values(STATUS_RESOLUTIONS),
        DEFAULT_RESOLUTION(),
      ];
    } finally {
      if (original === undefined) {
        delete process.env.NATURALI_ENGINE_DOCS_BASE_URL;
      } else {
        process.env.NATURALI_ENGINE_DOCS_BASE_URL = original;
      }
    }

    const branded = allHints.filter((hint) => {
      return /naturali/i.test(hint);
    });
    expect(branded).toEqual([]);

    // A hint may reference the docs site, but only through the overridable
    // base — never a URL hardcoded to naturali.ai/engine.
    const hardcoded = allHints.filter((hint) => {
      return /https?:\/\/naturali\.ai/i.test(hint);
    });
    expect(hardcoded).toEqual([]);
  });

  test('every route a hint names is an operation the API serves', () => {
    const { paths } = getMergedOpenApiSpec();
    const unserved = [
      ...Object.values(ERROR_RESOLUTIONS),
      ...Object.values(STATUS_RESOLUTIONS),
    ]
      .flatMap((template) => {
        return hintRoutes({ template });
      })
      .filter(({ method, path: route }) => {
        const operations = paths[`/api/v1${route}`];
        return !(
          typeof operations === 'object' &&
          operations !== null &&
          method.toLowerCase() in operations
        );
      });

    expect(unserved).toEqual([]);
  });

  test('the committed export lists every code and is current', () => {
    const built = buildErrorHintsExport();
    expect(Object.keys(built.codes)).toEqual([...codes].sort());

    const committed: unknown = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '../../../..', ERROR_HINTS_EXPORT_PATH),
        'utf-8'
      )
    );
    // Regenerate with `pnpm generate-error-hints`.
    expect(committed).toEqual(built);
  });
});
