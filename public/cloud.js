import config from './cloud-config.js';
import { createCloudSync } from './cloud-sync.js';
import { load, persist } from './storage.js';
export const cloudEnabled=Boolean(config.url && config.publishableKey);
export const CLOUD_META_KEY='myfingrid-voice-split:cloud';

export async function connectCloud(storage,onStatus,onRestore) {
  if(!config.url || !config.publishableKey){onStatus('unconfigured');return null;}
  try {
    const {createClient}=await import('./vendor/supabase.js');
    const client=createClient(config.url,config.publishableKey,{auth:{storageKey:'myfingrid-voice-split:auth',storage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
    const current=await client.auth.getSession();if(current.error)throw current.error;
    const auth=current.data.session?current:await client.auth.signInAnonymously();
    if(auth.error || !auth.data.session)throw auth.error || Error('Guest session unavailable');
    const userId=auth.data.session.user.id;
    const remote={
      async read(){
        const {data,error}=await client.from('guest_ledgers').select('version,ledger').eq('user_id',userId).maybeSingle();
        if(error)throw error;return data;
      },
      async save(ledger,version){
        const {data,error}=await client.rpc('save_guest_ledger',{expected_version:version,new_ledger:ledger});
        if(error)throw error;return data;
      }
    };
    const sync=createCloudSync({remote,userId,readLocal:()=>load(storage),writeLocal:(state,raw)=>persist(storage,state,raw),
      readMeta:()=>{const raw=storage.getItem(CLOUD_META_KEY);return raw?JSON.parse(raw):null;},
      writeMeta:value=>storage.setItem(CLOUD_META_KEY,JSON.stringify(value)),onStatus,onRestore});
    // Web Locks also protect backup compare-and-swap metadata across this origin's tabs.
    const lockedSync=()=>globalThis.navigator?.locks?globalThis.navigator.locks.request(CLOUD_META_KEY,()=>sync.sync()):sync.sync();
    await lockedSync();return {sync:lockedSync,restore:sync.restore,async getAccessToken(){const {data,error}=await client.auth.getSession();if(error)throw error;return data.session?.access_token||null;}};
  }catch{onStatus('error');return null;}
}
