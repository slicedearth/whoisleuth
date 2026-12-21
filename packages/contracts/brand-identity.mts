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
// Manrope SemiBold and "leuth" from Manrope Light (SIL Open Font License 1.1). The suffix has
// heavier stems so it remains readable at small sizes. The l and h stop at
// cap height. The 10.02-unit spacing is measured against the lens, not its descending handle.
// Primary: the letters and the glint; secondary: the lens body and the handle.
const WORDMARK_TOP = -71.21;
const WORDMARK_BOTTOM = markBottom;
const WORDMARK_WIDTH = 546.77;
export const BRAND_WORDMARK_CAP_HEIGHT = 69.8;
export const BRAND_WORDMARK_VIEWBOX = `0 ${WORDMARK_TOP} ${WORDMARK_WIDTH} ${WORDMARK_BOTTOM - WORDMARK_TOP}`;
/** The wordmark's extent in outline units: its width, its top (above the baseline) and the bottom of the handle. */
export const BRAND_WORDMARK_METRICS = Object.freeze({ width: WORDMARK_WIDTH, top: WORDMARK_TOP, bottom: WORDMARK_BOTTOM });
const wordmarkLetters = 'M30.34 0L20.26 0L0 -69.8L10.61 -69.8L25.3 -17.01L39.99 -69.75L50.65 -69.8L65.34 -17.01L80.03 -69.8L90.69 -69.8L70.38 0L60.3 0L45.32 -52.2L30.34 0ZM110.844 0L100.714 0L100.714 -69.8L110.844 -69.8L110.844 -39.7L145.744 -39.7L145.744 -69.8L155.924 -69.8L155.924 0L145.744 0L145.744 -30.15L110.844 -30.15L110.844 0ZM255.901 0L245.771 0L245.771 -69.8L255.901 -69.8L255.901 0ZM294.474 1.45L294.474 1.45Q286.964 1.45 280.924 -1.14Q274.894 -3.73 270.984 -8.55Q267.084 -13.38 265.924 -20.02L265.924 -20.02L276.494 -21.62Q278.084 -15.22 283.174 -11.66Q288.264 -8.1 295.054 -8.1L295.054 -8.1Q299.274 -8.1 302.814 -9.43Q306.344 -10.76 308.504 -13.26Q310.664 -15.75 310.664 -19.24L310.664 -19.24Q310.664 -21.13 310.004 -22.59Q309.354 -24.04 308.214 -25.13Q307.074 -26.22 305.454 -27.02Q303.824 -27.82 301.884 -28.4L301.884 -28.4L284.004 -33.69Q281.384 -34.46 278.674 -35.7Q275.954 -36.94 273.704 -38.95Q271.444 -40.96 270.044 -43.94Q268.634 -46.92 268.634 -51.19L268.634 -51.19Q268.634 -57.63 271.954 -62.12Q275.274 -66.6 280.944 -68.9Q286.624 -71.21 293.644 -71.21L293.644 -71.21Q300.724 -71.11 306.324 -68.68Q311.924 -66.26 315.634 -61.73Q319.334 -57.2 320.744 -50.75L320.744 -50.75L309.884 -48.91Q309.164 -52.83 306.784 -55.67Q304.414 -58.51 300.964 -60.03Q297.524 -61.56 293.504 -61.61L293.504 -61.61Q289.624 -61.7 286.404 -60.44Q283.174 -59.18 281.264 -56.91Q279.354 -54.63 279.354 -51.67L279.354 -51.67Q279.354 -48.76 281.044 -46.97Q282.744 -45.18 285.234 -44.13Q287.734 -43.09 290.204 -42.41L290.204 -42.41L303.104 -38.78Q305.524 -38.1 308.604 -36.96Q311.684 -35.82 314.564 -33.78Q317.444 -31.75 319.334 -28.38Q321.234 -25.01 321.234 -19.92L321.234 -19.92Q321.234 -14.64 319.094 -10.64Q316.964 -6.64 313.254 -3.95Q309.544 -1.26 304.704 0.1Q299.854 1.45 294.474 1.45Z'
  + 'M338.468 0L331.258 0L331.258 -69.8L338.468 -69.8Z'
  + 'M372.20 1.45Q361.03 1.45 354.77 -5.92Q348.492 -13.23 348.492 -26.08Q348.492 -39.2 354.55 -46.5Q360.75 -53.8 372.1 -53.8Q383.37 -53.8 389.61 -46.23Q396.15 -38.55 395.94 -23.78L356.07 -23.78Q356.69 -14.8 360.82 -10.18Q364.96 -5.54 372.2 -5.54Q382.65 -5.54 388.1 -15.61L394.69 -12.78Q391.17 -5.95 385.46 -2.25Q379.75 1.45 372.2 1.45ZM356.13 -30.46L388.35 -30.46Q386.27 -46.96 372.2 -46.96Q357.72 -46.96 356.13 -30.46Z'
  + 'M426.543 1.21Q416.703 1.21 411.333 -5.58Q405.963 -12.16 405.963 -23.7L405.963 -52.35L413.163 -52.35L413.163 -25.11Q413.163 -5.82 427.323 -5.82Q434.333 -5.82 438.063 -10.71Q441.953 -15.65 441.953 -24.09L441.953 -52.35L449.163 -52.35L449.163 0L442.513 0L442.513 -6.54Q436.983 1.21 426.543 1.21Z'
  + 'M492.776 -6.56L492.776 0Q485.556 1.36 480.546 0.17Q475.536 -1.02 472.736 -4.66Q470.096 -8.16 470.096 -17.98L470.096 -45.66L459.186 -45.66L459.186 -52.35L470.096 -52.35L470.096 -66.89L477.306 -66.89L477.306 -52.35L492.776 -52.35L492.776 -45.66L477.306 -45.66L477.306 -18.27Q477.306 -12.6 478.416 -10.27Q481.006 -4.48 492.776 -6.56Z'
  + 'M546.77 0L539.56 0L539.56 -27.24Q539.56 -46.53 525.4 -46.53Q518.39 -46.53 514.66 -41.64Q510.01 -36.36 510.01 -28.26L510.01 0L502.8 0L502.8 -69.8L510.01 -69.8L510.01 -45.86Q515.4 -53.56 525.68 -53.56Q535.52 -53.56 541.15 -46.77Q546.77 -40.19 546.77 -28.65Z';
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
