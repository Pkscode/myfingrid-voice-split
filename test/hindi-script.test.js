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

test('heard Hinglish shows in Devanagari; edited words go back to the spelling the app read',()=>{
  const words=prepareWords(SPOKEN,{spoken:true}),shown=shownWords(words.text,words.language,SPOKEN);
  assert.equal(shown,'मैं अभी एक ट्रिप पर जा रहा हूँ गुवाहाटी त्यागी के साथ उसके लिए एक नया ग्रुप बनेगा और साथ में 3000 का खर्चा हुआ है जो कि मैं यानी कि साहू ने किया है');
  assert.equal(shownWords('Ramesh se 4,500 UPI pe aaye','hinglish'),'रमेश से 4,500 UPI पे आए','capitals such as UPI stay as written');
  assert.equal(shownWords('Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due','hinglish'),'शर्मा ट्रेडर्स को 15,000 का माल उधार दिया, 15 दिन बाद ड्यू','common English words read as Hindi speakers say them');
  assert.equal(shownWords('Rahul Sharma aur me ke beech barabar baanto','hinglish'),'राहुल शर्मा और मैं के बीच बराबर बांटो');
  assert.equal(shownWords('ignored','hinglish','मैंने 500 चाय के लिए दिए'),'मैंने 500 चाय के लिए दिए','the browser’s own Devanagari is kept');
  // The owner changes 3000 to 4000 and adds Meena in Devanagari: names already shown keep their Latin spelling.
  const edited=sourceWords(shown.replace('3000','4000').replace('त्यागी','त्यागी और मीना'),words.text,shown);
  assert.match(edited,/Guwahati Tyagi aur मीना ke sath .* 4000 ka kharcha .* yani ki Sahu ne kiya hai$/u);
  const again=prepareWords(edited,{spoken:true});
  const state=seedState(),f=new WorkspaceFlow({state,groups:state.groups,groupId:'flat',actors:new Map(),requestId:'hindi-script',language:again.language});
  assert.deepEqual(f.submit(again.text),{preview:true});
  assert.equal(f.operation.name,'Guwahati Trip');assert.ok(f.operation.memberNames.includes('Sahu')&&f.operation.memberNames.includes('Tyagi'));
  assert.equal(f.draft.amount,400000);
  assert.equal(sourceWords('typed in English',words.text,shown),'typed in English');
  // Business Hinglish is recognised as Hindi from its own words; English stays English.
  assert.equal(prepareWords('Sharma Traders ko 15,000 ka maal udhaar diya').language,'hinglish');
  assert.equal(prepareWords('Ramesh se 4,500 UPI pe aaye').language,'hinglish');
  assert.equal(prepareWords('I paid 500 for dinner with Asha and Dev').language,'en');
});

test('Business wording and amounts in words are Devanagari',()=>{
  assert.equal(amountWords(1500000),'पंद्रह हज़ार');assert.equal(amountWords(250050),'दो हज़ार पांच सौ और पचास पैसे');
  assert.deepEqual([ENTRY_LABELS.credit_sale,ENTRY_LABELS.payment_received,ENTRY_LABELS.purchase_credit],['उधार दिया','जमा','उधार लिया']);
  const summary={period:'today',udhaarGiven:{amount:50000},received:{amount:20000,byMethod:{cash:{},upi:{}}},settled:{amount:20000},expenses:{amount:0},receivable:30000,overdue:{count:0}};
  assert.equal(summarySentence(summary),'आज ₹500 उधार दिया, ₹200 वापस आए (कैश, UPI)। ₹200 सेटल हुआ। कुल बाकी ₹300; 0 पेमेंट ओवरड्यू।');
  assert.match(summarySentence(summary,'en'),/^Today: ₹500 given on credit, ₹200 received \(cash, UPI\)\./u);
});
