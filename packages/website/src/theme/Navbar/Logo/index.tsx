import useBaseUrl from '@docusaurus/useBaseUrl';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import ThemedImage from '@theme/ThemedImage';
import * as React from 'react';

import { DOCS_PRODUCTS } from './products';

type Wordmark = { light: string; dark: string };

const isWordmark = (value: unknown): value is Wordmark => {
  return (
    typeof value === 'object' &&
    value !== null &&
    'light' in value &&
    'dark' in value &&
    typeof value.light === 'string' &&
    typeof value.dark === 'string'
  );
};

/**
 * The header every naturali docs set shares, `naturali │ docs / <Product> ▾`:
 * the wordmark links to the site's home, "docs" to the docs hub, and the
 * product opens a menu of every docs set (`products.ts`). Each set's config
 * passes `customFields.product` and `customFields.wordmark`. Links are on the
 * site's origin, outside each build's base URL, so they are plain `<a>`s.
 */
export default function NavbarLogo(): React.JSX.Element {
  const { siteConfig } = useDocusaurusContext();
  const { product, wordmark } = siteConfig.customFields ?? {};
  const origin = siteConfig.url;
  const light = useBaseUrl(isWordmark(wordmark) ? wordmark.light : '');
  const dark = useBaseUrl(isWordmark(wordmark) ? wordmark.dark : '');
  const [open, setOpen] = React.useState(false);
  const closeOnEscape = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') setOpen(false);
  };
  return (
    <span className="navbar__brand">
      <a href={`${origin}/`} className="navbar__home">
        <ThemedImage
          className="navbar__logo"
          alt="naturali"
          width={104}
          height={22}
          sources={{ light, dark }}
        />
      </a>
      <a href={`${origin}/docs/`} className="navbar__title">
        docs
      </a>
      {typeof product === 'string' && (
        <span
          className={`navbar__product${open ? ' navbar__product--open' : ''}`}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setOpen(false);
            }
          }}
        >
          <button
            type="button"
            className="navbar__product-toggle"
            aria-haspopup="true"
            aria-expanded={open}
            onKeyDown={closeOnEscape}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {product}
          </button>
          <ul className="navbar__product-menu">
            {DOCS_PRODUCTS.map((item) => {
              return (
                <li key={item.name}>
                  <a
                    href={`${origin}${item.path}`}
                    className="navbar__product-item"
                    onKeyDown={closeOnEscape}
                    aria-current={item.name === product ? 'page' : undefined}
                  >
                    {item.name}
                  </a>
                </li>
              );
            })}
          </ul>
        </span>
      )}
    </span>
  );
}
