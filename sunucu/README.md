# Ekip sunucusu (VPS)

Ekip uygulaması Vercel yerine Ubuntu 24.04 VPS'te çalışır. Caddy HTTPS'i ve sıkıştırmayı yapar, istekleri `127.0.0.1:3004`'e iletir. Node 22 süreci API'yi, `dist/` klasörünü ve sağlık kontrolünü sunar. Kayıtlar yerel PostgreSQL 18'de, özel dosyalar ve günlük yedekler sunucu diskinde durur. Firebase yalnızca giriş için kullanılır.

| Dosya | Görev |
| --- | --- |
| `server.mjs` | Giriş noktası (`node sunucu/server.mjs`). Ortamı denetler, işleyicileri yükler, dinler, `SIGTERM`'de düzgün kapanır. |
| `uygulama.mjs` | HTTP katmanı: API yönlendirme, gövde sınırları, süre sınırı, statik dosyalar, `/__saglik`. |
| `vercel-kurallari.mjs` | `vercel.json`'ı açılışta okur; rewrite, başlık ve süre kurallarını uygular. |
| `surum-hazirla.mjs` | GitHub Actions'ın sunucuya gönderdiği sürüm klasörünü hazırlar ve içinde bir yükleme denemesi yapar. |
| `tasima/dosyalari-al.mjs` | Vercel Blob'dan indirilen dosyaları diske kopyalar ve doğrular (geçiş gecesi). |
| `tasima/veritabani-ozeti.sql` | `ekip_documents` için satır sayısı ve md5 özeti (veri tabanı kopyasının denetimi). |
| `test/` | `node --test` testleri; ağ ve gerçek veri tabanı gerekmez (PGlite, geçici klasör). |
| `ORTAM.md`, `ornek.env` | Ortam değişkenleri. |

## Yerelde çalıştırma

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm test          # model, yedek, sunucu ve taşıma testleri
corepack pnpm test:api      # Auth emülatörüyle eski API testleri
corepack pnpm build
PORT=3004 APP_ENV=test DOSYA_KOKU=/tmp/ekip-dosyalar \
  DATABASE_URL='postgresql:///ekip?host=/tmp' corepack pnpm start
```

Son komut yerel bir PostgreSQL ister. Veri tabanı olmadan da sunucu açılır; o durumda `/__saglik` 503 döner, statik sayfalar çalışır.

## İstekler nereye gider

- `GET /__saglik`: `{"ok":true,"uygulama":"ekip","surum":"<sha>"}`. `SELECT 1` ve `DOSYA_KOKU`'nun yazılabilirliği denetlenir; biri başarısızsa 503 ve `"ok":false`. Yayın betiği yeni sürümü bu adresle doğrular.
- `/api/workspace`, `/api/upload`, `/api/file`, `/api/backup`, `/api/maintenance`: `api/` altındaki aynı işleyiciler. Başka her `/api` yolu JSON 404 alır.
- Geri kalan her şey `dist/` klasöründen sunulur. Dosya yoksa `vercel.json`'daki rewrite ile `index.html` döner (SPA).

Her uç gövde sınırını kendisi belirtir: `workspace` 1,5 MB (JSON okuyucusunun zaten uyguladığı sınır; 750 KB'lık bir çalışma ve değişiklik listesi sığar), `upload` 10 MB, diğerleri 16 KB. Bildirilen uzunluk sınırı aşarsa istek okunmadan 413 döner. Vercel'deki `maxDuration: 60` burada şöyle karşılanır: 60 saniye içinde yanıt başlamazsa 504. Dosya baytları artık bu sunucudan geçtiği için `upload` için süre 300 saniyedir. Akmaya başlamış indirmeler kesilmez; iki dakika hiç veri akmayan bağlantı kapanır.

Başarısız oturum denemeleri istemci IP'si başına dakikada 30 ile sınırlıdır. IP, bağlantı `127.0.0.1`'den (Caddy) geliyorsa `X-Forwarded-For`'daki ilk adrestir. Kullanıcı başına dakikada 90 istek sınırı da sürer.

### Vercel'den kasıtlı farklar

`vercel.json` depoda kalır ve tek kural kaynağıdır. Sunucu tanımadığı bir anahtar ya da desen görürse açılmaz; böylece yeni bir kural sessizce atlanmaz. Şu farklar bilerek yapıldı:

1. `index.html`'in kuralı (`no-cache`), kökten (`/`) ve SPA yedeğinden sunulan `index.html`'e de uygulanır. Vercel bu iki durumda `public, max-age=0, must-revalidate` veriyordu; ikisi de her seferinde yeniden doğrulatır.
2. Nokta ile başlayan dosyalar ve `.md`, `.map`, `.cjs`, `.mjs`, `.ts`, `.env` uzantılı dosyalar sunulmaz; bu adresler SPA sayfasını alır. Vercel'de `assets/brand/README.md` ve `assets/fonts/README.md` herkese açıktı.
3. `regions`, `framework`, `buildCommand`, `installCommand` sunucuda anlamsızdır ve atlanır; nedenleri `vercel-kurallari.mjs` içinde yazılı.
4. Statik dosyalar için `Cache-Control: public, max-age=0, must-revalidate`, `ETag` ve `Last-Modified` gönderilir, `If-None-Match` ile 304 döner. Sıkıştırmayı Caddy yapar.

## Dosya depolama

`server/disk-storage.cjs`, kodun Vercel Blob'dan kullandığı `put`, `get`, `head`, `del` işlevlerini aynı biçimde sunar. Yollar değişmedi, veri tabanındaki `data.path` değerleri olduğu gibi geçerlidir:

```
/var/lib/ekip/dosyalar/
  boards/<boardId>/<nodeId>/<fileId>            dosya (0640)
  boards/<boardId>/<nodeId>/<fileId>.meta.json  {"contentType","size","uploadedAt","sha256"}
  avatars/<uid>/<24 hex>                        (+ .meta.json)
  backups/<YYYY-MM-DD>/<sha256>.json.gz         (+ .meta.json)
