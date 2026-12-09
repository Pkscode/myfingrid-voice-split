// Tap to start recording, tap again to stop (owner request, 9 December 2026; replaces hold and release).
// `recording()` reads the microphone's real state, so a recording that ended by itself (time limit, error, words
// delivered) needs no extra tap, and a tap on any bound button stops the one recording. A second tap within
// DOUBLE_TAP_MS (a double-click) is ignored, so a recording can't stop as it starts. Keyboard and screen-reader
// activation are ordinary clicks.
export const DOUBLE_TAP_MS=400;
export function bindTapToSpeak(button,{begin,finish,recording,now=()=>Date.now()}){
  const buttons=Array.isArray(button)?button:[button];
  let last=-Infinity;
  function click(event){
    event.preventDefault();
    const source=event.currentTarget,time=now();
    if(time-last<DOUBLE_TAP_MS)return;
    if(recording()){last=time;finish();return;}
    if(source.disabled||begin(source)===false)return;
    last=time;
  }
  for(const item of buttons)item.addEventListener('click',click);
  return {dispose(){for(const item of buttons)item.removeEventListener('click',click);}};
}
