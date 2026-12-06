import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Prefixes that have pages beneath them and no page of their own, so the
 * static site answers them `404`. The list only shrinks: an entry that
 * matches no prefix fails the check, so giving a prefix a page removes it.
 */
export const INDEXLESS_PREFIXES: RegExp[] = [
  /^docs\/advanced$/,
  /^docs\/self-hosting$/,
  /^docs\/api\/[^/]+$/,
];

const hasPage = (dir: string): boolean => {
  return fs.existsSync(path.join(dir, 'index.html'));
};

/**
 * Every directory of the build, relative to it, that holds a page somewhere
 * beneath it but no `index.html` of its own. The site is served from a bucket
 * that answers a directory URL with its `index.html` and nothing else.
 */
export const prefixesWithoutIndex = (args: { buildDir: string }): string[] => {
  const missing: string[] = [];
  const walk = (dir: string): boolean => {
    const holdsPage = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => {
        return entry.isDirectory();
      })
      .map((entry) => {
        return walk(path.join(dir, entry.name));
      })
      .reduce((any, child) => {
        return any || child;
      }, false);
    const isPage = hasPage(dir);
    if (dir !== args.buildDir && holdsPage && !isPage) {
      missing.push(path.relative(args.buildDir, dir).split(path.sep).join('/'));
    }
    return isPage || holdsPage;
  };
  walk(args.buildDir);
  return missing.sort();
};

/** The prefixes no exemption covers, and the exemptions that cover nothing. */
export const directoryIndexViolations = (args: {
  missing: string[];
  exempt: RegExp[];
}): string[] => {
  const uncovered = args.missing
    .filter((prefix) => {
      return !args.exempt.some((pattern) => {
        return pattern.test(prefix);
      });
    })
    .map((prefix) => {
      return `/${prefix} answers 404: no page at ${prefix}/index.html`;
    });
  const stale = args.exempt
    .filter((pattern) => {
      return !args.missing.some((prefix) => {
        return pattern.test(prefix);
      });
    })
    .map((pattern) => {
      return `INDEXLESS_PREFIXES entry ${String(pattern)} matches no prefix: remove it`;
    });
  return [...uncovered, ...stale];
};
