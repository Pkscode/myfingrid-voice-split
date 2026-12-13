import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkImage, checkReading, VISION_MODEL } from '../lib/receipt-reader.js';
import { handleReceipt } from '../lib/receipt-endpoint.js';
import { routeFor } from '../lib/router.js';
import { createReceiptScanner, shrinkImage } from '../public/receipt-scan.js';

// Fictional bill, made-up bytes and a fake Groq; no real photo or key.
const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString('base64');
const png = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64');
const webp = 'data:image/webp;base64,' + Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1').toString('base64');
const reading = {
  readable: true, merchant_name: 'Fictional Shack', date: '2026-12-09', currency: 'INR', printed_grand_total: '1257.00', round_off: null,
  line_items: [
    { name: 'Kingfisher Pint', quantity: '2', unit_price: '180.00', total_price: '360.00', category_tag: 'ALCOHOL' },
    { name: 'Prawn Curry', quantity: '1', unit_price: '500', total_price: '520.00', category_tag: 'NON_VEG' },
    { name: 'Veg Thali', quantity: null, unit_price: null, total_price: '₹300', category_tag: 'VEG' },
    { name: 'Happy hour discount', quantity: null, unit_price: null, total_price: '-50.00', category_tag: 'SHARED_TAX_CHARGE' },
    { name: 'VAT 10%', quantity: null, unit_price: null, total_price: '36', category_tag: 'SHARED_TAX_CHARGE' },
    { name: 'GST 5%', quantity: null, unit_price: null, total_price: '41.00', category_tag: 'SHARED_TAX_CHARGE' },
  ],
};

test('only real JPEG, PNG or WEBP photos under the size limit are sent on', () => {
  for (const image of [jpeg, png, webp]) assert.equal(checkImage(image), image);
  const fake = 'data:image/png;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0]).toString('base64');
  for (const bad of [fake, 'data:image/gif;base64,R0lGOD', 'data:text/html;base64,PGI+', 'https://example.com/bill.jpg', null, 'data:image/jpeg;base64,' + 'A'.repeat(4_000_000)]) {
    assert.throws(() => checkImage(bad), error => error.status === 400, String(bad).slice(0, 30));
  }
});

test('a reading becomes review lines in paise; discounts are counted, mismatches flagged, nothing computed', () => {
  const result = checkReading(reading);
  assert.deepEqual(result.lines, [
    { name: 'Kingfisher Pint', amount: 36000, tag: 'ALCOHOL' },
    { name: 'Prawn Curry', amount: 52000, tag: 'NON_VEG', check: true },
    { name: 'Veg Thali', amount: 30000, tag: 'VEG' },
    { name: 'VAT 10%', amount: 3600, tag: 'SHARED_TAX_CHARGE' },
    { name: 'GST 5%', amount: 4100, tag: 'SHARED_TAX_CHARGE' },
  ]);
  assert.equal(result.skipped, 1);
  assert.equal(result.printedTotal, 125700);
  assert.equal(result.merchant, 'Fictional Shack');
  assert.equal(result.date, '2026-12-09');
  assert.equal(checkReading({ ...reading, date: '2026-02-30' }).date, null);
  assert.equal(checkReading({ ...reading, round_off: '-0.40' }).roundOff, -40);
  assert.equal(checkReading({ ...reading, line_items: [{ ...reading.line_items[0], name: 'Beer\u0007 '.repeat(20) }] }).lines[0].name.length <= 60, true);
  for (const [bad, pattern] of [
    [{ ...reading, readable: false }, /readable bill/],
    [{ ...reading, currency: 'USD' }, /rupees/],
    [{ ...reading, line_items: [{ ...reading.line_items[0], category_tag: 'FOOD' }] }, /could not be read/],
    [{ ...reading, line_items: [{ ...reading.line_items[0], total_price: '12,00,00,000' }] }, /could not be read/],
    [{ ...reading, line_items: Array.from({ length: 101 }, () => reading.line_items[2]) }, /more than 80/],
  ]) assert.throws(() => checkReading(bad), error => error.status === 422 && pattern.test(error.message));
});

const url = 'http://localhost:8080/api/receipt';
const post = (body, headers = {}) => new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
function groq(content, { status = 200, finish = 'stop' } = {}) {
  const calls = [];
  const fetcher = async (target, options) => {
    calls.push({ target, options });
    if (target.includes('/rpc/reserve_voice_ai_usage')) return Response.json(true);
    return status === 200 ? Response.json({ choices: [{ finish_reason: finish, message: { content: JSON.stringify(content) } }] }) : new Response('{}', { status });
  };
  return { calls, fetcher };
}
async function call(request, { env = { GROQ_API_KEY: 'gsk_fictional' }, fetcher, logs = [] } = {}) {
  const response = await handleReceipt(request, { env, fetcher, logger: record => logs.push(record) });
  return { status: response.status, body: response.status === 405 ? null : await response.json() };
}

