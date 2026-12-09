/**
 * Every naturali docs set, in the order the header's product menu lists them.
 * `path` is on the site's origin; a set's `product` in its config is its `name`.
 */
export const DOCS_PRODUCTS = [
  { name: 'Platform', path: '/docs/introduction' },
  { name: 'Engine', path: '/engine/docs/' },
  { name: 'Devanity', path: '/devanity/docs/' },
] as const;
