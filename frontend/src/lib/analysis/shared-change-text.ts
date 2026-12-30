import {
  sharedChangeRowKey, type SharedChangeDifference, type SharedChangeGroup, type SharedChangeMember, type SharedChangeReview,
} from '../../../../packages/monitoring/shared-change-review.mts';
import { watchlistReviewHref } from '../../../../packages/monitoring/watchlist-context-review.mts';

const list = (labels: readonly string[]) => {
  const names = [...new Set(labels)], shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0] ?? '';
};

/** One line for a group. The count of a shared value never includes the domains that differ. */
export function sharedChangeTitle(group: Pick<SharedChangeGroup, 'kind' | 'fields' | 'sharing' | 'differing'>): string {
  const fields = list(group.fields.map(field => field.label));
  return group.kind === 'values' ? `${fields} changed the same way on ${group.sharing.length.toLocaleString('en-AU')} domains`
    : `${fields} changed on ${group.differing.length.toLocaleString('en-AU')} domains; compare the saved values`;
}

export function sharedDifferenceText({ label, state, before, after }: SharedChangeDifference): string {
  if (state === 'different') return `${label}: ${before} → ${after}`;
  if (state === 'cut') return `${label}: ${before} → ${after} (saved text may be shortened, so it cannot be matched)`;
  if (state === 'unsourced') return `${label}: ${before} → ${after} (publication not recorded)`;
  if (state === 'ambiguous') return `${label}: conflicting entries in this check`;
  if (state === 'current') return `${label}: ${after}; no change recorded`;
  return state === 'missing' ? `${label}: no comparable value in this check` : `${label}: no change recorded; the history does not say whether it was compared`;
}

/** How one domain compares with the group that is open. */
export function sharedMemberText(group: SharedChangeGroup, domain: string): string | null {
  const find = (members: readonly SharedChangeMember[]) => members.find(member => member.domain === domain);
  const member = find(group.sharing) ?? find(group.differing);
  if (!member) return null;
  const relation = group.kind === 'field' ? `Shares the field only. ${member.differences.map(sharedDifferenceText).join('; ')}.`
    : member.differences.length ? `${member.differences.some(item => item.state === 'different') ? 'Differs from the common values.' : 'Common change not established.'} ${member.differences.map(sharedDifferenceText).join('; ')}.` : 'Has the common values.';
  return member.also.length ? `${relation} Also changed in this check: ${list(member.also)}.` : relation;
}

/** Where one waiting domain can be compared with the others that share its values, or null when no other domain does. */
export function sharedChangeLink(review: SharedChangeReview, name: string, row: Readonly<{ domain: string; brandProfileId: string | null }>): { label: string; href: string } | null {
  const key = sharedChangeRowKey(row);
  const group = review.groups.find(item => item.kind === 'values' && item.waiting.has(key) && item.sharing.some(member => member.domain === row.domain));
  if (!group) return null;
  const others = group.sharing.length - 1;
  return { label: `Same change on ${others.toLocaleString('en-AU')} other ${others === 1 ? 'domain' : 'domains'}`, href: `${watchlistReviewHref(name)}&shared=${group.id}` };
}
