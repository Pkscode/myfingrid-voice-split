// A recording started from the page button stays on the page; its words (or error) open the review as soon as they
// arrive. Nothing is held any more, so nothing waits for a release. Cancelling drops a late result.
export function createCaptureReview({show,cancel}){
  let active=false;
  return {
    get active(){return active;},
    begin(){active=true;},
    receive(result){if(!active)return false;active=false;show(result);return true;},
    cancel(){if(!active)return false;active=false;cancel();return true;}
  };
}
