import useBaseUrl from '@docusaurus/useBaseUrl';
import { SITE_ORIGIN } from '@site/src/data/site';
import ThemedImage from '@theme/ThemedImage';
import type * as React from 'react';

import styles from './styles.module.css';

/**
 * The header every naturali docs set shares: the naturali wordmark linking to
 * the site's home, then "docs" linking to the docs hub. Both pages are
 * naturali.ai's landing, not this site, so the links are absolute. The brand
 * keeps the class the stock component renders, so the theme's navbar layout
 * applies.
 */
const NavbarLogo = (): React.ReactNode => {
  return (
    <span className="navbar__brand">
      <a href={`${SITE_ORIGIN}/`} className={styles.home}>
        <ThemedImage
          className={styles.wordmark}
          alt="naturali"
          sources={{
            light: useBaseUrl('/img/brand/naturali-wordmark-light.svg'),
            dark: useBaseUrl('/img/brand/naturali-wordmark-dark.svg'),
          }}
        />
      </a>
      <a href={`${SITE_ORIGIN}/docs/`} className={styles.docs}>
        docs
      </a>
    </span>
  );
};

export default NavbarLogo;
