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
| Qaytarish | o'tgan safar sotilganidan ko'p emas | limitsiz |
| Buyurtma | sana o'zi qo'yiladi (standart 3 kun) | do'kon va sanani agent tanlaydi; tashrif o'sha kun marshrutiga o'zi tushadi |
| To'lov | istalgan summa; butun qarz / bugungi sotuv tugmasi | istalgan do'kon, istalgan summa |

Oddiy yo'l boshlanish davri uchun (do'konda oldingi sotuv va buyurtma yo'q); keyin agent ruxsatlaridan o'chiriladi.

### Marshrut va tashrif
- **Buyurtma = tashrif.** Buyurtma yozilgan sana marshrutga o'zi tushadi. Ro'yxat eng yaqin do'kondan boshlanadi.
- "Keldim" bosilmaguncha to'rt amal yopiq. Boshlanmagan tashrif sabab bilan bekor qilinadi.
- Boshlangach: Qoralama (telefonda saqlanadi, hisobga yozilmaydi) / Yo'l / Yakunlash (haqiqiy hujjatlar).

### Mol holatlari va buyurtma yo'li
- Buyurtma: **Kutishda → Tasdiqlangan → Yuklangan → Yetkazildi / qisman**; Bekor.
- Tasdiqlash hozircha **qo'lda**: rahbar bitta yoki bir nechta buyurtmani tanlaydi; omborda hammasi yetsa tasdiqlanadi va
  o'sha miqdor **omborda Band** bo'ladi; yetmasa kutishda qoladi.
- Yuklama: tasdiqlangan buyurtmalar (mashinada **Band**) va zaxira (mashinada **Yangi**). Agent qabul qiladi.
- Band mol oddiy sotuvda sotilmaydi. Tashrifda buyurtmadan kamaytirilgani Yangi bo'lib qoladi.

### Muddatlar
- Yetkazish kuni D bo'lsa, ishlab chiqarish D−1, buyurtmani o'zgartirish va bekor qilish **D−2 kuni 22:00 gacha**
  (hozirgi `order_lock_hours` = 2 ga to'g'ri keladi; jonlida hozir 6, ya'ni 18:00).
- Keyingi tashrif sozlamasi: 3 kun, 4 kun yoki hafta kunlari.

### Agent ruxsatlari (xodimlardan alohida, har agentga)
Oddiy sotuv / qaytarish / buyurtma / to'lov; keyingi buyurtma sanasini o'zgartirish; buyurtmani tahrirlash / bekor qilish;
tashrifni, sotuvni, qaytarishni, to'lovni bekor qilish.

### Kodda bor va yo'q
- Bor: buyurtma va qulfi (`orders.js`), tashrif va limit (`visits.js`), yuklama va zaxira (`loads.js`), kechki topshirish
  (`evening.js`), `agent_settings`.
- Yo'q: "Tasdiqlangan" holati, omborda va mashinada Band, oddiy amallar, agent ruxsatlari, bekor qilishlar, qoralama,
  masofa bo'yicha tartib, hafta kunlari; kompaniya–agent hisobi 1-narxda (4–5-bosqich).
- Jonlida agent, mashina va do'kon hali yo'q: ko'chiriladigan eski ma'lumot yo'q.

### Qurish tartibi
1. Server: agent ruxsatlari va sozlamalar, buyurtma holatlari, omborda va mashinada Band.
2. Server: oddiy to'rt amal, tashrif bekor qilish va muddatlari; kompaniya–agent hisobi.
3. Panel: buyurtmalarni tasdiqlash, agent ruxsatlari, nazorat.
4. Yaya Agent ilovasi (konstruktor bo'yicha), keyin APK.

Ochiq savollar (q11–q18) va ekranlar: "Yaya Agent konstruktor" artifacti.

## Narxlar

- **1-narx** — kompaniya agentga sotadigan narx. Panel → Savdo → **Narxlar** (narx turi, kimlarga: "Agentlar" yoki tanlangan agentlar).
- **2-narx** — agent do'konga sotadigan narx. Panel → **Agent → 2-narx**: kompaniya har mahsulotga **minimal / maksimal**
  chegara va tavsiya narxini qo'yadi. Agent o'z ilovasida har do'kon uchun shu chegara ichida narx belgilab oladi
  (sotuv paytida narx o'zgartirilmaydi). Agent ilovasi ishga tushguncha do'konlarga sotuv yo'q — kompaniyadan faqat agent mijoz sifatida oladi.
- Narxlar endi do'konlarga emas, **shaxslarga** bo'linadi: kontragentlar, tanlanmagan mijozlar, agentlar.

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
4. ⏳ Kompaniya ↔ agent hujjatlari: agentga sotuv, agentdan qaytarish, agent to'lovi, agent xarajati; agent tasdig'i; qarz limiti ogohlantirishi.
5. ⏳ Agentning ichki hisobi: ombor, kassa, do'kon balanslari, foyda; naqdsiz to'lov kompaniya kassasiga.
6. ⏳ Agentning do'kon narxlari (2-narx chegarasida), qaytarish limitlari, buyurtma tavsiyalari.
7. ⏳ **Yaya Agent** ilovasi — alohida build.
8. ⏳ Panel: agentlar nazorati, hisobotlar, rejalar bilan bog'lanish.
9. ⏳ O'tish kuni migratsiyasi.

Hozircha Agent bo'limidagi "Qaytarish limitlari" va "Buyurtma tavsiyalari" sahifalari — yuzaki (keyin quriladi).