```

- Yalnızca bu üç yol biçimi kabul edilir. `..`, mutlak yol, boş parça ve nokta ile başlayan ad bu yüzden imkânsızdır; ayrıca çözülen yolun kökün içinde kaldığı denetlenir.
- Yazma önce aynı klasörde `.<ad>.<uuid>.yukleniyor` geçici dosyasına yapılır, boyut ve SHA-256 akarken hesaplanır, `fsync` sonrası yerine konur. Yükleme `link()` ile konur: hedef varsa işlem `EEXIST` ile reddedilir, var olan dosyanın üzerine yazılmaz. Avatar ve yedekler (yolları içeriğin özetini taşır) `allowOverwrite: true` ile `rename` kullanır.
- `get`, `head` ve indirme, yan dosyadaki boyut diskteki dosyayla tutmuyorsa hata verir. Dosyalar `O_NOFOLLOW` ile açılır.
- Yarıda kalan geçici dosyalar sunucu açılışında (bir saatten eskiyse) silinir. Süresi geçmiş yüklemeleri ve yedi günlük çöpü günlük bakım siler.

## Yükleme akışı

1. Tarayıcı `POST /api/workspace` ile `/boards/<id>/files/prepare` çağırır. Sunucu kartı, düzenleme yetkisini, türü, boyutu ve 750 MiB bütçesini denetleyip bir saatlik rezervasyon yazar (değişmedi).
2. Tarayıcı dosyayı `PUT /api/upload?path=boards/<boardId>/<nodeId>/<fileId>` ile ham gövde olarak gönderir: `Authorization: Bearer <Firebase ID token>`, `Content-Type: <rezervasyondaki tür>`.
3. Sunucu sırayla şunları denetler: token, aktif ekip profili, çalışmada `editor` yetkisi, rezervasyonun bu kullanıcıya ait ve süresi geçmemiş olması, `Content-Type`'ın rezervasyondakiyle aynı olması, `Content-Length`'in (varsa) rezervasyon boyutuna eşit olması. Gövde 10 MB sınırıyla diske akar; bayt sayısı rezervasyonla tutmazsa dosya hiç oluşmaz. Ardından kayıt aynı istekte `ready` olur ve `{"id":"<fileId>"}` döner.

| Durum | Anlamı |
| --- | --- |
| 401 | Token yok ya da geçersiz |
| 403 | Profil pasif, `editor` değil, rezervasyon yok, başkasının ya da süresi geçmiş |
| 404 | Çalışma yok |
| 409 | Aynı yolda dosya zaten var |
| 413 | Gövde 10 MB'ı aşıyor |
| 415 | `Content-Encoding` kullanılmış |
| 422 | Tür ya da boyut rezervasyonla tutmuyor, yol geçersiz |
| 429 | Dakikalık istek ya da başarısız oturum sınırı aşıldı |

## Yayın

`.github/workflows/sunucu-yayin.yml`, `main`'e her push'ta çalışır; yeni bir yayın başlayınca süren eskisi iptal edilir. GitHub'daki **Run workflow** düğmesi aynı işi seçilen daldan başlatır; geçişten önce bu dalı sunucuda denemek için kullanılır.

1. Node 22 ile `corepack pnpm install --frozen-lockfile`, ardından Vercel'in çalıştırdığı `pnpm test` ve `pnpm build`. Auth emülatörüyle `pnpm test:api` da çalışır; runner'da ek servis gerekmez.
2. `node sunucu/surum-hazirla.mjs "$RUNNER_TEMP/ekip-surum"`: `dist/`, `api/`, `server/`, sunucunun kullandığı dört `web/` modeli, `sunucu/` (testler hariç), `vercel.json`, `package.json`, kilit dosyaları ve yalnızca üretim bağımlılıkları. Klasör yaklaşık 7 MB; bunun 2 MB'ı `pg`, `fflate` ve `jose`. Klasörün içinde bütün işleyiciler yüklenip denenir.
3. `rsync -rlc --delete --link-dest=/srv/ekip/simdiki/ … deploy@<sunucu>:/srv/ekip/gelen/<sha>/`, sonra `ssh deploy@<sunucu> sudo /usr/local/bin/birlikte-yayinla ekip <sha>`. Sunucudaki SSH kapısı yalnızca bu iki komutu kabul eder.

Gerekli GitHub sırları: `SUNUCU_SSH_ANAHTARI`, `SUNUCU_BILINEN_HOST`, `SUNUCU_ADRESI`.

**Dikkat:** Vercel'in GitHub bağlantısı açık kaldıkça `main`'e gelen her push Vercel'de de derlenir. Bu dal `main`'e girdiğinde Vercel'deki API `APP_ENV` ve `DOSYA_KOKU` bulamadığı için çalışmaz. Dal ancak geçiş gecesi, Vercel'in Git bağlantısı kesildikten sonra birleştirilmeli.

İzleme: `journalctl -u birlikte@ekip`, `curl -s http://127.0.0.1:3004/__saglik`.

