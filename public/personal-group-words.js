import {numericAmounts,parseMoney} from './numbers.js';

export function namedGroupConversation(source) {
  const words=numericAmounts(source.trim());
  const match=words.match(/(?:^|\s)(?:(?:ek|एक|a|new|naya)\s+)?(?:group|ग्रुप)\s+(.+?)\s+(?:naam ka|नाम का)\s+(?:jisme|jis mein|jismein|जिसमें)\s+([\s\S]+)$/iu);
  if(!match)return null;
  const name=match[1].trim(),body=match[2];
  const instruction=body.match(/^(?:maine|meine|mene|मैंने)\s+(.+?)\s+(?:rupay|rupaye|rupees?|रुपए|रुपये)\s+(?:khrcha|kharcha|kharch|खर्च)\s+(?:kia|kiya|kiye|किया|किए)\s+(?:and|aur|और)\s+(?:ye|yeh|यह|ये)\s+(.+?)\s+(?:m|mein|me|में)\s+(?:divide|split|बंटेगा|बाँटो)\s+(?:(?:hoga|होगा)\s+)?(?:equally|equal|barabar|बराबर)[।.!]*$/iu);
  if(!instruction)return {name,names:[],notes:null,issue:'Which people should be invited, and what expense should be reviewed?'};
  let amount;
  try{amount=parseMoney(instruction[1]);}catch{return {name,names:[],notes:null,issue:'What is the expense total?'};}
  const names=instruction[2].split(/\s*(?:,|\band\b|\baur\b|और)\s*/iu).map(s=>s.trim()).filter(Boolean);
  const ambiguous=names.some(n=>n.split(/\s+/u).length>2);
  return {name,names,
    notes:[{description:'',amountText:String(amount/100),payer:'@me',participants:names}],
    issue:ambiguous?'Separate each person’s name with “and” or a comma, then update the review.':''
  };
}
