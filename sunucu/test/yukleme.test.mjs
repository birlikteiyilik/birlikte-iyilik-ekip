// Upload, download and backups through the real HTTP server, PGlite and the disk adapter.
import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import path from 'node:path';
import {require, depo, geciciKlasor, ortamKur, statikKokHazirla, dinle, sil, hamIstek} from './yardimci.mjs';

const C = require('../../web/core');
const {createApp} = await import('../uygulama.mjs');
const {kurallariOku} = await import('../vercel-kurallari.mjs');
const sha = b => createHash('sha256').update(b).digest('hex');
let dosyaKoku, statik, ortam, uygulama, adres, board;
const kisiler = {};

async function kisi(ad, email, rol) {
  const uid = 'uid-' + ad, token = await ortam.imzala(uid, email);
  if (rol) await ortam.db.doc('users/' + uid).set({id: uid, name: ad, email, active: true, role: rol});
  const k = {uid, token, async api(yol, method = 'GET', body = {}) {
    const r = await fetch(adres + '/api/workspace', {method: 'POST', headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'}, body: JSON.stringify({path: yol, method, body})});
    const v = await r.json(); if (!r.ok) throw Object.assign(new Error(v.error.detail), v.error); return v;
  }};
  kisiler[ad] = k; return k;
}
const yukle = (k, yol, bytes, type, ek = {}) => fetch(adres + '/api/upload?' + new URLSearchParams({path: yol}), {method: 'PUT', headers: {...(k ? {Authorization: 'Bearer ' + k.token} : {}), 'Content-Type': type, ...ek}, body: bytes});
const ayir = (k, id, size, type = 'application/pdf', name = id + '.pdf') => k.api(`/boards/${board.id}/files/prepare`, 'POST', {id, nodeId: 'task', name, size, type});
const yolu = id => `boards/${board.id}/task/${id}`;
async function diskteki(id) {
  try { return await readdir(path.join(dosyaKoku, 'boards', board.id, 'task')); } catch { return []; }
}

before(async () => {
  dosyaKoku = await geciciKlasor(); statik = await geciciKlasor('ekip-statik-');
  await statikKokHazirla(statik);
  ortam = await ortamKur({dosyaKoku});
  uygulama = createApp({kok: statik, kurallar: kurallariOku(path.join(depo, 'vercel.json')), isleyiciler: ortam.isleyiciler, saglik: async () => {}, gunluk: () => {}});
  adres = await dinle(uygulama.server);
  const sahip = await kisi('sahip', 'birlikteiyilikakademi@gmail.com');
  assert.equal((await sahip.api('/me')).user.role, 'admin');
  await kisi('editor', 'editor@test.example', 'member'); await kisi('izleyici', 'izleyici@test.example', 'member'); await kisi('yabanci', 'yabanci@test.example', 'member');
  const doc = C.newDocument('blank'); doc.nodes.push(C.node({id: 'task', parentId: doc.nodes[0].id, kind: 'Görev', title: 'Yükleme'}));
  board = await sahip.api('/boards', 'POST', {doc});
  await sahip.api(`/boards/${board.id}/members`, 'PUT', {userId: kisiler.editor.uid, role: 'editor'});
  await sahip.api(`/boards/${board.id}/members`, 'PUT', {userId: kisiler.izleyici.uid, role: 'viewer'});
});
after(async () => { await uygulama?.kapat(); await ortam?.kapat(); await sil(dosyaKoku, statik); });

test('PUT upload writes the reserved bytes once, marks the file ready and the download streams it back', async () => {
  const bytes = Buffer.from('%PDF-1.7 örnek plan'), {editor, izleyici} = kisiler;
  await ayir(editor, 'plan', bytes.length);
  const r = await yukle(editor, yolu('plan'), bytes, 'application/pdf');
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), {id: 'plan'});
  assert.match(r.headers.get('cache-control'), /no-store/); assert.equal(r.headers.get('x-frame-options'), 'DENY');
  const kayit = (await ortam.db.doc(`boards/${board.id}/files/plan`).get()).data();
  assert.equal(kayit.state, 'ready'); assert.equal(kayit.path, yolu('plan'));
  assert.deepEqual(await readFile(path.join(dosyaKoku, yolu('plan'))), bytes);
  const yan = JSON.parse(await readFile(path.join(dosyaKoku, yolu('plan') + '.meta.json'), 'utf8'));
  assert.deepEqual({contentType: yan.contentType, size: yan.size, sha256: yan.sha256}, {contentType: 'application/pdf', size: bytes.length, sha256: sha(bytes)});
  assert.equal((await izleyici.api(`/boards/${board.id}/files?nodeId=task`)).files.length, 1);
  const indir = await fetch(adres + `/api/file?boardId=${board.id}&id=plan`, {headers: {Authorization: 'Bearer ' + izleyici.token}});
  assert.equal(indir.status, 200); assert.equal(indir.headers.get('content-type'), 'application/pdf');
  assert.match(indir.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''plan\.pdf$/);
  assert.deepEqual(Buffer.from(await indir.arrayBuffer()), bytes);
  // The finished reservation cannot be reused to overwrite the stored bytes.
  assert.equal((await yukle(editor, yolu('plan'), Buffer.from('başka içerik!!!!!!!!'), 'application/pdf')).status, 403);
  assert.deepEqual(await readFile(path.join(dosyaKoku, yolu('plan'))), bytes);
  assert.equal((await fetch(adres + `/api/file?boardId=${board.id}&id=plan`)).status, 401);
  assert.equal((await fetch(adres + `/api/file?boardId=${board.id}&id=plan`, {headers: {Authorization: 'Bearer ' + kisiler.yabanci.token}})).status, 403);
});

