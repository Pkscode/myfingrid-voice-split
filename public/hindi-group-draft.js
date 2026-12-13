import {parseMoney} from './numbers.js';

export function hindiCabNarrative(words) {
  const match=words.match(/^(?:मैं|main|mein|mei)\s+(.+?)[,।]\s*((?:अम|हम|hum)\s+.+)$/iu);
  if(!match)return null;
  return {names:match[1].split(/\s*(?:,|और|\band\b|\baur\b)\s*/iu).map(n=>n.trim()).filter(Boolean),tail:match[2]};
}

// Preserve the order of a Hindi group introduction, even when the name follows the invitees.
export function hindiGroupIntro(words) {
  const naming = /(?:ग्रुप\s+का\s+नाम\s+(?:(?:रहेगा|होगा|है)\s+)?|\bgroup\s+ka\s+naam\s+(?:hoga|rahega)\s+)(.+?)(?=\s+(?:और|and|aur)\s+|[।,;]|$)/iu.exec(words);
  if (!naming) return null;
  const before = words.slice(0, naming.index);
  const members = before.match(/ग्रुप\s+बनाना\s+है\s+(.+?)\s*$/u)?.[1];
  let names = members?.split(/\s+और\s+|\s*,\s*/u).map(s=>s.trim()).filter(Boolean) || [];
  let tail = words.slice(naming.index + naming[0].length).replace(/^[\s।,;]*(?:(?:और|and|aur)\s+)?(?:उसमें\s+)?(?:अभी\s+के\s+लिए\s+)?/iu,'').trim();
  if(!names.length){
    const after=hindiCabNarrative(tail);
    if(after){
      names=after.names;
      tail=after.tail;
    }
  }
  return {name:naming[1].trim(), names, tail};
}

// Convert only explicit, unambiguous facts. Unsupported clauses stay in the voice review.
export function hindiExpenseNotes(text, names) {
  if (/(?:नहीं|नही|मत\s|शायद|अगर|वापस|उधार|के बजाय|की जगह|[?%])/u.test(text)) return null;
  if (!text || !names.length || new Set(names).size !== names.length) return null;
  const cab=/^(?:अम|हम|hum) (तीनों|दोनों|तीन|दो|सभी|सब|teeno|teenon|all) कैब करके (.+?) (?:रुपे|रुपए|रुपये|rupees?) में आते हैं,? (?:हमारा स्प्लिट एक़ुअल है|हमारा स्प्लिट इक्वल है|hamara split equal hai)[।.!]*$/iu.exec(text);
  if(cab){
    let amount;
    try{amount=parseMoney(cab[2]);}catch{return null;}
    if(!Number.isSafeInteger(amount)||amount<=0)return null;
    const count={तीनों:3,तीन:3,दोनों:2,दो:2,teeno:3,teenon:3}[cab[1].toLowerCase()];
    const conflict=Boolean(count&&count!==names.length+1);
    return [{description:'कैब',amountText:String(amount/100),payer:null,
      participants:conflict?[]:['@me',...names],
      issue:conflict?'You named '+names.length+' friends plus yourself, but said '+count+' people. Choose who shared the cab.':''}];
  }
  const clauses = text.split(/\s+और\s+(?=मैंने\s|[\p{L}\p{M}]+\s+ने\s+(?:सिर्फ\s+)?[\d०-९])/u);
  const notes = [];
  for (const clause of clauses) {
    const words = clause.replace(/[०-९]/gu,c=>String(c.charCodeAt(0)-0x966)).replace(/[।.!]+$/u,'').trim();
    if ((words.match(/\d+(?:\.\d+)?/gu)||[]).length!==1) return null;
    const meal = /^(.+?) ने (\d+(?:\.\d{1,2})?) (?:रुपए|रुपये|रूपये) का (.+?) खाया है (?:दिन में )?(.+?) ने खाया है$/u.exec(words);
    if (meal) {
      const diners = meal[4].split(/\s+और\s+|\s*,\s*/u);
      if (!names.includes(meal[1]) || !diners.includes(meal[1]) || !diners.every(n=>names.includes(n)) || new Set(diners).size!==diners.length) return null;
      notes.push({description:meal[3], amountText:meal[2], payer:null, participants:diners});
      continue;
    }
    const spend = /^मैंने (?:सिर्फ )?(\d+(?:\.\d{1,2})?) (?:रुपए|रुपये|रूपये) (?:खड़चे|खर्चे|खर्च (?:किए|किये))(?: (?:है|हैं))? (.+?) में जो हम (तीनों|दोनों|सभी|सब) में (?:बटेंगे|बंटेंगे|बँटेंगे|बांटेंगे)$/u.exec(words);
    if (!spend || (spend[3]==='तीनों' && names.length!==2) || (spend[3]==='दोनों' && names.length!==1)) return null;
    notes.push({description:spend[2], amountText:spend[1], payer:'@me', participants:['@me',...names]});
  }
  return notes;
}
