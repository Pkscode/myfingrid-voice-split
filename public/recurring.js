import { canonicalJson, validDate, today } from './domain.js';
import { computeSplit, normalizeSplit } from './split-engine.js';
// Recurring expenses (owner request, 9 December 2026): a group keeps templates such as rent, Wi-Fi or a weekly dinner,
// saved once with name, frequency, start date, participants and split rule (equal by default, or saved percentages or
// shares). On each due date the group shows exactly one draft “Awaiting payment details”, worked out from the template
// and never stored: it doesn't touch balances or any sync. Saying or typing who paid and how much fills the draft, and
// the usual preview and confirmation save it as an ordinary expense whose id is `<template id>-<due date>`, which is
// what marks that date done (and makes a repeated save harmless).
export const FREQUENCIES = ['weekly', 'monthly'];
const MAX_TEMPLATES = 50, MAX_SKIPS = 100, SHOWN = 6;
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
// The k-th monthly date keeps the start's day, or the month's last day when the month is shorter (31 Jan → 28/29 Feb).
function monthly(start, k) {
  const [y, m, d] = start.split('-').map(Number), index = m - 1 + k, year = y + Math.floor(index / 12), month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const occurrenceId = (template, date) => `${template.id}-${date}`;
// Due dates from the template's `since` (its start, or the day it was resumed or edited) up to `until`, newest last.
export function dueDates(template, until = today()) {
  if (template.paused) return [];
  const dates = [];
  for (let k = 0; k < 5000; k++) {
    const date = template.frequency === 'weekly' ? addDays(template.startDate, 7 * k) : monthly(template.startDate, k);
    if (date > until) break;
    if (date >= template.since) dates.push(date);
  }
  return dates;
}
// The next date a draft will appear, after `after` (null while paused).
export function nextDueDate(template, after = today()) {
  if (template.paused) return null;
  return dueDates(template, addDays(after, 400)).find(date => date > after && !template.skips.includes(date)) ?? null;
}
// One waiting draft per due date that has not been posted or skipped (the latest few per template).
export function dueOccurrences(state, until = today()) {
  const posted = new Set(state.expenses.map(e => e.id));
  return (state.recurring ?? []).flatMap(template => {
    const group = state.groups.find(g => g.id === template.groupId);
    return dueDates(template, until).filter(date => !template.skips.includes(date) && !posted.has(occurrenceId(template, date))).slice(-SHOWN).map(date => ({
      key: `${template.id}:${date}`, recurringId: template.id, name: template.name, groupId: template.groupId, dueDate: date,
      // Members were added since the rule was saved: the split is shown for review before saving.
      review: group.members.length !== template.memberCount,
      draft: { groupId: template.groupId, requestId: occurrenceId(template, date), amount: null, description: template.name, paidById: null,
        participants: [...template.participants], date, method: template.split?.method ?? 'equal', ...(template.split ? { split: structuredClone(template.split) } : {}) },
    }));
  });
}
// A recurring split rule works for any total: equal, percentages or shares (fixed amounts can't be reused).
function checkRule(participants, split) {
  if (split == null) return null;
  if (!['percent', 'shares'].includes(split.method)) throw Error('A recurring split can be equal, percentages or shares.');
  const rule = normalizeSplit(split);
  if (canonicalJson(rule.entries.map(e => e.memberId)) !== canonicalJson(participants)) throw Error('The split must cover exactly the chosen people.');
  computeSplit(100_000, rule, participants[0]);
  return rule;
}
export function validateTemplate(template, state) {
  const group = state.groups.find(g => g.id === template?.groupId), ids = new Set(group?.members.map(m => m.id));
  const name = typeof template?.name === 'string' ? template.name.trim() : '';
  if (!group || typeof template.id !== 'string' || !template.id.startsWith('rec-') || !name || name !== template.name || name.length > 60
    || !FREQUENCIES.includes(template.frequency) || !validDate(template.startDate) || !validDate(template.since) || template.since < template.startDate
    || !Array.isArray(template.participants) || !template.participants.length || template.participants.length > 20
    || new Set(template.participants).size !== template.participants.length || !template.participants.every(id => ids.has(id))
    || typeof template.paused !== 'boolean' || !Array.isArray(template.skips) || template.skips.length > MAX_SKIPS || !template.skips.every(validDate)
    || new Set(template.skips).size !== template.skips.length || !Number.isSafeInteger(template.memberCount) || template.memberCount < 2
    || !Number.isSafeInteger(template.version) || template.version < 1
    || ['createdById', 'updatedById'].some(key => key in template && !ids.has(template[key])))
    throw Error('Saved recurring expenses are invalid.');
  if ('split' in template && (template.split == null || canonicalJson(checkRule(template.participants, template.split)) !== canonicalJson(template.split))) throw Error('Saved recurring expenses are invalid.');
  return template;
}
export function validateRecurring(state) {
  if (!('recurring' in state)) return state;
  if (!Array.isArray(state.recurring) || state.recurring.length > MAX_TEMPLATES) throw Error('Saved recurring expenses are invalid.');
  const ids = new Set();
  for (const template of state.recurring) {
    validateTemplate(template, state);
    if (ids.has(template.id)) throw Error('Saved recurring expenses are invalid.');
    ids.add(template.id);
  }
  return state;
}
const changed = (state, requestId, recurring) => validateRecurring({ ...state, revision: state.revision + 1, applied: [...state.applied, requestId], recurring });
function member(state, groupId, actorId) {
  const group = state.groups.find(g => g.id === groupId);
  if (!group) throw Error('Choose a group first.');
  // Only someone in the group may change its recurring expenses (the Adding as member until sign-in lands).
  if (!group.members.some(m => m.id === actorId)) throw Error('Choose who’s adding in this group first.');
  return group;
}
function find(state, id, baseVersion) {
  const template = (state.recurring ?? []).find(t => t.id === id);
  if (!template) throw Error('This recurring expense no longer exists.');
  if (baseVersion !== undefined && template.version !== baseVersion) throw Error('This recurring expense changed. Reload it before editing.');
  return template;
}
const replace = (state, template) => state.recurring.map(t => t.id === template.id ? template : t);

export function commitRecurring(state, { requestId, groupId, name, frequency, startDate, participants, split = null, actorId }) {
  if (state.applied.includes(requestId)) return state;
  const group = member(state, groupId, actorId), rule = checkRule(participants, split);
  const template = { id: `rec-${requestId}`, groupId, name: String(name ?? '').trim(), frequency, startDate, since: startDate, participants: [...participants],
    ...(rule ? { split: rule } : {}), paused: false, skips: [], memberCount: group.members.length, version: 1, createdById: actorId };
  validateTemplate(template, { ...state, recurring: [] });
  return changed(state, requestId, [...(state.recurring ?? []), template]);
}
// Edits apply to occurrences from today on; expenses already saved keep their own split.
export function updateRecurring(state, { requestId, id, baseVersion, name, frequency, participants, split = null, actorId, on = today() }) {
  if (state.applied.includes(requestId)) return state;
  const old = find(state, id, baseVersion), group = member(state, old.groupId, actorId), rule = checkRule(participants, split);
  const { split: _old, ...rest } = old;
  const template = { ...rest, name: String(name ?? '').trim(), frequency, participants: [...participants], ...(rule ? { split: rule } : {}),
    since: on > old.since ? on : old.since, memberCount: group.members.length, version: old.version + 1, updatedById: actorId };
  return changed(state, requestId, replace(state, template));
}
export function skipOccurrence(state, { requestId, id, dueDate, actorId }) {
  if (state.applied.includes(requestId)) return state;
  const old = find(state, id);member(state, old.groupId, actorId);
  if (!dueDates(old).includes(dueDate) || old.skips.includes(dueDate)) throw Error('That date is not waiting for payment details.');
  return changed(state, requestId, replace(state, { ...old, skips: [...old.skips, dueDate].slice(-MAX_SKIPS), version: old.version + 1, updatedById: actorId }));
}
// Pausing hides waiting drafts; resuming starts again from the resume day, so missed dates don't pile up.
export function setPaused(state, { requestId, id, paused, actorId, on = today() }) {
  if (state.applied.includes(requestId)) return state;
  const old = find(state, id);member(state, old.groupId, actorId);
  if (old.paused === paused) return state;
  return changed(state, requestId, replace(state, { ...old, paused, ...(paused ? {} : { since: on > old.since ? on : old.since }), version: old.version + 1, updatedById: actorId }));
}
// Words that name a waiting draft: every word of the template's name appears in them. Punctuation is ignored and a
// one-word name may be said as two (“Wi-Fi”, “wifi” and “wi fi” all match), but never as part of a longer word.
const words = text => String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').split(/\s+/u).filter(Boolean);
export function mentions(text, name) {
  const said = words(text), parts = words(name);
  if (!parts.length) return false;
  return parts.every(part => said.includes(part)) || (parts.length === 1 && said.some((word, i) => word + (said[i + 1] ?? '') === parts[0]));
}
