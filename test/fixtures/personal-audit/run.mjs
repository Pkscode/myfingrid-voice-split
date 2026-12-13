// node run.mjs /path/to/voice-split > results.json
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
const root=resolve(process.argv[2]||'.');
if(!existsSync(resolve(root,'public/shared-ledger-ui.js')))throw Error('Provide the VoiceSplit repository root as argument 1.');
const results=[],checks=[];
for(const file of ['expenses','groups','payments','system']){
 const script=fileURLToPath(new URL('./'+file+'.mjs',import.meta.url));
 const arr=JSON.parse(execFileSync(process.execPath,[script,root],{encoding:'utf8',maxBuffer:8e6,timeout:60000}));
 if(file==='system')checks.push(...arr);
 else results.push(...arr.map(item=>({...item,suite:file})));
}
if(new Set(results.map(t=>t.id)).size!==results.length||results.some(t=>!t.input||!t.expected||typeof t.pass!=='boolean'))throw Error('Invalid test identifiers or outcomes');
const tally=a=>({passed:a.filter(t=>t.pass).length,total:a.length});
const by=key=>Object.fromEntries([...new Set(results.map(t=>t[key]))].map(k=>[k,tally(results.filter(t=>t[key]===k))]));
const summary={commands:tally(results),language:by('lang'),module:by('suite'),technical:tally(checks)};
console.error(JSON.stringify(summary));
console.log(JSON.stringify({summary,results,checks},null,2));
if(results.some(t=>!t.pass)||checks.some(t=>!t.pass))process.exitCode=1;
