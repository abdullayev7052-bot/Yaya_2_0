# 11-bosqich — Sotuv, agentlar, qaytarish: umumiy reja

Holat (2026-11-29): rahbar rejani o'zi qayta yozdi va savollarga javob berdi. **11.1–11.6 qurildi**, qolgan qismlar navbat bilan quriladi (9-bo'lim).
Ishlab chiqarish va ombor (10-bosqich) tayyor; endi mahsulot umumiy ombordan qanday chiqib ketishi quriladi.

## 1. Zanjir (bitta qarashda)

```
Buyurtma (do'kon, sana) ──► Reja (sozlamaga ko'ra, masalan 1 kun oldin) ──► Ishlab chiqarish ──► Ombor
                                                                                     │ ertalab: o'tkazma (sotuv EMAS)
                                                                                     ▼
                                                                         Agent mashinasi (ombor)
                                                         ┌─────────────── do'konma-do'kon ───────────────┐
                                                         │ 1) Qaytarish  2) Sotuv  3) To'lov  4) Buyurtma │
                                                         └────────────────────────────────────────────────┘
                                                                                     │ kechqurun
                                                     ┌───────────────────────────────┴──────────────┐
                                                     ▼                                              ▼
                                         Omborga qaytarish (toza + muddati o'tgan)        Kassaga naqd topshirish
```

Mahsulot ikki yo'l bilan chiqadi:
- **agent orqali do'konlarga** (asosiy yo'l — quyida batafsil);
- **oddiy sotuv** — ombordan yoki do'kondan to'g'ridan-to'g'ri mijozga (keyingi o'zgarishlarda).

## 2. Asosiy tushunchalar

**Do'kon (mijoz).** Nomi, egasi, telefon, manzil, joylashuv (xaritadagi nuqta), hudud, biriktirilgan agent, do'kon turi, qarz limiti, **keyingi tashrif sanasi**.
- Do'konda bir vaqtda **faqat bitta tashrif sanasi** bo'ladi: agent har safar buyurtmani faqat keyingi tashrif uchun oladi.
- Keyingi buyurtma muddati sozlamada (standart 3 kun; 4 kun va h.k.).
- Yuzlab do'konlar Excel'dan import bilan kiritiladi. Bitta do'kon — bitta agentga biriktiriladi.
- Agent o'ziga biriktirilmagan do'konga sotuv **qila olmaydi**.

**Mashina.** Tizimda alohida ombor (turi "Mashina"), qoldig'i doim ko'rinib turadi.
- Bitta mashinaga bitta mas'ul agent biriktiriladi; bir vaqtda bitta mashinada faqat bitta agent ishlaydi.
- Agent uzrli sabab bilan ishga chiqmasa, mashinani boshqa agent yoki supervayzer haydaydi — mas'ul agent vaqtincha o'zgaradi (buni rahbar/admin belgilaydi).
- Kim qachon haydagani tarixda qoladi. Hisobotlar **mashina bo'yicha** va **agent bo'yicha** alohida.

**Agent** — xodim, yangi rol "Agent". Har bir agentda: o'z mashinasi, o'z kassasi (naqd shu yerga tushadi, kechqurun kassirga topshiriladi), o'z do'konlari ro'yxati.
Supervayzer — agentning ishini bajara oladigan, qo'shimcha ko'ruvchi rol.

