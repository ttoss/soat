import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, test } from 'node:test';
import * as url from 'node:url';

/**
 * The naturali engine mark is the naturali brand book's engine lockup and
 * symbol, one SVG master per theme in `packages/website/static/img/brand/`,
 * labelled "naturali engine". Every surface draws the mark from those masters.
 *
 * The mark is a graphic, so each colour it paints needs 3:1 against the page
 * it sits on (WCAG 1.4.11).
 */

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

const ROOT = path.resolve(__dirname, '../..');

const BRAND_DIR = path.join(ROOT, 'packages/website/static/img/brand');

const STATIC_DIR = path.join(ROOT, 'packages/website/static');

/** Width and height from a PNG's IHDR chunk. */
const pngSize = (file) => {
  const header = fs.readFileSync(file).subarray(0, 24);
  assert.equal(
    header.toString('latin1', 12, 16),
    'IHDR',
    `${file} is not a PNG`
  );
  return [header.readUInt32BE(16), header.readUInt32BE(20)];
};

/** Theme → the page colour the mark sits on: Field at night, Ink on light. */
const THEMES = {
  dark: { page: '#000101' },
  light: { page: '#ecebe7' },
};

const MASTERS = ['naturali-engine-symbol', 'naturali-engine-wordmark'];

const MIN_GRAPHIC_RATIO = 3;

const read = (file) => {
  return fs.readFileSync(file, 'utf-8');
};

const colorsIn = (svg) => {
  return [
    ...new Set(
      [...svg.matchAll(/(?:fill|stroke)="([^"]+)"/g)]
        .map((match) => {
          return match[1].toLowerCase();
        })
        .filter((color) => {
          return color !== 'none';
        })
    ),
  ].sort();
};

const luminance = (hex) => {
  const channels = [1, 3, 5].map((offset) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};

const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => {
    return y - x;
  });
  return (hi + 0.05) / (lo + 0.05);
};

const listSources = (dir) => {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(full);
    return /\.(tsx?|css|html|mjs)$/.test(entry.name) ? [full] : [];
  });
};

describe('brand marks', () => {
  for (const theme of Object.keys(THEMES)) {
    for (const master of MASTERS) {
      test(`${master}-${theme}.svg is labelled and clears 3:1 on the ${theme} page`, () => {
        const svg = read(path.join(BRAND_DIR, `${master}-${theme}.svg`));

        assert.match(svg, /role="img" aria-label="naturali engine"/);
        assert.match(svg, /<title>naturali engine<\/title>/);
        const colors = colorsIn(svg);
        assert.ok(colors.length > 0, `${master}-${theme}.svg paints nothing`);
        const failing = colors.filter((color) => {
          return contrast(color, THEMES[theme].page) < MIN_GRAPHIC_RATIO;
        });
        assert.deepEqual(failing, []);
      });
    }
  }

  test('the SVG favicon draws the symbol on its own tile at 3:1', () => {
    const svg = read(path.join(BRAND_DIR, 'favicon.svg'));
    const tile = /<rect width="32" height="32"[^>]*fill="(#[0-9a-f]{6})"/i.exec(
      svg
    );
    assert.ok(tile, 'favicon.svg has no background tile');
    const symbol = colorsIn(svg.replace(tile[0], ''));
    assert.ok(symbol.length > 0, 'favicon.svg draws no symbol');
    const failing = symbol.filter((color) => {
      return contrast(color, tile[1].toLowerCase()) < MIN_GRAPHIC_RATIO;
    });
    assert.deepEqual(failing, []);
  });

  test('the website links the SVG favicon', () => {
    assert.match(
      read(path.join(ROOT, 'packages/website/src/data/structuredData.ts')),
      /img\/brand\/favicon\.svg/
    );
  });

  test('no current source draws the retired Vector Galaxy', () => {
    const offenders = ['packages/website/src', 'packages/app/src']
      .flatMap((dir) => {
        return listSources(path.join(ROOT, dir));
      })
      .filter((file) => {
        const source = read(file);
        return (
          source.includes('VectorGalaxy') || source.includes('galaxy-gradient')
        );
      })
      .map((file) => {
        return path.relative(ROOT, file);
      });

    assert.deepEqual(offenders, []);
  });
});

describe('device icons', () => {
  /**
   * The icons a device takes from the site: iOS a 180 px touch icon, Android
   * and install prompts the manifest, the browser chrome a theme colour per
   * scheme. A declared size that disagrees with the file is resized by the
   * device, which blurs the 16 px-accurate strokes.
   */
  test('the touch icon and the manifest icons are the sizes they declare', () => {
    const touch = pngSize(path.join(STATIC_DIR, 'apple-touch-icon.png'));
    assert.deepEqual(touch, [180, 180]);

    const manifest = JSON.parse(
      read(path.join(STATIC_DIR, 'site.webmanifest'))
    );
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
    for (const icon of manifest.icons) {
      const [w, h] = icon.sizes.split('x').map(Number);
      assert.deepEqual(
        pngSize(path.join(STATIC_DIR, icon.src.replace(/^\//, ''))),
        [w, h],
        icon.src
      );
    }
    assert.equal(manifest.theme_color.toLowerCase(), THEMES.dark.page);
    assert.equal(manifest.background_color.toLowerCase(), THEMES.dark.page);
  });

  test('the site head links the touch icon, the manifest and both theme colours', () => {
    const head = read(
      path.join(ROOT, 'packages/website/src/data/structuredData.ts')
    );

    assert.match(
      head,
      /rel: 'apple-touch-icon',\s*href: `\$\{BASE_URL\}apple-touch-icon\.png`/
    );
    assert.match(
      head,
      /rel: 'manifest',\s*href: `\$\{BASE_URL\}site\.webmanifest`/
    );
    for (const [scheme, page] of [
      ['light', THEMES.light.page],
      ['dark', THEMES.dark.page],
    ]) {
      assert.match(
        head,
        new RegExp(
          `name: 'theme-color',\\s*content: '${page}',\\s*media: '\\(prefers-color-scheme: ${scheme}\\)'`
        ),
        scheme
      );
    }
  });
});

describe('brand imagery', () => {
  /**
   * The engine's signature image (the bare woven arch) opens the home page
   * and the social card; the supporting image (the roots) closes the home
   * page. Each ships as WebP with a JPEG fallback.
   */
  test('the home page draws the arch and the roots from the brand masters', () => {
    const components = path.join(ROOT, 'packages/website/src/components');
    const expectations = [
      ['HomepageHero/index.tsx', 'engine-arch'],
      ['HomepageFinalCta/index.tsx', 'engine-roots'],
    ];
    for (const [file, image] of expectations) {
      assert.match(
        read(path.join(components, file)),
        new RegExp(`/img/brand/${image}`),
        file
      );
      for (const ext of ['webp', 'jpg']) {
        assert.ok(
          fs.existsSync(path.join(BRAND_DIR, `${image}.${ext}`)),
          `${image}.${ext}`
        );
      }
    }
  });

  test('the social card is the arch card', () => {
    assert.match(
      read(path.join(ROOT, 'packages/website/docusaurus.config.ts')),
      /image: 'img\/social-card\.jpg'/
    );
    const card = fs.readFileSync(path.join(STATIC_DIR, 'img/social-card.jpg'));
    assert.equal(card.readUInt16BE(0), 0xffd8, 'social-card.jpg is not a JPEG');
  });
});
