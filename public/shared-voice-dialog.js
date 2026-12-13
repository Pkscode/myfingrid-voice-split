import {isCancel} from './language.js';
// A group capture owns its destination until review or dismissal, including when speech falls back to typing.
export function createSharedVoiceDialog({doc, openDialog, speech, language, getOwner, review, returnToGroup}) {
  const byId = id => doc.getElementById(id);
  const dialog = byId('sharedVoiceDialog');
  const status = byId('groupVoiceStatus');
  const words = byId('groupVoiceCommand');
  let session = null;

  function close() {
    const previous = session;
    session = null;
    if (previous) speech.stop();
    if (dialog.open) dialog.close();
    words.value = '';
    return previous;
  }
  function back() {
    const previous = close();
    if (!previous || previous.owner !== getOwner()) return;
    if (previous.callbacks?.onCancel) previous.callbacks.onCancel();
    else returnToGroup(previous.groupId);
  }
  function type(message = '',keepRecording=false) {
    if (!session) return;
    session.typing = true;
    if(!keepRecording)speech.stop();
    byId('retryGroupRecording').hidden=!speech.canRetry;
    byId('groupVoiceControls').hidden = true;
    byId('groupVoiceForm').hidden = false;
    status.textContent = message;
    words.focus();
  }
  function finish(result) {
    const previous = close();
    if (!previous || previous.owner !== getOwner()) return;
    if (previous.callbacks?.onReview) previous.callbacks.onReview(result);
    else review(previous.groupId, result);
  }
  byId('retryGroupRecording').onclick=()=>{if(!session||session.owner!==getOwner()||!speech.canRetry)return;session.typing=false;byId('groupVoiceControls').hidden=false;byId('groupVoiceForm').hidden=true;byId('retryGroupRecording').hidden=true;speech.retry();};
  words.oninput=()=>{speech.stop();byId('retryGroupRecording').hidden=true;};
  byId('stopGroupVoice').onclick = () => {
    if (session && !session.typing) speech.finish();
  };
  byId('typeGroupVoice').onclick = () => type();
  byId('closeGroupVoice').onclick = back;
  dialog.addEventListener('cancel', event => { event.preventDefault(); back(); });
  byId('groupVoiceForm').onsubmit = event => {
    event.preventDefault();
    if (session?.typing && words.value.trim()) finish({text: words.value.trim()});
  };
  return {
    get groupId() { return session?.groupId; },
    open(groupId, name, callbacks) {
      close();
      const owner = getOwner();
      if (!owner) return;
      session = {groupId, owner, callbacks, typing: false};
      byId('retryGroupRecording').hidden=true;
      byId('groupVoiceTitle').textContent = name;
      byId('groupVoiceControls').hidden = false;
      byId('groupVoiceForm').hidden = true;
      byId('stopGroupVoice').disabled = true;
      status.textContent = 'Starting microphone…';
      openDialog(dialog);
      if (speech.supported) speech.start(language(), {sharedVoice: session}, {hold: true});
      else type('Voice recording is unavailable here. Type your command below.');
    },
    state(state, message) {
      if (!session || session.typing) return;
      status.textContent = message;
      byId('stopGroupVoice').disabled = !['listening', 'speech', 'ended', 'restarting'].includes(state);
    },
    receive(ticket, text, captureNotice) {
      if (!ticket?.sharedVoice) return false;
      if(ticket.sharedVoice===session&&isCancel(text)){back();return true;}
      if (ticket.sharedVoice === session && !session.typing) finish({text, captureNotice});
      return true;
    },
    error(message) {
      if (!session || session.typing) return false;
      type(message,Boolean(speech.canRetry));
      return true;
    },
    close
  };
}
