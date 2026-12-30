export const FILE_USES = ['Read', 'Check', 'Compare', 'Import'] as const;
export type FileUse = typeof FILE_USES[number];

export const FILE_GUIDE: ReadonlyArray<{
  name: string; from: string; actions: Partial<Record<FileUse, string>>; note: string;
}> = [
  {
    name: 'Private Lookup JSON', from: 'CLI lookup with --json --output lookup.json',
    actions: {
      Read: 'CLI view; export a separate copy for replay',
      Check: 'CLI verify-artifact',
      Compare: 'CLI diff with another original; DNS change verification for an earlier domain Lookup',
    },
    note: 'Without --json the saved file is terminal text, whatever its name. Keep this original private. Use export to make a browser replay copy.',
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
  ['CLI launcher', 'b then Enter', 'Build a command preview without running it'],
  ['CLI launcher', 's then Enter', 'Search by task, format or flag'],
  ['CLI launcher', 'q then Enter', 'Exit the launcher'],
  ['CLI browser', '← / → or h / l', 'Move between panels. Tab moves forward.'],
  ['CLI browser', '1–9', 'Select a numbered panel'],
  ['CLI browser', '↑ / ↓ or k / j', 'Scroll one line up or down'],
  ['CLI browser', 'PgUp / PgDn', 'Scroll one page up or down'],
  ['CLI browser', 'Home / End', 'Go to the beginning or end of a panel'],
  ['CLI browser', ':', 'Find a panel or local action. Type to filter, use ↑ / ↓ to choose and Enter to select.'],
  ['CLI browser', '/ then Enter', 'Search the text shown in the evidence panels'],
  ['CLI browser', 'n / N', 'Next or previous search match'],
  ['CLI browser', 'b', 'Switch to the previous position'],
  ['CLI browser', 'f', 'When comparing files, cycle between All, Differences and Unresolved'],
  ['CLI browser', '?', 'Show or close help for this view'],
  ['CLI browser', 'Esc', 'Close local actions or help, or cancel a search'],
  ['CLI browser', 'q', 'Leave the browser outside search or local actions'],
] as const;
