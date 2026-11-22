/** Dependency-neutral vector geometry for the interface and downloadable assets. */
// The mark is an octagonal lens split on its diagonal into two separately coloured halves, echoing
// separately attributed evidence, with a detached handle. All parts are fills so no stroke maths
// depends on the renderer.
export const BRAND_MARK_VIEWBOX = '0 0 64 64';
export const BRAND_MARK_PRIMARY = 'M39.54 42.79L34.53 47.8L15.77 47.8L2.5 34.53L2.5 15.77L7.51 10.76L13.38 16.63L10.8 19.21L10.8 31.09L19.21 39.5L31.09 39.5L33.67 36.92ZM41.06 47.78L47.78 41.06L61.51 54.79L54.79 61.51Z';
export const BRAND_MARK_SECONDARY = 'M10.76 7.51L15.77 2.5L34.53 2.5L47.8 15.77L47.8 34.53L42.79 39.54L36.92 33.67L39.5 31.09L39.5 19.21L31.09 10.8L19.21 10.8L16.63 13.38Z';
const MARK_LENS_TOP = 2.50;
const MARK_LENS_BOTTOM = 47.80;
const MARK_HANDLE_EXTENT = 61.51;

// Browser-tab and search-result icon: the same mark redrawn on a 16-unit grid so its straight
// edges land on whole pixels at 16, 32 and 48px, on a dark tile that stays legible on any surface.
export const BRAND_FAVICON_VIEWBOX = '0 0 16 16';
export const BRAND_FAVICON_PRIMARY = 'M8 12L5 12L2 9L2 5L5 2L5 5L4 6L4 8L6 10L8 10ZM12.5 11L14.75 13.25L13.25 14.75L11 12.5Z';
export const BRAND_FAVICON_SECONDARY = 'M6 2L9 2L12 5L12 9L9 12L9 9L10 8L10 6L8 4L6 4Z';
export const BRAND_FAVICON_TILE = '#111317';

// Letterforms are outlined from IBM Plex Mono SemiBold (SIL Open Font License 1.1) at 100 units
// with -3 tracking; the split octagonal O is original and repeats the mark. Outlines keep the
// wordmark independent of installed fonts. Baseline is y=0.
const WORDMARK_WIDTH = 573;
const WORDMARK_CAP = 69.8;
const WORDMARK_ASCENT = 74;
const WORDMARK_DESCENT = 1.2;
export const BRAND_WORDMARK_VIEWBOX = `0 ${-WORDMARK_ASCENT} ${WORDMARK_WIDTH} ${WORDMARK_ASCENT + WORDMARK_DESCENT}`;
export const BRAND_WORDMARK_PRIMARY = 'M6.5 0 1.8 -69.8H13.1L15.3 -29.6L16.2 -13H17.1L24.1 -53.7H36.3L43.3 -13H44.2L45.1 -29.6L47.3 -69.8H58.2L53.5 0H36.6L30.4 -39.5H29.6L23.4 0ZM97.2 -30H76.8V0H63.7V-69.8H76.8V-40.8H97.2V-69.8H110.3V0H97.2ZM163.7 -10.4L170 -16.8L170 -53L153.2 -69.8L134.8 -69.8L128.4 -63.5L138.4 -55.9L141.1 -58.6L146.9 -58.6L156.4 -49.1L156.4 -20.7L153.7 -18ZM124.3 -59.4L118 -53L118 -16.8L134.8 0L153.2 0L159.6 -6.3L149.6 -13.9L146.9 -11.2L141.1 -11.2L131.6 -20.7L131.6 -49.1L134.3 -51.8ZM178.8 0V-9.8H194.5V-60H178.8V-69.8H223.2V-60H207.5V-9.8H223.2V0ZM257.2 1.2Q248.2 1.2 241.8 -1.9Q235.5 -5 231.5 -10.1L239.4 -18.3Q243.3 -13.8 247.8 -11.7Q252.4 -9.5 257.6 -9.5Q263.6 -9.5 266.8 -12.2Q270 -14.9 270 -20Q270 -24.2 267.6 -26.4Q265.2 -28.5 259.5 -29.4L252.1 -30.6Q242.4 -32.3 238.3 -37.6Q234.2 -43 234.2 -50.3Q234.2 -60.3 240.7 -65.7Q247.2 -71 258.7 -71Q266.9 -71 272.9 -68.4Q278.8 -65.8 282.4 -61.3L274.7 -53.1Q271.9 -56.4 268 -58.4Q264.1 -60.3 258.8 -60.3Q247.4 -60.3 247.4 -50.9Q247.4 -46.9 249.8 -44.8Q252.2 -42.7 258 -41.7L265.3 -40.4Q274.4 -38.7 278.8 -33.7Q283.2 -28.7 283.2 -20.9Q283.2 -16 281.5 -11.9Q279.8 -7.9 276.5 -5Q273.2 -2 268.4 -0.4Q263.5 1.2 257.2 1.2Z';
export const BRAND_WORDMARK_SECONDARY = 'M292.2 -10.1H308.6V-63.9H292.2V-74H321.4V-10.1H337.9V0H292.2ZM373.2 1.2Q367 1.2 362.2 -0.7Q357.4 -2.6 354.1 -6.1Q350.9 -9.6 349.2 -14.6Q347.5 -19.5 347.5 -25.7Q347.5 -32 349.2 -37Q351 -42 354.2 -45.5Q357.4 -49 361.9 -50.9Q366.5 -52.8 372.2 -52.8Q377.8 -52.8 382.3 -51Q386.8 -49.1 389.9 -45.7Q393.1 -42.3 394.8 -37.5Q396.5 -32.7 396.5 -26.9V-22.7H360.3V-21.4Q360.3 -15.8 363.8 -12.3Q367.3 -8.9 373.6 -8.9Q378.4 -8.9 381.9 -10.8Q385.3 -12.8 387.6 -16L394.9 -8.7Q392.1 -4.6 386.8 -1.7Q381.4 1.2 373.2 1.2ZM372.3 -43.4Q366.9 -43.4 363.6 -40Q360.3 -36.6 360.3 -31V-30.3H383.7V-31.2Q383.7 -36.8 380.6 -40.1Q377.6 -43.4 372.3 -43.4ZM438.7 -9.1H438.2Q436.5 -4.9 432.9 -1.9Q429.4 1.2 423.1 1.2Q415.5 1.2 410.8 -3.9Q406 -8.9 406 -18.3V-51.6H418.8V-20.1Q418.8 -8.9 428.5 -8.9Q430.4 -8.9 432.2 -9.4Q434.1 -9.9 435.6 -10.9Q437 -12 437.9 -13.5Q438.7 -15 438.7 -17.1V-51.6H451.5V0H438.7ZM489.5 0Q482.1 0 478.6 -3.9Q475.1 -7.8 475.1 -14V-41.5H460.1V-51.6H470.3Q473.4 -51.6 474.7 -52.9Q476 -54.1 476 -57.3V-69.8H487.9V-51.6H508.9V-41.5H487.9V-10.1H508.9V0ZM520.5 -74H533.3V-42.5H533.8Q535.5 -46.7 539 -49.8Q542.6 -52.8 548.9 -52.8Q556.5 -52.8 561.2 -47.8Q566 -42.7 566 -33.3V0H553.2V-31.5Q553.2 -42.7 543.5 -42.7Q541.5 -42.7 539.7 -42.2Q537.9 -41.7 536.5 -40.6Q535 -39.6 534.1 -38.1Q533.3 -36.6 533.3 -34.5V0H520.5Z';

