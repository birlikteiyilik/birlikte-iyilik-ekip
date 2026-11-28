import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, readdir, stat, symlink, utimes, mkdir, truncate} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {require, geciciKlasor, sil} from './yardimci.mjs';

const {createDiskStorage} = require('../../server/disk-storage.cjs');
const sha = b => createHash('sha256').update(b).digest('hex');
const oku = async value => Buffer.from(await new Response(value.stream).arrayBuffer());
let kok, disk, dis;
before(async () => { kok = await geciciKlasor(); dis = await geciciKlasor('ekip-dis-'); disk = createDiskStorage({root: kok}); });
after(() => sil(kok, dis));

async function tumDosyalar(dizin) {
  const out = [];
  for (const e of await readdir(dizin, {withFileTypes: true, recursive: true})) if (e.isFile()) out.push(path.relative(dizin, path.join(e.parentPath ?? e.path, e.name)));
  return out.sort();
}

test('put, head, get and del keep the Blob contract with the same pathnames', async () => {
  const yol = 'boards/b1/n1/f1', bytes = Buffer.from('özel dosya içeriği');
  const kayit = await disk.put(yol, bytes, {access: 'private', contentType: 'text/plain', addRandomSuffix: false});
  assert.deepEqual(Object.keys(kayit).sort(), ['contentType', 'pathname', 'sha256', 'size', 'uploadedAt']);
  assert.equal(kayit.size, bytes.length); assert.equal(kayit.sha256, sha(bytes)); assert.equal(kayit.pathname, yol);
  assert.deepEqual(await readFile(path.join(kok, 'boards', 'b1', 'n1', 'f1')), bytes);
  const yan = JSON.parse(await readFile(path.join(kok, 'boards', 'b1', 'n1', 'f1.meta.json'), 'utf8'));
  assert.deepEqual(yan, {contentType: 'text/plain', size: bytes.length, uploadedAt: kayit.uploadedAt, sha256: sha(bytes)});
  assert.equal((await stat(path.join(kok, 'boards', 'b1', 'n1', 'f1'))).mode & 0o777, 0o640);
  const bas = await disk.head(yol);
  assert.equal(bas.pathname, yol); assert.equal(bas.size, bytes.length); assert.equal(bas.contentType, 'text/plain');
  const deger = await disk.get(yol, {access: 'private'});
  assert.equal(deger.statusCode, 200); assert.equal(deger.contentType, 'text/plain'); assert.equal(deger.size, bytes.length);
  assert.ok(deger.stream instanceof ReadableStream);
  assert.deepEqual(await oku(deger), bytes);
  await disk.del(yol); await disk.del(yol);
  assert.equal(await disk.get(yol), null);
  await assert.rejects(() => disk.head(yol), e => e.code === 'BLOB_NOT_FOUND' && e.name === 'BlobNotFoundError');
  assert.deepEqual(await tumDosyalar(kok), []);
});

test('uploads never overwrite; avatars and backups may replace with allowOverwrite', async () => {
  const yol = 'boards/b1/n1/ilk';
  await disk.put(yol, Buffer.from('birinci'), {contentType: 'application/pdf'});
  await assert.rejects(() => disk.put(yol, Buffer.from('ikinci'), {contentType: 'application/pdf'}), e => e.code === 'BLOB_EXISTS');
  await assert.rejects(() => disk.put(yol, Buffer.from('ikinci'), {contentType: 'application/pdf', allowOverwrite: false}), e => e.code === 'BLOB_EXISTS');
  assert.equal((await oku(await disk.get(yol))).toString(), 'birinci');
  const avatar = 'avatars/kullanici-1/' + 'a'.repeat(24);
  await disk.put(avatar, Buffer.from([1, 2]), {contentType: 'image/png', allowOverwrite: true});
  await disk.put(avatar, Buffer.from([1, 2, 3]), {contentType: 'image/png', allowOverwrite: true});
  assert.deepEqual([...await oku(await disk.get(avatar))], [1, 2, 3]);
  assert.equal((await disk.head(avatar)).size, 3);
  const backup = `backups/2026-11-28/${'b'.repeat(64)}.json.gz`;
  await disk.put(backup, Buffer.from([31, 139]), {contentType: 'application/gzip', allowOverwrite: true});
  assert.equal((await disk.head(backup)).contentType, 'application/gzip');
  // No temporary file survives a refused or a successful write.
  assert.ok((await tumDosyalar(kok)).every(f => !path.basename(f).startsWith('.')));
});

