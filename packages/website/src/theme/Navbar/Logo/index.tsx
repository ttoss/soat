import useBaseUrl from '@docusaurus/useBaseUrl';
import { BASE_URL, SITE_ORIGIN } from '@site/src/data/site';
import ThemedImage from '@theme/ThemedImage';
import type * as React from 'react';

import styles from './styles.module.css';

/**
 * The navbar brand: the naturali engine lockup from the brand masters, in the
 * variant for the active colour mode, linking to the engine's home. That page
 * is naturali.ai's landing, not this site, so the link is absolute. It keeps
 * the class the stock component renders, so the theme's navbar layout applies.
 */
const NavbarLogo = (): React.ReactNode => {
  return (
    <a href={`${SITE_ORIGIN}${BASE_URL}`} className="navbar__brand">
      <ThemedImage
        className={styles.wordmark}
        alt="naturali engine"
        sources={{
          light: useBaseUrl('/img/brand/naturali-engine-wordmark-light.svg'),
          dark: useBaseUrl('/img/brand/naturali-engine-wordmark-dark.svg'),
        }}
      />
    </a>
  );
};

export default NavbarLogo;
