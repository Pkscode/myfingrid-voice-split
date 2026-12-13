import {numericAmounts,numberToken} from './numbers.js';

// Only grammatical markers are normalized. Purposes, account tokens and literal amounts stay separate.
export function personalExpenseWords(source) {
  const markers={मैंने:'maine',के:'ke',दिए:'diye',दिये:'diye',दिया:'diya',और:'aur',का:'ka',बाकी:'baaki',
    दोनों:'dono',बराबर:'barabar',नहीं:'nahi',नही:'nahi',टिप:'tip'};
  let text=numericAmounts(source)
    .replace(/के लिए/gu,'ke liye').replace(/का हिस्सा/gu,'ka share')
    .replace(/सब में|सभी में/gu,'sab mein').replace(/बाँट दो|बांट दो|बाँटो|बांटो/gu,'baanto')
    .replace(/ऊपर से/gu,'upar se')
    .replace(/[\p{L}\p{M}]+/gu,word=>markers[word]??word);
  text=text.replace(/\b(?:has|have)\s+(?:made|incurred)\s+(?:an?\s+)?expense\s+of\s+/giu,'paid ')
    .replace(/\b(paid\s+[^.!;]+?\s+rupees?)\s+on\s+/giu,'$1 for ');
  // Amount-first bill narration states shares, not who paid the bill.
  const amountWords=numberToken+'(?:[ -]+'+numberToken+')*';
  const bill=text.match(new RegExp('^('+amountWords+'(?:\\s*(?:rupees?|rupaye|रुपये|रुपए))?)\\s+(.+?)\\s+ka\\s+(?:hua|हुआ|tha|था|hai|है)\\s*[,;।]?\\s*(?:usme(?:in)? se|usmein se|उसमें से|उसमे से)\\s+(.+)$','iu'));
  if(bill){
    const allocation=bill[3].replace(new RegExp('('+amountWords+')\\s+([\\p{L}\\p{M}]+)\\s+ka(?=\\s|[,;।]|$)','giu'),(_,amount,name)=>name+' owes '+amount)
      .replace(/(?:\bbaaki|बाकी|बाक़ी)\s+(?:mera|mere|मेरा|मेरे)(?=\s|[.!;।]|$)/giu,'and I owe the rest');
    text=bill[2]+' bill is '+bill[1]+'. '+allocation;
  }
  // An explicit replacement total preserves the affirmative amount and removes only its rejected predecessor.
  text=text.replace(/(\d+(?:\.\d+)?)\s+nahi\s*[,،]?\s*(\d+(?:\.\d+)?)(?=\s+(?:rupaye|रुपये|रुपए|diye|diya))/giu,'$2');
  text=text.replace(/\bdono\s+(?=sab\b)/giu,'');
  text=text.replace(/\bupar se\s+(?=\d+(?:\.\d+)?\s*%?\s*tip\b)/giu,'plus ');
  text=text.replace(/([\p{L}\p{M}]+)\s+ka\s+share\s+(\d+(?:\.\d+)?\s*%?)/giu,'$1 pays $2');
  text=text.replace(/\bbaaki\s+([\p{L}\p{M}]+)\s+ka\b/giu,'$1 owes the rest');
  text=text.replace(/\bus three\b/giu,'all three of us').replace(/\bdivide\s+(?:(?:it|that)\s+)?equally\s+(?:among|between|across)\b/giu,'split equally between');
  text=text.replace(/(?:hum\s+(?:teeno|teenon)|हम तीनों)\s+(?:mein|में)\s+(?:equal|barabar)\s+(?:kar do|कर दो)/giu,'split equally between all three of us');
  text=text.replace(/^([\p{L}\p{M}]+) covered (.+?) for (\d(?:[\d,]*\d)?(?:\.\d+)?)(?=[,.;]|$)/iu,'$1 paid $3 for $2');
  const inverse=text.match(/^(.+?)\s+ke\s+(\d+(?:\.\d+)?)\s+maine\s+diye\s+(?:the|थे)([\s\S]*)$/iu);
  if(inverse)text='I paid '+inverse[2]+' for '+inverse[1]+inverse[3];
  // Coordinated purpose-first bills inherit only the one explicitly stated payer.
  const money=String.raw`(?:₹\s*)?(?:\d[\d,.]*)(?:\s*(?:rupaye|rupees?|रुपये|रुपए))?`;
  const match=text.match(/^(maine|[\p{L}\p{M}]+\s+(?:ne|ने))\s+([\s\S]+?)\s+(?:diye|diya)(?:\s+(?:the|थे|hain|हैं))?([\s\S]*)$/iu);
  if(match){
    const items=match[2].split(/\s*,(?!\d)\s*|\s+aur\s+/iu);
    const parsed=items.map(item=>item.trim().match(new RegExp('^(.+?)\\s+ke liye\\s+('+money+')$','iu')));
    if(parsed.every(Boolean)){
      const who=match[1].toLowerCase()==='maine'?'I':match[1].replace(/\s+(?:ne|ने)$/iu,'');
      text=parsed.map(p=>who+' paid '+p[2]+' for '+p[1]+match[3]).join('. ');
    }
  }
  return text;
}