## Geçiş gecesi: veri tabanı

Caddy bakım modunu açın ve servisi durdurun. Servis dururken uygulama tabloyu boş hâliyle oluşturamaz:

```sh
sudo touch /etc/caddy/bakim-acik
sudo systemctl stop birlikte@ekip
read -rs NEON_URL && export NEON_URL      # Neon bağlantı adresi; ekrana ve geçmişe yazılmaz
sudo install -d -m 700 -o ekip -g ekip /var/lib/ekip/tasima
pg_dump --no-owner --no-privileges --table=public.ekip_documents "$NEON_URL" \
  | sudo -u ekip tee /var/lib/ekip/tasima/ekip.sql >/dev/null
# Yerel veri tabanında tablo olmamalı (boş satır beklenir):
sudo -u ekip psql 'postgresql:///ekip?host=/var/run/postgresql' -XAtc "SELECT to_regclass('public.ekip_documents')"
sudo -u ekip psql 'postgresql:///ekip?host=/var/run/postgresql' -X -q -v ON_ERROR_STOP=1 --single-transaction \
  -f /var/lib/ekip/tasima/ekip.sql >/dev/null
```

Denetim: iki satır aynı olmalı (`<satır>|<md5>`).

```sh
sudo cat /srv/ekip/simdiki/sunucu/tasima/veritabani-ozeti.sql > ~/veritabani-ozeti.sql
psql "$NEON_URL" -XAt -f ~/veritabani-ozeti.sql
sudo -u ekip psql 'postgresql:///ekip?host=/var/run/postgresql' -XAt -f /srv/ekip/simdiki/sunucu/tasima/veritabani-ozeti.sql
```

## Geçiş gecesi: dosyalar

Kaynak klasör Vercel Blob'dan indirilen dosyaları yollarına göre (`boards/…`, `avatars/…`, `backups/…`) ve `_liste.json` dosyasını (`[{yol, boyut, sha256, yuklenme, tur}]`) içerir. Veri tabanı yüklendikten sonra:

```sh
sudo cp -a <indirilen-klasor> /var/lib/ekip/tasima/kaynak
sudo chown -R ekip:ekip /var/lib/ekip/tasima/kaynak
cd /tmp
sudo -u ekip env DOSYA_KOKU=/var/lib/ekip/dosyalar DATABASE_URL='postgresql:///ekip?host=/var/run/postgresql' \
  node /srv/ekip/simdiki/sunucu/tasima/dosyalari-al.mjs --kuru /var/lib/ekip/tasima/kaynak
sudo -u ekip env DOSYA_KOKU=/var/lib/ekip/dosyalar DATABASE_URL='postgresql:///ekip?host=/var/run/postgresql' \
  node /srv/ekip/simdiki/sunucu/tasima/dosyalari-al.mjs /var/lib/ekip/tasima/kaynak
```

Betik her dosyanın boyutunu ve SHA-256'sını kopyalamadan önce ve sonra denetler, yükleme tarihini ve türü yan dosyaya yazar. Sonra veri tabanının andığı her yolun (`files` ve `profilePhotos` kayıtları, kullanıcı avatarları, `backups` ve `system/backup`) diskte kayıttaki boyutla bulunduğunu doğrular. Tek bir eksik ya da fark varsa `SONUÇ: BAŞARISIZ` yazar ve 1 ile çıkar. Tamamlanmamış yüklemelerin eksik dosyası yalnızca uyarıdır. Aynı komut tekrar çalıştırılabilir; diskte aynı içerik varsa dosyaya dokunmaz, farklı içerik varsa hata verir.

Her şey doğrulanınca `sudo systemctl start birlikte@ekip`, `/__saglik` denetimi, `sudo rm /etc/caddy/bakim-acik`. Kişisel veri içerdiği için `/var/lib/ekip/tasima` klasörü ve `~/veritabani-ozeti.sql` iş bitince silinir.

## Günlük bakım

`.github/workflows/maintenance.yml` aynı adresi (`https://ekip.birlikteiyilik.com/api/maintenance`) GitHub OIDC kimliğiyle çağırmaya devam eder; istek Caddy üzerinden bu sunucuya gelir. Bakım modu açıkken Caddy 503 döner ve iş başarısız görünür.
