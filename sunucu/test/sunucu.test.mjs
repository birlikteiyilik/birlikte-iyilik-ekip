// Routing, static files, vercel.json rules, health check, limits and shutdown.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, copyFile, mkdir, symlink} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import {depo, geciciKlasor, statikKokHazirla, dinle, sil, hamIstek} from './yardimci.mjs';
import {createApp, API_YOLLARI} from '../uygulama.mjs';
import {kurallariOku, kurallariDerle, kaynakDeseni, basliklar} from '../vercel-kurallari.mjs';

const vercel = JSON.parse(await readFile(path.join(depo, 'vercel.json'), 'utf8'));
const kurallar = kurallariOku(path.join(depo, 'vercel.json'));
const INDEX = '<!doctype html><title>Ekip</title>';
let statik, uygulama, adres, saglikli = true;
const cagrilar = [];
const isleyiciler = Object.fromEntries(Object.keys(API_YOLLARI).map(ad => [ad, async (req, res) => {
  cagrilar.push({ad, method: req.method, url: req.url});
  if (new URL(req.url, 'http://x').searchParams.has('bekle')) await new Promise(r => setTimeout(r, Number(new URL(req.url, 'http://x').searchParams.get('bekle'))));
  if (new URL(req.url, 'http://x').searchParams.has('patla')) throw Object.assign(new Error('postgres://gizli@host/db'), {code: 'XX000'});
  res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ad}));
}]));

before(async () => {
  statik = await geciciKlasor('ekip-statik-'); await statikKokHazirla(statik);
  uygulama = createApp({kok: statik, kurallar, isleyiciler, surum: 'abc1234', gunluk: () => {}, saglik: async () => { if (!saglikli) throw new Error('db yok'); }});
  adres = await dinle(uygulama.server);
});
after(async () => { await uygulama?.kapat(); await sil(statik); });
const guvenlik = r => {
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
};

test('health check answers with app name and release, and 503 when PostgreSQL is unreachable', async () => {
  let r = await fetch(adres + '/__saglik');
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), {ok: true, uygulama: 'ekip', surum: 'abc1234'});
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(adres + '/__saglik', {method: 'HEAD'})).status, 200);
  saglikli = false;
  try {
    r = await fetch(adres + '/__saglik');
    assert.equal(r.status, 503); assert.deepEqual(await r.json(), {ok: false, uygulama: 'ekip', surum: 'abc1234'});
  } finally { saglikli = true; }
});

