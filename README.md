# Birlikte İyilik · Ekip

Birlikte İyilik ekibinin projelerini, görevlerini, organizasyonunu ve toplantılarını ortak bir yerde takip ettiği Türkçe **web sitesi**. Sabit üst menü, ekibin durumunu gösteren bir özet, genel pano ve projeye özel çalışma alanı kullanır. Varsayılan açık tema ve isteğe bağlı koyu tema; durumları anlatan mavi, mint, amber ve pembe vurgular kullanır. Sağlanan orijinal logolar ve hareket azaltma tercihine uyumlu animasyonlar korunur.

**Adres:** [ekip.birlikteiyilik.com](https://ekip.birlikteiyilik.com)

**Depo:** `birlikteiyilik/birlikte-iyilik-ekip`

**Commit/push hesabı:** `augrclk`

**Barındırma:** Birlikte İyilik VPS'i (Ubuntu 24.04, Caddy, Node 22, PostgreSQL 18). İşletim: [sunucu/README.md](sunucu/README.md).

Ana sitenin `birlikteiyilik/birlikteiyilik.com` deposundan bağımsız yayınlanır.

## Projeyi devralacak geliştirici

- [MIMARI.md](MIMARI.md): servis görevleri, kod haritası, veri modeli, yetkiler, kayıt akışı, ücretsiz kota önlemleri, yedekleme, kurulum ve işletim.
- [DOĞRULAMA.md](DO%C4%9ERULAMA.md): geçen testler, yapılan canlı kontroller ve kalan adımlar.
- [Ürün karşılaştırması](docs/URUN_KARSILASTIRMA.md): incelenen benzer ürünler, uygulanan arayüz kararları ve sonraki öneriler.
- `server/workspace.cjs`: ortak iş kuralları; `server/database.cjs`: PostgreSQL işlemleri; `firebase/client.js`: giriş ve API istemcisi.

## Kullanım

[Gerçek ekran görüntüleriyle rehber](https://ekip.birlikteiyilik.com/guide.html) · [Markdown rehber](docs/KULLANIM_REHBERI.md)

- **Yeni proje:** Ad, şablon, işler, sorumlular ve tarihler tek formda. Seçilen aktif kişiler proje ekibine aynı işlemde eklenir.
- **Yeni iş → Günlük işler · Projesiz:** Proje açmadan iş eklenir. Ekip üyesi kendine; kurum yöneticisi herhangi bir aktif üyeye atar. Sorumlu ve yöneticiler görür.
- **Takvim:** Zaman çizelgesiyle birleştirilmiş tek tarih ekranı; günün işleri, kişiler ve tarihsiz işler aynı yerde.

## Özellikler

- E-posta/parola veya Google ile giriş; e-posta doğrulama, davet ve parola yenileme.
- Ekibimiz: projeye henüz atanmamış olsa da davetini kabul eden aktif kurum üyesi görünür. Proje ve dosya erişimi ayrıca çalışma üyeliğiyle sınırlıdır.
- Profilde ad-soyad düzenleme ve fotoğraf seçme; 10 MB kaynak seçimi, 512×512 JPEG hazırlığı ve 512 KB özel avatar sınırı.
- Çalışma yöneticisi, düzenleyici, yorumcu ve görüntüleyici rolleri; ekip hesabını pasifleştirme.
- Üst menü: **Özet, Pano, İşlerim, Projeler, Ekip, Toplantılar, Haftalık rapor**. Açılıştaki Genel bakış ekranında açık/geciken/bugün teslim işler, proje ilerlemeleri ve sorumluya göre iş paylaşımı görünür. Sayılar ilgili filtreli panoya, proje satırları ilgili projeye gider.
- Özet listesinden doğrudan iş tamamlanabilir; sorumlu ve son tarih aynı satırdadır. Projeler kompakt listede karşılaştırılır. Sayfa başlıkları 18 px, iş başlıkları 12–13 px; mobil form alanları 16 px kalır.
- Projeyi açınca doğrudan **Pano**: işler durum sütunlarında görünür. Kutudan tamamlanır, başlığından ayrıntısı açılır. Yeni iş kısa formdan eklenir; kayıt otomatiktir. Ayrı bir “İşler” ara ekranı yoktur.
- Tarih sıralı **İş planı**: yatay iş satırları, tamamlandı kutusu, sorumlu ve son tarih. Aynı çalışmanın **Harita / Tablo** sekmeleri korunur. [Kısa kullanım](docs/IS_PLANI.md).
- Aynı proje içinde **Pano ve Takvim**; iş arama, sorumlu/durum filtresi, takvimden tarihli iş ekleme. Beş görünüm sabit sekme çubuğundan doğrudan açılır. [Operasyon akışı](docs/OPERASYON_AKISI.md).
- Eşzamanlı değişiklik denetimi, güvenli yeniden deneme, sıkıştırılmış sürüm geçmişi ve yönetici geri yüklemesi.
- Görev bağımlılığı, döngü kontrolü, bağlı işler bitmeden tamamlama engeli ve günlük/haftalık/aylık tekrar.
- Özel dosyalar, 10 MB sınırı; yorumlar, bahsetmeler ve uygulama içi bildirimler.
- Toplantı gündemi, katılımcılar, tutanak, göreve bağlı kararlar ve `.ics` indirme.
- Haftalık rapor ve CSV; kayıt yedeği ve dosyalarla tam ZIP indirme; günlük bakım/yedek kodu.
- 11 önizlemeli hazır şablon; dairesel, piramit, matris, yatay, makro/mikro ve klasik yapılar; altı düzenlenebilir yerleşim.
- Proje yüzdesi, yapılan/toplam işler, sorumlu isimleri ve kişi bazında iş dağılımı; kısa ilerleme animasyonu ve yerel Manrope fontu.
- Proje verisinden 3–6 sade slayt hazırlayan ücretsiz web sunumu; kişi isimlerini gizleme, klavye ve tam ekran düğmesi.
- Mobil tarayıcıya uyumlu ekranlar ve erişilebilir hareketler.
- Bölümlere götüren kullanım rehberi; yönetici için bir organizasyon, üç proje, sekiz temsili kişi, 19 görev ve üç toplantıdan oluşan düzenlenebilir örnek seti. Örnek kişiler giriş hesabı değildir; set sonradan arşivlenebilir.

## Son mimari

| Servis | Görevi |
| --- | --- |
| Firebase Auth / Spark | Giriş ve kimlik doğrulama |
| VPS: Caddy + Node 22 (`sunucu/server.mjs`) | Web sitesi, yetki denetimi ve API |
| VPS: yerel PostgreSQL 18 | Ekip profilleri ve tüm ortak kayıtlar |
| VPS: sunucu diski (`/var/lib/ekip/dosyalar`) | Dosyalar ve sıkıştırılmış günlük yedekler |
| GitHub | Kaynak, dokümantasyon, testler, sunucuya yayın ve kısa ömürlü kimlikle günlük bakım |

Üretimde Firestore, Firebase Storage ve Firebase Cloud Functions kullanılmaz. Blaze, hizmet hesabı özel anahtarı veya Google Cloud IAM kurulumu gerekmez. Korunan Firebase emülatör dosyaları eski yerel test akışı içindir; üretime yayınlamayın.

## Geliştirme

Node.js 22 ve pnpm:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm test
pnpm test:api
pnpm build
pnpm preview
```

`test:api`, yalnız yerel Firebase Auth emülatörü ve PGlite PostgreSQL motoruyla çalışır; canlı kullanıcı/kayıt oluşturmaz. `preview`, `http://localhost:5173` üzerinde statik ekranları sunar; API'yi `pnpm start` ile açılan Node sunucusu verir ([sunucu/README.md](sunucu/README.md)). Eski tam tarayıcı emülatörü [MIMARI.md](MIMARI.md#yerel-geliştirme-ve-test) içinde açıklanır.

Depo public; `main` dalına gelen commitleri `.github/workflows/sunucu-yayin.yml` test edip derler ve VPS'e yayınlar. Vercel dönemindeki akış [docs/OTOMATIK_YAYIN.md](docs/OTOMATIK_YAYIN.md) içinde tarihçe olarak durur; yayın kanıtları [DOĞRULAMA.md](DOĞRULAMA.md) içinde tutulur. Test ve günlük bakım işleri ayrı çalışır. Bakım GitHub OIDC kimliğiyle yetkilendirilir; `CRON_SECRET` gerekmez. Ortam değişkenleri ve ücretsiz kaynak bütçeleri mimari belgesindedir.

Temel kaynak lisansı [LICENSE.txt](LICENSE.txt) içinde korunmuştur. Kurum logoları kullanıcı tarafından bu proje için sağlanmıştır.


Organizasyon şemasındaki kartlar da kendi işlerini ve alt dallarındaki işleri otomatik toplar: yüzde ve tamamlanan/toplam çubuğu kartta, ayrıntı panelinde, tabloda ve görsel dışa aktarmada görünür. Görev tamamlandığında üst birimlerin oranı güncellenir. İşsiz yapılarda Henüz iş yok yazılır. Hesap yöntemi [MIMARI.md](MIMARI.md) içinde açıklanır.

Sunumlar artık bağlı çalışma şeması, dolan yüzde dairesi, sorumlu barları ve sıradaki iş kartları içerir. Haritada seçili dairesel/piramit gibi yerleşim sunuma taşınır; mobilde dikey şema gösterilir.
