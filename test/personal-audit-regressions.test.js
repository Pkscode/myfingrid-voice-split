import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedExpenseRows} from '../public/shared-expense-voice.js';
import {sharedFinanceIntent} from '../public/shared-finance-intent.js';
import {expenseSubmission,reviewCorrection,reviewImpact} from '../public/shared-expense-review.js';
import {sharedRequest} from '../public/shared-group-rules.js';
import {allocateContributions} from '../public/personal-contributions.js';
import {expenseShares} from '../public/shared-expense-rules.js';
import {splitEqual} from '../public/domain.js';
const group={id:crypto.randomUUID(),name:'House',version:1,invites:[],members:['Anaya','Dev','Kabir'].map(displayName=>({
  id:crypto.randomUUID(),profileId:crypto.randomUUID(),displayName,handle:displayName.toLowerCase()+'_test'
}))};
const actor=group.members[0].profileId;
const submit=rows=>sharedRequest(expenseSubmission({rows,requestId:crypto.randomUUID(),version:1},group));
const read=words=>sharedExpenseRows(words,group,actor);

for(const [words,amounts] of [
  ['Maine breakfast ke liye 215 aur toll ke liye 85 diye, dono sab mein barabar baanto.',[215,85]],
  ['मैंने चाय के लिए १३५ और पार्किंग के लिए २६५ दिए, दोनों सब में बराबर बाँटो।',[135,265]],
  ['I covered the train tickets for 612, divide it equally among us three.',[612]],
  ['Maine lunch ke liye 480 nahi 570 diye, sab mein barabar baanto.',[570]],
  ['मैंने खाने के लिए ४८० नहीं, ५७० दिए। सब में बराबर बाँटो।',[570]],
  ['Maine chai ke liye 81, tickets ke liye 219 aur cab ke liye 303 diye, sab mein barabar baanto.',[81,219,303]],
  ['मैंने चाय के लिए ८१, टिकट के लिए २१९ और कैब के लिए ३०३ दिए। सब में बराबर बाँटो।',[81,219,303]],
  ['Maine ferry ke liye 315 diye, Dev ka share 115 aur baaki Kabir ka.',[315]],
  ['मैंने खाने के लिए ७७० रुपये दिए, ऊपर से १०% टिप, सब में बराबर बाँटो।',[847]],
  ['मैंने टिकट के लिए ९७० दिए, देव का हिस्सा ६०% और कबीर का ४०%।',[970]],
]){
  test('unseen Personal wording · '+words,()=>{
    assert.equal(sharedFinanceIntent(words),'expense');
    const rows=read(words),request=submit(rows);
    assert.deepEqual(request.items.map(item=>item.amount),amounts.map(v=>v*100));
    assert.equal(reviewImpact(rows,group).members.reduce((sum,m)=>sum+m.net,0),0);
  });
}

for(const amount of [107,293,607,1231,2089]){
 for(const [language,words] of [
  ['en',`I paid ${amount} for tea, split equally between everyone.`],
  ['hi',`मैंने चाय के लिए ${amount} रुपये दिए, सब में बराबर बाँटो।`],
  ['hg',`Maine chai ke liye ${amount} diye, sab mein barabar baanto.`]
 ]){
  test('unseen equal allocation '+language+' '+amount,()=>{
    const item=submit(read(words)).items[0],shares=expenseShares(item,group.id);
    assert.equal(shares.reduce((n,s)=>n+s.amount,0),amount*100);
    assert.equal(Math.max(...shares.map(s=>s.amount))-Math.min(...shares.map(s=>s.amount)),amount*100%3);
  });
 }
}

for(const [purpose,first,second] of [['hotel',701,299],['ferry',183,417],['dinner',333.33,666.68]]){
 for(const words of [
  `For the ${first+second} ${purpose} bill, I paid ${first} and Dev paid ${second}, split equally between everyone.`,
  `${purpose} ka bill ${first+second} hai, maine ${first} diye aur Dev ne ${second} diye, split equally between everyone.`,
  `${purpose} का बिल ${first+second} है। मैंने ${first} दिए और देव ने ${second} दिए, split equally between everyone.`
 ]){
  test('explicit contributions · '+words,()=>{
    const rows=read(words),items=submit(rows).items;
    assert.equal(items.length,2);
    assert.deepEqual(items.map(i=>i.amount),[Math.round(first*100),Math.round(second*100)]);
    const actual=group.members.map(m=>items.reduce((n,i)=>n+expenseShares(i,group.id).find(s=>s.memberId===m.id).amount,0));
    assert.deepEqual(actual,splitEqual(Math.round((first+second)*100),group.members.map(m=>m.id),group.members[0].id).map(s=>s.amount));
    assert.equal(reviewImpact(rows,group).members.reduce((n,m)=>n+m.net,0),0);
  });
 }
}

for(const words of [
  'Agar maine ferry ke liye 310 diye toh sab mein barabar baanto.',
  'Suppose I paid 410 for parking, split equally between everyone.',
  'Do not record 900 for dinner.',
  'Maybe I spent 570 on lunch, split equally.',
  'मान लो मैंने 800 रुपये दिए, सब में बाँटो।',
  'Imagine I paid 180 for tea, split it between everyone.',
]){
 test('uncertain wording prepares no financial intent · '+words,()=>assert.equal(sharedFinanceIntent(words),'info'));
}

