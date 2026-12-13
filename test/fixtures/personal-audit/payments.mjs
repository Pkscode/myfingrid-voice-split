// Run with Node 22+: node payments.mjs /absolute/path/to/voice-split
// Each case uses the application’s group recording entry point. No audio, DOM engine,
// real network or user data. I owe Piyush ₹900. Shivam reported paying me ₹350.
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
globalThis.fetch=async()=>{throw Error('External requests disabled')};
import {randomUUID} from 'node:crypto';
const {createSharedGroups} = await import(pathToFileURL(resolve(process.argv[2], 'public/shared-groups.js')));
const tick = () => new Promise(resolve=>setImmediate(resolve));
class Element {
  constructor(tag='div',text=''){Object.assign(this,{tag,textContent:text,children:[],value:'',events:{},open:false});}
  append(...c){this.children.push(...c);}
  replaceChildren(...c){this.children=c;}
  addEventListener(k,f){this.events[k]=f;}
  close(){this.open=false; this.events.close?.();}
  focus(){} setAttribute(){}
  all(){return [this,...this.children.flatMap(c=>c.all())];}
  querySelectorAll(q){return this.all().filter(el=>q.split(',').includes(el.tag));}
}
async function run(input,mode){
  const nodes=new Map();
  const get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
  const doc={getElementById:get,createElement:t=>new Element(t),createTextNode:t=>new Element('text',t),addEventListener(){}};
  const members=['Priyansh','Piyush','Shivam'].map(displayName=>({id:randomUUID(),profileId:randomUUID(),displayName,handle:displayName.toLowerCase()}));
  const [me,payee,sender]=members, group={id:randomUUID(),name:'Weekend',version:1,members,invites:[]};
  const expenses=[{id:randomUUID(),revision:1,description:'Room',amount:90000,paidById:payee.id,participants:[me.id],shares:[{memberId:me.id,amount:90000}]}];
  const incoming={id:randomUUID(),fromId:sender.id,toId:me.id,amount:35000,status:'pending'};
  const settlements=[incoming];
  if(mode==='duplicate')settlements.push({...incoming,id:randomUUID()});
  if(mode==='pending')settlements.push({...incoming,id:randomUUID(),fromId:me.id,toId:payee.id});
  const writes=[];
  const screen=createSharedGroups({doc,getAccount:()=>({signedIn:true,sessionToken:async()=>'fake'}),getProfile:()=>({id:me.profileId,handle:me.handle}),openDialog:el=>{el.open=true;},startVoice(){},every:()=>1,stopEvery(){},uuid:randomUUID,
    fetcher:async(url,opts)=>{
      const command=opts.body?JSON.parse(opts.body):{action:'list'};
      if(command.action==='list')return Response.json({groups:[group],invitations:[]});
      if(command.action==='ledger')return Response.json({group,expenses,settlements});
      writes.push(command);return Response.json({});
    }
  });
  try {
    screen.sync();await tick();
    if(!screen.listed)throw Error('Fixture failed to load');
    screen.reviewRecording(group.id,{text:input});await tick();
    const body=()=>get('sharedLedgerBody').all();
    const button=title=>body().find(el=>el.tag==='button'&&el.textContent===title&&!el.hidden);
    const heading=()=>get('sharedLedgerTitle').textContent;
    const field=label=>body().find(el=>el.tag==='label'&&el.textContent===label)?.children[0]?.value;
    if(writes.length)return 'Unexpected write before user confirmation';
    if(button('Report a repayment')&&button('Record an expense'))return 'Ask expense or repayment';
    if(button('View balances'))return 'Information only';
    if(heading().startsWith('Review received payment')){
      const selected=members.find(m=>m.id===field('Paid by'))?.displayName;
      const amount=field('Amount received (₹)');
      const confirm=button('Confirm received');
      if(!confirm)return 'No matching receipt selected';
      const note='Receipt from '+selected+' ₹'+amount;
      if(mode==='confirm'){
        await confirm.onclick();await tick();
        if(writes.length!==1||writes[0].action!=='answerPayment'||writes[0].paymentId!==incoming.id||writes[0].decision!=='confirm')return note+' (incorrect confirmation)';
      }
      return note;
    }
    if(button('I’ve paid')){
      const target=body().find(n=>n.tag==='h3')?.textContent;
      const amount=field('Amount (₹)');
      const note=target+(amount?' ₹'+amount:' without preset amount');
      if(mode==='blocked'||mode==='report'){
        await button('I’ve paid').onclick();await tick();
        if(mode==='blocked')return writes.length?'Unexpected payment report':note+' (report blocked)';
        if(writes.length!==1||writes[0].action!=='reportPayment'||writes[0].toId!==payee.id||writes[0].amount!==Math.round(Number(amount)*100))return note+' (incorrect report)';
      }
      return note;
    }
    if(body().some(el=>el.tag==='h3'&&el.textContent==='Balances'))return /already waiting/i.test(get('sharedLedgerStatus').textContent)?'Already pending':'Balances';
    if(heading().startsWith('Review expenses'))return 'Expense review';
    return heading()||'No destination';
  } finally {screen.dispose();}
}
const E='English',H='Hindi',M='Hinglish',receipt='Receipt from Shivam ₹350',none='No matching receipt selected',ask='Ask expense or repayment',ledger='Balances',expense='Expense review',safe='Information or balances, no selected receipt or expense',pay='Settle with @piyush ₹350';
const specs=[
  [E,'Receipt','Shivam sent me three hundred and fifty rupees.',receipt,'confirm'],
  [E,'Receipt','I got ₹350 from @shivam.',receipt,'confirm'],
  [H,'Receipt','शिवम ने मुझे ३५० रुपये भेजे।',receipt,'confirm'],
  [M,'Receipt','Shivam ne mujhko 350 rupaye diye hain.',receipt,'confirm'],
  [H,'Receipt','मुझे शिवम से ३५० रुपये मिले।',receipt,'confirm'],
  [M,'Receipt','Mujhe Shivam se 350 rupaye mile.',receipt,'confirm'],
  [E,'Receipt','I received 350 rupees from Shivam via UPI.',receipt,'confirm'],
  [M,'Receipt','Shivam ne mujhe 350 rupaye wapas diye.',receipt,'confirm'],
  [E,'Receipt guard','Shivam transferred me ₹350.50.',none],
  [M,'Receipt guard','Piyush ne mujhe 350 rupaye diye.',none],
  [H,'Receipt guard','शिवम ने मुझे ३५० रुपये दिए।',none,'duplicate'],
  [E,'Receipt guard','Rahul gave me ₹350.',none],
  [E,'Payment clarification','I transferred ₹350 to Piyush.',ask],
  [M,'Payment clarification','Maine Piyush ko 350 rupaye diye.',ask],
  [H,'Payment clarification','मैंने पीयूष को ३५० रुपये दिए।',ask],
  [E,'Repayment','I reimbursed Piyush 350 rupees.',pay,'report'],
  [E,'Repayment','I paid back ₹350 to @piyush.',pay,'report'],
  [E,'Repayment','I repaid Piyush ₹350.50.',pay+'.5','report'],
  [E,'Repayment','Pay back Piyush 350 rupees.',pay,'report'],
  [M,'Repayment','Maine Piyush ko 350 rupaye wapas diye.',pay,'report'],
  [H,'Repayment','मैंने पीयूष को ३५० रुपये वापस दिए।',pay,'report'],
  [M,'Repayment','Piyush ko 350 rupaye repay kar diye.',pay,'report'],
  [E,'Repayment guard','Settle with @piyush.','Settle with @piyush without preset amount (report blocked)','blocked'],
  [E,'Repayment guard','I repaid Piyush ₹950.','Settle with @piyush ₹950 (report blocked)','blocked'],
  [E,'Repayment guard','I repaid Piyush ₹350.','Already pending','pending'],
  [E,'Inquiry','How much do I still owe Piyush?',ledger],
  [H,'Inquiry','मेरा कितना बकाया है?',ledger],
  [M,'Inquiry','Mera kitna hisaab baaki hai?',ledger],
  [M,'Inquiry','Mujhe Piyush ko kitna dena hai?',ledger],
  [H,'Inquiry','मुझे पीयूष को कितने रुपये देने हैं?',ledger],
  [E,'Inquiry guard','Did I repay Piyush ₹350?',safe],
  [E,'Inquiry guard','Shivam sent me 350 rupees?',safe],
  [H,'Inquiry guard','क्या शिवम ने मुझे ३५० रुपये दिए?',safe],
  [M,'Inquiry guard','Shivam ne mujhe 350 rupaye diye kya?',safe],
  [H,'Negation','मैंने पीयूष को ३५० रुपये नहीं दिए।',safe],
  [M,'Negation','Maine Piyush ko 350 rupaye nahi diye.',safe],
  [E,'Negation','I have not repaid Piyush ₹350.',safe],
  [E,'Expense routing','I paid 350 for snacks, split equally among everyone.',expense],
  [H,'Expense routing','मैंने चाय के लिए ३५० रुपये दिए। सब में बराबर बाँटो।',expense],
  [M,'Expense routing','Piyush ne dinner ke liye 350 rupaye diye, sab mein barabar baanto.',expense]
];
const results=[];
for(const [lang,area,input,expected,mode] of specs){
  let actual;try{actual=await run(input,mode);}catch(err){actual='Error: '+err.message;}
  const pass=expected===safe?['Information only','Balances',none].includes(actual):actual===expected;
  results.push({id:'PAY-'+String(results.length+1).padStart(2,'0'),lang,area,input,expected,actual,pass});
}
console.log(JSON.stringify(results,null,2));
