# 11-bosqich — Sotuv, agentlar, qaytarish: umumiy reja

Holat: **reja** (2026-11-28). Hali qurilmagan. Rahbar tasdiqlagach qismma-qism quriladi (pastda 9-bo'lim).
Ishlab chiqarish va ombor (10-bosqich) tayyor; endi mahsulot **umumiy ombordan qanday chiqib ketishi** quriladi.

## 1. Zanjir (bitta qarashda)

```
Buyurtma (do'kon, sana) ──► Reja (o'sha sana) ──► Ishlab chiqarish ──► Ombor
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
- **Agent orqali do'konlarga** (asosiy yo'l — quyida batafsil);
- **Oddiy sotuv** — ombordan yoki do'kondan to'g'ridan-to'g'ri mijozga (8-bo'lim).

## 2. Asosiy tushunchalar

**Do'kon** (mijoz). Nomi, egasi, telefon, manzil, joylashuv (xaritadagi nuqta), hudud, **biriktirilgan agent**,
narx turi, tashrif kunlari (masalan Du-Cho-Ju), muddati o'tgan qaytarish siyosati, kredit (qarz) chegarasi.
Yuzlab do'konlar — Excel'dan import bilan kiritiladi. Bitta do'kon — bitta agentga biriktiriladi.

**Agent** — xodim, yangi rol **"Agent"**. Har bir agentda:
- **o'z mashinasi** — tizimda alohida **ombor** (turi "Mashina"), qoldig'i doim ko'rinib turadi;
- **o'z kassasi** — naqd pul shu yerga tushadi, kechqurun kassirga topshiriladi;
- **o'z do'konlari** ro'yxati.

**Narxlar.** Mahsulot narxi: umumiy → do'kon turi bo'yicha → aniq do'kon uchun (eng aniqi ustun).
Narx sotuv paytida hujjatga yozib qo'yiladi (keyin narx o'zgarsa ham eski sotuv o'zgarmaydi).

**Buyurtma.** Do'kon, **yetkazish sanasi**, mahsulotlar va miqdorlar, kim yozgan.
Holati: *yangi → yuklandi → yetkazildi / qisman / bekor*. Agent do'konda yozadi (odatda **3 kundan keyingi**
sana uchun), tizim **tavsiya** qiladi, agent o'zgartira oladi (tavsiya qoidasi keyin aytiladi).

**Reja = buyurtmalar.** Kunlik reja (10-bosqichdagi "Reja") **o'sha sanaga yetkazilishi kerak bo'lgan
buyurtmalar yig'indisidan avtomatik** tuziladi: texnologga quyma kg, quyuvchiga mahsulot bo'yicha. Rahbar
qo'lda qo'shimcha qo'sha oladi (zaxira, oddiy sotuv uchun).

## 3. Kunlik jarayon

### 3.1. Ertalab — omborda yuklash
1. Agent omborga keladi. Omborchi monoblokida (va agent telefonida) **agentning bugungi yuklama varaqasi** ochiladi:
   - bugungi tashrif rejasi — qaysi do'konlar, qaysi tartibda;
   - har bir do'kon uchun alohida buyurtma;
   - **umumiy**: mahsulotlar bo'yicha jami (hamma do'konlar birlashgan).
2. **Printer (80 mm)**: har bir do'kon uchun alohida chek (do'konchiga beriladi) + agent uchun bitta **umumiy chek**.
3. Omborchi mahsulotni beradi → **O'tkazma: Ombor → Agent mashinasi**. Bu **sotuv emas** — mahsulot hali kompaniyaniki,
   faqat joyi o'zgaradi (tannarxi va partiyalari bilan).
4. Agent telefonida qabul qiladi (yoki farqni aytadi). Ombordagi qoldiq kamayadi, mashinadagi oshadi.

### 3.2. Do'konda — tashrif (qat'iy tartib)
Agent telefonida do'konni ochadi. Ekranda: do'kon, bugungi buyurtma, do'konning hozirgi qarzi.

1. **Qaytarish** (birinchi). Do'konda turgan muddati o'tgan / yaroqsiz mahsulotlarni kiritadi.
   - Mahsulot agent mashinasiga **"muddati o'tgan"** hisobida tushadi (mashinada toza va muddati o'tgan alohida).
   - Do'kon balansidan **ayriladi** (do'konning siyosatiga ko'ra — balans qoidalari keyin aytiladi).
   - Qaytarish bo'lmasligi ham mumkin — o'tkazib yuboriladi.
2. **Sotuv.** Bugungi buyurtma tayyor ro'yxat bo'lib chiqadi. Agent:
   - miqdorni o'zgartira oladi, mahsulotni o'chira oladi, **mashinada bor** boshqa mahsulot qo'sha oladi;
   - tasdiqlaydi → mahsulot **mashinadan chiqadi**, sotuv narxida do'kon qarziga yoziladi; tannarx eng avval kirgan partiyadan olinadi;
   - do'konchiga ertalab chiqarilgan chek beriladi (o'zgarish bo'lsa — yangisi).
3. **To'lov.** Do'kon to'lagan pul — agent kassasiga (naqd / karta / o'tkazma — to'lov turlari). Qisman to'lov
   mumkin, qolgani qarz.
4. **Yangi buyurtma** (keyingi tashrif uchun, odatda +3 kun). Tavsiya bilan ochiladi, agent o'zgartiradi, saqlaydi.
5. **Tashrif yakuni** — agent ekranida: qancha qaytarildi, qancha sotildi, qancha to'landi, **qancha qarz qoldi**.

**Tashrif bo'lmasa** (do'kon yopiq va h.k.) — agent "tashrif bo'lmadi" + sabab tanlaydi. O'sha do'kon mahsuloti
mashinada **toza** bo'lib qoladi va kechqurun omborga qaytadi; buyurtma keyingi kunga ko'chiriladi yoki bekor.

### 3.3. Kechqurun — omborga qaytarish
- Kun oxirida **mashinada hech narsa qolmaydi**. Hammasi omborga qaytadi:
  - **Toza** — sotilmay qolgan (buyurtma kamaytirilgan, do'konga borilmagan) → tayyor mahsulot omboriga;
  - **Muddati o'tgan** — do'konlardan qaytarilganlar → Vozvrat bosqichiga (keyin qayta ishlash, 10-bosqich).
- Tizim **kutilgan miqdorlarni o'zi hisoblaydi** (yuklangan − sotilgan + qaytarilgan) — agent telefonida ham,
  omborchi monoblokida ham bir xil ro'yxat chiqadi.
- Omborchi sanab, **tasdiqlaydi**. Farq bo'lsa — sabab bilan: **agent hisobiga** (agent qarzi) yoki **kompaniya
  hisobiga** hisobdan chiqarish (10-bosqichdagi sabablar kabi).

### 3.4. Kechqurun — kassa topshirish
- Agent kassasidagi naqd → **kassirga topshirish**. Kassir qabul qilib tasdiqlaydi.
- Tizim kutilgan summani ko'rsatadi (kun bo'yi do'konlardan olingan naqd). Kam bo'lsa — agent qarzi.

## 4. Hisob qoidalari
- **Tannarx**: ombordan mashinaga — tannarx bilan (partiyalar o'zi ko'chadi); sotuvda — mashinadagi partiyalardan, eng avval kirgani birinchi chiqadi.
  Shunda har bir sotuvning **foydasi** (narx − tannarx) aniq ko'rinadi.
- **Do'kon balansi** = boshlang'ich qarz + sotuvlar − qaytarishlar (siyosatga ko'ra) − to'lovlar. Akt-sverka.
  *Batafsil qoidalarni rahbar keyingi qismda aytadi.*
- **Agent balansi**: kassadagi naqd (topshirilmagan), mashinadagi mahsulot, uning aybi bilan kamomadlar.
- **Qaytgan mahsulot tannarxi** — tanlanadi (ochiq savol): shu do'konga oxirgi sotilgan partiya tannarxi yoki
  oxirgi N kunlik o'rtacha.
- Hammasi **oflayn** ishlaydi: agent internetsiz ham sotadi, qaytaradi, to'lov va buyurtma oladi; internet
  kelganda o'zi yuboriladi (hozirgi sut yig'uvchilar tizimi kabi — har bir yozuvning o'z raqami bor, ikki marta yozilmaydi).

## 5. Kim nimani ko'radi
| Kim | Qayerda | Nima qiladi |
|---|---|---|
| **Agent** | telefon | bugungi marshrut va do'konlar, do'kon kartasi (qarz, tarix), qaytarish, sotuv, to'lov, buyurtma, mashina qoldig'i, kassa, kun oxiri qaytarish |
| **Omborchi** | monoblok | agentlar yuklamasi (chek bilan), yuklash (transfer), kechki qabul (toza / muddati o'tgan), farqlar |
| **Kassir** | monoblok / panel | agentlardan naqd qabul qilish |
| **Rahbar** | panel | do'konlar, agentlar, mashinalar, narxlar, buyurtmalar, reja, hisobotlar |

Agent tannarxni ko'rmaydi (hozirgi qoida: xodimlar summalarni faqat o'zi uchun kerakli darajada ko'radi —
sotuv narxi, to'lov va do'kon qarzi ko'rinadi, tannarx yo'q).

## 6. Panel bo'limlari (yangi "Savdo" guruhi)
- **Do'konlar** — ro'yxat, xarita, agentga biriktirish, tashrif kunlari, Excel import.
- **Agentlar** — har biri: mashina (ombor), kassa, do'konlari, bugungi holat (yuklandi / yo'lda / qaytdi).
- **Narxlar** — umumiy, do'kon turi, do'kon.
- **Buyurtmalar** — sana bo'yicha, agent / do'kon bo'yicha; tahrirlash; Reja bilan bog'liq.
- **Kunlik yopilish** — har bir agent: yuklandi, sotildi, qaytarildi, qaytib keldi, naqd topshirdi, farqlar.
- **Hisobotlar** — agentlar bo'yicha sotuv, do'konlar bo'yicha sotuv va qarzdorlik, akt-sverka, qaytarishlar
  (do'kon / mahsulot bo'yicha), buyurtma ↔ sotuv (qancha buyurtma qilindi, qancha yetkazildi).

## 7. Chek (80 mm)
Kompaniya nomi va logo, chek turi (yuklama / sotuv / qaytarish), raqam, sana-vaqt, agent, do'kon; mahsulotlar —
nomi, miqdori, narxi, summasi; jami; to'lov; **do'konning oldingi va keyingi qarzi**; imzo uchun joy.
Agent uchun umumiy chek — mahsulotlar bo'yicha jami va do'konlar ro'yxati.

## 8. Oddiy sotuv (agentsiz)
Ombordan (yoki keyinchalik do'kon-filialdan) to'g'ridan-to'g'ri mijozga: xuddi shu sotuv hujjati, faqat
mashina o'rniga ombor, agent kassasi o'rniga sotuvchining kassasi. "Sotuv uchun mavjud" belgili quyma kg
hisobida ham sotiladi (10-bosqichdagi belgi shu yerda ishlaydi).

## 9. Qurish tartibi (qismlar)
| Qism | Nima | Natija |
|---|---|---|
| **11.1** | Do'konlar (import bilan), Agent roli, agent mashinasi = ombor, agent kassasi, narxlar | asos tayyor |
| **11.2** | Buyurtmalar (panel va agent ilovasi), **Reja buyurtmalardan** avtomatik | zanjirning boshi ishlaydi |
| **11.3** | Ertalab yuklama varaqasi, chek, Ombor → Mashina o'tkazmasi | agent yo'lga chiqadi |
| **11.4** | Do'konda: qaytarish, sotuv, to'lov, yangi buyurtma, tashrif yakuni (oflayn) | asosiy ish |
| **11.5** | Kechqurun: omborga qaytarish (toza / muddati o'tgan), farqlar, kassa topshirish | kun yopiladi |
| **11.6** | Hisobotlar, akt-sverka, buyurtma tavsiyasi | nazorat |
| **12** | Do'kon balansi qoidalari (rahbar aytadi), oddiy sotuv, ta'minotchidan xarid (turiga qarab omborlarga) | to'liq |

## 10. Ochiq savollar (rahbar javobi kerak)
1. **Reja sanasi**: buyurtma 1-dekabrga yozilsa — ishlab chiqarish 1-dekabr rejasigami yoki bir kun oldin
   (30-noyabr) ishlab chiqarilishi kerakmi? (Qatiq issiqxona / sovuqxonadan o'tadi.)
2. Buyurtmani qachongacha o'zgartirish mumkin (masalan, ishlab chiqarish boshlanguncha / oldingi kun soat 18:00 gacha)?
3. **Narxlar**: do'kon turlari bo'yicha alohida narx kerakmi yoki faqat umumiy + aniq do'konga?
4. Agent **o'ziga biriktirilmagan** do'konga sotuv qila oladimi?
5. Do'konga kelganini **joylashuv (telefon joylashuvi)** bilan tekshirish kerakmi?
6. Bitta agent — bitta mashina; mashina boshqa agentga o'tishi mumkinmi?
7. Agent do'konga **buyurtmadan ortiq** (mashinada bor bo'lsa) bera oladimi? Qarz chegarasi oshsa — sotuv to'xtaydimi?
8. Muddati o'tgan qaytarish **har doim** balansdan ayriladimi, yoki do'konga qarab (siyosat)?
9. Qaytgan mahsulot tannarxi: oxirgi sotilgan partiya yoki o'rtacha (necha kun)?
10. Kun oxirida toza mahsulotning muddati yaqin bo'lsa — baribir tayyor mahsulot omboriga qaytadimi?
11. Ertalab chek: printer monoblokka ulanadimi (omborda)? Agentning ham ko'chma printeri bo'ladimi?
