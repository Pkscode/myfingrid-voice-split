import { locales } from './language.js';
export function createSpeech(host, { onText, onState, onError, onPreview=()=>{} }) {
  const Recognition=host.SpeechRecognition || host.webkitSpeechRecognition;
  let recognition=null, generation=0, timer=null, startupTimer=null, finalTimer=null, finishTurn=null;
  const clearStartup=()=>{if(startupTimer!==null)host.clearTimeout(startupTimer);startupTimer=null;};
  const clearTimer=()=>{for(const id of [timer,finalTimer])if(id!==null)host.clearTimeout(id);timer=finalTimer=null;clearStartup();};
  function stop(abort=true) {
    generation++;clearTimer();finishTurn=null;
    const current=recognition;recognition=null;
    if(current){current.onresult=current.onerror=current.onend=current.onaudiostart=current.onspeechstart=current.onaudioend=null;try{abort?current.abort():current.stop();}catch{/* Already stopped. */}}
    onState('idle');
  }
  function start(language='en',context=null,{hold=false}={}) {
    stop();
    if(!Recognition){onError('Speech recognition is unavailable. Type below or use your device’s dictation.');return;}
    const ticket=++generation;let delivered=false,captured=false,heardSpeech=false,finishing=false,ended=false,interrupted=false,segments=[];
    const words=()=>segments.map(segment=>segment.text).filter(Boolean).join(' ').trim();
    function complete(forceReview=false){
      if(ticket!==generation||delivered)return;
      const transcript=words(),uncertain=forceReview||interrupted||segments.some(s=>!s.final||!Number.isFinite(s.confidence)||s.confidence<=0);
      const confidence=uncertain?null:segments.reduce((minimum,s)=>Math.min(minimum,s.confidence),1);
      delivered=true;stop();
      if(!transcript)onError('No speech was recognized. Hold until “Speak now” appears, speak, then release. You can also use keyboard dictation.');
      else onText(transcript,Number.isFinite(confidence)?confidence:null,context);
    }
    try{
      const current=new Recognition();recognition=current;
      current.lang=locales[language] || locales.en;current.continuous=hold;current.interimResults=hold;current.maxAlternatives=1;
      current.onaudiostart=()=>{if(ticket!==generation||finishing)return;captured=true;clearStartup();onState('listening');};
      current.onspeechstart=()=>{if(ticket!==generation||finishing)return;heardSpeech=true;clearStartup();onState('speech');};
      current.onaudioend=()=>{if(ticket===generation)onState(hold&&!finishing?'ended':'processing');};
      current.onresult=event=>{
        if(ticket!==generation||delivered)return;
        if(!hold){const result=event.results[event.resultIndex || 0];if(result?.isFinal===false)return;segments=[{text:result?.[0]?.transcript?.trim()||'',confidence:result?.[0]?.confidence,final:true}];}
        else segments=Array.from(event.results,result=>({text:result?.[0]?.transcript?.trim()||'',confidence:result?.[0]?.confidence,final:result?.isFinal!==false}));
        if(words().length>800){stop();onError('That transcript is too long. Use a shorter command or the manual form.');return;}
        if(!hold){complete();return;}
        onPreview(words(),context);
      };
      finishTurn=()=>{
        if(ticket!==generation||finishing)return;
        finishing=true;clearStartup();
        if(!hold){onState('processing');try{current.stop();}catch{stop();}return;}
        if(ended){complete(interrupted);return;}
        if(!captured&&!heardSpeech&&!words()){stop();onError('Microphone was not ready. Hold until “Speak now” appears, then speak and release.');return;}
        if(timer!==null)host.clearTimeout(timer);timer=null;onState('processing');
        // Some Safari turns never send end/final callbacks after stop.
        finalTimer=host.setTimeout(()=>{if(words())complete(true);else{stop();onError('No words came back after release. Retry or use keyboard dictation. Your draft is kept.');}},5000);
        try{current.stop();}catch{complete(true);}
      };
      current.onerror=event=>{
        if(ticket!==generation)return;
        if(hold&&words()){complete(true);return;}
        const messages={'not-allowed':'Microphone permission was denied. Allow microphone access in this site’s browser settings, or type.','service-not-allowed':'The browser’s speech service is unavailable. On Safari, check that Siri is enabled, or use keyboard dictation.','language-not-supported':'The browser could not recognize the requested language. Use keyboard dictation or type your words.','audio-capture':'The browser could not capture microphone audio. Check microphone access and retry, or use keyboard dictation.',network:'Speech recognition needs a connection. Retry or type.','no-speech':'No speech was heard. Hold until “Speak now”, speak, then release. Retry or use keyboard dictation.'};
        stop();onError(messages[event.error] || 'Voice input stopped. Retry or type.');
      };
      current.onend=()=>{
        if(ticket!==generation)return;
        if(!hold||finishing){complete();return;}
        if(!words()){stop();onError('No speech was recognized. Hold until “Speak now”, speak, then release. Retry or use keyboard dictation.');return;}
        ended=true;interrupted=true;clearStartup();onState('ended');
      };
      onState('starting');current.start();
      if(ticket===generation){
        if(!captured&&!heardSpeech)startupTimer=host.setTimeout(()=>{if(ticket!==generation)return;stop();onError('The browser did not report microphone capture. On Safari, check this site’s microphone permission and that Siri is enabled. Retry or use keyboard dictation. Your draft is kept.');},12000);
        timer=host.setTimeout(()=>{
          if(ticket!==generation)return;
          if(hold&&words()){complete(true);return;}
          const message=heardSpeech?'Speech was detected, but no words came back within 30 seconds. Retry or use keyboard dictation. Your draft is kept.':captured?'Microphone capture started, but no words came back within 30 seconds. Retry or use keyboard dictation. Your draft is kept.':'Listening timed out after 30 seconds. Your draft is kept.';
          stop();onError(message);
        },30000);
      }
    }catch{stop();onError('Voice input could not start. Retry or type.');}
  }
  return {supported:Boolean(Recognition),start,stop,finish(){finishTurn?.();},dispose(){stop();}};
}
