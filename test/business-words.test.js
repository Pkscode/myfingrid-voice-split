import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseMoney,amountIn,amountsIn} from '../public/numbers.js';
import {paymentMethodsIn} from '../public/language.js';
import {toHinglish} from '../public/hinglish.js';

test('business number words: hazaar, lakh/lac, crore/cr, k, peti, khokha, /- and bucks',()=>{
  for(const [words,rupees] of [['pandrah hazaar',15000],['dhai hajaar',2500],['saade chaar hazaar',4500],['pachees sau',2500],['1 lac',100000],['1.5 lakh',150000],['1 cr',10000000],['ek khokha',10000000],
    ['15k',15000],['4.5k',4500],['1.2K',1200],['two k',2000],['ek peti',100000],['2 peti',200000],['15,000/-',15000],['₹1,200/-',1200],['2k bucks',2000],['1.23456k',1234.56]])
    assert.equal(parseMoney(words),Math.round(rupees*100),words);
  for(const words of ['1.234567k','2 cr','2 khokha'])assert.throws(()=>parseMoney(words),words);
});
test('amountsIn keeps every explicit amount in spoken order with its cue; amountIn still wants one total',()=>{
  assert.deepEqual(amountsIn('I paid 1,200 rupees for dinner at Truffles, split equally between me, Rahul, and Priya'),[{paise:120000,raw:'1,200',index:7,cue:'currency'}]);
  assert.deepEqual(amountsIn('Spent 15k on rent and paid ₹500 for internet').map(found=>[found.paise,found.cue]),[[1500000,'spent'],[50000,'currency']]);
  assert.deepEqual(amountsIn('Sharma Traders ko 15,000/- ka maal diya').map(found=>found.paise),[1500000]);
  assert.deepEqual(amountsIn('no money here'),[]);
  assert.throws(()=>amountIn('Spent 15k on rent and paid ₹500 for internet'),/more than one amount/);
  assert.equal(amountIn('paid 2k bucks for drinks'),200000);
  assert.throws(()=>amountsIn('paid 500 or 600 rupees'),/unambiguous/);
  assert.throws(()=>amountsIn('paid minus 500 rupees'),/positive/);
});
test('peti and khokha count as money only in a money phrase',()=>{
  assert.deepEqual(amountsIn('paid 2 peti ka maal').map(found=>found.paise),[20000000]);
  assert.deepEqual(amountsIn('rupees 2 peti').map(found=>found.paise),[20000000]);
  assert.deepEqual(amountsIn('paid 2 peti aam'),[],'two crates of mangoes is a quantity');
  assert.deepEqual(amountsIn('paid ek khokha diya').map(found=>found.paise),[1000000000]);
});
test('number words stop at word boundaries, so a following word is not read as a number',()=>{
  assert.equal(amountIn('₹500 dosa'),50000);
  assert.equal(amountIn('paid 300 rupees for teekhi chaat'),30000);
  assert.equal(amountIn('kids'),null);
  assert.equal(toHinglish('दस'),'10','number words still convert for display');
});
test('payment-method words in English, Hinglish and Hindi; mixed answers return every method in order',()=>{
  for(const [words,methods] of [['Ramesh ne 4,500 GPay se diye',['upi']],['PhonePe kiya',['upi']],['QR se aaye',['upi']],['nakad diya',['cash']],['नकद दिया',['cash']],['NEFT kar diya',['bank']],['account mein daala',['bank']],['cheque diya',['cheque']],['cash aur UPI',['cash','upi']],['check the bill',[]],['paid for dinner',[]]])
    assert.deepEqual(paymentMethodsIn(words),methods,words);
});
