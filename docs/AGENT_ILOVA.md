# Yaya Agent — agent ilovasi va yangi hisob tartibi

Qaror qilingan: 2026-12-02. Bu hujjat — reja. Har bir bosqich qurilganda shu yerda belgilanadi.

## Nega o'zgaryapti

Agent aslida tadbirkor (diller): bizdan mijoz sifatida mol oladi, o'z narxida do'konlarga tarqatadi,
foydasi o'ziga, kompaniyaga kelishilgan narxni olib keladi. Uni xodim sifatida (ish haqi, KPI) boshqarib
bo'lmadi: har do'konga o'z narxi bor, haqiqiy foydasini har kuni qo'lda hisoblash kerak bo'lardi.

Hal qilinishi kerak bo'lgan asl muammolar o'z kuchida:
1. **Muddati o'tgan qaytarishlar** — agent do'konga haftalab bormasdi, eski mol qaytardi, kompaniya zarar ko'rdi.
2. **Kam pul olib kelish** — "do'konlar qarzdor" deyiladi, kompaniya do'konlar holatini bilmaydi.

## Ikki ilova, bitta tizim

- **Yaya 2.0** — sut yig'ish, ishlab chiqarish, ombor, ta'minot, qayta ishlash, sehdagi oddiy sotuv va qaytarish,
  hisobotlar, boshqaruv.
- **Yaya Agent** — do'konlar bilan savdo va oldi-berdi, qaytarish limitlari, buyurtma tavsiyalari, do'konlar
  ma'lumoti va analitikasi, manzil, raqamlar.
- Bitta server, bitta baza, **bitta boshqaruv paneli**. Ilova ikki xil build qilinadi; bitta telefonga ikkalasini
  o'rnatish mumkin. Agent kompaniyaning ichki bo'limlarini ko'rmaydi.
- 2026-12-02 dan Yaya 2.0 ilovasida (telefon va monoblok) agentga tegishli ish yo'q; panelda hammasi **"Agent"** bo'limida.

## Asosiy model

| Kim | Ombor | Kassa | Balans |
|---|---|---|---|
| Kompaniya | omborlar, bosqichlar | kompaniya kassalari | — |
| Agent (kompaniyaning asosiy mijozi) | o'z mashinasi | o'z naqd kassasi | kompaniya oldidagi qarzi |
| Do'kon (agentning mijozi) | — | — | agent oldidagi qarzi |

