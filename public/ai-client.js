export function createInterpreter({fetcher=fetch,getToken=async()=>null}={}){
  let configuration;
  async function enabled(){try{configuration??=fetcher('/api/interpret',{cache:'no-store'}).then(r=>r.ok?r.json():{enabled:false});return Boolean((await configuration).enabled);}catch{return false;}}
  return {enabled,async interpret(context,signal){
    if(!await enabled())return {disabled:true};
    const token=await getToken();
    if(signal?.aborted)throw Error('AI request cancelled.');
    const response=await fetcher('/api/interpret',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(context),signal});
    const body=await response.json();if(!response.ok)throw Object.assign(Error(body.error||'AI unavailable.'),{status:response.status,requestId:response.headers.get('X-Voice-Request-ID'),validationCode:body.error?.match(/\((V(?:MONEY|[1-9]|1[0-9])(?:-item[1-5])?(?:-(?:payer|participants))?|K[0-9](?:-entry[1-5])?(?:-[a-zA-Z]+)?)\)/)?.[1]||null});return body;
  }};
}
