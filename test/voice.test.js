import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedState, commitDraft, validateState, balances } from '../public/domain.js';
import { parseMoney, amountIn } from '../public/numbers.js';
import { VoiceFlow, begin, answer, balanceText } from '../public/conversation.js';
import { matchMember, memberName } from '../public/language.js';
const groups=seedState().groups;
const example='Rahul Sharma paid ₹900 for dinner. Split equally between Rahul Sharma, Rahul Singh and me.';
const make=(options={})=>new VoiceFlow({groups,groupId:'flat',actors:new Map([['flat','priya']]),requestId:'voice-a',...options});
test('everyday English, Hindi, Hinglish and mixed digits use exact paise',()=>{
  for(const [s,n] of [['सौ',10000],['sau',10000],['हज़ार',100000],['nine hundred',90000],['नौ सौ',90000],['nau sau',90000],['dedh sau',15000],['डेढ़ सौ',15000],['dhai hazaar',250000],['ढाई हजार',250000],['saadhe teen sau',35000],['साढ़े तीन सौ',35000],['सवा सौ',12500],['paune teen sau',27500],['एक लाख बीस हजार',12000000],['₹१,२००.५०',120050],['twelve point zero one',1201],['बारह दशमलव शून्य एक',1201],['0.01',1]])assert.equal(parseMoney(s),n,s);
  for(const s of ['12.345','१२.३४५','minus five','saadhe','dedh two sau','one thousand thousand','one or two','-₹3'])assert.throws(()=>parseMoney(s),s);
  for(const s of ['paid 100 rupees and 200 rupees','paid minus 100 rupees','paid 12.345 rupees'])assert.throws(()=>amountIn(s),s);
});
test('all language styles preserve descriptions and separate speaker from payer',()=>{
  for(const [language,text,description] of [
    ['en',example,'dinner'],
    ['hi','राहुल शर्मा ने नौ सौ रुपये खाने के लिए दिए। राहुल शर्मा और राहुल सिंह और मैं के बीच बराबर बांटो।','खाने'],
    ['hinglish','Rahul Sharma ne nau sau rupaye dinner ke liye diye. Rahul Sharma aur Rahul Singh aur me ke beech barabar baanto.','dinner'],
    ['en','Rahul Sharma paid ₹९०० for खाना. Split equally between राहुल शर्मा, Rahul Singh and me.','खाना']]){
    const f=make({language});assert.deepEqual(f.submit(text),{preview:true},text);
    assert.equal(f.draft.amount,90000);assert.equal(f.draft.description,description);
    assert.equal(f.draft.actorId,'priya');assert.equal(f.draft.paidById,'rahul-s');
    assert.deepEqual(f.draft.participants,['rahul-s','rahul-r','priya']);
    const s=commitDraft(seedState(),f.submit(language==='hi'?'खर्च सेव करो':language==='hinglish'?'kharcha save karo':'confirm expense').draft);
    assert.equal(s.expenses.at(-1).createdById,'priya');assert.deepEqual(s.expenses.at(-1).shares.map(s=>s.amount),[30000,30000,30000]);validateState(s);
  }
});
test('identity is scoped to each group and pronouns resolve to it only',()=>{
  const actors=new Map(),f=make({actors});assert.equal(f.phase,'identity');
  f.submit(example);assert.equal(f.phase,'identity');f.choose('priya');assert.equal(f.phase,'preview');assert.equal(f.actorId,'priya');
  const other=make({actors,groupId:'trip'});assert.equal(other.phase,'identity');other.submit('Asha');assert.equal(other.actorId,'asha');assert.equal(actors.get('flat'),'priya');
  assert.equal(matchMember('मैंने',groups[0],'priya')[0].id,'priya');assert.equal(memberName(groups[0].members[0]),'Guest member');assert.deepEqual(matchMember('You',groups[0]),[]);
});
test('unknown and duplicate names clarify, participants never silently default',()=>{
  const f=make();f.submit(example.replace('Rahul Sharma paid','Rahul paid'));assert.equal(f.session.field,'payer');assert.equal(f.choices.length,2);
  f.submit('Rahul Singh');assert.equal(f.phase,'preview');assert.equal(f.actorId,'priya');assert.equal(f.draft.paidById,'rahul-r');
  const u=make();u.submit(example.replace('Rahul Singh and me','Rohan and me'));assert.equal(u.session.field,'member');assert.equal(u.phase,'clarification');u.submit('Rohan');assert.equal(u.phase,'clarification');u.choose('rahul-r');assert.equal(u.phase,'preview');
  const p=make();p.submit('I paid 100 rupees for tea equally');assert.equal(p.session.field,'participants');p.choose('everyone');assert.equal(p.phase,'preview');assert.equal(p.draft.participants.length,4);
  const m=make();m.submit('I paid 100 rupees for tea between me and Priya');assert.notEqual(m.phase,'preview');
});
test('one focused clarification, unsupported splits and ambiguous dates require repair',()=>{
  let s=begin('I paid 100 rupees for tea','flat',groups,'x',null,'priya');assert.equal(s.field,'participants');
  s=answer(s,'Rahul Sharma and me',groups);assert.equal(s.field,'method');s=answer(s,'equally',groups);assert.equal(s.ready,true);
  const f=make();f.submit(example.replace('equally','unequally'));assert.equal(f.session.field,'method');assert.notEqual(f.phase,'preview');
  const d=make();d.submit(example+' kal');assert.equal(d.session.field,'date');d.submit('2026-02-29');assert.notEqual(d.phase,'preview');d.submit('2026-11-27');assert.equal(d.phase,'preview');
});
test('only fresh, exact confirmation can produce a save action',()=>{
  const f=make();assert.equal(f.submit('confirm expense').save,undefined);
  const early=f.ticket();f.submit(example);assert.equal(f.submit('confirm expense',early).save,undefined);
  assert.equal(f.submit('yes').save,undefined);assert.equal(f.submit('haan').save,undefined);
  f.manual({groupId:'flat',description:'tea',amount:100,date:'2026-11-27',paidById:'priya',participants:['priya'],requestId:'x'});
  const fresh=f.ticket();assert.equal(f.receiveSpeech('confirm expense',.99,fresh).save,true);
  assert.deepEqual(f.receiveSpeech('confirm expense',.99,fresh),{});assert.equal(f.submit('confirm expense').save,undefined);
});
test('uncertain transcripts need explicit review, including uncertain confirmations',()=>{
  const f=make();f.receiveSpeech(example,null,f.ticket());assert.equal(f.session,null);assert.ok(f.pending);
  f.acceptTranscript();assert.equal(f.phase,'preview');
  f.receiveSpeech('confirm expense',.2,f.ticket());assert.notEqual(f.phase,'saving');assert.ok(f.pending);
  assert.equal(f.receiveSpeech('use these words',null,f.ticket()).save,true);
  const g=make();g.receiveSpeech('confirm expense',null,g.ticket());g.acceptTranscript();assert.notEqual(g.phase,'saving');
});
test('cancellation, language change, close and duplicate callbacks invalidate listening turns',()=>{
  for(const action of [f=>f.submit('cancel'),f=>f.close(),f=>f.setLanguage('hi')]){
    const f=make(),ticket=f.ticket();action(f);assert.deepEqual(f.receiveSpeech(example,.99,ticket),{});assert.equal(f.session,null);
  }
  const f=make(),ticket=f.ticket();f.receiveSpeech(example,.99,ticket);assert.deepEqual(f.receiveSpeech('confirm expense',.99,ticket),{});assert.equal(f.phase,'preview');
});
test('corrections keep creator, record correcting member, reject stale versions and keep legacy unattributed',()=>{
  const f=make();f.submit(example);const created=commitDraft(seedState(),f.submit('confirm expense').draft),e=created.expenses.at(-1);
  const edit=make({expense:e,actors:new Map([['flat','rahul-r']]),requestId:'edit-a'});edit.submit('amount to 1200');assert.equal(edit.phase,'preview');const change=edit.submit('confirm expense').draft;
  const next=commitDraft(created,change);assert.equal(next.expenses.at(-1).createdById,'priya');assert.equal(next.expenses.at(-1).updatedById,'rahul-r');assert.throws(()=>commitDraft(next,{...change,requestId:'edit-b'}));
  const legacy=make({expense:seedState().expenses[0],requestId:'old-edit'});legacy.submit('amount to 100');const old=commitDraft(seedState(),legacy.submit('confirm expense').draft);assert.equal(old.expenses[0].createdById,undefined);assert.equal(old.expenses[0].updatedById,'priya');validateState(old);
  for(const field of ['actorId','createdById','updatedById']){const bad=structuredClone(next);bad.expenses[0][field]='meera';assert.throws(()=>validateState(bad));}
});
test('balance queries clarify identity and use saved group-scoped mathematics',()=>{
  const f=make({actors:new Map()});f.submit('What do I owe?');assert.equal(f.phase,'identity');assert.equal(f.choose('priya').balance,true);
  assert.match(balanceText(seedState(),'flat','priya'),/Priya: You receive \+₹240/);
  assert.throws(()=>balanceText(seedState(),'trip','priya'));
  const s=seedState(),before=balances(s,'flat');const g=make();g.submit(example);assert.deepEqual(balances(s,'flat'),before);assert.equal(g.submit('What do I owe?').balance,undefined);
});
test('explicit group clarification does not loop and drafts cannot change groups',()=>{
  const f=make();f.submit('What do I owe in Goa weekend?');assert.equal(f.phase,'identity');const a=f.choose('asha');assert.equal(a.balance,true);assert.equal(a.groupId,'trip');
  const u=make();u.submit('What do I owe in another group');assert.equal(u.phase,'group');assert.equal(u.choose('flat').balance,true);
  const d=make();d.submit(example);d.submit('What do I owe in Goa weekend?');assert.equal(d.groupId,'flat');assert.equal(d.actorId,'priya');
});

test('explicit dates do not become negative amounts and other dates are clarified',()=>{
  for(const text of [example+' on Monday',example+' कल',example+' on 2026-11-27 and 2026-11-28']){const f=make();f.submit(text);assert.equal(f.session.field,'date',text);}
  const f=make();f.submit(example+' on 2026-11-26');assert.equal(f.phase,'preview');assert.equal(f.draft.date,'2026-11-26');
  assert.equal(amountIn('मैंने एक सौ रुपया दिया'),10000);assert.equal(amountIn('paid ₹ 150'),15000);
  for(const text of ['paid 100 or 200 rupees','राशि सौ या दो सौ रुपये'])assert.throws(()=>amountIn(text));
});

test('a failed save retains the preview and request identity for retry',()=>{
  const f=make();f.submit(example);const first=f.submit('confirm expense');
  f.failed('Storage is full');assert.equal(f.phase,'preview');assert.match(f.detail,/full/);
  const retry=f.submit('confirm expense');assert.deepEqual(retry.draft,first.draft);
  f.saved();assert.equal(f.submit('confirm expense').save,undefined);
});