**Rollar va ruxsatlar.** Rol — yangi xodimga ruxsatlarni bir marta tez sozlash uchun. Bir xodim bir nechta xodimning ishini bajarishi mumkin
(masalan ham Agent, ham Sut yig'uvchi). Buning uchun ruxsatlar sahifasi keyingi o'zgarishlarda qayta quriladi:
- har bir bo'lim / bosqich / rol uchun **umumiy ruxsat**, uning ostida shu bo'limning **ichki ruxsatlari**;
- har bir xodimga rolidan tashqari **istisnolar**: qo'shimcha imkoniyat berish yoki biror imkoniyatni to'sish
  (masalan: "Qopqoq yopish" — hamma ruxsat; "Sotuv" — faqat agentga o'tkazish, lekin sotuv va omborga qabul o'chirilgan);
- mobil ilovada bo'limlarni yuqoridagi menyu orqali almashtirish.

"Qo'shimcha rollar" tushunchasi ishlatilmaydi.

**Narxlar.** Umumiy → agent bo'yicha → do'kon turi bo'yicha → aniq do'kon uchun (eng aniqi ustun).
- Do'kon turi narxi — o'sha turdagi barcha do'konlarga **qat'iy** narx; uni admindan boshqa hech kim o'zgartira olmaydi.
- Narxlarni Excel'dan (shablon bilan) yuklash mumkin.
- Narx sotuv paytida hujjatga yozib qo'yiladi (keyin narx o'zgarsa ham eski sotuv o'zgarmaydi).
- Oddiy sotuv narxlari boshqacha bo'lishi mumkin — keyingi o'zgarishlarda.

**Buyurtma.** Do'kon, yetkazish sanasi, mahsulotlar va miqdorlar, kim yozgan. Holati: yangi → yuklandi → yetkazildi / qisman / bekor.
Agent do'konda yozadi (keyingi tashrif uchun), tizim tavsiya qiladi, agent o'zgartira oladi. Tavsiya qoidasi — keyingi o'zgarishlarda.

**Reja = buyurtmalar.** Sozlamada yoqilgan bo'lsa, kunlik reja buyurtmalar yig'indisidan avtomatik tuziladi: texnologga quyma kg, quyuvchiga mahsulot bo'yicha.
Kun farqi sozlamada (masalan "1 kun avval" — 3-dekabr buyurtmasi 2-dekabr rejasiga tushadi, chunki bugun ishlab chiqarilgan mahsulot ertaga sotiladi).
Rahbar qo'lda qo'shimcha qo'sha oladi (zaxira, oddiy sotuv uchun).

**Zaxira (mashinada).** Ertalab omborchi agentga buyurtmalardan tashqari zaxira mahsulot qo'shib berishi mumkin. Zaxiraga yana:
- do'kon buyurtmadan kam olsa — ortib qolgani;
- do'kon keyingi kunga qoldirilsa — uning barcha mahsuloti tushadi.

Do'kon buyurtmadan ko'proq xohlasa — faqat zaxiradan beriladi (bor bo'lsa). **Boshqa do'konning buyurtmasidagi mahsulotni berib bo'lmaydi.**

## 3. Kunlik jarayon

### 3.1. Ertalab — omborda yuklash
1. Agent omborga keladi. Omborchi monoblokida (va agent telefonida) agentning bugungi yuklama varaqasi ochiladi:
   bugungi tashrif rejasi (qaysi do'konlar, qaysi tartibda); har bir do'kon uchun alohida buyurtma; umumiy jami (hamma do'konlar + zaxira).
2. Printer (80 mm, monoblokka drayver orqali ulangan): har bir do'kon uchun alohida chek + agent uchun bitta umumiy chek.
3. Omborchi mahsulotni beradi → **o'tkazma: Ombor → Agent mashinasi**. Bu sotuv emas — mahsulot hali kompaniyaniki (tannarxi va partiyalari bilan).
4. Agent telefonida **qabul qiladi yoki rad etadi** — "farq" yozilmaydi. Rad etilsa omborchi xatoni to'g'irlab, qayta o'tkazma qiladi. Harakat kam bo'lsin.
   Agent qabul qilmaguncha mahsulot mashinaga tushmaydi.

### 3.2. Do'konda — tashrif (qat'iy tartib)
Agent telefonida do'konni ochadi: do'kon, bugungi buyurtma, do'konning hozirgi qarzi.

1. **Qaytarish (birinchi).** Do'kondagi muddati o'tgan mahsulotlar kiritiladi → mashinaga "muddati o'tgan" hisobida tushadi → do'kon balansidan **har doim ayriladi**.
   - **Chegara:** bir mahsulotdan, o'tgan safar shu do'konga sotilgan sonidan ko'p qaytarib bo'lmaydi
     (1-dekabr 10 ta "5% qatiq" olgan bo'lsa, 8-dekabr 10 tadan ko'p qaytarib bo'lmaydi).
   - Agent har tashrifda do'kondagi **barcha** eski mahsulotni qaytarib oladi; do'kon bermasa — do'konning muammosi, keyingi safar qaytarib bo'lmaydi.
     Tashrif 1–2 kun kechiksa ham o'sha tashrifda hammasi olinadi. Shuning uchun tashriflar orasi kamida 3 kun (sozlamada).
   - Qaytgan mahsulot tannarxi — agent tanlamaydi: **shu do'konga oxirgi sotilgan partiya tannarxi**.
   - Qaytarish bo'lmasligi ham mumkin — o'tkazib yuboriladi.
   - Do'konga tizimda hali hech narsa sotilmagan bo'lsa (birinchi kunlar), qaytarishda cheklov yo'q.
2. **Sotuv.** Bugungi buyurtma tayyor ro'yxat bo'lib chiqadi. Agent miqdorni o'zgartira oladi, mahsulotni o'chira oladi, **zaxirada bo'lsagina** qo'sha oladi.
   Tasdiqlaydi → mahsulot mashinadan chiqadi, sotuv narxida do'kon qarziga yoziladi; tannarx eng avval kirgan partiyadan.
   Do'konchiga ertalab chiqarilgan chek beriladi; o'zgarish bo'lsa agent hozircha ruchkada tuzatadi (agentda printer yo'q).
3. **To'lov.** Naqd — agent kassasiga. Karta / bank — to'g'ridan-to'g'ri **asosiy kassaga** (agent to'lovni ko'radi, karta/bank balansini ko'rmaydi).
   Qisman to'lov mumkin, qolgani qarz.
4. **Yangi buyurtma** (keyingi tashrif uchun, sozlamadagi kun). Tavsiya bilan ochiladi, agent o'zgartiradi.
   Tavsiyadan oshib yoki tushib ketsa — hisobotda alohida rangda ("tavsiya: X, agent yozdi: Y").
5. **Tashrif yakuni** — bitta ekranda: qancha qaytarildi, qancha sotildi, qancha to'landi, qancha qarz qoldi (do'konchiga aytish va chekka yozib berish uchun).

**Do'kon balansi:** amaldagi balans + hozir olgan yuk summasi (o'zgargan bo'lsa — o'zgargani) − qaytarilgan (muddati o'tgan) summa − to'lagan puli (har qanday usulda).

**Tashrif bo'lmasa** (do'kon yopiq va h.k.) — agent "tashrif bo'lmadi" + sabab tanlaydi. O'sha do'kon mahsuloti zaxiraga tushadi; buyurtma keyingi kunga ko'chiriladi yoki bekor.

### 3.3. Kechqurun — omborga qaytarish
Kun oxirida mashinada hech narsa qolmaydi:
- **toza** (sotilmagan, zaxira) → tayyor mahsulot omboriga; yangi mahsulot bilan bir xil holatda;
- **muddati o'tgan** (do'konlardan qaytgan) → Vozvrat omboriga; u yerdan qayta ishlovchi Yaroqli / Yaroqsiz qayta ishlash bosqichlariga oladi.

