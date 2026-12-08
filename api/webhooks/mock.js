import {handleWebhook} from '../../lib/webhooks.js';
export function POST(request){return handleWebhook(request);}