test('static files carry the vercel.json headers, Vercel cache defaults and revalidation', async () => {
  const r = await fetch(adres + '/app.js');
  assert.equal(r.status, 200); assert.equal(await r.text(), 'console.log(1);\n'); guvenlik(r);
  assert.equal(r.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(r.headers.get('cache-control'), 'public, max-age=0, must-revalidate');
  const etag = r.headers.get('etag'); assert.ok(etag);
  const tekrar = await fetch(adres + '/app.js', {headers: {'If-None-Match': etag}});
  assert.equal(tekrar.status, 304); guvenlik(tekrar);
  const bas = await fetch(adres + '/styles.css', {method: 'HEAD'});
  assert.equal(bas.status, 200); assert.equal(bas.headers.get('content-length'), '7'); assert.equal(await bas.text(), '');
  assert.equal((await fetch(adres + '/assets/brand/logo.png')).headers.get('content-type'), 'image/png');
  const config = await fetch(adres + '/firebase-config.js');
  assert.equal(config.headers.get('cache-control'), 'no-store'); guvenlik(config);
  assert.equal((await fetch(adres + '/guide.html').then(x => x.text())), '<!doctype html><title>Rehber</title>');
});

test('index.html, the root and every SPA fallback are served with no-cache', async () => {
  for (const yol of ['/', '/index.html', '/proje/123', '/guide', '/assets', '/alt/', '/hub?x=1', '/%C3%A7al%C4%B1%C5%9Fma']) {
    const r = await fetch(adres + yol);
    assert.equal(r.status, 200, yol); assert.equal(await r.text(), INDEX, yol); guvenlik(r);
    assert.equal(r.headers.get('cache-control'), 'no-cache', yol);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
  }
  assert.equal((await fetch(adres + '/proje/1', {method: 'HEAD'})).status, 200);
});

test('hidden files, notes, sources and paths outside dist are never served', async () => {
  for (const yol of ['/.gizli', '/assets/brand/README.md', '/package.json', '/vercel.json', '/sunucu/server.mjs', '/server/http.cjs',
    '/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/assets/..%2f..%2fpackage.json', '/.git/config', '/node_modules/pg/package.json']) {
    const r = await hamIstek(adres + yol);
    assert.ok(r.status === 200 && r.govde === INDEX || r.status === 400, `${yol} -> ${r.status}`);
  }
  assert.equal((await hamIstek(adres + '/%00')).status, 400);
  assert.equal((await hamIstek(adres + '/%E0%A4%A')).status, 400);
  assert.equal((await hamIstek(adres + '//evil.example/x')).status, 400);
});

test('every API route reaches its own handler; unknown API paths are 404', async () => {
  cagrilar.length = 0;
  for (const ad of Object.keys(API_YOLLARI)) {
    const r = await fetch(`${adres}/api/${ad}?boardId=b1&mode=full`, {method: ad === 'workspace' ? 'POST' : 'GET', body: ad === 'workspace' ? '{}' : undefined});
    assert.deepEqual(await r.json(), {ad}); guvenlik(r);
  }
  assert.deepEqual(cagrilar.map(c => c.ad), Object.keys(API_YOLLARI));
  assert.equal(cagrilar[0].url, '/api/workspace?boardId=b1&mode=full'); assert.equal(cagrilar[0].method, 'POST');
  for (const yol of ['/api', '/api/', '/api/yok', '/api/workspace/fazla', '/api/workspace.js', '/api/constructor']) {
    const r = await fetch(adres + yol, {method: 'POST'});
    assert.equal(r.status, 404, yol); guvenlik(r); assert.equal((await r.json()).error.status, 404);
  }
  assert.equal(cagrilar.length, Object.keys(API_YOLLARI).length);
});

test('body limits are explicit per route and static paths accept only GET and HEAD', async () => {
  const ws = await hamIstek(adres + '/api/workspace', {method: 'POST', headers: {'Content-Length': String(2 * 1024 * 1024)}});
  assert.equal(ws.status, 413); assert.equal(ws.headers.connection, 'close');
  assert.equal((await hamIstek(adres + '/api/file', {method: 'GET', headers: {'Content-Length': String(100 * 1024)}})).status, 413);
  assert.equal(API_YOLLARI.upload.govde, 10 * 1024 * 1024);
  const post = await fetch(adres + '/proje/1', {method: 'POST', body: 'x'});
  assert.equal(post.status, 405); assert.equal(post.headers.get('allow'), 'GET, HEAD'); guvenlik(post);
});

test('handler failures and timeouts return generic JSON without internals', async () => {
  const r = await fetch(adres + '/api/backup?patla=1');
  assert.equal(r.status, 503); const metin = await r.text();
  assert.ok(!metin.includes('postgres') && !metin.includes('gizli'));
  const kisa = createApp({kok: statik, kurallar: {...kurallar, maxDuration: 1}, isleyiciler, saglik: async () => {}, gunluk: () => {}});
  const kisaAdres = await dinle(kisa.server);
  try {
    const t = await fetch(kisaAdres + '/api/workspace?bekle=1500', {method: 'POST', body: '{}'});
    assert.equal(t.status, 504); assert.equal((await t.json()).error.status, 504);
    assert.equal(kurallar.maxDuration, 60);
  } finally { await kisa.kapat(); }
});

test('shutdown stops accepting, lets open requests finish and then closes', async () => {
  const ayri = createApp({kok: statik, kurallar, isleyiciler, saglik: async () => {}, gunluk: () => {}});
  const ayriAdres = await dinle(ayri.server), port = ayri.server.address().port;
  const acik = fetch(ayriAdres + '/api/file?bekle=300');
  await new Promise(r => setTimeout(r, 50));
  const kapandi = ayri.kapat();
  const yanit = await acik;
  assert.equal(yanit.status, 200); assert.equal(yanit.headers.get('connection'), 'close'); assert.deepEqual(await yanit.json(), {ad: 'file'});
  await kapandi;
  await assert.rejects(() => new Promise((resolve, reject) => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); resolve(); }); s.on('error', reject); }));
});

test('vercel.json is the single source of rules; unknown rules stop the server from starting', () => {
  assert.equal(kurallar.cikti, 'dist');
  const spa = kaynakDeseni(vercel.rewrites[0].source);
  for (const yol of ['/', '/proje', '/apiler', '/api-x', '/a/api']) assert.ok(spa.test(yol), yol);
  for (const yol of ['/api', '/api/', '/api/workspace']) assert.ok(!spa.test(yol), yol);
  assert.ok(kaynakDeseni('/firebase-config.js').test('/firebase-config.js'));
  assert.ok(!kaynakDeseni('/firebase-config.js').test('/firebase-configXjs'));
  assert.ok(!kaynakDeseni('/index.html').test('/INDEX.HTML'));
  assert.ok(kaynakDeseni('/boards/:id').test('/boards/abc')); assert.ok(!kaynakDeseni('/boards/:id').test('/boards/a/b'));
  assert.deepEqual(new Map(basliklar(kurallar, '/firebase-config.js')).get('Cache-Control'), 'no-store');
  const birlesik = kurallariDerle({headers: [{source: '/(.*)', headers: [{key: 'X-A', value: '1'}, {key: 'Cache-Control', value: 'public'}]}, {source: '/x', headers: [{key: 'cache-control', value: 'no-store'}]}]});
  assert.deepEqual(basliklar(birlesik, '/x'), [['X-A', '1'], ['cache-control', 'no-store']]);
  for (const ekstra of [{redirects: []}, {cleanUrls: true}, {trailingSlash: false}, {middleware: 'x'}, {rewrites: [{source: '/(.*)', destination: 'https://x.example/'}]},
    {rewrites: [{source: '/:p*', destination: '/index.html'}]}, {headers: [{source: '/x', has: [], headers: []}]}, {functions: {'api/*.js': {memory: 1024}}}])
    assert.throws(() => kurallariDerle({...vercel, ...ekstra}), JSON.stringify(ekstra));
  assert.ok(Object.keys(kurallar.atlanan).includes('regions'));
});

