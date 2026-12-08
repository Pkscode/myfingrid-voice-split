import {romanize} from './hinglish.js';

// Honorifics and titles people add when speaking about someone; they are never part of the match.
const honorifics=new Set('mr mrs ms miss dr shri shree sri smt ji jee bhai bhaiya bhaiyya bhaisaab sahab saab saheb sir madam seth sethji didi uncle aunty auntie'.split(' '));
export function simplifyName(text){
  const words=romanize(String(text)).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z\s]/g,' ').split(/\s+/).filter(Boolean);
  const kept=words.filter(word=>!honorifics.has(word));
  return (kept.length?kept:words).join(' ');
}
// Spelling-independent key: Nehaa/Neha, Rahool/Rahul, Pooja/Puja, Zoya/Joya, Fatima/Phatima.
export function soundKey(text){
  return simplifyName(text).split(' ').map(word=>word.replace(/aa/g,'a').replace(/ee/g,'i').replace(/oo/g,'u').replace(/w/g,'v').replace(/ph/g,'f').replace(/z/g,'j').replace(/(.)\1+/g,'$1').replace(/(.)h$/,'$1')).join(' ');
}
export function jaroWinkler(a,b){
  if(a===b)return 1;
  if(!a||!b)return 0;
  const window=Math.max(0,Math.floor(Math.max(a.length,b.length)/2)-1),hitA=[],hitB=[];
  let matches=0;
  for(let i=0;i<a.length;i++)for(let j=Math.max(0,i-window);j<Math.min(b.length,i+window+1);j++){
    if(hitB[j]||a[i]!==b[j])continue;
    hitA[i]=hitB[j]=true;matches++;break;
  }
  if(!matches)return 0;
  let transpositions=0;
  for(let i=0,j=0;i<a.length;i++){
    if(!hitA[i])continue;
    while(!hitB[j])j++;
    if(a[i]!==b[j])transpositions++;
    j++;
  }
  const jaro=(matches/a.length+matches/b.length+(matches-transpositions/2)/matches)/3;
  let prefix=0;while(prefix<4&&a[prefix]===b[prefix])prefix++;
  return jaro+prefix*.1*(1-jaro);
}
const LIKELY=.88;
// people: [{id, name, aliases?}]. Exact names, aliases or a single name word resolve (more than one is ambiguous).
// Sound-alike names are only returned as suggestions; the caller must show them and wait for a tap.
export function matchNames(heard,people){
  const value=simplifyName(heard);
  if(!value)return {exact:[],suggestions:[]};
  const forms=person=>[person.name,...(person.aliases||[])].map(simplifyName).filter(Boolean);
  const exact=people.filter(person=>forms(person).some(form=>form===value||!value.includes(' ')&&form.split(' ').includes(value)));
  if(exact.length)return {exact,suggestions:[]};
  const key=soundKey(value);
  const suggestions=people.map(person=>{
    const score=Math.max(...forms(person).flatMap(form=>{
      const candidates=value.includes(' ')?[form]:[form,...form.split(' ')];
      return candidates.map(candidate=>soundKey(candidate)===key?1:jaroWinkler(value,candidate));
    }));
    return {person,score};
  }).filter(found=>found.score>=LIKELY).sort((a,b)=>b.score-a.score).slice(0,3);
  return {exact:[],suggestions};
}
