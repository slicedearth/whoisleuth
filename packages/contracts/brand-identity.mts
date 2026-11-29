/** Dependency-neutral vector geometry for the interface and downloadable assets. */
// The mark is an octagonal lens with a detached, round-ended handle. One cut, parallel to the handle
// at 55 degrees and offset toward the top-right corner, separates a thin glint (primary colour) from
// the rest of the lens, which shares the handle's secondary colour. All parts are fills so no stroke
// maths depends on the renderer.
/** Full-detail paths in the wordmark's outline coordinates. A square crop presents the same drawing on its own. */
export const BRAND_MARK_PRIMARY = 'M193.3375 -69.8L215.3075 -69.8L235.7475 -49.36L235.7475 -20.44L231.1275 -15.83L222.9575 -27.5L222.9575 -44.06L210.0075 -57.01L202.2975 -57.01Z';
export const BRAND_MARK_SECONDARY = 'M226.7075 -11.4L215.3075 0L186.3875 0L165.9475 -20.44L165.9475 -49.36L186.0475 -69.46L194.7675 -57.01L191.6875 -57.01L178.7375 -44.06L178.7375 -25.74L191.6875 -12.79L210.0075 -12.79L219.2575 -22.04ZM231.8175 -3.44L241.7275 10.73L242.1075 11.34L242.4375 12L242.6975 12.68L242.8875 13.38L242.9975 14.1L243.0475 14.83L243.0175 15.56L242.9175 16.28L242.7475 16.99L242.5075 17.68L242.1975 18.34L241.8275 18.97L241.3975 19.56L240.9075 20.1L239.9875 21.01L239.4075 21.52L238.7675 21.96L238.0775 22.32L237.3475 22.58L236.5875 22.76L235.8175 22.83L235.0375 22.81L234.2675 22.7L233.5175 22.49L232.8075 22.19L232.1375 21.8L231.5175 21.33L230.9575 20.79L230.4775 20.18L221.3075 7.07Z';
export const BRAND_MARK_BOUNDS = Object.freeze([165.9475, -69.8, 243.0475, 22.83] as const);
const [markLeft, markTop, markRight, markBottom] = BRAND_MARK_BOUNDS;
const markCentreX = (markLeft + markRight) / 2, markCentreY = (markTop + markBottom) / 2;
const markFrame = 106.25; // square including the standalone mark's clear space
export const BRAND_MARK_VIEWBOX = [markCentreX - markFrame / 2, markCentreY - markFrame / 2, markFrame, markFrame].join(' ');

// Browser-tab and search-result icon: the same construction redrawn on a 16-unit grid. The octagon's
// straight edges land on whole pixels at 16, 32 and 48px; the cut and handle keep the mark's 55-degree
// angle and proportions. It sits on a dark tile that stays legible on any surface.
export const BRAND_FAVICON_VIEWBOX = '0 0 16 16';
export const BRAND_FAVICON_PRIMARY = 'M6 1L9 1L12 4L12 8L11.35 8.65L10 6.72L10 5L8 3L7.4 3Z';
export const BRAND_FAVICON_SECONDARY = 'M10.63 9.37L9 11L5 11L2 8L2 4L4.87 1.13L6.18 3L6 3L4 5L4 7L6 9L8 9L9.4 7.6ZM11.48 10.39L12.61 12L12.67 12.1L12.73 12.2L12.77 12.31L12.8 12.42L12.81 12.53L12.82 12.65L12.82 12.76L12.8 12.88L12.77 12.99L12.74 13.1L12.69 13.2L12.63 13.3L12.56 13.39L12.48 13.48L12.34 13.62L12.25 13.7L12.15 13.77L12.04 13.83L11.92 13.87L11.8 13.9L11.68 13.91L11.56 13.91L11.44 13.89L11.32 13.86L11.21 13.81L11.1 13.75L11 13.67L10.92 13.59L10.84 13.49L9.83 12.05Z';
export const BRAND_FAVICON_TILE = '#111317';

