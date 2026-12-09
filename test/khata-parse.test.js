import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKhata, isCompleteKhata, khataAmounts, isKhataConfirm, isKhataCancel, methodIn, expenseLabel } from '../public/khata/khata-parse.js';
import { amountWords } from '../public/khata/khata-words.js';

const pick = (command, keys) => Object.fromEntries(keys.map(key => [key, command[key]]));

test('the four Phase 4 Hinglish sentences parse completely, without the AI', () => {
  const sharma = parseKhata('Sharma Traders ko 15,000 ka maal udhaar diya, 15 din baad due');
  assert.deepEqual(pick(sharma, ['intent', 'partyText', 'amount', 'item']), { intent: 'credit_sale', partyText: 'Sharma Traders', amount: 1500000, item: 'maal' });
  assert.deepEqual(sharma.due, { phraseText: '15 din baad', kind: 'relative_days', n: 15 });
  const ramesh = parseKhata('Ramesh se 4,500 UPI pe aa gaye, purana hisaab clear');
  assert.deepEqual(pick(ramesh, ['intent', 'partyText', 'amount', 'method', 'settlesAll']), { intent: 'payment_received', partyText: 'Ramesh', amount: 450000, method: 'upi', settlesAll: true });
  const transport = parseKhata('Transport wale ko 1,200 cash diya');
  assert.deepEqual(pick(transport, ['intent', 'partyText', 'roleText', 'amount', 'method']), { intent: 'gave', partyText: null, roleText: 'transport', amount: 120000, method: 'cash' });
  const distributor = parseKhata('Distributor ko 25,000 settle karna hai');
  assert.deepEqual(pick(distributor, ['intent', 'partyText', 'amount']), { intent: 'payout_request', partyText: 'Distributor', amount: 2500000 });
  for (const command of [sharma, ramesh, transport, distributor]) assert.equal(isCompleteKhata(command), true, command.sourceText);
});

test('questions: the day’s summary and one party’s balance', () => {
  const summary = parseKhata('Aaj kitna udhaar baaki hai aur kitna settle hua?');
  assert.deepEqual(pick(summary, ['intent', 'period']), { intent: 'summary_query', period: 'today' });
  assert.equal(parseKhata('is hafte ka hisaab batao').period, 'this_week');
  assert.deepEqual(pick(parseKhata('Sharma ka kitna baaki hai'), ['intent', 'partyText']), { intent: 'party_balance_query', partyText: 'Sharma' });
  assert.equal(parseKhata('Sharma ka QR banao').intent, 'collect_request');
  assert.equal(parseKhata('Ramesh ko reminder bhejo').intent, 'reminder_request');
  assert.equal(parseKhata('pichli entry galat thi, cancel karo').intent, 'reversal');
});

test('tense decides the intent: diya/liya/aaye are done, dena hai is a payout request, no verb asks', () => {
  assert.equal(parseKhata('ABC Distributors se 40,000 ka maal udhaar liya, mahine ke end tak dena hai').intent, 'purchase_credit');
  assert.equal(parseKhata('Pooja Stores ne 2000 jama kiye').intent, 'payment_received');
  assert.equal(parseKhata('Sharma ko 500 bhej do').intent, 'payout_request');
  const bare = parseKhata('Sharma Traders 15000');
  assert.deepEqual(pick(bare, ['intent', 'partyText', 'amount']), { intent: null, partyText: 'Sharma Traders', amount: 1500000 });
  assert.equal(isCompleteKhata(bare), false);
  assert.equal(parseKhata('Maine kal Ramesh ko 500 ka saman udhaar diya').daysAgo, 1, '“kal” with a past verb is yesterday');
  assert.equal(parseKhata('Sharma ko 500 ka maal udhaar diya, kal tak dena hai').daysAgo, 0, '“kal tak” is a due date');
});

test('English, Hindi and expenses', () => {
  assert.deepEqual(pick(parseKhata('Received 2,000 from Pooja Stores on UPI'), ['intent', 'partyText', 'method']), { intent: 'payment_received', partyText: 'Pooja Stores', method: 'upi' });
  assert.equal(parseKhata('Gave Ramesh 700 on credit').intent, 'credit_sale');
  assert.deepEqual(pick(parseKhata('Need to pay ABC Distributors 10000'), ['intent', 'partyText']), { intent: 'payout_request', partyText: 'ABC Distributors' });
  assert.deepEqual(pick(parseKhata('paid 500 for rent'), ['intent', 'description']), { intent: 'expense', description: 'Rent' });
  assert.deepEqual(pick(parseKhata('kiraya diya 5000'), ['intent', 'amount', 'description']), { intent: 'expense', amount: 500000, description: 'Rent' });
  const hindi = parseKhata('शर्मा ट्रेडर्स को 15000 का माल उधार दिया');
  assert.deepEqual(pick(hindi, ['intent', 'amount', 'item']), { intent: 'credit_sale', amount: 1500000, item: 'maal' });
  assert.match(hindi.partyText, /^Sharma/u);
});

test('amounts skip due phrases, quantities, dates and references; two amounts are flagged', () => {
  assert.deepEqual(khataAmounts('Sharma ko 15,000 diya, 15 din baad due').map(a => a.paise), [1500000]);
  assert.deepEqual(khataAmounts('Raju ko 50 bags cement ke 12000 diye').map(a => a.paise), [1200000]);
  assert.deepEqual(khataAmounts('UTR 123456789012 se 4500 aaye 12/11 ko').map(a => a.paise), [450000]);
  assert.deepEqual(khataAmounts('ek baar 500 bhej do').map(a => a.paise), [50000], 'a small number word needs a rupee cue');
  assert.deepEqual(khataAmounts('2 peti aam liye'), [], 'crates of mangoes are not money');
  assert.deepEqual(parseKhata('Ramesh se 4500 aur Sharma se 2000 aaye').uncertain, ['amount']);
});

test('confirm and cancel phrases are exact; helpers read methods and expense kinds', () => {
  for (const words of ['good to go', 'Confirm', 'haan save karo', 'kharcha save karo']) assert.equal(isKhataConfirm(words), true, words);
  for (const words of ['haan', 'yes', 'ok', 'theek hai']) assert.equal(isKhataConfirm(words), false, words);
  for (const words of ['cancel', 'rehne do', 'chhodo']) assert.equal(isKhataCancel(words), true, words);
  assert.equal(methodIn('GPay se aaye'), 'upi');
  assert.equal(methodIn('credit card se'), 'card');
  assert.equal(expenseLabel('bijli ka bill 900'), 'Electricity');
  assert.equal(amountWords(1500000), 'pandrah hazaar');
});
