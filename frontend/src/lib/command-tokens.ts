type Kind = 'space' | 'command' | 'flag' | 'file' | 'value';
export type CommandToken = Readonly<{ text: string; kind: Kind }>;

/** Display hints only. Never parse, execute or reconstruct a command from the colours. */
export function commandTokens(value: string): CommandToken[] {
  // A copied command can include an unusually long user-supplied argument. Keep
  // it intact without generating an unbounded number of presentation elements.
  if (value.length > 16_384) return [{ text: value, kind: 'value' }];
  const segments = value.match(/\s+|\S+/gu) ?? [];
  if (segments.length > 1024) return [{ text: value, kind: 'value' }];
  let verb = false, options = true;
  return segments.map((text): CommandToken => {
    if (/^\s/u.test(text)) return { text, kind: 'space' };
    const word = text.replace(/^['"]|['"]$/gu, '');
    const executable = /^(?:whoisleuth|npm|npx)(?:\.cmd)?$/iu.test(word);
    const flag = options && /^-(?:-|[A-Za-z])/u.test(word);
    if (word === '--') options = false;
    const kind = flag ? 'flag'
      : executable || verb ? 'command'
      : /\.(?:jsonl?|ndjson|csv|txt|zip|md|tgz|pem|crt|html|eml|png|pdf)$/iu.test(word) ? 'file'
      : 'value';
    verb = executable;
    return { text, kind };
  });
}