export const BRAND_PALETTE = Object.freeze({ primary: '#39adfd', secondary: '#6be1a3', lightPrimary: '#005b91', lightSecondary: '#006b49' });

const svg = (viewBox: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"><title>WHOISleuth</title>${body}</svg>\n`;
const pair = (primary: string, secondary: string, primaryPath: string, secondaryPath: string) =>
  `<path fill="${primary}" d="${primaryPath}"/><path fill="${secondary}" d="${secondaryPath}"/>`;
const round = (value: number) => Number(value.toFixed(2));

/** The full-detail mark on a transparent background. */
export function brandMarkSvg(light = false): string {
  const [primary, secondary] = light ? [BRAND_PALETTE.lightPrimary, BRAND_PALETTE.lightSecondary] : [BRAND_PALETTE.primary, BRAND_PALETTE.secondary];
  return svg(BRAND_MARK_VIEWBOX, pair(primary, secondary, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY));
}

/** The pixel-grid favicon on its dark tile. */
export function brandFaviconSvg(): string {
  return svg(BRAND_FAVICON_VIEWBOX, `<rect width="16" height="16" rx="3.5" fill="${BRAND_FAVICON_TILE}"/>${pair(BRAND_PALETTE.primary, BRAND_PALETTE.secondary, BRAND_FAVICON_PRIMARY, BRAND_FAVICON_SECONDARY)}`);
}

/** Full-detail mark on the dark tile, for 48px-and-larger icons. A square,
 * padded tile suits home-screen icons, where platforms apply their own corner mask. */
export function brandTileSvg(radius = 14, scale = 0.8): string {
  const offset = round((64 - (MARK_HANDLE_EXTENT - MARK_LENS_TOP) * scale) / 2 - MARK_LENS_TOP * scale);
  return svg(BRAND_MARK_VIEWBOX, `<rect width="64" height="64"${radius ? ` rx="${radius}"` : ''} fill="${BRAND_FAVICON_TILE}"/><g transform="translate(${offset} ${offset}) scale(${scale})">${pair(BRAND_PALETTE.primary, BRAND_PALETTE.secondary, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY)}</g>`);
}

/** Horizontal lockup: the lens spans the cap height and the handle drops below the baseline. */
export function brandLogoSvg(light = false): string {
  const [primary, secondary] = light ? [BRAND_PALETTE.lightPrimary, BRAND_PALETTE.lightSecondary] : [BRAND_PALETTE.primary, BRAND_PALETTE.secondary];
  const scale = WORDMARK_CAP / (MARK_LENS_BOTTOM - MARK_LENS_TOP);
  const handleDepth = (MARK_HANDLE_EXTENT - MARK_LENS_TOP) * scale - WORDMARK_CAP;
  const textX = (MARK_HANDLE_EXTENT - MARK_LENS_TOP) * scale + 0.16 * WORDMARK_CAP;
  const pad = 4, top = -WORDMARK_ASCENT - pad;
  const viewBox = [-pad, top, textX + WORDMARK_WIDTH + pad * 2, handleDepth + pad - top].map(round).join(' ');
  const mark = `<g transform="translate(${round(-MARK_LENS_TOP * scale)} ${round(-WORDMARK_CAP - MARK_LENS_TOP * scale)}) scale(${round(scale * 1e4) / 1e4})">${pair(primary, secondary, BRAND_MARK_PRIMARY, BRAND_MARK_SECONDARY)}</g>`;
  return svg(viewBox, `${mark}<g transform="translate(${round(textX)} 0)">${pair(primary, secondary, BRAND_WORDMARK_PRIMARY, BRAND_WORDMARK_SECONDARY)}</g>`);
}
