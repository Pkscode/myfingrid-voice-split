import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareWords} from '../public/auto-language.js';
import {VoiceFlow} from '../public/conversation.js';
import {seedState} from '../public/domain.js';

test('language follows English, Hindi and Hinglish words without a selection',()=>{
  assert.deepEqual(prepareWords('I paid 150 rupees for tea.'),{language:'en',text:'I paid 150 rupees for tea.'});
  const hi=prepareWords('मैंने डेढ़ सौ रुपये चाय के लिए दिए।');assert.equal(hi.language,'hi');assert.match(hi.text,/150/);assert.match(hi.text,/चाय/);
  const mixed=prepareWords('Maine dedh sau rupaye chai ke liye diye. Split equally between Rahul Sharma and me.');assert.equal(mixed.language,'hinglish');assert.match(mixed.text,/150/);
  assert.equal(prepareWords('I paid १५० rupees for tea.').language,'en');
});
test('spoken Hindi uses Latin letters and numeric amounts; names retain the current language',()=>{
  const spoken=prepareWords('मैंने डेढ़ सौ रुपये चाय के लिए दिए।',{spoken:true});assert.equal(spoken.language,'hinglish');assert.match(spoken.text,/maine 150 rupaye chai ke liye diye/i);assert.doesNotMatch(spoken.text,/[\u0900-\u097f]/u);
  for(const fallback of ['en','hi','hinglish'])assert.equal(prepareWords('Rahul Sharma',{fallback}).language,fallback);
  assert.equal(prepareWords('What do I owe?',{fallback:'hi'}).language,'en');
  assert.equal(prepareWords('group Party with Priyansh and Piyush',{fallback:'hinglish'}).language,'en');
});
test('automatic presentation language keeps uncertain words gated and confirmation fresh',()=>{
  const f=new VoiceFlow({groups:seedState().groups,groupId:'flat',actors:new Map([['flat','priya']]),requestId:'auto-language'});
  const ticket=f.ticket(),words=prepareWords('मैंने 150 रुपये चाय के लिए दिए। राहुल शर्मा और मेरे बीच बराबर बांटो।',{spoken:true});
  f.language=words.language;assert.deepEqual(f.receiveSpeech(words.text,null,ticket),{});assert.ok(f.pending);assert.notEqual(f.phase,'preview');
  f.acceptTranscript(words.text);assert.equal(f.phase,'preview');assert.equal(f.draft.amount,15000);assert.equal(f.draft.participants.length,2);
  assert.deepEqual(f.receiveSpeech('kharcha save karo',.99,ticket),{});assert.equal(f.phase,'preview');
  const fresh=f.ticket();assert.equal(f.receiveSpeech('kharcha save karo',.99,fresh).save,true);
});
