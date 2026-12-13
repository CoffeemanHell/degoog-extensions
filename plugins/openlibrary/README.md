# Open Library

degoog için kitap kartı: kapak, yazar, ilk yayın yılı, sayfa, baskı sayısı, konular ve özet.

| Arama | Sonuç |
| --- | --- |
| `9780451524935`, `978-0-451-52493-5`, `isbn 0451524934` | Kart (slot, `!` gerekmez) |
| `kitap sefiller`, `sefiller kitabı`, `1984 book` | Kart (slot, `!` gerekmez) |
| `!kitap sefiller`, `!book orwell 1984`, `!ol 9780451524935` | İlk sonuç kart, kalanlar liste |

ISBN sağlama (checksum) kontrol edilir; rastgele sayılar kartı açmaz.

Anahtar kelimeli aramada (`!` olmadan) kart yalnızca eşleşme güvenilirse çıkar: Wikidata eseri bulduysa, başlık aynıysa ya da başlık önek eşleşmesi olup kitabın 50'den fazla baskısı varsa. "how to write a book" → kart yok; `!book how to write a` → kart var.

Önbellek: başarılı yanıtlar 1 gün, "bulunamadı" 6 saat, hatalar (429, zaman aşımı) 5 dakika saklanır; aynı anda gelen aynı aramalar tek istek atar.

## Kurulum

`openlibrary` klasörünü `data/plugins/` içine kopyala, degoog'u yeniden başlat.

## Notlar

- Kapaklar degoog image proxy üzerinden gelir; tarayıcı Open Library'ye gitmez.
- Yanıtlar 1 gün önbellekte (`ctx.useCache`).
- Kapak: ISBN aramasında önce [Inventaire](https://inventaire.io) baskı kapağı (Wikidata kayıtları dahil), yoksa Open Library. Ad aramasında Open Library, kapak yoksa Inventaire.
- Özet tarayıcı dilinde: Wikidata'da başlık (her dilde) yazarı olan eserler arasında aranır, eserin o dildeki Vikipedi sayfasının özeti alınır; özette yazar adı geçmiyorsa kullanılmaz. Türkçe başlık İngilizce tarayıcıda İngilizce özet verir. Bulunamazsa Open Library'nin (İngilizce) özeti; İngilizce ziyaretçide önce Open Library.
- Tür: özetin bulunduğu Wikidata eserinin "tür" (P136) alanı, ziyaretçinin dilinde (yoksa İngilizce), en fazla 4. Tür varsa Open Library'nin "Konular" satırı gizlenir.
- Diğer bilgiler eser (work) düzeyindedir, baskıya özel değildir.
- Kart metinleri (`Yazar`, `İlk yayın`…) `locales/<dil>.json` dosyalarından, ziyaretçinin diline göre gelir; dosyası olmayan dillerde İngilizce. Yeni dil: `en.json`'ı kopyala, çevir; self-test anahtarların aynı olduğunu denetler.
- Test: `NODE_USE_ENV_PROXY=1 node selftest.mjs` (gerçek API'ye gider).
