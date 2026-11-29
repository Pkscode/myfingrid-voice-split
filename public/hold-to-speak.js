// Pointer capture keeps release working when a finger drifts or the composer opens.
export function bindHoldToSpeak(button,{begin,finish,cancel,captureTarget=source=>source}){
  const buttons=Array.isArray(button)?button:[button],document=buttons[0].ownerDocument,window=document.defaultView;
  let active=null,target=null;
  function release(abort=false){
    if(active===null)return;
    const previous=active;active=null;
    target?.removeAttribute('data-held');
    if(typeof previous==='number'&&target?.hasPointerCapture?.(previous))target.releasePointerCapture(previous);
    target=null;(abort?cancel:finish)();
  }
  function start(input,source){
    if(active!==null||source.disabled)return;
    if(begin(source)===false)return;
    active=input;target=captureTarget(source);target.setAttribute('data-held','true');
    if(typeof input==='number')try{target.setPointerCapture(input);}catch{/* Document release handlers remain available. */}
  }
  function pointerDown(event){
    if(event.button!==0||event.isPrimary===false)return;
    event.preventDefault();start(event.pointerId,event.currentTarget);
  }
  function pointerUp(event){if(active===event.pointerId)release();}
  function pointerCancel(event){if(active===event.pointerId)release(true);}
  function lostCapture(event){if(active===event.pointerId)release(true);}
  function keyDown(event){
    if(![' ','Enter'].includes(event.key)||event.repeat)return;
    event.preventDefault();start(event.key,event.currentTarget);
  }
  function keyUp(event){if(active===event.key){event.preventDefault();release();}}
  function click(event){
    event.preventDefault();
    // Screen readers may activate a button without pointer or key events.
    if(event.detail===0){if(active==='virtual')release();else start('virtual',event.currentTarget);}
  }
  const blur=()=>release(true),visibility=()=>{if(document.hidden)release(true);};
  const contextMenu=event=>event.preventDefault();
  for(const item of buttons){item.addEventListener('pointerdown',pointerDown);item.addEventListener('keydown',keyDown);item.addEventListener('click',click);item.addEventListener('contextmenu',contextMenu);}
  document.addEventListener('pointerup',pointerUp,true);document.addEventListener('pointercancel',pointerCancel,true);document.addEventListener('lostpointercapture',lostCapture,true);document.addEventListener('keyup',keyUp,true);document.addEventListener('visibilitychange',visibility);window.addEventListener('blur',blur);
  return {cancel:()=>release(true),dispose(){
    release(true);for(const item of buttons){item.removeEventListener('pointerdown',pointerDown);item.removeEventListener('keydown',keyDown);item.removeEventListener('click',click);item.removeEventListener('contextmenu',contextMenu);}
    document.removeEventListener('pointerup',pointerUp,true);document.removeEventListener('pointercancel',pointerCancel,true);document.removeEventListener('lostpointercapture',lostCapture,true);document.removeEventListener('keyup',keyUp,true);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('blur',blur);
  }};
}
