# Ekip sunucusunun ortam değişkenleri

Sunucu ayarlarını yalnızca ortam değişkenlerinden okur. VPS'te değerler `/etc/birlikte/ekip.env` dosyasındadır (`root:ekip`, 640). Örnek: [ornek.env](ornek.env).

Bu uygulamanın sunucuda gizli değeri yok. Firebase ID token'ları Google'ın herkese açık anahtarlarıyla doğrulanır, PostgreSQL'e unix soketi üzerinden işletim sistemi kullanıcısıyla bağlanılır.

| Değişken | Zorunlu | Amaç |
| --- | --- | --- |
| `PORT` | Evet | Dinlenecek port. Sunucuda `3004`. |
| `HOST` | Hayır | Dinlenecek adres, varsayılan `127.0.0.1`. Uygulama dışarıya açılmaz; istekler Caddy'den gelir. |
| `APP_ENV` | Evet | `production` (canlı) ya da `test` (kendi veri tabanı ve dosya klasörü olan deneme sunucusu). Başka bir değerle sunucu açılmaz. |
| `DATABASE_URL` | Evet | PostgreSQL bağlantısı. Sunucuda `postgresql:///ekip?host=/var/run/postgresql`. Şifre yok; bağlanan rol, servisin işletim sistemi kullanıcısıdır (`ekip`). |
| `DOSYA_KOKU` | Evet | Özel dosyaların klasörü, mutlak yol. Sunucuda `/var/lib/ekip/dosyalar`. Servisin yazabildiği tek yer burasıdır; klasör yoksa açılışta oluşturulur. |
| `SURUM` | Hayır | Çalışan commit. Yayın betiği `/etc/birlikte/ekip.surum` dosyasına yazar; `/__saglik` yanıtında görünür. |

systemd ayrıca `NODE_ENV=production` ve `USER=ekip` verir. Kod `NODE_ENV`'i okumaz. `pg` paketi kullanıcı adı verilmemiş bağlantıda `USER` değerini rol adı olarak kullanır, bu yüzden elle çalıştırılan komutlar `sudo -u ekip` ile başlar.

## Kaldırılan değişkenler

Vercel ve Neon'a ait şu değişkenler artık okunmuyor; sunucuya konmaz:

- `VERCEL`, `VERCEL_ENV`, `VERCEL_URL`, `VERCEL_OIDC_TOKEN`
- `BLOB_STORE_ID`, `BLOB_READ_WRITE_TOKEN`, `BLOB_WEBHOOK_PUBLIC_KEY`
- Neon'un eklediği `PG*` ve `POSTGRES_*` değişkenleri

## Yalnızca geliştirme

| Değişken | Kullanım |
| --- | --- |
| `DAL_LOCAL_API`, `FIREBASE_AUTH_EMULATOR_HOST` | `pnpm test:api` içinde Auth emülatörü. `APP_ENV=production` iken emülatör modu açılmaz; emülatör değişkenleri tanımlıysa API istekleri reddedilir. |
| `FIRESTORE_EMULATOR_HOST` | Eski Firebase emülatör testleri. Üretimde tanımlıysa API istekleri reddedilir. |
| `DAL_EMULATORS` | Eski emülatör arayüzü için `pnpm emulators` derlemesi. |
| `DAL_PREVIEW_DIR` | `pnpm preview` statik önizlemesinin klasörü. |