Kompaniyaning haqiqiy debitorligi — **agentlar balansi** (do'konlardagi qarz emas).

### Kompaniya ↔ agent (agent o'z ilovasida tasdiqlaydi; tasdiqlanguncha haqiqiy emas)

| Hujjat | Tasdiqlangach |
|---|---|
| **Agentga sotuv** (ertalab, omborchi) — 1-narxda | mol kompaniya omboridan agent mashinasiga; agent qarzi oshadi; kompaniya foydasi = 1-narx − tannarx |
| **Agentdan qaytarish** (har kuni kechqurun) — 1-narxda | mol kompaniya omboriga (muddati o'tgani Vozvrat omboriga); agent qarzi kamayadi; ikkala foyda ham kamayadi |
| **Agent to'lovi** | agent kassasidan kompaniya kassasiga; agent qarzi kamayadi |
| **Agent xarajati** (yoqilg'i va boshqa) | agent kassasidan chiqadi; agent qarzi kamayadi; kompaniya xarajatiga yoziladi |

Mashina **har kuni bo'shatiladi** — qolgan hamma mol kechqurun kompaniyaga qaytariladi.

### Agent ↔ do'kon (agentning ichki ishi; kompaniya ko'rib turadi)

| Amal | Natija |
|---|---|
| Do'konga sotuv — 2-narxda | do'kon qarzi oshadi; agent foydasi = 2-narx − 1-narx |
| Do'kondan qaytarish | mol agent mashinasiga; limitdan oshiq qaytarish mumkin emas; agent ziyoni = qaytarish narxi − 1-narx |
| Do'kon to'lovi — naqd | agent kassasiga |
| Do'kon to'lovi — naqdsiz (bank, karta) | **kompaniya kassasiga**; do'kon qarzi ham, agentning kompaniyaga qarzi ham kamayadi |

Agent ilovasidagi foyda — faqat savdodan (sotuv va qaytarish), xarajatsiz.

## Agentning ish tartibi (2026-12-17 qarori)

**Maqsad:** qaytarishni kamaytirish; agentni nazorat qilish; har do'konga har 3 kunda borilishini ta'minlash;
do'konlar joylashuvini aniqlash; do'konni kam bo'lsa ham muntazam mahsulot bilan ta'minlash.

### To'rt amal, ikki yo'l
Sotuv, Qaytarish, Buyurtma, To'lov — har biri **tashrifdagi** va **oddiy** bo'ladi. Bu so'zlar agentga ko'rinmaydi
(biri Marshrutda, biri Savdo bo'limida), panelda ko'rinadi.

| | Tashrifdagi (Marshrut ichida) | Oddiy (Savdo bo'limi) |
|---|---|---|
| Sotuv | oldindan yozilgan buyurtma; qo'shish faqat mashinadagi Yangi moldan | istalgan do'kon; faqat mashinadagi Yangi moldan |
| Qaytarish | faqat **oxirgi tashrifdagi** sotuvdan ko'p emas (oddiy sotuv va oldingi tashriflar hisobga olinmaydi) | limitsiz; do'konda bugungi yoki oldingi kundan ochiq tashrif bo'lsa ishlamaydi |
| Buyurtma | standart kunga (3 kun) o'zi qo'yiladi; "Keldim"siz ham yozsa bo'ladi | xuddi shu sana qoidasi |
| To'lov | istalgan summa; butun qarz / bugungi sotuv tugmasi | istalgan do'kon, istalgan summa |

Oddiy yo'l boshlanish davri uchun; keyin har agentga alohida ruxsatdan o'chiriladi.

### Marshrut va tashrif
- **Buyurtma = tashrif.** Buyurtma yozilgan sana marshrutga o'zi tushadi. Ro'yxat eng yaqin do'kondan boshlanadi.
- **Tasdiqlanmagan buyurtma** ham o'z kunida ko'rinadi, "Tasdiqlanmagan" holati bilan. Unga tashrif boshlanmaydi: bosilsa buyurtmaning o'zi ochiladi. Kompaniya tasdiqlagach oddiy tashrifga aylanadi.
- "Keldim" bosilmaguncha sotuv, qaytarish va to'lov yopiq. Hozircha istalgan joydan bosiladi.
- **Keyingi tashrif buyurtmasi yozilmaguncha tashrif yakunlanmaydi ham, bekor qilinmaydi ham.** Bugungi buyurtmani
  maydonlarga bir bosishda qo'yish tugmasi bor.
- Tashrif **"Keldim"dan keyin ham** bekor qilinadi (sabab bilan): kiritilgan qaytarish, sotuv va to'lov bekor bo'ladi, keyingi buyurtma
  qoladi. Natijasi "Keldim"siz bekor qilingani bilan bir xil.
- **Yakunlash ogohlantirishi:** qaytarish yoki sotuv (yoki ikkalasi) yozilmagan bo'lsa, ilova nimasi yo'qligini aytadi: "Bu keyingi
  tashriflarga ta'sir qilishi mumkin. Amalni tasdiqlaysizmi?" Agent tasdiqlasa, yakunlanadi. Butunlay bo'sh tashrif serverga
  `confirmed: true` bilan yuboriladi.
- **Qaytarish limiti:** oxirgi *yakunlangan* tashrifning sotuvi. Bekor qilingan tashrif o'tkazib yuboriladi, undan oldingisi olinadi.
  Oxirgi yakunlangan tashrifda sotuv bo'lmasa, limit 0.
- Tashrif bekor qilinsa, o'sha do'konga band mol mashinada **Yangi** bo'ladi.
- Boshlangach: Qoralama (telefonda saqlanadi, hisobga yozilmaydi) / Yo'l / Yakunlash (haqiqiy hujjatlar).

### Mol holatlari va buyurtma yo'li
- Buyurtma: **Kutishda → Tasdiqlangan → Yuklangan → Yetkazildi / qisman**; Bekor.
- **Tasdiqlaydi: admin, menejer yoki omborchi** (panel, Yaya 2.0 ilovasi, desktop), mahsulot ishlab chiqarishdan olingach.
  Agentda bu bo'lim yo'q: u faqat yuklamani qabul qiladi.
- Buyurtma faqat to'liq tasdiqlanadi, navbat bo'yicha (yaqin sana, oldin yozilgani birinchi). Yetmay qolgan do'konlar
  kutishda qoladi; omborchi ularning miqdorini do'konma-do'kon o'zi o'zgartiradi, ombordagi bo'sh moldan ko'p yozib bo'lmaydi.
  Yetmayotgan mahsulotlar rangda, har mahsulotdan jami qancha yetishmayotgani alohida ko'rinadi.
- Tasdiqlangan miqdor **omborda Band**: uni boshqa buyurtma, zaxira va kassa ololmaydi.
- Ombor qoldig'i uch qismda ko'rinadi: **Yangi** (bo'sh), **Band**, **Muddati o'tgan**. Band mahsulot kompaniyaning oddiy sotuvida ham sotilmaydi.
- Yuklama: aynan tasdiqlangan buyurtmalar (mashinada **Band**) va zaxira (mashinada **Yangi**). Miqdor yuklama berilguncha
  buyurtmaning o'zida o'zgaradi.
- Band mol oddiy sotuvda sotilmaydi va omborga qaytarilmaydi.

### Omborga qaytarish
- To'liq yoki qisman. Bugungi (va oldingi kundan qolgan) tashriflar yakunlanmagan yoki bekor qilinmagan bo'lsa, qaytarib bo'lmaydi.

### Savat (2026-12-18)
Savat faqat son: narxi yo'q, hech qanday summa va balansga kirmaydi. Yuklama va qaytarishda soni majburiy (0 bo'lishi mumkin), mahsulot bilan birga bitta tugmada qabul qilinadi. Agentdagi savat = qabul qilingan yuklamalar − qabul qilingan qaytarishlar; qo'lda tuzatilmaydi. Yo'qolgan savat ham qaytarishda yoziladi, keyin kompaniya Savatlar bo'limida hisobdan chiqaradi.

### Muddatlar
- Buyurtma sanasi: standart 3 kun (umumiy sozlama). "Keyinroqqa o'tkazish" ruxsati bor agent keyingi kunlarga, "Avvalroqqa o'zgartirish" (vaqtincha, 2026-12-19) ruxsati bori **ertadan** boshlab standart kungacha yozadi. Bugunga hech qachon.
- Yetkazish kuni D bo'lsa, yozilgan buyurtmani o'zgartirish va bekor qilish **D−2 kuni 22:00 gacha** (`order_lock_hours` = 2).
- Yakunlangan amalni bekor qilish: ruxsati bor agent mol omborga qaytarilguncha; keyin faqat rahbar. Mol agent mashinasiga,
  pul kassasidan qaytadi; omborga yoki kassaga topshirilgani o'sha yerdan olinadi.

### Agent ruxsatlari (xodimlardan alohida, har agentga)
Standart yoqiq: oddiy sotuv / qaytarish / buyurtma / to'lov; buyurtmani o'zgartirish; buyurtmani bekor qilish;
yangi do'kon qo'shish; do'kon nomi, telefoni va egasi; do'kon manzili va joylashuvi; do'kon narxlari (o'z standart narxi ham).
Standart o'chiq: buyurtma sanasini keyinroqqa o'tkazish; avvalroqqa o'zgartirish; tavsiyadan kam yoza olmaydi; tavsiyadan ko'p yoza olmaydi; tashrifni, sotuvni, qaytarishni, to'lovni bekor qilish.

### Agent do'konlari (2026-12-18)
- Agent yangi do'kon qo'shadi: nomi va telefoni shart, do'kon darhol o'ziniki bo'ladi. Keyin nomi, egasining ismi, telefon (+998 90 123 45 67 ko'rinishida, bosilsa qo'ng'iroq ochiladi), manzil, hudud va joylashuvni o'zgartiradi.
- Kod, qarz limiti va boshlang'ich qarz faqat panelda.
- Server: `GET /my/shop-options`, `POST /my/shops` (uuid bilan qayta yuborilsa takrorlanmaydi), `PATCH /my/shops/:id`.

### Mahsulot holati omborga qaytganda
Sotilmagan mahsulot "Yangi", do'kondan qaytgan mahsulot (tashrifda ham, oddiy qaytarishda ham) har doim "Muddati o'tgan" bo'lib tushadi.

### Aqlli tavsiya va nazorat
- **Buyurtma tavsiyasi** (2026-12-19): panelda Savdo sozlamalaridan yoqiladi (`suggest_on`, standart o'chiq), ilova qayta yig'ilmaydi.
  Majburiy qilish: agent ruxsatlari `suggest_min` / `suggest_max`; tekshiruv agent ko'rgan tavsiyaga (`lines[].suggested`) nisbatan, rahbarga tegishli emas. Hisobi (keyin qayta ko'rilishi mumkin): oxirgi 1–4 tashrifdagi sotuvning **bir tashrifga o'rtachasi** minus oxirgi tashrifda qaytgani.
  Faqat tashriflar; oddiy sotuv va qaytarish hisobga olinmaydi. 
- Borilmagan do'konlar (qizil ro'yxat): 3, 5, 7 yoki istalgan kun filtri bilan.

### Keyinroqqa
- "Keldim"ni do'kon joylashuvi bo'yicha tekshirish.
- Dam olish kunlari: sana dam olish kuniga tushsa, keyingi ish kuniga o'tishi.

### Qurish tartibi
1. ✅ (2026-12-17) Server: agent ruxsatlari, sozlamalar, tasdiqlash, omborda va mashinada Band (`band.js`, `orders.js`, `loads.js`).
2. ✅ (2026-12-17) Server: tashrif qoidalari, oddiy amallar, bekor qilish, qisman qaytarish, tarix, tavsiya, borilmaganlar
   (`visits.js`, `shopdocs.js`, `shopops.js`, `evening.js`).
3. ✅ (2026-12-17) Server va panel: kompaniya–agent hisobi 1-narxda (`agentacc.js`), do'kon narxlari (`prices.js`, `shop_prices`).
4. ✅ (2026-12-17) Panel: buyurtmalarni tasdiqlash, agent ruxsatlari, amallar tarixi, borilmagan do'konlar (`admin/sales.js`).
   ✅ Desktop ilova: Tasdiqlash va Yuklama (`mobile/src/screens/OrderConfirm.js`, `Loading.js`). Telefonga keyingi APK bilan, APK eng oxirida.
5. ✅ Yaya Agent ilovasi (2026-12-18, 1.0.0).

Ekranlar: "Yaya Agent konstruktor" artifacti.

## Narxlar

- **Har bir agentning narxi alohida** (2026-12-19). Panel → Agent → **Narxlar**: agentni tanlab, har mahsulotga 1-narx, 2-narx
  (standart), min va max qo'yiladi (`agent_product_prices`, `GET/PUT /agents/:id/prices`). Boshqa agent narxlari bilan bir bosishda to'ldirsa bo'ladi.
- **1-narx** — kompaniya agentga sotadi: yuklama va omborga qaytarish. **2-narx** — agent do'konga sotadi. Har birining o'z "Sotuvda"
  belgisi bor: belgisiz mahsulot yuklanmaydi (1-narx) yoki do'konga sotilmaydi, qaytarilmaydi, buyurtma qilinmaydi (2-narx).
- Oddiy savdoda (kassa) agent ham mijoz: narxi Savdo → Narxlar'dagi narx turidan ("Agentlar (oddiy savdoda)" yoki tanlangan karta).
- **Do'kon narxi** = biriktirilgan agentning standart narxi, agent shu do'konga ilovada boshqa narx qo'yguncha (`shop_prices`). Panelda do'kon
  narxi faqat ko'rinadi. Agent standart narxini ilovada ham o'zgartiradi (oraliq ichida).
- **Nima sotiladi**: tayyor mahsulot doim; boshqa turdagi mahsulot (quyma, xomashyo, idish) faqat kartasida "Sotuvda mavjud" yoqilgan bo'lsa.
- **Oraliq agentga ko'rinmaydi**: minimal / maksimal narx agent ilovasiga yuborilmaydi; oraliqdan tashqari narx
  "bu narxni qo'yib bo'lmaydi" deb, sonlarsiz rad etiladi. Ilovada faqat 1-narx va standart narx.
- **Narx hujjatda emas, shu ondagi narx**: buyurtmada narx saqlanmaydi; sotuv, qaytarish va ochiq buyurtmalar summasi hozirgi narxda.
- **1-narx agent mashinasida yoki yo'lda mahsulot turganda o'zgarmaydi** (mashina boshqa agentga ham o'tmaydi). O'zgarishlar akt-sverkaga kirmaydi (qarz o'zgarmaydi); panelda akt-sverka ostida alohida jadval.

### Hisob (1-narxda)

| Hodisa | Agent qarzi | Kompaniya foyda-zarari |
|---|---|---|
| Agent yuklamani qabul qildi | + 1-narx | tushum + 1-narx, tannarx + |
| Ombor qaytarishni qabul qildi (toza, muddati o'tgan) | − 1-narx | tushum − 1-narx, tannarx − |
| Naqd topshirildi, "Agent to'lovi" | − summa | yo'q |
| Do'kon karta / bank bilan to'ladi | − summa | yo'q |
| Agent hisobdan chiqardi, o'z aybi | o'zgarmaydi | yo'q |
| Agent hisobdan chiqardi, kompaniya hisobiga | − 1-narx | tushum − 1-narx, tannarx −, yo'qotish + tannarx |
| Do'konga sotuv, do'kondan qaytarish | o'zgarmaydi | yo'q (agentning o'z foydasi: 2-narx − 1-narx) |

Mashinadagi mahsulot kompaniya qoldig'i qiymatiga, do'konlar qarzi kompaniya balansiga kirmaydi.
- Narxlar endi do'konlarga emas, **shaxslarga** bo'linadi: kontragentlar, tanlanmagan mijozlar, agentlar.

### Agentning umumiy balansi (2026-12-19)
Agent — kontragent: ilovadagi "Balans" va akt sverka kartasidagi hamma rollar bo'yicha (yuklama, oddiy savdo va qaytarish, kassadagi to'lovlar,
o'rnatilgan balans) — panel → Kontragentlar bilan bir xil son (`agentOverall`, `agentStatement`). Agent xodimlar ro'yxatlariga kirmaydi.

### Do'konlar (2026-12-19)
- Sozlamalar: "Agent qo'shgan yangi do'kon rahbar tasdig'idan o'tsin" va "telefon raqami majburiy" — ikkalasi ham o'chiq. Tasdiq yoqilsa, do'kon
  `approval = 'waiting'` bo'lib turadi va u bilan savdo qilinmaydi (Panel → Do'konlar → "Tasdiq kutayotgan do'konlar").
- Do'kon balansi — do'kon va uning agenti orasida. Panel: Do'konlar → **Balansni o'rnatish** yoki Excel import ("Do'kon balansi": qarzi musbat, haqi minus).
- Balansi 0 bo'lmagan do'konning agenti almashmaydi. Agent almashganda do'konga qo'yilgan alohida narxlar o'chadi: yangi agent standarti ishlaydi.

### Agent xarajati va foydasi
- Agent xarajatni tur, summa va izoh bilan yozadi; kassir qabul qiladi yoki rad etadi (Agent → Agentdan qaytarish va to'lov). Qabul qilingach: agent kassasi −, agent qarzi −, kompaniya xarajati + (foyda-zararda turning nomi bilan). Kutayotgan summa agent kassasida band turadi.
- Turlar: Agent → **Xarajat turlari** (alohida ro'yxat, `cash_types.agent = 1`; Kassa turlari agentga, agent turlari Kassaga ko'rinmaydi). Ruxsat: "Xarajat yozish". Rahbar qabul qilinganini bekor qila oladi (Agent → Hisobotlar → Agent xarajatlari).
- **Foydani olish** (2026-12-18): agent o'z foydasini o'z kassasidan oladi, darhol, tasdiqsiz. Faqat agent kassasi kamayadi; qarzlar va kompaniya foyda-zarari o'zgarmaydi. Olinmagan foyda = boshidan beri topilgan foyda − olingani; foyda olingach mahsulot qaytsa, minusga tushishi mumkin. Ko'pi bilan: olinmagan foyda va kassadagi bo'sh pul. Rahbar sabab bilan bekor qiladi. Jadval `agent_profit_takes`; server: `POST /my/profit-takes`, `GET /reports/agent-profit`, `GET /reports/agent-cash`, `POST /profit-takes/:id/cancel`.
- Agent foydasi = 2-narxdagi sof savdo − 1-narx; xarajat unga kirmaydi. Server: `GET /my/today` (Bugun kafellari), `GET /my/profit?from&to` (jami, do'kon, mahsulot, kun), `GET/POST /my/expenses`.

### Hisobotlar (2026-12-19)
`GET /my/dash?from&to&prevFrom&prevTo&shopId&productId` (`server/src/erp/agentdash.js`): `total` / `prev`, `growth` (bugun, hafta, oy va oldingisining xuddi shuncha kuni), `days` (kamida 7 kun), `shops`, `products`, `cells` (do'kon × mahsulot). Faqat agentning o'zi; tannarx chiqmaydi. `GET /my/profit` eski ilovalar uchun qoladi.

### Push xabarlar (2026-12-22)
- Asosiy ekran o'ng tepasida qo'ng'iroqcha (o'qilmaganlar soni). Xabar telefonga bildirishnoma bo'lib keladi, ilova ochilganda avval qalqib chiqadi va qo'ng'iroqchada saqlanadi; ko'rilsa o'qilgan, "Hammasini o'qidim" ro'yxatni tozalaydi.
- Admin panel → Agent → **Push xabarlar**: har bir tur (qachon yuboriladi, sarlavha, matn `{raqam}` kabi belgilar bilan, soat / daqiqa, yoqish / o'chirish); bildirishnoma tovushi (mp3, 1 MB gacha); barcha yoki tanlangan agentlarga e'lon (hozir, belgilangan vaqtda yoki har kuni); yuborilganlar va o'qilganmi. Bularning hammasi ilovani qayta yig'masdan ishlaydi.
- Turlari: yuklama jo'natildi; yuklama 1 soatda qabul qilinmadi; qaytarish / to'lov / xarajat / onlayn to'lov qabul qilindi (va rad etildi); boshqa qurilmadan kirish; ertangi tashrif (22:00); bugungi buyurtmalar tasdiqlandi; yuklama yo'q (11:00); mashinada qaytarilmagan mahsulot (23:00).
- Yetkazish: Firebase ulangan bo'lsa darhol (docs/FIREBASE.md), aks holda telefon o'zi so'raydi (ochiq — 30 soniya, yopiq — ~15 daqiqa).
- Tovushlar: umumiy va har bir xabar turiga alohida (panel → Tovush). Har tovush o'z Android kanaliga bir marta yuklanadi (mobile/modules/yaya-sound, kanal `yaya-<hash>`); xabar o'z turining kanalida chaladi, o'z tovushi bo'lmasa umumiysida.

### Avto yangilanish (2026-12-22, Yaya Agent 1.0.4 dan)
- Har deploy (push) Railway da ilovaning Android JS qismini ham yig'adi (Dockerfile → AGENT_OTA_DIR) va server o'zi tarqatadi (server/src/updates.js, Expo Updates protokoli; pullik xizmat yo'q). Telefon ilova ochilganda so'raydi, orqa fonda yuklab oladi, keyingi ochilishda yangisi ishlaydi; Asosiy ekranda "Ilova yangilandi. Qo'llash uchun bosing", Sozlamada "Ilova versiyasi" va "Yangilanishni tekshirish".
- **Runtime** — APK ichidagi native qismlarning izi (app.config.js: package.json va agent.json paketlari, mobile/modules, Firebase fayli, agent.json "runtime"). Yangi JS faqat bir xil runtime'li APK ga boradi. Runtime o'zgarsa (yangi native paket) eski telefonlarga yangilanish bormaydi, ularga "Ilovaning yangi versiyasi bor" chiqadi: APK GitHub Release `agent-<runtime>` dan (android-agent.yml o'zi chiqaradi, imzolangan bo'lsa).
- Admin panel → Agent → **Ilova yangilanishlari**: hozirgi versiya, APK havolasi, har agent ilovasi holati, ochilmay qolgan holatlar (telefon o'zi oldingi versiyaga qaytadi va xatoni yuboradi); "Yangilanishni to'xtatish" va "Asl versiyaga qaytarish" (hamma telefon APK ichidagi JS ga qaytadi).
- APK ga ta'sir qiladigan boshqa o'zgarish (app.json plaginlari, ruxsatlar) bo'lsa — agent.json dagi "runtime" ni oshirish kerak.

### Do'kondan karta / bank to'lovi (2026-12-22)
- To'g'ridan-to'g'ri qabul qilinmaydi: rahbar Kunlik yopilish sahifasidagi "Naqdsiz to'lovlar — tasdiq kutmoqda" ro'yxatida pul tushganini tekshirib **Qabul qiladi** (shunda do'kon qarzidan va agent qarzidan ayiriladi, asosiy kassaga tushadi) yoki sabab bilan **Rad etadi** (qarz o'zgarmaydi, agentga sababi bilan xabar boradi).

### Ilova sozlamalari (2026-12-19)
Telefonda saqlanadi: `view` (row, compact, step, grid) va `prod` (mahsulotlar tartibi) — `mobile/src/agent/t.js`. Logotip fayllari: `mobile/assets/agent-logo.png`, `agent-icon.png`, `agent-foreground.png`.

### Marshrut, izoh, rasm, akt-sverka (2026-12-18)
- **Marshrut** = o'sha sanaga tasdiqlangan buyurtmalar. `GET /my/route?day=` → `stops` (holati: open, done, skipped, planned; do'kon rasmi bilan) va `late` (o'tgan kunlarning ochiq tashriflari, faqat eslatma). Agent marshrut qo'sha olmaydi.
- **Izoh**: `POST /my/cash` → `note`; tashrif va oddiy to'lovda `payment.note`.
- **Qabul**: naqd va xarajatni faqat kassir / rahbar qabul qiladi, yuborgan odam hech qachon.
- **Rasm**: do'kon `photo` (data:image…, 320×320) — `POST /my/shops`, `PATCH /my/shops/:id`, ruxsat `shop_phone`. Mahsulot rasmi paneldan keladi (`/my` → products.photo), agent o'zgartirmaydi. Manzil: `/api/public/img/<kalit>`.
- **Akt-sverka**: `GET /my/statement?from&to` (agent), `GET /my/shops/:id/statement?from&to` (do'kon): `before` davr boshida, `rows`, `after` davr oxirida. Paneldan o'rnatilgan balans "Balans o'rnatildi" qatori bo'lib chiqadi.

### Internetsiz ishlash va sinxronlash (2026-12-18)
- Ilova onlayn ham, oflayn ham bir xil ishlaydi. Yakunlangan amal telefonda **"Sinxronlanmagan"** bo'lib turadi, internet kelganda navbati bilan (birinchi yozilgani birinchi) o'zi yuboriladi. Ko'rish uchun ma'lumot — oxirgi olingan javob.
- **Tashrif** boshlangandan "Yakunlash" yoki "Bekor qilish"gacha to'liq telefonda: u qoralama, serverga hech narsa ketmaydi. Yakunlangach yoki bekor qilingach bitta so'rov bo'lib navbatga tushadi (`uuid` bilan).
- **Sinxronlash ekrani** (konstruktorda 32): qoralama tashriflar, sinxronlanmaganlar, sinxronlanganlar; hozir sinxronlash, bittasini qayta yuborish, bittasini bekor qilish, tozalash. Sinxronlanmagan son har ekran tepasida.
- **Dublikat yo'q**: har bir o'zgartiruvchi so'rovda `X-Op-Id` (8–80 belgi, amal yaratilganda bir marta beriladi, qayta yuborishda o'zgarmaydi). Server bajargan raqamni ikkinchi marta bajarmaydi, birinchi javobni qaytaradi (`X-Op-Again: 1`). 503 — birinchi nusxa hali bajarilmoqda, keyinroq qayta urinish. Raqamlar 90 kun saqlanadi.
- **Navbatdagini bekor qilish**: bir marta bo'lsa ham yuborib ko'rilgan amal uchun avval `POST /my/ops/void {id}`. `done: true` — amal serverga yetgan ekan, u sinxronlangan deb belgilanadi va oddiy yo'l bilan bekor qilinadi; `done: false` — raqam yopildi, kechikkan nusxa ham qabul qilinmaydi (409); `busy` — biroz kutish. Internet bo'lmasa, bekor qilish ham internetni kutadi. Hech qachon yuborilmagan amal shu zahoti o'chadi. Tashrif bekor qilinsa, qoralamaga qaytadi.
- **Server rad etsa**: sababi ko'rinadi; o'sha do'konning keyingi amallari, kassa topshirish va omborga qaytarish u hal bo'lguncha kutadi, boshqalari ketaveradi. Pul topshirish yoki omborga qaytarishda ishlatilgan to'lov / qaytarishni bekor qilib bo'lmaydi — avval keyingisi bekor qilinadi.
- **Yangi do'kon** oflayn qo'shilsa, vaqtinchalik raqam oladi; sinxronlangach navbatdagi amallarda haqiqiy `id` ga almashadi.
- **Amal vaqti**: `at` — amal qilingan payt. Kelajak bo'lmaydi, tashrifdan boshqa amallarda ko'pi bilan 3 kun orqaga.
- **Narx**: sotuv va qaytarish qatorida `price` — agent ko'rgan narx. Panelda narx o'zgargan bo'lsa ham, oraliq ichida bo'lsa, shu narx qoladi; oraliqdan chiqqan bo'lsa, amal rad etiladi.
- Ma'lum cheklov: buyurtmani oflayn bekor qilishda "qulf soati" so'rov yetib kelgan paytga qarab tekshiriladi.

### Ilova qanday qurilgan (2026-12-18)

- Kodi `mobile/src/agent/`, Yaya 2.0 bilan bitta loyihada. Qaysi ilova yig'ilishini `EXPO_PUBLIC_VARIANT=agent` belgilaydi (`mobile/index.js`, `mobile/app.config.js`).
- Versiyasi va o'ziga xos native paketlari `mobile/agent.json` da. `versionCode` oshirilib push qilinsa, APK o'zi yig'iladi (GitHub Actions → Yaya Agent APK). Yaya 2.0 APK bunga bog'liq emas.
- Brauzerda: `/agent/` (bildirishnomasiz). Bitta hisob bitta qurilmada ochiladi; ikkinchisi uchun admin qo'shimcha joy beradi.
- Ma'lumot bitta so'rovda keladi (`GET /api/erp/sales/my/sync`), ustiga telefondagi yuborilmagan amallar qo'shib hisoblanadi.
- **Bildirishnomalar Google'siz:** ilova ochiq bo'lsa har 30 soniyada, yopiq bo'lsa Android ruxsat bergan paytda (odatda 15 daqiqa atrofida, batareya tejalsa kechroq) serverdan so'raydi. Ilova majburan to'xtatilsa (Force stop), qayta ochilguncha kelmaydi.
- **Amal tafsiloti:** tarixdagi yozuv bosilganda do'kon, vaqt, mahsulotlar (soni × narxi = summa), to'lov usuli, izoh, oldingi va keyingi qarz ko'rinadi; "Bekor qilish" ruxsat bo'lsa shu yerda.

## Qoidalar (kompaniya belgilaydi)

- **Qaytarish limiti** — do'kondan limitdan oshiq qaytarish olinmaydi; har agentga "limitni ochish / yopish" ruxsati (Agent → Agent ruxsatlari).
- **Agent qarz limiti** — oshsa faqat adminga ogohlantirish; ish to'xtamaydi.
- Majburiy tashriflar, buyurtma qoidalari, tashriflar orasidagi kunlar — hozirgi sozlamalar.

## Atamalar

| Eski | Yangi |
|---|---|
| Yuklama | **Agentga sotuv** (Jo'natma) |
| Kechki qaytarish | **Agentdan qaytarish** |
| Kassa topshirish | **Agent to'lovi** |

## O'tish kuni

Agent mashinasidagi mol (1-narxda) va kassasidagi pul — agentning mulki; ular agentning boshlang'ich qarzi bo'ladi.
Do'konlarning hozirgi qarzi do'kon–agent balansi bo'lib qoladi.

## Bosqichlar

1. ✅ (2026-12-02) **Kontragentlar** — balansi bor hamma (xonadon, mijoz, ta'minotchi, xodim, agent) kontragent; bitta kontragent bir nechta bo'lim; umumiy akt-sverka va balans.
2. ✅ (2026-12-02) Yaya 2.0 ilovasidan agent ishlari olib tashlandi; panelda **"Agent"** bo'limi; Ruxsatlar — faqat kompaniya xodimlari.
3. ✅ (2026-12-02) Narxlar shaxslarga: kontragent / tanlanmagan mijoz / agentlar (1-narx); 2-narx min / max — Agent bo'limida.
4. ✅ (2026-12-17) Kompaniya ↔ agent hujjatlari: agentga sotuv, agentdan qaytarish, agent to'lovi; agent tasdig'i; agent xarajati. ⏳ Keyinroq: agent qarz limiti ogohlantirishi (limit saqlanadi, ogohlantirish yo'q).
5. ✅ (2026-12-17) Agentning ichki hisobi: ombor, kassa, do'kon balanslari; naqdsiz to'lov kompaniya kassasiga. agentning o'z foydasi (ilovadagi "Foyda") — server qismi tayyor, ekrani ilova bilan.
6. ✅ (2026-12-17) Agentning do'kon narxlari, qaytarish limitlari. ⏳ Buyurtma tavsiyalari (kutishda).
7. ✅ (2026-12-18) **Yaya Agent** ilovasi — alohida build.
8. ⏳ Panel: agentlar nazorati, hisobotlar, rejalar bilan bog'lanish.
9. ⏳ O'tish kuni migratsiyasi.

Hozircha Agent bo'limidagi "Qaytarish limitlari" va "Buyurtma tavsiyalari" sahifalari — yuzaki (keyin quriladi).
