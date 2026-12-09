import {test} from 'node:test';
import assert from 'node:assert/strict';
import {VoiceFlow} from '../public/conversation.js';
import {seedState,commitDraft,validateDraft} from '../public/domain.js';
import {prepareWords} from '../public/auto-language.js';
const groups=seedState().groups;
const make=()=>new VoiceFlow({groups,groupId:'flat',actors:new Map([['flat','priya']]),requestId:'natural-a'});
const cases=[
 ['I spent ₹450 on lunch. Split it evenly with Rahul Sharma and Priya.',45000,'lunch','priya',['rahul-s','priya']],
 ['I spent ₹450 on lunch. Split it evenly with Rahul Sharma.',45000,'lunch','priya',['rahul-s','priya']],
 ['मैंने १५० रुपये चाय के लिए दिए। राहुल शर्मा और मेरे बीच बराबर बाँट दो।',15000,'चाय','priya',['rahul-s','priya']],
 ['I spent 450 rupees on lunch. Split it evenly between Rahul Sharma and me.',45000,'lunch','priya',['rahul-s','priya']],
 ['Rahul Sharma covered ₹900 for dinner; divide equally among Rahul Sharma, Rahul Singh and me.',90000,'dinner','rahul-s',['rahul-s','rahul-r','priya']],
 ['The dinner bill was ₹900. I paid it. Share it equally between Rahul Sharma and me.',90000,'dinner','priya',['rahul-s','priya']],
 ['Add an expense: Rahul Sharma paid ₹900 for dinner, split it equally with Rahul Sharma and me.',90000,'dinner','rahul-s',['rahul-s','priya']],
 ['Rahul Sharma paid for dinner ₹900. Split equally between Rahul Sharma and me.',90000,'dinner','rahul-s',['rahul-s','priya']],
 ['Maine dinner pe 900 rupaye kharch kiye. Rahul Sharma aur mere beech barabar baant do.',90000,'dinner','priya',['rahul-s','priya']],
 ['Rahul Sharma ne dinner ka bill 900 rupaye pay kiya. Rahul Sharma, Rahul Singh aur mere beech equally divide kar do.',90000,'dinner','rahul-s',['rahul-s','rahul-r','priya']],
 ['Chai ke liye maine dedh sau rupaye diye. Rahul Sharma aur mere beech barabar baant do.',15000,'Chai','priya',['rahul-s','priya']],
 ['मैंने खाने पर ९०० रुपये खर्च किए। राहुल शर्मा और मेरे बीच बराबर बाँट दो।',90000,'खाने','priya',['rahul-s','priya']],
 ['राहुल शर्मा ने रात के खाने का बिल ९०० रुपये दिया। राहुल शर्मा, राहुल सिंह और मेरे बीच बराबर बाँट दो।',90000,'रात के खाने','rahul-s',['rahul-s','rahul-r','priya']],
 ['चाय के लिए मैंने डेढ़ सौ रुपये दिए। राहुल शर्मा और मेरे बीच बराबर बांट दो।',15000,'चाय','priya',['rahul-s','priya']],
 ['Maine dinner pe 900 rupaye diye aur Rahul Sharma aur mere beech barabar baant do',90000,'dinner','priya',['rahul-s','priya']],
];
test('everyday English, Hindi and Hinglish phrases produce exact, attributed previews',()=>{
 for(const [text,amount,description,payer,participants] of cases){
  const f=make();assert.deepEqual(f.submit(text),{preview:true},text+' -> '+f.session?.field);
  assert.equal(f.draft.amount,amount,text);assert.equal(f.draft.description,description,text);assert.equal(f.draft.paidById,payer,text);assert.equal(f.draft.actorId,'priya');assert.deepEqual(f.draft.participants,participants,text);validateDraft(f.draft,groups);
 }
});
test('natural phrases still clarify unknown/duplicate names, omitted participants and unsupported intent',()=>{
 for(const [text,field] of [
  ['Rahul covered ₹900 for dinner. Split evenly between Rahul Sharma and me.','payer'],
  ['I spent ₹900 on dinner. Split equally between Rohan and me.','member'],
  ['I spent ₹900 on dinner. Split it evenly.','participants'],
  ['I spent ₹900 on dinner with Rahul Sharma and me.','method'],
  ['I spent ₹900 on dinner. Split equally among everyone except Rohan.','member'],
  ['I spent ₹900 on dinner. Do not split equally between Rahul Sharma and me.','method'],
  ['Maine dinner pe 900 rupaye diye. Rahul Sharma aur mere beech barabar mat baanto.','method'],
  ['I paid 300 for lunch and paid 600 for dinner. Split equally between Rahul Sharma and me.','amount'],
 ]){const f=make();f.submit(text);assert.equal(f.session?.field,field,text);assert.notEqual(f.phase,'preview',text);assert.equal(f.submit('confirm expense').save,undefined);}
});
test('everyone except a named member is an equal split among the rest (Phase 2)',()=>{
 const f=make();f.submit('I spent ₹900 on dinner. Split equally among everyone except Rahul Singh.');assert.equal(f.phase,'preview',f.detail);
 assert.deepEqual(f.draft.participants,['you','rahul-s','priya']);assert.equal(f.draft.method,'equal');assert.equal(f.draft.split,undefined);
 assert.deepEqual(validateDraft(f.draft,groups).map(s=>s.amount),[30000,30000,30000]);
});
test('editing a parsed preview invalidates confirmation and recalculates through the same ledger path',()=>{
 const state=seedState(),f=make();f.submit(cases[0][0]);const old=f.ticket();
 const edit=f.editPreview();assert.equal(edit.amount,45000);assert.equal(f.phase,'entry');assert.equal(f.editPreview(),null);
 assert.equal(f.receiveSpeech('confirm expense',.99,old).save,undefined);assert.equal(f.submit('confirm expense').save,undefined);
 assert.throws(()=>f.manual({...edit,amount:0}));assert.equal(f.phase,'entry');f.detail='Invalid total';
 f.manual({...edit,amount:1001,description:'Tea revised',paidById:'rahul-r',participants:['priya','rahul-r']});assert.equal(f.phase,'preview');assert.equal(f.detail,'');assert.equal(f.submit('confirm expense',old).save,undefined);
 assert.equal(state.expenses.length,seedState().expenses.length);
 const saved=commitDraft(state,f.submit('confirm expense').draft),expense=saved.expenses.at(-1);
 assert.equal(expense.description,'Tea revised');assert.equal(expense.createdById,'priya');assert.equal(expense.paidById,'rahul-r');assert.deepEqual(expense.shares.map(s=>s.amount),[500,501]);
});

