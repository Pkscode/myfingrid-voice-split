// Keep page capture in place until release, including early service completion/errors.
export function createCaptureReview({show,waiting,cancel}){
  let turn=null;
  const reveal=()=>{const result=turn.result;turn=null;show(result);};
  return {
    get active(){return turn!==null;},
    begin(){turn={held:true,result:null};},
    receive(result){
      if(!turn)return false;
      turn.result=result;
      if(turn.held)waiting(result);else reveal();
      return true;
    },
    finish(){if(!turn)return;turn.held=false;if(turn.result)reveal();},
    cancel(){if(!turn)return false;turn=null;cancel();return true;}
  };
}
