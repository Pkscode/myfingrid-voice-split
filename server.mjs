import { createServer } from 'node:http';
import {Readable} from 'node:stream';
import {routeFor} from './lib/router.js';
import { readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep, extname } from 'node:path';

const root = fileURLToPath(new URL(process.env.SERVE_DIST === '1' ? './dist/' : './public/', import.meta.url));
const qrLibrary = fileURLToPath(new URL('./node_modules/qrcode-generator/dist/qrcode.mjs', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
export const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://jedpanaruusromvzvuzv.supabase.co wss://jedpanaruusromvzvuzv.supabase.co; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  const handler=routeFor(req.url?.split('?')[0]);
  if(handler){
    try{const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(!['GET','HEAD'].includes(req.method)?{body:Readable.toWeb(req),duplex:'half'}:{})});const response=await handler(request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));}
    catch{res.writeHead(400,{'Content-Type':'application/json'});res.end('{"error":"Invalid request."}');}
    return;
  }
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.split('/').some(part => part.startsWith('.'))) { res.writeHead(404); return res.end(); }
    // Development serves the QR library straight from node_modules; the build copies it into dist/vendor.
    if (pathname === '/vendor/qrcode.js') { try { const data = await readFile(qrLibrary); res.writeHead(200, { 'Content-Type': types['.js'], 'Cache-Control': 'no-cache' }); return res.end(req.method === 'HEAD' ? undefined : data); } catch {} }
    if (pathname === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(req.method === 'HEAD' ? undefined : '{"ok":true}'); }
    const path = resolve(root, '.' + (pathname.endsWith('/') ? `${pathname}index.html` : pathname));
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep) || !types[extname(path)]) { res.writeHead(404); return res.end(req.method === 'HEAD' ? undefined : 'Not found'); }
    const canonical = await realpath(path);
    if (!canonical.startsWith(root.endsWith(sep) ? root : root + sep)) { res.writeHead(404); return res.end(); }
    const data = await readFile(canonical);
    res.writeHead(200, { 'Content-Type': types[extname(path)], 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(404); res.end(req.method === 'HEAD' ? undefined : 'Not found'); }
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => console.log(`Voice Split: http://localhost:${server.address().port}`));
}