async function surumKlasoru() {
  const kok = await geciciKlasor('ekip-surum-');
  await mkdir(path.join(kok, 'sunucu')); await mkdir(path.join(kok, 'dist'));
  for (const ad of ['server.mjs', 'uygulama.mjs', 'vercel-kurallari.mjs']) await copyFile(path.join(depo, 'sunucu', ad), path.join(kok, 'sunucu', ad));
  for (const ad of ['api', 'server', 'web', 'node_modules']) await symlink(path.join(depo, ad), path.join(kok, ad));
  await copyFile(path.join(depo, 'vercel.json'), path.join(kok, 'vercel.json'));
  await copyFile(path.join(depo, 'package.json'), path.join(kok, 'package.json'));
  await writeFile(path.join(kok, 'dist', 'index.html'), INDEX);
  return kok;
}
function baslat(kok, env) {
  const cocuk = spawn(process.execPath, ['sunucu/server.mjs'], {cwd: kok, env: {PATH: process.env.PATH, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
  let cikti = '', hata = '';
  cocuk.stdout.on('data', c => { cikti += c; }); cocuk.stderr.on('data', c => { hata += c; });
  const bitti = new Promise(resolve => cocuk.on('exit', (code, signal) => resolve({code, signal, cikti, hata: () => hata})));
  return {cocuk, bitti, hazir: () => new Promise((resolve, reject) => {
    const bak = setInterval(() => { if (cikti.includes('dinliyor')) { clearInterval(bak); resolve(); } }, 20);
    cocuk.on('exit', () => { clearInterval(bak); reject(new Error('sunucu açılmadı: ' + hata)); });
  })};
}
async function bosPort() {
  const s = net.createServer(); await new Promise(r => s.listen(0, '127.0.0.1', r)); const {port} = s.address(); await new Promise(r => s.close(r)); return port;
}

test('the real entry point validates its environment and exits cleanly on SIGTERM', async () => {
  const kok = await surumKlasoru(), dosyaKoku = path.join(await geciciKlasor('ekip-dosya-'), 'dosyalar');
  try {
    const eksik = baslat(kok, {APP_ENV: 'production', DATABASE_URL: 'postgresql:///ekip?host=/yok', DOSYA_KOKU: dosyaKoku});
    const sonuc = await eksik.bitti;
    assert.equal(sonuc.code, 1); assert.match(sonuc.hata(), /PORT zorunlu/); assert.equal(sonuc.hata().trim().split('\n').length, 1);
    const yanlisOrtam = await baslat(kok, {PORT: '1', APP_ENV: 'preview', DATABASE_URL: 'x', DOSYA_KOKU: dosyaKoku}).bitti;
    assert.equal(yanlisOrtam.code, 1); assert.match(yanlisOrtam.hata(), /APP_ENV/);
    const port = await bosPort();
    const s = baslat(kok, {PORT: String(port), APP_ENV: 'test', SURUM: 'deadbeef', DATABASE_URL: 'postgresql:///ekip?host=/olmayan/soket', DOSYA_KOKU: dosyaKoku});
    await s.hazir();
    const saglik = await fetch(`http://127.0.0.1:${port}/__saglik`);
    assert.equal(saglik.status, 503); assert.deepEqual(await saglik.json(), {ok: false, uygulama: 'ekip', surum: 'deadbeef'});
    const ana = await fetch(`http://127.0.0.1:${port}/proje/9`);
    assert.equal(ana.status, 200); assert.equal(await ana.text(), INDEX); assert.equal(ana.headers.get('cache-control'), 'no-cache');
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/workspace`, {method: 'POST', body: '{}'})).status, 401);
    const baslangic = Date.now(); s.cocuk.kill('SIGTERM');
    const cikis = await s.bitti;
    assert.equal(cikis.code, 0); assert.ok(Date.now() - baslangic < 10000);
    assert.ok(!/postgres|gizli|password/i.test(cikis.hata()));
  } finally { await sil(kok, path.dirname(dosyaKoku)); }
});
