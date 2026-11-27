import { balances, simplifyBalances, money, today, validateDraft, commitDraft } from './domain.js';
import { parseMoney } from './numbers.js';
import { load, persist, reset, STORAGE_KEY } from './storage.js';

const $ = id => document.getElementById(id);
const storage = { getItem: key => window.localStorage.getItem(key), setItem: (key, value) => window.localStorage.setItem(key, value) };
let snapshot = load(storage);
let state = snapshot.state;
let activeGroup = state.groups[0];
let draft = null, entryRaw, selectedExpense = null, saving = false, resetRaw, ledgerChanged = false;
function element(tag, text, className) {
  const node = document.createElement(tag); node.textContent = text;
  if (className) node.className = className;
  return node;
}
function openDialog(dialog, event) {
  dialog.showModal();
  if (event.detail && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) dialog.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}],{duration:180,easing:'cubic-bezier(.22,1,.36,1)'});
}
function sharesIn(container, shares, group) {
  container.replaceChildren(...shares.map(share => {
    const row = element('div', '', 'share-row');
    row.append(element('span', group.members.find(m=>m.id===share.memberId).name), element('strong', money(share.amount)));
    return row;
  }));
}
function showExpense(expense, group, event) {
  selectedExpense = expense;
  $('detailHeading').textContent = expense.description;
  $('detailMeta').textContent = `${group.members.find(m=>m.id===expense.paidById).name} paid · ${expense.date} · ${group.name}`;
  $('detailAmount').textContent = money(expense.amount);
  sharesIn($('detailShares'),expense.shares,group);
  openDialog($('detailDialog'),event);
}
function render(group) {
  document.body.dataset.groupOpen = 'true';
  activeGroup = group;
  $('groupHeading').textContent = group.name;
  $('groupInitial').textContent = group.name[0];
  $('groupMeta').textContent = `${group.members.length} members · Fictional group`;
  $('groupType').textContent = group.type === 'business' ? 'Business' : 'Personal';
  for (const button of $('groups').children) button.setAttribute('aria-current', String(button.dataset.group === group.id));
  $('simplifyDetails').hidden=Boolean(snapshot.error || ledgerChanged);
  $('simplifyGroup').textContent=`Suggested payments · ${group.name}`;
  const payments=simplifyBalances(state,group.id);
  $('simplifiedPayments').replaceChildren(...payments.map(payment=>{
    const row=element('div','','payment-row');
    const from=group.members.find(m=>m.id===payment.fromId).name;
    const to=group.members.find(m=>m.id===payment.toId).name;
    row.append(element('span',`${from} → ${to}`),element('strong',money(payment.amount)));
    return row;
  }));
  if(!payments.length)$('simplifiedPayments').append(element('p','All settled. No payments needed.','field-hint'));
  const nets = balances(state, group.id);
  const mine = nets.find(member => member.id === group.me).net;
  $('balanceLabel').textContent = mine < 0 ? 'You owe' : mine > 0 ? 'You are owed' : 'All settled';
  $('myBalance').textContent = money(Math.abs(mine));
  $('memberCount').textContent = `${nets.length} people`;
  $('members').replaceChildren(...nets.map(member => {
    const card = element('div', '', 'member');
    const info = element('div', '');
    info.append(element('strong', member.name), element('small', member.net === 0 ? 'Settled up' : `${member.net < 0 ? 'Owes' : 'Gets back'} ${money(Math.abs(member.net))}`, member.net > 0 ? 'positive' : ''));
    card.append(element('span', member.name.split(' ').map(name => name[0]).join(''), 'avatar'), info);
    return card;
  }));
  const expenses = state.expenses.filter(expense => expense.groupId === group.id);
  $('expenseCount').textContent = `${expenses.length} expense${expenses.length === 1 ? '' : 's'}`;
  $('expenses').replaceChildren(...expenses.map(expense => {
    const row = element('button', '', 'expense');
    row.type = 'button';
    const info = element('div', '', 'expense-info');
    const payer = group.members.find(member => member.id === expense.paidById).name;
    info.append(element('strong', expense.description), element('p', `${payer} paid · Split equally`));
    const date = element('span', new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(expense.date + 'T00:00:00Z')), 'expense-date');
    date.append(element('strong', String(Number(expense.date.slice(-2)))));
    const amount = element('span', money(expense.amount), 'expense-amount');
    const myShare = expense.shares.find(share => share.memberId === group.me)?.amount || 0;
    amount.append(element('small', `Your share ${money(myShare)}`));
    row.append(date, info, amount);
    row.addEventListener('click', event => showExpense(expense, group, event));
    return row;
  }));
}
function renderLists() {
  $('groups').replaceChildren(); $('groupCards').replaceChildren(); $('activityList').replaceChildren();
  $('groupCount').textContent = String(state.groups.length);
  for (const group of state.groups) {
    const button = element('button', '', 'group-nav'); button.type='button'; button.dataset.group=group.id;
    const info=element('span',''); info.append(element('strong',group.name),element('small',`${group.members.length} members`));
    button.append(element('span',group.name[0],'nav-icon'),info);
    button.addEventListener('click',()=>{showView('groups');render(group);}); $('groups').append(button);
    const card=element('button','','directory-group'); card.type='button';
    const label=element('span','','directory-info');label.append(element('strong',group.name),element('small',`${group.members.length} members · ${group.type}`));
    const net=balances(state,group.id).find(m=>m.id===group.me).net;
    const balance=element('span','',net<0?'directory-balance owes':'directory-balance');
    balance.append(element('small',net<0?'you owe':net>0?'you are owed':'settled up'),element('strong',money(Math.abs(net))));
    card.append(element('span',group.name[0],'directory-icon'),label,balance);
    card.addEventListener('click',()=>{showView('groups');render(group);});$('groupCards').append(card);
  }
  for (const expense of [...state.expenses].reverse()) {
    const group=state.groups.find(g=>g.id===expense.groupId);
    const row=element('button','','activity-row');row.type='button';
    const info=element('span','','activity-info');info.append(element('strong',expense.description),element('small',`${group.name} · ${expense.date}`));
    row.append(element('span',group.name[0],'directory-icon'),info,element('strong',money(expense.amount),'activity-amount'));
    row.addEventListener('click',event=>showExpense(expense,group,event));$('activityList').append(row);
  }
}
function refresh() {
  ledgerChanged=false;
  state=snapshot.state;
  const wasOpen=document.body.dataset.groupOpen;
  renderLists();render(state.groups.find(g=>g.id===activeGroup.id));
  document.body.dataset.groupOpen=wasOpen;
  $('ledgerStatus').textContent=snapshot.error || 'Fictional people · Confirmed entries saved only on this device.';
  $('reloadLedger').hidden=!snapshot.error;
}
function showView(view) {
  document.body.dataset.view=view;$('activityPanel').hidden=view!=='activity';
  $('pageTitle').textContent=view==='activity'?'Recent activity':'Your groups';
  $('groupsTab').setAttribute('aria-current',view==='groups'?'page':'false');
  $('activityTab').setAttribute('aria-current',view==='activity'?'page':'false');
}
function showGroups(){showView('groups');document.body.dataset.groupOpen='false';}
function fillMembers(expense) {
  const group=state.groups.find(g=>g.id===$('entryGroup').value);
  $('paidBy').replaceChildren(...group.members.map(m=>{const o=element('option',m.name);o.value=m.id;return o;}));
  $('paidBy').value=expense?.paidById || group.me;
  $('participants').replaceChildren(...group.members.map(m=>{
    const label=element('label','');const input=document.createElement('input');input.type='checkbox';input.value=m.id;
    input.checked=Boolean(expense?.participants.includes(m.id));label.append(input,document.createTextNode(m.name));return label;
  }));
}
function startEntry(event, expense=null) {
  draft=expense?{editId:expense.id,baseVersion:expense.version,requestId:crypto.randomUUID()}:{requestId:crypto.randomUUID()};
  entryRaw=snapshot.raw;
  $('composerHeading').textContent=expense?'Correct expense':'Add expense';
  $('composerGroup').textContent='INR · Equal split';
  $('entryGroup').replaceChildren(...state.groups.map(g=>{const o=element('option',g.name);o.value=g.id;return o;}));
  $('entryGroup').value=expense?.groupId || activeGroup.id;$('entryGroup').disabled=Boolean(expense);
  $('description').value=expense?.description || '';
  $('amount').value=expense?(expense.amount/100).toFixed(2):'';$('expenseDate').value=expense?.date || today();
  fillMembers(expense);$('commandForm').hidden=false;$('savePreview').hidden=true;
  $('assistantText').textContent='Nothing is saved until you confirm.';
  $('confirmExpense').disabled=false;
  openDialog($('expenseDialog'),event);$('description').focus();
}
$('entryGroup').addEventListener('change',()=>fillMembers());
$('addExpenseButton').addEventListener('click',event=>startEntry(event));
$('editExpense').addEventListener('click',event=>{$('detailDialog').close();startEntry(event,selectedExpense);});
$('commandForm').addEventListener('submit',event=>{
  event.preventDefault();
  try {
    draft={...draft,groupId:$('entryGroup').value,description:$('description').value,amount:parseMoney($('amount').value),date:$('expenseDate').value,paidById:$('paidBy').value,participants:[...$('participants').querySelectorAll('input:checked')].map(i=>i.value)};
    const shares=validateDraft(draft,state.groups), group=state.groups.find(g=>g.id===draft.groupId);
    $('previewSummary').textContent=`${group.name} · ${draft.description.trim()} · ${money(draft.amount)} · ${group.members.find(m=>m.id===draft.paidById).name} paid · ${draft.date}`;
    sharesIn($('previewShares'),shares,group);$('commandForm').hidden=true;$('savePreview').hidden=false;
    $('assistantText').textContent='Review every share. Confirm to save, or close to cancel.';$('confirmExpense').focus();
  } catch(error){$('assistantText').textContent=error.message;}
});
$('backToEntry').addEventListener('click',()=>{$('commandForm').hidden=false;$('savePreview').hidden=true;$('description').focus();});
// Web Locks coordinate this app's tabs where supported; local storage alone is not transactional.
const locked = action => navigator.locks ? navigator.locks.request(STORAGE_KEY,action) : Promise.resolve().then(action);
$('confirmExpense').addEventListener('click',async()=>{
  if(saving || !draft || $('savePreview').hidden)return;
  const submitted=structuredClone(draft), expected=entryRaw;
  saving=true;$('confirmExpense').disabled=true;$('assistantText').textContent='Saving on this device…';
  try {
    await locked(()=>{
      const current=load(storage);
      if(current.error)throw Error(current.error);
      const next=commitDraft(current.state,submitted);
      const raw=next===current.state?current.raw:persist(storage,next,expected);
      snapshot={state:next,raw,error:null};
    });
    refresh();$('expenseDialog').close();draft=null;$('ledgerStatus').textContent='Expense saved on this device.';
  } catch(error){$('assistantText').textContent=error.message;}
  finally{saving=false;$('confirmExpense').disabled=false;}
});
$('expenseDialog').addEventListener('close',()=>{draft=null;});
$('reloadLedger').addEventListener('click',()=>{snapshot=load(storage);refresh();});
window.addEventListener('storage',event=>{
  if(event.key===STORAGE_KEY || event.key===null){ledgerChanged=true;$('simplifyDetails').open=false;$('simplifyDetails').hidden=true;$('ledgerStatus').textContent='Saved data changed in another tab. Load the latest data. Any open draft is kept; reopen it after loading to use the latest ledger.';$('reloadLedger').hidden=false;}
});
function exportLocal() {
  $('exportStatus').textContent='';
  try {
    const raw=storage.getItem(STORAGE_KEY);
    const blob=new Blob([raw ?? JSON.stringify(state,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='voice-split-ledger.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{$('exportStatus').textContent='Storage cannot be read. Nothing was exported.';}
}
$('exportLedger').addEventListener('click',exportLocal);
$('resetLedger').addEventListener('click',()=>{
  const current=load(storage);resetRaw=current.error?current.recoveryRaw:current.raw;
  $('resetReview').hidden=false;$('resetStatus').textContent='Export first if you want to keep your data.';
});
$('cancelReset').addEventListener('click',()=>{$('resetReview').hidden=true;});
$('confirmReset').addEventListener('click',async()=>{
  if(saving)return;saving=true;$('confirmReset').disabled=true;
  try{await locked(()=>{snapshot=reset(storage,resetRaw);});refresh();$('resetReview').hidden=true;$('resetStatus').textContent='';$('aboutDialog').close();$('ledgerStatus').textContent='Voice Split reset to fictional samples.';}
  catch(error){$('resetStatus').textContent=error.message;}
  finally{saving=false;$('confirmReset').disabled=false;}
});
for(const id of ['aboutButton','aboutTab'])$(id).addEventListener('click',event=>openDialog($('aboutDialog'),event));
for(const [button,dialog] of [['closeExpenseButton','expenseDialog'],['closeDetailButton','detailDialog'],['closeAboutButton','aboutDialog']])$(button).addEventListener('click',()=>{if(!saving)$(dialog).close();});
$('groupsTab').addEventListener('click',showGroups);
$('backToGroups').addEventListener('click',()=>{showGroups();$('groupsTab').focus();});
$('activityTab').addEventListener('click',()=>showView('activity'));
refresh();document.body.dataset.groupOpen='false';

for (const id of ['expenseDialog','aboutDialog']) $(id).addEventListener('cancel',event=>{if(saving)event.preventDefault();});