// The wordmark is "WHOISleuth" with the mark itself as the O, scaled uniformly so its lens spans the
// cap height (69.8 units; baseline y=0) and its handle drops below the baseline. WHOIS is outlined from
// Manrope SemiBold and "leuth" from Manrope Light (SIL Open Font License 1.1), with the l and h
// shortened to cap height. Neighbouring letter outlines share a common horizontal gap, measured
// against the lens rather than its descending handle. The overall width and the glyph shapes are
// preserved. Primary: the letters and the glint; secondary: the lens body and the handle.
const WORDMARK_TOP = -71.21;
const WORDMARK_BOTTOM = markBottom;
const WORDMARK_WIDTH = 546.77;
export const BRAND_WORDMARK_CAP_HEIGHT = 69.8;
export const BRAND_WORDMARK_VIEWBOX = `0 ${WORDMARK_TOP} ${WORDMARK_WIDTH} ${WORDMARK_BOTTOM - WORDMARK_TOP}`;
/** The wordmark's extent in outline units: its width, its top (above the baseline) and the bottom of the handle. */
export const BRAND_WORDMARK_METRICS = Object.freeze({ width: WORDMARK_WIDTH, top: WORDMARK_TOP, bottom: WORDMARK_BOTTOM });
const wordmarkLetters = 'M30.34 0L20.26 0L0 -69.8L10.61 -69.8L25.3 -17.01L39.99 -69.75L50.65 -69.8L65.34 -17.01L80.03 -69.8L90.69 -69.8L70.38 0L60.3 0L45.32 -52.2L30.34 0ZM110.844 0L100.714 0L100.714 -69.8L110.844 -69.8L110.844 -39.7L145.744 -39.7L145.744 -69.8L155.924 -69.8L155.924 0L145.744 0L145.744 -30.15L110.844 -30.15L110.844 0ZM255.901 0L245.771 0L245.771 -69.8L255.901 -69.8L255.901 0ZM294.474 1.45L294.474 1.45Q286.964 1.45 280.924 -1.14Q274.894 -3.73 270.984 -8.55Q267.084 -13.38 265.924 -20.02L265.924 -20.02L276.494 -21.62Q278.084 -15.22 283.174 -11.66Q288.264 -8.1 295.054 -8.1L295.054 -8.1Q299.274 -8.1 302.814 -9.43Q306.344 -10.76 308.504 -13.26Q310.664 -15.75 310.664 -19.24L310.664 -19.24Q310.664 -21.13 310.004 -22.59Q309.354 -24.04 308.214 -25.13Q307.074 -26.22 305.454 -27.02Q303.824 -27.82 301.884 -28.4L301.884 -28.4L284.004 -33.69Q281.384 -34.46 278.674 -35.7Q275.954 -36.94 273.704 -38.95Q271.444 -40.96 270.044 -43.94Q268.634 -46.92 268.634 -51.19L268.634 -51.19Q268.634 -57.63 271.954 -62.12Q275.274 -66.6 280.944 -68.9Q286.624 -71.21 293.644 -71.21L293.644 -71.21Q300.724 -71.11 306.324 -68.68Q311.924 -66.26 315.634 -61.73Q319.334 -57.2 320.744 -50.75L320.744 -50.75L309.884 -48.91Q309.164 -52.83 306.784 -55.67Q304.414 -58.51 300.964 -60.03Q297.524 -61.56 293.504 -61.61L293.504 -61.61Q289.624 -61.7 286.404 -60.44Q283.174 -59.18 281.264 -56.91Q279.354 -54.63 279.354 -51.67L279.354 -51.67Q279.354 -48.76 281.044 -46.97Q282.744 -45.18 285.234 -44.13Q287.734 -43.09 290.204 -42.41L290.204 -42.41L303.104 -38.78Q305.524 -38.1 308.604 -36.96Q311.684 -35.82 314.564 -33.78Q317.444 -31.75 319.334 -28.38Q321.234 -25.01 321.234 -19.92L321.234 -19.92Q321.234 -14.64 319.094 -10.64Q316.964 -6.64 313.254 -3.95Q309.544 -1.26 304.704 0.1Q299.854 1.45 294.474 1.45ZM336.828 0L331.258 0L331.258 -69.8L336.828 -69.8L336.828 0ZM371.332 1.45L371.332 1.45Q363.812 1.45 358.332 -1.91Q352.862 -5.28 349.852 -11.46Q346.852 -17.64 346.852 -26.08L346.852 -26.08Q346.852 -34.66 349.832 -40.89Q352.812 -47.11 358.262 -50.46Q363.722 -53.8 371.232 -53.8L371.232 -53.8Q378.842 -53.8 384.242 -50.34Q389.652 -46.87 392.482 -40.33Q395.322 -33.78 395.172 -24.57L395.172 -24.57L352.862 -24.57Q353.202 -15.17 357.662 -9.79L357.662 -9.79Q362.452 -3.97 371.232 -3.97L371.232 -3.97Q377.292 -3.97 381.822 -6.81Q386.352 -9.65 389.022 -14.93L389.022 -14.93L394.062 -12.7Q390.912 -5.91 384.952 -2.23Q378.982 1.45 371.332 1.45ZM352.952 -29.62L389.162 -29.62Q388.442 -38.1 384.512 -42.9L384.512 -42.9Q379.902 -48.52 371.332 -48.52L371.332 -48.52Q362.452 -48.52 357.662 -42.7L357.662 -42.7Q353.632 -37.81 352.952 -29.62L352.952 -29.62ZM426.283 1.21L426.283 1.21Q421.973 1.21 418.553 -0.05Q415.133 -1.31 412.613 -3.61Q410.093 -5.91 408.443 -9.04Q406.803 -12.17 406.003 -15.9Q405.203 -19.63 405.203 -23.7L405.203 -23.7L405.203 -52.35L410.823 -52.35L410.823 -25.11Q410.823 -20.16 411.813 -16.29Q412.813 -12.41 414.823 -9.69Q416.833 -6.98 419.863 -5.57Q422.893 -4.17 427.013 -4.17L427.013 -4.17Q431.273 -4.17 434.403 -5.65Q437.533 -7.12 439.543 -9.79Q441.553 -12.46 442.543 -16.12Q443.543 -19.78 443.543 -24.09L443.543 -24.09L443.543 -52.35L449.163 -52.35L449.163 0L444.073 0L444.073 -7.85Q441.413 -3.63 437.293 -1.45L437.293 -1.45Q432.393 1.21 426.283 1.21ZM492.776 -5.04L492.776 0Q488.606 0.92 484.536 0.7Q480.466 0.49 477.286 -1.14Q474.116 -2.76 472.516 -6.16L472.516 -6.16Q471.206 -8.92 471.056 -11.73Q470.916 -14.54 470.916 -18.18L470.916 -18.18L470.916 -47.26L459.186 -47.26L459.186 -52.35L470.916 -52.35L470.916 -66.89L476.536 -66.89L476.536 -52.35L492.776 -52.35L492.776 -47.26L476.536 -47.26L476.536 -18.27Q476.536 -14.98 476.606 -12.82Q476.676 -10.66 477.606 -8.87L477.606 -8.87Q479.346 -5.53 483.126 -4.82Q486.906 -4.12 492.776 -5.04L492.776 -5.04ZM546.77 0L541.14 0L541.14 -27.24Q541.14 -32.19 540.15 -36.06Q539.16 -39.94 537.14 -42.66Q535.13 -45.37 532.1 -46.78Q529.07 -48.18 524.95 -48.18L524.95 -48.18Q520.69 -48.18 517.56 -46.7Q514.43 -45.22 512.42 -42.56Q510.41 -39.89 509.42 -36.23Q508.42 -32.57 508.42 -28.26L508.42 -28.26L508.42 0L502.8 0L502.8 -69.8L507.89 -69.8L507.89 -44.5Q510.56 -48.71 514.68 -50.94L514.68 -50.94Q519.57 -53.56 525.68 -53.56L525.68 -53.56Q529.99 -53.56 533.41 -52.3Q536.83 -51.04 539.35 -48.74Q541.87 -46.44 543.52 -43.31Q545.17 -40.18 545.97 -36.45Q546.77 -32.72 546.77 -28.65L546.77 -28.65L546.77 0Z';
export const BRAND_WORDMARK_PRIMARY = wordmarkLetters + BRAND_MARK_PRIMARY;
export const BRAND_WORDMARK_SECONDARY = BRAND_MARK_SECONDARY;

