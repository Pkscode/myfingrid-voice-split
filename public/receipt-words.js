// Spoken or typed corrections on an open itemized bill (receipt plan S3): a small rule-based grammar, no AI.
//   "Alcohol sirf main aur Asha piyenge, baaki sab mein equal"   → only those two drink; the rest stays shared
//   "Priya veg hai" / "Kabir doesn't drink" / "Rahul Singh nahi aaya"
//   "Prawn curry sirf Asha aur main ne khaya"                      → that line's people
// Names resolve like the rest of the app (matchMember: exact names, "main/I" as the person adding). An unknown or
// unclear name, or words it can't use, give one short question and change nothing. Nothing here saves anything.
import { clean, matchMember, memberName } from './language.js';

const DRINK = /\b(?:alcohol|alkohal|alcohal|alkohol|drinks?|drinking|drank|daaru|daru|sharab|sharaab|beers?|wine|pegs?|liquor|piyenge|pienge|piyega|piyegi|piyunga|piyungi|peete|peeta|peeti|pite|pita|piti|piya|piye)\b/u;
const NEG = /\b(?:nahi|nahin|nahee|nhi|na|not|no|nobody|don'?t|doesn'?t|didn'?t|never|koi nahi)\b/u;
const ONLY = /\b(?:sirf|sirph|sirf|only|just|bas|keval|kewal|kebal)\b/u;
const NONVEG = /\b(?:non[- ]?veg|nonveg|non[- ]?vej|maansahari|mansahari|non[- ]?vegetarian)\b/u;
const VEG = /\b(?:veg|vej|vegetarian|shakahari|shaakahari|vegan)\b/u;
const ABSENT = /\b(?:nahi aay[aei]|nahin aay[aei]|nahi tha|nahi thi|nahi the|wasn'?t there|weren'?t there|was not there|didn'?t come|did not come|absent|not there)\b/u;
const REST = /\b(?:baaki|baki|bakee|rest|others|everything else|everyone else)\b/u;
const EQUAL = /\b(?:equal|equally|barabar|baraabar|shared?|split)\b/u;
const STOP = new Set(('alcohol alkohal alcohal alkohol drink drinks drinking daaru daru sharab sharaab beer beers wine peg pegs liquor ' +
  'nahi nahin nahee nhi na not no nobody dont don\'t doesnt doesn\'t didnt didn\'t never koi sirf sirph only just bas keval kewal kebal ' +
  'non veg vej nonveg vegetarian shakahari shaakahari vegan maansahari mansahari aay aaya aayi aaye tha thi the wasnt wasn\'t werent weren\'t was were there come came absent ' +
  'baaki baki bakee rest others everything everyone else sab sabhi mein me mai equal equally barabar baraabar split shared share ' +
  'aur and n or bhi also ne ka ki ke ko se hai hain hun hoon is are am will would had has have ate eat khaya khayi khaye khayega khayenge liya li lenge lega legi piyenge pienge piyega piyegi piya piye pi peete peeta peeti pite pita piti drank drinks ' +
  'piyunga piyungi peeunga peeungi hu hoon hun wala wali wale log people person ye yeh wo woh the a an of for to by with sath saath only').split(' ').filter(Boolean));
// Words that would otherwise read as names: "main"/"I" are names here (the person adding), everything in STOP is not.
const SELF = new Set(['main', 'mai', 'i', 'me', 'maine', 'mene', 'mujhe', 'myself']);

const words = text => clean(text).replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter(Boolean);
const phrase = list => list.join(' ');

// Line names a clause mentions: the whole name, or one distinctive word of it (4+ letters, not a common dish word).
const COMMON = new Set(['curry', 'masala', 'fried', 'fry', 'tikka', 'special', 'plate', 'half', 'full', 'with', 'large', 'small', 'regular', 'bottle', 'glass', 'pint']);
export function linesIn(text, lines) {
  const said = ` ${phrase(words(text))} `;
  const whole = lines.filter(line => said.includes(` ${phrase(words(line.name))} `));
  if (whole.length) return { found: whole, used: whole.flatMap(line => words(line.name)) };
  const byWord = lines.filter(line => words(line.name).some(word => word.length >= 4 && !COMMON.has(word) && !/^\d/.test(word) && said.includes(` ${word} `)));
  return { found: byWord, used: byWord.flatMap(line => words(line.name).filter(word => said.includes(` ${word} `))) };
}

// Names in a clause: runs of non-keyword words, tried whole ("rahul sharma") and then word by word ("asha kabir").
function namesIn(tokens, group, actorId) {
  const runs = [], ids = [];
  let run = [];
  for (const token of tokens) {
    if (SELF.has(token)) { if (run.length) runs.push(run); runs.push([token]); run = []; }
    else if (STOP.has(token) || /^\d/.test(token)) { if (run.length) runs.push(run); run = []; }
    else run.push(token);
  }
  if (run.length) runs.push(run);
  for (const parts of runs) {
    const tries = [phrase(parts)];
    const whole = matchMember(tries[0], group, actorId);
    const groups = whole.length === 1 ? [[tries[0], whole]] : parts.length > 1 ? parts.map(part => [part, matchMember(part, group, actorId)]) : [[tries[0], whole]];
    for (const [said, found] of groups) {
      if (SELF.has(said) && !actorId) return { question: `Who is “${said}”? Choose who’s adding in ${group.name} first, or say your name.` };
      if (found.length === 0) return { question: `Who is “${said}”? I can’t find them in ${group.name}.` };
      if (found.length > 1) return { question: `Which ${said}: ${found.map(memberName).join(' or ')}?` };
      if (!ids.includes(found[0].id)) ids.push(found[0].id);
    }
  }
  return { ids };
}

export function readReceiptWords(text, { group, people, lines = [], actorId = null }) {
  if (typeof text !== 'string' || !text.trim() || text.length > 400) return { actions: [], question: 'Say who had what, for example “Priya veg hai”.' };
  const actions = [];
  const clauses = clean(text).split(/[,;.!?।]+|\b(?:aur phir|and then|phir|then|lekin|but)\b/u).map(part => part.trim()).filter(Boolean);
  for (const clause of clauses) {
    // "baaki sab me equal": read first, because "me" here means "in", not the person adding.
    if (REST.test(clause) && EQUAL.test(clause)) { actions.push({ kind: 'rest' }); continue; }
    const mentioned = linesIn(clause, lines.filter(line => line.tag !== 'SHARED_TAX_CHARGE'));
    if (mentioned.found.length > 1 && !mentioned.found.every(line => clean(line.name) === clean(mentioned.found[0].name))) return { actions: [], question: `Which one: ${mentioned.found.map(line => line.name).join(' or ')}?` };
    // What the clause is about comes first, so words it can't use get a hint rather than a question about a "name".
    const intent = mentioned.found.length ? 'line' : ABSENT.test(clause) ? 'absent' : DRINK.test(clause) ? 'alcohol' : NONVEG.test(clause) ? 'nonveg' : VEG.test(clause) ? 'veg' : null;
    if (!intent) return { actions: [], question: `I couldn’t use “${clause}”. Try “Priya veg hai” or “Alcohol sirf Asha aur main piyenge”.` };
    const used = new Set(mentioned.used);
    const named = namesIn(words(clause).filter(token => !used.has(token)), group, actorId);
    if (named.question) return { actions: [], question: named.question };
    const ids = named.ids, sorted = list => people.filter(id => list.includes(id)), negative = NEG.test(clause);
    if (intent === 'alcohol' && negative) { actions.push({ kind: 'alcohol', ids: ids.length ? ids : [...people], value: false }); continue; }
    if (!ids.length) return { actions: [], question: intent === 'line' ? `Who had ${mentioned.found[0].name}?` : intent === 'alcohol' ? 'Who had drinks?' : intent === 'absent' ? 'Who wasn’t at this meal?' : `Who is ${intent === 'veg' ? 'veg' : 'non-veg'}?` };
    if (intent === 'line') actions.push({ kind: 'line', lineIds: mentioned.found.map(line => line.id), ids: sorted(ids) });
    else if (intent === 'absent') actions.push({ kind: 'absent', ids });
    else if (intent === 'alcohol') actions.push({ kind: 'alcohol', ids, value: true, only: ONLY.test(clause) });
    else actions.push({ kind: 'diet', ids, value: (intent === 'veg') !== negative ? 'veg' : 'nonveg', only: ONLY.test(clause) });
  }
  return { actions, question: null };
}

// Applies read actions to the review's model and says what changed, in plain words.
export function applyReceiptWords(model, actions, nameOf) {
  const said = [], list = ids => ids.map(nameOf).join(' and ');
  for (const action of actions) {
    if (action.kind === 'line') {
      for (const line of model.lines.filter(item => action.lineIds.includes(item.id))) line.people = [...action.ids];
      said.push(`${model.lines.filter(item => action.lineIds.includes(item.id)).map(line => line.name).join(', ')}: ${list(action.ids)}`);
    } else if (action.kind === 'absent') {
      model.people = model.people.filter(id => !action.ids.includes(id));
      said.push(`${list(action.ids)} not at this meal`);
    } else if (action.kind === 'alcohol') {
      for (const id of action.ids) model.preferences[id].alcohol = action.value;
      if (action.only) for (const id of model.people) if (!action.ids.includes(id)) model.preferences[id].alcohol = false;
      said.push(action.value ? `${list(action.ids)} ${action.ids.length === 1 ? 'drinks' : 'drink'}${action.only ? '; nobody else does' : ''}` : `${list(action.ids)} ${action.ids.length === 1 ? 'doesn’t' : 'don’t'} drink`);
    } else if (action.kind === 'diet') {
      for (const id of action.ids) model.preferences[id].diet = action.value;
      if (action.only) for (const id of model.people) if (!action.ids.includes(id)) model.preferences[id].diet = action.value === 'veg' ? 'nonveg' : 'veg';
      said.push(`${list(action.ids)}: ${action.value === 'veg' ? 'veg' : 'non-veg'}${action.only ? '; everyone else isn’t' : ''}`);
    } else said.push('the rest stays shared by everyone');
  }
  return said.length ? `Done: ${said.join('; ')}.` : '';
}
