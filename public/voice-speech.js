import {abortable} from './abortable.js';
import {speechVocabulary} from './speech-vocabulary.js';
import { serviceAvailability } from './service-availability.js';
import { createSpeech } from './speech.js';
const MAX_BYTES = 2_000_000;
// One completed recording -> words -> existing editable review. This module has no persistence or confirmation API.
export function createVoiceSpeech(host, callbacks, { fetcher = (...args) => host.fetch(...args), getToken = async () => null, traceHeaders = async()=>({}), getVocabulary=()=>[],allowRetry=()=>true,onDiagnostic=()=>{}, consent = () => host.confirm('Send this microphone recording to Groq for English, Hindi or Hinglish transcription? Processing may occur outside India. This app does not store the recording.') } = {}) {
  const diagnostic=(stage,data)=>{try{onDiagnostic(stage,data);}catch{/* Diagnostics never interrupt recording. */}};
  const fallback = createSpeech(host, callbacks);
  let generation = 0, active = null, allowed = false, selecting = false,retained=null;
  function clearRetry(){if(retained)host.clearTimeout(retained.timer);retained=null;try{callbacks.onRetryAvailable?.(false);}catch{}}
  const availability = serviceAvailability('/api/transcribe', fetcher);
  void availability.check();
  const tracksOff = turn => { if (!turn?.stream) return; const stream = turn.stream; turn.stream = null; stream.getTracks().forEach(track => { track.onended = null; track.stop(); }); };
  function stop() {
    clearRetry();generation++; selecting = false; fallback.stop();
    const turn = active; active = null;
    if (!turn) return;
    host.clearTimeout(turn.timer); host.clearTimeout(turn.finalTimer); host.clearTimeout(turn.deadline); turn.controller.abort();
    if (turn.recorder) { turn.recorder.ondataavailable = turn.recorder.onstop = turn.recorder.onerror = null; if (turn.recorder.state !== 'inactive') try { turn.recorder.stop(); } catch {} }
    tracksOff(turn); turn.chunks = []; callbacks.onState('idle');
  }
  function fail(turn, message) {
    if(active!==turn)return;diagnostic('capture_error',{message});
    const keep=turn.retryable&&turn.audioBlob?.size&&allowRetry()&&(turn.attempts||0)<2?{blob:turn.audioBlob,type:turn.type,context:turn.context,terms:turn.terms,notice:turn.notice,attempts:turn.attempts||0}:null;
    stop();if(keep){retained=keep;retained.timer=host.setTimeout(()=>{clearRetry();},120000);try{callbacks.onRetryAvailable?.(true);}catch{}}callbacks.onError(message);
  }
  async function upload(turn) {
    if (active !== turn || turn.uploading) return;
    turn.uploading = true;
    tracksOff(turn); host.clearTimeout(turn.finalTimer);
    try {
      const blob = turn.audioBlob||new Blob(turn.chunks, { type: turn.type });turn.audioBlob=blob;turn.retryable=true;turn.chunks=[];
      if (!blob.size) throw Error('No audio was recorded. Retry or type instead.');
      const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      diagnostic('transcription_authorizing',{});
      const token = await abortable(getToken,turn.controller.signal);
      const extraHeaders=await abortable(traceHeaders,turn.controller.signal).catch(()=>({}));
      diagnostic('transcription_upload',{bytes:bytes.length,mime:turn.type});
      if (active !== turn) return;
      const response = await fetcher('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ audio: host.btoa(binary), type: turn.type,...(turn.terms?.length?{terms:turn.terms}:{}) }), signal: turn.controller.signal });
      diagnostic('transcription_response',{status:response.status,requestId:response.headers?.get?.('X-Request-ID')||''});
      if(response.status>=400&&response.status<500&&![401,429].includes(response.status))turn.retryable=false;
      if (response.status === 401) throw Error('The voice session expired. Reconnect and retry the recording while available, or type instead.');
      const body = await response.json().catch(() => ({}));
      if (active !== turn) return;
      if(response.status===422&&body.retryRecording===true)turn.retryable=true;
      if (!response.ok) throw Error(body.error || 'Voice transcription failed. Retry or type instead.');
      if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 800) throw Error('No usable words returned. Retry or type instead.');
      const text = body.text; stop();
      try{callbacks.onText(text, null, turn.context, turn.notice ? { notice: turn.notice } : undefined);}
      catch(error){diagnostic('review_delivery_failed',{transcript:text,message:error.name||'ReviewError',source:String(error.stack||'').split('\n')[1]?.slice(0,300)||''});callbacks.onError('Your words were transcribed, but the review could not open. Retry or type instead.');}
    } catch (error) { fail(turn, error instanceof TypeError ? 'Could not reach voice transcription. Retry the recording while available, or type instead.' : error.message || 'Voice transcription failed. Retry or type instead.'); }
  }
  function finish() {
    if (selecting) { stop(); callbacks.onError('Microphone was not ready. Wait for “Speak now” before speaking.'); return; }
    const turn = active;
    if (!turn) { fallback.finish(); return; }
    if (turn.finishing) return;
    if (!turn.recorder || turn.recorder.state !== 'recording') { fail(turn, 'Microphone was not ready. Tap again, wait for “Speak now”, then speak.'); return; }
    turn.finishing = true; host.clearTimeout(turn.timer); callbacks.onState('processing');
    turn.deadline = host.setTimeout(() => fail(turn, 'Voice input timed out. Retry or type instead.'), 40000);
    turn.finalTimer = host.setTimeout(() => fail(turn, 'The recording could not finish. Retry or type instead.'), 5000);
    turn.recorder.stop(); tracksOff(turn);
  }
  async function start(language = 'en', context = null, options = {}) {
    stop(); const ticket = generation; selecting = true; callbacks.onState('starting');
    const configured = await availability.check();
    diagnostic('transcription_availability',{kind:configured===true?'groq':configured===false?'browser_fallback':'unavailable'});
    if (!configured) {
      if (ticket !== generation) return;
      selecting = false;
      if (configured === null && !fallback.supported) {
        callbacks.onState('idle');
        callbacks.onError('Could not reach voice transcription. Try speaking again or type your command.');
      } else fallback.start(language, context, options);
      return;
    }
    if (ticket !== generation) return;
    selecting = false;
    if (!host.MediaRecorder || !host.navigator?.mediaDevices?.getUserMedia) { callbacks.onState('idle'); callbacks.onError('Audio recording is unavailable in this browser. Use HTTPS, type or use keyboard dictation.'); return; }
    if (!allowed) { if (!consent()) { callbacks.onState('idle'); callbacks.onError('Recording cancelled. You can type instead.'); return; } allowed = true; }
    let terms=[];try{terms=speechVocabulary(getVocabulary());}catch{/* Spelling hints are optional. */}
    const turn = { context,terms, controller: new AbortController(), chunks: [], size: 0 }; active = turn;
    turn.timer = host.setTimeout(() => fail(turn, 'Microphone did not start. Check permission and retry, or type instead.'), 15000);
    try {
      const stream = await host.navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true }, video: false });
      if (active !== turn) { stream.getTracks().forEach(track => track.stop()); return; }
      turn.stream = stream;
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(type => host.MediaRecorder.isTypeSupported(type));
      if (!mimeType) throw Error('This browser cannot record a supported audio format. Type or use keyboard dictation.');
      const recorder = new host.MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 }); turn.recorder = recorder; turn.type = mimeType.split(';')[0];
      recorder.ondataavailable = event => { if (active !== turn || !event.data.size) return; turn.size += event.data.size; if (turn.size > MAX_BYTES) { fail(turn, 'Recording is too large. Try a shorter command.'); return; } turn.chunks.push(event.data); };
      recorder.onerror = () => fail(turn, 'Microphone recording failed. Retry or type instead.');
      recorder.onstop = () => { if (active !== turn) return; if (!turn.finishing) { fail(turn, 'Recording was interrupted. Retry or type instead.'); return; } void upload(turn); };
      stream.getTracks().forEach(track => { track.onended = () => fail(turn, 'Microphone access ended. Retry or type instead.'); });
      recorder.start(1000); host.clearTimeout(turn.timer); callbacks.onState('listening');
      turn.timer = host.setTimeout(() => { turn.notice = 'Recording reached the time limit. Check that your command is complete before saving.'; finish(); }, options.hold ? 90000 : 30000);
    } catch (error) { fail(turn, error.name === 'NotAllowedError' ? 'Microphone permission was denied. Allow access in browser settings or type instead.' : error.message || 'Microphone could not start. Retry or type instead.'); }
  }
  function retry(){
    if(!retained)return false;const previous=retained;stop();
    const turn={context:previous.context,terms:previous.terms,notice:previous.notice,type:previous.type,audioBlob:previous.blob,attempts:previous.attempts+1,controller:new AbortController(),chunks:[],retryable:true};active=turn;
    callbacks.onState('processing');turn.deadline=host.setTimeout(()=>fail(turn,'Voice input timed out. Retry or type instead.'),40000);diagnostic('transcription_retry',{kind:'same_recording'});void upload(turn);return true;
  }
  return {retry,get canRetry(){return Boolean(retained);}, get supported() { return Boolean(fallback.supported || host.MediaRecorder && host.navigator?.mediaDevices?.getUserMedia); }, start, stop, finish, dispose: stop };
}
