# Mas'ul shaxs turlari — tuzilma (reja)

Holat (2026-11-30): **asosi qurildi** — ombor, bosqich va kassada To'liq / Qisman mas'ul, amallar ro'yxati, andozalar, qoldiqni yashirish,
"omborda yetarli emas", kamomad faqat to'liq mas'ullarga. Ruxsatlar sahifasi qayta tuzilganda (keyingi o'zgarishlar) shu tuzilma bilan bog'lanadi.

## 1. Hozir qanday

Ombor, bosqich, mashina va kassada "mas'ul" bor-yo'qligi bitta belgi: xodim mas'ul yoki mas'ul emas.
Mas'ul bo'lsa — o'sha joyda hamma narsani qila oladi va qoldiqni ko'radi. Oraliq holat yo'q.

## 2. Ikki tur

| | **To'liq mas'ul** | **Qisman mas'ul** |
|---|---|---|
| Qoldiqni (miqdor / pul) ko'radi | ha, real vaqtda | **yo'q** |
| Kirim / chiqim | hammasi | faqat belgilab berilgan amallar |
| Inventarizatsiya, hisobdan chiqarish | ha | yo'q (alohida belgilanmasa) |
| Kamomad uchun javobgar | ha | yo'q |
| Joy tarixi (harakatlar) | hammasi | faqat o'zi qilgan amallar |

- Bitta joyda **bir nechta to'liq va bir nechta qisman mas'ul** bo'lishi mumkin.
- Bitta xodim bir nechta joyga, har birida boshqa turda, mas'ul bo'lishi mumkin.

## 3. Amallar ro'yxati (qisman mas'ulga belgilab beriladigan)

Har bir joy turi uchun amallar ikki guruhda: **Kirim** va **Chiqim**; qolganlari alohida.

### Ombor
- **Kirim:** xarid (ta'minot), ishlab chiqarishdan qabul, o'tkazmani qabul qilish (boshqa ombor / bosqichdan),
  agentning kechki qaytarishini qabul qilish, oddiy sotuvdan qaytgan mahsulot, boshlang'ich qoldiq.
- **Chiqim:** ishlab chiqarishga berish, boshqa omborga o'tkazma, agentga yuklama, oddiy sotuv, ta'minotchiga qaytarish.
- **Alohida:** hisobdan chiqarish, inventarizatsiya, hujjatni bekor qilish, qoldiqni ko'rish.

### Bosqich
- **Kirim:** oldingi bosqichdan qabul qilish.
- **Chiqim:** topshiriq bajarish (xomashyo olish), keyingi bosqichga o'tkazish.
- **Alohida:** hisobdan chiqarish, qoldiqni ko'rish.

### Mashina
- Mashinaning amaldagi agenti — **to'liq mas'ul** (o'zi, avtomatik; mashina boshqa agentga o'tsa, o'zgaradi).
- Omborchi — qisman mas'ul: **kirim** (ertalabki yuklama berish) va kechki qaytarishni qabul qilish.

### Kassa (asosiy, seh, agent kassasi)
- **Kirim:** sotuv tushumi (oddiy sotuv), do'kon / mijozdan to'lov, agentdan naqd qabul qilish, boshqa kassadan o'tkazmani qabul qilish.
- **Chiqim:** xarajat, ta'minotchiga to'lov, xodimga to'lov, boshqa kassaga o'tkazma, sotuv qaytarishida pul qaytarish.
- **Alohida:** kassa sanog'i (kun yopilishi), kassa balansini ko'rish, kassa tarixini ko'rish.

**Misollar:**
- Sotuvchi seh kassasiga — qisman mas'ul, faqat "Kirim: sotuv tushumi": sotadi, pul kassaga tushadi, lekin kassadagi pulni ko'rmaydi va ololmaydi.
- Ishlab chiqarishga xomashyo beruvchi omborga — qisman mas'ul, faqat "Chiqim: ishlab chiqarishga berish": qoldiqni ko'rmaydi, xarid qila olmaydi.
- Bosh omborchi — to'liq mas'ul: hammasini ko'radi va qiladi, inventarizatsiya o'tkazadi.

## 4. Tayyor andozalar

Har safar ro'yxatdan belgilamaslik uchun: **"Faqat kirim"**, **"Faqat chiqim"**, **"Kirim va chiqim (qoldiqsiz)"**, **"O'z qo'lida"** (bitta-ikkita amal).
Andozani tanlab, keyin qo'shimcha belgilarni o'zgartirish mumkin.

## 5. Rol ruxsati bilan qanday birlashadi

- **Rol** — xodim umuman qanday amallarni qila oladi (masalan, "Ombor: o'tkazma", "Kassa: xarajat").
- **Mas'ullik** — o'sha amallarni **qaysi joyda** qila oladi.
- Amal faqat ikkalasi ham ruxsat bersa bajariladi. Admin va "istalgan joy nomidan ishlash" ruxsati borlar — hamma joyda.
- Xodimga istisno (rolidan tashqari qo'shish yoki to'sish) — ruxsatlar sahifasi qayta tuzilganda shu bilan birga.

## 6. Men qo'shgan jihatlar (o'ylab ko'ring)

1. **Qisman mas'ul qoldiqni ko'rmasa, chiqimni qanday qiladi?** Mahsulot tanlanganda soni ko'rinmaydi; kiritgan miqdori yetmasa — server
   "omborda yetarli emas" deb aytadi (necha dona borligini aytmaydi). Ixtiyoriy belgi: "bor / yo'q" ko'rsatish (sonsiz).
2. **O'tkazmani kim qabul qiladi:** qabul qiluvchi joyning to'liq mas'ullari va "Kirim: o'tkazmani qabul qilish" belgisi bor qisman mas'ullar.
   Qabul kutayotgan o'tkazma xabari faqat ularga chiqadi.
3. **Kamomad javobgarligi:** inventarizatsiyada kamomad chiqsa — faqat to'liq mas'ullar orasidan tanlanadi (yoki teng bo'linadi); qisman mas'ul javobgar emas.
4. **Mas'ullik tarixi** va 5. **topshirish-qabul** — hozircha yo'q (keyin): har bir amalni kim qilgani hujjatlarda ko'rinadi.
6. **Bo'sh qolgan joy:** joyning birorta to'liq mas'uli qolmasa — ogohlantirish chiqadi (kimdir javob berishi kerak).
7. **Qisman mas'ulning cheklovlari (keyinroq):** bitta amalda eng ko'p summa yoki miqdor; kunlik chegara (masalan kassadan chiqim kuniga X so'mgacha).
8. **Kassa kunini yopish:** qisman mas'ullar pul kiritadi, kun oxirida to'liq mas'ul kassani sanaydi va farqni ko'radi.
9. **Monoblokda:** xodim kirganda faqat o'zi mas'ul bo'lgan joylar va o'sha joydagi ruxsat berilgan amallar tugmalari chiqadi.
10. **Jurnal:** har bir amalda "kim, qaysi joyda, qanday mas'ullik bilan" yozib boriladi.
11. **O'tish:** hozirgi barcha mas'ullar **to'liq mas'ul** bo'lib qoladi — hech kimning ishi buzilmaydi; keyin kerakli joylarda qismanga o'zgartiriladi.

## 7. Panelda qanday ko'rinadi

- Har bir ombor / bosqich / kassa kartasida **"Mas'ullar"** bo'limi: xodim, turi (To'liq / Qisman), qisman bo'lsa — belgilangan amallar (andoza + belgilar), qachondan.
- Xodim kartasida: u qaysi joylarga, qanday turda mas'ul ekanining ro'yxati.
- "Mas'ullar" hisoboti: har bir joy va uning mas'ullari, bo'sh qolgan joylar.

## 8. Rahbar javoblari

1. Kamomad — har safar tanlanadi (faqat shu joyning to'liq mas'ullari orasidan).
2. Qisman mas'ul — faqat o'zi qilgan amallarni ko'radi (joyning hamma amallarini emas).
3. Qisman mas'ulga hech narsa ko'rsatilmaydi — yetmasa faqat "omborda yetarli emas" (yoki manfiyga ruxsat bo'lsa, manfiyga ishlatadi).
4. Topshirish-qabul va mas'ullik o'zgarishidagi inventarizatsiya — hozircha yo'q (keyin): har bir amalni kim qilgani tizimda ko'rinib turadi.
5. Quyuvchi o'z bosqichida to'liq mas'ul: quyish oynasida quyma qatori yonida bosqichdagi qoldiq real vaqtda ko'rinadi;
   idish omboriga esa qisman mas'ul — idish ishlatadi, qoldig'ini ko'rmaydi.
