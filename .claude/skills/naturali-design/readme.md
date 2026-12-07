# naturali design for naturali engine

**naturali engine: The self-hosted backend for AI applications. Ship the product, not the plumbing.**

naturali engine is one brand with naturali: it takes naturali's symbol, tokens
and type, and is told apart by its descriptor lockup and its own images.

## Source

The brand is owned by `naturali-ai/naturali.ai`, under `brand/`:

| What                            | Where in naturali.ai                                                           |
| ------------------------------- | ------------------------------------------------------------------------------ |
| Strategy, rules, engine section | `brand/brand-spec.json` (`visual.logo.engine_lockup`, `visual.imagery.engine`) |
| Brand book                      | `brand/book/index.html`                                                        |
| Tokens                          | `brand/book/assets/tokens/tokens.css`, `tokens.json`                           |
| Masters                         | `brand/book/assets/logo/`, `brand/book/assets/engine/{logo,images,renders}/`   |
| Applied in Docusaurus           | `docs/src/css/custom.css`                                                      |

This repository holds one copy of the tokens,
`packages/website/src/css/naturali-tokens.css`, the declarations of
`tokens.css`. To change a colour, change it in naturali.ai and copy the file
again; `tests/harness/brandTokens.test.mjs` holds the copy and the table below
to the same values.

## Colour

Night is the default. The field is black; type, marks and images are light
placed on it.

| Token                    | Value     | Role on night                           |
| ------------------------ | --------- | --------------------------------------- |
| `--naturali-field`       | `#000101` | page                                    |
| `--naturali-surface`     | `#020204` | panels, code                            |
| `--naturali-line`        | `#101215` | hairlines                               |
| `--naturali-line-strong` | `#24262a` | stronger rules, inputs                  |
| `--naturali-ink`         | `#ecebe7` | headlines, labels, the filled button    |
| `--naturali-body`        | `#c9c6c0` | running text                            |
| `--naturali-soft`        | `#a7a49e` | secondary text                          |
| `--naturali-quiet`       | `#757168` | second headline line, 18 px and up only |
| `--naturali-signal`      | `#eca8d6` | the live point, links in running text   |

Light pages swap roles: Ink is the field, Field the text and marks,
`#57534c` secondary text, `#d9d6cf` rules, `--naturali-signal-on-light`
(`#c65c9f`) the point (never text), `--naturali-signal-text-on-light`
(`#a8417f`) links. An image on a light page keeps its own night.

- **Signal marks what is alive.** In the docs: the page you are on and the
  links in running text. On marketing pages it is the accent (active states,
  checks, live points) on up to about 15% of a view's marks; never a fill
  behind text, never body text.
- **Proportion:** Field about 70%, Line/Surface 8%, Quiet/Soft 6%, Ink 14%,
  Signal 2% of area.
- **Arrival** (`#eca8d6 #a78bfa #67e8f9 #fbbf24`) is motion only, on a word as
  it arrives, and settles to Ink. Never a static fill or gradient.
- No glow, bloom or shadow on the symbol, the lockup or text; no radial glow
  behind a section (`tests/harness/brandPalette.test.mjs`).
- Functional colours (HTTP method badges, ratings) stay functional and clear
  4.5:1 (`tests/harness/brandContrast.test.mjs`).

## Type

| Role     | Family                  | Use                                                                                     |
| -------- | ----------------------- | --------------------------------------------------------------------------------------- |
| Headline | Instrument Sans 400     | 56–128 px on marketing, leading 0.9–1.05, `-0.025em`; first line Ink, second line Quiet |
| Text     | Instrument Sans 400–500 | running text 15–21 px, leading 1.5–1.6                                                  |
| Record   | JetBrains Mono 400–500  | labels, ids, numbers, timestamps, the eyebrow, code                                     |

Large sans speaks, small sans works, mono records. Both fonts are bundled from
`@fontsource/*` (`packages/website/src/fonts.ts`); no font host.

## Logo

- **Lockup** (`naturali-engine-wordmark-{dark,light}.svg`, from
  `brand/book/assets/engine/logo/lockup-engine{,-on-light}.svg`): the naturali
  wordmark with `engine` in mono. Where naturali engine must be read: README
  banner, social card, console. Minimum 32 px tall; below it, the wordmark
  alone with "engine" in running text.
- **Docs header** (`naturali-wordmark-{dark,light}.svg`, from
  `brand/book/assets/logo/wordmark{,-on-light}.svg`): the header every naturali
  docs set shares (`src/theme/Navbar/Logo`): the wordmark linking to
  naturali.ai `/`, a hairline, `docs` in mono linking to `/docs/`, then the
  set's links, X last (`tests/harness/docsHeader.test.mjs`).
- **Symbol** (`naturali-engine-symbol-{dark,light}.svg`, `favicon.svg`): the
  arch, the square level with its crown, the pink point inside. Where the
  space is square: favicon, app icon, avatar.
- Symbol or lockup, never side by side. No separate engine symbol or colour.
- Clear space: the height of the wordmark's `n` around the lockup; two stroke
  widths around the symbol.

## Composition

- **Eyebrow:** a 32 px hairline and a mono label above a headline.
- One large jump in size per view.
- Hairline borders on Field; 4 px radii on panels and code; pill buttons
  (filled Ink, or outlined at 20% Ink).
- Motion: rise (`translateY 32→0`, opacity, 700–1000 ms,
  `cubic-bezier(.4,0,.2,1)`); pulse on a live Signal point (opacity 1→0.4→1,
  2 s). Every loop stops under `prefers-reduced-motion`
  (`tests/harness/reducedMotion.test.mjs`).

## Imagery

One living form (tree, moss, roots, hands) isolated on pure black, lit from
within by warm filament light and pink points; forms connect by threads of
light. No text, no pseudo-marks, no circuits, robots, glowing brains or office
scenes.

| Image       | File                                                             | Role                                                                                                                              |
| ----------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Signature   | `brand/book/assets/engine/images/engine-arch.jpg` (naturali.ai)  | the bare woven arch, square level with the crown, the pink point on the soil inside; opens naturali.ai/engine and the social card |
| Supporting  | `brand/book/assets/engine/images/engine-roots.jpg` (naturali.ai) | roots beneath the tree converging on the point; the README banner                                                                 |
| Library     | `brand/book/assets/engine/library/` (naturali.ai)                | approved images with no fixed role (`brand-spec.json` `visual.imagery.engine.library`)                                            |
| Social card | `packages/website/static/img/social-card.jpg`                    | the brand's `tp-social` render                                                                                                    |

naturali.ai/engine is the landing's page (naturali.ai `landing/app/engine`);
this repository's site serves the docs and agent files under it. An image
never ends in a hard edge: it fades into Field or sits in a hairline frame
(`visual.imagery.edges`).

Excluded for the engine: the woven arch with moss or leaves (naturali's own
arch), the macro root star (reads as a neuron). A new image passes when it
holds beside these: same black, light from inside the subject.

## Voice

Name the thing with the product's own nouns, then say what it does with a
concrete verb. Only claims that can be proved; a number with its unit. Short
sentences, second person. Never: unprecedented, seamless, supercharge,
AI-powered, emoji.
