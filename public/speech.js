import { locales } from './language.js';
export function createSpeech(host, { onText, onState, onError }) {
  const Recognition=host.SpeechRecognition || host.webkitSpeechRecognition;
  let recognition=null, generation=0, timer=null, utterance=null;
  const clearTimer=()=>{if(timer!==null)host.clearTimeout(timer);timer=null;};
  function stop(abort=true) {
    generation++;clearTimer();
    const current=recognition;recognition=null;
    if(current){current.onresult=current.onerror=current.onend=null;try{abort?current.abort():current.stop();}catch{/* Already stopped. */}}
    onState('idle');
  }
  function cancelReadback(){utterance=null;host.speechSynthesis?.cancel();}
  function start(language='en',context=null) {
    stop();cancelReadback();
    if(!Recognition){onError('Speech recognition is unavailable. Type below or use your device’s dictation.');return;}
    const ticket=++generation;let delivered=false;
    try{
      const current=new Recognition();recognition=current;
      current.lang=locales[language] || locales.en;current.continuous=false;current.interimResults=false;current.maxAlternatives=1;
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
        const messages={'not-allowed':'Microphone permission was denied. You can continue by typing.','service-not-allowed':'Speech recognition is blocked. Continue by typing.','audio-capture':'No microphone was found. Continue by typing.',network:'Speech recognition needs a connection. Retry or type.','no-speech':'No speech was heard. Retry or type.'};
        stop();onError(messages[event.error] || 'Voice input stopped. Retry or type.');
      };
      current.onend=()=>{if(ticket===generation){stop();if(!delivered)onError('No speech was recognized. Retry or type.');}};
      onState('listening');current.start();
      if(ticket===generation)timer=host.setTimeout(()=>{stop();onError('Listening timed out after 30 seconds. Your draft is kept.');},30000);
    }catch{stop();onError('Voice input could not start. Retry or type.');}
  }
  function speak(text,enabled,language='en') {
    if(!enabled)return;
    stop();cancelReadback();
    const synthesis=host.speechSynthesis;
    if(!synthesis || !host.SpeechSynthesisUtterance)return;
    const voices=synthesis.getVoices?.() || [];
    const locale=locales[language] || locales.en;
    const voice=voices.find(v=>v.lang.toLowerCase()===locale.toLowerCase()) || voices.find(v=>v.lang.startsWith(locale.slice(0,2)));
    if(!voice){onError('No matching readback voice is available. The prompt is shown as text.');return;}
    utterance=new host.SpeechSynthesisUtterance(text);utterance.lang=locale;utterance.voice=voice;utterance.rate=.96;
    synthesis.speak(utterance);
  }
  function finish(){clearTimer();try{recognition?.stop();}catch{stop();}}
  return {supported:Boolean(Recognition),start,stop,finish,speak,cancelReadback,dispose(){stop();cancelReadback();}};
}
