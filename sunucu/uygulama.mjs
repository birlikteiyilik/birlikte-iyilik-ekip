// HTTP layer of the ekip server: the five API handlers, the static site in dist/ with
// the vercel.json rules, and the health check. server.mjs wires it to real services;
// tests wire it to PGlite and temporary folders.
import http from 'node:http';
import {createReadStream} from 'node:fs';
import {lstat} from 'node:fs/promises';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {basliklar, yenidenYaz} from './vercel-kurallari.mjs';

const MB = 1024 * 1024;
// Each API route states its own body limit. workspace keeps the 1.5 MB limit its JSON
// reader already enforces (a 750 KB board plus its change list); upload accepts one
// attachment of at most 10 MB and may take longer than the 60 s handler limit on a slow
// connection, because the bytes now travel through this server instead of to Blob.
export const API_YOLLARI = Object.freeze({
  workspace: {govde: 1.5 * MB},
  upload: {govde: 10 * MB, sure: 300_000},
  file: {govde: 16 * 1024},
  backup: {govde: 16 * 1024},
  maintenance: {govde: 16 * 1024}
});

const TURLER = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
  '.webmanifest': 'application/manifest+json', '.xml': 'application/xml'
};
// Never served even if such a file ends up in dist/: hidden files, notes and source maps.
function engelli(goreli) {
  return goreli.split('/').some(parca => parca.startsWith('.')) || /\.(md|map|cjs|mjs|ts|env)$/i.test(goreli);
}
const GIRIS = '/index.html';

function jsonYanit(res, status, govde, ek = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(ek)) res.setHeader(k, v);
  res.end(JSON.stringify(govde));
}
const hata = (status, detail) => ({error: {status, detail}});

