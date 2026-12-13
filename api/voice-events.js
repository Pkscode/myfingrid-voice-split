import {handleVoiceEvents} from '../lib/voice-events-endpoint.js';
export const GET=request=>handleVoiceEvents(request);
export const POST=request=>handleVoiceEvents(request);
