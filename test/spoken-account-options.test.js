import test from 'node:test';import assert from 'node:assert/strict';
import {spokenAccountOptions} from '../public/spoken-account-options.js';
const profile={id:'owner',handle:'meera',displayName:'Meera'},a={profileId:'a',handle:'kabir',displayName:'Kabir Das'},b={profileId:'b',handle:'kabir_two',displayName:'Kabir Das'};
test('literal known handles deduplicate by stable profile, while duplicate display names remain choices',()=>{
 let r=spokenAccountOptions('KABIR',[{members:[a]},{members:[a]}],profile);assert.equal(r.knownExact.id,'a');assert.equal(r.matches.length,1);
 r=spokenAccountOptions('Kabir Das',[{members:[a,b]}],profile);assert.equal(r.matches.length,2);assert.equal(r.knownExact,null);assert.equal(r.handle,null);
 assert.equal(spokenAccountOptions('@kabir',[{members:[a,b]}],profile).knownExact.id,'a');
 const hindi=spokenAccountOptions('कबीर',[{members:[a]}],profile);assert.equal(hindi.matches[0].id,'a');assert.equal(hindi.knownExact,null);
});
test('unknown names only try a literal valid username, without guessing spaces, spelling or transliteration',()=>{
 for(const name of ['Nisha Das','किरण','ab']){const r=spokenAccountOptions(name,[],profile);assert.equal(r.handle,null);assert.deepEqual(r.matches,[]);}
 assert.equal(spokenAccountOptions('Nisha',[],profile).handle,'nisha');assert.equal(spokenAccountOptions('Kabeer',[{members:[a]}],profile).knownExact,null);
 assert.equal(spokenAccountOptions('meera',[],profile).knownExact.id,'owner');
});