export function createApp({kok, kurallar, isleyiciler, saglik, surum = null, uygulama = 'ekip', gunluk = m => console.error(m)}) {
  const statikKok = path.resolve(kok);
  const varsayilanSure = kurallar.maxDuration * 1000;
  let kapaniyor = false;

  function kuralBasliklari(res, ...yollar) {
    for (const yol of yollar) for (const [key, value] of basliklar(kurallar, yol)) res.setHeader(key, value);
  }

  async function dosyaBul(yol) {
    let cozulmus;
    try { cozulmus = decodeURIComponent(yol); } catch { return {gecersiz: true}; }
    if (cozulmus.includes('\0') || cozulmus.includes('\\')) return {gecersiz: true};
    let goreli = cozulmus.replace(/^\/+/, '');
    if (goreli === '' || goreli.endsWith('/')) goreli += 'index.html';
    const tam = path.resolve(statikKok, goreli);
    if (!tam.startsWith(statikKok + path.sep) || engelli(path.relative(statikKok, tam).split(path.sep).join('/'))) return null;
    try {
      const bilgi = await lstat(tam);
      return bilgi.isFile() ? {tam, bilgi, sunulan: '/' + path.relative(statikKok, tam).split(path.sep).join('/')} : null;
    } catch { return null; }
  }

  async function dosyaGonder(req, res, {tam, bilgi}) {
    const etag = `W/"${bilgi.size.toString(16)}-${Math.floor(bilgi.mtimeMs).toString(16)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Last-Modified', bilgi.mtime.toUTCString());
    res.setHeader('Content-Type', TURLER[path.extname(tam).toLowerCase()] || 'application/octet-stream');
    const eslesen = String(req.headers['if-none-match'] || '').split(',').map(s => s.trim());
    if (eslesen.includes(etag) || eslesen.includes('*')) { res.statusCode = 304; res.end(); return; }
    res.setHeader('Content-Length', bilgi.size);
    if (req.method === 'HEAD') { res.end(); return; }
    await pipeline(createReadStream(tam), res);
  }

  async function statik(req, res, yol) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      kuralBasliklari(res, yol);
      jsonYanit(res, 405, hata(405, 'Yalnızca GET ve HEAD desteklenir.'), {Allow: 'GET, HEAD'});
      return;
    }
    const bulunan = await dosyaBul(yol);
    if (bulunan?.gecersiz) { kuralBasliklari(res, yol); jsonYanit(res, 400, hata(400, 'Geçersiz adres.')); return; }
    // Vercel's default for static files; vercel.json rules override it below.
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    if (bulunan) {
      // The rules of the file actually served also apply, so "/" gets the index.html rule.
      kuralBasliklari(res, yol, bulunan.sunulan);
      await dosyaGonder(req, res, bulunan);
      return;
    }
    // As on Vercel, the filesystem wins and rewrites apply only to missing files.
    const hedef = yenidenYaz(kurallar, yol);
    const hedefDosya = hedef ? await dosyaBul(hedef) : null;
    if (hedefDosya && !hedefDosya.gecersiz) {
      kuralBasliklari(res, yol, hedef);
      // The SPA entry must never be cached as if it were the requested path.
      if (hedefDosya.sunulan === GIRIS) res.setHeader('Cache-Control', 'no-cache');
      await dosyaGonder(req, res, hedefDosya);
      return;
    }
    kuralBasliklari(res, yol);
    jsonYanit(res, 404, hata(404, 'Bulunamadı.'));
  }

  async function api(req, res, ad) {
    const yolBilgisi = API_YOLLARI[ad];
    const uzunluk = Number(req.headers['content-length']);
    if (Number.isFinite(uzunluk) && uzunluk > yolBilgisi.govde) {
      jsonYanit(res, 413, hata(413, 'İstek boyutu sınırı aşıldı.'), {Connection: 'close'});
      return;
    }
    // Vercel stopped a function after maxDuration seconds. Here the request gets a 504 if no
    // response has started by then; a download that is already streaming is not cut off.
    const zamanlayici = setTimeout(() => {
      if (!res.headersSent) jsonYanit(res, 504, hata(504, 'İşlem zaman aşımına uğradı. Yeniden deneyin.'), {Connection: 'close'});
    }, yolBilgisi.sure ?? varsayilanSure);
    res.once('close', () => clearTimeout(zamanlayici));
    try {
      await isleyiciler[ad](req, res);
    } catch (e) {
      gunluk(`ekip API ${ad} beklenmeyen hata: ${e?.code || e?.name || 'bilinmiyor'}`);
      if (!res.headersSent) jsonYanit(res, 503, hata(503, 'Kayıt servisine ulaşılamıyor. Taslağınızı koruyup tekrar deneyin.'));
      else res.destroy();
    }
  }

  async function saglikYaniti(req, res) {
    let ok = true;
    try { await saglik(); } catch (e) { ok = false; gunluk(`ekip sağlık kontrolü başarısız: ${e?.code || e?.name || 'bilinmiyor'}`); }
    res.statusCode = ok ? 200 : 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ok, uygulama, surum}));
  }

  async function isle(req, res) {
    if (kapaniyor) res.setHeader('Connection', 'close');
    if (typeof req.url !== 'string' || !req.url.startsWith('/') || req.url.startsWith('//')) {
      jsonYanit(res, 400, hata(400, 'Geçersiz adres.'));
      return;
    }
    let yol;
    try { yol = new URL(req.url, 'http://yerel.invalid').pathname; } catch { jsonYanit(res, 400, hata(400, 'Geçersiz adres.')); return; }
    if (yol === '/__saglik' && (req.method === 'GET' || req.method === 'HEAD')) return saglikYaniti(req, res);
    if (yol === '/api' || yol.startsWith('/api/')) {
      kuralBasliklari(res, yol);
      const ad = yol.slice(5);
      if (Object.hasOwn(API_YOLLARI, ad)) return api(req, res, ad);
      jsonYanit(res, 404, hata(404, 'Bulunamadı.'));
      return;
    }
    return statik(req, res, yol);
  }

  const acik = new Set();
  const server = http.createServer((req, res) => {
    acik.add(res); res.once('close', () => acik.delete(res));
    isle(req, res).catch(e => {
      gunluk(`ekip sunucu hatası: ${e?.code || e?.name || 'bilinmiyor'}`);
      if (!res.headersSent) jsonYanit(res, 500, hata(500, 'Sunucu hatası.'));
      else res.destroy();
    });
  });
  // Caddy keeps upstream connections open for up to 2 minutes; stay open a little longer
  // so it never reuses a connection this side has just closed.
  server.keepAliveTimeout = 125_000;
  server.headersTimeout = 130_000;
  // Receiving one request (including a 10 MB upload) may take at most 5.5 minutes.
  server.requestTimeout = 330_000;
  // A connection with no traffic in either direction for 2 minutes is dropped.
  server.timeout = 120_000;

  function kapat() {
    if (kapaniyor) return new Promise(resolve => server.listening ? server.once('close', resolve) : resolve());
    kapaniyor = true;
    // Requests already running finish normally, then their connection is closed.
    for (const res of acik) if (!res.headersSent) res.setHeader('Connection', 'close');
    return new Promise(resolve => {
      server.close(() => resolve());
      server.closeIdleConnections();
      const yokla = setInterval(() => server.closeIdleConnections(), 200);
      server.once('close', () => clearInterval(yokla));
    });
  }
  return {server, kapat, isle};
}
