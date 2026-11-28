// Test wiring: PGlite instead of PostgreSQL, a temporary folder instead of DOSYA_KOKU and
// locally signed Firebase ID tokens instead of Google's keys. No network is used.
import {mock} from 'node:test';
import {createRequire} from 'node:module';
import {mkdtemp, rm, mkdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const require = createRequire(import.meta.url);
export const depo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export async function geciciKlasor(onEk = 'ekip-test-') {
  return mkdtemp(path.join(tmpdir(), onEk));
}

// PGlite answers one query at a time; transactions are serialised the same way the
// existing API tests do it.
export async function pgliteHavuzu() {
  const {PGlite} = require('@electric-sql/pglite');
  const engine = new PGlite();
  let kilit = Promise.resolve();
  const query = async (...args) => { const r = await engine.query(...args); return {...r, rowCount: r.affectedRows ?? r.rows.length}; };
  return {
    query,
    async connect() { let ac; const once = kilit; kilit = new Promise(r => { ac = r; }); await once; return {query, release() { ac(); }}; },
    end: () => engine.close()
  };
}

export async function tokenUreticisi() {
  const {generateKeyPair, exportJWK, createLocalJWKSet, SignJWT} = await import('jose');
  const {createVerifier} = require('../../server/firebase-auth.cjs');
  const {projectId} = require('../../server/config.cjs');
  const {publicKey, privateKey} = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey); jwk.kid = 'sunucu-test'; jwk.alg = 'RS256';
  const verifyIdToken = await createVerifier(createLocalJWKSet({keys: [jwk]}));
  const imzala = (uid, email, dogrulanmis = true) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({email, email_verified: dogrulanmis, auth_time: now - 5})
      .setProtectedHeader({alg: 'RS256', kid: jwk.kid}).setIssuer('https://securetoken.google.com/' + projectId)
      .setAudience(projectId).setSubject(uid).setIssuedAt(now - 1).setExpirationTime(now + 3600).sign(privateKey);
  };
  return {verifyIdToken, imzala};
}

// Builds the real handlers on top of PGlite and the disk adapter. Mocks are installed
// before any module that captures getServices/getWorkspace is loaded.
export async function ortamKur({dosyaKoku}) {
  const havuz = await pgliteHavuzu();
  const db = require('../../server/database.cjs').createDocumentStore(havuz);
  const {verifyIdToken, imzala} = await tokenUreticisi();
  const admin = require('../../server/admin.cjs');
  mock.method(admin, 'getServices', () => ({db, auth: {verifyIdToken}, local: false}));
  const {createDiskStorage} = require('../../server/disk-storage.cjs');
  const disk = createDiskStorage({root: dosyaKoku});
  const createWorkspace = require('../../server/workspace.cjs');
  const createStorage = require('../../server/storage.cjs');
  let service;
  const storage = createStorage({db, blobClient: disk, authorize(u, b, min, archive) { if (!u?.active) service.fail(403, 'Inactive user'); service.check(u, b, min, archive); }});
  service = createWorkspace({db, storage}); service.storage = storage;
  mock.method(require('../../server/service.cjs'), 'getWorkspace', () => service);
  const isleyiciler = Object.fromEntries(['workspace', 'upload', 'file', 'backup', 'maintenance'].map(ad => [ad, require(`../../api/${ad}.js`)]));
  return {db, disk, service, isleyiciler, imzala, async kapat() { await db.terminate(); mock.restoreAll(); }};
}

export async function statikKokHazirla(kok) {
  await mkdir(path.join(kok, 'assets', 'brand'), {recursive: true});
  await mkdir(path.join(kok, 'alt'), {recursive: true});
  await writeFile(path.join(kok, 'index.html'), '<!doctype html><title>Ekip</title>');
  await writeFile(path.join(kok, 'guide.html'), '<!doctype html><title>Rehber</title>');
  await writeFile(path.join(kok, 'firebase-config.js'), 'window.DAL_CONFIG={};\n');
  await writeFile(path.join(kok, 'app.js'), 'console.log(1);\n');
  await writeFile(path.join(kok, 'styles.css'), 'body{}\n');
  await writeFile(path.join(kok, 'assets', 'brand', 'README.md'), 'iç not');
  await writeFile(path.join(kok, 'assets', 'brand', 'logo.png'), Buffer.from([137, 80, 78, 71]));
  await writeFile(path.join(kok, '.gizli'), 'gizli');
}

export async function dinle(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + server.address().port;
}

export async function sil(...klasorler) {
  for (const k of klasorler) if (k) await rm(k, {recursive: true, force: true});
}

// Sends a request with headers fetch() would not allow (forged Content-Length etc.).
export function hamIstek(adres, {method = 'GET', headers = {}, govde} = {}) {
  const http = require('node:http');
  return new Promise((resolve, reject) => {
    const req = http.request(adres, {method, headers}, res => {
      const parcalar = [];
      res.on('data', c => parcalar.push(c));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, govde: Buffer.concat(parcalar).toString('utf8')}));
    });
    req.on('error', reject);
    if (govde !== undefined) req.write(govde);
    req.end();
  });
}
