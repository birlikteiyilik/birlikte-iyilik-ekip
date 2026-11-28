// Assembles the release folder GitHub Actions sends to /srv/ekip/gelen/<sha>/.
//   corepack pnpm build && node sunucu/surum-hazirla.mjs <hedef-klasor>
// The folder holds only what the server runs: dist/, the API handlers, server code, the
// web models the server imports, sunucu/ (without tests), vercel.json and production
// dependencies. Tests, docs, sources of the browser bundle and dev tools stay out.
import {cp, mkdir, readdir, readFile, rm, stat, copyFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const depo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hedefArg = process.argv[2];
if (!hedefArg) { console.error('Kullanım: node sunucu/surum-hazirla.mjs <hedef-klasor>'); process.exit(2); }
const hedef = path.resolve(hedefArg);
// pnpm looks for a workspace upwards; a folder inside the repository would join it.
if (hedef === depo || hedef.startsWith(depo + path.sep)) { console.error('Hedef klasör deponun dışında olmalı.'); process.exit(2); }
try { await stat(path.join(depo, 'dist', 'index.html')); } catch { console.error('dist/index.html yok; önce corepack pnpm build çalıştırın.'); process.exit(1); }

await rm(hedef, {recursive: true, force: true});
await mkdir(hedef, {recursive: true});
const kopyala = (goreli, filtre) => cp(path.join(depo, goreli), path.join(hedef, goreli), {recursive: true, filter: filtre});
const dosyalar = async (dizin, uzanti) => (await readdir(path.join(depo, dizin), {withFileTypes: true})).filter(e => e.isFile() && e.name.endsWith(uzanti)).map(e => `${dizin}/${e.name}`);

await kopyala('dist');
for (const f of [...await dosyalar('api', '.js'), ...await dosyalar('server', '.cjs'), ...(await dosyalar('sunucu', '.mjs')).filter(f => f !== 'sunucu/surum-hazirla.mjs'), ...await dosyalar('sunucu/tasima', '.mjs'), ...await dosyalar('sunucu/tasima', '.sql')]) {
  await mkdir(path.dirname(path.join(hedef, f)), {recursive: true});
  await copyFile(path.join(depo, f), path.join(hedef, f));
}
// Browser models the server shares (require('../web/x')).
const modeller = new Set();
for (const f of await dosyalar('server', '.cjs')) for (const m of (await readFile(path.join(depo, f), 'utf8')).matchAll(/require\('\.\.\/web\/([a-z0-9-]+)(?:\.js)?'\)/g)) modeller.add(m[1]);
await mkdir(path.join(hedef, 'web'));
for (const ad of modeller) await copyFile(path.join(depo, 'web', `${ad}.js`), path.join(hedef, 'web', `${ad}.js`));
for (const f of ['vercel.json', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) await copyFile(path.join(depo, f), path.join(hedef, f));

// Production dependencies of the root package only (not the legacy functions/ package),
// exactly as pinned in the lockfile.
const kur = spawnSync('corepack', ['pnpm', 'install', '--prod', '--frozen-lockfile', '--ignore-scripts', '--filter', '.'], {cwd: hedef, stdio: 'inherit'});
if (kur.status !== 0) { console.error('Üretim bağımlılıkları kurulamadı.'); process.exit(1); }

// Smoke test inside the release: every handler and dependency loads, vercel.json compiles,
// and nothing from devDependencies slipped in.
const dene = spawnSync(process.execPath, ['--input-type=module', '-e', `
  import {createRequire} from 'node:module';
  const require = createRequire(process.cwd() + '/');
  for (const ad of ['workspace','upload','file','backup','maintenance']) require('./api/' + ad + '.js');
  require('./server/database.cjs'); require('./server/disk-storage.cjs'); require('pg'); require('fflate'); await import('jose');
  const {kurallariOku} = await import('./sunucu/vercel-kurallari.mjs'); kurallariOku('vercel.json');
  await import('./sunucu/uygulama.mjs'); await import('./sunucu/tasima/dosyalari-al.mjs');
  for (const ad of ['firebase-admin', 'firebase', '@vercel/blob', '@neondatabase/serverless']) {
    let var_ = true; try { require.resolve(ad); } catch { var_ = false; }
    if (var_) throw new Error(ad + ' sürümde olmamalı');
  }
`], {cwd: hedef, stdio: 'inherit', env: {PATH: process.env.PATH}});
if (dene.status !== 0) { console.error('Sürüm klasörü denetimi başarısız.'); process.exit(1); }
console.log(`Sürüm klasörü hazır: ${hedef}`);