Tizim mashinadagi miqdorni o'zi hisoblaydi (yuklangan − sotilgan + qaytarilgan − hisobdan chiqarilgan) — agent telefonida ham, omborchi monoblokida ham bir xil ro'yxat.
Agent "Omborga qaytarish"ni yuboradi; omborchi **qabul qiladi yoki rad etadi** — sanab farq yozilmaydi, "kamomad" tushunchasi hozircha yo'q.
Rad etilsa mahsulot mashinada qoladi. Agent o'z mashinasidagi mahsulotni sabab bilan **hisobdan chiqarishi** mumkin (singan, buzilgan va h.k.).

**Statuslar.** "Yangi" — ishlab chiqarilgan, mashinada sotilmay qolgan (qaytarilmagan), oddiy sotuvda "toza" sababi bilan qaytgan.
"Muddati o'tgan" — do'kondan qaytgan (oddiy sotuvda "muddati o'tgan" sababi bilan qaytgan); Vozvrat omborida qayta ishlovchi olguncha shu statusda.

### 3.4. Kechqurun — kassa topshirish
- Agent kassasidagi naqdni (hammasini yoki bir qismini) kassaga yuboradi; kassir **qabul qiladi** (asosiy kassaga) yoki **rad etadi** (agent kassasida qoladi).
  Ungacha agent "qabul kutilmoqda" holatini ko'radi. Kamomad tushunchasi yo'q.
