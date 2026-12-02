/**
 * Each store holding an SRN, rewritten value by value: work authority
 * snapshots, formation templates and records, price rows and audit names.
 */
import {
  rewriteEventResources,
  rewritePolicyDocument,
  type RewriteResult,
} from './srnRewriteDocuments';
import { rewriteSrnPattern } from './srnRewritePatterns';
import type { SrnLookups } from './srnRewriteVocabulary';

const RENAMED_FORMATION_TYPES: Readonly<Record<string, string>> = {
  project_price: 'price',
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const isPolicyDocument = (value: unknown): boolean => {
  return isRecord(value) && Array.isArray(value.statement);
};

type Collector = { reports: string[]; changed: boolean };

const take = <T>(collector: Collector, result: RewriteResult<T>): T => {
  collector.reports.push(...result.reports);
  if (result.changed) collector.changed = true;
  return result.value;
};

/** Every policy document a work authority snapshot carries: a grant's, a bound's, a bound's sets. */
export const rewriteAuthority = (args: {
  authority: unknown;
  lookups: SrnLookups;
  where: string;
}): RewriteResult<unknown> => {
  const collector: Collector = { reports: [], changed: false };
  const document = (value: unknown): unknown => {
    return take(
      collector,
      rewritePolicyDocument({
        document: value,
        lookups: args.lookups,
        where: args.where,
      })
    );
  };
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!isRecord(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => {
        if (key === 'policy' && isPolicyDocument(entry))
          return [key, document(entry)];
        if (key === 'policy_sets' && Array.isArray(entry)) {
          return [
            key,
            entry.map((set) => {
              return Array.isArray(set) ? set.map(document) : set;
            }),
          ];
        }
        return [key, walk(entry)];
      })
    );
  };
  const value = walk(args.authority);
  return { value, reports: collector.reports, changed: collector.changed };
};

/** A formation resource's properties: a policy's document, a subscriber's `event_resources`. */
export const rewriteFormationProperties = (args: {
  type: string;
  properties: unknown;
  lookups: SrnLookups;
  where: string;
}): RewriteResult<unknown> => {
  const { properties } = args;
  if (!isRecord(properties))
    return { value: properties, reports: [], changed: false };
  if (args.type === 'policy' && isPolicyDocument(properties.document)) {
    const result = rewritePolicyDocument({
      document: properties.document,
      lookups: args.lookups,
      where: args.where,
    });
    return { ...result, value: { ...properties, document: result.value } };
  }
  if (
    (args.type === 'trigger' || args.type === 'webhook') &&
    Array.isArray(properties.event_resources)
  ) {
    const result = rewriteEventResources({
      resources: properties.event_resources,
      lookups: args.lookups,
      where: args.where,
    });
    return {
      ...result,
      value: { ...properties, event_resources: result.value },
    };
  }
  return { value: properties, reports: [], changed: false };
};

export const renameFormationType = (type: string): string => {
  return RENAMED_FORMATION_TYPES[type] ?? type;
};

/** A stored template: each resource's type renamed and its properties rewritten. */
export const rewriteFormationTemplate = (args: {
  template: unknown;
  lookups: SrnLookups;
  where: string;
}): RewriteResult<unknown> => {
  const { template } = args;
  if (!isRecord(template) || !isRecord(template.resources)) {
    return { value: template, reports: [], changed: false };
  }
  const collector: Collector = { reports: [], changed: false };
  const resources = Object.fromEntries(
    Object.entries(template.resources).map(([logicalId, resource]) => {
      if (!isRecord(resource) || typeof resource.type !== 'string')
        return [logicalId, resource];
      const type = renameFormationType(resource.type);
      if (type !== resource.type) collector.changed = true;
      const properties = take(
        collector,
        rewriteFormationProperties({
          type,
          properties: resource.properties,
          lookups: args.lookups,
          where: `${args.where} resource ${logicalId}`,
        })
      );
      return [
        logicalId,
        {
          ...resource,
          type,
          ...(resource.properties === undefined ? {} : { properties }),
        },
      ];
    })
  );
  return {
    value: { ...template, resources },
    reports: collector.reports,
    changed: collector.changed,
  };
};

/** A formation event or plan: every `resource_type` (or `type`) a renamed formation type held. */
export const renameFormationTypeValues = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(renameFormationTypeValues);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (
        (key === 'resource_type' || key === 'type') &&
        typeof entry === 'string'
      ) {
        return [key, renameFormationType(entry)];
      }
      return [key, renameFormationTypeValues(entry)];
    })
  );
};

/** A concrete name, as its first rewritten pattern; `null` when none is placed. */
const concreteName = (pattern: string, lookups: SrnLookups): string | null => {
  const result = rewriteSrnPattern({ pattern, effect: 'Allow', lookups });
  if (result.kind !== 'patterns' || result.patterns.length === 0) return null;
  const [name] = result.patterns;
  // A child whose parent no row holds has no identity name.
  if (/\/\*\/[a-z][a-z0-9_]*\/[^/]+$/.test(name)) return null;
  return name;
};

type AuditName = { name: string | null; path: string | null };

/** A project resource's audit name, `srn:<project>:<type>:<id>`. */
const projectAuditName = (args: {
  project: string;
  type: string;
  id: string;
  publicId: string | null;
  lookups: SrnLookups;
}): AuditName => {
  const { project, type, id, publicId, lookups } = args;
  if (type === '*')
    return { name: id === '*' ? `srn:project/${project}` : null, path: null };
  if (id.startsWith('/')) {
    return {
      name: publicId
        ? concreteName(`srn:${project}:${type}:${publicId}`, lookups)
        : null,
      path: concreteName(`srn:${project}:*:${id}`, lookups),
    };
  }
  const item = id === '*' && publicId ? publicId : id;
  if (item !== '*')
    return {
      name: concreteName(`srn:${project}:${type}:${item}`, lookups),
      path: null,
    };
  const result = rewriteSrnPattern({
    pattern: `srn:${project}:${type}:*`,
    effect: 'Allow',
    lookups,
  });
  return {
    name: result.kind === 'patterns' ? (result.patterns[0] ?? null) : null,
    path: null,
  };
};

/**
 * An audit row's `resource_srn` as its identity name and its checked path
 * alias. A create recorded on its collection names the item it made; a row
 * whose type cannot be recovered names none.
 */
export const rewriteAuditName = (args: {
  srn: string;
  publicId: string | null;
  lookups: SrnLookups;
}): AuditName => {
  const srn = args.srn.startsWith('soat:')
    ? `srn:${args.srn.slice('soat:'.length)}`
    : args.srn;
  const group = /^srn:project-group:([^:]+):([a-z][a-z0-9_]*)\/\*$/.exec(srn);
  if (group && args.publicId) {
    return {
      name: concreteName(
        `srn:project-group:${group[1]}:${group[2]}/${args.publicId}`,
        args.lookups
      ),
      path: null,
    };
  }
  const colon = /^srn:([^:/]+):([^:]+):(.*)$/.exec(srn);
  if (!colon || colon[1] === 'project-group')
    return { name: concreteName(srn, args.lookups), path: null };
  const [, project, type, id] = colon;
  return projectAuditName({
    project,
    type,
    id,
    publicId: args.publicId,
    lookups: args.lookups,
  });
};

/** A price row's resource, `srn:<project>:<tool|agent>:<id>`, as its name. */
export const rewritePriceResource = (args: {
  resource: string;
  lookups: SrnLookups;
}): string | null => {
  return concreteName(args.resource, args.lookups);
};
