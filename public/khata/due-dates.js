import { validDate } from '../domain.js';
import { parseMoney } from '../numbers.js';

// Due dates are calendar dates (YYYY-MM-DD) in India time. The app, never the AI, turns a phrase into a date.
const DAY = 86_400_000;
const time = date => Date.parse(`${date}T00:00:00Z`);
const iso = ms => new Date(ms).toISOString().slice(0, 10);
const daysIn = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate(); // month is 0-based
const make = (year, month, day) => iso(Date.UTC(year, month, day));
function parts(date) {
  if (!validDate(date)) throw new Error('Choose a valid date from 2000–2099.');
  const [year, month, day] = date.split('-').map(Number);
  return { year, month: month - 1, day };
}

export function addDays(date, n) {
  parts(date);
  if (!Number.isSafeInteger(n)) throw new Error('Invalid number of days.');
  return iso(time(date) + n * DAY);
}
export function daysBetween(from, to) { parts(from); parts(to); return Math.round((time(to) - time(from)) / DAY); }
export function monthEnd(date, monthsAhead = 0) {
  const { year, month } = parts(date), first = new Date(Date.UTC(year, month + monthsAhead, 1));
  return make(first.getUTCFullYear(), first.getUTCMonth(), daysIn(first.getUTCFullYear(), first.getUTCMonth()));
}
// Same day n months later; a day the month lacks becomes its last day (31 Jan + 1 month = 28 or 29 Feb).
export function addMonths(date, n) {
  const { year, month, day } = parts(date), first = new Date(Date.UTC(year, month + n, 1));
  const y = first.getUTCFullYear(), m = first.getUTCMonth();
  return make(y, m, Math.min(day, daysIn(y, m)));
}
// “5 tareekh”: the next 5th after the given date. A day the month lacks becomes its last day.
export function nextDayOfMonth(date, dayOfMonth) {
  const { year, month } = parts(date);
  for (const offset of [0, 1, 2]) {
    const first = new Date(Date.UTC(year, month + offset, 1)), y = first.getUTCFullYear(), m = first.getUTCMonth();
    const candidate = make(y, m, Math.min(dayOfMonth, daysIn(y, m)));
    if (candidate > date) return candidate;
  }
  return null;
}

