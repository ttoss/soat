import type { PrismTheme } from 'prism-react-renderer';

/**
 * Code highlighting in the naturali roles. Prism paints tokens with inline
 * styles, so the colours are the theme's CSS variables (`src/css/custom.css`)
 * and resolve per color mode: what runs reads Ink, what is passed reads the
 * link colour, notes read Quiet.
 */
export const naturaliPrismTheme: PrismTheme = {
  plain: { color: 'var(--nat-body)', backgroundColor: 'var(--nat-surface)' },
  styles: [
    {
      types: ['comment', 'prolog', 'doctype', 'cdata'],
      style: { color: 'var(--nat-quiet)' },
    },
    {
      types: ['punctuation', 'operator'],
      style: { color: 'var(--nat-soft)' },
    },
    {
      types: ['string', 'char', 'attr-value', 'regex', 'url', 'inserted'],
      style: { color: 'var(--nat-link)' },
    },
    {
      types: [
        'keyword',
        'function',
        'builtin',
        'tag',
        'selector',
        'class-name',
      ],
      style: { color: 'var(--nat-text)' },
    },
    {
      types: [
        'number',
        'boolean',
        'constant',
        'property',
        'attr-name',
        'variable',
        'parameter',
        'symbol',
        'deleted',
      ],
      style: { color: 'var(--nat-soft)' },
    },
  ],
};
