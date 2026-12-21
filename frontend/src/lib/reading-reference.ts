export const FILE_USES = ['Read', 'Check', 'Compare', 'Import'] as const;
export type FileUse = typeof FILE_USES[number];

export const FILE_GUIDE: ReadonlyArray<{
  name: string; from: string; actions: Partial<Record<FileUse, string>>; note: string;
}> = [
  {
    name: 'Private Lookup JSON', from: 'CLI lookup with --output',
    actions: {
      Read: 'CLI view; export a separate copy for replay',
      Check: 'CLI verify-artifact',
      Compare: 'CLI diff with another original; DNS change verification for an earlier domain Lookup',
    },
    note: 'Keep this original private. Use export to make a browser replay copy.',
  },
  {
    name: 'Lookup evidence JSON', from: 'Lookup → Export evidence JSON, or CLI export',
    actions: {
      Read: 'Replay in Lookup or CLI view',
      Check: 'CLI verify-artifact',
      Compare: 'Replay or CLI diff with a second evidence file for the same target',
    },
    note: 'Replay does not recheck the domain or import a Case.',
  },
  {
    name: 'Case JSON', from: 'Cases → Export',
    actions: { Read: 'Saved file review or CLI case show', Compare: 'CLI case compare with a second Case export', Import: 'Cases → review the merge before saving' },
    note: 'A Case record can refer to private originals that are not in the file.',
  },
  {
    name: 'Evidence package ZIP', from: 'A packaged Case handoff',
    actions: { Read: 'Recipient review', Check: 'CLI verify-artifact --package, with --pick-claim for a selected observation' },
    note: 'Package integrity and the evidence for a claim are separate checks.',
  },
  {
    name: 'Workspace backup', from: 'Dashboard → Storage and backup',
    actions: { Read: 'Dashboard or CLI inspect-archive', Check: 'Check the selected original files against the backup', Import: 'Preview and confirm selected sections on Dashboard' },
    note: 'A backup is not a portable Lookup. Check which original file bodies are available.',
  },
  {
    name: 'Markdown report or brief', from: 'Lookup → Download report or Download brief',
    actions: { Read: 'Text editor or Markdown viewer' },
    note: 'For people to read, not for importing. Review the contents before sharing.',
  },
];

export const KEY_GUIDE = [
  ['Console', 'Ctrl+K or ⌘+K', 'Open or close the command palette'],
  ['Palette', '↑ / ↓', 'Choose a destination while searching pages'],
  ['Palette', 'Home / End', 'First or last search result'],
  ['Palette', 'Enter', 'Open the selected page'],
  ['Palette', 'Esc', 'Return to the previous control'],
  ['Queues', 'P', 'Preview evidence when Inspect is focused'],
  ['Queues', 'Esc', 'Return to the queue outside editing controls'],
  ['CLI launcher', '↑ / ↓ then Enter', 'Choose a command, or type to narrow the list'],
  ['CLI launcher', 'b', 'Build a command preview without running it'],
  ['CLI browser', '← / →', 'Change panel'],
  ['CLI browser', '/ then Enter', 'Search the open evidence'],
  ['CLI browser', 'f', 'Cycle the filter when comparing two files'],
  ['CLI browser', '?', 'Show help for this view'],
  ['CLI browser', 'q', 'Leave the browser'],
] as const;
