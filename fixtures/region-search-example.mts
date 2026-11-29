import { encode } from 'fast-png';

const artwork = [
  '14033010', '01341023', '32100211', '22314400',
  '40013114', '01032132', '34211003', '13100142',
];
const colours = [[235, 227, 206], [13, 51, 94], [220, 95, 62], [44, 154, 99], [96, 37, 147]];

export function regionSearchPixels(width: number, height: number, panels: readonly { x: number; y: number; edge: number }[] = []) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) pixels.set([245, 247, 249, 255], offset);
  for (const { x, y, edge } of panels) for (let dy = 0; dy < edge; dy++) for (let dx = 0; dx < edge; dx++) {
    const row = artwork[Math.floor(dy * artwork.length / edge)]!;
    pixels.set([...colours[Number(row[Math.floor(dx * row.length / edge)])]!, 255], ((y + dy) * width + x + dx) * 4);
  }
  return { width, height, pixels };
}
export function regionSearchPng(...args: Parameters<typeof regionSearchPixels>) {
  const { pixels, width, height } = regionSearchPixels(...args);
  return encode({ width, height, data: new Uint8Array(pixels.buffer), channels: 4 });
}
