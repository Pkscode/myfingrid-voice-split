import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {scoreBenchmark} from '../scripts/score-groq-benchmark.mjs';
const cases=JSON.parse(readFileSync(new URL('./fixtures/groq-benchmark/cases.json',import.meta.url)));
test('the frozen multilingual benchmark scores all expected fields and rejects financial omissions',()=>{
 assert.equal(cases.length,60);assert.equal(new Set(cases.map(c=>c.id)).size,60);
 for(const language of ['English','Hindi','Hinglish'])assert.equal(cases.filter(c=>c.language===language).length,20);
 for(const c of cases)assert.deepEqual(scoreBenchmark(c.expected,c),{pass:true},c.id);
 const c=cases.find(c=>c.expected.kind==='expense'&&c.expected.expenses[0].amountText),v=structuredClone(c.expected);
 v.expenses[0].amountText='999999';assert.equal(scoreBenchmark(v,c).reason,'amount');
 const incomplete=structuredClone(c.expected);incomplete.expenses[0].description=null;assert.equal(scoreBenchmark(incomplete,c).reason,'purpose');
 const missing=structuredClone(c.expected);missing.expenses=[];assert.equal(scoreBenchmark(missing,c).reason,'expense_count');
});
