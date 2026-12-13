import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedRequest} from '../public/shared-group-rules.js';
import {serviceDatabase} from '../lib/supabase-server.js';
const G='33333333-3333-4333-8333-333333333333',R='44444444-4444-4444-8444-444444444444';
const env={SUPABASE_URL:'https://jedpanaruusromvzvuzv.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'fictional-only'};
for(const action of ['hideGroup','deleteGroup'])test('group management has a strict versioned request contract · '+action,()=>{
 const command={action,groupId:G,version:1,requestId:R,...(action==='hideGroup'?{hidden:true}:{})};
 assert.deepEqual(sharedRequest(command),command);
 for(const extra of [{actor:'someone'},{version:0},{requestId:'bad'},...(action==='hideGroup'?[{hidden:'true'}]:[{hidden:true}])])assert.throws(()=>sharedRequest({...command,...extra}));
});
test('list falls back only when the new management RPC is absent during rollout',async()=>{
 const seen=[];const db=serviceDatabase(env,async(url,options)=>{seen.push([url,JSON.parse(options.body)]);return seen.length===1?Response.json({code:'PGRST202'},{status:404}):Response.json({groups:[],invitations:[]});});
 assert.deepEqual(await db.personalGroups('user_Test',{action:'list'}),{groups:[],invitations:[]});
 assert.match(seen[0][0],/personal_group_manage$/);assert.match(seen[1][0],/personal_account_overview$/);
 assert.equal(seen[0][1].clerk_user,'user_Test');
 let calls=0;const denied=serviceDatabase(env,async()=>{calls++;return Response.json({code:'42501'},{status:403});});
 await assert.rejects(denied.personalGroups('user_Test',{action:'list'}));assert.equal(calls,1);
});
test('hide and deletion use the checked RPC with the server-supplied account',async()=>{
 const seen=[];const db=serviceDatabase(env,async(url,options)=>{seen.push([url,JSON.parse(options.body)]);return Response.json({groupId:G});});
 await db.personalGroups('user_Test',{action:'hideGroup',groupId:G,version:1,requestId:R,hidden:true});
 await db.personalGroups('user_Test',{action:'deleteGroup',groupId:G,version:1,requestId:R});
 assert.ok(seen.every(([url,body])=>url.endsWith('/personal_group_manage')&&body.clerk_user==='user_Test'));
});
