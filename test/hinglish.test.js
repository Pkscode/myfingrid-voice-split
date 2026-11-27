import {test} from 'node:test';
import assert from 'node:assert/strict';
import {toHinglish} from '../public/hinglish.js';
import {VoiceFlow} from '../public/conversation.js';
import {seedState} from '../public/domain.js';
test('Hindi speech is displayed and parsed as Romanized Hinglish without translating its meaning',()=>{
  const text=toHinglish('मैंने डेढ़ सौ रुपये चाय के लिए दिए। राहुल शर्मा और मेरे बीच बराबर बांटो।');
  assert.equal(text,'maine 150 rupaye chai ke liye diye. Rahul Sharma aur mere beech barabar baanto.');
  const flow=new VoiceFlow({groups:seedState().groups,groupId:'flat',actors:new Map([['flat','priya']]),requestId:'roman',language:'hinglish'});
  assert.equal(flow.submit(text).preview,true);assert.equal(flow.draft.amount,15000);assert.equal(flow.draft.description,'chai');assert.deepEqual(flow.draft.participants,['rahul-s','priya']);
});
test('mixed-script amounts, confirmations and names remain usable and entirely Latin-script',()=>{
  for(const [input,expected] of [['खर्च सेव करो','kharcha save karo'],['यही शब्द इस्तेमाल करो','yehi shabd istemal karo'],['ढाई हजार रुपये','2500 rupaye'],['₹१२.३४ for चाय','₹12.34 for chai'],['Rahul Singh paid 900 for dinner','Rahul Singh paid 900 for dinner']])assert.equal(toHinglish(input),expected);
  const fallback=toHinglish('रोटी पुस्तक खरीद');assert.ok(fallback.length>0);assert.doesNotMatch(fallback,/[\u0900-\u097f]/u);
  assert.equal(toHinglish(toHinglish('मैंने नौ सौ रुपये दिए।')),toHinglish('मैंने नौ सौ रुपये दिए।'));
});

test('spoken amounts display as numeric rupees while ambiguous amounts remain reviewable',async()=>{
  const {numericAmounts}=await import('../public/numbers.js');
  for(const [words,digits] of [['I paid nine hundred rupees for dinner','I paid 900 rupees for dinner'],['नौ सौ रुपये खाने के लिए','900 रुपये खाने के लिए'],['dedh sau','150'],['twelve point zero one rupees','12.01 rupees'],['राशि ढाई हजार रुपये','राशि 2500 रुपये'],['12.345 rupees','12.345 rupees']])assert.equal(numericAmounts(words),digits);
});
test('singular rupaya heard in real speech is treated as currency, not part of the description',()=>{
  const text=toHinglish('मैंने डेढ़ सौ रुपया चाय के लिए दिए। राहुल शर्मा और मेरे बीच बराबर बांटो।');
  const f=new VoiceFlow({groups:seedState().groups,groupId:'flat',actors:new Map([['flat','priya']]),requestId:'singular',language:'hinglish'});
  assert.equal(f.submit(text).preview,true);assert.equal(f.draft.amount,15000);assert.equal(f.draft.description,'chai');
});
