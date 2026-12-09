export const locales = { en: 'en-IN', hi: 'hi-IN', hinglish: 'hi-IN', auto: 'hi-IN' };
export const clean = text => String(text).normalize('NFKC').toLowerCase().replace(/[।.!?]+$/u, '').replace(/\s+/g, ' ').trim();
export const digits = text => String(text).replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x966));
export const memberName = member => member.id === 'you' ? 'Guest member' : member.name;
const names = { 'राहुल शर्मा':'rahul sharma','राहुल सिंह':'rahul singh','राहुल':'rahul','प्रिया':'priya','आशा':'asha','कबीर':'kabir','मीरा':'meera','देव':'dev','अतिथि':'guest member','गेस्ट':'guest member' };
export function normalizedName(text) { const value=clean(text); return names[value] || value; }
export const isSelfReference = text => /^(?:i|me|myself|mai|main|maine|mene|mera|mere|mujhe|मैं|मैने|मैंने|मुझे|मेरे|मेरा)$/u.test(clean(text));
// The speaker naming themself: “main yani ki Sahu”, “I, Sahu”, “mera naam Sahu hai”, “my name is Sahu”. Returns the
// name and the clause's span, so “jo ki main yani ki Sahu ne kiya” can be read as “jo ki Sahu ne kiya”. A second word
// joins the name only when it is capitalised (“main yani ki Piyush Sahu ne …”).
const SELF_NAMED=/(^|[\s,.;!?।])((?:main|mai|i|मैं)\s*,?\s+(?:yani|yaani|yane|matlab|i\.?e\.?|that\s+is|यानी|मतलब)(?:\s+(?:ki|kee|कि|की))?\s+|(?:mera|my|मेरा)\s+(?:naam|name|नाम)\s+(?:hai\s+|is\s+|है\s+)?|i\s*,\s*)([\p{L}\p{M}]+)(\s+[\p{L}\p{M}]+)?/iu;
const NOT_A_NAME=/^(?:ne|ka|ki|ke|ko|se|hai|hain|hun|hoon|hu|tha|the|aur|and|paid|main|mai|me|i|maine|mera|mere|yani|yaani|ने|का|की|के|को|से|है|हूँ|हूं|और)$/iu;
export function selfNamed(text){
  const value=String(text),m=SELF_NAMED.exec(value);if(!m||NOT_A_NAME.test(m[3]))return null;
  const start=m.index+m[1].length,after=start+m[2].length+m[3].length;
  // “main yani ki Sahu Tyagi ke saath …”: Tyagi is a companion, not Sahu's surname.
  const surname=m[4]&&/^\s+\p{Lu}/u.test(m[4])&&!NOT_A_NAME.test(m[4].trim())&&!/^\s+(?:ke|ki|के|की)\s+(?:sath|saath|sang|साथ|संग)(?![\p{L}\p{M}])/iu.test(value.slice(after+m[4].length))?m[4]:'';
  // “I, Asha, paid …”: the comma after the name goes with the clause, so “Asha paid …” reads as usual.
  const end=after+surname.length,comma=/^\s*,/u.exec(value.slice(end))?.[0].length||0;
  return {name:(m[3]+surname).trim(),start,end:end+comma};
}
export const isReservedMemberName = text =>isSelfReference(text) || /^(?:you|everyone|everybody|all of us|all members|sab|sabhi|sab log|सभी|सब|सब लोग)$/u.test(clean(text));
export function matchMember(text, group, actorId = null) {
  const value=normalizedName(text);
  if (isSelfReference(value)) return group.members.filter(m=>m.id===actorId);
  const exact=group.members.filter(m=>normalizedName(memberName(m))===value || (m.id==='you' && /^(?:guest|guest member)$/.test(value)));
  return exact.length?exact:group.members.filter(m=>normalizedName(memberName(m)).split(' ').includes(value));
}
export const groupAliases = { flat:['flatmates','फ्लैटमेट्स','flatmates group'],trip:['goa weekend','गोवा वीकेंड','गोवा वीकेंड ग्रुप'],studio:['studio partners','स्टूडियो पार्टनर्स'] };
export function mentionedGroups(text,groups) {
  const value=clean(text);
  return groups.filter(g=>(groupAliases[g.id] || [g.name]).some(alias=>{const literal=clean(alias).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp('(?:^|[^\\p{L}\\p{N}])'+literal+'(?=$|[^\\p{L}\\p{N}])','u').test(value);}));
}
export const isConfirm = text => /^(?:confirm expense|खर्च सेव करो|kharcha save karo)$/u.test(clean(text));
export const isCancel = text => /^(?:cancel|cancel expense|discard|रद्द करो|रद्द|cancel karo|radd karo)$/u.test(clean(text));
export const isAccept = text => /^(?:use these words|इन शब्दों का उपयोग करो|यही शब्द इस्तेमाल करो|yehi shabd istemal karo)$/u.test(clean(text));
// “I owe 200” and “owe 300 each” describe a split, not a balance question.
export const isBalanceQuery = text => /\b(?:owe|owed|balances?|hisab|hisaab|bakaya)\b|बकाया|हिसाब|कितना (?:देना|लेना)|kitna (?:dena|lena)/iu.test(text) && !/\bowe\s+(?:₹\s*|rs\.?\s*|inr\s*)?\d|\bowe\b[^.?!।]*\beach\b|\bowe\s+(?:the\s+)?(?:rest|remaining|remainder)\b/iu.test(text);
const prompts = {
 identity:["Who’s adding this expense?",'यह खर्च कौन जोड़ रहा है?','Yeh kharcha kaun jod raha hai?'],
 entry:['Describe an expense, ask for balances, or use the manual form.','खर्च बताएं, बकाया पूछें, या फॉर्म भरें।','Kharcha bataiye, balance poochhiye, ya form bhariye.'],
 group:['Which group is this for?','यह किस ग्रुप का खर्च है?','Yeh kis group ka kharcha hai?'],
 amount:['What is the total amount in rupees?','कुल कितने रुपये हुए?','Kul kitne rupaye hue?'],
 description:['What was the expense for?','खर्च किस चीज़ का था?','Kharcha kis cheez ka tha?'],
 payer:['Who paid? Choose or say one full name.','पैसे किसने दिए? पूरा नाम बताएं।','Paise kisne diye? Poora naam bataiye.'],
 member:['Which member did you mean? Choose a full name.','कौन सा सदस्य? पूरा नाम चुनें।','Kaun sa member? Poora naam chuniye.'],
 participants:['Who should share this expense? Say names or everyone.','किन लोगों में बांटना है? नाम या सब लोग बोलें।','Kin logon mein baantna hai? Naam ya sab log boliye.'],
 method:['Should this be split equally?','क्या बराबर बांटना है?','Kya barabar baantna hai?'],
 unequal:['How should it be split? Say each name with their part.','कैसे बांटना है? हर नाम के साथ उसका हिस्सा बोलें।','Kaise baantna hai? Har naam ke saath uska hissa boliye.'],
 unequal_exact:['How much does each person owe? Say each name with an amount.','हर व्यक्ति को कितना देना है? हर नाम के साथ रकम बोलें।','Har kisi ko kitna dena hai? Har naam ke saath rakam boliye.'],
 unequal_percent:['What percentage does each person pay?','हर व्यक्ति कितना प्रतिशत देगा?','Har koi kitna percent dega?'],
 unequal_shares:['How many shares does each person take?','हर व्यक्ति के कितने हिस्से हैं?','Har kisi ke kitne hisse hain?'],
 date:['Which date? Enter or say YYYY-MM-DD, or use the date field.','कौन सी तारीख? YYYY-MM-DD बताएं या तारीख का फील्ड भरें।','Kaun si tareekh? YYYY-MM-DD bataiye ya date field bhariye.'],
 repair:['Please clarify the expense, or edit the manual form.','कृपया खर्च स्पष्ट करें या फॉर्म में सुधार करें।','Kharcha saaf bataiye ya form mein sudhaar kariye.'],
 preview:['Review the identities and shares. Say “confirm expense” to save, or cancel.','नाम और हिस्से जांचें। बचाने के लिए “खर्च सेव करो” बोलें, या रद्द करें।','Naam aur shares jaanchiye. Save karne ke liye “kharcha save karo” boliye, ya cancel kariye.'],
 review:['Check the words below and edit any mistakes. Tap “Good to go” to continue. Nothing is saved yet.','नीचे लिखे शब्द जांचें और गलतियां सुधारें। आगे बढ़ने के लिए “Good to go” चुनें। अभी कुछ सेव नहीं हुआ है।','Neeche likhe shabd jaanchiye aur galtiyan sudhariye. Aage badhne ke liye “Good to go” chuniye. Abhi kuch save nahi hua hai.'],
 unsupported:['How should it be split? Say who owes what, for example “Amit owes 500 and Neha owes the rest”, or say equally.','कैसे बांटना है? बताएं किसे कितना देना है, जैसे “अमित 500 देगा, बाकी नेहा देगी”, या बराबर बोलें।','Kaise baantna hai? Bataiye kise kitna dena hai, jaise “Amit 500 dega, baaki Neha degi”, ya barabar boliye.'],
 split:['The split does not add up. Choose a fix, or say the amounts again.','हिस्से कुल से मेल नहीं खाते। कोई विकल्प चुनें या रकम दोबारा बोलें।','Hisse total se match nahi karte. Koi option chuniye ya amount dobara boliye.'],
 cancelled:['Entry cancelled. Nothing was saved.','खर्च रद्द हुआ। कुछ सेव नहीं हुआ।','Kharcha cancel hua. Kuch save nahi hua.'],
 saving:['Saving on this device…','इस डिवाइस पर सेव हो रहा है…','Is device par save ho raha hai…'],
 saved:['Expense saved on this device.','खर्च इस डिवाइस पर सेव हुआ।','Kharcha is device par save hua.'],
 failed:['Could not save. Your preview is kept.','सेव नहीं हुआ। आपका प्रीव्यू सुरक्षित है।','Save nahi hua. Aapka preview yahin hai.'],
 finish:['Finish or cancel this draft before changing identity, group or starting another entry.','पहले यह खर्च पूरा करें या रद्द करें। फिर सदस्य या ग्रुप बदलें।','Pehle yeh kharcha poora kariye ya cancel kariye. Phir member ya group badaliye.'],
 early:['Nothing can be saved before a complete preview.','पूरा प्रीव्यू बनने से पहले सेव नहीं होगा।','Poora preview banne se pehle save nahi hoga.'],
 speechError:['Voice stopped. Your draft is kept; retry or type.','आवाज़ रुक गई। खर्च सुरक्षित है; दोबारा बोलें या टाइप करें।','Voice ruk gayi. Draft yahin hai; dobara boliye ya type kariye.'],
};
export function prompt(code,language='en') { return prompts[code]?.[language==='hi'?1:language==='hinglish'?2:0] || prompts.repair[0]; }
export function previewText(draft,groups,language='en') {
  const group=groups.find(g=>g.id===draft.groupId),name=id=>id?memberName(group.members.find(m=>m.id===id)):'not recorded';
  const labels=language==='hi'?['ग्रुप','खर्च','कुल','जोड़ने वाले','पैसे देने वाले']:language==='hinglish'?['Group','Kharcha','Total','Jodne wale','Paise dene wale']:['Group','Expense','Total','Added by','Paid by'];
  const split=splitLabel(draft.split?.method||'equal',language),tip=draft._tip&&draft._base?` (${language==='hi'?'टिप सहित':language==='hinglish'?'tip ke saath':'includes'} ₹${((draft.amount-draft._base)/100).toFixed(2)}${language==='en'?' tip':''})`:'';
  return `${labels[0]}: ${group.name}. ${labels[1]}: ${draft.description}. ${labels[2]}: ₹${(draft.amount/100).toFixed(2)}${tip}. ${draft.editId?(language==='hi'?'सुधारने वाले':language==='hinglish'?'Sudhaarne wale':'Correcting by'):labels[3]}: ${name(draft.actorId)}. ${labels[4]}: ${name(draft.paidById)}. ${split}. ${draft.date}.`;
}
const SPLIT_LABELS={equal:['Split equally','बराबर बंटवारा','Barabar batwara'],exact:['Exact amounts','तय रकम','Tay rakam'],percent:['Split by percentage','प्रतिशत से बंटवारा','Percentage se batwara'],shares:['Split by shares','हिस्सों से बंटवारा','Hisson se batwara']};
export function splitLabel(method,language='en'){return (SPLIT_LABELS[method]||SPLIT_LABELS.equal)[language==='hi'?1:language==='hinglish'?2:0];
}

