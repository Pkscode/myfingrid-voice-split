import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceView, paymentView } from '../public/balance-view.js';
import { balanceText } from '../public/conversation.js';
import { seedState, balances, simplifyBalances } from '../public/domain.js';

test('your balance reads You receive / You owe / Settled with a sign and a tone', () => {
  assert.deepEqual(balanceView(24000), { label: 'You receive', amount: '+₹240', tone: 'receive' });
  assert.deepEqual(balanceView(-12050), { label: 'You owe', amount: '−₹120.50', tone: 'owe' });
  assert.deepEqual(balanceView(0), { label: 'Settled', amount: '₹0', tone: 'settled' });
});

test('someone else’s balance keeps its sign in a neutral tone', () => {
  assert.deepEqual(balanceView(5000, false), { label: 'Gets back', amount: '+₹50', tone: 'neutral' });
  assert.deepEqual(balanceView(-5000, false), { label: 'Owes', amount: '−₹50', tone: 'neutral' });
  assert.equal(balanceView(0, false).label, 'Settled');
});

test('suggested payments read from your side; the amounts are the engine’s, unchanged', () => {
  const state = seedState(), payments = simplifyBalances(state, 'flat');
  for (const payment of payments) {
    const view = paymentView(payment, 'priya');
    if (payment.toId === 'priya') assert.deepEqual([view.label, view.tone], ['You receive', 'receive']);
    else if (payment.fromId === 'priya') assert.deepEqual([view.label, view.tone], ['You owe', 'owe']);
    else assert.deepEqual([view.label, view.tone], ['', 'neutral']);
    assert.equal(view.amount.replace(/[+−₹,]/gu, ''), String(payment.amount / 100));
  }
  assert.equal(balances(state, 'flat').reduce((sum, m) => sum + m.net, 0), 0);
});

test('the spoken balance uses the same words and signs', () => {
  const text = balanceText(seedState(), 'flat', 'priya');
  assert.match(text, /Priya: You receive \+₹240\./);
  assert.doesNotMatch(text, /You are owed|is owed/);
  assert.match(balanceText(seedState(), 'flat', 'priya', 'hinglish'), /आपको मिलना है ₹240/);
});
