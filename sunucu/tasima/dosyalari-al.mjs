#!/usr/bin/env node
// Copies the files downloaded from Vercel Blob into DOSYA_KOKU and proves nothing is lost.
//
//   sudo -u ekip env DOSYA_KOKU=/var/lib/ekip/dosyalar \
//     DATABASE_URL='postgresql:///ekip?host=/var/run/postgresql' \
//     node sunucu/tasima/dosyalari-al.mjs [--kuru] <kaynak-klasor>
//
// <kaynak-klasor> holds the files laid out by pathname (boards/…, avatars/…, backups/…)
// and _liste.json: [{yol, boyut, sha256, yuklenme, tur}, …].
// Every listed file is checked for size and SHA-256 before and after copying. Then every
// path the database refers to (files, profilePhotos, users.avatar, backups,
// system/backup) must exist on disk with the recorded size. Any mismatch exits with 1.
// --kuru checks everything and writes nothing.
import {createRequire} from 'node:module';
import {createReadStream, realpathSync} from 'node:fs';
import {readFile, readdir, lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const {createDiskStorage, validPathname} = require('../../server/disk-storage.cjs');
const LISTE = '_liste.json';

async function ozet(dosya) {
  const hash = createHash('sha256');
  for await (const parca of createReadStream(dosya)) hash.update(parca);
  return hash.digest('hex');
}
async function kaynakDosyalari(kok) {
  const out = [];
  for (const e of await readdir(kok, {withFileTypes: true, recursive: true})) {
    const tam = path.join(e.parentPath ?? e.path, e.name), goreli = path.relative(kok, tam).split(path.sep).join('/');
    if (goreli === LISTE) continue;
    if (e.isFile() || e.isSymbolicLink()) out.push(goreli);
  }
  return out;
}

// Reads the referencing rows with the given pg-like client ({query(sql)}).
export async function veritabaniKayitlari(istemci) {
  const sonuc = await istemci.query(`SELECT path, data FROM ekip_documents
    WHERE parent_path ~ '^boards/[^/]+/files$' OR parent_path IN ('profilePhotos','backups','users') OR path = 'system/backup'
    ORDER BY path`);
  return sonuc.rows;
}

// Turns rows into the list of stored paths they need. zorunlu=false means the record is
// an unfinished upload or a photo being deleted, where a missing file loses nothing.
export function beklenenDosyalar(satirlar) {
  const out = [];
  for (const {path: kayit, data} of satirlar) {
    if (!data || typeof data !== 'object') continue;
    if (/^boards\/[^/]+\/files\/[^/]+$/.test(kayit)) {
      if (data.path) out.push({kayit, yol: data.path, boyut: data.size, zorunlu: data.state === 'ready'});
    } else if (kayit.startsWith('profilePhotos/')) {
      if (data.path) out.push({kayit, yol: data.path, boyut: data.size, zorunlu: data.state === 'ready'});
    } else if (kayit.startsWith('users/')) {
      if (data.avatar?.path) out.push({kayit, yol: data.avatar.path, boyut: data.avatar.size, zorunlu: true});
    } else if (kayit.startsWith('backups/') || kayit === 'system/backup') {
      if (data.path) out.push({kayit, yol: data.path, boyut: data.size, zorunlu: true});
    }
  }
  return out;
}

export async function dosyalariAl({kaynak, dosyaKoku, kuru = false, satirlar, yaz = () => {}}) {
  const hatalar = [], uyarilar = [], sonuc = {kopyalanan: 0, zatenVar: 0, hatalar, uyarilar};
  const hata = m => { hatalar.push(m); yaz('HATA  ' + m); };
  const uyari = m => { uyarilar.push(m); yaz('UYARI ' + m); };
  const disk = createDiskStorage({root: path.resolve(dosyaKoku)});

  let liste;
  try { liste = JSON.parse(await readFile(path.join(kaynak, LISTE), 'utf8')); }
  catch (e) { hata(`${LISTE} okunamadı (${e.code || e.name})`); return sonuc; }
  if (!Array.isArray(liste)) { hata(`${LISTE} bir dizi olmalı`); return sonuc; }

  const kayitlar = new Map();
  for (const [i, k] of liste.entries()) {
    const ad = `${LISTE}[${i}]`;
    if (!k || typeof k !== 'object') { hata(`${ad}: geçersiz kayıt`); continue; }
    if (!validPathname(k.yol)) { hata(`${ad}: bilinmeyen ya da güvensiz yol: ${JSON.stringify(k.yol)}`); continue; }
    if (kayitlar.has(k.yol)) { hata(`${k.yol}: listede iki kez var`); continue; }
    if (!Number.isSafeInteger(k.boyut) || k.boyut < 0) { hata(`${k.yol}: geçersiz boyut`); continue; }
    if (typeof k.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(k.sha256)) { hata(`${k.yol}: geçersiz sha256`); continue; }
    if (typeof k.tur !== 'string' || !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(k.tur)) { hata(`${k.yol}: geçersiz içerik türü ${JSON.stringify(k.tur)}`); continue; }
    if (k.yuklenme !== undefined && (typeof k.yuklenme !== 'string' || Number.isNaN(Date.parse(k.yuklenme)))) { hata(`${k.yol}: geçersiz yüklenme tarihi`); continue; }
    kayitlar.set(k.yol, k);
  }
  for (const goreli of await kaynakDosyalari(kaynak)) if (!kayitlar.has(goreli)) hata(`${goreli}: kaynak klasörde var, listede yok`);

  // 1. Source files: size and checksum, before anything is written.
  const hazir = [];
  for (const k of kayitlar.values()) {
    const kaynakDosya = path.join(kaynak, ...k.yol.split('/'));
    let bilgi;
    try { bilgi = await lstat(kaynakDosya); } catch { hata(`${k.yol}: kaynak dosya yok`); continue; }
    if (!bilgi.isFile()) { hata(`${k.yol}: kaynak düz bir dosya değil`); continue; }
    if (bilgi.size !== k.boyut) { hata(`${k.yol}: kaynak boyutu ${bilgi.size}, listede ${k.boyut}`); continue; }
    if (await ozet(kaynakDosya) !== k.sha256) { hata(`${k.yol}: kaynak sha256 listeyle eşleşmiyor`); continue; }
    hazir.push({...k, kaynakDosya});
  }

  // 2. Copy (or, in a dry run, only check the destination).
  const diskte = new Map();
  for (const k of hazir) {
    let mevcut = null;
    try { mevcut = await disk.head(k.yol); } catch (e) { if (e.code !== 'BLOB_NOT_FOUND') { hata(`${k.yol}: hedef okunamadı (${e.code || e.name})`); continue; } }
    if (mevcut) {
      if (mevcut.sha256 !== k.sha256 || mevcut.size !== k.boyut) { hata(`${k.yol}: hedefte farklı içerikli bir dosya var; dokunulmadı`); continue; }
      if (mevcut.contentType !== k.tur) uyari(`${k.yol}: hedefteki tür ${mevcut.contentType}, listede ${k.tur}`);
      sonuc.zatenVar++; diskte.set(k.yol, mevcut.size); yaz(`var   ${k.yol}`); continue;
    }
    if (kuru) { diskte.set(k.yol, k.boyut); yaz(`kopyalanacak ${k.yol} (${k.boyut} bayt)`); continue; }
    try {
      await disk.put(k.yol, createReadStream(k.kaynakDosya), {contentType: k.tur, expectedSize: k.boyut, expectedSha256: k.sha256, uploadedAt: k.yuklenme, allowOverwrite: false});
      const yazilan = await disk.head(k.yol);
      if (yazilan.size !== k.boyut || await ozet(disk.locate(k.yol)) !== k.sha256) { hata(`${k.yol}: kopya doğrulanamadı`); continue; }
      sonuc.kopyalanan++; diskte.set(k.yol, yazilan.size); yaz(`kopyalandı ${k.yol}`);
    } catch (e) { hata(`${k.yol}: kopyalanamadı (${e.code || e.name})`); }
  }

  // 3. Every path the database refers to must be present with the recorded size.
  const beklenen = beklenenDosyalar(satirlar);
  for (const b of beklenen) {
    if (!validPathname(b.yol)) { hata(`${b.kayit}: veritabanındaki yol geçersiz: ${JSON.stringify(b.yol)}`); continue; }
    let boyut = diskte.get(b.yol);
    if (boyut === undefined) { try { boyut = (await disk.head(b.yol)).size; } catch { boyut = undefined; } }
    if (boyut === undefined) {
      if (b.zorunlu) hata(`${b.kayit}: ${b.yol} diskte yok`);
      else uyari(`${b.kayit}: tamamlanmamış kaydın dosyası yok (${b.yol}); günlük temizlik bu kaydı silecek`);
      continue;
    }
    if (boyut !== b.boyut) hata(`${b.kayit}: ${b.yol} boyutu ${boyut}, veritabanında ${b.boyut}`);
  }
  const anilan = new Set(beklenen.map(b => b.yol));
  for (const yol of kayitlar.keys()) if (!anilan.has(yol)) uyari(`${yol}: veritabanında anılmıyor (yine de kopyalandı)`);
  sonuc.denetlenen = beklenen.length;
  return sonuc;
}

async function main(argv) {
  const kuru = argv.includes('--kuru'), konum = argv.filter(a => a !== '--kuru');
  if (konum.length !== 1 || konum[0].startsWith('-')) { console.error('Kullanım: node sunucu/tasima/dosyalari-al.mjs [--kuru] <kaynak-klasor>'); return 2; }
  const dosyaKoku = process.env.DOSYA_KOKU;
  if (!dosyaKoku || !path.isAbsolute(dosyaKoku)) { console.error('DOSYA_KOKU mutlak bir klasör yolu olmalı.'); return 2; }
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL zorunlu.'); return 2; }
  const {Client} = require('pg');
  const istemci = new Client({connectionString: process.env.DATABASE_URL, application_name: 'ekip-tasima'});
  let satirlar;
  try { await istemci.connect(); satirlar = await veritabaniKayitlari(istemci); }
  catch (e) { console.error(`Veritabanı okunamadı (${e.code || e.name}). Önce ekip_documents tablosunu yükleyin.`); return 1; }
  finally { await istemci.end().catch(() => {}); }
  console.log(`${kuru ? 'KURU ÇALIŞMA: hiçbir şey yazılmayacak. ' : ''}Kaynak: ${path.resolve(konum[0])} -> ${dosyaKoku}`);
  const s = await dosyalariAl({kaynak: path.resolve(konum[0]), dosyaKoku, kuru, satirlar, yaz: m => console.log(m)});
  console.log(`Özet: ${s.kopyalanan} kopyalandı, ${s.zatenVar} zaten vardı, ${s.denetlenen ?? 0} veritabanı yolu denetlendi, ${s.uyarilar.length} uyarı, ${s.hatalar.length} hata.`);
  if (s.hatalar.length) { console.log('SONUÇ: BAŞARISIZ. Yukarıdaki hatalar giderilmeden geçiş tamamlanmış sayılmaz.'); return 1; }
  console.log(kuru ? 'SONUÇ: kuru çalışma temiz; aynı komutu --kuru olmadan çalıştırın.' : 'SONUÇ: bütün dosyalar yerinde ve doğrulandı.');
  return 0;
}

// /srv/ekip/simdiki is a symlink; compare real paths so the script also runs from there.
const dogrudan = (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
if (dogrudan) process.exitCode = await main(process.argv.slice(2));
