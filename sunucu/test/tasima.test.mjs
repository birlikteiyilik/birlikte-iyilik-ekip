// The Blob-to-disk migration helper: copy, verify, and refuse to call a lossy copy done.
import {test, beforeEach, afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile, readFile, readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {require, depo, geciciKlasor, pgliteHavuzu, sil} from './yardimci.mjs';
import {dosyalariAl, veritabaniKayitlari} from '../tasima/dosyalari-al.mjs';

const {createDiskStorage} = require('../../server/disk-storage.cjs');
const sha = b => createHash('sha256').update(b).digest('hex');
const V = 'a1b2c3d4e5f60718293a4b5c', GUN = '2026-11-27', YEDEK = 'f'.repeat(64);
let kaynak, hedef, havuz, db;

// Ten files like the real backup: board attachments, avatars and daily backups.
const DOSYALAR = [
  ['boards/b1/n1/f1', 'application/pdf', '%PDF plan'], ['boards/b1/n1/f2', 'text/plain', 'not'], ['boards/b1/n2/f3', 'image/png', 'png-bayt'],
  ['boards/b2/n1/f4', 'text/csv', 'a;b\n1;2\n'], ['boards/b2/n1/silinen', 'application/zip', 'PK eski'],
  [`avatars/u1/${V}`, 'image/webp', 'webp-foto'], [`avatars/u2/${'0'.repeat(24)}`, 'image/jpeg', 'jpeg-foto'],
  [`backups/${GUN}/${YEDEK}.json.gz`, 'application/gzip', 'gz-yedek-1'], [`backups/2026-11-26/${'e'.repeat(64)}.json.gz`, 'application/gzip', 'gz-yedek-0'],
  ['boards/b2/n3/f5', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx']
];
const boyut = yol => Buffer.byteLength(DOSYALAR.find(d => d[0] === yol)[2]);

async function kaynakHazirla(degistir = l => l) {
  const liste = [];
  for (const [yol, tur, icerik] of DOSYALAR) {
    await mkdir(path.join(kaynak, path.dirname(yol)), {recursive: true});
    await writeFile(path.join(kaynak, yol), icerik);
    liste.push({yol, boyut: Buffer.byteLength(icerik), sha256: sha(icerik), yuklenme: '2026-10-12T09:30:00.000Z', tur});
  }
  await writeFile(path.join(kaynak, '_liste.json'), JSON.stringify(degistir(liste), null, 2));
}
async function veriHazirla() {
  const kayit = (p, data) => db.doc(p).set(data);
  await kayit('boards/b1', {name: 'Bir'}); await kayit('boards/b2', {name: 'İki'});
  for (const [id, p] of [['f1', 'boards/b1/n1/f1'], ['f2', 'boards/b1/n1/f2'], ['f3', 'boards/b1/n2/f3']])
    await kayit(`boards/b1/files/${id}`, {path: p, size: boyut(p), state: 'ready', deleted: false});
  await kayit('boards/b2/files/f4', {path: 'boards/b2/n1/f4', size: boyut('boards/b2/n1/f4'), state: 'ready', deleted: false});
  await kayit('boards/b2/files/silinen', {path: 'boards/b2/n1/silinen', size: boyut('boards/b2/n1/silinen'), state: 'ready', deleted: true});
  await kayit('boards/b2/files/f5', {path: 'boards/b2/n3/f5', size: 4, state: 'ready', deleted: false});
  await kayit('boards/b2/files/yarim', {path: 'boards/b2/n1/yarim', size: 9, state: 'pending', deleted: false});
  await kayit('users/u1', {name: 'Ayşe', avatar: {recordId: 'u1:' + V, path: `avatars/u1/${V}`, size: boyut(`avatars/u1/${V}`), mime: 'image/webp', version: V}});
  await kayit('users/u3', {name: 'Fotoğrafsız'});
  await kayit('profilePhotos/u1:' + V, {path: `avatars/u1/${V}`, size: boyut(`avatars/u1/${V}`), state: 'ready', userId: 'u1'});
  const eski = `avatars/u2/${'0'.repeat(24)}`;
  await kayit('profilePhotos/u2:' + '0'.repeat(24), {path: eski, size: boyut(eski), state: 'ready', retiredAt: '2026-11-25T00:00:00.000Z'});
  const y = `backups/${GUN}/${YEDEK}.json.gz`, y0 = `backups/2026-11-26/${'e'.repeat(64)}.json.gz`;
  await kayit('backups/' + GUN, {path: y, size: boyut(y), day: GUN}); await kayit('backups/2026-11-26', {path: y0, size: boyut(y0)});
  await kayit('system/backup', {path: y, size: boyut(y), fingerprint: 'x'});
}
const calistir = async (ek = {}) => dosyalariAl({kaynak, dosyaKoku: hedef, satirlar: await veritabaniKayitlari(havuz), ...ek});

beforeEach(async () => {
  kaynak = await geciciKlasor('ekip-kaynak-'); hedef = path.join(await geciciKlasor('ekip-hedef-'), 'dosyalar');
  havuz = await pgliteHavuzu(); db = require('../../server/database.cjs').createDocumentStore(havuz);
  await veriHazirla();
});
afterEach(async () => { await db.terminate(); await sil(kaynak, path.dirname(hedef)); });

test('a dry run writes nothing; the real run copies every file with checksums and the database finds all of them', async () => {
  await kaynakHazirla();
  const kuru = await calistir({kuru: true});
  assert.deepEqual(kuru.hatalar, []); assert.equal(kuru.kopyalanan, 0);
  await assert.rejects(() => readdir(hedef));
  const s = await calistir();
  assert.deepEqual(s.hatalar, []); assert.equal(s.kopyalanan, 10); assert.equal(s.denetlenen, 13);
  assert.equal(s.uyarilar.length, 1); assert.match(s.uyarilar[0], /yarim/);
  const disk = createDiskStorage({root: hedef});
  for (const [yol, tur, icerik] of DOSYALAR) {
    assert.equal(await readFile(path.join(hedef, yol), 'utf8'), icerik);
    const bas = await disk.head(yol);
    assert.deepEqual([bas.contentType, bas.size, bas.sha256, bas.uploadedAt], [tur, Buffer.byteLength(icerik), sha(icerik), '2026-10-12T09:30:00.000Z']);
  }
  const tekrar = await calistir();
  assert.deepEqual(tekrar.hatalar, []); assert.equal(tekrar.kopyalanan, 0); assert.equal(tekrar.zatenVar, 10);
});

test('a checksum mismatch stops that file and fails the migration', async () => {
  await kaynakHazirla();
  await writeFile(path.join(kaynak, 'boards/b1/n1/f1'), '%PDF PLAN');
  const s = await calistir();
  assert.ok(s.hatalar.some(h => h.includes('boards/b1/n1/f1') && h.includes('sha256')));
  assert.ok(s.hatalar.some(h => h.includes('boards/b1/files/f1') && h.includes('diskte yok')));
  await assert.rejects(() => readFile(path.join(hedef, 'boards/b1/n1/f1')));
  assert.equal(s.kopyalanan, 9);
});

test('a file the database needs but the download lacks fails the migration', async () => {
  await kaynakHazirla(liste => liste.filter(k => !k.yol.startsWith('avatars/u1/')));
  await sil(path.join(kaynak, 'avatars/u1'));
  const s = await calistir();
  assert.ok(s.hatalar.some(h => h.startsWith('users/u1:') && h.includes('diskte yok')));
  assert.ok(s.hatalar.some(h => h.startsWith('profilePhotos/u1:') && h.includes('diskte yok')));
  await db.doc('boards/b2/files/f4').update({size: 999});
  const ikinci = await calistir();
  assert.ok(ikinci.hatalar.some(h => h.startsWith('boards/b2/files/f4') && h.includes('999')));
});

test('unsafe or unlisted source entries and conflicting destination files are refused', async () => {
  await kaynakHazirla(liste => [...liste, {yol: '../disari', boyut: 1, sha256: 'a'.repeat(64), tur: 'text/plain'}, {...liste[0]}]);
  await writeFile(path.join(kaynak, 'boards/b1/n1/listede-yok'), 'x');
  const s = await calistir({kuru: true});
  assert.ok(s.hatalar.some(h => h.includes('güvensiz yol')));
  assert.ok(s.hatalar.some(h => h.includes('iki kez')));
  assert.ok(s.hatalar.some(h => h.includes('listede-yok')));
  const disk = createDiskStorage({root: hedef});
  await disk.put('boards/b1/n2/f3', Buffer.from('başka-bayt'), {contentType: 'image/png'});
  const t = await calistir();
  assert.ok(t.hatalar.some(h => h.includes('boards/b1/n2/f3') && h.includes('farklı içerikli')));
  assert.equal(await readFile(path.join(hedef, 'boards/b1/n2/f3'), 'utf8'), 'başka-bayt');
});

test('the command line refuses to run without its arguments and settings', async () => {
  const kos = (args, env) => new Promise(resolve => {
    const c = spawn(process.execPath, [path.join(depo, 'sunucu/tasima/dosyalari-al.mjs'), ...args], {env: {PATH: process.env.PATH, ...env}, stdio: ['ignore', 'pipe', 'pipe']});
    let hata = ''; c.stderr.on('data', d => { hata += d; }); c.on('exit', code => resolve({code, hata}));
  });
  assert.equal((await kos([], {})).code, 2);
  assert.equal((await kos([kaynak], {})).code, 2);
  assert.equal((await kos([kaynak], {DOSYA_KOKU: hedef})).code, 2);
  const db = await kos(['--kuru', kaynak], {DOSYA_KOKU: hedef, DATABASE_URL: 'postgresql:///ekip?host=/olmayan/soket'});
  assert.equal(db.code, 1); assert.match(db.hata, /Veritabanı okunamadı/);
});
