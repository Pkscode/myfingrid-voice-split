import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedVoiceCommand} from '../public/shared-group-voice.js';
const stories=[
 'मैं एक ट्रिप पे जा रहा हूँ, जिसका नाम होगा कोडई. उस ग्रुप में लोग होंगे आशा, कबीर, मीरा और मैं. और मैंने हज़ार रुपये खर्चे हैं कैब राइड के लिए जो सब में स्प्लिट होगा.',
 'Main ek trip par ja raha hun jiska naam hoga Kodaikanal. Us group mein log honge Asha, Kabir, Meera aur main aur maine 1000 rupaye cab ke liye diye split equally between everyone.',
 'I am going on a trip whose name will be Kodaikanal. The group members will be Asha, Kabir, Meera and me and I paid 1000 rupees for a cab, split equally between everyone.'
];
for(const words of stories)test('a named trip with people and an expense stays in group review · '+words.slice(0,30),()=>{
 const result=sharedVoiceCommand(words,{groups:[{id:'existing',name:'Existing trip'}]});assert.equal(result?.kind,'create');assert.equal(result.spokenPeople.length,3);assert.equal(result.needsIntent,false);assert.equal(result.expenseNotes[0].amountText,'1000');assert.ok(result.expenseNotes[0].participants.includes('@me'));
});
test('damaged group noun and unclear money ask about intent and amount without inventing a member or cost',()=>{
 const words='मैं एक ड्रिप पर जा रहा हूँ जो क्रुप को नाम होगा कोडई उस क्रुप में लोग होंगे आशा, अज्ञात, मीरा और मैं और मैंने हजारों पर खर्चे हैं कैब राइड के लिए जो समय स्प्लिट होगा';
 const result=sharedVoiceCommand(words,{groups:[{id:'existing',name:'Existing trip'}]});assert.equal(result.kind,'create');assert.equal(result.needsIntent,true);assert.equal(result.name,'कोडई');assert.ok(result.spokenPeople.includes('अज्ञात'));assert.equal(result.expenseNotes[0].amountText,'');assert.match(result.expenseNotes[0].issue,/exact amount/);assert.equal(result.groupId,null);
});
for(const prefix of ['अगर ','नहीं ','maybe ','do not '])test('negated or hypothetical named trips never authorize membership · '+prefix,()=>{
 const result=sharedVoiceCommand(prefix+stories[0]);assert.equal(result.blocked,true);assert.equal(result.handles.length,0);
});

test('a narrated trip with explicit @usernames can resolve accounts by voice without a typed lookup',()=>{const r=sharedVoiceCommand('I am starting a trip whose name will be Kerala. Group members will be @asha, @kabir and me and I paid 500 rupees for dinner, split equally between everyone.');assert.deepEqual(r.handles,['asha','kabir']);assert.deepEqual(r.spokenPeople,['@asha','@kabir']);assert.equal(r.expenseNotes[0].amountText,'500');assert.ok(r.expenseNotes[0].participants.includes('@me'));});

test('a declaration about an existing group needs explicit new-group intent',()=>{
 const r=sharedVoiceCommand('I already have a group whose name is Kerala. Group members are Asha, Kabir and me and I paid 500 rupees for dinner, split equally between everyone.');assert.equal(r.needsIntent,true);
});

for(const [people,payer,want] of [['Asha, Kabir, Meera','Asha has made an expense of','Asha'],['me, Kabir, Meera','I have made an expense of','@me']])test('English compound group creation preserves membership and its expense through complete word edits · '+payer,()=>{
 const r=sharedVoiceCommand('So I want to create a group named Ooty and create a shared expense between '+people+'. '+payer+' 1200 rupees on train tickets.');
 assert.equal(r.kind,'create');assert.equal(r.blocked,false);assert.equal(r.name,'Ooty');assert.deepEqual(r.spokenPeople,people.split(', ').filter(n=>n!=='me'));assert.equal(r.expenseNotes[0].payer,want);assert.equal(r.expenseNotes[0].amountText,'1200');assert.equal(r.expenseNotes[0].description,'train tickets');assert.equal(r.expenseNotes[0].participants.length,3);assert.ok(r.expenseNotes[0].issue);
});

test('a new-group story retains separate expense clauses and does not leak the second scope into the first',()=>{
 const r=sharedVoiceCommand('I am going on a trip whose name will be Kochi. Group members will be Asha, Kabir, Meera and me and Asha paid 900 rupees for dinner split equally between Asha and Kabir. Meera paid 500 rupees for cab split equally between everyone.');
 assert.equal(r.expenseNotes.length,2);assert.deepEqual(r.expenseNotes.map(n=>n.amountText),['900','500']);assert.deepEqual(r.expenseNotes[0].participants,['Asha','Kabir']);assert.equal(r.expenseNotes[1].participants.length,4);assert.notEqual(r.expenseNotes[0].sourceText,r.expenseNotes[1].sourceText);
});

for(const tail of ['I paid 900 rupees for cab split equally between all three of us','I paid 900 rupees for cab split equally between everyone except Kabir'])test('a declared group retains uncertainty instead of dropping a member · '+tail,()=>{
 const r=sharedVoiceCommand('I am going on a trip whose name will be Kochi. Group members will be Asha, Kabir, Meera and me and '+tail+'.');assert.deepEqual(r.expenseNotes[0].participants,[]);assert.ok(r.expenseNotes[0].issue);
});


test('create a new named group between people retains membership without treating members as bill consumers',()=>{
 const words='Create a new group called Konkan between me, Nisha and Arjun. And I have done a transaction of 1000 rupees for the cab to be split between me and Nisha. Rest Nisha has done a transaction of 500, split between Nisha and Arjun.';
 const proposal=sharedVoiceCommand(words);assert.equal(proposal.name,'Konkan');assert.deepEqual(proposal.spokenPeople,['Nisha','Arjun']);assert.equal(proposal.expenseNotes.length,1);assert.match(proposal.expenseNotes[0].sourceText,/1000.*500/);assert.match(proposal.expenseNotes[0].issue,/Restate/);assert.deepEqual(proposal.expenseNotes[0].participants,[]);
});


test('an unpunctuated self-paid expense is separate from the spoken member list',()=>{
 for(const verb of ["I've added an expense",'I have done a transaction','I paid']){
  const text='Create a group named Bay between me, kabir and Nisha and '+verb+' named cab for 1000s',r=sharedVoiceCommand(text);
  assert.equal(r.name,'Bay');assert.deepEqual(r.spokenPeople,['kabir','Nisha']);assert.match(r.expenseNotes[0].sourceText,/1000s/);assert.equal(r.expenseNotes[0].amountText,'');
 }
});