for(const [words,index,field,value] of [
  ['Dusra expense 615 kar do.',1,'amountText','615'],
  ['दूसरा खर्चा ६१५ कर दो।',1,'amountText','615'],
  ['Dev ko dinner se hata do.',0,'participants',[actor,group.members[2].profileId]],
  ['Actually repairs ka payment Kabir ne kiya tha.',1,'payer',group.members[2].profileId],
  ['Pehle wale mein 125 tip add karo.',0,'amountText','1025'],
  ['पहले बिल में १२५ रुपये टिप जोड़ो।',0,'amountText','1025'],
]){
 test('unseen correction · '+words,()=>{
  const rows=read('I paid 900 for dinner split equally between everyone. Dev paid 500 for repairs split equally between Dev and Kabir.');
  const before=structuredClone(rows),change=reviewCorrection(words,rows,group);
  assert.equal(change.index,index);Object.assign(rows[index],change.patch);
  assert.deepEqual(rows[index][field],value);
  assert.deepEqual(rows[1-index],before[1-index]);
  assert.equal(submit(rows).items.length,2);
 });
}

test('generated contribution matrices reconcile every row and column exactly',()=>{
 for(let total=2;total<1002;total++){
  const contributions=[{amount:Math.floor(total/2)},{amount:total-Math.floor(total/2)}];
  const shares=splitEqual(total,['a','b','c'],'a');
  const matrix=allocateContributions(contributions,shares);
  assert.deepEqual(matrix.map(row=>row.reduce((n,s)=>n+s.amount,0)),contributions.map(c=>c.amount));
  assert.deepEqual(shares.map((s,i)=>matrix.reduce((n,row)=>n+row[i].amount,0)),shares.map(s=>s.amount));
 }
});

test('an omitted create verb still prepares a new named group and keeps unclear name boundaries blocked',async()=>{
 const {sharedVoiceCommand}=await import('../public/shared-group-voice.js');
 const words='ek group pondicherry naam ka jisme meine 1000 rupay khrcha kia and ye hemang priyansh shivam and piyush m divide hoga equally';
 const parsed=sharedVoiceCommand(words);
 assert.equal(parsed.kind,'create');assert.equal(parsed.name,'pondicherry');
 assert.equal(parsed.expenseNotes[0].amountText,'1000');
 assert.equal(parsed.expenseNotes[0].payer,'@me');
 assert.equal(parsed.blocked,true);assert.match(parsed.issue,/Separate each/);
 const clarified=sharedVoiceCommand(words.replace('hemang priyansh shivam','hemang, priyansh, shivam'));
 assert.deepEqual(clarified.spokenPeople,['hemang','priyansh','shivam','piyush']);
 assert.equal(clarified.blocked,false);
 assert.deepEqual(clarified.expenseNotes[0].participants,clarified.spokenPeople);
});

test('large contribution matrices and malformed totals retain exact paise safeguards',()=>{
 const total=999999937;
 const contributions=[{amount:123456789},{amount:234567891},{amount:total-123456789-234567891}];
 const participants=Array.from({length:20},(_,i)=>'person-'+i);
 const shares=splitEqual(total,participants,participants[5]);
 const matrix=allocateContributions(contributions,shares);
 assert.deepEqual(matrix.map(r=>r.reduce((n,s)=>n+s.amount,0)),contributions.map(c=>c.amount));
 assert.deepEqual(shares.map((_,i)=>matrix.reduce((n,r)=>n+r[i].amount,0)),shares.map(s=>s.amount));
 for(const bad of [[{amount:-1},{amount:total+1}],[{amount:total-1}],[{amount:1.5},{amount:total-1.5}]]){
  assert.throws(()=>allocateContributions(bad,shares));
 }
});

for(const words of [
 'For the one thousand hotel bill, I paid seven hundred and Dev paid three hundred, split equally between everyone.',
 'hotel ka bill ek hazaar hai, maine saat sau diye aur Dev ne teen sau diye, split equally between everyone.',
 'होटल का बिल एक हजार है। मैंने सात सौ दिए और देव ने तीन सौ दिए, split equally between everyone.'
]){
 test('Indian number expressions in explicit contributions · '+words,()=>{
   const items=submit(read(words)).items;
   assert.deepEqual(items.map(i=>i.amount),[70000,30000]);
 });
}

test('number-internal and is retained between contribution separators',()=>{
 const rows=read('For the five hundred hotel bill, I paid one hundred and fifty and Dev paid three hundred and fifty, split equally between everyone.');
 assert.deepEqual(submit(rows).items.map(i=>i.amount),[15000,35000]);
});

test('conversational covered wording preserves comma-formatted totals and paise',()=>{
 const items=submit(read('I covered the train tickets for 1,612.50, divide it equally among us three.')).items;
 assert.equal(items[0].amount,161250);
});

test('an amount hidden behind an article in a contribution header cannot be ignored',()=>{
 const rows=read('For a 2000 hotel bill, I paid 700 and Dev paid 300, split equally between everyone.');
 assert.throws(()=>submit(rows));
});
