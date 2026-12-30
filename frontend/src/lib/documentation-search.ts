import MiniSearch from 'minisearch';
import { findCommands, suggestCommand } from './command-search.ts';
import { suggestTerm } from '../../../packages/analysis/command-search.mts';
import { FILE_GUIDE, KEY_GUIDE } from './reading-reference.ts';
import { PUBLIC_CLI_GUIDANCE } from './generated/public-cli-guidance.ts';
import { PUBLIC_CLI_INDEX } from './generated/public-cli-index.ts';
import { PUBLIC_EXAMPLES_INDEX } from './generated/public-examples-index.ts';
import { PUBLIC_METHODOLOGY } from './generated/public-methodology.ts';
import { glossaryTerms, guideFaqs, resourceGuideGoals, resultStates, toolGuides, referenceGuides } from './public-guide.ts';
import { PUBLIC_REFERENCE_DESTINATIONS } from './public-reference-navigation.ts';
import { PUBLIC_RESOURCES } from './public-resources.ts';
import { documentationAnchor } from './documentation-anchors.ts';

export type DocumentationResult = Readonly<{ href: string; title: string; category: string; description: string }>;
/** A guide section with an existing page anchor, or null for the guide's opening summary. */
type DocumentSection = Readonly<{ anchor: string | null; text: string }>;
type SearchDocument = DocumentationResult & { id: string; text: string; sections?: readonly DocumentSection[] };
type IndexedDocument = DocumentationResult & { sections?: readonly DocumentSection[] };

const SNIPPET_LENGTH = 200;
const SNIPPET_LEAD = 60;
// The same separators as the index's default tokenizer, so positions match the terms it matched.
const TOKEN = /[^\n\r\p{Z}\p{P}]+/gu;

function tokens(text: string): { term: string; index: number }[] {
  return [...text.matchAll(TOKEN)].map(match => ({ term: match[0].toLowerCase(), index: match.index }));
}

