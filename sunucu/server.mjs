// Entry point on the VPS: `node sunucu/server.mjs` (systemd birlikte@ekip, behind Caddy).
// Settings come only from environment variables; see sunucu/ORTAM.md.
import {createRequire} from 'node:module';
import {mkdir, access, stat, constants} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createApp, API_YOLLARI} from './uygulama.mjs';
import {kurallariOku} from './vercel-kurallari.mjs';

const require = createRequire(import.meta.url);
const depo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hataYaz = mesaj => console.error(mesaj);
function dur(mesaj) { hataYaz(`ekip başlatılamadı: ${mesaj}`); process.exit(1); }

const port = Number(process.env.PORT);
if (!/^\d{1,5}$/.test(process.env.PORT || '') || port < 1 || port > 65535) dur('PORT zorunlu (1-65535).');
const host = process.env.HOST || '127.0.0.1';
if (!['production', 'test'].includes(process.env.APP_ENV)) dur('APP_ENV production ya da test olmalı.');
if (!process.env.DATABASE_URL) dur('DATABASE_URL zorunlu.');
const dosyaKoku = process.env.DOSYA_KOKU;
if (!dosyaKoku || !path.isAbsolute(dosyaKoku)) dur('DOSYA_KOKU mutlak bir klasör yolu olmalı.');
try {
  await mkdir(dosyaKoku, {recursive: true, mode: 0o750});
  await access(dosyaKoku, constants.R_OK | constants.W_OK);
} catch (e) { dur(`DOSYA_KOKU kullanılamıyor (${e.code || e.name}).`); }

let kurallar;
try { kurallar = kurallariOku(path.join(depo, 'vercel.json')); } catch (e) { dur(`vercel.json okunamadı: ${e.message}`); }
const statikKok = path.resolve(depo, kurallar.cikti);
try { if (!(await stat(path.join(statikKok, 'index.html'))).isFile()) throw new Error(); } catch { dur(`${kurallar.cikti}/index.html bulunamadı; önce derleme gerekir.`); }

// Load every handler now, so a missing file stops the release before it goes live.
const isleyiciler = Object.fromEntries(Object.keys(API_YOLLARI).map(ad => [ad, require(path.join(depo, 'api', `${ad}.js`))]));
const {getDatabase, closeDatabase} = require('../server/database.cjs');
const {getDiskStorage} = require('../server/disk-storage.cjs');

function sureSiniri(ms) {
  let zaman;
  return {bekle: new Promise((_, reject) => { zaman = setTimeout(() => reject(Object.assign(new Error('timeout'), {code: 'ETIMEDOUT'})), ms); }), iptal: () => clearTimeout(zaman)};
}
async function saglik() {
  const sinir = sureSiniri(3000);
  try { await Promise.race([getDatabase().ping(), sinir.bekle]); } finally { sinir.iptal(); }
  await access(dosyaKoku, constants.W_OK);
}

const {server, kapat} = createApp({kok: statikKok, kurallar, isleyiciler, saglik, surum: process.env.SURUM || null, gunluk: hataYaz});

process.on('unhandledRejection', e => hataYaz(`ekip yakalanmamış hata: ${e?.code || e?.name || 'bilinmiyor'}`));
process.on('uncaughtException', e => { hataYaz(`ekip ölümcül hata: ${e?.code || e?.name || 'bilinmiyor'}`); process.exit(1); });

let kapaniyor = false;
async function kapan(sinyal) {
  if (kapaniyor) return;
  kapaniyor = true;
  console.log(`ekip kapanıyor (${sinyal})`);
  // Contract: stop accepting, finish open work, close the pool, exit within 10 seconds.
  const zorla = setTimeout(async () => {
    hataYaz('ekip kapanış süresi doldu; açık bağlantılar kesiliyor.');
    server.closeAllConnections();
    await Promise.race([closeDatabase().catch(() => {}), new Promise(r => setTimeout(r, 1000))]);
    process.exit(0);
  }, 8000);
  zorla.unref();
  try {
    await kapat();
    await closeDatabase();
  } catch (e) { hataYaz(`ekip kapanış hatası: ${e?.code || e?.name || 'bilinmiyor'}`); }
  process.exit(0);
}
process.on('SIGTERM', () => kapan('SIGTERM'));
process.on('SIGINT', () => kapan('SIGINT'));

server.on('error', e => dur(`dinlenemedi (${e.code || e.name}).`));
server.listen(port, host, () => {
  console.log(`ekip dinliyor: http://${host}:${port} (${process.env.APP_ENV}, sürüm ${process.env.SURUM || 'yok'})`);
  getDiskStorage().sweepTemporary().then(n => { if (n) console.log(`ekip: yarım kalmış ${n} geçici dosya silindi`); })
    .catch(e => hataYaz(`ekip geçici dosya temizliği başarısız: ${e?.code || e?.name || 'bilinmiyor'}`));
});
