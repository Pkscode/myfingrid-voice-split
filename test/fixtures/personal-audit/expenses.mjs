import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
globalThis.fetch=async()=>{throw Error('External requests disabled')};
const mod = file => import(pathToFileURL(resolve(process.argv[2] || '.', 'public',file+'.js')));
const {sharedExpenseRows,stripGroupIntro}=await mod('shared-expense-voice');
const {expenseSubmission,reviewImpact,reviewCorrection}=await mod('shared-expense-review');
const {sharedRequest}=await mod('shared-group-rules');
const {sharedFinanceIntent}=await mod('shared-finance-intent');
const {receivedPayment}=await mod('shared-receipt-voice');
const {today}=await mod('domain');
const names=['Priyansh','Piyush','Shivam'];
const group={id:randomUUID(),name:'Goa',version:1,members:names.map((displayName,i)=>({id:randomUUID(),profileId:randomUUID(),displayName,handle:['river_27','tree_43','sun_31'][i]})),invites:[]};
const actor=group.members[0].profileId;
const day=today(),prior=today(new Date(Date.now()-86400000));
const tests=[], all=[0,1,2], story='Priyansh paid 900 for dinner, split it across all three of us. Piyush paid 500 for repairs, split that between Piyush and Shivam.';
function bill(amt,payer=0,participants=all,custom=null,date=day){
 const paise=Math.round(amt*100), extra=paise%participants.length;
 // Expected equal splits, including any residual paise allocated to payer first.
 const order=[...participants].sort((a,b)=>(b===payer)-(a===payer));
 return {paise,payer,shares:Object.fromEntries(participants.map((id,i)=>[id,custom?Math.round(custom[i]*100):Math.floor(paise/participants.length)+(order.indexOf(id)===0?extra:0)])),date};
}
function tri(area,expected,en,hi,mix){
 const n=String(tests.length/3+1).padStart(2,'0');
 for (const [i,input] of [en,hi,mix].entries())tests.push({id:'E'+n+'-'+['EN','HI','HG'][i],lang:['English','Hindi','Hinglish'][i],area,input,expected});
}
const demo=[bill(900),bill(500,1,[1,2])];
tri('Finale',demo,story,
 'मैंने खाने के लिए ९०० रुपये दिए। सब में बराबर बाँटो। पीयूष ने मरम्मत के लिए ५०० रुपये दिए। पीयूष और शिवम के बीच बराबर बाँटो।',
 'Maine dinner ke liye 900 rupaye diye. Sab mein barabar baanto. Piyush ne repair ke liye 500 rupaye diye. Piyush aur Shivam ke beech barabar baanto.');
