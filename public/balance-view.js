import { money } from './domain.js';
// How a balance reads (owner request, 9 December 2026). Display only: balances() and simplifyBalances() do the maths.
// From the current person's side, money owed to you is “You receive +₹X” (green), money you owe is “You owe −₹X” (red)
// and zero is “Settled” (neutral). Anyone else's balance keeps its sign in a neutral tone. The label and sign carry the
// meaning; colour only repeats it.
export function balanceView(net, mine = true) {
  if (!net) return { label: 'Settled', amount: money(0), tone: 'settled' };
  const plus = net > 0, amount = `${plus ? '+' : '−'}${money(Math.abs(net))}`;
  if (!mine) return { label: plus ? 'Gets back' : 'Owes', amount, tone: 'neutral' };
  return { label: plus ? 'You receive' : 'You owe', amount, tone: plus ? 'receive' : 'owe' };
}
// A suggested payment seen from the current person: paying it is “You owe”, being paid is “You receive”.
export function paymentView(payment, actorId) {
  if (payment.fromId === actorId) return balanceView(-payment.amount);
  if (payment.toId === actorId) return balanceView(payment.amount);
  return { label: '', amount: money(payment.amount), tone: 'neutral' };
}
