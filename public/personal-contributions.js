import {parseMoney,numberToken} from './numbers.js';
import {splitEqual,today} from './domain.js';

// Each contribution is saved as an explicit entry in the existing atomic expense batch.
// Column totals preserve the bill's consumption shares, including every residual paisa.
export function allocateContributions(contributions, shares) {
  const remaining=shares.map(s=>({...s}));
  let total=remaining.reduce((n,s)=>n+s.amount,0);
  if(!Number.isSafeInteger(total)||total<=0||
    shares.some(s=>!Number.isSafeInteger(s.amount)||s.amount<0)||new Set(shares.map(s=>s.memberId)).size!==shares.length||
    !contributions.length||contributions.reduce((n,c)=>n+c.amount,0)!==total||
    contributions.some(c=>!Number.isSafeInteger(c.amount)||c.amount<=0))throw Error('Contributions must equal the bill total.');
  return contributions.map(contribution=>{
    const quantities=remaining.map(s=>Number(BigInt(s.amount)*BigInt(contribution.amount)/BigInt(total)));
    let residual=contribution.amount-quantities.reduce((a,b)=>a+b,0);
    const order=remaining.map((s,i)=>({i,remainder:BigInt(s.amount)*BigInt(contribution.amount)%BigInt(total)}))
      .sort((a,b)=>a.remainder===b.remainder?a.i-b.i:a.remainder>b.remainder?-1:1);
    for(const {i} of order)if(residual&&quantities[i]<remaining[i].amount){quantities[i]++;residual--;}
    if(residual)throw Error('Contribution allocation did not reconcile.');
    const result=remaining.map((s,i)=>({memberId:s.memberId,amount:quantities[i]}));
    remaining.forEach((s,i)=>{s.amount-=quantities[i];});
    total-=contribution.amount;
    return result;
  });
}

export function contributionRows(source,group,actor,accounts) {
  const words=source;
  const money=String.raw`(?:(?:₹|rs\.?|inr)\s*)?${numberToken}(?:[ -]+${numberToken}|\s+and\s+${numberToken})*(?:\s*(?:rupees?|rupaye|रुपये|रुपए))?`;
  const header=words.match(new RegExp('^for (?:the )?(?:('+money+') )?(.+?)(?: bill)?[,.:]\\s*([\\s\\S]+)$','iu'))||
    words.match(new RegExp('^(.+?)\\s+(?:ka|का)\\s+(?:bill|बिल)\\s+('+money+')\\s+(?:hai|tha|है|था)[,।.:]\\s*([\\s\\S]+)$','iu'));
  if(!header)return null;
  const hindi=!/^for\b/iu.test(words);
  const description=(hindi?header[1]:header[2]).trim(),totalWords=hindi?header[2]:header[1];
  const body=header[3];
  const scope=body.match(/[,.;।]\s*(?:split|divide)\s+(?:it\s+)?equally\s+(?:between|among|across)\s+(.+?)[.!।]*$/iu);
  if(!scope||/\b(?:same|single)\s*$/iu.test(description))return null;
  const credits=body.slice(0,scope.index).split(/\s+(?:and|aur|और)\s+(?=(?:(?:maine|मैंने)\s+|[\p{L}\p{M}]+\s+(?:paid|contributed|put in|ne|ने)\s+))/iu);
  if(credits.length<2||credits.length>10)return null;
  const resolve=name=>/^(?:i|maine|मैंने)$/iu.test(name)?actor:accounts.get(name.toLowerCase())?.profileId;
  const contributions=credits.map(clause=>{
    const match=clause.trim().match(new RegExp('^([\\p{L}\\p{M}]+) (?:paid|contributed|put in) ('+money+')$','iu'))||
      clause.trim().match(new RegExp('^(maine|मैंने|[\\p{L}\\p{M}]+ (?:ne|ने)) ('+money+') (?:diye|दिए|दिये)$','iu'));
    if(!match)return null;
    try{return {payer:resolve(match[1].replace(/\s+(?:ne|ने)$/iu,'')),amount:parseMoney(match[2])};}catch{return null;}
  });
  if(contributions.some(c=>!c?.payer))return null;
  if(!totalWords&&new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])'+money+'(?![\\p{L}\\p{M}\\p{N}_])','iu').test(description)){
    return [{description,amountText:'',payer:'',participants:[],split:null,date:today(),unresolvedNames:[],
      needsClarification:'Is the number in the bill description its total or a reference? State the total explicitly.',issue:'Check the bill total.'}];
  }
  const sum=contributions.reduce((n,c)=>n+c.amount,0);
  if(!Number.isSafeInteger(sum)||sum<=0||sum>1000000000)return null;
  let total;
  try{total=totalWords?parseMoney(totalWords):sum;}catch{return null;}
  if(total!==sum)return [{description,amountText:String(total/100),payer:'',participants:[],split:null,date:today(),unresolvedNames:[],
    needsClarification:'The contributions do not add up to the bill total. Check each payment.',issue:'Check the bill total.'}];
  const target=scope[1].trim().replace(/[.!।]+$/u,'');
  let participants;
  if(/^(?:everyone|all members)$/iu.test(target))participants=group.members.map(p=>p.profileId);
  else{
    participants=target.split(/\s*(?:,|\band\b|\baur\b|और)\s*/iu).map(resolve);
    if(participants.some(p=>!p)||new Set(participants).size!==participants.length)return null;
  }
  const shares=splitEqual(total,participants,contributions[0].payer);
  const allocations=allocateContributions(contributions,shares);
  return contributions.map((c,i)=>({description:description+' · contribution '+(i+1)+'/'+contributions.length,
    amountText:String(c.amount/100),payer:c.payer,participants:[...participants],date:today(),
    split:{method:'exact',entries:allocations[i]},unresolvedNames:[],needsClarification:'',mustReview:false,issue:''}));
}