test('text downloads keep their stored type', async () => {
  const bytes = Buffer.from('ad;görev\nAyşe;rapor\n');
  await ayir(kisiler.editor, 'liste', bytes.length, 'text/csv', 'liste.csv');
  assert.equal((await yukle(kisiler.editor, yolu('liste'), bytes, 'text/csv')).status, 200);
  const r = await fetch(adres + `/api/file?boardId=${board.id}&id=liste`, {headers: {Authorization: 'Bearer ' + kisiler.sahip.token}});
  assert.equal(r.headers.get('content-type'), 'text/csv'); assert.equal(await r.text(), bytes.toString());
});

test('wrong Content-Type is refused before any byte is stored', async () => {
  await ayir(kisiler.editor, 'tur', 5, 'text/plain', 'tur.txt');
  for (const type of ['application/pdf', 'text/html', 'text/plain; charset=utf-8', ''])
    assert.equal((await yukle(kisiler.editor, yolu('tur'), Buffer.from('12345'), type)).status, 422, type);
  assert.ok(!(await diskteki()).includes('tur'));
  assert.equal((await ortam.db.doc(`boards/${board.id}/files/tur`).get()).data().state, 'pending');
  const gz = await yukle(kisiler.editor, yolu('tur'), Buffer.from('12345'), 'text/plain', {'Content-Encoding': 'gzip'});
  assert.equal(gz.status, 415);
});

test('a body shorter or longer than the reservation is refused, also without Content-Length', async () => {
  await ayir(kisiler.editor, 'boy', 10);
  for (const n of [9, 11, 0]) assert.equal((await yukle(kisiler.editor, yolu('boy'), Buffer.alloc(n, 1), 'application/pdf')).status, 422, String(n));
  const hedef = adres + '/api/upload?' + new URLSearchParams({path: yolu('boy')});
  const parcali = await hamIstek(hedef, {method: 'PUT', headers: {Authorization: 'Bearer ' + kisiler.editor.token, 'Content-Type': 'application/pdf', 'Transfer-Encoding': 'chunked'}, govde: Buffer.alloc(64, 2)});
  assert.equal(parcali.status, 422);
  assert.ok(!(await diskteki()).some(f => f.startsWith('boy') || f.startsWith('.boy')));
  const tamam = await hamIstek(hedef, {method: 'PUT', headers: {Authorization: 'Bearer ' + kisiler.editor.token, 'Content-Type': 'application/pdf', 'Transfer-Encoding': 'chunked'}, govde: Buffer.alloc(10, 3)});
  assert.equal(tamam.status, 200);
});

test('bodies above 10 MB are refused, by declared length and while streaming', async () => {
  const hedef = adres + '/api/upload?' + new URLSearchParams({path: yolu('buyuk')});
  const beyan = await hamIstek(hedef, {method: 'PUT', headers: {'Content-Type': 'application/pdf', 'Content-Length': String(11 * 1024 * 1024)}});
  assert.equal(beyan.status, 413); assert.equal(beyan.headers.connection, 'close');
  const handler = await new Promise((resolve, reject) => {
    const res = {statusCode: 0, headers: {}, headersSent: false, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(b) { this.headersSent = true; resolve({status: this.statusCode, body: JSON.parse(b)}); }, destroy: reject};
    ortam.isleyiciler.upload({method: 'PUT', url: '/api/upload?path=x', headers: {'content-length': String(10 * 1024 * 1024 + 1)}, complete: false}, res);
  });
  assert.equal(handler.status, 413);
  const sinir = 10 * 1024 * 1024;
  await ayir(kisiler.editor, 'buyuk', sinir);
  const akan = await hamIstek(hedef, {method: 'PUT', headers: {Authorization: 'Bearer ' + kisiler.editor.token, 'Content-Type': 'application/pdf', 'Transfer-Encoding': 'chunked'}, govde: Buffer.alloc(sinir + 1, 7)});
  assert.equal(akan.status, 413);
  assert.ok(!(await diskteki()).some(f => f.includes('buyuk')));
});

