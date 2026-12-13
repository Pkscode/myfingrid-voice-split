// Real Chrome with synthetic microphones and fictional APIs: model rejection must not erase rule facts.
import assert from 'node:assert/strict';
import {server} from '../server.mjs';
import {expenseShares} from '../public/shared-expense-rules.js';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const stories=[
 ['Create group name Ratio picnic. Add Kabir and we paid 100 rupees for cab, split in ratio 70 to 30 between me and Kabir.','Ratio picnic'],
 ['Naya group ka naam Ratio picnic usmen Kabir add hoga and humne 100 rupaye pay kare hain cab ke liye aur woh unequally split hoga 70 to 30 ratio mein mere 70 Kabir ke 30','Ratio picnic'],
 ['नया ग्रुप का नाम अनुपात यात्रा उसमें कबीर ऐड होगा और हमने १०० रुपए खर्च किए कैब के लिए और वो असमान बंटेगा ७०:३० अनुपात में मेरे ७० कबीर के ३०','अनुपात यात्रा'],
 ['creator group name Ratio picnic usmen Kabir add hoga and humne 100 rupaye pay kare hain ferry ke liye aur woh unequally split hoga 70 to 30 ratio mein mere 70 Kabir ke 30','Ratio picnic']
];
async function verify(width,height){
 const context=await browser.newContext({viewport:{width,height},permissions:['microphone']});
 const owner={id:crypto.randomUUID(),profileId:crypto.randomUUID(),handle:'asha',displayName:'Asha'},other={id:crypto.randomUUID(),profileId:crypto.randomUUID(),handle:'kabir',displayName:'Kabir'};
 const groups=[{id:crypto.randomUUID(),name:'Earlier trip',version:1,ownerId:owner.profileId,members:[owner,other],invites:[]}],expenses=[],writes=[],errors=[];let words;
 const page=await context.newPage();page.on('dialog',d=>d.accept());page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript(()=>{window.Clerk={user:{id:'user_fixture'},session:{getToken:async()=>'fictional'},load:async()=>{},addListener(){}};});
 await page.route('**/auth-config.js',r=>r.fulfill({contentType:'text/javascript',body:"export default {publishableKey:'pk_test_"+Buffer.from('fixture.example$').toString('base64')+"'}"}));
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/api/profile')return route.fulfill({json:{profile:{id:owner.profileId,handle:owner.handle,displayName:owner.displayName}}});
  if(path==='/api/voice-events')return route.fulfill({json:{stored:true}});
  if(path==='/api/transcribe')return route.fulfill({json:req.method()==='GET'?{enabled:true}:{text:words}});
  if(path==='/api/interpret')return route.fulfill(req.method()==='GET'?{json:{enabled:true}}:{status:422,json:{error:'AI fields could not be verified (V8). Your words are kept; edit or retry.'}});
  if(path!=='/api/personal-groups')return route.fulfill({json:{enabled:false}});
  if(req.method()==='GET')return route.fulfill({json:{groupManagement:true,groups,invitations:[]}});
  const c=req.postDataJSON();
  if(c.action==='lookup')return route.fulfill({json:{person:c.handle===other.handle?{id:other.profileId,handle:other.handle,displayName:other.displayName}:null}});
  if(c.action==='ledger')return route.fulfill({json:{group:groups.find(g=>g.id===c.groupId),expenses,settlements:[]}});
  writes.push(c);
  if(c.action==='create'){
   assert.deepEqual(c.invitees,[{id:other.profileId,handle:other.handle}]);
   const group={id:crypto.randomUUID(),name:c.name,version:2,ownerId:owner.profileId,members:[{...owner,id:crypto.randomUUID()}],guests:[{...other,id:crypto.randomUUID(),pending:true}],invites:[{profileId:other.profileId,handle:other.handle}]};groups.push(group);return route.fulfill({json:{groupId:group.id}});
  }
  assert.equal(c.action,'saveExpenses');const group=groups.find(g=>g.id===c.groupId);assert.equal(c.version,group.version);
  for(const item of c.items)expenses.push({...item,id:crypto.randomUUID(),revision:1,shares:expenseShares(item,group.id)});group.version++;
  return route.fulfill({json:{groupId:group.id}});
 });
 try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});await page.locator('#sharedGroupCards').getByRole('button',{name:'View group',exact:true}).click();
  for(const [index,[text,name]] of stories.entries()){
   words=text;await page.locator('#speakSharedDetail').click();await page.locator('#stopGroupVoice:enabled').waitFor();await page.waitForTimeout(350);await page.locator('#stopGroupVoice').click();
   await page.locator('#sharedGroupDialog[open]').waitFor();await page.locator('#sharedGroupPending').waitFor({state:'hidden'});
   assert.equal(await page.locator('#sharedGroupName').inputValue(),name);
   assert.match(await page.locator('#sharedExpenseNotes').textContent(),/₹100/);assert.match(await page.locator('#sharedExpenseNotes').textContent(),/70 parts.*30 parts/);
   assert.match(await page.locator('#sharedExpenseNotes').textContent(),/Choose who paid/);assert.equal(writes.length,0);
   if(!(await page.locator('#sharedSelectedPeople').textContent()).includes('@kabir')){await page.locator('#sharedUsername').fill('kabir');await page.locator('#lookupSharedUsername').click();await page.locator('#sharedLookupResult').getByRole('button',{name:/^Link @kabir to /}).click();}
   if(index===3){assert.equal(await page.locator('#confirmSharedIntent').isVisible(),true);await page.locator('#confirmSharedIntent').click();await page.locator('#confirmSharedGroup').filter({hasText:'Good to go'}).waitFor();await page.screenshot({path:'/tmp/group-recovery-'+width+'.png',fullPage:true});break;}
   await page.locator('#sharedGroupName').fill('Edited outing');
   if(!await page.locator('#sharedVoiceWords').isVisible())await page.locator('#sharedVoiceDetails summary').click();
   await page.locator('#sharedVoiceWords').fill((await page.locator('#sharedVoiceWords').inputValue()).replace('100','150'));
   await page.locator('#sharedVoiceForm button[type=submit]').click();await page.locator('#sharedGroupPending').waitFor({state:'hidden'});
   await page.locator('#sharedExpenseNotes').filter({hasText:'₹150'}).waitFor();
   assert.equal(await page.locator('#sharedGroupName').inputValue(),'Edited outing');assert.match(await page.locator('#sharedExpenseNotes').textContent(),/₹150/);assert.match(await page.locator('#sharedSelectedPeople').textContent(),/@kabir/);
   await page.locator('#closeSharedGroup').click();
  }
  await page.locator('#confirmSharedGroup').click();const body=page.locator('#sharedLedgerBody'),go=body.getByRole('button',{name:'Good to go',exact:true});
  await body.locator('select[aria-label="Paid by"]').waitFor();assert.equal(writes.length,1);assert.equal(await go.isDisabled(),true);
  assert.equal(await body.locator('input[aria-label="Amount (₹)"]').inputValue(),'100');assert.equal(await body.locator('input[aria-label="Purpose"]').inputValue(),'ferry');
  await body.locator('select[aria-label="Paid by"]').selectOption(owner.profileId);assert.equal(await go.isEnabled(),true);await go.click();
  await page.locator('#sharedLedgerStatus').filter({hasText:'Expenses saved'}).waitFor();assert.equal(writes.length,2);
  assert.deepEqual(expenses[0].shares.map(p=>p.amount),[7000,3000]);assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  console.log(width+'×'+height+': English/Hindi/Hinglish synthetic capture → V8 rejection → retained name/accounts/₹100/70:30; edits preserve linked account and group name; damaged intent requires confirmation; only payer missing; explicit create/save yields ₹70/₹30.');
 }catch(error){console.error(JSON.stringify({groupError:await page.locator('#sharedGroupError').textContent(),status:await page.locator('#sharedLedgerStatus').textContent(),errors}));throw error;}finally{await context.close();}
}
try{for(const size of [[390,844],[1440,900]])await verify(...size);}finally{await browser.close();server.closeAllConnections();server.close();}
