import { locales } from './language.js';
export function createSpeech(host, { onText, onState, onError }) {
  const Recognition=host.SpeechRecognition || host.webkitSpeechRecognition;
  let recognition=null, generation=0, timer=null, startupTimer=null, finishing=false;
  const clearStartup=()=>{if(startupTimer!==null)host.clearTimeout(startupTimer);startupTimer=null;};
  const clearTimer=()=>{if(timer!==null)host.clearTimeout(timer);timer=null;clearStartup();};
  function stop(abort=true) {
    generation++;clearTimer();
    const current=recognition;recognition=null;
    if(current){current.onresult=current.onerror=current.onend=current.onaudiostart=current.onspeechstart=current.onaudioend=null;try{abort?current.abort():current.stop();}catch{/* Already stopped. */}}
    onState('idle');
  }
  function start(language='en',context=null) {
    stop();
    if(!Recognition){onError('Speech recognition is unavailable. Type below or use your device’s dictation.');return;}
    const ticket=++generation;let delivered=false, captured=false, heardSpeech=false;finishing=false;
    try{
      const current=new Recognition();recognition=current;
      current.lang=locales[language] || locales.en;current.continuous=false;current.interimResults=false;current.maxAlternatives=1;
      current.onaudiostart=()=>{
        if(ticket!==generation || finishing)return;
        captured=true;clearStartup();onState('listening');
      };
      current.onspeechstart=()=>{
        if(ticket!==generation || finishing)return;
        heardSpeech=true;clearStartup();onState('speech');
      };
      current.onaudioend=()=>{if(ticket===generation){finishing=true;clearStartup();onState('processing');}};
      current.onresult=event=>{
        if(ticket!==generation || delivered)return;
        const result=event.results[event.resultIndex || 0];
        if(result?.isFinal===false)return;
        const transcript=result?.[0]?.transcript?.trim();
        const confidence=result?.[0]?.confidence;
        delivered=true;stop();
        if(!transcript)onError('No speech was recognized. Please retry or type.');
        else if(transcript.length>800)onError('That transcript is too long. Use a shorter command or the manual form.');
        else onText(transcript,Number.isFinite(confidence)&&confidence>0?confidence:null,context);
      };
      current.onerror=event=>{
        if(ticket!==generation)return;
        const messages={'not-allowed':'Microphone permission was denied. Allow this site to use the microphone in Safari’s website settings, or continue by typing.','service-not-allowed':'The browser’s speech service is unavailable. On Safari, check that Siri is enabled, or use keyboard dictation.','language-not-supported':'The browser could not recognize the requested language. Use keyboard dictation or type your words.','audio-capture':'The browser could not capture microphone audio. Check microphone access and retry, or use keyboard dictation.',network:'Speech recognition needs a connection. Retry or type.','no-speech':'No speech was heard. Retry or type.'};
        stop();onError(messages[event.error] || 'Voice input stopped. Retry or type.');
      };
      current.onend=()=>{if(ticket===generation){stop();if(!delivered)onError('No speech was recognized. Retry or type.');}};
      onState('starting');current.start();
      if(ticket===generation){
        if(!captured&&!heardSpeech&&!finishing)startupTimer=host.setTimeout(()=>{
          if(ticket!==generation)return;
          stop();onError('The browser did not report microphone capture. On Safari, check this site’s microphone permission and that Siri is enabled. Retry or use keyboard dictation. Your draft is kept.');
        },12000);
        timer=host.setTimeout(()=>{
          if(ticket!==generation)return;
          const message=heardSpeech?'Speech was detected, but no words came back within 30 seconds. Retry or use keyboard dictation. Your draft is kept.':captured?'Microphone capture started, but no words came back within 30 seconds. Retry or use keyboard dictation. Your draft is kept.':'Listening timed out after 30 seconds. Your draft is kept.';
          stop();onError(message);
        },30000);
      }
    }catch{stop();onError('Voice input could not start. Retry or type.');}
  }
  function finish(){if(!recognition)return;finishing=true;clearStartup();onState('processing');try{recognition.stop();}catch{stop();}}
  return {supported:Boolean(Recognition),start,stop,finish,dispose(){stop();}};
}