test('dates and money boundaries do not corrupt descriptions or invent totals',()=>{
 const f=make();f.submit('The dinner bill was ₹900 on Monday. I paid it. Split equally between Rahul Sharma and me.');assert.equal(f.session.field,'date');assert.equal(f.draft.description,'dinner');
 f.submit('2026-11-27');assert.equal(f.phase,'preview');assert.equal(f.draft.description,'dinner');
 const explicit=make();explicit.submit('I paid ₹150 for tea with milk. Split equally between Rahul Sharma and me.');assert.equal(explicit.phase,'preview');assert.deepEqual(explicit.draft.participants,['rahul-s','priya']);
 const word=make();word.submit('I paid phone rupees for tea. Split equally between Rahul Sharma and me.');assert.equal(word.session.field,'amount');
});

test('“maine” after a group name is the speaker paying; a named payer or “ko” is not',async()=>{
 const {WorkspaceFlow}=await import('../public/workspace-voice.js');
 const flow=()=>{const state=seedState();return new WorkspaceFlow({state,groups:state.groups,groupId:'flat',actors:new Map([['flat','priya']]),requestId:'maine-a',language:'hinglish',contextGroup:true});};
 for(const text of ['Flatmates mein maine 150 rupaye chai ke liye diye, Rahul Sharma aur Priya ke beech barabar baanto','Flatmates group mein maine bhi 150 rupaye chai pe kharch kiye, Rahul Sharma aur Priya ke beech barabar baanto']){
  const f=flow();assert.deepEqual(f.submit(text),{preview:true},text+' -> '+f.session?.field);
  const draft=f.voice?.draft??f.draft;assert.equal(draft.paidById,'priya',text);assert.equal(draft.amount,15000,text);assert.equal(draft.description,'chai',text);assert.deepEqual(draft.participants,['rahul-s','priya'],text);
 }
 const named=flow();named.submit('Flatmates mein Rahul Sharma ne 150 rupaye chai ke liye diye, Rahul Sharma aur Priya ke beech barabar baanto');
 assert.notEqual((named.voice?.draft??named.draft).paidById,'priya');
 const given=make();given.submit('Kal raat dinner tha, phir maine Rahul Sharma ko 500 rupaye diye. Rahul Sharma aur mere beech barabar baanto.');
 assert.notEqual(given.phase,'preview');assert.equal(given.draft.paidById??null,null);
});
test('spoken Hindi normalization retains the meaning of natural bill and spending phrases',()=>{
 for(const [text,amount,,payer,participants] of cases.filter(c=>/[\u0900-\u0963]/u.test(c[0]))){
  const f=make(),words=prepareWords(text,{spoken:true});f.language=words.language;
  assert.deepEqual(f.submit(words.text),{preview:true},words.text+' -> '+f.session?.field);
  assert.equal(f.draft.amount,amount);assert.equal(f.draft.paidById,payer);assert.deepEqual(f.draft.participants,participants);
 }
});
