import { clean, digits } from './language.js';
import { numberToken } from './numbers.js';

// Best of three (SMART_SPLIT_PLAN 2a, decision 2). The browser returns up to three hearings of the same words; prefer
// the one that names the most known people (group members, or khata customers and vendors) and holds a number, so
// "near" loses to "Neha". The browser's first hearing wins every tie, and speech.js sends a different pick to word
// review, so a guess is never saved unseen.
const NUMBER = new RegExp(numberToken, 'iu');
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
const said = (words, name) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, 'u').test(words);

// `people`: one list of names per person, e.g. [['Rahul Sharma', 'Rahul'], ['Neha']]. Names under 3 letters are ignored.
export function hearingScore(text, people) {
  const words = clean(text);
  const named = people.filter(names => names.some(name => { const value = clean(name); return value.length >= 3 && said(words, value); })).length;
  return named * 2 + (NUMBER.test(digits(text)) ? 1 : 0);
}

export function bestHearing(candidates, people) {
  let best = 0, top = -Infinity;
  candidates.forEach((text, index) => { const score = hearingScore(text, people); if (score > top) { top = score; best = index; } });
  return best;
}

// The full name and the first name people usually say ("Rahul" for Rahul Sharma).
export const nameVariants = (name, aliases = []) => [...new Set([name, String(name).trim().split(/\s+/u)[0], ...aliases].filter(Boolean))];
