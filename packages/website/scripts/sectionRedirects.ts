import {
  loadModules,
  loadOperations,
  restPageSlug,
} from './openapiReferenceHelpers';

export interface Redirect {
  from: string;
  to: string;
}

/** A docs section with no page of its own → the page it opens on. */
export const SECTION_LANDINGS: Redirect[] = [
  { from: '/docs/advanced', to: '/docs/advanced/choosing-an-automation-model' },
  { from: '/docs/self-hosting', to: '/docs/self-hosting/configuration' },
];

/**
 * Reference routes answered by another spec's pages: the `memoryEntries` and
 * `memory-entries` routes both point at the `memories` pages.
 */
const MOVED_OPERATIONS: Record<string, string> = {
  'list-memory-entries': 'list-memories',
  'create-memory-entry': 'create-memory',
  'get-memory-entry': 'get-memory',
  'update-memory-entry': 'update-memory',
  'delete-memory-entry': 'delete-memory',
};
const MOVED_SPECS = ['memoryEntries', 'memory-entries'];
const MOVED_TO_SPEC = 'memories';

/** Each spec's reference section opens on its first operation's page. */
const firstOperationPages = (): Map<string, string> => {
  const pages = new Map<string, string>();
  for (const { file, spec } of loadModules()) {
    const [first] = loadOperations(spec);
    if (first) {
      pages.set(file, `/docs/api/${file}/${restPageSlug(first.operationId)}`);
    }
  }
  return pages;
};

/** Every redirect the reference and the section prefixes need. */
export const sectionRedirects = (): Redirect[] => {
  const pages = firstOperationPages();
  const sections = [...pages].map(([file, to]) => {
    return { from: `/docs/api/${file}`, to };
  });
  const moved = MOVED_SPECS.flatMap((spec) => {
    const operations = Object.entries(MOVED_OPERATIONS).map(
      ([operation, renamed]) => {
        return {
          from: `/docs/api/${spec}/${operation}`,
          to: `/docs/api/${MOVED_TO_SPEC}/${renamed}`,
        };
      }
    );
    const landing = pages.get(MOVED_TO_SPEC);
    return landing
      ? [...operations, { from: `/docs/api/${spec}`, to: landing }]
      : operations;
  });
  return [...SECTION_LANDINGS, ...sections, ...moved];
};
