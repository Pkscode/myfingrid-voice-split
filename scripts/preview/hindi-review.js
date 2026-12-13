// Installed only in the Hindi fix's preview build. All account operations end in this tab.
import {createSharedGroups} from './shared-groups.js';
import {createSpeech} from './speech.js';

const byId=id=>document.getElementById(id);
const accounts=['tester','shaurya','piyush','hemang','priyansh'].map((handle,i)=>({
  id:crypto.randomUUID(),handle,displayName:['Tester','शौरया','पियूश','हेमंग','प्रियांज'][i]
}));
const [owner]=accounts, groups=[], drafts=new Map();
const account={signedIn:true,sessionToken:async()=>'preview-fixture'};
const member=p=>({profileId:p.id,id:crypto.randomUUID(),handle:p.handle,displayName:p.displayName});
async function fixtureRequest(_url,options){
  const command=options.body?JSON.parse(options.body):{action:'list'};
  if(command.action==='list')return Response.json({groups,invitations:[]});
  if(command.action==='lookup')return Response.json({person:accounts.find(p=>p.handle===command.handle)??null});
  if(command.action==='create'){
    const invitees=command.invitees.map(inv=>accounts.find(p=>p.id===inv.id));
    if(invitees.some(p=>!p))return Response.json({error:'Choose a test username.'},{status:400});
    const group={id:crypto.randomUUID(),name:command.name,version:1,ownerId:owner.id,
      members:[member(owner)],invites:invitees.map(member)};
    groups.push(group);
    return Response.json({groupId:group.id});
  }
  if(command.action==='ledger')return Response.json({group:groups.find(g=>g.id===command.groupId),expenses:[],settlements:[]});
  return Response.json({error:'This rehearsal ends with the editable draft.'},{status:400});
}

const form=byId('rehearsalForm'), words=byId('rehearsalWords'),status=byId('rehearsalStatus'),mic=byId('rehearsalMic');
const screen=createSharedGroups({doc:document,getProfile:()=>owner,getAccount:()=>account,fetcher:fixtureRequest,
  openDialog:dialog=>{if(!dialog.open)dialog.showModal();},allowUnqualified:()=>true,
  startVoice:()=>{for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();mic.focus();status.textContent='Tap Speak in Hindi to try another group command.';},
  storage:{getItem:key=>drafts.get(key),setItem:(key,value)=>drafts.set(key,value),removeItem:key=>drafts.delete(key)}});
byId('rehearsal').append(byId('sharedGroupCards'));
const nameGroup={id:crypto.randomUUID(),name:'Member-name rehearsal',version:1,ownerId:owner.id,
  members:[member(owner),member({id:crypto.randomUUID(),handle:'finale_work',displayName:null}),member(accounts[2])],invites:[]};
groups.push(nameGroup);
byId('nameExample').onclick=()=>screen.offerVoice('मैं प्यूश, हेमंग, शौर्य और प्रियांज, अम तीनों कैब करके हजार रुपे में आते हैं, हमारा स्प्लिट एक़ुअल है।',nameGroup.id);
screen.sync();
function review(){
  if(!words.value.trim()){words.focus();return;}
  status.textContent=screen.offerVoice(words.value)?'':'Include the group name and the people you want to invite.';
}
byId('tripExample').onclick=()=>{
  speech.stop();
  words.value='Mei ek bangalore trip pe ja rha hu group ka naam hoga scaler and मैं प्यूश, हेमंग ,शौर्य और प्रियांज, अम तीनों कैब करके हजार रुपे में आते हैं, हमारा स्प्लिट एक़ुअल है।';
  review();
};
form.onsubmit=event=>{event.preventDefault();speech.stop();review();};
let recording=false;
const speech=createSpeech(window,{
  onText(text){words.value=text;review();},
  onState(state){
    recording=!['idle','processing'].includes(state);
    mic.disabled=state==='processing';
    mic.textContent=recording?'Stop and review':'Speak in Hindi';
    if(state==='listening')status.textContent='Speak now.';
    if(state==='starting')status.textContent='Starting microphone…';
    if(state==='processing')status.textContent='Preparing review…';
  },
  onError(message){status.textContent=message;words.focus();},
  onPreview(text){words.value=text;}
});
mic.onclick=()=>{if(recording)speech.finish();else speech.start('hi',null,{hold:true});};
window.addEventListener('pagehide',()=>speech.stop());
