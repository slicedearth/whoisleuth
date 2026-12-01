import { SaxesParser } from 'saxes';
import { sha256ArtifactBytes } from '../evidence/artifact-integrity.mts';
import { projectIntakeDestination, compareIntakeDestinations } from './link-intake.mts';
import { requestedActionHints } from './requested-action-hints.mts';

export const MAX_SVG_INTAKE_BYTES = 1024 * 1024;
const MAX_LINKS = 100;
const MAX_TEXT = 16_384;
const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const EXCLUDED_CONTAINERS = new Set(['script', 'style', 'foreignObject', 'defs', 'symbol', 'clipPath', 'mask', 'marker', 'pattern', 'filter', 'metadata', 'title', 'desc']);
const DYNAMIC_ELEMENTS = new Set(['script', 'foreignObject', 'animate', 'animateMotion', 'animateTransform', 'set']);

type Destination = ReturnType<typeof projectIntakeDestination>;
type Anchor = { destination: Destination; text: string; labelCapped: boolean };
type Frame = { excluded: boolean; text: boolean; anchor: Anchor | null };

/** Inert declarations only. No DOM, renderer, URI resolution, reference expansion or execution. */
export async function inspectSelectedSvg(bytes: Uint8Array) {
  if (!bytes.byteLength || bytes.byteLength > MAX_SVG_INTAKE_BYTES) throw new RangeError('Select a non-empty SVG of at most 1 MiB.');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const parser = new SaxesParser({ xmlns: true });
  const frames: Frame[] = [], anchors: Anchor[] = [];
  let nodes = 0, omittedLinks = 0, rootSeen = false, dynamicMarkup = false, otherReferences = false, text = '', cappedText = false;
  parser.on('doctype', () => { throw new TypeError('SVG document type declarations are not supported.'); });
  parser.on('error', () => { throw new TypeError('The selected SVG is not well-formed XML.'); });
  parser.on('processinginstruction', () => { otherReferences = true; });
  parser.on('opentag', tag => {
    const attributes = Object.values(tag.attributes);
    if (++nodes > 8_000 || frames.length >= 48 || attributes.length > 48) throw new RangeError('The selected SVG exceeds the structure limit.');
    if (!rootSeen) {
      if (tag.local !== 'svg' || tag.uri !== SVG) throw new TypeError('Select a standalone SVG XML document.');
      rootSeen = true;
    }
    const parent = frames.at(-1);
    const excluded = Boolean(parent?.excluded || tag.uri !== SVG || EXCLUDED_CONTAINERS.has(tag.local));
    const isAnchor = tag.uri === SVG && tag.local === 'a';
    const hrefs = attributes.filter(attr => attr.local === 'href' && (attr.uri === '' || attr.uri === XLINK));
    dynamicMarkup ||= DYNAMIC_ELEMENTS.has(tag.local) || attributes.some(attr => attr.uri === '' && /^on[a-z]/iu.test(attr.local));
    otherReferences ||= tag.local === 'style' || attributes.some(attr => attr.local === 'style') || (!isAnchor && hrefs.length > 0);
    let anchor = parent?.anchor ?? null;
    if (isAnchor) {
      // Do not guess precedence for conflicting attributes or treat structural
      // definitions as clickable, even if the original references them later.
      if (hrefs.length) {
        const value = hrefs[0]!.value;
        const destination = !excluded && !anchor && anchors.length < MAX_LINKS && /^https?:\/\//iu.test(value) && hrefs.every(href => href.value === value)
          ? projectIntakeDestination(value) : null;
        if (destination?.state === 'parsed') { anchor = { destination, text: '', labelCapped: false }; anchors.push(anchor); }
        else { omittedLinks++; anchor = null; }
      } else anchor = null;
    }
    frames.push({ excluded, anchor, text: !excluded && (tag.local === 'text' || parent?.text === true) });
  });
  parser.on('closetag', tag => {
    const frame = frames.pop();
    if (tag.local === 'text' && frame?.text && text.length < MAX_TEXT) text += '\n';
  });
  function collect(value: string) {
    const frame = frames.at(-1);
    if (!frame?.text) return;
    const available = MAX_TEXT - text.length;
    cappedText ||= value.length > available;
    text += value.slice(0, available);
    if (frame.anchor && !frame.anchor.labelCapped) {
      if (frame.anchor.text.length + value.length > 320) { frame.anchor.labelCapped = true; frame.anchor.text = ''; }
      else frame.anchor.text += value;
    }
  }
  parser.on('text', collect);
  parser.on('cdata', collect);
  for (let offset = 0; offset < source.length; offset += 4096) parser.write(source.slice(offset, offset + 4096));
  parser.close();
  if (!rootSeen) throw new TypeError('No SVG root was found.');
  return {
    digestSha256: await sha256ArtifactBytes(bytes),
    links: anchors.map(({ destination, text: label }) => {
      const displayed = projectIntakeDestination(label, true);
      return {
        origin: destination.origin!, hostname: destination.hostname!, displayedHostname: displayed.hostname,
        comparison: compareIntakeDestinations(displayed, destination),
        hasPrivateLocation: destination.hasPrivateLocation,
      };
    }),
    actionHints: requestedActionHints(text), omittedLinks, dynamicMarkup, otherReferences, cappedText,
  } as const;
}
