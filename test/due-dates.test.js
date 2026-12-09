import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, daysBetween, monthEnd, nextDayOfMonth, parseDue, resolveDue, dueState } from '../public/khata/due-dates.js';

const due = (text, on = '2026-12-08') => { const found = parseDue(text); return found && resolveDue(found, on); };

test('the plan’s due phrases become dates in India time', () => {
  assert.deepEqual(parseDue('Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due'), { phraseText: '15 din baad', kind: 'relative_days', n: 15 });
  assert.equal(due('Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due'), '2026-12-23');
  assert.equal(due('agle hafte tak dega'), '2026-12-15');
  assert.equal(due('mahine ke end tak'), '2026-12-31');
  assert.equal(due('agle mahine ke end tak'), '2027-01-31');
  assert.equal(due('5 tareekh ko dega'), '2027-01-05');
  assert.equal(due('25 tareekh tak'), '2026-12-25');
  assert.equal(due('kal tak'), '2026-12-09');
  assert.equal(due('parso tak'), '2026-12-10');
});

test('Hindi, Hinglish and English forms, with number words', () => {
  assert.equal(due('pandrah din mein'), '2026-12-23');
  assert.equal(due('15 din mai dega'), '2026-12-23');
  assert.equal(due('२० दिन बाद'), '2026-12-28');
  assert.equal(due('अगले हफ्ते'), '2026-12-15');
  assert.equal(due('in 2 weeks'), '2026-12-22');
  assert.equal(due('do mahine baad'), '2027-02-08');
  assert.equal(due('by the 5th'), '2027-01-05');
  assert.equal(due('end of the month'), '2026-12-31');
  assert.equal(due('due 23 Dec'), '2026-12-23');
  assert.equal(due('Dec 5 tak'), '2027-12-05'); // already past this year
  assert.equal(due('23/12 tak'), '2026-12-23');
  assert.equal(due('23 December 2027 tak'), '2027-12-23');
});

test('festivals and unclear phrases become a question, not a guess', () => {
  assert.deepEqual(parseDue('Diwali tak dega'), { phraseText: 'Diwali tak', kind: null, n: null, ask: 'festival' });
  assert.equal(parseDue('Holi se pehle').ask, 'festival');
  assert.equal(parseDue('kuch din baad'), null);
  assert.equal(parseDue('15,000 ka maal'), null);
  assert.equal(parseDue('31 feb'), null);
  assert.equal(parseDue('15 mai dega'), null); // “mai” is “in”, not May
  assert.equal(resolveDue({ kind: 'relative_days', n: 0 }, '2026-12-08'), null);
  assert.equal(resolveDue({ kind: 'relative_days', n: 400 }, '2026-12-08'), null);
  assert.equal(resolveDue({ kind: 'day_of_month', n: 32 }, '2026-12-08'), null);
  assert.equal(resolveDue({ kind: 'absolute', phraseText: '31 June' }, '2026-12-08'), null);
  assert.equal(resolveDue(null, '2026-12-08'), null);
});

test('calendar edges: month ends, leap years and years', () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(monthEnd('2028-02-10'), '2028-02-29');
  assert.equal(nextDayOfMonth('2027-01-31', 31), '2027-02-28');
  assert.equal(nextDayOfMonth('2026-12-31', 5), '2027-01-05');
  assert.equal(addDays('2026-12-25', 15), '2027-01-09');
  assert.equal(daysBetween('2026-12-08', '2026-12-01'), -7);
  assert.throws(() => addDays('2026-02-30', 1));
});

test('due state from a given day', () => {
  assert.deepEqual(dueState('2026-12-01', '2026-12-08'), { days: -7, state: 'overdue' });
  assert.deepEqual(dueState('2026-12-08', '2026-12-08'), { days: 0, state: 'today' });
  assert.deepEqual(dueState('2026-12-15', '2026-12-08'), { days: 7, state: 'soon' });
  assert.deepEqual(dueState('2026-12-16', '2026-12-08'), { days: 8, state: 'later' });
});
