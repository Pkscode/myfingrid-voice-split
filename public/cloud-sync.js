import { validateState, canonicalJson } from './domain.js';

// Local confirmation remains authoritative; private cloud backup is reported separately.
export function createCloudSync({ remote, userId, readLocal, writeLocal, readMeta, writeMeta, onStatus, onRestore }) {
  let queue=Promise.resolve(), conflict=null;
  const meta=()=>{const value=readMeta();return value?.userId===userId?value:null;};
  const acknowledge=(version,raw)=>writeMeta({userId,version,raw});
  async function reconcile() {
    const cloud=await remote.read(),local=readLocal(),known=meta();
    if(local.error)throw Error('Resolve the local storage problem before cloud backup.');
    if(cloud){validateState(cloud.ledger);if(!Number.isSafeInteger(cloud.version)||cloud.version<1)throw Error('Invalid cloud version.');}
    const raw=cloud?JSON.stringify(cloud.ledger):null;
    if(cloud && local.raw!==null && canonicalJson(JSON.parse(local.raw))===canonicalJson(cloud.ledger)){acknowledge(cloud.version,local.raw);conflict=null;onStatus(readLocal().raw===local.raw?'synced':'pending');return;}
    if(cloud && (local.raw===null || local.raw===known?.raw)){
      writeLocal(cloud.ledger,local.raw);onRestore();acknowledge(cloud.version,raw);conflict=null;onStatus('synced');return;
    }
    if(cloud && cloud.version!==known?.version){conflict=cloud;onStatus('conflict');return;}
    if(!cloud && known?.version){conflict={missing:true};onStatus('conflict');return;}
    if(local.raw===null){onStatus('ready');return;}
    const ledger=validateState(JSON.parse(local.raw));
    let version;
    // The backup's history only grows (guest_ledger_history migration). A refused rewrite is a conflict to review,
    // never an automatic overwrite of either copy.
    try{version=await remote.save(ledger,cloud?.version ?? null);}
    catch(error){if(error?.code==='VSH01'){conflict=cloud??{missing:true};onStatus('conflict');return;}throw error;}
    acknowledge(version,local.raw);conflict=null;
    onStatus(readLocal().raw===local.raw?'synced':'pending');
  }
  function sync(){
    queue=queue.then(reconcile).catch(()=>onStatus('error'));
    return queue;
  }
  async function restore(expectedRaw){
    // Explicit recovery must not overwrite a newer local edit made since review.
    const cloud=await remote.read();if(!cloud)throw Error('No cloud backup is available.');
    validateState(cloud.ledger);writeLocal(cloud.ledger,expectedRaw);onRestore();
    acknowledge(cloud.version,JSON.stringify(cloud.ledger));conflict=null;onStatus('synced');
  }
  return {sync,restore,get conflict(){return conflict;}};
}
