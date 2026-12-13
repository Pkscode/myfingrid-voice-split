import {money} from './domain.js';
import {receiptSender} from './shared-receipt-voice.js';
import {parseMoney} from './numbers.js';
import {drawPaymentQr,paymentIntent} from './payment-qr.js';

// Confirmed transfers act like a payer contribution and a recipient share for net balance arithmetic.
export function settlementMovements(records,groupId){
  return records.filter(r=>r.status==='confirmed').map(r=>({groupId,paidById:r.fromId,amount:r.amount,shares:[{memberId:r.toId,amount:r.amount}]}));
}

export function createSettlementControls({doc,client,body,status,active,button,el,uuid,load,lock,onSaved}){
  let qrTurn=0,qrBox=null;
  function hideQr(){qrTurn++;qrBox?.replaceChildren();qrBox=null;}
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)hideQr();});
  function pay(m,transfer,initialAmount){
    if(m.group.members.some(p=>p.pending&&(p.id===transfer.fromId||p.id===transfer.toId))){status.textContent='Both people must join before reporting or confirming a payment.';return false;}
    hideQr();m.payment=true;body.replaceChildren();status.textContent='';
    const payee=m.group.members.find(p=>p.id===transfer.toId);
    body.append(el('h3','Settle with @'+payee.handle));
    const l=el('label','Amount (₹)'),input=el('input');input.inputMode='decimal';input.value=initialAmount===null?'':String((initialAmount??transfer.amount)/100);l.append(input);body.append(l);
    const panel=el('div');const req=()=>({groupId:m.group.id,version:m.group.version,toId:payee.id,amount:parseMoney(input.value)});
    const valid=()=>{const r=req();if(r.amount<=0||r.amount>transfer.amount)throw Error('Enter an amount within the outstanding balance.');return r;};
    let requestId=uuid(),submitted=null;
    input.oninput=()=>{hideQr();requestId=uuid();status.textContent='';};
    body.append(button('Show payment QR',async()=>{
      try{hideQr();const turn=qrTurn;const r=valid();status.textContent='Checking payment details…';
        const {recipient}=await client.call({action:'recipientQr',...r});
        if(turn!==qrTurn||!active(m)||doc.hidden||!m.payment)return;
        if(!recipient){status.textContent='Payment QR unavailable. You can still report a payment.';return;}
        const intent=paymentIntent(recipient.upiId,recipient.handle,(r.amount/100).toFixed(2));const {default:qrcode}=await import('./vendor/qrcode.js');
        if(turn!==qrTurn||!active(m)||doc.hidden||!m.payment)return;
        qrBox=panel;const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('width','180');svg.setAttribute('height','180');svg.setAttribute('aria-label','Payment QR');
        drawPaymentQr(doc,svg,intent.upi,qrcode);const link=el('a','Open UPI app');link.href=intent.upi;link.className='button';
        panel.replaceChildren(svg,el('p','@'+recipient.handle+' · '+recipient.upiId+' · '+money(r.amount)),link);status.textContent='Verify the recipient in your payment app.';
      }catch(err){if(active(m)&&m.payment)status.textContent=err.message;}
    }),panel,button('I’ve paid',async()=>{
      if(m.saving)return;
      try{submitted||={action:'reportPayment',...valid(),requestId};input.disabled=true;await write(m,submitted);}
      catch(err){if(!active(m))return;status.textContent=err.message;if(err.status&&err.status<500){submitted=null;input.disabled=false;requestId=uuid();}}
    },true),button('Back to balances',()=>{hideQr();m.payment=false;void load(m);}));
    body.append(el('p','Your balance updates when the recipient confirms receipt.'));
    return true;
  }
  function reviewReceipt(m,receipt){
    m.payment=true;
    const me=m.group.members.find(person=>person.profileId===m.owner);
    const pending=m.settlements.filter(r=>r.status==='pending'&&r.toId===me.id);
    const sender=receiptSender(receipt.payer,m.group.members);
    body.append(el('p','Received by @'+me.handle));
    const who=el('label','Paid by'),select=el('select');who.className='ledger-field';
    const placeholder=el('option','Choose payer');placeholder.value='';select.append(placeholder);
    for(const p of m.group.members.filter(p=>p.id!==me.id&&!p.pending)){
      const option=el('option','@'+p.handle);option.value=p.id;select.append(option);
    }
    select.value=sender&&sender.id!==me.id?sender.id:'';
    who.append(select);body.append(who);
    const amountLabel=el('label','Amount received (₹)'),amount=el('input');amountLabel.className='ledger-field';
    amount.inputMode='decimal';amount.value=receipt.amount?String(receipt.amount/100):'';
    amountLabel.append(amount);body.append(amountLabel);
    const info=el('p');info.setAttribute('aria-live','polite');body.append(info);
    for(const r of pending){
      const from=m.group.members.find(p=>p.id===r.fromId);
      body.append(el('p','Pending from @'+from.handle+' · '+money(r.amount)));
    }
    let command=null;
    const confirm=button('Confirm received',async()=>{
      if(!command||m.saving)return;
      try{await write(m,command);}catch(err){if(active(m))status.textContent=err.message;}
    },true);
    body.append(confirm,button('Back to balances',()=>{m.payment=false;void load(m);}));
    function match(){
      command=null;confirm.hidden=true;status.textContent='';
      if(!pending.length){info.textContent='No payments are awaiting your confirmation. The payer can report a payment from their balances.';return;}
      if(!select.value){
        info.textContent=sender?.id===me.id?'You’re signed in as @'+me.handle+'. Choose who paid you.':'Choose the group member who paid you.';return;
      }
      let paise;
      try{paise=parseMoney(amount.value);}catch{info.textContent='Enter the amount you received.';return;}
      const matches=pending.filter(r=>r.fromId===select.value&&r.amount===paise);
      if(matches.length!==1){info.textContent='No single pending report matches this payer and amount. Check the details with the payer.';return;}
      info.textContent='Confirm only if you received this payment.';
      command={action:'answerPayment',groupId:m.group.id,version:m.group.version,paymentId:matches[0].id,decision:'confirm',requestId:uuid()};
      confirm.hidden=false;
    }
    select.onchange=match;amount.oninput=match;match();
  }
  function received(m,transfer){
    const me=m.group.members.find(p=>p.profileId===m.owner);
    if(!me||me.id!==transfer.toId||m.group.members.some(p=>p.pending&&(p.id===transfer.fromId||p.id===transfer.toId)))return false;
    hideQr();m.payment=true;body.replaceChildren();status.textContent='';
    const payer=m.group.members.find(p=>p.id===transfer.fromId);
    body.append(el('h3','Record payment from @'+payer.handle));
    const label=el('label','Amount received (₹)'),input=el('input');input.inputMode='decimal';input.value=String(transfer.amount/100);label.append(input);body.append(label);
    body.append(el('p','Confirm only money you have already received. This updates both balances immediately.'));
    let requestId=uuid(),submitted=null;
    input.oninput=()=>{if(submitted)return;requestId=uuid();status.textContent='';};
    body.append(button('Confirm received',async()=>{
      if(!active(m)||m.saving)return;
      try{
        if(!submitted){const amount=parseMoney(input.value);if(amount<=0||amount>transfer.amount)throw Error('Enter an amount within the outstanding balance.');
          submitted={action:'recordReceipt',groupId:m.group.id,version:m.group.version,fromId:payer.id,amount,requestId};}
        input.disabled=true;await write(m,submitted);
      }catch(err){if(!active(m))return;status.textContent=err.message;if(err.status&&err.status<500){submitted=null;requestId=uuid();input.disabled=false;}}
    },true),button('Back to balances',()=>{if(!submitted){m.payment=false;void load(m);}else status.textContent='Retry confirmation first to check the previous payment result.';}));
    return true;
  }
  async function write(m,cmd){
    if(!active(m)||m.saving)return;
    lock(m,true);
    try{await client.call(cmd);if(!active(m))return;hideQr();m.payment=false;
      const refreshed=await load(m);
      if(active(m)){
        const saved=cmd.action==='recordReceipt'?'Payment received and recorded.':cmd.action==='reportPayment'?'Reported. Waiting for the recipient.':cmd.action==='shareQr'?'QR preference saved.':'Payment status saved.';
        status.textContent=saved+(refreshed?'':' Latest balances could not load. Tap Retry to refresh.');
        void onSaved?.();
      }
    }finally{if(active(m))lock(m,false);}
  }
  function render(m,transfers){
    m.payment=false;hideQr();const me=m.group.members.find(p=>p.profileId===m.owner)?.id;
    const handle=id=>{const p=m.group.members.find(p=>p.id===id);return '@'+p.handle+(p.pending?' (provisional)':'');};
    for(const t of transfers){const line=el('p',handle(t.fromId)+' owes '+handle(t.toId)+' '+money(t.amount));line.className='ledger-transfer';body.append(line);
      if(m.group.members.some(p=>p.pending&&(p.id===t.fromId||p.id===t.toId))){body.append(el('p','Payment confirmation becomes available after both people join.'));continue;}
      const pending=m.settlements.some(p=>p.status==='pending'&&p.fromId===t.fromId&&p.toId===t.toId);
      if(t.fromId===me&&!pending)body.append(button('Settle '+money(t.amount),()=>pay(m,t),true));
      if(t.toId===me&&!pending)body.append(button('Record received '+money(t.amount),()=>received(m,t),true));}
    for(const r of m.settlements){
      const line=el('p',handle(r.fromId)+' → '+handle(r.toId)+' · '+money(r.amount)+' · '+r.status);line.className='ledger-record '+r.status;body.append(line);
      if(r.status!=='pending')continue;
      for(const [decision,title] of (r.toId===me?[['confirm','Confirm received'],['decline','Not received']]:r.fromId===me?[['cancel','Cancel report']]:[])){
        const cmd={action:'answerPayment',groupId:m.group.id,version:m.group.version,paymentId:r.id,decision,requestId:uuid()};
        body.append(button(title,()=>write(m,cmd).catch(err=>{if(active(m))status.textContent=err.message;})));
      }
    }
    const cmd={action:'shareQr',groupId:m.group.id,version:m.group.version,enabled:!m.shareQr,requestId:uuid()};
    const share=button(m.shareQr?'Stop sharing my payment QR':'Allow people who owe me to see my UPI ID and QR',()=>write(m,cmd).catch(err=>{if(active(m))status.textContent=err.message;}));share.className='button ledger-quiet';body.append(share);
  }
  return {render,pay,received,reviewReceipt,hideQr};
}