export const BRAND_PALETTE = Object.freeze({ primary: '#39adfd', secondary: '#6be1a3', lightPrimary: '#005b91', lightSecondary: '#008055' });

const svg = (viewBox: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><title>WHOISleuth</title>${body}</svg>\n`;
const pair = (primary: string, secondary: string, primaryPath: string, secondaryPath: string) =>
  `<path fill="${primary}" d="${primaryPath}"/><path fill="${secondary}" d="${secondaryPath}"/>`;
const round = (value: number) => Number(value.toFixed(2));
const colours = (light: boolean) => (light ? [BRAND_PALETTE.lightPrimary, BRAND_PALETTE.lightSecondary] : [BRAND_PALETTE.primary, BRAND_PALETTE.secondary]) as [string, string];

/** The full-detail mark on a transparent background. */
export function brandMarkSvg(light = false): string {
  const [primary, secondary] = colours(light);
  return svg(BRAND_MARK_VIEWBOX, pair(primary, secondary, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY));
}

/** The pixel-grid favicon on its dark tile. */
export function brandFaviconSvg(): string {
  return svg(BRAND_FAVICON_VIEWBOX, `<rect width="16" height="16" rx="3.5" fill="${BRAND_FAVICON_TILE}"/>${pair(BRAND_PALETTE.primary, BRAND_PALETTE.secondary, BRAND_FAVICON_PRIMARY, BRAND_FAVICON_SECONDARY)}`);
}

/** Full-detail mark centred on the dark tile, for 48px-and-larger icons. A square, padded tile suits
 * home-screen icons, where platforms apply their own corner mask. */
export function brandTileSvg(radius = 14, scale = 0.8): string {
  const transform = `translate(32 32) scale(${64 * scale / markFrame}) translate(${-markCentreX} ${-markCentreY})`;
  return svg('0 0 64 64', `<rect width="64" height="64"${radius ? ` rx="${radius}"` : ''} fill="${BRAND_FAVICON_TILE}"/><g transform="${transform}">${pair(BRAND_PALETTE.primary, BRAND_PALETTE.secondary, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY)}</g>`);
}

/** The combined wordmark on a transparent background, with a small margin. */
export function brandLogoSvg(light = false): string {
  const [primary, secondary] = colours(light);
  const pad = 4;
  const viewBox = [-pad, WORDMARK_TOP - pad, WORDMARK_WIDTH + pad * 2, WORDMARK_BOTTOM - WORDMARK_TOP + pad * 2].map(round).join(' ');
  return svg(viewBox, pair(primary, secondary, BRAND_WORDMARK_PRIMARY, BRAND_WORDMARK_SECONDARY));
}
