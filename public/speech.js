export function createSpeech(host, { onText, onState, onError }) {
  let recognition = null;
  let generation = 0;
  const Recognition = host.SpeechRecognition || host.webkitSpeechRecognition;
  function stop(abort = false) {
    if (!recognition) return;
    if (abort) {
      generation++;
      recognition.onresult = recognition.onerror = recognition.onend = null;
      recognition.abort(); recognition = null; onState('idle');
    } else recognition.stop();
  }
  function start() {
    if (!Recognition) { onError('Voice input is unavailable in this browser. Use Chrome with an internet connection, or type below.'); return; }
    if (recognition) return;
    host.speechSynthesis?.cancel();
    const current = ++generation;
    try {
      recognition = new Recognition();
      recognition.lang = 'en-IN'; recognition.continuous = false; recognition.interimResults = false; recognition.maxAlternatives = 1;
      recognition.onresult = event => {
        if (current !== generation) return;
        const result = event.results[event.resultIndex || 0];
        const transcript = result?.[0]?.transcript?.trim();
        const confidence = result?.[0]?.confidence;
        if (transcript) onText(transcript.slice(0, 800), confidence > 0 && confidence < 0.65);
        else onError('I did not catch that. Try again, or type below.');
      };
      recognition.onerror = event => {
        if (current !== generation) return;
        const errors = { 'not-allowed': 'Microphone access was denied. You can allow it in browser site settings, or continue by typing.', 'service-not-allowed': 'Speech recognition is blocked. Continue by typing.', 'audio-capture': 'No microphone was found. Connect one, or continue by typing.', 'network': 'Speech recognition needs a connection. Try again, or continue by typing.', 'no-speech': 'I did not hear any speech. Try again, or type below.' };
        onError(errors[event.error] || 'Voice input stopped. Please retry or type below.');
      };
      recognition.onend = () => { if (current === generation) { recognition = null; onState('idle'); } };
      onState('listening'); recognition.start();
    } catch { stop(true); onState('idle'); onError('Voice input could not start. Please retry or type below.'); }
  }
  function speak(text, enabled) {
    if (!enabled || !host.speechSynthesis || !host.SpeechSynthesisUtterance) return;
    stop(true); host.speechSynthesis.cancel();
    const utterance = new host.SpeechSynthesisUtterance(text);
    utterance.lang = 'en-IN'; utterance.rate = 0.96;
    host.speechSynthesis.speak(utterance);
  }
  return { supported: Boolean(Recognition), start, stop, speak, dispose() { stop(true); host.speechSynthesis?.cancel(); } };
}