- **Agent balansi** alohida (kassa va ish haqidan): hozircha faqat "xodim aybi bilan" hisobdan chiqarish o'zgartiradi. Bugungi ish va hisobot jadvallarida ko'rsatilmaydi;
  agent o'z balansini keyinchalik "Menyular" qismida ko'radi. Rahbar agentga qo'lda yozuv qo'sha olmaydi.
- Agent o'zi uchun mahsulot olsa — bu sehdagi oddiy sotuvda (agent mijoz sifatida); shaxs / xodim / ta'minotchi balanslarini birlashtirish — keyingi o'zgarishlarda.

## 4. Hisob qoidalari
- Tannarx: ombordan mashinaga — tannarx bilan (partiyalar o'zi ko'chadi); sotuvda — mashinadagi partiyalardan, eng avval kirgani birinchi. Har bir sotuvning foydasi aniq.
- Do'kon balansi = boshlang'ich qarz + sotuvlar − qaytarishlar − to'lovlar. Akt-sverka.
- Agent kassasi: kassadagi topshirilmagan naqd.
- Mahsulot yaroqlilik muddati hozircha tizimda ishlatilmaydi (do'kondan qaytgan mahsulot qaysi partiyadan ekanini bilmaymiz) — keyingi versiyalarda.
- Hammasi oflayn ishlaydi: internet kelganda o'zi yuboriladi (har bir yozuvning o'z raqami bor, ikki marta yozilmaydi).
- Har bir do'konning analitikasi muhim — barcha jarayonlarda.

## 5. Tizim tuzilmasi

**Kontragentlar (balansi bor):** Xonadon, Ta'minotchi, Do'kon, Shaxs, Xodim, Agent, Supervayzer.

**Mahsulot turadigan joylar:** Omborlar, Bosqichlar, Mashinalar.

| Joy | Kirim | Chiqim |
|---|---|---|
| Ombor | xarid (ta'minotchi, xonadon), ishlab chiqarishdan, qaytarish (toza, muddati o'tgan — o'z omboriga), qayta ishlash (yaroqli / yaroqsiz), sotuv bekor bo'lishi, agentga o'tkazma rad / bekor bo'lishi, inventarizatsiyada ortiqcha | xarid bekor / qaytarilishi, ishlab chiqarishga sarf, hisobdan chiqarish, inventarizatsiyada kamomad, omborga tushishdan oldingi bosqich amali bekor bo'lishi |
| Bosqich | oldingi bosqich bajarilishi, shu bosqichda yakunlangan amal bekor bo'lishi | shu bosqich bajarilishi, hisobdan chiqarish |
| Mashina | ombordan o'tkazma (buyurtma va zaxira uchun), qaytarishlar, sotuv bekor bo'lishi | sotuv, omborga qaytarish (toza, muddati o'tgan), o'tkazma bekor bo'lishi |

**Kassalar:** Asosiy kassa, Seh kassa, Agent kassasi.

| Kassa | Pul qayerdan keladi |
|---|---|
| Asosiy kassa | agent kassasidan o'tkazma; seh kassadan o'tkazma; do'kondan to'lov (faqat karta / bank); shaxsdan to'lov |
| Seh kassa | shaxsga sotuv, oddiy sotuv (naqd) |
| Agent kassasi | do'kondan to'lov (faqat naqd) |

Kassalar haqida batafsil — keyingi o'zgarishlarda.

## 6. Kim nimani ko'radi

| Kim | Qayerda | Nima qiladi |
|---|---|---|
| Agent | telefon (mobil ilova) | bugungi yo'nalish, do'kon kartasi (qarz, tarix), qaytarish, sotuv, to'lov, buyurtma, mashina qoldig'i, kassasi, kun oxiri qaytarish, o'z balansi |
| Omborchi | monoblok, telefon | yuklama (chek bilan), o'tkazma, kechki qabul (toza / muddati o'tgan), farqlar |
| Kassir | monoblok, telefon | agentlardan naqd qabul qilish, do'konlarning umumiy qarzi |
| Rahbar | panel, telefon | do'konlar, agentlar, mashinalar, narxlar, buyurtmalar, reja, hisobotlar |

Agent tannarxni ko'rmaydi (sotuv narxi, to'lov va do'kon qarzi ko'rinadi).