export function isMultiExpenseCommand(text){
  if(/\b(?:two|three|four|five|[2-5]|do|teen|chaar|paanch)\s+(?:transactions?|expenses?|kharch[ae])\b|(?:दो|तीन|चार|पांच|पाँच)\s+खर्च/iu.test(digits(text)))return true;
  return [...text.matchAll(/\b(?:transaction|expense)\s+(?:(?:done|paid)\s+by|by|for|worth)\b|\bthe other\s+(?:done|paid)\s+by\b/giu)].length>1;
}

// Recover only exact known-name coverage; any unexplained person/token keeps clarification.
export function participantNames(parsed,group,actorId,proposed=null){
  if(!parsed?.length)return proposed||parsed;
  if(!group||parsed.every(name=>matchMember(name,group,actorId).length===1))return parsed;
  const strict=Boolean(proposed?.length),candidates=strict?proposed:[...new Set([...parsed.filter(name=>matchMember(name,group,actorId).length===1),...group.members.map(memberName)])];
  let remaining=clean(parsed.join(' '));const resolved=[];
  for(const name of [...candidates].sort((a,b)=>b.length-a.length)){
    const escaped=clean(name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),pattern=new RegExp('(?<![\\p{L}\\p{N}])'+escaped+'(?![\\p{L}\\p{N}])','gu'),occurrences=[...remaining.matchAll(pattern)];
    if(!occurrences.length){if(strict)return parsed;continue;}
    const people=matchMember(name,group,actorId);
    if(occurrences.length!==1||people.length!==1||resolved.some(person=>person.id===people[0].id))return parsed;
    resolved.push({name,id:people[0].id,index:occurrences[0].index});remaining=remaining.replace(pattern,match=>' '.repeat(match.length));
  }
  const extra=remaining.replace(/\b(?:and|aur|only|sirf|bas|hi)\b|(?:^|\s)(?:और|ही|केवल|सिर्फ)(?=\s|$)|[,;&]/giu,' ').trim();
  return !extra&&resolved.length?resolved.sort((a,b)=>a.index-b.index).map(person=>person.name):parsed;
}

// Payment-method words for Business entries, in spoken order. A mixed answer (“cash aur UPI”) returns both, so the caller can ask.
const paymentMethods=[['cash',/\b(?:cash|nakad|nagad|naqad)\b|नकद|नक़द|कैश/iu],['upi',/\b(?:upi|g ?pay|google pay|phone ?pe|paytm|bhim|qr)\b|यूपीआई/iu],['bank',/\b(?:bank|neft|imps|rtgs|account (?:mein|me|main|transfer))\b|बैंक|खाते में/iu],['cheque',/\b(?:cheque|chq)\b|चेक/iu]];
export function paymentMethodsIn(text){
  const value=String(text).normalize('NFC');
  return paymentMethods.map(([method,pattern])=>({method,index:value.search(pattern)})).filter(found=>found.index>=0).sort((a,b)=>a.index-b.index).map(found=>found.method);
}
