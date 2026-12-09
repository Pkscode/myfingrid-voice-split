import {toHinglish} from './hinglish.js';
import {numericAmounts} from './numbers.js';

// shortcut: infer the language of words, not audio; browser ASR still needs a locale hint.
export function prepareWords(text,{spoken=false,fallback='en'}={}){
  const hindi=/[\u0900-\u0963\u0971-\u097f]/u.test(text);
  // Hindi function words and Business words too (“Sharma ko 500 udhaar diya”), so such words are shown in Devanagari.
  const romanHindi=/\b(?:maine|mene|main|mujhe|mera|mere|hamne|humne|rupaye|rupaya|rupay|rupey|rupe|barabar|baanto|banto|beech|kharcha|kharch|kitna|kitne|dena|lena|dedh|dhai|saadhe|sawa|paune|haan|nahi|sabhi|radd|banao|banaiye|jodo|jodiye|kholo|dikhao|naam|karo|ko|se|ka|ki|ke|hai|hain|aur|diya|diye|liya|kiya|kiye|hua|aaye|aaya|udhaar|udhar|wapas|jama|baad|saath|sath|mein|yani|wala|wale)\b|\bke\s+liye\b/iu.test(text);
  const english=/\b(?:paid|split|equally|expense|dinner|between|balance|owe|owes|cancel|confirm|everyone|create|group|members)\b/iu.test(text);
  const language=hindi?(spoken?'hinglish':'hi'):romanHindi?'hinglish':english?'en':fallback;
  return {language,text:language==='hinglish'?toHinglish(text):numericAmounts(text)};
}