/** A short plain-text excerpt around the earliest matched term, or the start when only the title matched. */
function snippet(text: string, terms: ReadonlySet<string>): string {
  const first = tokens(text).find(token => terms.has(token.term));
  if (!first || text.length <= SNIPPET_LENGTH && first.index < SNIPPET_LENGTH) {
    return text.length > SNIPPET_LENGTH ? `${text.slice(0, SNIPPET_LENGTH - 1)}…` : text;
  }
  let start = Math.max(0, first.index - SNIPPET_LEAD);
  // Begin at a word boundary so the excerpt does not open mid-word.
  if (start > 0) { const space = text.indexOf(' ', start); start = space !== -1 && space < first.index ? space + 1 : start; }
  const room = SNIPPET_LENGTH - (start > 0 ? 1 : 0);
  const end = Math.min(text.length, start + room - (start + room < text.length ? 1 : 0));
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/** The one anchored section that holds every matched term while no other section holds any; otherwise none. */
function matchedSection(sections: readonly DocumentSection[] | undefined, terms: ReadonlySet<string>): string | null {
  if (!sections?.length || !terms.size) return null;
  const holding = sections.map(section => new Set(tokens(section.text).map(token => token.term).filter(term => terms.has(term))));
  const touched = holding.flatMap((found, index) => found.size ? [index] : []);
  if (touched.length !== 1) return null;
  const only = touched[0]!;
  return holding[only]!.size === terms.size ? sections[only]!.anchor : null;
}

// Built only when search is opened. Every searchable fact comes from content
// already rendered by its page; queries and results remain in memory.
export function documentationSearchDocuments(): SearchDocument[] {
  const documents: IndexedDocument[] = [
    { href:'/resources#files', title:'File compatibility', category:'Documentation', description: FILE_GUIDE.map(row=>[row.name, row.from, ...Object.values(row.actions), row.note].join(' ')).join(' ') },
    { href:'/resources#keys', title:'Keyboard shortcuts', category:'Documentation', description: KEY_GUIDE.flat().join(' ') },
    ...PUBLIC_CLI_GUIDANCE.operationModes.map(mode => ({ href: `/cli#mode-${mode.id}`, title: mode.title, category: 'Ways to run WHOISleuth',
      description: [mode.task, mode.availability, mode.prerequisites, mode.requests, mode.storage, mode.offline].join(' ') })),
    { href: '/cli#local-application', title: 'Install or upgrade the local application', category: 'Documentation',
      description: [...PUBLIC_CLI_GUIDANCE.localArchive.verification, ...PUBLIC_CLI_GUIDANCE.localArchive.upgrade].join(' ') },
    ...PUBLIC_REFERENCE_DESTINATIONS.map(item => ({ href: item.href, title: item.label, category: 'Documentation', description: item.detail })),
    ...PUBLIC_RESOURCES.map(resource => {
      // Each part keeps the anchor of the guide section that renders it.
      const sections: DocumentSection[] = [
        { anchor: null, text: resource.summary.join(' ') },
        { anchor: 'questions', text: resource.questions.join(' ') },
        { anchor: 'steps', text: resource.steps.map(step => `${step.title}. ${step.body}`).join(' ') },
        { anchor: 'evidence', text: resource.evidence.map(item => `${item.source}. ${item.usefulFor}. ${item.limitation}`).join(' ') },
      ];
      return { href: `/resources/${resource.slug}`, title: resource.title, category: 'Evidence guide', description: sections.map(section => section.text).join(' '), sections };
    }),
    ...PUBLIC_CLI_INDEX.commands.map(command => ({ href: `/cli/commands#command-${command.id}`, title: command.id, category: 'CLI command', description: [command.summary, ...command.tasks].join('. ') })),
    ...toolGuides.map(tool => ({ href: `/resources#tool-${tool.id}`, title: tool.name, category: 'Tool guide', description: `${tool.useWhen} ${tool.input} ${tool.result} ${tool.next}` })),
    ...referenceGuides.map(tool => ({ href: `/resources#reference-${tool.id}`, title: tool.name, category: 'Reference', description: `${tool.useWhen} ${tool.input} ${tool.result} ${tool.next}` })),
    ...resourceGuideGoals.map(goal => ({ href: `/resources#${goal.id}`, title: goal.title, category: 'Task', description: `${goal.summary} ${goal.requirements}` })),
    ...glossaryTerms.map(item => ({ href: `/resources#term-${documentationAnchor(item.term)}`, title: item.term, category: 'Glossary', description: item.definition })),
    ...resultStates.map(item => ({ href: `/resources#state-${documentationAnchor(item.term)}`, title: item.term, category: 'Evidence state', description: item.definition })),
    ...guideFaqs.map(item => ({ href: `/resources#question-${documentationAnchor(item.question)}`, title: item.question, category: 'Question', description: item.answer })),
    ...PUBLIC_METHODOLOGY.topics.map(item => ({ href: `/methodology#method-${item.id}`, title: item.title, category: 'Methodology', description: item.summary })),
    ...PUBLIC_EXAMPLES_INDEX.examples.map(item => ({ href: `/examples#example-${item.id}`, title: item.title, category: item.direction === 'input' ? 'Example input' : 'Example output', description: `${item.command}. ${item.summary}` })),
  ];
  // The directory and a full guide may share a destination. Retain the richer
  // content once, rather than showing duplicate search results.
  return [...new Map(documents.map(item => [item.href, item])).values()].map(item => ({ ...item, id: item.href, text: `${item.title} ${item.description}` }));
}

export function suggestDocumentation(query: string): string | null {
  return suggestCommand(query) ?? suggestTerm(query, glossaryTerms.map(term => term.term));
}

export function createDocumentationSearch() {
  const documents = documentationSearchDocuments();
  const byId = new Map(documents.map(document => [document.id, document]));
  const index = new MiniSearch<SearchDocument>({ fields: ['title', 'text'], searchOptions: { boost: { title: 3 }, prefix: true, combineWith: 'AND' } });
  index.addAll(documents);
  // A guided task answers an everyday question before a single command or term does.
  const boostDocument = (id: string) => byId.get(id)?.category === 'Task' ? 4 : 1;
  return (query: string): DocumentationResult[] => {
    const bounded = query.slice(0, 256).trim();
    if (!bounded) return [];
    // Punctuation tokenisation loses the distinction between flags and ordinary words.
    // A flag search is limited by the command list, even for options common to every command.
    const flags = bounded.split(/\s+/u).some(word => word.startsWith('--'));
    const results = flags ? [] : index.search(bounded, { boostDocument }).slice(0, 12).flatMap(result => {
      const document = byId.get(String(result.id));
      if (!document) return [];
      const terms = new Set(result.terms.map(term => term.toLowerCase()));
      const anchor = matchedSection(document.sections, terms);
      return [{ href: anchor ? `${document.href}#${anchor}` : document.href, title: document.title, category: document.category,
        description: snippet(document.description, terms) }];
    });
    if (results.length) return results;
    return findCommands(bounded).slice(0, flags ? PUBLIC_CLI_INDEX.commandCount : 12).map(command => ({
      href: `/cli/commands#command-${command.id}${flags ? '--inputs' : ''}`,
      title: command.id, category: 'CLI command', description: command.summary,
    }));
  };
}
