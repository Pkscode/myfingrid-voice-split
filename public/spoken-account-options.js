import {exactHandle} from './shared-group-rules.js';
import {normalizedName} from './language.js';
import {toDevanagari} from './hinglish.js';

// Only literal handles and aliases already supplied by accepted account memberships.
// Unknown speech is never transliterated/fuzzy-matched into a global account search.
export function spokenAccountOptions(name,groups,profile){
 let handle=null;try{handle=exactHandle(name);}catch{}
 const people=new Map();
 for(const p of groups.flatMap(g=>g.members||[]))if(p.profileId&&p.handle)people.set(p.profileId,{id:p.profileId,handle:p.handle,displayName:p.displayName});
 if(profile?.id)people.set(profile.id,{id:profile.id,handle:profile.handle,displayName:profile.displayName});
 const explicit=String(name).trim().startsWith('@'),fold=normalizedName(name);
 const matches=[...people.values()].filter(p=>explicit?p.handle===handle:[p.handle,p.displayName,toDevanagari(p.displayName||p.handle)].filter(Boolean).some(alias=>normalizedName(alias)===fold));
 return {handle,matches,explicit,knownExact:matches.length===1&&matches[0].handle===handle?matches[0]:null};
}
