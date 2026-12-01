/**
 * `types` in the IAM registrations file: the SRN types a deployment's routes
 * act on, each with where it sits and how many of it a parent holds, parsed
 * into the SRN registry's registrations (`registerSrnTypes`).
 */
import { isObjectRecord } from './openapiSchemaFields';
import { isSrnTypeName } from './srn';
import {
  findSrnType,
  type SrnCardinality,
  type SrnTypeRegistration,
} from './srnRegistry';

const CARDINALITIES: readonly SrnCardinality[] = [
  'collection',
  'singleton',
  'collection_only',
];

const KEYS = new Set(['type', 'parents', 'cardinality', 'tagged']);

const isCardinality = (value: unknown): value is SrnCardinality => {
  return CARDINALITIES.some((cardinality) => {
    return cardinality === value;
  });
};

/** What is wrong with a parent; `null` when it is the top level or a known type. */
const parentRefusal = (args: {
  parent: unknown;
  declared: ReadonlySet<string>;
}): string | null => {
  const { parent } = args;
  if (parent === null) return null;
  if (
    typeof parent !== 'string' ||
    !isSrnTypeName({ value: parent, qualified: true })
  ) {
    return `parent '${String(parent)}' must be null or an SRN type name`;
  }
  if (findSrnType(parent) || args.declared.has(parent)) return null;
  return `parent '${parent}' is no SRN type`;
};

const readParents = (args: {
  value: unknown;
  declared: ReadonlySet<string>;
  fail: (message: string) => never;
}): (string | null)[] => {
  if (!Array.isArray(args.value) || args.value.length === 0) {
    return args.fail('`parents` must be a non-empty array');
  }
  const parents: (string | null)[] = [];
  for (const parent of args.value) {
    const refusal = parentRefusal({ parent, declared: args.declared });
    if (refusal) return args.fail(refusal);
    parents.push(parent === null ? null : String(parent));
  }
  return parents;
};

const readType = (args: {
  entry: unknown;
  declared: ReadonlySet<string>;
  fail: (message: string) => never;
}): SrnTypeRegistration => {
  const { fail } = args;
  if (!isObjectRecord(args.entry)) return fail('must be an object');
  const entry = args.entry;
  const unknownKey = Object.keys(entry).find((key) => {
    return !KEYS.has(key);
  });
  if (unknownKey) return fail(`\`${unknownKey}\` is not a type field`);
  const { type, cardinality, tagged } = entry;
  if (
    typeof type !== 'string' ||
    !isSrnTypeName({ value: type, qualified: true })
  ) {
    return fail(`\`type\` '${String(type)}' must be an SRN type name`);
  }
  if (cardinality !== undefined && !isCardinality(cardinality)) {
    return fail(`\`cardinality\` must be one of ${CARDINALITIES.join(', ')}`);
  }
  if (tagged !== undefined && typeof tagged !== 'boolean') {
    return fail('`tagged` must be a boolean');
  }
  return {
    type,
    parents: readParents({
      value: entry.parents,
      declared: args.declared,
      fail,
    }),
    cardinality,
    tagged,
  };
};

/**
 * Parses `types`; absent is none. A parent may be a type declared anywhere
 * in the list. Whether a type collides with one the registry holds is the
 * registry's rule, applied when it is registered.
 */
export const parseIamTypeRegistrations = (args: {
  value: unknown;
  source: string;
}): SrnTypeRegistration[] => {
  const failAt = (at: string) => {
    return (message: string): never => {
      throw new Error(
        `Invalid IAM registrations config (${args.source}): ${at}${message}`
      );
    };
  };
  if (args.value === undefined) return [];
  if (!Array.isArray(args.value)) return failAt('')('`types` must be an array');
  const entries: unknown[] = args.value;
  const declared = new Set(
    entries.flatMap((entry) => {
      return isObjectRecord(entry) && typeof entry.type === 'string'
        ? [entry.type]
        : [];
    })
  );
  const seen = new Set<string>();
  return entries.map((entry, index) => {
    const fail = failAt(`types[${index}]: `);
    const registration = readType({ entry, declared, fail });
    if (seen.has(registration.type)) {
      return fail(`type '${registration.type}' is declared more than once`);
    }
    seen.add(registration.type);
    return registration;
  });
};
