import {clean} from './language.js';

// Personal Split and Business Khata share one voice core; this module only knows which mode is showing.
// The server chooses each mode's AI schema and prompt (lib/groq.js); the browser sends only the mode id.
export const MODES={personal:{label:'Personal'},khata:{label:'Business'}};
export const MODE_KEY='myfingrid-voice-split:mode';
export function loadMode(storage){
  try{const value=storage.getItem(MODE_KEY);return Object.hasOwn(MODES,value)?value:'personal';}
  catch{return 'personal';}
}
export function saveMode(storage,mode){
  if(!Object.hasOwn(MODES,mode))throw Error('Unknown mode.');
  try{storage.setItem(MODE_KEY,mode);}catch{/* The switch still applies until the page reloads. */}
}
// Whole-utterance commands only, so “Sharma ka khata kholo” or a group named Business never switches modes.
// Includes the Latin spellings the app produces from spoken Hindi (“बिज़नेस मोड” → “bijanes mod”).
const business='business|biz|khata|khaata|khaataa|vyapar|vyapaar|dukaan|dukan|bijanes|bijnes|बिज़नेस|बिजनेस|खाता|व्यापार|दुकान';
const personal='personal|parsanal|niji|nijee|निजी|पर्सनल';
const target=`(${business}|${personal})`,mode='(?:mode|mod|मोड)';
const go='on karo|kholo|chalu karo|pe jao|par jao|mein jao|me jao|खोलो|चालू करो|पर जाओ|में जाओ';
const commands=[
  `^(?:switch|change|go|move)(?: back)? to (?:the )?${target}(?: ${mode})?$`,
  `^(?:open )?${target} ${mode}(?: (?:${go}|karo|kar do|करो))?$`,
  `^${target}(?: ${mode})? (?:${go})$`
].map(source=>new RegExp(source.normalize('NFKC'),'u'));
export function modeCommand(text){
  const value=clean(text).replace(/^(?:(?:ok|okay|please|so|now)[,\s]+)+|[,\s]+(?:please)$/gu,'');
  for(const pattern of commands){
    const found=value.match(pattern)?.[1];
    if(found)return new RegExp(`^(?:${personal})$`.normalize('NFKC'),'u').test(found)?'personal':'khata';
  }
  return null;
}
