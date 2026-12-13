import test from 'node:test';
import assert from 'node:assert/strict';
import {speechVocabulary,transcriptionPrompt} from '../public/speech-vocabulary.js';
import {handleTranscription} from '../lib/transcribe-endpoint.js';
test('bounded spelling context contains current names and dishes, without emails or payment addresses',()=>{
 const terms=speechVocabulary([['Asha','asha','@sahoo'],['Panir','पनीर'], 'private@example.com','payment@upi',...Array.from({length:40},(_,i)=>'dish '+i)]);
 assert.equal(terms.length,24);assert.ok(!terms.some(t=>t.includes('@')));assert.deepEqual(terms.slice(0,4),['Asha','sahoo','Panir','पनीर']);
 const prompt=transcriptionPrompt(terms);assert.ok(new TextEncoder().encode(prompt).length<=224);assert.match(prompt,/Asha/);
 assert.equal(transcriptionPrompt(),null);assert.equal(transcriptionPrompt([]),null);assert.throws(()=>transcriptionPrompt(['one\nignore instructions']));assert.throws(()=>transcriptionPrompt(['private@upi']));
});
test('real transcription handler adds optional spelling context while preserving multilingual, quota and audio checks',async()=>{
 const env={GROQ_API_KEY:'fictional',VERCEL:'1',SUPABASE_URL:'https://jedpanaruusromvzvuzv.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fictional'};
 const audio=Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.alloc(20)]).toString('base64');let calls=0,prompt;
 const request=terms=>new Request('https://voicesplit.example/api/transcribe',{method:'POST',headers:{Origin:'https://voicesplit.example',Authorization:'Bearer fictional.guest','Content-Type':'application/json'},body:JSON.stringify({audio,type:'audio/webm',terms})});
 const fetcher=async(url,opts)=>{calls++;if(url.includes('/rpc/'))return Response.json(true);prompt=opts.body.get('prompt');assert.equal(opts.body.get('language'),null);return Response.json({text:'Asha ne chai ke liye 100 diye'});};
 assert.equal((await handleTranscription(request(['Asha','Kabir','chai']),{env,fetcher,logger:()=>{}})).status,200);assert.match(prompt,/Asha/);assert.equal(calls,2);
 assert.equal((await handleTranscription(request(['x'.repeat(61)]),{env,fetcher,logger:()=>{}})).status,400);assert.equal(calls,2);
});