## 7. Panel bo'limlari ("Savdo" guruhi)
- **Do'konlar** — ro'yxat, filtrlar (agent, tur, hudud), xaritada belgilash, agentga biriktirish (bir nechtasini birdan), Excel import / eksport. *(11.1 — tayyor)*
- **Agentlar** — mashinasi, kassasi, do'konlari; keyin: bugungi holat (yuklandi / yo'lda / qaytdi). *(11.1 — tayyor)*
- **Mashinalar** — mas'ul agent, almashtirish tarixi, ichidagi qoldiq. *(11.1 — tayyor)*
- **Narxlar** — umumiy, do'kon turi, agent, aniq do'kon; Excel shablon bilan. *(11.1 — tayyor)*
- **Yuklama** — kun bo'yicha agentlar; agentning do'konlari va buyurtmalari, cheklar, yuklash (buyurtma uchun + zaxira), yuklamalar holati. *(11.3 — tayyor)*
- **Savdo sozlamalari** — do'kon turlari; buyurtma va tashrif sozlamalari; chek sozlamalari. *(11.1, 11.3 — tayyor)*
- **Buyurtmalar** — yetkazish sanasi, agent, holat, do'kon bo'yicha; mahsulotlar bo'yicha jami; yangi / tahrirlash / bekor qilish; qaysi kun rejasiga tushishi va qulf vaqti. *(11.2 — tayyor)*
- **Kunlik yopilish** — har bir agent: yuklandi, sotildi, qaytarildi, qaytib keldi, naqd topshirdi; omborga qaytarish va kassa topshirishni qabul qilish / rad etish. *(11.5 — tayyor)*
- **Hisobotlar** — buyurtma ↔ sotuv (ko'p / kam rang bilan, tavsiya ↔ agent yozgani), sotuv (agent, mashina, do'kon, mahsulot, kun kesimida; tannarx va foyda faqat ruxsati borlarga), do'konlar qarzi (agent bo'yicha umumiy va har bir do'kon), do'kon akt-sverkasi, qaytarishlar, do'kon analitikasi. Mashina bo'yicha qarz yo'q. *(11.6 — tayyor)*

## 8. Chek (80 mm)
Kompaniya nomi va logo, chek turi (yuklama / sotuv / qaytarish), raqam, sana-vaqt, agent, do'kon; mahsulotlar (nomi, miqdori, narxi, summasi); jami; to'lov;
do'konning oldingi va keyingi qarzi; imzo uchun joy. Agent uchun umumiy chek — mahsulotlar bo'yicha jami va do'konlar ro'yxati.
**Chek sozlamasi** alohida: istalgan payt uslubini o'zgartirish, qatorlar tartibi, ko'rsatish / ko'rsatmaslik. Agentning ko'chma printeri hozircha yo'q.

## 9. Qurish tartibi

