import {toHinglish} from './hinglish.js';
import {numericAmounts} from './numbers.js';

// shortcut: infer the language of words, not audio; browser ASR still needs a locale hint.
export function prepareWords(text,{spoken=false,fallback='en'}={}){
  const hindi=/[\u0900-\u0963\u0971-\u097f]/u.test(text);
  const romanHindi=/\b(?:maine|mene|main|mujhe|mera|mere|hamne|humne|rupaye|rupaya|rupay|rupey|rupe|barabar|baanto|banto|beech|kharcha|kharch|kitna|kitne|dena|lena|dedh|dhai|saadhe|sawa|paune|haan|nahi|sabhi|radd|banao|banaiye|jodo|jodiye|kholo|dikhao|naam|karo)\b|\bke\s+liye\b/iu.test(text);
  const english=/\b(?:paid|split|equally|expense|dinner|between|balance|owe|owes|cancel|confirm|everyone|create|group|members)\b/iu.test(text);
  const language=hindi?(spoken?'hinglish':'hi'):romanHindi?'hinglish':english?'en':fallback;
  return {language,text:language==='hinglish'?toHinglish(text):numericAmounts(text)};
}
