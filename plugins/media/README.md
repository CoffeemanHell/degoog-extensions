# Media

degoog için film, dizi ve kitap kartı. Eski TMDb (fccview'ın resmi eklentisinden fork) ve Open Library eklentilerinin birleşimi.

- Film/dizi araması TMDB kartını açar. Film bir romandan uyarlandıysa roman **ayrı sekmede** gelir: TMDB id → Wikidata (P4947 film, P4983 dizi) → "dayandığı eser" (P144) → yazarı olan eser (P50) → Open Library id (P648), yoksa birebir başlık araması. Başlık benzerliğiyle tahmin yapılmaz; Wikidata bağlantısı yoksa kitap sekmesi çıkmaz. Yalnız en iyi eşleşmenin romanı aranır. Roman serisine dayananlar (Game of Thrones) tek kitap olmadığı için sekme almaz.
- Kitap kartı: kapak, yazar, ilk yayın yılı, sayfa, baskı sayısı, konular ve özet. Kitap aramaları TMDB anahtarı olmadan da çalışır.

| Arama | Sonuç |
| --- | --- |
| `9780451524935`, `978-0-451-52493-5`, `isbn 0451524934` | Kart (slot, `!` gerekmez) |
| `kitap sefiller`, `sefiller kitabı`, `1984 book` | Kart (slot, `!` gerekmez) |
| `!kitap sefiller`, `!book orwell 1984`, `!ol 9780451524935` | İlk sonuç kart, kalanlar liste |

ISBN sağlama (checksum) kontrol edilir; rastgele sayılar kartı açmaz.

Anahtar kelimeli aramada (`!` olmadan) kart yalnızca eşleşme güvenilirse çıkar: Wikidata eseri bulduysa, başlık aynıysa ya da başlık önek eşleşmesi olup kitabın 50'den fazla baskısı varsa. "how to write a book" → kart yok; `!book how to write a` → kart var.

Önbellek: başarılı yanıtlar 1 gün, "bulunamadı" 6 saat, hatalar (429, zaman aşımı) 5 dakika saklanır; aynı anda gelen aynı aramalar tek istek atar.

## Kurulum

`media` klasörünü `data/plugins/` içine kopyala, degoog'u yeniden başlat. Ayarlardan TMDB API anahtarını gir. Eski `openlibrary` ve `tmdb` eklentilerini kapat; açık kalırlarsa aynı arama için ikinci kart çıkar.

## Notlar

- Kapaklar degoog image proxy üzerinden gelir; tarayıcı Open Library'ye gitmez.
- Yanıtlar 1 gün önbellekte (`ctx.useCache`).
- Kapak: ISBN aramasında önce [Inventaire](https://inventaire.io) baskı kapağı (Wikidata kayıtları dahil), yoksa Open Library. Ad aramasında Open Library, kapak yoksa Inventaire.
- Özet tarayıcı dilinde: Wikidata'da başlık (her dilde) yazarı olan eserler arasında aranır, eserin o dildeki Vikipedi sayfasının özeti alınır; özette yazar adı geçmiyorsa kullanılmaz. Türkçe başlık İngilizce tarayıcıda İngilizce özet verir. Bulunamazsa Open Library'nin (İngilizce) özeti; İngilizce ziyaretçide önce Open Library.
- Tür: özetin bulunduğu Wikidata eserinin "tür" (P136) alanı, ziyaretçinin dilinde (yoksa İngilizce), en fazla 4. Tür varsa Open Library'nin "Konular" satırı gizlenir.
- Diğer bilgiler eser (work) düzeyindedir, baskıya özel değildir.
- Kart metinleri (`Yazar`, `İlk yayın`…) `locales/<dil>.json` dosyalarından, ziyaretçinin diline göre gelir; dosyası olmayan dillerde İngilizce. Yeni dil: `en.json`'ı kopyala, çevir; `npm test` anahtarların aynı olduğunu denetler.
- Kod: `index.js` TMDB slot'u, `books.js` kitap araması, Wikidata eşleştirmesi ve `!book` komutu.
- Test: `npm test` (sahte fetch), `NODE_USE_ENV_PROXY=1 npm run test:live` (gerçek API'ler).