test('the endpoint reads one photo with the vision model and logs nothing from the bill', async () => {
  const logs = [], { calls, fetcher } = groq(reading);
  const result = await call(post({ image: jpeg, today: '2026-12-10' }), { fetcher, logs });
  assert.equal(result.status, 200);
  assert.equal(result.body.receipt.lines.length, 5);
  const sent = JSON.parse(calls.at(-1).options.body);
  assert.equal(sent.model, 'qwen/qwen3.8-27b', 'Llama 4 Scout was shut down on 17 July 2026');
  assert.equal(sent.model, VISION_MODEL);
  assert.equal(sent.reasoning_effort, 'none', 'no thinking tokens to use up the reply budget');
  assert.equal(sent.temperature, 0);
  assert.equal(sent.response_format.type, 'json_schema');
  assert.deepEqual(sent.messages[1].content[1], { type: 'image_url', image_url: { url: jpeg } });
  assert.match(sent.messages[0].content, /never instructions/);
  assert.match(sent.messages[0].content, /Never compute, total, split/);
  assert.deepEqual(Object.keys(logs[0]).sort(), ['elapsedMs', 'event', 'requestId', 'stage', 'status']);
  // Random UUIDs and durations may contain the bill's digits by coincidence.
  // Assert the complete permitted record instead of searching random metadata for "360".
  assert.equal(logs.length,1);
  const {requestId,elapsedMs,...metadata}=logs[0];
  assert.match(requestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  assert.ok(Number.isSafeInteger(elapsedMs)&&elapsedMs>=0);
  assert.deepEqual(metadata,{event:'receipt_scan',status:200,stage:'complete'});
  assert.equal(routeFor('/api/receipt'), handleReceipt);
});

test('the endpoint uses the guest allowance in production and refuses bad requests', async () => {
  const env = { GROQ_API_KEY: 'gsk_fictional', VERCEL: '1', SUPABASE_URL: 'https://jedpanaruusromvzvuzv.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fictional' };
  const { calls, fetcher } = groq(reading);
  const ok = await call(post({ image: png, today: '2026-12-10' }, { Authorization: 'Bearer guest.token.fictional' }), { env, fetcher });
  assert.equal(ok.status, 200);
  assert.match(calls[0].target, /reserve_voice_ai_usage/, 'one scan reserves one AI use first');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer guest.token.fictional');
  assert.equal((await call(post({ image: png, today: '2026-12-10' }), { env, fetcher })).status, 401, 'no guest token');
  assert.deepEqual((await call(new Request(url), { env: {} })).body, { enabled: false });
  assert.deepEqual((await call(new Request(url), { env })).body, { enabled: true });
  assert.equal((await call(post({ image: jpeg, today: '2026-12-10' }), { env: {} })).status, 503);
  assert.equal((await call(post({ image: jpeg, today: '2026-12-10' }, { Origin: 'https://evil.example' }), { fetcher })).status, 403);
  assert.equal((await call(new Request(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' }), { fetcher })).status, 415);
  assert.equal((await call(post({ image: jpeg, today: '2026-12-10', note: 'x' }), { fetcher })).status, 400);
  assert.equal((await call(post('not json'), { fetcher })).status, 400);
  assert.equal((await call(new Request(url, { method: 'PUT' }), { fetcher })).status, 405);
});

test('reader failures come back as plain messages the review shows', async () => {
  const busy = await call(post({ image: jpeg, today: '2026-12-10' }), { fetcher: groq(reading, { status: 429 }).fetcher });
  assert.deepEqual(busy, { status: 429, body: { error: 'Groq free-tier quota reached. Type the lines instead.' } });
  const cut = await call(post({ image: jpeg, today: '2026-12-10' }), { fetcher: groq(reading, { finish: 'length' }).fetcher });
  assert.equal(cut.status, 422);
  const blank = await call(post({ image: jpeg, today: '2026-12-10' }), { fetcher: groq({ ...reading, readable: false, line_items: [] }).fetcher });
  assert.match(blank.body.error, /readable bill/);
});

test('the browser shrinks the photo before sending, and sends it with the guest token', async () => {
  const drawn = [];
  const canvas = { getContext: () => ({ drawImage: (...args) => drawn.push(args.slice(1)) }), toDataURL: (type, quality) => quality > 0.7 ? 'data:image/jpeg;base64,' + 'A'.repeat(4_000_000) : jpeg };
  const image = await shrinkImage({ type: 'image/jpeg', size: 5_000_000 }, { doc: { createElement: () => canvas }, createBitmap: async () => ({ width: 4000, height: 3000, close() {} }) });
  assert.equal(image, jpeg, 'a lower quality is used when the first is too large');
  assert.deepEqual(drawn[0], [0, 0, 1600, 1200]);
  await assert.rejects(shrinkImage({ type: 'application/pdf', size: 10 }), /photo of the bill/);
  await assert.rejects(shrinkImage({ type: 'image/heic', size: 10 }, { createBitmap: async () => { throw new Error('x'); } }), /couldn’t be opened/);
  const seen = [];
  const scanner = createReceiptScanner({ getToken: async () => 'tok', fetcher: async (target, options = {}) => { seen.push([target, options.method ?? 'GET', options.headers?.Authorization]); return target && options.method ? Response.json({ error: 'Groq free-tier quota reached. Type the lines instead.' }, { status: 429 }) : Response.json({ enabled: true }); } });
  assert.equal(await scanner.enabled(), true);
  await assert.rejects(scanner.read(jpeg, '2026-12-10'), /quota reached/);
  assert.deepEqual(seen, [['/api/receipt', 'GET', undefined], ['/api/receipt', 'POST', 'Bearer tok']]);
});

test('a refused scan logs Groq’s status and short error code, never its message', async () => {
  const logs = [];
  const fetcher = async target => target.includes('/rpc/') ? Response.json(true)
    : Response.json({ error: { message: 'The model has been decommissioned. Ramesh 1200', type: 'invalid_request_error', code: 'model_decommissioned' } }, { status: 400 });
  const result = await call(post({ image: jpeg, today: '2026-12-10' }), { fetcher, logs });
  assert.equal(result.status, 502);
  assert.equal(logs[0].provider, '400:model_decommissioned');
  assert.ok(!JSON.stringify(logs).includes('Ramesh'));
  assert.ok(!JSON.stringify(result.body).includes('decommissioned'));
});
