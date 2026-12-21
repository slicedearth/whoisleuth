import { parseBoundedJson } from '../bounded-json.ts';
import { PUBLIC_TERMINAL_DEMO } from '../generated/public-terminal-demo.ts';

type Panel = (typeof PUBLIC_TERMINAL_DEMO.panels)[number];

// Map fields, not values. Only the generated saved Lookup supplies the data.
// The Mail panel's unavailable summary is not an equivalent of a DNS MX row.
const fields = [
  { panel: 'target', column: 'Query', label: 'Lookup target', path: ['query'] },
  { panel: 'key-facts', column: 'Registrar', label: 'Registry RDAP · Registrar', path: ['rdap', 'parsed', 'registrar', 'name'] },
  { panel: 'registration', column: 'WHOIS', label: 'WHOIS · Collection status', path: ['diagnostics', 'whois', 'status'] },
  { panel: 'dns', column: 'A', label: 'DNS · IPv4 address (A)', path: ['availability', 'dns', 'records', 'a', '0'] },
  { panel: 'collection', column: 'Generated', label: 'Report generated at', path: ['generatedAt'] },
] as const satisfies readonly { panel: Panel['id']; column: string; label: string; path: readonly string[] }[];

/** Fail closed on changed fields or a stale renderer, without substituting a
 * different occurrence from another part of the report. */
export function publicTerminalFields(content: string) {
  const saved = parseBoundedJson(content, { label: 'Fictional Lookup', maximumBytes: 16_384 });
  return fields.map(field => {
    let value: unknown = saved;
    for (const key of field.path) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return null;
      value = (value as Record<string, unknown>)[key];
    }
    if (typeof value !== 'string' || !value.length || value.length > 128) return null;
    const panel = PUBLIC_TERMINAL_DEMO.panels.find(item => item.id === field.panel);
    const line = panel?.wide.split('\n').find(text => text.startsWith(field.column + ' '));
    const displayed = line?.slice(field.column.length).trimStart().split(' (')[0];
    if (!line || displayed?.toLowerCase() !== value.toLowerCase()) return null;
    const path = field.path.map(key => key === '0' ? '[0]' : '.' + key).join('').slice(1);
    return { panel: field.panel, label: field.label, value, line, path };
  });
}
