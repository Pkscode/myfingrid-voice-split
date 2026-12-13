// Real Chrome and synthetic microphone; all accounts, transcripts and ledger responses are fictional.
import assert from 'node:assert/strict';
import {server} from '../server.mjs';
import {expenseShares} from '../public/shared-expense-rules.js';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
async function verify(width,height){
 const context=await browser.newContext({viewport:{width,height},permissions:['microphone']});
 const [owner,...guests]=['Asha','Kabir','Neha'].map((displayName,i)=>({id:crypto.randomUUID(),profileId:crypto.randomUUID(),displayName,handle:'member_'+i}));
 const group={id:crypto.randomUUID(),name:'Provisional trip',ownerId:owner.profileId,version:1,members:[owner],guests:guests.map(p=>({...p,pending:true})),invites:guests.map(p=>({profileId:p.profileId,handle:p.handle}))};
 const expenses=[],writes=[],errors=[];let words='Asha paid 900 for dinner split equally between all three of us. Kabir paid 500 for repairs split equally between Kabir and Neha.';
 const page=await context.newPage();page.on('dialog',d=>d.accept());page.on('pageerror',e=>errors.push(e.message));
 await context.addInitScript(()=>{window.Clerk={user:{id:'user_fixture'},session:{getToken:async()=>'fictional'},load:async()=>{},addListener(){}};});
 await page.route('**/auth-config.js',route=>route.fulfill({contentType:'text/javascript',body:"export default {publishableKey:'pk_test_"+Buffer.from('fixture.example$').toString('base64')+"'}"}));
 await page.route('**/api/**',async route=>{
  const req=route.request(),path=new URL(req.url()).pathname;
  if(path==='/api/profile')return route.fulfill({json:{profile:{id:owner.profileId,handle:owner.handle,displayName:owner.displayName}}});
  if(path==='/api/voice-events')return route.fulfill({json:{stored:true}});
  if(path==='/api/transcribe')return route.fulfill({json:req.method()==='GET'?{enabled:true}:{text:words}});
  if(path!=='/api/personal-groups')return route.fulfill({json:{enabled:false}});
  if(req.method()==='GET')return route.fulfill({json:{groupManagement:true,groups:[group],invitations:[]}});
  const command=req.postDataJSON();assert.equal(command.groupId,group.id);
  if(command.action==='ledger')return route.fulfill({json:{group,expenses,settlements:[]}});
  assert.equal(command.action,'saveExpenses');assert.equal(command.version,group.version);writes.push(command);
  for(const item of command.items)expenses.push({...item,id:crypto.randomUUID(),revision:1,shares:expenseShares(item,group.id)});
  group.version++;return route.fulfill({json:{groupId:group.id}});
 });
 try{
  await page.goto(origin,{waitUntil:'domcontentloaded'});
  await page.locator('#sharedGroupCards').getByRole('button',{name:'Add expense',exact:true}).click();
  const body=page.locator('#sharedLedgerBody'),go=body.getByRole('button',{name:'Good to go',exact:true});
  async function speak(button){await button.click();await page.locator('#stopGroupVoice:enabled').waitFor();await page.waitForTimeout(350);await page.locator('#stopGroupVoice').click();await page.locator('#sharedVoiceDialog').waitFor({state:'hidden'});}
  await speak(body.getByRole('button',{name:'Speak an expense',exact:true}));
  await go.waitFor();assert.equal(await go.isEnabled(),true);
  assert.match(await body.textContent(),/provisional/);
  assert.match(await body.textContent(),/₹600/);assert.match(await body.textContent(),/₹50/);assert.match(await body.textContent(),/₹550/);
  assert.equal(writes.length,0);await page.screenshot({path:'/tmp/provisional-review-'+width+'.png',fullPage:true});
  await go.click();await page.locator('#sharedLedgerStatus').filter({hasText:'Expenses saved'}).waitFor();
  assert.equal(writes.length,1);assert.equal(writes[0].items.length,2);assert.equal(writes[0].items[1].paidById,guests[0].id);
  assert.equal(await body.getByRole('button',{name:/^Settle /}).count(),0);
  words='I paid 100 for tea split equally between me and Kabir';
  await speak(body.getByRole('button',{name:'Speak an expense or payment',exact:true}));await go.waitFor();
  const purpose=body.locator('input[aria-label="Purpose"]');if(!await purpose.isVisible())await body.getByText('Edit details',{exact:true}).click();
  await purpose.fill('Edited tea');
  group.members.push(guests[0]);group.guests=group.guests.slice(1);group.invites=group.invites.slice(1);group.version++;
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await body.getByRole('button',{name:'Refresh members',exact:true}).waitFor();assert.equal(await go.isDisabled(),true);
  await body.getByRole('button',{name:'Refresh members',exact:true}).click();
  await page.locator('#sharedLedgerStatus').filter({hasText:'Latest members and balances loaded'}).waitFor();
  assert.equal(await purpose.inputValue(),'Edited tea');assert.equal(await body.locator('input[aria-label="Amount (₹)"]').inputValue(),'100');
  assert.equal(await go.isEnabled(),true);assert.equal(writes.length,1);await go.click();
  await page.locator('#sharedLedgerStatus').filter({hasText:'Expenses saved'}).waitFor();assert.equal(writes.length,2);
  assert.deepEqual(writes[1].items[0].participants,[owner.id,guests[0].id]);assert.deepEqual(errors,[]);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  console.log(width+'×'+height+': provisional two-expense batch saves before acceptance; no provisional payment CTA; edited draft refreshes after acceptance and saves once with stable IDs.');
 }catch(error){console.error(JSON.stringify({status:await page.locator('#sharedLedgerStatus').textContent(),body:await page.locator('#sharedLedgerBody').textContent(),errors}));throw error;}finally{await context.close();}
}
try{for(const dimensions of [[390,844],[1440,900]])await verify(...dimensions);}finally{await browser.close();server.closeAllConnections();server.close();}
