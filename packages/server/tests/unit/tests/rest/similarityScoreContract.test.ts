import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { load } from 'js-yaml';

/**
 * `similarity_score` is raw cosine, which spans -1 to 1: every spec declares
 * it through the one `SimilarityScore` schema in `knowledge.yaml`, so its
 * range cannot drift per field.
 */

const SPECS_DIR = join(__dirname, '../../../../src/rest/openapi/v1');
const SHARED = 'components/schemas/SimilarityScore';

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const sharedRef = (file: string): string => {
  return file === 'knowledge.yaml'
    ? `#/${SHARED}`
    : `./knowledge.yaml#/${SHARED}`;
};

const referencesShared = (args: { schema: unknown; file: string }) => {
  const { schema, file } = args;
  if (!isRecord(schema)) return false;
  const ref = sharedRef(file);
  if (schema.$ref === ref) return true;
  const { allOf } = schema;
  return (
    Array.isArray(allOf) &&
    allOf.length === 1 &&
    isRecord(allOf[0]) &&
    allOf[0].$ref === ref
  );
};

const collect = (args: {
  node: unknown;
  path: string;
  file: string;
  found: Array<{ where: string; schema: unknown }>;
}): void => {
  const { node, path, file, found } = args;
  if (Array.isArray(node)) {
    for (const [index, item] of node.entries()) {
      collect({ node: item, path: `${path}/${index}`, file, found });
    }
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'similarity_score' && path.endsWith('/properties')) {
      found.push({ where: `${file}: ${path}/${key}`, schema: value });
    }
    collect({ node: value, path: `${path}/${key}`, file, found });
  }
};

const specs = readdirSync(SPECS_DIR)
  .filter((file) => {
    return file.endsWith('.yaml');
  })
  .map((file) => {
    return {
      file,
      doc: load(readFileSync(join(SPECS_DIR, file), 'utf8')),
    };
  });

describe('similarity_score contract', () => {
  test('SimilarityScore spans the whole cosine range', () => {
    const knowledge = specs.find((spec) => {
      return spec.file === 'knowledge.yaml';
    });
    const schema = SHARED.split('/').reduce<unknown>((node, key) => {
      return isRecord(node) ? node[key] : undefined;
    }, knowledge?.doc);
    expect(schema).toMatchObject({ type: 'number', minimum: -1, maximum: 1 });
  });

  test('every similarity_score field declares SimilarityScore', () => {
    const found: Array<{ where: string; schema: unknown }> = [];
    for (const { file, doc } of specs) {
      collect({ node: doc, path: '', file, found });
    }
    expect(found.length).toBeGreaterThan(0);
    const drifted = found
      .filter(({ where, schema }) => {
        return !referencesShared({ schema, file: where.split(':')[0] });
      })
      .map(({ where }) => {
        return where;
      });
    expect(drifted).toEqual([]);
  });
});