test('missing or invalid credentials, viewers, strangers and other editors cannot upload', async () => {
  await ayir(kisiler.editor, 'yetki', 3);
  const bytes = Buffer.from('abc');
  assert.equal((await yukle(null, yolu('yetki'), bytes, 'application/pdf')).status, 401);
  assert.equal((await yukle({token: 'sahte'}, yolu('yetki'), bytes, 'application/pdf')).status, 401);
  assert.equal((await yukle(kisiler.izleyici, yolu('yetki'), bytes, 'application/pdf')).status, 403);
  assert.equal((await yukle(kisiler.yabanci, yolu('yetki'), bytes, 'application/pdf')).status, 403);
  // The board manager may edit, but the reservation belongs to the editor who made it.
  assert.equal((await yukle(kisiler.sahip, yolu('yetki'), bytes, 'application/pdf')).status, 403);
  assert.equal((await yukle(kisiler.editor, `boards/${board.id}/task/../../x`, bytes, 'application/pdf')).status, 422);
  assert.equal((await yukle(kisiler.editor, yolu('ayrilmamis'), bytes, 'application/pdf')).status, 403);
  assert.equal((await fetch(adres + '/api/upload?' + new URLSearchParams({path: yolu('yetki')}), {method: 'POST', headers: {Authorization: 'Bearer ' + kisiler.editor.token}})).status, 405);
  await ortam.db.doc(`boards/${board.id}/files/yetki`).update({expiresAt: '2020-01-01T00:00:00.000Z'});
  assert.equal((await yukle(kisiler.editor, yolu('yetki'), bytes, 'application/pdf')).status, 403);
  assert.ok(!(await diskteki()).includes('yetki'));
});

test('full ZIP and metadata backups still work end to end on PGlite and disk', async () => {
  const url = adres + `/api/backup?boardId=${board.id}&mode=`;
  assert.equal((await fetch(url + 'full', {headers: {Authorization: 'Bearer ' + kisiler.izleyici.token}})).status, 403);
  const meta = await fetch(url + 'metadata', {headers: {Authorization: 'Bearer ' + kisiler.sahip.token}});
  assert.equal(meta.headers.get('content-type'), 'application/gzip');
  const value = JSON.parse(gunzipSync(Buffer.from(await meta.arrayBuffer())));
  assert.ok(value.boards[0].files.some(f => f.id === 'plan' && f.state === 'ready'));
  const tam = await fetch(url + 'full', {headers: {Authorization: 'Bearer ' + kisiler.sahip.token}});
  assert.equal(tam.status, 200); assert.equal(tam.headers.get('content-type'), 'application/zip');
  const zip = require('fflate').unzipSync(new Uint8Array(await tam.arrayBuffer()));
  assert.equal(Buffer.from(zip['files/plan/plan.pdf']).toString(), '%PDF-1.7 örnek plan');
  assert.equal(Buffer.from(zip['files/liste/liste.csv']).toString(), 'ad;görev\nAyşe;rapor\n');
  assert.equal(JSON.parse(Buffer.from(zip['workspace.json']).toString()).boards[0].id, board.id);
});

test('daily backups and profile photos are written to and read from disk', async () => {
  const {dailyMaintenance} = require('../../server/backup.cjs');
  const ilk = await dailyMaintenance({db: ortam.db, service: ortam.service, blob: ortam.disk});
  assert.equal(ilk.ok, true); assert.equal((await dailyMaintenance({db: ortam.db, service: ortam.service, blob: ortam.disk})).skipped, true);
  const kayit = (await ortam.db.doc('system/backup').get()).data();
  assert.match(kayit.path, /^backups\/\d{4}-\d{2}-\d{2}\/[a-f0-9]{64}\.json\.gz$/);
  const gz = await readFile(path.join(dosyaKoku, kayit.path));
  assert.equal(gz.length, kayit.size); assert.equal(JSON.parse(gunzipSync(gz)).boards[0].id, board.id);
  assert.equal((await ortam.disk.head(kayit.path)).contentType, 'application/gzip');
  const foto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
  await kisiler.editor.api('/me', 'PATCH', {avatar: foto});
  const profil = (await ortam.db.doc('users/' + kisiler.editor.uid).get()).data();
  assert.equal((await ortam.disk.head(profil.avatar.path)).size, 68);
  assert.equal((await kisiler.izleyici.api('/profile-photos/' + kisiler.editor.uid)).dataUrl, foto);
});