| Qism | Nima | Holat |
|---|---|---|
| 11.1 | Do'konlar (import bilan, xarita), do'kon turlari, Agent va Supervayzer rollari, mashina = ombor (mas'ul agent tarixi bilan), agent kassasi, Seh kassa, narxlar (Excel bilan), savdo sozlamalari | **tayyor** |
| 11.2 | Buyurtmalar (panel va agent ilovasi, internetsiz ham); reja buyurtmalardan avtomatik (sozlamadagi kun farqi va o'zgartirish muddati bilan) + qo'lda qo'shilgan | **tayyor** |
| 11.3 | Ertalabki yuklama varaqasi, zaxira, cheklar va chek sozlamasi, Ombor → Mashina o'tkazmasi (qabul / rad) — panelda va monoblokda | **tayyor** |
| 11.4 | Agent ilovasi: do'konlar ro'yxati va marshrut (joylashuvga qarab), qaytarish (chegarasi bilan), sotuv, to'lov, yangi buyurtma, tashrif yakuni (oflayn) | **tayyor** |
| 11.5 | Kechqurun: omborga qaytarish (toza / muddati o'tgan), farqlar, kassa topshirish, agent balansi — panelda va monoblokda | **tayyor** |
| 11.6 | Hisobotlar, akt-sverka, do'kon analitikasi (buyurtma tavsiyasi qoidasi — keyingi o'zgarishlarda) | **tayyor** |
| 12 | Oddiy sotuv, ta'minotchidan xarid (turiga qarab omborlarga), kassalar batafsil | |

**Xarita va marshrut (11.4).** Har bir do'konga xaritadan manzil belgilash (sut yig'uvchilardagidek). Agent joylashuvga ruxsat bersa — ro'yxat eng yaqindan eng uzoqqa;
do'konni chapga sursa — Google xaritada marshrut ochiladi. Yaya 1.0 dagi "ruxsat yo'q" muammosi: Yaya 1.0 ga tegmaymiz, lekin Yaya 2.0 ilovasida joylashuv ruxsatini
qanday so'rashni 11.4 da tekshirib, ishonchli qilamiz; kerak bo'lsa pullik xarita xizmatini ham ko'rib chiqamiz.
Do'konga kelganini joylashuv bilan tekshirish — keyingi yangilanishlarda.

## 10. Rahbar javoblari (qisqa)
1. Reja sanasi — sozlamada: "N kun avval" (1 kun avval → 3-dekabr buyurtmasi 2-dekabr rejasida).
2. Buyurtmani o'zgartirish muddati — sozlamada: ishlab chiqarish kunidan necha soat oldingacha.
3. Do'kon turlari bo'yicha qat'iy narx — ha (faqat admin o'zgartiradi); narxlar Excel'dan ham.
4. O'ziga biriktirilmagan do'konga sotuv — yo'q.
5. Joylashuv bilan tekshirish — keyinroq; hozircha xaritada manzil va marshrut.
6. Mashina boshqa agentga o'tishi — ha, rahbar/admin belgilaydi; bir vaqtda bitta agent.
7. Buyurtmadan ortiq berish — faqat zaxiradan (boshqa do'kon buyurtmasidan emas).
8. Muddati o'tgan qaytarish — har doim balansdan ayriladi.
9. Qaytgan mahsulot tannarxi — shu do'konga oxirgi sotilgan partiya tannarxi.
10. Yaroqlilik muddati — hozircha ishlatilmaydi.
11. Printer — monoblokka drayver orqali; agentda hozircha yo'q.

## 11. Keyingi o'zgarishlarda aytiladigan mavzular
1. Oddiy sotuv va uning narxlari.
2. Buyurtma tavsiyasi qoidasi.
3. Do'kon qarz limiti oshsa nima bo'ladi.
4. Muddati o'tgan (qaytgan) mahsulot statuslari.
5. Mahsulot yaroqlilik muddati.
6. Kassalar batafsil.
7. Agentning ko'chma printeri.
8. Do'konga kelganini joylashuv bilan tekshirish.
9. Ta'minotchidan xarid turiga qarab omborlarga taqsimlanishi.
10. Ruxsatlar sahifasini qayta tuzish: bo'lim → umumiy ruxsat → ichki ruxsatlar, har bir xodimga istisnolar (qo'shish / to'sish).
11. Mobil ilovada bo'limlarni yuqoridagi menyu orqali almashtirish.
12. Agent o'z balansini "Menyular" qismida ko'rishi.
13. Oddiy sotuv; shaxs va xodim, shaxs va ta'minotchi balanslarini birlashtirish.
14. "Kamomad" tushunchasi (kechki qabulda farq, kassa kamomadi) — hozircha yo'q.
