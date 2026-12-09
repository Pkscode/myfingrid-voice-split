import { locales } from './language.js';
// Best of three: each piece of speech keeps the browser's top three hearings. `choose(candidates, context)` may pick a
// later one (best-hearing.js); that pick always goes to word review with a notice, never straight to a preview.
const ALTERNATIVE='The browser’s other hearing matched your names better, so it was used. Check the words.';
// Browsers end a recognition session on a pause; within one recording it resumes at most this many times (90-second cap).
export const MAX_RESUMES=10;
const hearings=result=>{const list=[];for(let i=0;i<Math.min(result?.length||0,3);i++)list.push(result[i]?.transcript?.trim()||'');return list;};
export function createSpeech(host, { onText, onState, onError, onPreview=()=>{}, choose=()=>0 }) {
  const Recognition=host.SpeechRecognition || host.webkitSpeechRecognition;
  let recognition=null,generation=0,timer=null,startupTimer=null,finalTimer=null,restartTimer=null,finishTurn=null;
  const clearStartup=()=>{if(startupTimer!==null)host.clearTimeout(startupTimer);startupTimer=null;};
  const clearRestart=()=>{if(restartTimer!==null)host.clearTimeout(restartTimer);restartTimer=null;};
  const detach=current=>{if(current)current.onresult=current.onerror=current.onend=current.onaudiostart=current.onspeechstart=current.onaudioend=null;};
  const clearTimer=()=>{for(const id of [timer,finalTimer])if(id!==null)host.clearTimeout(id);timer=finalTimer=null;clearStartup();clearRestart();};
  function stop(abort=true) {
    generation++;clearTimer();finishTurn=null;
    const current=recognition;recognition=null;detach(current);
    if(current)try{abort?current.abort():current.stop();}catch{/* Already stopped. */}
    onState('idle');
  }
  function start(language='en',context=null,{hold=false}={}) {
    stop();
    if(!Recognition){onError('Speech recognition is unavailable. Type below or use your device’s dictation.');return;}
    const ticket=++generation,limit=hold?90000:30000;
    let delivered=false,captured=false,heardSpeech=false,finishing=false,ended=false,interrupted=false,segments=[],completed=[],restarts=0,notice='';
    const words=()=>[...completed,...segments].map(segment=>segment.text).filter(Boolean).join(' ').trim();
    function complete(forceReview=false,message=''){
      if(ticket!==generation||delivered)return;
      const all=[...completed,...segments],hearing=i=>all.map(s=>s.alternatives?.[i]||s.text).filter(Boolean).join(' ').trim();
      const candidates=[...new Set([0,1,2].map(hearing))].filter(Boolean);let picked=0;
      if(candidates.length>1)try{const index=choose(candidates,context);if(Number.isInteger(index)&&index>0&&index<candidates.length)picked=index;}catch{/* Keep the browser's first hearing. */}
      const transcript=picked?candidates[picked]:words(),uncertain=picked>0||forceReview||interrupted||all.some(s=>!s.final||!Number.isFinite(s.confidence)||s.confidence<=0);
      const confidence=uncertain?null:all.reduce((minimum,s)=>Math.min(minimum,s.confidence),1),captureNotice=[message||notice,picked?ALTERNATIVE:''].filter(Boolean).join(' ');
      delivered=true;stop();
      if(!transcript)onError('No speech was recognized. Tap, wait for “Speak now”, speak, then tap again. You can also use keyboard dictation.');
      else if(captureNotice)onText(transcript,Number.isFinite(confidence)?confidence:null,context,{notice:captureNotice});
      else onText(transcript,Number.isFinite(confidence)?confidence:null,context);
    }
    function listen(){
      if(ticket!==generation||delivered||finishing)return;
      try{
        const current=new Recognition();recognition=current;let cycleCaptured=false;
        const fresh=()=>ticket===generation&&recognition===current&&!delivered;
        current.lang=locales[language]||locales.en;current.continuous=hold;current.interimResults=hold;current.maxAlternatives=3;
        current.onaudiostart=()=>{if(!fresh()||finishing)return;cycleCaptured=captured=true;clearStartup();onState('listening');};
        current.onspeechstart=()=>{if(!fresh()||finishing)return;cycleCaptured=heardSpeech=true;clearStartup();onState('speech');};
        current.onaudioend=()=>{if(fresh())onState(hold&&!finishing?'ended':'processing');};
        current.onresult=event=>{
          if(!fresh())return;
          if(!hold){const result=event.results[event.resultIndex||0];if(result?.isFinal===false)return;segments=[{text:result?.[0]?.transcript?.trim()||'',confidence:result?.[0]?.confidence,final:true,alternatives:hearings(result)}];}
          else segments=Array.from(event.results,result=>({text:result?.[0]?.transcript?.trim()||'',confidence:result?.[0]?.confidence,final:result?.isFinal!==false,alternatives:hearings(result)}));
          if(words().length>800){const kept=words().slice(0,800).replace(/\s+\S*$/u,'');completed=[];segments=[{text:kept,confidence:null,final:false}];complete(true,'The command reached the 800-character limit. Captured details are kept; check for an unfinished expense before saving.');return;}
          if(!hold){complete();return;}onPreview(words(),context);
        };
        current.onerror=event=>{
          if(!fresh())return;
          // A pause mid-recording is not the end: the session's own end resumes listening until the second tap.
          if(hold&&!finishing&&event.error==='no-speech'&&words()&&restarts<MAX_RESUMES)return;
          if(hold&&words()){complete(true,'The browser stopped voice capture early. Captured details are kept; an unfinished expense needs its missing fields before saving.');return;}
          const messages={'not-allowed':'Microphone permission was denied. Allow microphone access in this site’s browser settings, or type.','service-not-allowed':'The browser’s speech service is unavailable. On Safari, check that Siri is enabled, or use keyboard dictation.','language-not-supported':'The browser could not recognize the requested language. Use keyboard dictation or type your words.','audio-capture':'The browser could not capture microphone audio. Check microphone access and retry, or use keyboard dictation.',network:'Speech recognition needs a connection. Retry or type.','no-speech':'No speech was heard. Tap, wait for “Speak now”, speak, then tap again. Retry or use keyboard dictation.'};
          stop();onError(messages[event.error]||'Voice input stopped. Retry or type.');
        };
        current.onend=()=>{
          if(!fresh())return;
          if(!hold||finishing){complete();return;}
          if(!words()){stop();onError('No speech was recognized. Tap, wait for “Speak now”, speak, then tap again. Retry or use keyboard dictation.');return;}
          clearStartup();interrupted=true;
          // A session that heard words, or captured audio through a pause, resumes; one that never started does not loop.
          if((segments.some(s=>s.text)||cycleCaptured)&&restarts<MAX_RESUMES){
            completed.push(...segments);segments=[];restarts++;detach(current);recognition=null;
            notice='The browser briefly paused recognition. Review that every expense is included.';onState('restarting');
            // Resume only within this still-running recording; the turn deadline is never reset.
            restartTimer=host.setTimeout(()=>{if(ticket!==generation)return;restartTimer=null;listen();},250);return;
          }
          detach(current);recognition=null;ended=true;notice='The browser stopped voice capture early. Captured details may be incomplete; tap to review.';onState('ended');
        };
        onState(restarts?'restarting':'starting');current.start();
        if(fresh()&&!cycleCaptured)startupTimer=host.setTimeout(()=>{
          if(!fresh())return;
          if(words()){complete(true,'Voice capture could not resume. Captured details are kept; check for missing expenses.');return;}
          stop();onError('The browser did not report microphone capture. On Safari, check this site’s microphone permission and that Siri is enabled. Retry or use keyboard dictation. Your draft is kept.');
        },12000);
      }catch{if(words())complete(true,'Voice capture could not resume. Captured details are kept; check for missing expenses.');else{stop();onError('Voice input could not start. Retry or type.');}}
    }
    finishTurn=()=>{
      if(ticket!==generation||finishing)return;finishing=true;clearStartup();clearRestart();
      if(!hold){onState('processing');try{recognition?.stop();}catch{stop();}return;}
      if(ended||!recognition){complete(interrupted);return;}
      if(!captured&&!heardSpeech&&!words()){stop();onError('Microphone was not ready. Tap, wait for “Speak now”, speak, then tap again.');return;}
      if(timer!==null)host.clearTimeout(timer);timer=null;onState('processing');
      finalTimer=host.setTimeout(()=>{if(words())complete(true);else{stop();onError('No words came back after you stopped. Retry or use keyboard dictation. Your draft is kept.');}},5000);
      try{recognition.stop();}catch{complete(true);}
    };
    listen();
    if(ticket===generation)timer=host.setTimeout(()=>{
      if(ticket!==generation)return;
      if(hold&&words()){complete(true,'Recording reached the 90-second limit. Captured details are kept; complete any unfinished expense before saving.');return;}
      const seconds=limit/1000,message=heardSpeech?`Speech was detected, but no words came back within ${seconds} seconds. Retry or use keyboard dictation. Your draft is kept.`:captured?`Microphone capture started, but no words came back within ${seconds} seconds. Retry or use keyboard dictation. Your draft is kept.`:`Listening timed out after ${seconds} seconds. Your draft is kept.`;
      stop();onError(message);
    },limit);
  }
  return {supported:Boolean(Recognition),start,stop,finish(){finishTurn?.();},dispose(){stop();}};
}
