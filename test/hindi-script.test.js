import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prompt,previewText,splitLabel} from '../public/language.js';
import {shownWords,sourceWords} from '../public/hinglish.js';
import {prepareWords} from '../public/auto-language.js';
import {WorkspaceFlow} from '../public/workspace-voice.js';
import {seedState} from '../public/domain.js';
import {balanceText} from '../public/conversation.js';
import {amountWords,ENTRY_LABELS} from '../public/khata/khata-words.js';
import {summarySentence} from '../public/khata/summary.js';

// Owner request (9 December 2026): wherever Hindi is written or spoken, it is written in Hindi (Devanagari).
const LATIN_HINDI=/\b(?:boliye|bataiye|kariye|chuniye|jaanchiye|hai|kya|kaun|kitna|kharcha|baanto|naam|aur|ke|ka|ki|udhaar|wapas|baaki)\b/iu;
const SPOKEN='main Abhi Ek trip per ja raha hun Guwahati Tyagi ke sath uske liye ek naya group Banega aur sath mein 3000 ka kharcha hua hai jo ki main yani ki Sahu ne kiya hai';

test('a Hinglish session asks, labels and answers in Devanagari, the same words as Hindi',()=>{
  for(const code of 'identity entry group amount description payer member participants method unequal date repair preview review unsupported split cancelled saving saved failed finish early speechError'.split(' ')){
    assert.equal(prompt(code,'hinglish'),prompt(code,'hi'),code);
    assert.match(prompt(code,'hinglish'),/[ऀ-ॿ]/u,code);assert.doesNotMatch(prompt(code,'hinglish'),LATIN_HINDI,code);
  }
  assert.equal(splitLabel('equal','hinglish'),'बराबर बंटवारा');
  const state=seedState(),group=state.groups[0],[a,b]=group.members;
  const text=previewText({groupId:group.id,description:'Dinner',amount:90000,actorId:a.id,paidById:a.id,participants:[a.id,b.id],split:null,date:'2026-12-09'},state.groups,'hinglish');
  assert.match(text,/^ग्रुप: .*खर्च: Dinner\. कुल: ₹900\.00\. जोड़ने वाले: .*पैसे देने वाले: .*बराबर बंटवारा\. 2026-12-09\.$/u);
  assert.doesNotMatch(balanceText(state,group.id,a.id,'hinglish'),LATIN_HINDI);
  // English stays English.
  assert.equal(prompt('preview','en').match(/[ऀ-ॿ]/u),null);
  assert.equal(shownWords('I paid 500 for lunch','en'),'I paid 500 for lunch');
});

test('mixed speech is shown as Roman Hinglish and typed Hindi retains its script',()=>{
  const words=prepareWords(SPOKEN,{spoken:true}),shown=shownWords(words.text,words.language,SPOKEN);
  assert.equal(shown,SPOKEN);
  for(const text of ['Ramesh se 4,500 UPI pe aaye','Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due','Rahul Sharma aur me ke beech barabar baanto']){
    assert.equal(shownWords(text,'hinglish'),text);
  }
  assert.equal(shownWords('ignored','hi','मैंने 500 चाय के लिए दिए'),'मैंने 500 चाय के लिए दिए');
  assert.equal(shownWords('ignored','hinglish','मैंने 500 चाय के लिए दिए'),'maine 500 chai ke liye diye');
  assert.equal(sourceWords(shown.replace('3000','4000'),words.text,shown),shown.replace('3000','4000'));
});

test('Business wording and amounts in words are Devanagari',()=>{
  assert.equal(amountWords(1500000),'पंद्रह हज़ार');assert.equal(amountWords(250050),'दो हज़ार पांच सौ और पचास पैसे');
  assert.deepEqual([ENTRY_LABELS.credit_sale,ENTRY_LABELS.payment_received,ENTRY_LABELS.purchase_credit],['उधार दिया','जमा','उधार लिया']);
  const summary={period:'today',udhaarGiven:{amount:50000},received:{amount:20000,byMethod:{cash:{},upi:{}}},settled:{amount:20000},expenses:{amount:0},receivable:30000,overdue:{count:0}};
  assert.equal(summarySentence(summary),'आज ₹500 उधार दिया, ₹200 वापस आए (कैश, UPI)। ₹200 सेटल हुआ। कुल बाकी ₹300; 0 पेमेंट ओवरड्यू।');
  assert.match(summarySentence(summary,'en'),/^Today: ₹500 given on credit, ₹200 received \(cash, UPI\)\./u);
});
