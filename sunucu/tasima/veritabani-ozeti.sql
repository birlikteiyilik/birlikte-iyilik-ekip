-- ekip_documents tablosunun özeti: satır sayısı ve bütün satırların md5 değeri.
-- Neon'da ve sunucuda aynı sonucu vermeli. Sıralama veri tabanı dilinden bağımsızdır (COLLATE "C").
-- Çalıştırma: psql <bağlantı> -XAt -f veritabani-ozeti.sql   ->   <satır>|<md5>
SELECT count(*) AS satir,
       md5(coalesce(string_agg(path || E'\t' || parent_path || E'\t' || document_id || E'\t' || data::text, E'\n' ORDER BY path COLLATE "C"), '')) AS ozet
FROM ekip_documents;
