// Spelling hints only, never amounts or earlier financial commands. UTF-8 byte bound also stays below 224 tokens.
export function speechVocabulary(values=[]){
  const seen=new Set(),terms=[];
  for(const value of Array.isArray(values)?values.flat(2):[]){
    if(typeof value!=='string'||value.includes('@')&&!/^@[a-z0-9_]{3,20}$/iu.test(value))continue;
    const term=value.replace(/^@/u,'').replace(/[^\p{L}\p{M}\d ._'’()&/-]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,60);
    if(!term||seen.has(term.toLowerCase()))continue;
    seen.add(term.toLowerCase());terms.push(term);if(terms.length===24)break;
  }
  return terms;
}
export function transcriptionPrompt(terms){
  if(terms===undefined)return null;
  if(!Array.isArray(terms)||terms.length>24||terms.some(t=>typeof t!=='string'||!t||t.length>60||t!==t.trim()||!/^[\p{L}\p{M}\d ._'’()&/-]+$/u.test(t)))throw Error('Invalid speech vocabulary.');
  let prompt='Names and dishes: ';
  for(const term of terms){const next=prompt+(prompt.endsWith(': ')?'':', ')+term;if(new TextEncoder().encode(next).length<=224)prompt=next;}
  return prompt.endsWith(': ')?null:prompt;
}
