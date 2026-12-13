import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const suite=new URL('./fixtures/personal-audit/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('SHA256.json',suite)));
test('the supplied independent Personal suite stays unchanged',()=>{
  for(const [name,sha] of Object.entries(manifest)){
    assert.equal(createHash('sha256').update(readFileSync(new URL(name,suite))).digest('hex'),sha,name);
  }
});
const report=JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('run.mjs',suite)),root],{
  encoding:'utf8',maxBuffer:8e6,timeout:60000,stdio:['ignore','pipe','pipe']
}));
for(const result of [...report.results,...report.checks]){
  test('independent audit · '+result.id,()=>assert.equal(result.pass,true,JSON.stringify(result)));
}
