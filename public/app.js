import { seedState, balances, money } from './domain.js';

// The foundation uses in-memory samples; persistence and commands follow later.
const state = seedState();
const $ = id => document.getElementById(id);
let activeGroup = state.groups[0];
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}
function openDialog(dialog, event) {
  dialog.showModal();
  // Keyboard activation and reduced motion open instantly.
  if (event.detail && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dialog.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 180, easing: 'cubic-bezier(.22,1,.36,1)' });
  }
}
function showExpense(expense, group, event) {
  $('detailHeading').textContent = expense.description;
  $('detailMeta').textContent = `${group.members.find(member => member.id === expense.paidById).name} paid · ${expense.date} · ${group.name}`;
  $('detailAmount').textContent = money(expense.amount);
  $('detailShares').replaceChildren(...expense.shares.map(share => {
    const row = element('div', '', 'share-row');
    row.append(element('span', group.members.find(member => member.id === share.memberId).name), element('strong', money(share.amount)));
    return row;
  }));
  openDialog($('detailDialog'), event);
}
function render(group) {
  activeGroup = group;
  $('groupHeading').textContent = group.name;
  $('groupInitial').textContent = group.name[0];
  $('groupMeta').textContent = `${group.members.length} members · Fictional group`;
  $('groupType').textContent = group.type === 'business' ? 'Business' : 'Personal';
  for (const button of $('groups').children) button.setAttribute('aria-current', String(button.dataset.group === group.id));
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
  $('expenseCount').textContent = `${expenses.length} sample${expenses.length === 1 ? '' : 's'}`;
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
$('groupCount').textContent = String(state.groups.length);
for (const group of state.groups) {
  const button = element('button', '', 'group-nav');
  button.type = 'button';
  button.dataset.group = group.id;
  const info = element('span', '');
  info.append(element('strong', group.name), element('small', `${group.members.length} members`));
  button.append(element('span', group.name[0], 'nav-icon'), info);
  button.addEventListener('click', () => render(group));
  $('groups').append(button);
}
$('addExpenseButton').addEventListener('click', event => {
  $('composerGroup').textContent = activeGroup.name;
  openDialog($('expenseDialog'), event);
  $('transcript').focus();
});
$('commandForm').addEventListener('submit', event => {
  event.preventDefault();
  $('assistantText').textContent = 'Your text has not been saved. Reviewing and saving expenses will be enabled in the next implementation steps.';
});
const recognitionAvailable = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
$('voiceStatus').textContent = recognitionAvailable ? 'Voice entry is coming later. You can type here for now.' : 'Speech recognition is unavailable in this browser. You can type here.';
$('aboutButton').addEventListener('click', event => openDialog($('aboutDialog'), event));
for (const [button, dialog] of [['closeExpenseButton', 'expenseDialog'], ['closeDetailButton', 'detailDialog'], ['closeAboutButton', 'aboutDialog']]) {
  $(button).addEventListener('click', () => $(dialog).close());
}
render(activeGroup);
