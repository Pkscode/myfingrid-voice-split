// Run with Node 22+: node groups.mjs /absolute/path/to/voice-split
// Direct transcript -> actual shared-group UI module -> mock transport and session storage.
// Every run starts signed in with a known account, distinct shared groups and pending invitations.
// No real network, audio, credentials, database, or persistent writes.
import {pathToFileURL} from 'node:url';
import {join,isAbsolute} from 'node:path';
const root=process.argv[2];
if(!root||!isAbsolute(root))throw Error('Provide an absolute project root.');
globalThis.fetch=async()=>{throw Error('External requests disabled')};
const {createSharedGroups}=await import(pathToFileURL(join(root,'public/shared-groups.js')));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const id=i=>'10000000-0000-4000-8000-'+String(i).padStart(12,'0');
const people=['demo_owner','piyush_07','shivam_11','kabir','asha','hemang','riya','sana'];
const account={signedIn:true,sessionToken:async()=>'mock'};
const profile={id:id(0),handle:people[0]};
const groups=['Delhi','मुंबई','scaler'].map((name,i)=>({name,id:id(i+10),version:1,invites:[],members:[{profileId:id(0),id:id(20+i),handle:people[0]}]}));
const invitations=['Manali','पुणे'].map((groupName,i)=>({groupName,id:id(i+30),groupId:id(i+40),version:1,inviterHandle:'host',members:[{handle:'host'}]}));
class NodeStub{
 constructor(tag='div'){Object.assign(this,{tagName:tag.toUpperCase(),value:'',children:[],events:{},hidden:false,open:false,disabled:false,textContent:''})}
 append(...items){this.children.push(...items)} replaceChildren(...items){this.children=items}
 addEventListener(k,fn){(this.events[k]??=[]).push(fn)}
 close(){this.open=false;for(const fn of this.events.close||[])fn()}
 focus(){} setAttribute(){} querySelectorAll(){return []}
}
const flatten=n=>[n,...n.children.flatMap(flatten)];
async function fixture(){
 const nodes=new Map(),writes=[],values=new Map();
 const $=key=>{if(!nodes.has(key))nodes.set(key,new NodeStub());return nodes.get(key)};
 const doc={getElementById:$,createElement:t=>new NodeStub(t),createTextNode:textContent=>Object.assign(new NodeStub(),{textContent}),hidden:false,addEventListener(){}};
 let seq=100;
 const screen=createSharedGroups({doc,getAccount:()=>account,getProfile:()=>profile,openDialog:node=>node.open=true,startVoice(){},every:()=>1,stopEvery(){},allowUnqualified:()=>true,uuid:()=>id(seq++),
 storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
 fetcher:async(_,opts)=>{
   const req=opts.body?JSON.parse(opts.body):{action:'list'};
   if(req.action==='list')return Response.json({groups,invitations});
   if(req.action==='ledger')return Response.json({group:groups.find(g=>g.id===req.groupId),expenses:[],settlements:[]});
   if(req.action==='lookup'){const i=people.indexOf(req.handle);return Response.json({person:i<0?null:{id:id(i),handle:req.handle}})}
   writes.push(req);return Response.json({groupId:id(80)});
 }});
 screen.sync();await tick();
 return {screen,$,writes,values,submit:async()=>{await $('sharedGroupForm').onsubmit({preventDefault(){}});await tick()}};
}
const en='English',hi='Hindi',mix='Hinglish';
const cases=[];
const add=(lang,area,input,expected,links=[])=>cases.push({id:'GR'+String(cases.length+1).padStart(2,'0'),lang,area,input,expected,links});
const create=(lang,input,expected)=>add(lang,'Group creation',input,expected);
const invite=(lang,input,expected)=>add(lang,'Group invitation',input,expected);
const stop='No membership change';
const mixed=(lang,input,expected,links)=>add(lang,'Group + expense',input,expected,links);
create(en,'Create a group named Goa Trip and invite @piyush_07 and @shivam_11.','Create Goa Trip with @piyush_07, @shivam_11');
create(mix,'Naya group Goa Trip banao aur invite @piyush_07 and @shivam_11.','Create Goa Trip with @piyush_07, @shivam_11');
create(hi,'नया ग्रुप गोवा बनाओ और @piyush_07 और @shivam_11 को जोड़ो।','Create गोवा with @piyush_07, @shivam_11');
create(en,'Create group Goa and invite at piyush underscore zero seven.','Create Goa with @piyush_07');
create(hi,'नया ग्रुप दिल्ली बनाओ और एट shivam अंडरस्कोर एक एक को जोड़ो।','Create दिल्ली with @shivam_11');
create(mix,'Goa Trip naam ka group banao aur @asha ko jodo','Create Goa Trip with @asha');
create(en,'Create a group called Weekend trip with Priya, Rahul, Amit and Neha',stop);
create(en,'Create group Rain and invite @asha and @asha',stop);
create(mix,'Naya group Trek banao aur invite @kabir and @unknown_person',stop);
create(hi,'नया ग्रुप केरल बनाओ और @asha और कबीर को जोड़ो।',stop);
create(en,'Do not create a group called Friday',stop);
create(hi,'नया ग्रुप सैर मत बनाओ।',stop);
invite(en,'Invite @kabir to Delhi','Invite @kabir to Delhi');
invite(mix,'Delhi mein @kabir ko jodo','Invite @kabir to Delhi');
invite(hi,'मुंबई में @asha को जोड़ो।','Invite @asha to मुंबई');
invite(en,'Invite @kabir',stop);
invite(en,'Invite @kabir to Delhi and Mumbai',stop);
invite(mix,'Delhi mein @kabir aur @unknown_person ko jodo',stop);
invite(en,'Accept invitation for Manali','Accept Manali');
invite(en,'Decline invitation for Manali','Decline Manali');
invite(hi,'पुणे का निमंत्रण स्वीकार करो।','Accept पुणे');
invite(hi,'पुणे का निमंत्रण अस्वीकार करो।','Decline पुणे');
invite(hi,'पुणे का निमंत्रण स्वीकार मत करो।',stop);
invite(en,'Should I accept the invitation for Manali?',stop);
invite(mix,'Manali ka invitation accept mat karo',stop);
invite(en,'Accept invitation for Manali and पुणे',stop);
const prefix='मुझे ग्रुप बनाना है आशा और कबीर ग्रुप का नाम रहेगा पुणे और ';
const meal='आशा ने ५०० रुपए का खाना खाया है आशा और कबीर ने खाया है';
const cab='मैंने १०० रुपये खर्च किए हैं टैक्सी में जो हम तीनों में बँटेंगे';
const both=[['आशा','asha'],['कबीर','kabir']];
const created='Create पुणे with @asha, @kabir';
const mealRow='खाना ₹500 payer ? split asha+kabir';
const cabRow='टैक्सी ₹100 payer me split me+asha+kabir';
mixed(hi,prefix+meal,created+' | '+mealRow,both);
mixed(hi,prefix+cab,created+' | '+cabRow,both);
mixed(hi,prefix+meal+' और '+cab,created+' | '+mealRow+' | '+cabRow,both);
mixed(hi,prefix+cab.replace('तीनों','दोनों'),stop,both);
mixed(hi,prefix+'मैंने 100 रुपए नहीं दिए',stop,both);
mixed(hi,prefix+meal.replace('५००','५०० या ७००'),stop,both);
const trip='Mei ek bangalore trip pe ja rha hu group ka naam hoga scaler and मैं प्यूश, हेमंग ,शौर्य और प्रियांज, अम तीनों कैब करके हजार रुपे में आते हैं, हमारा स्प्लिट एक़ुअल है।';
const team=[['प्यूश','piyush_07'],['हेमंग','hemang'],['शौर्य','shivam_11'],['प्रियांज','riya']];
const two=[team[0],team[2]];
mixed(mix,trip,'Create scaler with @piyush_07, @hemang, @shivam_11, @riya | कैब ₹1000 payer ? split ?',team);
const pair=trip.replace('हेमंग ,शौर्य और प्रियांज','शौर्य');
mixed(mix,pair,'Create scaler with @piyush_07, @shivam_11 | कैब ₹1000 payer ? split me+piyush_07+shivam_11',two);
mixed(mix,pair.replace('हजार','कितने'),stop,two);
mixed(en,'Create group Goa and invite @kabir and add expense 900',stop);
mixed(mix,'Naya group Pune banao aur invite @asha aur 500 ka kharcha split karo',stop);
mixed(hi,'नया ग्रुप जयपुर बनाओ और @kabir जोड़ो। ५०० रुपये बाँटो।',stop);
mixed(en,'Create group Goa and invite @kabir and I spent 900 on dinner',stop);
function describe({writes,values}){
 if(!writes.length)return stop;
 if(writes.length>1)return 'Multiple requests: '+writes.map(w=>w.action).join(', ');
 const [w]=writes,users=w.invitees?.map(p=>'@'+p.handle).join(', ');
 if(w.action==='respond')return (w.decision==='accept'?'Accept ':'Decline ')+invitations.find(i=>i.id===w.inviteId)?.groupName;
 if(w.action==='invite')return 'Invite '+users+' to '+groups.find(g=>g.id===w.groupId)?.name;
 if(w.action!=='create')return w.action;
 const saved=JSON.parse(values.get('voicesplit:shared-review:'+profile.id+':'+id(80))||'null');
 const handle=p=>p===profile.id?'me':people.find((_,i)=>id(i)===p)||'?';
 return 'Create '+w.name+(users?' with '+users:'')+(saved?.rows??[]).map(r=>' | '+r.description+' ₹'+r.amountText+' payer '+handle(r.payer)+' split '+(r.participants.map(handle).join('+')||'?')).join('');
}
async function run(c){
 const f=await fixture();
 const {$,screen,submit,writes}=f;
 try{
  screen.offerVoice(c.input);await tick();await tick();
  if(writes.length)return 'Unexpected write before review';
  if(!$('sharedGroupDialog').open)return c.expected===stop?stop:($('sharedLedgerDialog').open?'Opened ledger instead of group review':'No group review');
  for(const [name,handle] of c.links){
   await submit();
   if(writes.length)return 'Premature membership change: '+describe(f);
   $('sharedUsername').value=handle;$('lookupSharedUsername').onclick();await tick();
   const link=flatten($('sharedLookupResult')).find(n=>n.textContent==='Link @'+handle+' to '+name);
   if(!link)break;
   link.onclick();
  }
  if(!$('confirmSharedGroup').disabled&&!$('confirmSharedGroup').hidden)await submit();
  const result=describe(f);
  if(result===stop&&c.expected!==stop)return ($('sharedGroupError').textContent||$('sharedReviewStatus').textContent||stop);
  return result;
 }finally{screen.dispose()}
}
const results=[];
for(const {links,...c} of cases){
 let actual;
 try{actual=await run({...c,links})}catch(e){actual='Error: '+e.message}
 results.push({...c,actual,pass:actual===c.expected});
}
console.log(JSON.stringify(results,null,2));