test('path traversal and unknown pathname shapes are impossible for every operation', async () => {
  const kotu = ['', null, undefined, 42, '../disari', '/etc/passwd', 'boards/../../disari/x/y', 'boards/a/../b/c', 'boards/a/b/../c',
    'boards/a/b', 'boards/a/b/c/d', 'boards/a/b/.gizli', 'boards/a/b/c.meta.json', 'boards//b/c', 'boards/a/b/c/', 'boards\\a\\b\\c',
    'boards/a/b/c\0', 'boards/a%2f..%2f/b/c', 'avatars/u/ABCDEF0123456789abcdef01', 'avatars/u/' + 'a'.repeat(23), 'avatars/../u/' + 'a'.repeat(24),
    'backups/2026-11-28/x.json.gz', 'backups/2026-11-28/' + 'a'.repeat(64) + '.json', 'backups/../../' + 'a'.repeat(64) + '.json.gz',
    'diger/a/b', 'BOARDS/a/b/c', ' boards/a/b/c', 'boards/a/b/c ', 'boards/' + 'x'.repeat(101) + '/b/c'];
  for (const yol of kotu) {
    await assert.rejects(() => disk.put(yol, Buffer.from('x'), {contentType: 'text/plain', allowOverwrite: true}), e => e.code === 'BLOB_INVALID_PATH', String(yol));
    await assert.rejects(() => disk.get(yol), e => e.code === 'BLOB_INVALID_PATH');
    await assert.rejects(() => disk.head(yol), e => e.code === 'BLOB_INVALID_PATH');
    await assert.rejects(() => disk.del(yol), e => e.code === 'BLOB_INVALID_PATH');
  }
  assert.deepEqual(await tumDosyalar(dis), []);
  assert.ok((await tumDosyalar(kok)).every(f => /^(boards|avatars|backups)\//.test(f)));
});

test('sidecar, size, checksum and content type limits are enforced before a file appears', async () => {
  const yol = 'boards/b2/n2/limit';
  await assert.rejects(() => disk.put(yol, Buffer.alloc(11), {contentType: 'text/plain', maximumSizeInBytes: 10}), e => e.code === 'BLOB_TOO_LARGE');
  await assert.rejects(() => disk.put(yol, Buffer.alloc(4), {contentType: 'text/plain', expectedSize: 5}), e => e.code === 'BLOB_SIZE_MISMATCH');
  await assert.rejects(() => disk.put(yol, Buffer.alloc(6), {contentType: 'text/plain', expectedSize: 5}), e => e.code === 'BLOB_SIZE_MISMATCH');
  await assert.rejects(() => disk.put(yol, Buffer.from('abc'), {contentType: 'text/plain', expectedSha256: sha('abd')}), e => e.code === 'BLOB_CHECKSUM_MISMATCH');
  for (const contentType of [undefined, '', 'text/html; charset=utf-8', 'Text/Plain', 'yok'])
    await assert.rejects(() => disk.put(yol, Buffer.from('a'), {contentType}), e => e.code === 'BLOB_INVALID_TYPE');
  assert.equal(await disk.get(yol), null);
  assert.deepEqual((await tumDosyalar(kok)).filter(f => f.startsWith('boards/b2')), []);
  // A stream body is hashed and counted while it is written.
  const parcalar = [Buffer.from('par'), Buffer.from('ça '), Buffer.from('parça')];
  const kayit = await disk.put(yol, Readable.from(parcalar), {contentType: 'text/plain', expectedSize: 13, uploadedAt: '2026-10-01T08:00:00.000Z'});
  assert.equal(kayit.sha256, sha(Buffer.concat(parcalar))); assert.equal(kayit.uploadedAt, '2026-10-01T08:00:00.000Z');
});

test('corrupted, replaced or symlinked files are reported instead of being served', async () => {
  const yol = 'boards/b3/n3/bozuk', dosya = path.join(kok, 'boards', 'b3', 'n3', 'bozuk');
  await disk.put(yol, Buffer.from('12345'), {contentType: 'text/plain'});
  await truncate(dosya, 2);
  await assert.rejects(() => disk.get(yol), e => e.code === 'BLOB_CORRUPT');
  await assert.rejects(() => disk.head(yol), e => e.code === 'BLOB_CORRUPT');
  await writeFile(dosya + '.meta.json', '{"contentType":"text/plain"}');
  await assert.rejects(() => disk.get(yol), e => e.code === 'BLOB_CORRUPT');
  const hedef = path.join(dis, 'baska'); await writeFile(hedef, 'dışarıdaki dosya');
  const bag = 'boards/b3/n3/bag', bagDosya = path.join(kok, 'boards', 'b3', 'n3', 'bag');
  await disk.put(bag, Buffer.from('x'.repeat(16)), {contentType: 'text/plain'});
  await sil(bagDosya); await symlink(hedef, bagDosya);
  await assert.rejects(() => disk.get(bag));
  await assert.rejects(() => disk.head(bag), e => e.code === 'BLOB_CORRUPT');
});

test('missing DOSYA_KOKU fails the request with 503 and stale temporary files are swept', async () => {
  const bos = createDiskStorage({root: () => undefined});
  await assert.rejects(() => bos.put('boards/a/b/c', Buffer.from('x'), {contentType: 'text/plain'}), e => e.status === 503);
  await assert.rejects(() => createDiskStorage({root: 'goreli/yol'}).get('boards/a/b/c'), e => e.status === 503);
  const dizin = path.join(kok, 'boards', 'b4', 'n4'); await mkdir(dizin, {recursive: true});
  const eski = path.join(dizin, '.f.1234.yukleniyor'), yeni = path.join(dizin, '.g.5678.yukleniyor');
  await writeFile(eski, 'yarım'); await writeFile(yeni, 'sürüyor');
  const gecmis = new Date(Date.now() - 2 * 3600000); await utimes(eski, gecmis, gecmis);
  assert.equal(await disk.sweepTemporary(), 1);
  assert.deepEqual((await readdir(dizin)).sort(), ['.g.5678.yukleniyor']);
});
