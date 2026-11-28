// vercel.json stays the single source of truth for rewrites, headers and the API time
// limit. This module reads it once at start-up and turns it into plain matchers.
import {readFileSync} from 'node:fs';

// Keys that have no meaning on this server, and why they are skipped.
const ATLANAN = Object.freeze({
  $schema: 'only an editor hint',
  framework: 'Vercel build preset; GitHub Actions runs the build',
  buildCommand: 'GitHub Actions runs the same command before every release',
  installCommand: 'GitHub Actions installs dependencies',
  regions: 'there is one server; Caddy terminates HTTPS in front of it'
});
// Keys this server applies.
const UYGULANAN = ['outputDirectory', 'rewrites', 'headers', 'functions'];

// The subset of path-to-regexp v6 syntax that Vercel accepts in `source`, compiled the
// way @vercel/routing-utils does it (strict and case-sensitive). Anything else is
// rejected at start-up, so a future vercel.json change cannot be silently ignored.
export function kaynakDeseni(source) {
  if (typeof source !== 'string' || !source.startsWith('/')) throw new Error(`Geçersiz vercel.json source: ${source}`);
  let out = '';
  for (let i = 0; i < source.length;) {
    const c = source[i];
    if (c === '(') {
      let depth = 0, j = i, sinif = false;
      for (; j < source.length; j++) {
        const d = source[j];
        if (d === '\\') { j++; continue; }
        if (sinif) { if (d === ']') sinif = false; continue; }
        if (d === '[') sinif = true;
        else if (d === '(') depth++;
        else if (d === ')' && --depth === 0) break;
      }
      if (depth !== 0) throw new Error(`Kapanmamış grup: ${source}`);
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (c === ':') {
      const m = /^:([A-Za-z0-9_]+)/.exec(source.slice(i));
      if (!m) throw new Error(`Geçersiz parametre: ${source}`);
      out += '([^/]+?)';
      i += m[0].length;
    } else if ('{}*+?'.includes(c)) {
      throw new Error(`Desteklenmeyen vercel.json deseni: ${source}`);
    } else {
      out += c.replace(/[.^$|\\[\]]/g, '\\$&');
      i++;
    }
    if (i < source.length && '*+?'.includes(source[i])) throw new Error(`Desteklenmeyen vercel.json deseni: ${source}`);
  }
  return new RegExp(`^${out}$`);
}

export function kurallariDerle(raw) {
  for (const key of Object.keys(raw)) {
    if (!UYGULANAN.includes(key) && !Object.hasOwn(ATLANAN, key)) throw new Error(`vercel.json anahtarı bu sunucuda desteklenmiyor: ${key}`);
  }
  const yalin = (rule, alanlar) => {
    for (const key of Object.keys(rule)) if (!alanlar.includes(key)) throw new Error(`vercel.json kuralında desteklenmeyen alan: ${key}`);
  };
  const rewrites = (raw.rewrites || []).map(r => {
    yalin(r, ['source', 'destination']);
    if (typeof r.destination !== 'string' || !r.destination.startsWith('/') || r.destination.includes('$') || r.destination.includes(':')) {
      throw new Error(`Yalnızca sabit yerel hedefli rewrite desteklenir: ${r.destination}`);
    }
    return {source: r.source, desen: kaynakDeseni(r.source), hedef: r.destination};
  });
  const headers = (raw.headers || []).map(h => {
    yalin(h, ['source', 'headers']);
    return {source: h.source, desen: kaynakDeseni(h.source), basliklar: h.headers.map(({key, value}) => {
      if (typeof key !== 'string' || typeof value !== 'string') throw new Error('Geçersiz başlık kuralı.');
      return [key, value];
    })};
  });
  const sureler = Object.entries(raw.functions || {}).map(([glob, f]) => {
    yalin(f, ['maxDuration']);
    if (glob !== 'api/*.js') throw new Error(`Beklenmeyen functions anahtarı: ${glob}`);
    return f.maxDuration;
  });
  const maxDuration = sureler.length ? Math.max(...sureler) : 60;
  if (!Number.isInteger(maxDuration) || maxDuration < 1) throw new Error('Geçersiz maxDuration.');
  return {cikti: raw.outputDirectory || 'dist', rewrites, headers, maxDuration, atlanan: ATLANAN};
}

export function kurallariOku(dosya) {
  return kurallariDerle(JSON.parse(readFileSync(dosya, 'utf8')));
}

// Every matching header rule applies; for the same header name the later rule wins.
export function basliklar(kurallar, yol) {
  const out = new Map();
  for (const kural of kurallar.headers) {
    if (!kural.desen.test(yol)) continue;
    for (const [key, value] of kural.basliklar) out.set(key.toLowerCase(), [key, value]);
  }
  return [...out.values()];
}

export function yenidenYaz(kurallar, yol) {
  for (const kural of kurallar.rewrites) if (kural.desen.test(yol)) return kural.hedef;
  return null;
}
