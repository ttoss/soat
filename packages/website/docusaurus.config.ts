import * as fs from 'node:fs';
import * as path from 'node:path';

import type * as Preset from '@docusaurus/preset-classic';
import type { Config } from '@docusaurus/types';
import { themes as prismThemes } from 'prism-react-renderer';

import { gitLastmod, withLastmod } from './scripts/sitemapLastmod';
import { buildLlmsRootContent } from './src/data/agentInstructions';
import { BASE_URL, SITE_ORIGIN } from './src/data/site';
import { HEAD_TAGS } from './src/data/structuredData';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

/**
 * One docs section per module spec. A spec declaring no paths is a shared
 * components file (`tags.yaml`) rather than a module: every other spec `$ref`s
 * into it, and the plugin dereferences those, so registering it too would only
 * add an empty section to the API sidebar.
 */
const buildOpenApiConfig = () => {
  const specsDir = path.resolve(__dirname, '../server/src/rest/openapi/v1');
  const files = fs.readdirSync(specsDir).filter((f) => {
    if (!f.endsWith('.yaml')) return false;
    const source = fs.readFileSync(path.join(specsDir, f), 'utf-8');
    return !/^paths:\s*\{\s*\}\s*$/m.test(source);
  });
  return Object.fromEntries(
    files.map((file) => {
      const name = path.basename(file, '.yaml');
      return [
        name,
        {
          specPath: `../server/src/rest/openapi/v1/${file}`,
          outputDir: `docs/api/${name}`,
          sidebarOptions: { groupPathsBy: 'tag' },
          hideSendButton: false,
          showInfoPage: false,
        },
      ];
    })
  );
};