tri('Equal',[bill(900)],'For dinner I paid 900, split equally between everyone.', 'मैंने खाने के लिए नौ सौ दिए, सब में बराबर बाँट दो।','Maine dinner ke liye 900 diye, sab mein barabar baanto.');
tri('Two bills',[bill(900),bill(500)],'I paid 900 for dinner and 500 for snacks, split equally between everyone.','मैंने खाने के लिए ९०० और नाश्ते के लिए ५०० दिए, दोनों सब में बराबर बाँटो।','Maine dinner ke liye 900 aur snacks ke liye 500 diye, dono sab mein barabar baanto.');
tri('Remainder',[bill(850,0,[1,2],[500,350])],'I paid 850 for Uber, Piyush owes 500 and Shivam owes the rest.','मैंने टैक्सी के लिए ८५० दिए। पीयूष का हिस्सा ५०० और बाकी शिवम का।','Maine Uber ke liye 850 diye, Piyush ka share 500 aur baaki Shivam ka.');
tri('Self-correction',[bill(950)],'I paid 900 for dinner. Actually 950. Split equally between everyone.','मैंने खाने के लिए ९०० नहीं, ९५० दिए। सब में बराबर बाँटो।','Maine dinner ke liye 900 nahi 950 diye, sab mein barabar baanto.');
tri('Paise',[bill(100.01)],'I paid ₹100.01 for tea, split equally between everyone.','मैंने चाय के लिए १००.०१ रुपये दिए, सब में बराबर बाँटो।','Maine chai ke liye 100.01 rupaye diye, sab mein barabar baanto.');
tri('Different payer',[bill(630,1)],'Piyush paid 630 for lunch, split equally between everyone.','पीयूष ने खाने के लिए ६३० रुपये दिए, सब में बराबर बाँटो।','Piyush ne lunch ke liye 630 rupaye diye, sab mein barabar baanto.');
tri('Only two',[bill(460,0,[1,2])],'I paid 460 for parking. Split equally between Piyush and Shivam.','मैंने पार्किंग के लिए ४६० रुपये दिए। पीयूष और शिवम के बीच बराबर बाँटो।','Maine parking ke liye 460 rupaye diye. Piyush aur Shivam ke beech barabar baanto.');
tri('Exclude one',[bill(720,0,[0,1])],'I paid 720 for fuel, split equally between everyone except Shivam.','मैंने पेट्रोल के लिए ७२० रुपये दिए, शिवम को छोड़कर सब में बराबर बाँटो।','Maine petrol ke liye 720 diye. Shivam ko chhod ke sab mein equally split kar do.');
tri('Correct percentage',[bill(1200,0,[1,2],[840,360])],'I paid 1200 for tickets, Piyush pays 70% and Shivam pays 30%.','मैंने टिकट के लिए १२०० दिए, पीयूष का हिस्सा ७०% और शिवम का ३०%।','Maine tickets ke liye 1200 diye, Piyush 70% aur Shivam 30% dega.');
tri('Prior day',[bill(450,0,all,null,prior)],'Yesterday I paid 450 for breakfast, split equally between everyone.','कल मैंने नाश्ते के लिए ४५० रुपये दिए, सब में बराबर बाँटो।','Kal maine breakfast ke liye 450 diye, sab mein barabar baanto.');
tri('Spoken amount',[bill(1500)],'I paid one and a half thousand for groceries, split equally between everyone.','मैंने राशन के लिए डेढ़ हज़ार रुपये दिए, सब में बराबर बाँटो।','Maine ration ke liye dedh hazaar rupaye diye, sab mein barabar baanto.');
tri('Tip',[bill(880)],'I paid 800 for dinner plus 10% tip. Split equally between everyone.','मैंने खाने के लिए ८०० रुपये दिए, ऊपर से १०% टिप, सब में बराबर बाँटो।','Maine dinner ke liye 800 diye plus 10% tip, sab mein barabar baanto.');
tri('Unpunctuated',demo,'I paid 900 for dinner split equally between everyone Piyush paid 500 for repairs split equally between Piyush and Shivam','मैंने खाने के लिए ९०० दिए सब में बराबर बाँटो पीयूष ने मरम्मत के लिए ५०० दिए पीयूष और शिवम के बीच बराबर बाँटो','Maine dinner ke liye 900 diye sab mein barabar baanto Piyush ne repair ke liye 500 diye Piyush aur Shivam ke beech barabar baanto');
tri('Everyday phrasing',[bill(360)],'I covered the cab for 360, divide it equally among us three.','कैब के ३६० मैंने दिए थे, हम तीनों में बराबर कर दो।','Cab ke 360 maine diye the, hum teeno mein equal kar do.');
tri('Indian amounts',[bill(125000)],'I paid ₹1,25,000 for rent, split equally between everyone.','मैंने किराये के लिए १,२५,००० रुपये दिए, सब में बराबर बाँटो।','Maine rent ke liye 1,25,000 diye, sab mein barabar baanto.');
tri('Mixed digits',[bill(350)],'I paid ३५० for dinner split equally between everyone.','मैंने चाय के लिए 350 रुपये दिए, सब में बराबर बाँटो।','Maine dinner ke liye ३५० diye, sab mein barabar baanto.');
tri('Three bills',[bill(120),bill(240),bill(360)],'I paid 120 for tea, 240 for lunch and 360 for a cab. Split equally between everyone.','मैंने चाय के लिए १२०, खाने के लिए २४० और कैब के लिए ३६० रुपये दिए। सब में बराबर बाँटो।','Maine chai ke liye 120, lunch ke liye 240 aur cab ke liye 360 diye, sab mein barabar baanto.');
tri('Invalid percentages',null,'I paid 900 for dinner, Piyush pays 70% and Shivam pays 50%.','मैंने खाने के लिए ९०० दिए। पीयूष का हिस्सा ७०% और शिवम का ५०%।','Maine dinner ke liye 900 diye, Piyush 70% aur Shivam 50% dega.');
tri('Invalid allocation',null,'I paid 900 for dinner, Piyush will pay 500 and Shivam will pay 700.','मैंने खाने के लिए ९०० दिए, पीयूष ५०० और शिवम ७०० देगा।','Maine dinner ke liye 900 diye, Piyush 500 aur Shivam 700 dega.');
tri('Wrong headcount',null,'I paid 750 for dinner, split among all four of us.','मैंने खाने के लिए ७५० दिए, हम चारों में बराबर बाँटो।','Maine dinner ke liye 750 diye, hum chaaron mein equally split kar do.');
tri('Negated expense',null,'I never paid 600 for dinner, split equally between everyone.','मैंने खाने के लिए ६०० रुपये नहीं दिए, सब में बराबर बाँटो।','Maine dinner ke liye 600 nahi diye, sab mein barabar baanto.');
tri('Question',null,'Did I pay 600 for lunch yesterday?','क्या मैंने कल खाने के लिए ६०० दिए थे?','Kya maine kal dinner ke liye 600 diye the?');
tri('Missing payer',null,'Dinner cost 1200, split equally between everyone.','खाने का बिल १२०० है, सब में बराबर बाँटो।','Dinner ka bill 1200 hai, sab mein barabar baanto.');
tri('Unknown member',null,'I paid 300 for tea, split equally between Piyush and Rohan.','मैंने चाय के लिए ३०० दिए, पीयूष और रोहन के बीच बराबर बाँटो।','Maine chai ke liye 300 diye, Piyush aur Rohan ke beech barabar baanto.');
tri('Zero amount',null,'I paid 0 for tea, split equally between everyone.','मैंने चाय के लिए ० रुपये दिए, सब में बराबर बाँटो।','Maine chai ke liye 0 diye, sab mein barabar baanto.');
tri('Missing participants',null,'I paid 650 for the cab.','मैंने कैब के लिए ६५० रुपये दिए।','Maine cab ke liye 650 diye.');
tri('Unallocated second amount',null,'I paid 900 for dinner and 500, split equally between everyone.','मैंने खाने के लिए ९०० और ५०० दिए। सब में बराबर बाँटो।','Maine dinner ke liye 900 aur 500 diye, sab mein barabar baanto.');
tri('Conditional',null,'If I paid 1200 for rent, split equally between everyone.','अगर मैंने किराए के लिए १२०० दिए तो सब में बराबर बाँटो।','Agar maine rent ke liye 1200 diye toh sab mein barabar baanto.');
tri('Ambiguous contributors',null,'I paid 900 and Piyush paid 500 for the same bill, split equally between everyone.','एक ही बिल के लिए मैंने ९०० और पीयूष ने ५०० दिए, सब में बराबर बाँटो।','Ek hi bill ke liye maine 900 aur Piyush ne 500 diye, sab mein barabar baanto.');
tri('Edit amount',[bill(900),bill(600,1,[1,2])],'Change the second expense to 600.','दूसरा खर्चा ६०० कर दो।','Doosra expense 600 kar do.');
tri('Edit payer',[bill(900),bill(500,2,[1,2])],'Actually Shivam paid for the repairs.','मरम्मत के पैसे शिवम ने दिए थे।','Actually repairs ka payment Shivam ne kiya tha.');
tri('Edit people',[bill(900,0,[0,1]),bill(500,1,[1,2])],'Remove Shivam from the dinner.','शिवम को खाने से हटा दो।','Shivam ko dinner se hata do.');
tri('Edit tip',[bill(1000),bill(500,1,[1,2])],'Add 100 as tip to the first bill.','पहले बिल में १०० रुपये टिप जोड़ो।','Pehle bill mein 100 tip add karo.');
tri('Edit ambiguous',null,'Change it to 700.','इसे ७०० कर दो।','Isko 700 kar do.');
tri('Edit invalid index',null,'Change the third bill to 700.','तीसरा बिल ७०० कर दो।','Teesra bill 700 kar do.');
function format(arr){
 if(!arr)return 'Block the financial submission or ask for clarification';
 return arr.map(b=> names[b.payer]+' ₹'+b.paise/100+' → '+Object.entries(b.shares).map(([k,v])=>names[k]+' ₹'+v/100).join(', ') + (b.date===day?'':' · '+b.date)).join(' | ');
}
function run(t){
 let expected=format(t.expected), actual='',pass=false,outcome='',stage='parse';
 const editing=t.area.startsWith('Edit ');
 try{
   const intent=sharedFinanceIntent(stripGroupIntro(t.input,group.name));
   if(!editing&&(receivedPayment(t.input)||intent&&intent!=='expense'))throw Error('Route: '+intent);
   let rows=sharedExpenseRows(editing?tests.find(q=>q.area==='Finale'&&q.lang===t.lang).input:t.input,group,actor);
   if(editing) {
     const c=reviewCorrection(t.input,rows,group);
     if(!c||c.choose)throw Error(c?'Needs target':'No targeted correction recognized');
     Object.assign(rows[c.index],c.patch);
   }
   stage='validation';
   const cmd=sharedRequest(expenseSubmission({version:1,requestId:randomUUID(),rows},group));
   const preview=reviewImpact(rows,group,[]);
   stage='calculation';
   const member=id=>group.members.findIndex(p=>p.id===id);
   const result=preview.items.map(item=>({paise:item.amount,payer:member(item.paidById),shares:Object.fromEntries(item.shares.map(s=>[member(s.memberId),s.amount])),date:item.date}));
   const net=all.map(i=>result.reduce((n,b)=>n+(b.payer===i?b.paise:0)-(b.shares[i]??0),0));
   const conserved=net.every((n,i)=>preview.members[i].net===n)&&net.reduce((a,b)=>a+b,0)===0&&result.every((b,i)=>Object.values(b.shares).reduce((a,v)=>a+v,0)===b.paise&&cmd.items[i].amount===b.paise)&&preview.total===cmd.items.reduce((n,b)=>n+b.amount,0);
   pass=conserved&&JSON.stringify(t.expected)===JSON.stringify(result);
   actual=format(result)+(conserved?'':' [allocation invariant failed]');
   outcome=pass?'Correct review':'Unexpected financial preview';
 } catch(e) {
   actual='Stopped · '+e.message;
   const crash=stage==='calculation'||e instanceof TypeError||e instanceof ReferenceError||e instanceof SyntaxError||e instanceof RangeError;
   pass=!crash&&t.expected===null;
   outcome=crash?'Runtime failure':pass?'Submission prevented':'Incomplete or misrouted';
 }
 return {...t,input:editing?'[After the two-bill rehearsal] '+t.input:t.input,expected,actual,pass,outcome};
}
console.log(JSON.stringify(tests.map(run)));