// English and spoken-Hindi month names, in calendar order. “Mai” is left out: in Hinglish it usually means “in”.
const MONTH_NAMES = ['jan(?:uary)?|janvari', 'feb(?:ruary)?|farvari|farwari|pharvari', 'mar(?:ch)?', 'apr(?:il)?|aprail', 'may', 'june?|joon', 'july?|julai', 'aug(?:ust)?|agast', 'sep(?:t|tember)?|sitambar|sitamber', 'oct(?:ober)?|aktubar|aktoobar', 'nov(?:ember)?|navambar|navamber', 'dec(?:ember)?|disambar|disamber'];
const MONTH = `(?:${MONTH_NAMES.join('|')})`;
const monthIndex = word => MONTH_NAMES.findIndex(names => new RegExp(`^(?:${names})$`).test(word));
// “23 Dec”, “Dec 23”, “23 December 2026”, “23/12”, “23-12-2026” (day before month, as written in India).
function absoluteDate(text, onDate) {
  const value = String(text ?? '').toLowerCase();
  let day, month = -1, year;
  for (const m of value.matchAll(new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${MONTH})\\.?(?:,?\\s*(\\d{4}))?(?![a-z])|(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?`, 'g'))) {
    const index = monthIndex(m[2] ?? m[4]);
    if (index >= 0) { day = Number(m[1] ?? m[5]); month = index; year = m[3] ?? m[6]; break; }
  }
  if (month < 0) {
    const m = value.match(/(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?/);
    if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
    day = Number(m[1]); month = Number(m[2]) - 1; year = m[3] && (m[3].length === 2 ? `20${m[3]}` : m[3]);
  }
  const { year: thisYear } = parts(onDate);
  for (const y of year ? [Number(year)] : [thisYear, thisYear + 1]) {
    if (day < 1 || day > daysIn(y, month)) continue;
    const candidate = make(y, month, day);
    if (year || candidate >= onDate) return candidate;
  }
  return null;
}

const LIMITS = { relative_days: 366, relative_weeks: 52, relative_months: 24, day_of_month: 31 };
// Turns the schema's due object ({kind, n, phraseText}) into a date on or after onDate, or null when it can't.
export function resolveDue(due, onDate) {
  if (!due || typeof due !== 'object') return null;
  const { kind, n } = due;
  if (kind in LIMITS && (!Number.isSafeInteger(n) || n < 1 || n > LIMITS[kind])) return null;
  let result;
  switch (kind) {
    case 'relative_days': result = addDays(onDate, n); break;
    case 'relative_weeks': result = addDays(onDate, 7 * n); break;
    case 'relative_months': result = addMonths(onDate, n); break;
    case 'day_of_month': result = nextDayOfMonth(onDate, n); break;
    case 'month_end': if (n != null && (!Number.isSafeInteger(n) || n < 0 || n > 12)) return null; result = monthEnd(onDate, n ?? 0); break;
    case 'absolute': result = absoluteDate(due.phraseText, onDate); break;
    default: return null;
  }
  return result && validDate(result) && result >= onDate ? result : null;
}

// ---- Spoken due phrases. Festivals have no fixed date here, so they become a question.
const L = '(?<![\\p{L}\\p{M}\\p{N}])', R = '(?![\\p{L}\\p{M}\\p{N}])';
const NUM = '([0-9०-९]{1,3}|[\\p{L}\\p{M}]+)';
const AFTER = '(?:baad|bad|ke\\s+baad|ke\\s+andar|andar|mein|me|mai|main|tak|later|बाद|के\\s+बाद|के\\s+अंदर|में|तक)';
const BEFORE = '(?:in|after|within)';
const unit = words => `(?:${words})`;
const DAYS = unit('din|dino|dinon|days?|दिन|दिनों'), WEEKS = unit('hafte|hafta|haftey|hafton|weeks?|हफ्ते|हफ़्ते|हफ्तों|सप्ताह'), MONTHS = unit('mahine|mahina|mahino|mahinon|months?|महीने|महीना|महीनों');
const NEXT = '(?:agle|agla|next|अगले|अगला)';
const FEST = '(?:diwali|deepawali|dipawali|holi|eid|dussehra|dasara|navratri|rakhi|raksha\\s*bandhan|christmas|pongal|onam|lohri|baisakhi|chhath|tyohar|tyohaar|festival|दिवाली|दीवाली|होली|ईद|दशहरा|नवरात्रि|राखी|त्योहार)';
const counted = words => `${L}${NUM}\\s*${words}\\s*${AFTER}${R}|${L}${BEFORE}\\s+${NUM}\\s*${words}${R}`;
const RULES = [
  { ask: 'festival', source: `${L}${FEST}\\s+(?:tak|se\\s+pehle|se\\s+pahle|ke\\s+baad|pe|par|तक|से\\s+पहले|के\\s+बाद|पर)${R}|${L}(?:by|before|after|till|until)\\s+${FEST}${R}` },
  { kind: 'month_end', source: `${L}(${NEXT}\\s+)?(?:mahine|mahina|month|महीने)\\s+(?:ke\\s+|ka\\s+|के\\s+)?(?:end|aakhir|akhir|ant|आखिर|अंत)(?:\\s+(?:tak|तक))?${R}|${L}(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?(?:this\\s+)?(next\\s+)?month${R}|${L}month[-\\s]end${R}` },
  { kind: 'relative_days', source: counted(DAYS) },
  { kind: 'relative_weeks', source: counted(WEEKS) },
  { kind: 'relative_weeks', n: 1, source: `${L}${NEXT}\\s+${WEEKS}(?:\\s+(?:tak|तक))?${R}` },
  { kind: 'relative_months', source: counted(MONTHS) },
  { kind: 'relative_months', n: 1, source: `${L}${NEXT}\\s+${MONTHS}(?:\\s+(?:tak|तक))?${R}` },
  { kind: 'day_of_month', source: `${L}${NUM}\\s*(?:tareekh|tarikh|taarikh|tarik|तारीख|तारीख़)(?:\\s+(?:tak|ko|तक|को))?${R}|${L}(?:by|on|before)\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)${R}` },
  { kind: 'absolute', source: `${L}\\d{1,2}(?:st|nd|rd|th)?\\s*(?:of\\s+)?${MONTH}\\.?(?:,?\\s*\\d{4})?${R}|${L}${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?${R}|${L}\\d{1,2}[/.-]\\d{1,2}(?:[/.-](?:\\d{4}|\\d{2}))?${R}`, check: phrase => absoluteDate(phrase, '2000-01-01') !== null },
  { kind: 'relative_days', n: 1, source: `${L}(?:kal|tomorrow|कल)\\s+(?:tak|due|तक)${R}|${L}(?:due|by)\\s+(?:kal|tomorrow)${R}` },
  { kind: 'relative_days', n: 2, source: `${L}(?:parso|parson|parsoon|परसों)\\s+(?:tak|due|तक)${R}|${L}day\\s+after\\s+tomorrow${R}` },
].map(rule => ({ ...rule, pattern: new RegExp(rule.source, 'giu') }));

function count(word) {
  if (word == null) return null;
  try {
    const paise = parseMoney(word);
    return paise % 100 === 0 ? paise / 100 : null;
  } catch { return null; }
}

// “4.5” is a day and month only without a multiplier or rupee cue: “4.5k”, “4.5 hazaar”, “2.5 lakh” and “₹99.50” are money.
export const decimalMoney = (phrase, before, after) => /^\d{1,2}\.\d{1,2}$/u.test(phrase)
  && (/^\s*(?:k(?![\p{L}\p{N}])|hazaa?r|thousand|lakh|lac|crore|sau|hundred|rupaye|rupaya|rupees?|rs(?![\p{L}]))/iu.test(after) || /(?:₹|\brs\.?|\binr)\s*$/iu.test(before));

// Finds a due phrase: {phraseText, kind, n} for the schema's due object, {phraseText, kind:null, ask} when the app
// must ask (festivals), or null when nothing in the words is a due date.
export function parseDue(text) {
  if (typeof text !== 'string') return null;
  for (const rule of RULES) {
    for (const m of text.matchAll(rule.pattern)) {
      const phraseText = m[0].trim();
      if (rule.ask) return { phraseText, kind: null, n: null, ask: rule.ask };
      if (rule.check && !rule.check(phraseText)) continue;
      if (rule.kind === 'absolute') { const at = m.index + m[0].indexOf(phraseText); if (decimalMoney(phraseText, text.slice(0, at), text.slice(at + phraseText.length))) continue; }
      if (rule.kind === 'month_end') return { phraseText, kind: 'month_end', n: m[1] || m[2] ? 1 : null };
      if (rule.kind === 'absolute') return { phraseText, kind: 'absolute', n: null };
      const n = rule.n ?? count(m[1] ?? m[2]);
      if (n === null || n < 1) continue;
      return { phraseText, kind: rule.kind, n };
    }
  }
  return null;
}

// How a due date looks from a given day: overdue, due today, due within a week, or later.
export function dueState(dueOn, day) {
  const days = daysBetween(day, dueOn);
  return { days, state: days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later' };
}