const config: Config = {
  title: 'naturali engine',
  // The canonical descriptor, minus the name the theme already renders beside
  // it. The qualifying words tie the name to one entity, and they only
  // consolidate onto it if every property repeats them verbatim
  // (the published packages, the GitHub description, the JSON-LD below).
  tagline:
    'The self-hosted backend for AI applications. Ship the product, not the plumbing.',
  favicon: 'img/favicon.ico',

  // Future flags, see https://docusaurus.io/docs/api/docusaurus-config#future
  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  // Set the production url of your site here
  url: SITE_ORIGIN,
  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: BASE_URL,

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'naturali-ai', // Usually your GitHub org/user name.
  projectName: 'engine', // Usually your repo name.

  onBrokenLinks: 'throw',
  onBrokenAnchors: 'throw',

  // Entity metadata and JSON-LD, declared in src/data/structuredData.ts.
  headTags: HEAD_TAGS,
  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  // Render ```mermaid fenced blocks as diagrams (@docusaurus/theme-mermaid).
  markdown: {
    mermaid: true,
  },

  // The brand typefaces ship in the bundle (src/fonts.ts).
  clientModules: ['./src/fonts.ts'],

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          docItemComponent: '@theme/ApiItem',
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          editUrl: 'https://github.com/naturali-ai/engine/edit/main/',
          // Per-page freshness signal (from git history) for search engines
          // and AI crawlers. Requires a full clone at build time — the deploy
          // job checks out with fetch-depth: 0.
          showLastUpdateTime: true,
        },
        sitemap: {
          // Emit <lastmod> from the same git-derived last-update data, so
          // crawlers can prioritize recently changed pages.
          lastmod: 'date',
          // Generated references and src/pages have no git history of their
          // own; they take the date of the file they are built from.
          createSitemapItems: async ({
            defaultCreateSitemapItems,
            ...rest
          }) => {
            return withLastmod({
              items: await defaultCreateSitemapItems(rest),
              lastmodOf: gitLastmod(),
            });
          },
        },
        // No posts are published, and an empty list page is a thin page.
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  plugins: [
    [
      '@docusaurus/plugin-client-redirects',
      {
        redirects: [
          {
            // /developers was a portal collecting the entry points the docs
            // tree already is. It shipped in v0.29.5, so the URL is live and
            // gets a redirect rather than a 404. `advertiseMarkdownTwins`
            // writes the `.md` twin of this stub, so /developers.md resolves
            // too.
            from: '/developers',
            to: '/docs/introduction',
          },
          {
            // The docs tree has no page at its root; the bucket answers
            // /docs and /docs/ with docs/index.html, which this writes
            // (`checkDirectoryIndexes`).
            from: '/docs',
            to: '/docs/introduction',
          },
          {
            from: '/docs/getting-started/advanced-config',
            to: '/docs/self-hosting/configuration',
          },
          {
            from: '/docs/getting-started/agent-system-layers',
            to: '/docs/agent-system-layers',
          },
          {
            from: '/docs/getting-started/choosing-a-client',
            to: '/docs/client-surfaces',
          },
          {
            from: '/docs/getting-started/engines-and-algorithms',
            to: '/docs/advanced/engines-and-algorithms',
          },
          {
            from: '/docs/getting-started/choosing-an-automation-model',
            to: '/docs/advanced/choosing-an-automation-model',
          },
          // The reference route is the spec's filename and the page slug is
          // the operationId, so a page moves with either one. The
          // `memoryEntries` and `memory-entries` routes both point at the
          // `memories` pages.
          ...Object.entries({
            'list-memory-entries': 'list-memories',
            'create-memory-entry': 'create-memory',
            'get-memory-entry': 'get-memory',
            'update-memory-entry': 'update-memory',
            'delete-memory-entry': 'delete-memory',
          }).flatMap(([operation, renamed]) => {
            return ['memoryEntries', 'memory-entries'].map((spec) => {
              return {
                from: `/docs/api/${spec}/${operation}`,
                to: `/docs/api/memories/${renamed}`,
              };
            });
          }),
        ],
      },
    ],
    [
      'docusaurus-plugin-openapi-docs',
      {
        id: 'api',
        docsPluginId: 'classic',
        config: buildOpenApiConfig(),
      },
    ],
    [
      'docusaurus-plugin-llms',
      {
        title: 'naturali engine',
        description:
          'The self-hosted backend for AI applications. Ship the product, not the plumbing.',
        generateLLMsTxt: true,
        // The link index answers "what is documented". An agent's first
        // question is "should I be here at all", so the when-to-use guidance
        // leads both files. `checkAgentSurfaces` fails the build if it is not
        // in the output — this is one config key away from vanishing silently.
        rootContent: buildLlmsRootContent(),
        fullRootContent: buildLlmsRootContent(),
        // llms-full.txt is generated via customLLMFiles below so it can
        // exclude the generated API reference: the split keeps every page —
        // including all /docs/api/* operations — linkable from llms.txt (and
        // available as .md), while the full-content file stays a bounded,
        // prose-only corpus instead of ballooning with generated schema
        // markup.
        generateLLMsFullTxt: false,
        generateMarkdownFiles: true,
        excludeImports: true,
        removeDuplicateHeadings: true,
        includeOrder: [
          'getting-started/*',
          'modules/*',
          'tutorials/*',
          'sdk/*',
          'cli/*',
          'mcp/*',
          'openapi-specs.md',
        ],
        customLLMFiles: [
          {
            filename: 'llms-full.txt',
            includePatterns: ['**/*.md', '**/*.mdx'],
            fullContent: true,
            ignorePatterns: ['api/**'],
            orderPatterns: [
              'getting-started/*',
              'modules/*',
              'tutorials/*',
              'sdk/*',
              'cli/*',
              'mcp/*',
              'openapi-specs.md',
            ],
            includeUnmatchedLast: true,
            rootContent: buildLlmsRootContent(),
            description:
              'The self-hosted backend for AI applications. Ship the product, not the plumbing.',
          },
        ],
      },
    ],
  ],

  themes: ['docusaurus-theme-openapi-docs', '@docusaurus/theme-mermaid'],

  themeConfig: {
    // Replace with your project's social card
    image: 'img/social-card.png',
    colorMode: {
      defaultMode: 'dark',
      respectPrefersColorScheme: true,
    },
    navbar: {
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'docsSidebar',
          position: 'left',
          label: 'Docs',
        },
        {
          type: 'docSidebar',
          sidebarId: 'tutorialSidebar',
          position: 'left',
          label: 'Tutorials',
        },
        {
          type: 'docSidebar',
          sidebarId: 'referenceSidebar',
          position: 'left',
          label: 'Reference',
        },
        {
          to: '/benchmark',
          label: 'Benchmark',
          position: 'left',
        },
        {
          href: 'https://github.com/naturali-ai/engine',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            {
              label: 'Introduction',
              to: '/docs/introduction',
            },
            {
              label: 'Getting Started',
              to: '/docs/getting-started',
            },
            {
              label: 'Tutorials',
              to: '/docs/tutorials',
            },
            {
              label: 'Reference',
              to: '/docs/api',
            },
          ],
        },
        {
          title: 'Surfaces',
          items: [
            {
              label: 'REST API',
              to: '/docs/api',
            },
            {
              label: 'MCP Server',
              to: '/docs/mcp',
            },
            {
              label: 'CLI',
              to: '/docs/cli',
            },
            {
              label: 'TypeScript SDK',
              to: '/docs/sdk',
            },
          ],
        },
        {
          title: 'Project',
          items: [
            {
              label: 'About',
              to: '/about',
            },
            {
              label: 'Contact',
              to: '/contact',
            },
            {
              label: 'Privacy',
              to: '/privacy',
            },
          ],
        },
        {
          title: 'Community',
          items: [
            {
              label: 'GitHub Discussions',
              href: 'https://github.com/naturali-ai/engine/discussions',
            },
            {
              label: 'Issues',
              href: 'https://github.com/naturali-ai/engine/issues',
            },
          ],
        },
        {
          title: 'More',
          items: [
            {
              label: 'GitHub',
              href: 'https://github.com/naturali-ai/engine',
            },
            {
              label: 'Changelog',
              href: 'https://github.com/naturali-ai/engine/blob/main/CHANGELOG.md',
            },
            {
              label: 'License (Apache 2.0)',
              href: 'https://github.com/naturali-ai/engine/blob/main/LICENSE',
            },
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} Triangulos Tecnologia LTDA, the company behind naturali.`,
    },
    // Diagrams follow the site color mode (the site defaults to dark).
    mermaid: {
      theme: { light: 'neutral', dark: 'dark' },
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.vsDark,
      additionalLanguages: ['bash', 'shell-session', 'json'],
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
