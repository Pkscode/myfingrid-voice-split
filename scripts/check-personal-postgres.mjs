// Isolated test database only; refuses remote hosts. The caller installs the shared-group and finance migrations in a fresh database.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile),connection=process.env.PERSONAL_TEST_DATABASE_URL;
if(!connection)throw Error('Set PERSONAL_TEST_DATABASE_URL to an isolated loopback Postgres test database.');
let url;try{url=new URL(connection);}catch{throw Error('Personal SQL checks require a valid isolated loopback database URL.');}
if(url.search||url.hash||!['postgres:','postgresql:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('Personal SQL checks require an isolated loopback database.');
const sql=async query=>(await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-At','-c',query],{maxBuffer:1_000_000})).stdout.trim();
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/personal_groups.sql'],{maxBuffer:1_000_000});
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/shared_finance.sql'],{maxBuffer:1_000_000});
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/voice_attempts.sql'],{maxBuffer:1_000_000});
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/shared_invoices.sql'],{maxBuffer:1_000_000});
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/group_visibility.sql'],{maxBuffer:1_000_000});
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/provisional_participants.sql'],{maxBuffer:1_000_000});
await run('psql',[connection,'-X','-v','ON_ERROR_STOP=1','-f','supabase/tests/recipient_payments.sql'],{maxBuffer:1_000_000});
// Distinct transactions deliberately overlap. A lost response/retry must create one group and one membership.
await sql("select id from public.profile_update('user_ConcurrentShared',null,'concurrent_shared');");
const command=JSON.stringify({action:'create',name:'Concurrent fixture',invitees:[],requestId:'55555555-5555-4555-8555-555555555555'});
const duplicate=`begin; set local role service_role; select public.personal_groups_request('user_ConcurrentShared','${command}'::jsonb); select pg_sleep(0.15); commit;`;
try{
  await Promise.all([sql(duplicate),sql(duplicate)]);
  const counts=await sql("select count(*) from public.personal_groups g join public.profiles p on p.id=g.owner_profile_id where p.clerk_user_id='user_ConcurrentShared';");
  if(counts!=='1')throw Error('Concurrent retries wrote duplicate groups.');
  const fixture=JSON.parse(await sql("select json_build_object('groupId',g.id,'version',g.version,'memberId',m.id) from public.personal_groups g join public.personal_group_members m on m.group_id=g.id join public.profiles p on p.id=m.profile_id where p.clerk_user_id='user_ConcurrentShared';"));
  const item={description:'Tea',amount:500,date:'2026-12-12',paidById:fixture.memberId,participants:[fixture.memberId],shares:[{memberId:fixture.memberId,amount:500}]};
  item.split={method:'exact',entries:[{memberId:fixture.memberId,amount:500}]};item.receipt={items:[{name:'Tea',amount:500,tag:'VEG',people:[fixture.memberId]}],charges:[]};
  const batch={action:'saveExpenses',groupId:fixture.groupId,requestId:crypto.randomUUID(),version:fixture.version,items:[item,{...item,description:'Snacks'}]};
  const save=`begin; set local role service_role; select public.personal_ledger_request('user_ConcurrentShared','${JSON.stringify(batch)}'::jsonb); select pg_sleep(0.15); commit;`;
  await Promise.all([sql(save),sql(save)]);
  const result=JSON.parse(await sql(`select public.personal_ledger_request('user_ConcurrentShared','${JSON.stringify({action:'ledger',groupId:fixture.groupId})}'::jsonb);`));
  if(result.expenses.some(e=>!e.receipt)||result.expenses.length!==2||result.group.version!==fixture.version+1)throw Error('Concurrent retries changed the batch more than once.');
  // Saving a provisional share and accepting the same invitation serialize on the group row.
  const guest=JSON.parse(await sql("select row_to_json(p) from public.profile_update('user_ConcurrentGuest',null,'concurrent_guest') p;"));
  const shared=JSON.parse(await sql(`select public.personal_groups_request('user_ConcurrentShared','${JSON.stringify({action:'create',name:'Provisional acceptance race',requestId:crypto.randomUUID(),invitees:[{id:guest.id,handle:guest.handle}]})}'::jsonb);`));
  const provisional=JSON.parse(await sql(`select json_build_object('version',g.version,'ownerId',m.id,'guestId',q.id,'inviteId',i.id) from public.personal_groups g join public.personal_group_members m on m.group_id=g.id join private.personal_group_guests q on q.group_id=g.id join public.personal_group_invites i on i.group_id=g.id where g.id='${shared.groupId}';`));
  const cost={description:'Cab',amount:501,date:'2026-12-13',paidById:provisional.ownerId,participants:[provisional.ownerId,provisional.guestId],shares:[{memberId:provisional.ownerId,amount:251},{memberId:provisional.guestId,amount:250}]};
  let guestSave={action:'saveExpenses',groupId:shared.groupId,version:provisional.version,requestId:crypto.randomUUID(),items:[cost]};
  const acceptance={action:'respond',inviteId:provisional.inviteId,version:1,requestId:crypto.randomUUID(),decision:'accept'};
  const concurrent=await Promise.allSettled([
    sql(`begin; set local role service_role; select public.personal_ledger_request('user_ConcurrentShared','${JSON.stringify(guestSave)}'::jsonb); select pg_sleep(0.15); commit;`),
    sql(`begin; set local role service_role; select public.personal_groups_request('user_ConcurrentGuest','${JSON.stringify(acceptance)}'::jsonb); select pg_sleep(0.15); commit;`)
  ]);
  if(concurrent[1].status!=='fulfilled')throw Error('Concurrent acceptance failed.');
  if(concurrent[0].status==='rejected'){
    guestSave={...guestSave,requestId:crypto.randomUUID(),version:Number(await sql(`select version from public.personal_groups where id='${shared.groupId}';`))};
  }
  const checkSave=`begin; set local role service_role; select public.personal_ledger_request('user_ConcurrentShared','${JSON.stringify(guestSave)}'::jsonb); commit;`;
  await Promise.all([sql(checkSave),sql(checkSave)]);
  const raced=JSON.parse(await sql(`select public.personal_ledger_request('user_ConcurrentGuest','${JSON.stringify({action:'ledger',groupId:shared.groupId})}'::jsonb);`));
  if(raced.expenses.length!==1||raced.expenses[0].participants[1]!==provisional.guestId||raced.group.members.find(p=>p.profileId===guest.id)?.id!==provisional.guestId||raced.group.guests.length)throw Error('Acceptance race changed the expense identity or duplicated a save.');
  // Concurrent recipient retries update the balance once; a payer report racing it must re-review.
  const receipt={action:'recordReceipt',groupId:shared.groupId,version:raced.group.version,fromId:provisional.guestId,amount:125,requestId:crypto.randomUUID()};
  const receive=`begin; set local role service_role; select public.personal_received_payment_request('user_ConcurrentShared','${JSON.stringify(receipt)}'::jsonb); select pg_sleep(0.15); commit;`;
  await Promise.all([sql(receive),sql(receive)]);
  if(await sql(`select count(*) from private.personal_settlements where group_id='${shared.groupId}';`)!=='1')throw Error('Concurrent receipts duplicated.');
  const receiptVersion=Number(await sql(`select version from public.personal_groups where id='${shared.groupId}';`));
  const competingReceipt={...receipt,version:receiptVersion,requestId:crypto.randomUUID()};
  const competingReport={action:'reportPayment',groupId:shared.groupId,version:receiptVersion,toId:provisional.ownerId,amount:125,requestId:crypto.randomUUID()};
  const paymentRace=await Promise.allSettled([
    sql(`begin; set local role service_role; select public.personal_received_payment_request('user_ConcurrentShared','${JSON.stringify(competingReceipt)}'::jsonb); select pg_sleep(0.15); commit;`),
    sql(`begin; set local role service_role; select public.personal_settlement_request('user_ConcurrentGuest','${JSON.stringify(competingReport)}'::jsonb); select pg_sleep(0.15); commit;`)
  ]);
  if(paymentRace.filter(o=>o.status==='fulfilled').length!==1)throw Error('Report and receipt both won a stale-version race.');
  // Deletion and a first expense serialize on the same group row: exactly one may win.
  const race=JSON.parse(await sql("select public.personal_groups_request('user_ConcurrentShared','{\"action\":\"create\",\"name\":\"Empty deletion race\",\"invitees\":[],\"requestId\":\""+crypto.randomUUID()+"\"}'::jsonb);"));
  const rg=JSON.parse(await sql("select json_build_object('version',g.version,'memberId',m.id) from public.personal_groups g join public.personal_group_members m on m.group_id=g.id where g.id='"+race.groupId+"';"));
  const first={...item,paidById:rg.memberId,participants:[rg.memberId],shares:[{memberId:rg.memberId,amount:500}]};delete first.receipt;delete first.split;
  const deletion={action:'deleteGroup',groupId:race.groupId,version:rg.version,requestId:crypto.randomUUID()};
  const firstSave={action:'saveExpenses',groupId:race.groupId,version:rg.version,requestId:crypto.randomUUID(),items:[first]};
  const outcomes=await Promise.allSettled([
    sql(`begin; set local role service_role; select public.personal_group_manage('user_ConcurrentShared','${JSON.stringify(deletion)}'::jsonb); select pg_sleep(0.15); commit;`),
    sql(`begin; set local role service_role; select public.personal_ledger_request('user_ConcurrentShared','${JSON.stringify(firstSave)}'::jsonb); select pg_sleep(0.15); commit;`)
  ]);
  if(outcomes.filter(o=>o.status==='fulfilled').length!==1)throw Error('Deletion raced with a first financial save.');
  const after=JSON.parse(await sql(`select json_build_object('deleted',deleted_at is not null,'expenses',(select count(*) from private.personal_expense_revisions where group_id=g.id)) from public.personal_groups g where id='${race.groupId}';`));
  if(after.expenses!==(after.deleted?0:1))throw Error('Deletion lost financial history.');
}finally{
  // Fixture-only account in the isolated test DB. Production URLs are refused above.
  await sql("delete from private.personal_settlements where group_id in (select g.id from public.personal_groups g join public.profiles p on p.id=g.owner_profile_id where p.clerk_user_id='user_ConcurrentShared'); delete from private.personal_group_guests where group_id in (select g.id from public.personal_groups g join public.profiles p on p.id=g.owner_profile_id where p.clerk_user_id='user_ConcurrentShared'); delete from private.personal_expense_revisions where author in (select id from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest')); delete from public.personal_group_events where actor_profile_id in (select id from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest')); delete from private.personal_group_requests where actor in (select id from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest')); delete from private.personal_group_limits where actor in (select id from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest')); delete from public.personal_group_invites where group_id in (select g.id from public.personal_groups g join public.profiles p on p.id=g.owner_profile_id where p.clerk_user_id='user_ConcurrentShared'); delete from public.personal_group_members where profile_id in (select id from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest')); delete from public.personal_groups where owner_profile_id in (select id from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest')); delete from public.profiles where clerk_user_id in ('user_ConcurrentShared','user_ConcurrentGuest');");
}
console.log('Personal SQL permissions, invitation lifecycle, transaction rollback and concurrent retry checks passed.');
