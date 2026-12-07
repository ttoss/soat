/**
 * The entity metadata this site puts in every page's `<head>`: the crawl
 * directives, and the JSON-LD that ties the name "naturali engine" to one thing.
 *
 * Extracted from `docusaurus.config.ts` so the config stays readable — the
 * structured data is content, and it belongs beside the other content
 * declarations in `src/data`.
 *
 * The qualifying words are what tie the name to one entity, and they only
 * consolidate onto it if every property repeats them verbatim.
 */

import type { Config } from '@docusaurus/types';

import { BASE_URL } from './site';

export const HEAD_TAGS: Config['headTags'] = [
  {
    // The SVG favicon follows the reader's colour scheme; the config's
    // `favicon` stays the `.ico` fallback for browsers that take no SVG icon.
    tagName: 'link',
    attributes: {
      rel: 'icon',
      type: 'image/svg+xml',
      href: `${BASE_URL}img/brand/favicon.svg`,
    },
  },
  {
    // iOS home screen. The symbol sits in the middle 60%, so the corner
    // rounding iOS applies never reaches it.
    tagName: 'link',
    attributes: {
      rel: 'apple-touch-icon',
      href: `${BASE_URL}apple-touch-icon.png`,
    },
  },
  {
    // Android and install prompts; its icons are safe to mask as well.
    tagName: 'link',
    attributes: {
      rel: 'manifest',
      href: `${BASE_URL}site.webmanifest`,
    },
  },
  {
    tagName: 'meta',
    attributes: {
      name: 'theme-color',
      content: '#ecebe7',
      media: '(prefers-color-scheme: light)',
    },
  },
  {
    tagName: 'meta',
    attributes: {
      name: 'theme-color',
      content: '#000101',
      media: '(prefers-color-scheme: dark)',
    },
  },
  {
    // Lift Google's default snippet cap so full passages are eligible to
    // ground AI Overviews / AI Mode answers (and regular rich snippets).
    tagName: 'meta',
    attributes: {
      name: 'robots',
      content: 'max-snippet:-1, max-image-preview:large',
    },
  },
  {
    // og:type is the one entity-resolution signal Docusaurus does not emit
    // itself. `checkAgentSurfaces` fails the build if it stops being emitted.
    tagName: 'meta',
    attributes: {
      property: 'og:type',
      content: 'website',
    },
  },
  {
    // Ties a search for "naturali engine" to this domain rather than the many unrelated
    // things spelled the same way: `alternateName` carries the qualified forms
    // people type, `sameAs` the profiles that corroborate the name.
    tagName: 'script',
    attributes: { type: 'application/ld+json' },
    innerHTML: JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': 'https://naturali.ai/engine/#website',
      name: 'naturali engine',
      alternateName: [
        'naturali engine by naturali',
        'naturali engine AI agent infrastructure',
      ],
      url: 'https://naturali.ai/engine',
      description:
        'Documentation for naturali engine. The self-hosted backend for AI applications. Ship the product, not the plumbing.',
      inLanguage: 'en',
      publisher: { '@id': 'https://naturali.ai/#organization' },
    }),
  },
  {
    tagName: 'script',
    attributes: { type: 'application/ld+json' },
    innerHTML: JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': 'https://naturali.ai/#organization',
      name: 'Triangulos Tecnologia LTDA',
      alternateName: 'naturali',
      url: 'https://naturali.ai',
      logo: 'https://naturali.ai/engine/img/brand/naturali-engine-icon-512.png',
      sameAs: [
        'https://github.com/naturali-ai',
        'https://github.com/naturali-ai/engine',
        'https://www.npmjs.com/org/naturali',
      ],
      // A public URL rather than an address or phone number: naturali engine is
      // self-hosted software developed in the open, with no support desk to
      // route a caller to.
      contactPoint: [
        {
          '@type': 'ContactPoint',
          contactType: 'technical support',
          url: 'https://naturali.ai/engine/contact',
          availableLanguage: ['English'],
        },
        {
          '@type': 'ContactPoint',
          contactType: 'security',
          url: 'https://github.com/naturali-ai/engine/security/advisories/new',
          availableLanguage: ['English'],
        },
      ],
    }),
  },
  {
    tagName: 'script',
    attributes: { type: 'application/ld+json' },
    innerHTML: JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'naturali engine',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Linux, macOS, Windows',
      description:
        'The self-hosted backend for AI applications. Ship the product, not the plumbing. IAM, storage, vector search, memory, orchestration, RAG, and a full MCP server.',
      url: 'https://naturali.ai/engine',
      sameAs: [
        'https://github.com/naturali-ai/engine',
        'https://www.npmjs.com/package/@naturali/engine-cli',
        'https://hub.docker.com/r/naturali/engine',
      ],
      isPartOf: { '@id': 'https://naturali.ai/engine/#website' },
      license: 'https://github.com/naturali-ai/engine/blob/main/LICENSE',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      author: {
        '@type': 'Organization',
        name: 'Triangulos Tecnologia LTDA',
        url: 'https://naturali.ai',
      },
    }),
  },
];
