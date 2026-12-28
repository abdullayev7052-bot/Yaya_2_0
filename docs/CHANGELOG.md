# Yaya 2.0 — oʻzgarishlar tarixi

Eng yangisi tepada. Qavs ichida Android `versionCode`.

## Supervayzer: do'kon inventari, 2026-12-28
- Yaya Agent → Supervayzer: do'kon → Ma'lumotlar ichida "Inventar" bo'limi (nima turibdi, "Qo'yish" / "Yechib olish", so'rovlar tarixi); yangi do'kon ochishda ham inventar tanlanadi. 6.9 / 6.10 ruxsatlari bilan ishlaydi.
- Har ikkisi rahbar tasdig'i bilan: panel → Agent → Inventar'da "Kim so'radi" ustunida supervayzer ko'rinadi. Tasdiqlanmaguncha do'konda hech narsa o'zgarmaydi.
- Do'kon agenti ham kutayotgan so'rovni ko'radi. Supervayzerga javob xabari keladi (Push xabarlar: "Inventar tasdiqlandi" / "Inventar rad etildi").

## Sotuvda izoh, 2026-12-28
- Sotuv → "Yakunlash" oynasida to'lov tugmalari tagida "Izoh (ixtiyoriy)" maydoni bor (Desktop, monoblok, ilova).
- Izoh ko'rinadi: Savdolar ro'yxati va chek oynasi; panelda Mijoz sahifasi, Kontragent → Savdo tarixi, Kassa; Dashboard'dagi sotuv qatorlari. Mijozga beriladigan chekka chiqmaydi.
- Chek tahrirlanganda izoh saqlanadi, o'zgartirsa ham bo'ladi.

## Yaya Agent 1.0.7 (8) APK: Supervayzer yangi telefonda ham darrov kiradi, 2026-12-28
- Oldingi APK (1.0.6) ichida Supervayzer qo'shilishidan oldingi ilova bor edi: yangi o'rnatilganda birinchi ochilishda "Agent roli yo'q" chiqarardi. Yangi APK Supervayzer bilan birga keladi.
- Roli to'g'ri kelmagan hisobda ilova avval yangilanishni tekshiradi va topsa, o'zi yangilanib ochiladi.

## Supervayzer xodim, agent mashinasi, Agent to'lovi va Agent harajati, 2026-12-28
- Supervayzer kontragentlarda "Xodim" turida turadi, oldin agent bo'lgan bo'lsa ham (balansi yo'qolmaydi). Mijoz sifatida ham qo'shsa bo'ladi. Ilovasiga o'z balansi yuborilmaydi.
- Ombor → Qoldiqlar, Mahsulotlar tannarxi va ombor hisobotlarida agent mashinasidagi mahsulot yo'q: u agentga sotilgan. Mahsulot harakatida yuklama chiqim, agent qaytargani kirim. Uni agentning o'zidan boshqa hech kim inventarizatsiya qila olmaydi va hisobdan chiqara olmaydi.
- Kassa: agent topshirgan naqd va u orqali kelgan karta / bank puli "Agent to'lovi" bo'lib, agent nomi bilan ko'rinadi (oldin "Kassadan kassaga" yoki "Mijozdan to'lov"). Eski yozuvlar ham.
- Foyda-zarar, Bosh panel va Dashboard: agentlarning qabul qilingan xarajatlari bitta "Agent harajati" qatorida, bosilsa turlari ochiladi.
- Kassa Kirim'da "Agent to'lovi" turi olib tashlandi, Tezkor paneldagi "Agentdan to'lov olish" va Balanslar → Agentlar'dagi "Pul olish" ham. Ishlatilgan bo'lsa, eski yozuvlar uchun o'chirilgan holda qoladi.
- "Oxirgi ishlarim"da endi qayta ishlash ishlari ham bor (QI raqami, nima kirgani va nima chiqqani). Boshlangani bosilsa, yakunlash ochiladi. 3.10 ruxsati kerak.

## Yaya Agent: hisobotda qisqa yozuv, 2026-12-28
- Hisobotlar: "Kutilgan tashriflar" tagidagi izoh olib tashlandi, faqat soni (4 / 7) va foizi qoladi.

## Yaya Agent: Supervayzer, tuzatishlar, 2026-12-28
- Bugun: qo'ng'iroqcha va xabarlar. Hozircha agent vazifani bajargani va javobi keladi. Buyurtmalar va muammolar bitta ustunda, "E'tibor kerak" sarlavhasi olib tashlandi.
- Harakatlar tarixi: bitta do'konga tashrif bitta qatorda (boshlangani, yakunlangani, qancha turgani, sotuv, qaytarish, to'lov). Yuklamada qaysi omborchi va qachon yuborgani, mahsulotlari alohida oynada: Band, Yangi, Jami.
- Vazifa: tashrif yoki do'kon ichidan berilsa, do'kon tanlangan bo'ladi. Do'kon tanlashda qidiruv bor. Matnni tayyor shablondan tanlasa bo'ladi.
- Mahsulot harakati: Yuklama, Sotuv, Qaytarish, Omborga qaytarish (yangi va muddati o'tgan). Summa yo'q.
- Hisobotlar: Eng yaxshi sotilayotgan mahsulotlar, Kutilgan tashriflar foizi, bekor qilish sabablari foizda. Buyurtma ichida mahsulotlar yig'ilgan turadi.
- Qarz limiti: do'konning o'z limiti bo'lmasa, paneldagi umumiy limit amal qiladi. Ikkalasi ham bo'lmasa do'kon "Qarzi oshgan"ga tushmaydi. Limit sotuvni to'xtatmaydi.
- Panel → Agent → Supervayzerlar: Vazifa shablonlari, Push xabarlar va umumiy qarz limiti. E'lonni barcha supervayzerlarga ham yuborsa bo'ladi.

## Yaya Agent: Supervayzer, 2026-12-28
- Yaya Agent ilovasida yangi rol: Supervayzer, o'z logini va o'z menyusi bilan (Bugun, Agentlar, Do'konlar, Vazifalar, Boshqa). Sotmaydi, qaytarish va to'lov olmaydi, agentning foydasini ko'rmaydi.
- Bugun: savdo, yetkazilgan buyurtmalar, ish boshlagan agentlar (bugun yuklama qabul qilgan), qarz va "E'tibor kerak" ro'yxati.
- Agent kartasi: savdo, yetkazish, qarz, Oxirgi amallari, Harakatlar tarixi, marshrut, buyurtmalar, mahsulot harakati, to'lovlar, akt sverka, do'konlari.
- Buyurtmalar: bitta agentniki yoki hammasi, sana va holat bo'yicha (Yetkazilgan, Yetkazilmagan, Yuklanmagan, Tasdiqlanmagan, Bekor qilingan).
- Do'kon ma'lumotini tuzatadi, yangi do'kon ochadi. Har do'konda agent bo'lishi shart, panelda ham. Bir xil nom saqlanmaydi, bir xil telefon ogohlantiradi.
- Vazifalar: supervayzer agentga muddat bilan vazifa beradi, agent uni Asosiy oynada va xabarlarda ko'radi.
- "Keldim" va "Yakunlash" vaqti va joyi serverga boradi. Joylashuv shart emas, masofa tekshiruvi o'chiq.
- Panel → Agent: "Supervayzerlar" (ruxsatlar, vazifalar, Nazorat sozlamalari) va "Do'konlar jurnali" (kim, qachon, nimani nimaga o'zgartirgan). Hisobotlarda "Yangi do'konlar".

## Video darslar: qabulda "Sababli", 2026-12-27
- "Tayyor mahsulotni omborga qabul qilish" darsi va savollari yangi "Sababli" oynasiga moslandi: Hisobdan chiqarish, Yaroqsizga o'tkazish yoki Oxliq.

## Qabulda "Sababli": hisobdan chiqarish, yaroqsiz, Oxliq, 2026-12-27
- Omborchi partiyani qabul qilayotganda bosqichlar farq qilsa, "Haqiqatda yo'qolgan" va zararni kimga yozish (kompaniya / xodim / tannarx) o'rniga "Sababli" chiqadi: Hisobdan chiqarish, Yaroqsizga o'tkazish yoki Oxliq.
- Tanlangan amal odatdagi hujjat bo'lib o'tadi (HC, topshirish, OX), izohida partiya raqami va farq chiqqan bosqich turadi. Netto og'irligi yoki idishi yozilmagan mahsulotda Oxliq chiqmaydi.
- Har bosqich o'zi yozgan songa ish haqi oladi. Quyish soni tuzatilsa, tannarx ham, ish haqi ham tuzatilgan songa hisoblanadi.
- Qabuldan keyin tuzatilsa, bu hujjatlar bekor bo'lib, qayta yoziladi. Oxliq yoki yaroqsiz mahsulot ishlatib bo'lingan bo'lsa, tuzatib bo'lmaydi.
- Umumiy omborda hisobdan chiqarishi bor partiya tuzatilganda bitta mahsulot noto'g'ri joyga qaytishi mumkin edi, tuzatildi.

## Video darslar: saryoq va do'lta, 2026-12-27
- "Tayyorlash: saryoq va do'lta" darsi qaytadan qilindi va Texnologdan Qayta ishlovchi bo'limiga o'tdi: qaymoqdan ikki mahsulot, har biri alohida tortiladi, keyin Qadoqlash va ombor.
- Namuna korxonada ham shu yo'l bor: Saryoq 200 gr va Do'lta 180 gr (Tayyorlash, Qadoqlash, Tayyor).

## Sanasi o'tgan buyurtmalar arxivda, 2026-12-27
- Yetkazish kunida yuklanmagan buyurtma ertasiga (soat 00:00) o'zi tasdiqdan chiqadi, band mahsuloti bo'shaydi va "Yuklanmagan" bo'lib arxivda qoladi. Tasdiqlanmay qolgani ham shunday.
- Desktopda Tasdiqlash ro'yxatida, Bugun vazifalarida va Buyurtmalar jamida chiqmaydi. Uni hech kim tasdiqlay, tasdiqdan ola, bekor qila yoki yuklay olmaydi.
- Panel → Buyurtmalar: "Yuklanmaganlar arxivi" va faqat rahbar uchun "Sanasini o'zgartirish". Yangi sanada u qayta tasdiqlanadi.
- Agentga yuborilib, hali qabul qilinmagan yuklamadagi buyurtma arxivga tushmaydi. Kuni o'tgan tashrif internetsiz qolib, keyin yuborilsa ham o'z buyurtmasini topadi.
- Do'konga tashrif qilinganda uning eski tasdiqlanmagan buyurtmalari endi bekor bo'lmaydi, arxivda qoladi.

## Mijoz balansi Kontragent balansi bilan bir xil, 2026-12-27
- Oddiy savdo, uning cheklari va tarixi, "Mijozlar" va mijozdan Kirim: mijozning balansi endi Kontragent kartasidagi jami balans (mijoz, agent, xodim, ta'minotchi, xonadon hisoblari birga). Oldin faqat mijoz sifatidagi qismi ko'rinardi.
- Mijoz bo'lmagan kontragent savdo oynasidagi ro'yxatda avvalgidek chiqmaydi. Eski cheklardagi "oldin / keyin" o'zgarmaydi.
- Paneldagi mijoz sahifasida farq bo'lsa, qancha qismi mijoz sifatida ekani alohida yoziladi. Balanslar bo'limida har bo'lim avvalgidek o'z hisobini ko'rsatadi.

## Tex kartada Ajratish retsepti, 2026-12-27
- Tayyorlash va Ishlab chiqarish bosqichida Ajratish retsepti ham tanlanadi, har chiqadigan mahsuloti alohida qatorda: "Saryoq+Do'lta → Saryoq KG", "Saryoq+Do'lta → Do'lta KG". Tanlangani shu mahsulotning quymasi bo'ladi, "Nima quyiladi" bo'sh qolsa ham.

## Video darslar: Tayyorlash bosqichi, suzma, 2026-12-27
- Qayta ishlovchi bo'limiga yangi dars: "Bochkaga"dan Suzma KG tayyorlash, keyin odatdagidek quyish va qopqoq yopish. Jami 27 ta dars.
- Namuna korxonada ham shu yo'l bor: Bochkaga, Suzma KG va Suzma 400 gr (Tayyorlash, Quyish, Qopqoq yopish, Tayyor). Qayta ishlovchi ham Tayyorlash bosqichida ishlaydi.

## Video darslar: bosh sahifaga qaytish, 2026-12-26
- Darslar ro'yxati va video oynasida chap tepada "← Bosh sahifa" tugmasi: xodim tanlanadigan sahifaga qaytaradi.

## Video darslar: talaffuz va yangi misollar, 2026-12-26
- 14 ta dars yangilandi: "seh" yumshoq "h" bilan, "agent" o'zbekcha aytiladi. Buyurtmalarni tasdiqlash darsida "agent xijolat bo'lib qoladi".
- Multi quyish darsi Banka va Ko'za misolida (ikkalasi ham 5% quymadan); smetana bilan qatiq birga quyilmasligi alohida aytilgan. Qadoqlash darsida tvorog ombordan "+ Qo'shish" bilan olinadi, smetana ro'yxatda o'zi turadi.
- Namuna korxonaga Qatiq quyma 5%, Banka, Ko'za va Smetana 500 g qo'shildi, Tvorog 500 g endi ombordan qadoqlanadi.

## Video darslar namuna saytida (/demo/), 2026-12-25
- Har xodimning o'z bo'limi: lavozimini tanlaydi, video darslarini ko'radi, keyin "Ilovada ishlab ko'rish" bilan xuddi shuni namuna korxonada qiladi. 26 ta dars: monoblokka kirish, quyish va multi quyish, limit, xatoni tuzatish, bosqichdan bosqichga topshirish, qadoqlash, texnolog (quyma, smenani yopish, Tayyorlash), qayta ishlash, omborchi (sut va partiya qabuli, buyurtmani tasdiqlash, yuklama va zaxira, qaytarish, agent puli, qoldiq tarixi, sanoq, hisobdan chiqarish), sotuvchi, kassa va balanslar, rahbar. Dars ichida savollar bor.
- Videolar shifrlangan holda turadi (`demo/page/v`), qurilmada ham shifrlangan nusxasi saqlanadi va qayta yuklanmaydi. Kaliti faqat internet orqali, sahifaning o'ziga beriladi: `POST /demo/kalit/:id`, Railway'dagi `VIDEO_KEY` o'zgaruvchisidan. O'zgaruvchi bo'lmasa, namuna ishlayveradi, darslar ochilmaydi.
- Namunada Tayyorlash bosqichi, Qatiq 1 kg, ombordan olinadigan qaymoq va bitta xomashyodan ikki mahsulot (saryoq va do'lta) qo'shildi.

## Desktop ilova 1.0.2, 2026-12-25
- Windows ilovasi qayta yig'ildi. Oynalardagi o'zgarishlar serverdan keladi, ilovaning o'zida yangi narsa yo'q.

## Multi quyish va ochiq partiya manfiyga tushmasligi, 2026-12-25
- Multi quyish (Quyish va Qadoqlash): mahsulot 1,5 soniya bosib turilsa belgilanadi, shu quymadan chiqadigan boshqalari ham tanlanadi, "→" bilan bitta oynada soni va umumiy kg yoziladi. Tizim kg ni standart vazn va limitlar bo'yicha taqsimlaydi. Yakunlanganda har mahsulot alohida partiya bo'ladi: limiti, rahbar tasdig'i va ish haqi ham alohida. Oddiy quyish o'z holicha qoladi.
- Oddiy quyishda ham "1 donaga" ustuni (normada yashil, tashqarida qizil) va "Idish va etiketkalar" jadvali. Yuvilgan idish soni yoziladi, qolgani yangi hisoblanadi.
- "Partiya: Ochiq" mahsulotda quyma noldan pastga tushmaydi: bosqichdagidan ko'p yozilsa "Boshlash" va "Yakunlash" yopiq, bosilsa "Ochiq partiyada yetarli mahsulot yo'q" chiqadi. "Ombordan" mahsulotlar ushlanmaydi.
- Soni tuzatiladigan oynadan "o'zgarmaydi, faqat soni tuzatiladi" yozuvi olindi.

## Quyuvchi va keyingi bosqichlar: "Partiya", "Oxirgi ishlarim", tuzatish va limit, 2026-12-25
- "Smena" bo'limi endi "Partiya" (texnologda "Smena" qoladi): kutayotgan ishlar va "Bugun tugallangan". Tuzatish ro'yxati bu yerdan olindi.
- "Oxirgi ishlarim": yozilgan partiyalar soni va quyilgan kg bilan. Omborchi qabul qilguncha faqat soni tuzatiladi (kg o'zgarmaydi), keyin faqat ko'rinadi. TQ hujjatlari quyuvchi va keyingi bosqichlarda ko'rinmaydi; texnolog, Tayyorlash va Qayta ishlashda qoladi.
- Oldingi bosqich sonini tuzatsa, keyingi bosqichga yangi ish tushmaydi, keyingisining ekranida eski son turgan bo'lsa ham.
- Vazn limiti: ogohlantirish "Boshlash"dan oldin, yakunlashda va tuzatishda darrov chiqadi. 3 soniya kutish va "Baribir saqlash" olib tashlandi, "Yakunlash" bir marta bosiladi. Limitdan chiqqan partiyani omborga qabul qilish uchun rahbar tasdig'i qoladi.
- "Kim bilan qildingiz?": agentlar va agent bilan bir xil nomdagi ikkinchi hisob (sut yig'uvchi) chiqmaydi.

## Yangi bosqich "Tayyorlash" va Tex kartada "Partiya: Ochiq / Ombordan", 2026-12-25
- Tayyorlash (Ishlab chiqarishdan keyin): smenasiz va qo'shimcha ruxsatsiz, bosqich mas'uli bo'lgan har kim ishlaydi. Istalgan xomashyoni olib tashlash, o'zgartirish va boshqasini qo'shish mumkin, "asosiy xomashyo" yo'q; chiqadigan mahsulot tarkib bo'yicha. "Boshlash"dan keyin shu ishning o'zida chiqqan kg yoziladi va yakunlanadi.
- Xomashyo umumiy ombordan (kg dagi tayyor mahsulot ham) olinadi, chiqqan quyma darrov haqiqiy tannarxi bilan omborga tushadi. Chegaradan chiqsa rahbar tasdig'i.
- Tarkibda "Ajratish" endi Tayyorlash bosqichida ham bo'ladi.
- Tayyorlashda sut ishlatilsa, texnologning smena yakunida "Tayyorlash"ga ishlatildi qatori chiqadi va u yo'qotish hisoblanmaydi.
- Tex karta → Partiya: Ochiq (standart) — quymasi quyuvchi / qadoqlovchiga o'zi ko'rinadi; Ombordan — faqat "+ Qo'shish" ortida, yozilgach keyingi bosqichlarga odatdagidek o'tadi.
- Quyma sotishdagi ogohlantirish: hamma mahsuloti "Ombordan" bo'lgan quymada chiqmaydi; Ajratishdan chiqqan quymada (Saryoq KG kabi) endi chiqadi.

## Desktop ilova: tasdiqlash, yuklama, Buyurtmalar bo'limi, mahsulot tarixi, rahbar boti, 2026-12-25
- Tasdiqlash: "Barcha tasdiqni olish" (qizil, kichik) — tanlangan kun va agent bo'yicha hamma tasdiqni birdan oladi, yuklab bo'lingani qoladi. Har safar "Bugun" ochiladi; "Bugungi ishlar"da ham faqat bugungi (va o'tib ketgan) buyurtmalar.
- Agent puli (kassa topshirish, xarajat): endi faqat 6.3 ruxsati bilan. Ilgari 6.5 (agentlarni boshqarish) ham ochib berardi, shuning uchun 6.3 olib tashlansa ham ko'rinib turardi. Panelda: "To'lov va xarajatlarni tasdiqlash" sahifasi.
- Rahbar boti (yangi, standart o'chiq; Panel → Integratsiya): agent pul topshirsa yoki xarajat yozsa Telegramga tugmalar bilan keladi, qabul oldidan qayta so'raydi, rad etishda sabab tanlanadi. Faqat paneldagi Telegram ID egalari bosa oladi.
- Reja ishlab chiqarish ilovasida standart yashirin; Panel → Rejalar'da yoqiladi.
- Yuklama: "Jami" ustuni (buyurtma + zaxira). Yozilgan zaxira va savat qoralama bo'lib qurilmada saqlanadi, "Saqlash" bosilmasa ham. Zaxira ro'yxati tartibi Oddiy sotuv bilan bir xil.
- Yangi bo'lim "Buyurtmalar" (6.7 ruxsati; 6.2, 6.4 yoki 6.5 borlarga bir marta avtomatik berildi): mahsulotlar bo'yicha jami, yetkazish yoki ishlab chiqarish sanasi bilan, agent filtri, "Ombor" ustuni.
- Ombor: Umumiy qoldiqda standart "Tayyor mahsulot", tur filtri. Mahsulot bosilsa: Yangi / Band, Band kimga saqlangani, kunlik tarix (kirim, chiqim, qoldiq) va har qatorning sababi. Tannarxsiz.

## Panel: agent to'lovi va xarajatlarini tasdiqlash sahifasi, 2026-12-25
- Agent → "To'lov va xarajatlarni tasdiqlash": hamma agentlarning kutayotgan naqd topshirishi, karta / bank to'lovlari va xarajatlari bitta sahifada; qabul qilish yoki sababi bilan rad etish. 6.3 yoki 6.5 ruxsati bilan (karta / bank faqat 6.5).

## Takror yozuvdan himoya: ikki marta bosish va bir to'lovni qayta kiritish, 2026-12-23
- Sabab (jonli loglar): Shukurjon (TR-120 / TR-121) va Farrux (TR-74 / TR-75, TR-100 / TR-101) to'lovlari tizimda o'zi takrorlanmagan — har biri monoblokda (Ahad aka) forma qaytadan ochilib, 1–6 daqiqa keyin alohida saqlangan, server har birini bir marta, millisekundlarda qabul qilgan.
- Bir xil kontragentga (kontragentsiz turda — o'sha turga) bir xil yo'nalishda bir xil summa 10 daqiqa ichida qayta yozilsa: "Bu to'lov N daqiqa oldin yozilgan: TR-… — kim, summa (kim yozgan). Ikkinchi marta yozilsinmi?" — "Yo'q"da yozilmaydi, "Ha"da yoziladi. Bekor qilingan / rad etilgani hisobga olinmaydi. Admin panel va Yaya 2.0 ilovasi (monoblok ham).
- Hamma yozuv amallarida (server, hamma ilova): bir xil narsa bir necha soniya ichida ikkinchi marta yuborilsa (ikki marta bosish), ikkinchisi yozilmaydi — "Qisqa vaqtda ko'p urinish amalga oshiryapsiz". Xuddi o'sha hujjatning qayta yuborilishi (internet uzilganda, o'sha UUID / X-Op-Id bilan) to'silmaydi; rad etilgan urinishni darhol qayta yuborsa bo'ladi; surish, chek ko'rish / chop etish kabi qayta bosiladigan amallar tashqarida.
- Admin "Yangi kirim / chiqim" oynasida "Saqlash" javob kelguncha o'chadi, oyna bitta UUID bilan ishlaydi (ilgari har bosish yangi to'lov bo'lardi).

## Yaya Agent 1.0.6 (7) APK, 2026-12-22
- Birinchi kirishda (telefonda hali ma'lumot yo'q paytda) Asosiy ekran "Bu oynada xato chiqdi" derdi: ekran hook'lari birinchi ma'lumot kelguncha bo'lgan ekrandan oldinga olindi. 1.0.4 dan beri bor edi; video darslar chati topdi. Agentlarga 1.0.5 emas, shu APK tarqatiladi. Runtime o'sha (a1-56591acdb7).

## Yaya Agent 1.0.5 (6) APK, 2026-12-22
- Bugungi hamma o'zgarishlar APK ning o'zida: agentlarga tarqatilganda yangilanish kutilmaydi. Runtime o'zgarmadi (a1-56591acdb7), 1.0.4 telefonlar ham avto yangilanishni olishda davom etadi.

## Yaya Agent: Katalog oynasida o'z raqam klaviaturasi, 2026-12-22
- Katalog ko'rinishida mahsulot oynasi telefon klaviaturasini ochmaydi: 1–9, 0, ⌫ (o'chirish) va "Saqlash" tugmalari oynaning o'zida. Dona yoki yashik katagi bosib tanlanadi; birinchi bosilgan raqam eskisining o'rniga yoziladi. Kg / litr kabi birliklarda vergul tugmasi ham chiqadi. "Olib tashlash" qizil yozuv bo'lib qoldi.

## Yaya Agent: tungi rejim tuzatildi, 2026-12-22
- Tungi rejimda kartochkalar va maydonlar oq qolib, yozuvlar ko'rinmas edi: umumiy uslublar (box, field, topshirish holati ranglari) endi mavzu almashganda yangilanadi.

## Yaya Agent: Katalog ko'rinishi, surib tartiblash, Turkum, sotuv eslatmasi, Buyurtmalar ko'rsatkichi, 2026-12-22
- Sozlama → Mahsulotlar ko'rinishi → Katalog (konstruktor 30.14 / 30.21): Ro'yxat, Katta rasm, Plitka. Kartochkada to'q sariq belgida tashrifdagi buyurtma soni, ko'k belgida yozilgan son, ramka. Bosilsa pastdan oyna: rasm, nom, narx, "Buyurtma: N ta" va "Buyurtmadagicha", dona katagi, mahsulotda yashik soni bo'lsa va panelda "Quti turi bilan ishlash" yoqilgan bo'lsa "yashik (N tadan)" katagi, bo'sh qoldiq, jami, "Olib tashlash", "Saqlash".
- Mahsulotlar tartibi (39): qatorni 1 soniya bosib turib surish; strelkalar ham qoladi.
- Oddiy Sotuv (16): marshrutda buyurtmasi bor do'konga "Siz marshrutdan tashqari sotuv amalga oshirdingiz…" eslatmasi, "Mayli" / "Orqaga".
- Buyurtma yozishda Turkum filtri (14.3), panelda mahsulot kartasidagi turkumdan.
- Hisobotlar (7.10): "Buyurtmalar summasi" plitasini bossa o'sish, grafik va reytinglar buyurtma bo'yicha (yetkazish kuni, do'kon narxida).

## Yaya Agent: marshrut ogohlantirishi, hisobot ko'rsatkichlari, do'kon nomi va telefoni, 2026-12-22
- Oddiy Buyurtma / Qaytarish (konstruktor 17, 18, 9.7, 9.8): do'konning marshrutda ochiq buyurtmasi bo'lsa mahsulotlar o'rniga "Bu do'kon uchun allaqachon marshrut ochilgan…" va "Ko'rish" (aynan o'sha buyurtma); do'kon kartasidan bosilganda darhol.
- Tashrif sotuvi: omborchi o'zgartirgan qatorda "Buyurtma 9 (siz 12 yozgansiz)".
- Hisobotlar (7.10–7.13): Buyurtmalar summasi (→ Buyurtmalar), Tasdiqlangan %, Bekor qilganlarim % (tasdiqlangandan keyin), Hisobdan chiqarish (→ Hisobdan chiqarish).
- Asosiydagi Balans → Akt sverka. Profil: "Hisobotlar" Narxlardan keyin, "To'lovlar tarixi" o'rniga "Buyurtmalar".
- Do'kon nomi takrorlanmaydi (29.8): istalgan do'kon nomi bilan bir xil bo'lsa "Bu nom allaqachon mavjud" (katta-kichik harf va ortiqcha bo'sh joy hisobga olinmaydi).
- Agent ruxsati "Do'kon telefoni va joylashuvini o'zgartira olmaydi" (51.18, standart o'chiq): telefon maydoni va "Turgan joyimni belgilash" xira, server ham qabul qilmaydi. Test.

## Yaya Agent: Ishni to'xtatish, 2026-12-22
- Tashrifdagi Buyurtma ekrani (konstruktor 14) → tepadagi uch nuqta → **Ishni to'xtatish**: sabab (Do'kon yopildi / Boshqa brendlar bilan ishlayapti / Qarzdorlik ko'payib ketdi / boshqa). Buyurtma qadami "ish to'xtatildi (sabab)" bo'ladi, keyingi buyurtmasiz yakunlanadi (yoki bekor qilinadi); uch nuqtada "To'xtatishni bekor qilish". Do'konning keyingi kunlardagi buyurtmalari bekor bo'ladi.
- Tashrif yuborilganda so'rov rahbarga boradi: panel → Agent → Do'konlar → **Ishni to'xtatish so'rovlari** (Tasdiqlash / Rad etish). Tasdiqlansa do'kon "Ish to'xtatilgan" (qarzi va tarixi qoladi, "Davom ettirish" bilan qaytadi). Agentga xabar boradi; tashrif bekor qilinsa so'rov ham bekor. Test.

## Inventar (do'konlardagi kompaniya mulki), 2026-12-22
- Panel → Agent → **Inventar** (konstruktor 55): turlar (nomi, narxi faqat ma'lumot uchun), tasdiq kutayotgan so'rovlar (Tasdiqlash / Rad etish), "Do'konga inventar qo'yish / olish" (tasdiqsiz), inventarli do'konlar va tarix.
- Ilova: do'kon → Ma'lumotlar → **Inventar**: "Qo'yish" (turini tanlaydi) yoki "Yechib olish" so'rovi, rahbar tasdiqlaguncha "Tasdiq kutilmoqda" va "So'rovni bekor qilish"; shu do'konning so'rovlar tarixi pastida. Tasdiq / rad etish xabari keladi.
- Ilova Do'konlar: tablar o'rniga tepadagi filtr (Qarz: Hammasi / Qarzdor; Inventar: Hammasi / Inventarli / Inventarsiz / turi bo'yicha), qatorda inventar turi.
- Panel Do'konlar: Inventar filtri va belgisi; Excel eksport / importda "Inventar" ustuni (yechish uchun "Yo'q").
- Panel → Agent → Hisobotlar → **Inventarli do'konlar** (konstruktor 56): savdo (2-narxda, qaytarish ayirilgan) va kompaniya foydasi, inventarsiz do'konlarning o'rtachasi bilan.
- Marshrutda belgilash uchun bosib turish 1 soniya. Test.

## Yaya Agent: konstruktorga moslash, 2026-12-22
- Buyurtmalar filtri: "Davrni tanlash", Keyingi 3 kun / 1 hafta bugundan boshlab, tanlangan sana yana bosilsa o'chadi, "Ko'rsatish" tugmasi, Tozalash ko'rinishni ham qaytaradi. Qatorda "N xil mahsulot" va summa o'ngda.
- Buyurtmani o'zgartirish: faqat shu buyurtmaning mahsulotlari va "Mahsulot qo'shish". Tafsilotda "Siz | Tasdiq | Summa", ogohlantirish "Omborchi o'zgartirib tasdiqladi" (tasdiqlanmagan bo'lsa "o'zgartirdi").
- Hisobdan chiqarish sabablari: O'zim uchun / Shikastlandi / Yo'qoldi / Boshqa. Marshrut: "Bu kunga buyurtmalar yo'q".

## Yaya Agent: Hisobdan chiqarish (mahsulot va savat), 2026-12-22
- Ilova (konstruktor 37): Mashinadagi qoldiq va Profil → **Hisobdan chiqarish**. Mashinadagi bo'sh (Yangi) yoki Muddati o'tgan mahsulot (Band chiqmaydi) va savat; ogohlantirish, sabab, izoh (majburiy emas). Mahsulotning 1-narxi agentning foydasidan ayriladi, qarzi o'zgarmaydi; savat narxi qarziga qo'shiladi va foydasidan ayriladi. Rahbar tasdig'i kerak emas. Pastda "Hisobdan chiqarganlarim": bosilsa tafsiloti, u yerda bekor qilinsa hammasi qaytadi.
- Panel: Savdo sozlamalari → **Savat narxi** va **Agent: hisobdan chiqarish sabablari** (har qatorda bitta). Server: `agent_writeoffs`, `POST /my/wo`, `/my/wo/:id/cancel`, `/writeoffs`, `/wo-reasons`; Yaya 2.0 ilovasining eski hisobdan chiqarishi o'zgarmadi. Test.

## Yaya Agent: Buyurtmalar bo'limi, buyurtma holatlari, boshqa kunga o'tkazish, 2026-12-22
- Ilova (konstruktor 1.15, 35, 36, 38): Asosiyda "Buyurtmalar" kartasi; **Buyurtmalar** bo'limi — jami summa va soni, filtr (Holati: Hammasi / Tasdiqlangan / Tasdiqlanmagan / Yangi / Bekor qilingan; Yetkazish sanasi: Bugun / Ertaga / Keyingi 3 kun / Keyingi 1 hafta / kalendarda; Ko'rinish: Buyurtmalar / Do'konlar bo'yicha / Mahsulotlar bo'yicha), filtr yoqilsa belgida to'q sariq nuqta; **Buyurtma** ekrani — holati, sanasi, mahsulotlari, omborchi o'zgartirgan bo'lsa qalamcha va "Siz yozgan | Tasdiqlangan"; Yangi buyurtmada O'zgartirish (faqat mahsulot va soni), Boshqa kunga o'tkazish, Bekor qilish.
- Marshrut: holatlar Yangi / Rejada / Kutilmoqda / Jarayonda / Yakunlandi / Borilmadi; Yangi yoki Rejada do'kon buyurtmani ochadi; bosib ushlab turilsa tanlash rejimi — Hammasini tanlash, Tanlovni bekor qilish, Boshqa kunga o'tkazish (faqat Yangi).
- Server: Yangi buyurtmani (ICHRT — yetkazishdan 2 kun oldin 22:00 gacha) faqat agent o'zgartiradi; omborchi / rahbar uni o'zgartira ham, tasdiqlay ham olmaydi (panel → Buyurtmalarni tasdiqlash: "Yangi … gacha agentniki", tugmasiz). Omborchi agentning buyurtmasini o'zgartirsa, agent yozgani saqlanadi va ilovada ko'rinadi. Yangi `POST /orders/move`. Test.

## Yaya Agent APK: runtime build fayllaridan qat'i nazar bir xil, 2026-12-22
- Ilovaning runtime'i (avto yangilanish qaysi APK ga borishini belgilaydi) Gradle build paytida yozadigan vaqtinchalik papkalarni (build, .gradle, .cxx) hisobga olmaydi va build'dan oldin bir marta olinadi; APK ichidagi runtime server tayyorlagan yangilanishnikidan farq qilsa build to'xtaydi. 1.0.4 ning release nomi shu sababli noto'g'ri chiqqan edi (agent-a1-04849de2b3); qiymat o'zgarmadi (a1-56591acdb7).

## Push xabarlar: har bir xabar turiga alohida tovush, 2026-12-22
- Admin panel → Agent → Push xabarlar → **Tovush**: umumiy tovush va har bir xabar turi (e'lonlar ham) uchun alohida mp3 yuklanadi, eshitib ko'riladi, almashtiriladi, o'chiriladi. O'z tovushi yo'q tur umumiy tovushni, u ham bo'lmasa telefonning odatiy tovushini chaladi.
- Ilova har bir tovushni o'z kanaliga bir marta yuklab oladi; xabar o'z turining tovushi bilan keladi (Firebase orqali ham). Yaya Agent 1.0.4 dan; eski ilova faqat umumiy tovushni chaladi.

## Yaya Agent 1.0.4 (5): avto yangilanish, 2026-12-22
- Ilova o'zi yangilanadi: har yangilanish serverga chiqqanda (push) ilovaning yangi versiyasi bizning serverdan tarqatiladi, telefon uni orqa fonda yuklab oladi va keyingi ochilishda ishlatadi ("Ilova yangilandi. Qo'llash uchun bosing"; Sozlama → Ilova versiyasi → Yangilanishni tekshirish). Pullik xizmat yo'q. Bu oxirgi marta qo'lda o'rnatiladigan APK: keyingi oddiy o'zgarishlar APK siz keladi.
- APK ichidagi yangi qism kerak bo'lganda (yangi native paket) eski telefonlarga yangilanish bormaydi, Asosiy ekranda "Ilovaning yangi versiyasi bor" havolasi chiqadi; APK GitHub Release'ga o'zi chiqariladi.
- Admin panel → Agent → **Ilova yangilanishlari**: hozirgi versiya, APK havolasi, qaysi agentda qaysi versiya, xatolar; to'xtatish va asl versiyaga qaytarish.

## Push xabarlar: soatli xabar faqat o'z vaqtida, 2026-12-22
- Soatga bog'langan xabar (11:00 yuklama yo'q, 22:00 ertangi tashrif, 23:00 mashinada mahsulot, har kungi e'lon) faqat o'sha soatdan keyingi 2 soat ichida yuboriladi: server kechroq yongan bo'lsa ertalabki eslatma kechqurun ketmaydi.

## Yaya Agent 1.0.3 (4): push xabarlar, tungi rejim, Firebase, 2026-12-22
- Yangi APK: qo'ng'iroqcha va Xabarlar, paneldagi bildirishnoma tovushi, tungi rejim, Marshrutda tasdiqlanmagan buyurtmalar, karta / bank to'lovining tasdiq holati.
- Firebase ulandi (`mobile/google-services-agent.json`, loyiha yaya-e41eb): server kaliti Railway dagi FCM_SERVICE_ACCOUNT da bo'lsa, xabar ilova yopiq bo'lsa ham darhol keladi. Logotip o'zgarmadi (mobile/assets/agent-*.png).

## Push xabarlar va naqdsiz to'lov tasdig'i, 2026-12-22
- **Admin panel → Agent → Push xabarlar**: 11 ta xabar turi (yuklama jo'natildi / 1 soatda qabul qilinmadi, qaytarish / to'lov / xarajat / onlayn to'lov qabul qilindi, boshqa qurilmadan kirish, ertangi tashrif 22:00 da, bugungi buyurtmalar tasdiqlandi, 11:00 gacha yuklama yo'q, 23:00 da mashinada qaytarilmagan mahsulot) va avvalgi rad etish xabarlari: har birining sababi, sarlavhasi, matni, soati, yoqish / o'chirish. Bildirishnoma tovushi (mp3). Barcha yoki tanlangan agentlarga e'lon: hozir, belgilangan vaqtda yoki har kuni. Yuborilganlar ro'yxati (o'qilganmi). Hammasi ilovani qayta yig'masdan o'zgaradi.
- **Yaya Agent**: Asosiy ekranda qo'ng'iroqcha va Xabarlar oynasi ("Hammasini o'qidim"); yangi xabar ilova ochilganda avval qalqib chiqadi; bildirishnoma paneldagi tovush bilan; Firebase ulansa xabar ilova yopiq bo'lsa ham darhol keladi (docs/FIREBASE.md). Bular yangi APK (1.0.3) bilan.
- **Do'kondan karta / bank to'lovi** endi rahbar tasdig'ini kutadi (Kunlik yopilish → Naqdsiz to'lovlar): qabul qilingach do'kon va agent qarzidan ayiriladi, rad etilsa sababi agentga boradi. Ilovada to'lov tafsilotida "tasdiq kutmoqda" / "qabul qilinmadi" ko'rinadi.

## Yaya Agent: tungi rejim, 2026-12-22
- Sozlama → "Tungi rejim": Kunduzgi / Tungi. Har bir agent o'zi tanlaydi, telefonda saqlanadi, "Standart holatga qaytarish" kunduzgiga qaytaradi. Ranglar Yaya 2.0 ning tungi rejimidagidek. Telefonlarga Yaya Agent 1.0.3 (4) bilan keladi.

## Quyish / Qadoqlash: ombordan olingan yarim tayyor bosqichni manfiyga tushirmaydi, 2026-12-21
- Texnologdan o'tmaydigan yarim tayyor mahsulot (Do'lta KG, Mayizli tvorog KG...) quyilsa yoki qadoqlansa, umumiy qoldiqdan ayiriladi; yetmasa minus ham umumiy qoldiqda "Yarim tayyor" bo'lib ko'rinadi, bosqichda emas.
- Bosqichlarda turgan eski minuslar server yonganda umumiy qoldiqqa ko'chadi: miqdor, tannarx va Foyda-zarar o'zgarmaydi, qoldiqda bor mahsulot bilan minus yopishadi.

## Yuklamani oddiy sotuvga aylantirish, 2026-12-20
- Agent qabul qilgan yuklama bekor qilinib, o'rniga shu odamning Mijoz hisobiga qarzga oddiy sotuv yoziladi: o'sha mahsulotlar, o'sha narxlar, yuklama qabul qilingan vaqt bilan. Yuklamadagi buyurtmalar bekor bo'ladi, savatlar qaytadi, umumiy qarz o'zgarmaydi. Tashriflar avval bekor qilingan va mahsulot mashinada to'liq turgan bo'lishi kerak. Faqat rahbar (Savdoni boshqarish); ilovada tugmasi yo'q: `POST /api/erp/sales/loads/:id/to-sale`.

## Namuna korxona: /demo/, 2026-12-20
- Xodimlarga ilovani ko'rsatish uchun ochiq manzil: `/demo/`. Kirish so'ralmaydi: xodim tanlanadi (omborchidan agentgacha) va haqiqiy ekranlarda namuna korxonada ishlab ko'riladi; 10 ta jarayon qadamma-qadam. "Boshidan boshlash" hammasini qaytaradi.
- Hammasi ochgan odamning brauzerida ishlaydi, jonli bazaga so'rov yubormaydi. Tafsiloti: `demo/README.md`.

## Kassa: quyma sotilganda ogohlantirish, 2026-12-20
- Savatda texnolog tayyorlab, quyuvchi / qadoqlovchiga o'tkazadigan quyma bo'lsa, "Sotish" bosilganda to'lovdan oldin ogohlantirish chiqadi: "Quyish bosqichidagi mahsulotdan sotyapsiz. Quyuvchilarni bu haqida ogohlantiring!", mahsulot va miqdori bilan. Ombordan olib qadoqlanadigan yarim tayyorlarda (sotib olingan tvorog, separatsiyadan chiqqan Toza qaymoq) chiqmaydi. Sotuvni to'xtatmaydi; qaytarishda chiqmaydi. Desktopga push bilan, telefonga keyingi Yaya 2.0 APK bilan kiradi.

## Yaya Agent: marshrutda tasdiqlanmagan buyurtmalar, 2026-12-19
- **Marshrut** tanlangan kunning tasdiqlanmagan buyurtmalarini ham "Tasdiqlanmagan" holati bilan ko'rsatadi; bosilsa buyurtma ochiladi, tashrif esa faqat tasdiqlangach boshlanadi. Kalendarda shu kunlar ham belgilanadi, Asosiyda soni alohida yoziladi. APK'ga keyingi build bilan kiradi.

## Yaya Agent 1.0.2 (3): hisobotlar, ro'yxat ko'rinishi, buyurtma tavsiyasi, yangi logotip, 2026-12-19
- **Hisobotlar** Profilda ham chiqadi va yangilandi: davr (bugun, kecha, hafta, oy, istalgan), do'kon va mahsulot filtri; savdo hajmi, foyda, soni, qaytarish va ularning oldingi davrga nisbatan foizi; bugun / hafta / oy o'sishi; kunlar grafigi; eng yaxshi do'konlar va mahsulotlar, har do'konda qaysi mahsulot birinchi.
- **Sozlama → Mahsulotlar ko'rinishi**: Oddiy (avvalgidek), Ixcham, + / − tugmali, Rasmli plitka. **Mahsulotlar tartibi**: agent o'zi belgilaydi. Ikkalasi sotuv, qaytarish va buyurtmada ishlaydi.
- Sotuv, qaytarish va buyurtmada do'kon tanlanmagan bo'lsa ham faqat shu agentga narx qo'yilgan (2-narx belgisi yoqilgan) mahsulotlar chiqadi.
- **Buyurtma tavsiyasi**: Savdo sozlamalarida yoqiladi (standart o'chiq). Ilovada xira raqam; teng yozilsa yashil, ko'p bo'lsa ko'k, kam bo'lsa to'q sariq; "Tavsiyani qo'yish" tugmasi. Agent ruxsatlarida ikki yangi belgi: tavsiyadan **kam** yoza olmaydi, **ko'p** yoza olmaydi (standart o'chiq; ikkalasi yoqilsa, faqat tavsiyadek).
- Tashrifda qaytarish limiti o'chiq bo'lsa, sotuvdagi hamma mahsulot istalgan miqdorda qaytariladi; yoniq bo'lsa, oxirgi tashrifda sotilganidan ko'p emas.
- **Akt sverka**: amal bosilsa tafsiloti ochiladi (mahsulotlar, narx, izoh, kim yozgani, oldingi va keyingi qoldiq). Yuklamalar, topshirilgan pul, xarajat va omborga qaytarish ro'yxatlarida ham.
- **Shu do'kon narxlari → Boshqa do'kondan namuna**: tanlangan do'kon narxlari bir bosishda qo'yiladi.
- Chiqishda sinxronlanmagan amal yoki yakunlanmagan tashrif bo'lsa ogohlantiradi ("Hozir sinxronlash").
- Agent ilovasining o'z logotipi (qora-oltin); Yaya 2.0 logotipi avvalgidek paneldan olinadi.
- Telefonga Yaya Agent 1.0.2 APK bilan; brauzerdagi `/agent/` da push bilan darhol.

## Agent ruxsati: buyurtma sanasini avvalroqqa o'zgartirish, 2026-12-19
- Panel → Agent → Agent ruxsatlari → Buyurtma: yangi ruxsat (vaqtincha, standart o'chiq). Yoqilsa, agent ertaga yoki indinga ham buyurtma yozadi; bugunga yozib bo'lmaydi.
- Yaya Agent ilovasida sana tanlash keyingi APK bilan; brauzerdagi `/agent/` da darhol.

## Do'konlar importi: telefon, 2026-12-19
- Tekshiruv jadvalida telefon qanday saqlanishi ko'rinadi (901234567 → +998901234567); 9 xonali bo'lmasa "DIQQAT" chiqadi.
- Tuzatildi: havola bo'lib qolgan formatli katakdagi telefon yo'qolib qolardi.

## Desktopda Agent bo'limi yangilandi, 2026-12-19
- Bo'limlar: **Tasdiqlash, Yuklama, Qaytarish, Kassa olish, Oxirgilar**. Yorliqni 2 soniya ushlab surib joyi almashtiriladi; birinchi turgani birinchi ochiladi (har kimga, har qurilmada alohida).
- Bugun: tasdiqlanmagan buyurtmalar har agentga alohida qator; "Ochish" shu agentning buyurtmalarini ochadi. Kutayotgan pul va xarajat Kassa olishni ochadi.
- Tasdiqlash: agent filtri o'ngda bitta tugma.
- Yuklama: "Zaxiraga mahsulot qo'shish" alohida oynada, oddiy savdodagidek (narxsiz); yozilganlar Tasdiqlashga o'tib qaytganda ham saqlanadi. Bugun yuborilgan yuklama bosilsa, Band / Zaxira / Jami chiqadi; agent qabul qilmagan bo'lsa, omborchi bekor qiladi.
- Qaytarish: faqat mahsulot va savat; Yangi va Muddati o'tgan alohida guruhda, o'z jami bilan.
- Kassa olish: agentlar yuborgan pul va xarajatni qabul qilish yoki sabab bilan rad etish; "Men qabul qilganlar".
- Oxirgilar: oxirgi 7 kundagi yuklama, pul, xarajat va qaytarishlar tafsiloti bilan.
- Qabul qilingan pul, xarajat va qaytarishni faqat rahbar (6.5) sabab yozib bekor qiladi: Oxirgilarda va panelda.
- Yangi ruxsat **6.6 "Agentlar kassasi va foydasini ko'rish"**: 6.5 borlarga o'zi yoqildi, omborchiga yoqilmaydi. Kassa va foyda usiz ko'rinmaydi.

## Agentlar: alohida narx, umumiy balans, do'kon balansi; quyma mahsulotlar Narxlardan chiqdi, 2026-12-19
- Narxlar: ro'yxatda tayyor mahsulotlar va kartasida **"Sotuvda mavjud"** yoqilgan boshqa mahsulotlar qoladi. Hozir sotuvda turganlari (masalan Tvorog KG, Toza qaymoq, bo'sh paqir) o'zi yoqilgan bo'lib o'tdi, qolgan quymalar chiqdi. "Sotuvga o'tkazish" va "Omborda qoldirish" bu belgini endi o'zi yoqmaydi.
- Agent → **Narxlar**: har bir agentga alohida 1-narx, 2-narx (standart), min, max va sotuvda belgilari; boshqa agentdan bir bosishda to'ldirish. Hozirgi narxlar har agentga ko'chirildi. Yuklama shu 1-narxda; oddiy savdo avvalgidek Savdo → Narxlar bo'yicha.
- Do'kon narxi — agentining standart narxi; alohida narxni agent ilovada qo'yadi, panelda faqat ko'rinadi.
- Agent balansi va akt sverkasi (ilova va panel) — kontragent sifatidagi umumiy hisob: yuklama, oddiy savdo, qaytarish, to'lovlar, o'rnatilgan balans.
- Agent → **Xarajat turlari**: alohida ro'yxat; Kassa turlari agentga ko'rinmaydi.
- Do'konlar → **Balansni o'rnatish** sahifasi va Excel shablonida "Do'kon balansi"; bitta telefonli bir nechta do'kon ham to'g'ri yuklanadi. Balansi bor do'konning agenti almashmaydi.
- Sozlamalar: yangi do'kon tasdiqlanishi va telefon majburiyligi (ikkalasi o'chiq).
- Agentlar "kim bilan", "kim hisobiga" va ish haqi ro'yxatlarida chiqmaydi.
- Yaya Agent ilovasi (keyingi APK): telefonsiz do'kon qo'shish, tasdiq kutayotgan do'konlar, to'liq akt sverka.

## Omborchining agent bo'limi qulaylashtirildi (desktop), 2026-12-18
- Agent bo'limida omborchi ishi uch qadam: **Tasdiqlash → Yuklama → Qaytgan yuk**.
- Bugun: nechta buyurtmaga mahsulot yetadi, nechtasiga yetmaydi; agent yuk qaytarsa, "Ali: yuk qaytardi" qatori (mahsulot va savat soni) to'g'ridan-to'g'ri qabul qilish oynasini ochadi.
- Tasdiqlash: Hammasi / Yetadi / Yetmaydi / Tasdiqlangan filtri; mahsulot bosilsa, uni buyurtma qilgan do'konlar chiqadi; tasdiqlangan buyurtma yig'ilgan holda turadi.
- Yuklama: chapda mahsulotlar, o'ngda jami, savat soni va yuborish; nega yuborib bo'lmasligi yozib turiladi.
- Qaytgan yuk: mahsulot holati va savat soni bilan; rad etishda sabab yoziladi, agent uni ko'radi.
- Tuzatildi: kecha yuborilib qabul qilinmagan qaytarish va pul ertasi kuni ro'yxatdan yo'qolib qolardi.
- Yuklama va Qaytgan yuk ro'yxatida hamma agent ko'rinadi; mashinasi yo'q agent yashirinmaydi, "Mashina biriktirilmagan" deb turadi.
- Panel → Agent → Sozlamalar: "Agentga yuklamada chek chiqarish"; o'chirilsa, panelda ham, desktopda ham chek tugmalari chiqmaydi.
- Tuzatildi: Panel → Agent → Sozlamalar sahifasidagi "Saqlash" hech narsani saqlamay qo'ygan edi.

## Bosqichlarda oxirgi ishlar yana ko'rinadi, 2026-12-18
- Ishlab chiqarish → Smena: quyuvchi, qadoqlovchi, issiqxona va qopqoq yopuvchi o'z bosqichi ostida yozgan sonlarini ochiq holda ko'radi; omborchi qabul qilganlari ham 7 kun turadi ("Oxirgi ishlarim"). Omborchi sonni o'zgartirgan bo'lsa, eskisi chizilgan holda chiqadi.
- Ishlab chiqarish → Oxirgi ishlarim: tepada "Yozganlarim" — omborchi hali qabul qilmagan sonlar, shu yerning o'zida tuzatiladi.

## Yaya Agent ilovasi 1.0.1 (2): "Foydani olish", 2026-12-18
- Kassa bo'limida "Xarajat yozish" ostida "Foydani olish": agent o'z foydasini o'z kassasidan oladi. Bir tugma bilan barcha olinmagan foydani, "Bugungi foyda" bilan bugungisini yoki qo'lda yozilgan summani oladi; izoh va tarix bor. Internetsiz ham ishlaydi.
- Faqat agent kassasi kamayadi. Agentning kompaniyaga qarzi, do'konlar qarzi va kompaniya foyda-zarari o'zgarmaydi, tasdiq kerak emas.
- Chegara: olinmagan foydadan va kassadagi bo'sh puldan ko'p olib bo'lmaydi.
- Ilova hisobotida "Olingan foyda" va "Hali olinmagan foyda"; Kassa harakatlarida "Foyda olish" minus bilan.
- Panel: Agent → Hisobotlar → "Agent foydasi" (olingan, olinmagan, tarix, bekor qilish) va "Agent kassasi" (hamma harakat); Agentdan qaytarish va to'lov sahifasida ham ko'rinadi. Yangi ruxsat: "Foydani olish" (boshida yoqilgan).
- Yaya 2.0 ilovasida rahbar uchun Agent → "Agent kassasi" ekrani (telefonda keyingi APK bilan).

## Yaya Agent ilovasi 1.0.0 (1), 2026-12-18
- Yangi alohida ilova: "Yaya Agent" (`uz.yaya2.agent`), logotipi kompaniyaniki. Yaya 2.0 bilan bitta telefonda yonma-yon turadi. Brauzerda sinash: `/agent/`.
- Bo'limlar: Asosiy, Marshrut va tashrif, Do'konlar, Savdo, Kassa, Profil; yuklama, qaytarish, akt-sverka, narxlar, hisobot, sozlama (kirill / lotin, matn kattaligi, bo'limlar tartibi).
- Internetsiz ishlaydi: amallar telefonda saqlanadi, internet kelganda navbati bilan o'zi yuboriladi ("Sinxronlash" ekrani).
- Bildirishnomalar Google'siz: yuklama keldi, pul / xarajat / qaytarish qabul yoki rad qilindi.
- Amallar tarixidagi har bir yozuv bosilsa, o'sha sotuv, qaytarish, to'lov, buyurtma yoki tashrifning tafsilotlari ochiladi.
- Server: `/my/sync` (ilovaga kerakli hammasi bitta javobda) va `/my/notices`.

## Agent ilovasi oflayn ishlashi uchun server himoyasi, 2026-12-18
- Har bir amalning o'z raqami bor: internet uzilib qayta yuborilsa ham ikki marta yozilmaydi. Telefonda bekor qilingan amalning kechikkan nusxasi qabul qilinmaydi.
- Kech yetib kelgan amal o'z vaqti bilan yoziladi (3 kungacha), agent ko'rgan narx oraliq ichida bo'lsa saqlanadi.
- Qoidalar: docs/AGENT_ILOVA.md, "Internetsiz ishlash va sinxronlash".

## Marshrut sanasi, izohlar, do'kon rasmi va akt-sverkasi, 2026-12-18
- Tasdiqlangan buyurtma = tashrif: agent marshrutiga faqat tasdiqlangan buyurtma, faqat o'z yetkazish sanasida tushadi. Tasdiqlanmagan buyurtma tashrif emas va omborga qaytarishni to'smaydi; u shu do'konning keyingi tashrifi bilan yopiladi.
- Kassa topshirishda va do'kondan to'lovda izoh (majburiy emas). Izoh panelda (Agentdan qaytarish va to'lov, Amallar tarixi, do'kon akt-sverkasi) va kassir telefonida ko'rinadi.
- Agent o'zi yuborgan pul va xarajatni o'zi qabul qila olmaydi, kassir ruxsati bo'lsa ham.
- Do'kon rasmi: agent ilovadan, rahbar paneldan qo'yadi (kvadrat, 320×320).
- Agent o'z do'konining akt-sverkasini davr bo'yicha oladi: davr boshida, harakatlar, davr oxirida.
- Balanslar → Balanslarni o'rnatish do'konlar uchun ham ishlaydi (do'konning agentga qarzi); kompaniya balansiga kirmaydi.

## Agent do'kon qo'shadi va ma'lumotini o'zgartiradi, 2026-12-18
- Agent yangi do'kon qo'sha oladi (nomi va telefoni shart), o'z do'konining nomi, egasi, telefoni, manzili, joylashuvi va narxlarini o'zgartira oladi. Kodi, qarz limiti va boshlang'ich qarz faqat panelda. Telefon doim +998 bilan saqlanadi.
- Agent ruxsatlarida "Do'konlar" guruhi: to'rtta ruxsat, har agentga alohida; boshida hammasi yoqilgan.
- Statuslar testda mustahkamlandi: sotilmagan mahsulot omborga "Yangi", do'kondan qaytgan mahsulot har doim "Muddati o'tgan" bo'lib tushadi.

## Savat hisobi, 2026-12-18
- Har bir yuklamada va kompaniyaga qaytarishda savat soni majburiy (0 bo'lishi mumkin). Faqat savatning o'zini ham qaytarsa bo'ladi.
- Qabul bitta: agent yuklamani, omborchi qaytarishni mahsulot va savat bilan birga qabul qiladi yoki rad etadi. Omborchi qaytarishda son yozmaydi.
- Panel: Agent → Savatlar (jami, omborda, yo'lda, agentlarda; kirim, hisobdan chiqarish, harakatlar). Savat soni agentlar ro'yxatida, yuklama, yopilish va chekda ham bor.
- Savat narxsiz: summaga, qarzga, kassaga, kompaniya balansiga kirmaydi.
- Tuzatildi: yuklama yoki qaytarish "Ombor → qabul qilish"dan olinganda agent qarzi yozilmas edi. Endi u yerdan ham butun yuklama / qaytarish qabul qilinadi.

## Agentning o'z standart narxi, 2026-12-18
- Agent standart narxni o'zi uchun qo'ya oladi: u agentning hamma do'konlariga ishlaydi, o'z narxi qo'yilgan do'kon o'z narxida qoladi. Oraliqdan chiqib bo'lmaydi.
- Minimal va maksimal narx agentga ko'rinmaydi: ilovaga yuborilmaydi, oraliqdan tashqari narx sonlarsiz rad etiladi.
- Panel: Agentlar → "Narxlari" (agent standarti, amaldagi narx, o'zgarishlar tarixi). Do'kon narxlarida agent standarti "(agent)" bilan ko'rinadi.

## Agent xarajati va agentning o'z foydasi, 2026-12-17
- Agent xarajati (yoqilg'i va boshqa): agent yozadi, kassir qabul qiladi yoki rad etadi. Qabul qilingach agent kassasi va qarzi kamayadi, kompaniya xarajatiga yoziladi. Panel: "Agentdan qaytarish va to'lov" va Hisobotlar → "Agent xarajatlari".
- Tranzaksiya turlarida "Agent ilovasida" belgisi; agent ruxsatlarida "Xarajat yozish".
- Agent ilovasi uchun server: bugungi ko'rsatkichlar va foyda (do'kon, mahsulot, kun bo'yicha).

## Agent bilan hisob 1-narxda, do'kon narxlari, 2026-12-17
- Yuklama agent qabul qilganda kompaniyaning 1-narxdagi sotuvi bo'ladi, omborga qaytarish uni kamaytiradi. Kompaniya foydasi = 1-narx − tannarx. Agentning do'konlarga sotuvi foyda-zarar, Bosh panel va qoldiq qiymatiga kirmaydi.
- Agent balansi (akt-sverka): yuklama, qaytarish, naqd topshirish, do'konning karta / bank to'lovi; 1-narx o'zgarishlari ostida alohida jadvalda. Agentlar ro'yxatida qarz ustuni.
- 1-narx agent mashinasida yoki yo'lda mahsulot turganda o'zgarmaydi. 1-narxi yo'q mahsulot agentga yuklanmaydi.
- Har do'konga o'z narxi (minimal va maksimal oraliqda), standart narxlarni bir tugma bilan qo'yish, o'zgarishlar tarixi. Sotuv, qaytarish va yozilgan buyurtmalar summasi hozirgi narxda.
- Hisobotlar: "Kompaniya → agent (1-narx)" va "Agent → do'kon" (agent foydasi).
- Agent mashinasiga mahsulot ombor hujjatlari orqali ko'chirilmaydi, faqat yuklama orqali.

## Agent buyurtmalari: desktop ilova va Band qoldiq, 2026-12-17
- Desktop ilova (va keyingi APK): Agent → Tasdiqlash — do'konlar bo'yicha miqdor, yetishmovchilik, birma-bir yoki hammasini tasdiqlash. "Bugun"da tasdiqlanishi kerak bo'lgan buyurtmalar soni.
- Yuklama: buyurtma miqdori tasdiqlangan buyurtmalardan o'zi olinadi, qo'lda faqat zaxira. Yakunlanmagan tashriflar ko'rinadi.
- Qoldiqlar (panel va ilova): Yangi / Band / Muddati o'tgan. Band mahsulot oddiy sotuvda sotilmaydi.
- Tashrifda hech narsa bo'lmasa ham ogohlantirish tasdiqlangach yakunlanadi; bekor bo'lgan tashrif qaytarish limitiga ta'sir qilmaydi.
- Buyurtma tavsiyasi kutishga olindi (o'chiq, sozlamada ko'rinmaydi).

## Agent ilovasi: server qismi, 2026-12-17
- Buyurtmalarni tasdiqlash: omborchi yoki rahbar tasdiqlagan buyurtma mahsuloti omborda Band bo'ladi, uni kassa, zaxira va boshqa buyurtma ololmaydi. Yetmaganlari kutishda qoladi, har mahsulotdan qancha yetishmayotgani hisoblanadi. Yuklamaga faqat tasdiqlangan buyurtmalar tushadi.
- Tashrif: keyingi buyurtmasiz yakunlanmaydi ham, bekor qilinmaydi ham. Qaytarish limiti faqat oxirgi tashrifdagi sotuv. Bekor qilingan tashrifning band moli mashinada bo'shaydi.
- Marshrutdan tashqari sotuv, qaytarish va to'lov. Sotuv faqat band bo'lmagan moldan.
- Buyurtma sanasi standart kundan oldin bo'lmaydi; keyinroqqa faqat ruxsati bor agent o'tkazadi. O'zgartirish muddati standarti 22:00.
- Har agentga alohida ruxsatlar; tashrif, sotuv, qaytarish va to'lovni bekor qilish.
- Omborga qisman qaytarish; bugungi tashriflar yopilmaguncha qaytarib bo'lmaydi.
- Borilmagan do'konlar hisoboti.
- Hali yo'q: telefondagi sahifalar.

### Panel sahifalari
- Agent → Buyurtmalarni tasdiqlash: mahsulotlar bo'yicha yetishmovchilik, do'konlar bo'yicha miqdorni o'zgartirish, yetmagani qizil, birma-bir yoki yetadiganlarining hammasini tasdiqlash, tasdiqni olish. Omborchi va rahbar uchun.
- Agent → Agent ruxsatlari: har agentga 11 ta ruxsat, qaytarish va qarz limiti.
- Agent → Amallar tarixi: tashrif, sotuv, qaytarish, to'lov va buyurtmalar, sababi bilan bekor qilish.
- Agent → Borilmagan do'konlar: 3, 5, 7 yoki istalgan kun. Hali borilmagan do'kon qo'shilgan kunidan hisoblanadi.
- Agentga sotuv: buyurtma miqdori tasdiqlangan buyurtmalardan olinadi, qo'lda faqat zaxira yoziladi. Qaytarishda yakunlanmagan tashriflar va band mahsulot ko'rinadi.

## Quyilmaydigan mahsulot (Bochkaga) uchun partiya, 2026-12-17
- Tex kartasida Quyish / Qadoqlash bo'lmagan tayyor mahsulotni texnolog yakunlaganda partiya o'zi ochiladi: keyingi bosqich sonini yozadi, omborchi qabul qiladi. Qabulgacha u sotilmaydi, Qoldiqlarda "ochiq partiyada" deb turadi.
- Miqdor noto'g'ri yozilgan bo'lsa, qabulda tuzatiladi: umumiy tannarx o'zgarmaydi, 1 kg tannarxi qayta hisoblanadi.
- Bunday partiya alohida bekor qilinmaydi, texnologning ishi bekor qilinsa, u bilan birga bekor bo'ladi.
- Oldin tayyorlanib, Ishlab chiqarishda qolib ketgan shunday mahsulotlarga bir marta partiya ochiladi.

## Qoldiqlar: qidiruv va bosqichga qaytib qolgan mahsulot, 2026-12-17
- Ombor → Qoldiqlar: mahsulot nomi bo'yicha qidiruv; qator soni va qiymat topilganlarga qarab hisoblanadi.
- Umumiy qoldiqda "Joy" ustuni faqat mahsulot boshqa joyda (agent mashinasi, bosqich) bo'lsa chiqadi.
- Omborlar birlashtirilishidan oldin bosqichdan qilingan sotuv yoki hisobdan chiqarish bekor qilinsa, mahsulot bosqichga emas, umumiy qoldiqqa qaytadi.

## Kontragentlarni birlashtirish, 2026-12-17
- Kontragent kartasida "Birlashtirish": bitta odamning ikkita kartasi bitta bo'ladi. Savdo, qaytarish, to'lov va balans yozuvlari ko'chadi, balans ikkalasining yig'indisi. Avval natija ko'rsatiladi, oldidan zaxira nusxa olinadi. Keyingi narx qaysi kartadan olinishi tanlanadi.
- Ikkalasi ham xonadon, ta'minotchi yoki xodim bo'lsa, birlashtirilmaydi.

## Quyish / qadoqlash limitlari: har bir mahsulotga alohida, 2026-12-16
- Umumiy limit (nettodan −10 / +20 gr) bekor qilindi. Ishlab chiqarish → "Quyish / qadoqlash limitlari": har bir mahsulotning minimal va maksimal vazni (gr). Mahsulotlar boshida eski limitdagi vaznlarni oladi.
- "Baribir saqlash" yana rahbar tasdig'iga boradi: Tasdiqlash sahifasida tasdiqlanmaguncha omborchi partiyani qabul qila olmaydi. Rad etilsa, quygan xodim sonini tuzatadi. Tasdiqlash huquqi bor odam o'zi qabul qilsa, alohida tasdiq kerak emas.

## Omborlarsiz bitta umumiy qoldiq (panelda yoqilguncha o'chiq), 2026-12-16
- Ombor → Omborlar → "Omborlarni olib tashlash": hamma omborlardagi qoldiq bittaga qo'shiladi, miqdor va tannarx o'zgarmaydi, oldin zaxira nusxa olinadi. Ortga qaytarilmaydi. Keyin ombor tanlash, ko'chirish va ombor mas'ullari yo'q; xarid, hisobdan chiqarish, savdo va ishlab chiqarish umumiy qoldiqdan ishlaydi.
- Inventarizatsiya: "To'liq" yoki "Qisman" (mahsulot turlari bo'yicha). Sanalmagan mahsulot o'zgarmaydi yoki 0 bo'ladi — sanayotgan odam tanlaydi. Ochiq partiyalarga ketgan idish va quyma kamomad bo'lib chiqmaydi.
- Yangi ruxsat 4.13 "Umumiy qoldiqni ko'rish": usiz xodim sanaydi va hisobdan chiqaradi, lekin miqdorni ko'rmaydi.
- "Kirimi kiritilmagan" ro'yxati: ishlatilgan yoki sotilgan, lekin kirimi yozilmagani uchun minusda turgan mahsulotlar.
- "Ombor — harakat" hisoboti: minusni yopgan kirim endi ikki marta (kirim va chiqim bo'lib) sanalmaydi.

## Texnologdagi quymani inventarizatsiya qilish, 2026-12-16
- Inventarizatsiyada joylar ro'yxatiga "Ishlab chiqarish" qo'shildi: texnologdagi haqiqiy quyma shu yerda sanaladi va quyuvchiga darhol ko'rinadi. Xarid va ko'chirishda bu joy chiqmaydi.

## Android ilova 2.13.0 (25): Partiya ekranlari, 2026-12-16
- Telefon ilovasiga Partiya ekranlari kiradi. Yangi tartib panelda yoqilguncha ish jarayoni o'zgarmaydi; yoqishdan oldin hamma telefonga shu APK o'rnatilishi kerak.
- 09.12 dagi bir martalik tozalash faqat aynan o'sha 1 va −1 donaga tegadi, keyin kelgan mahsulotga tegmaydi.

## "Partiya" kartasi: ilova va panel ekranlari (hali o'chiq), 2026-12-16
- Ilova: Quyish / Qadoqlash oynasi o'zgarmadi (Boshlash → Yakunlash), faqat "Quyma tugadi" belgisi qo'shildi. Issiqxona, Sovuqxona, Qopqoq yopish: ko'rsatilgan son tasdiqlanadi yoki boshqasi yoziladi, Kamchilik maydoni yo'q. Omborchi: barcha bosqich sonlari, farqlarni hal qilish va qabul.
- "Yozganlarim": xodim o'z sonini omborchi qabul qilguncha tuzatadi. "Oxirgi qabul qilinganlar": omborchi qabuldan keyin 3 kun ichida tuzatadi.
- Panel: Ishlab chiqarish → Partiyalar — ro'yxat, har bir partiya tarixi, ish tartibini almashtirish, bosqichlardagi qoldiqlarni tanlab o'chirish.
- "Bugun" va reja hisoboti partiyalardan oladi. Faqat Issiqxona / Sovuqxona ruxsati bor xodimga ham Ishlab chiqarish bo'limi ochiladi.

## "Partiya" kartasi: server qismi (hali o'chiq), 2026-12-16
- Quyma bilan qabul qilingan tayyor mahsulot orasida qoldiq turmaydi: Quyish / Qadoqlash karta ochadi, keyingi bosqichlar unga faqat o'z sonini yozadi. Qoldiq, tannarx va ish haqi omborchi qabul qilganda bir yo'la yoziladi.
- Farq qabuldan oldin hal qilinadi: son tuzatiladi yoki zarar (kompaniya / xodim / tannarxga). Kam son yozilsa "Qolgani keyin" (karta bo'linadi) yoki "Shu bo'ldi" so'raladi. "Quyma tugadi" qolgan quymani partiya tannarxiga qo'shadi (quyilganining 10% igacha).
- Ochiq kartalardagi quyma va idish band hisoblanadi. Kirimi kiritilmagan narsa ishni to'xtatmaydi, keyin haqiqiy tannarxi o'tadi.
- Qabuldan keyin omborchi tuzatishi mumkin (sabab bilan, tarixi qoladi); sotilib ketgan qismi farqi "Tannarx farqi"ga tushadi.
- Sozlama yoqilmaguncha hozirgi tartib o'zgarmaydi; yoqish uchun bosqichlar bo'sh bo'lishi shart.

## Bosqichlardagi muzlagan qoldiqlarni tozalash, 2026-12-16
- Ichki (faqat admin, API): ishlab chiqarish bosqichlarida turgan qoldiqlar ro'yxati va tanlanganlarini xarajatsiz nolga tushirish (hujjat MQ; Foyda-zararga yozilmaydi). Oldin bazaning zaxira nusxasi olinadi. Tayyor mahsulot ombori va Vozvrat omboriga tegmaydi.

## Kassa tayyor mahsulotni bosqichdan sotmaydi, 2026-12-14
- 5.7 "Boshqa omborlardagi mahsulotni sotish" bilan ham **tayyor mahsulot** ishlab chiqarish bosqichlaridan (Quyish, Issiqxona, Sovuqxona, Qopqoq yopish...) olinmaydi — faqat omborlardan (Tayyor mahsulot ombori va boshqa omborlar). Kassadagi qoldiqqa ham bosqichdagisi qo'shilmaydi.
- Omborlarda yetmasa — 5.7 siz holdagidek o'z omboridan (Tayyor mahsulot ombori) sotiladi. Bosqichdagi mahsulot bosqich xodimi keyingi joyga o'tkazmaguncha joyida qoladi, ularning sanog'i buzilmaydi.
- Yarim tayyor va qayta ishlangan mahsulot avvalgidek istalgan ombor yoki bosqichdan sotiladi.

## Kassa: pul to'lov usuli bo'yicha tekshiriladi, manfiyga ruxsat sozlamasi, 2026-12-10
- "Yetarli pul yo'q" tekshiruvi endi kassaning umumiy qoldig'iga emas, **tanlangan to'lov usulining** qoldig'iga qaraydi (chiqim, kassadan kassaga, ta'minotchi / xodimga to'lov, xarid, savdodan qaytarish, bekor qilish). Masalan "Harajat"da 1 211 000 bo'lsa, boshqa usul minusda bo'lsa ham undan to'lash mumkin; aksincha, boshqa usuldagi pul yetmagan usulni yopmaydi. Xabarda usul nomi va qoldig'i yoziladi.
- Moliya → Kassa → Kassalar → Tahrirlash: har kassa uchun **"Manfiyga tushishi mumkin"** (boshida o'chiq). Yoqilsa, pul yetmasa ham to'lov qilinadi; ro'yxatda "manfiyga ruxsat" belgisi turadi. Agent kassalariga tegishli emas.

## Bosqichda qolib ketgan qoldiqlar tozalandi, 2026-12-09
- Bir martalik: Issiqxonadagi "Qatiq 5%" 1 dona va Sovuqxonadagi "Smetana 25%" −1 dona xarajatsiz nolga tushirildi — Foyda-zararga va boshqa hisob-kitoblarga hech narsa yozilmaydi (hujjat MQ — "Qoldiqni xarajatsiz tozalash").
- Ichki: musbat qoldiqni ham xarajatsiz tozalash imkoni (o'z partiyalari bilan chiqadi).

## Kontragent profili, Kassa filtrlari, "Kim bajardi", 2026-12-09
- Kontragentlar → kontragentni ochganda yangi **profil**: chapda ism, bo'limlari, balans, birinchi / oxirgi harakat, telefon, manzil, Tahrirlash / Joylashuv; o'ngda bo'limlar, hammasida bir xil sana oralig'i (30 kun / 90 kun / 1 yil / Hammasi):
  - **Dashboard**: har bo'lim (mijoz, ta'minotchi, xonadon) uchun oxirgi xarid / topshirish necha kun oldin, 90 kun ichida soni va summasi, davrdagi sotuv / qaytarish (xonadonda sut kg), o'rtacha; davrda kirim / chiqim, davr boshi va oxiridagi balans; 12 oylik grafik (savdo, kirim, chiqim).
  - **Oldi-berdi hisoboti** (akt-sverka): davr boshidagi balans, Vaqt | Amal | Izoh | Kim bajardi | Debit | Kredit | Balans, davr jami va oxirgi balans; mahsulotli qator bosilsa mahsulot, miqdor, narx, summa ochiladi. "Hisob faktura" yo'q — amal nomi Sotuv S-12, To'lov, Sut qabuli va h.k. Bekor qilingan hujjat (va uning qaytarilishi) ko'rsatilmaydi.
  - **Savdo tarixi**: sotuv / qaytarish (ta'minotchida xarid / qaytarish, xonadonda sut qabuli), har biri ochilib mahsulotlari ko'rinadi; kassadagi sotuvda to'langan / qarzga qismi.
  - **Mahsulotlar savdosi**: mahsulot bo'yicha miqdor, qaytgan, sof miqdor, o'rtacha narx, summa.
  - **To'lovlar**: kassa orqali o'tgan pul — Kirim / Chiqim, to'lov turi, usuli, kassa, kim bajardi, izoh, jami.
  - **Oylik va hisoblar** (xodimda), **Kim sifatida** (bo'limlari va qo'shish).
  - Har ro'yxat "⬇ Excel (CSV)" bilan yuklab olinadi.
- Moliya → Kassa: **qidiruv** (hujjat, kontragent, izoh, summa, kim) va filtrlar — Kontragent, Kim sifatida, To'lov turi (hamma turlar: oddiy savdo, xonadonga to'lov...), To'lov usuli, Kim bajardi; "✕ Filtrlarni tozalash"; ro'yxat tepasida soni, Kirim, Chiqim, Farq (bekor qilinganlarsiz).
- Kassa: har harakatda **Kim bajardi** — login emas, xodim ismi (ro'yxatda ustun, tranzaksiya oynasida Kim bajardi / Qabul qildi / Kim bekor qildi, tasdiq kutayotganlarda Kim kiritdi).

## Bildirishnomalar: manfiy qoldiq faqat belgilangan xodimlarga, 2026-12-09
- Omborlarda / bosqichlarda manfiy qoldiq bildirishnomasi endi hech kimga avtomatik bormaydi (ombor mas'uliga ham, monoblokka ham, rahbarga ham).
- Admin → Ombor → **Bildirishnomalar** (Ombor boshqaruvi ruxsati): har mahsulot turi (Asosiy xomashyo, Xomashyo, Yarim tayyor, Idish / tara, Etiketka, Tayyor mahsulot, Qayta ishlangan, Boshqa) uchun bildirishnoma kimga borishini belgilash — "+ xodim qo'shish", ✕ bilan olib tashlash. Belgilanganlar uni ilovada (va monoblokda o'z nomi bilan kirganda) ko'radi.
- Barcha ogohlantirishlar avvalgidek Ombor → Ogohlantirishlar ro'yxatida turadi; ombordagi "Manfiyga tushganda ogohlantirish" belgisi ham avvalgidek. "Kam qoldiq" keyinroq shu oynaga qo'shiladi.

## Quyma ombordan olinadi (oldingi bosqichda yo'q bo'lsa), Mayizli tvorog minusi tozalandi, 2026-12-09
- Quyish / Qadoqlash: tex karta bo'yicha oldingi bosqichda bu quyma umuman yo'q bo'lsa (u yerdan hech narsa o'tmagan), quyma omborda bori bo'lsa o'sha ombordan olinadi: avval yetarli bo'lgan ombordan, bo'lmasa eng ko'p turganidan (o'sha ombor minusga tushadi). Bosqich minusga tushmaydi. Tayyor mahsulot ombori ham manba ("Omborda qoldirish" bilan qoldirilgan yoki o'sha yerga sotib olingan quyma). Hech qayerda yo'q bo'lsa — avvalgidek oldingi bosqich minusga.
- Bir martalik: bosqichdagi "Mayizli tvorog KG" minus qoldig'i xarajatsiz nolga tushirildi (Foyda-zararga hech narsa yozilmaydi; undan qadoqlangan mahsulot tannarxi o'zgarmaydi). Hujjat turi "MQ — Minus qoldiqni tozalash".

## Android ilova 2.12.0 (24): inventarizatsiya ombor va holat bo'yicha, Omborda qoldirish, Kassadan kassaga, 2026-12-09
- Telefon ilovasiga 2026-12-07 – 12-09 dagi ilova o'zgarishlari kiradi: Tuzatish kartasi, tex karta ✕, Bugun → to'g'ridan-to'g'ri boshlash, "+ Qo'shish", qayta ishlash jami, summalar guruhlanadi; inventarizatsiyada ombor tanlash va har holat (Yangi / Yuvilgan / Muddati o'tgan) alohida qator; quyish oynasida "Omborda qoldirish" va sariq "Bosqichda"; Moliya → "⇄ Kassadan kassaga".

## Omborda qoldirish (qadoqlash), kassadan kassaga (o'z kassasidan), 2026-12-09
- **Qadoqlash / Quyish → "Omborda qoldirish"** (yangi ruxsat 3.15): bosqichda kutayotgan kg quymaning bir qismini idishga quymay, kg holida Tayyor mahsulot omboriga o'tkazish (tannarxi bilan; sotuvga tayyor — Oddiy savdoda sotiladi). Quyish oynasida quyma ostida maydon va "Qolganini" tugmasi; "Qoladi" shu miqdorni ham ayiradi. Faqat qadoqlash qilinmasa — tugma "Omborga o'tkazish". Bosqichdagidan ko'p qoldirib bo'lmaydi. Hujjat turi "OQ".
- **Kassadan kassaga o'tkazma (o'z kassasidan)** (yangi ruxsat 7.13): o'zi mas'ul kassadan istalgan boshqa kassaga (Moliya → "⇄ Kassadan kassaga"). Boshqa kassalarning faqat nomi ko'rinadi, qoldig'i emas. Qisman mas'ul uchun kassada "Boshqa kassaga o'tkazma" amali belgilangan bo'lishi kerak. Ruxsatsiz mas'ul avvalgidek faqat Asosiy kassaga topshiradi.
- Quyish oynasi: "Bosqichda: X kg" sariq rangda, kattaroq va qalin.

## Ombor turlari olib tashlandi: hujjatga bitta ombor, holat bo'yicha inventarizatsiya, Ko'chirish, 2026-12-09
- **Ombor turlari** bo'limi va "mahsulotning standart ombori" tushunchasi olib tashlandi: istalgan mahsulot istalgan omborda turishi mumkin. Hozirgi qoldiqlar o'z joyida qoldi; hech narsa ko'chirilmadi; balanslar va ishbay haqi o'zgarmadi. Mahsulot turi o'zgartirilsa qoldig'i ko'chmaydi.
- **Xarid / Ta'minotchiga qaytarish / Boshlang'ich qoldiq / Inventarizatsiya**: bitta hujjat — bitta ombor (avtomatik "turiga qarab" yo'q). Xarid oddiy omborga yoki Tayyor mahsulot omboriga (bosqich va Vozvrat emas).
- **Inventarizatsiya holat bo'yicha**: har qatorda holat — idish va etiketka Yangi / Yuvilgan, tayyor mahsulot Yangi / Muddati o'tgan (Tayyor mahsulot omborida faqat Yangi, Vozvrat omborida faqat Muddati o'tgan). Har holat o'z qoldig'i bilan solishtiriladi (masalan Idish 5%: yangi 50, yuvilgan 20). Ortiqcha chiqsa shu holatda kiradi. Sanaladigan joylar: omborlar, Tayyor mahsulot va Vozvrat ombori (ishlab chiqarish bosqichlari emas).
- **Ko'chirish** (admin panel, Qoldiqlar → "+ Ko'chirish", Ombor boshqaruvi ruxsati): ombordan omborga darhol, tannarx va holat o'zgarmaydi. Bosqichlarga ko'chirilmaydi. Muddati o'tgan mahsulot Tayyor mahsulot omboriga, tayyor mahsulot Vozvrat omboriga (va undan) ko'chirilmaydi — inventarizatsiyada ham.
- Avtomatik joylar "mahsulot hozir qayerda bo'lsa" qoidasiga o'tdi: tayyor mahsulot — Tayyor mahsulot ombori (savdo, yuklama, toza qaytarish avvalgidek), sut — Sut ombori; xomashyo / idish / etiketka ishlab chiqarishda **qaysi omborda yetarli bo'lsa o'shandan** (avval ishchining omborlari), aks holda eng ko'p turgan joydan.
- Omborlar → yangi sozlamalar: **"Yuvilgan idish / etiketka qaysi omborga kiradi"** (Oxliq, Qayta ishlash, Idishsiz hisobdan chiqarish) va **"Qayta ishlangan mahsulot qaysi omborga kiradi"** (omborda hali yo'q bo'lsa). Avvalgi Ombor turlaridagi omborlar boshlang'ich qiymat bo'lib o'tdi.
- Mahsulotlar ro'yxatidan "Ombori" ustuni va filtri olib tashlandi.
- Mobil ilova (APK kerak): inventarizatsiyada ombor tanlash (bir nechta bo'lsa) va har holat alohida qatorda. Eski ilova omborchida bitta ombor bo'lsa o'shani sanaydi.

## Yarim tayyor ombordan quyish, 2026-12-09
- Quyish / Qadoqlash: yarim tayyor mahsulot (quyma, masalan sotib olingan Tvorog KG) oldingi bosqichda yetarli bo'lmasa, uning omboridan (Ombor turlari → Yarim tayyor) yoki ishchi mas'ul bo'lgan omborda yetarli bo'lsa o'sha yerdan olinadi — oldingi bosqich minusga tushmaydi. Hech qayerda yetarli bo'lmasa, avvalgidek oldingi bosqichdan (minusga).

## Ishlab chiqarish tuzatishlari, kassa, chek tahriri, 2026-12-09
- Texnolog: tavsiya etilgan xomashyo qatorini ✕ bilan olib tashlash (↺ Qaytarish), o'rniga qidiruvdan boshqasini qo'shish; olib tashlangani sarflanmaydi.
- Bugun → Boshlash / Ochish (Qopqoq yopish, Issiqxona, Sovuqxona, Qadoqlash, Tayyor mahsulot) to'g'ridan-to'g'ri miqdor oynasini ochadi.
- Quyish / Qadoqlash kartasi: kutayotgani yo'q mahsulotlar "+ Qo'shish (N)" ortida.
- Bildirishnomalar: minus qoldiq — faqat o'sha ombor mas'uliga; tasdiq so'rovlari (limit, kamomad) — faqat rahbarga.
- Yaroqsiz qayta ishlash: chiqadigan quyma bo'yicha bitta "Jami" kg maydoni pastda; idish va etiketka bitta maydon, bitta yo'qotish sababi.
- Kassa: Kirim / Chiqim va mijozdan pul olishda birinchi bo'lib Asosiy kassa tanlangan (Savdo sozlamalari → "Kirim va to'lovlar kassasi"da o'zgartiriladi); Oddiy savdo pullari avvalgidek seh kassasiga.
- Chek tahriri: chek o'z mijozini saqlaydi — faqat sotuvchi o'zi tanlasa / ✕ bosilsa o'zgaradi (avval boshqa mijozga o'tib qolishi mumkin edi); tahrir satrida mijoz ko'rinadi.
- Summa maydonlari yozilayotganda 5 000 000 ko'rinishida (Kirim / Chiqim, savdo to'lovi, narx).
- Tuzatish: tugagan quyish / qadoqlash topshirig'i yoki bosqich amali (qopqoq, issiqxona, sovuqxona, tayyor) soni noto'g'ri yozilgan bo'lsa — topshiriq oynasida "Tuzatish". Kam bo'lsa ortiqchasi turgan joyidan olinadi (bosqich amalida — oldingi bosqichga qaytadi), idish / etiketka omborga qaytadi, ishbay haqi qaytariladi, quymasi Foyda-zararda "Ishlab chiqarish tuzatishi"ga; ko'p bo'lsa — teskari. Muallif yoki rahbar (3.13). Hujjat turi "IT".

## Desktop: yangi versiya o'zi yangilanadi, 2026-12-07
- Desktop (Yaya.exe) sahifani qurilmada saqlab ochadi; server 2.5 soniyada javob bermasa eski sahifa ochilib, saqlangan nusxa yangilanmay qolardi — shu sabab yangiliklar ko'rinmasdi. Endi serverning javobi kechiksa ham saqlangan nusxa yangilanadi.
- Ilova har 3 daqiqada (va oyna qayta ochilganda) serverdagi versiyani tekshiradi: yangisi bo'lsa tepada "Yaya'ning yangi versiyasi tayyor — Yangilash" chiqadi (kirish / ismlar oynasida o'zi yangilanadi).

## Quyish: tanlangan quyma, sarf qo'lda, "Qoladi", yuvilgan idish = etiketka; savdoda narxni o'zgartirish (min / max), 2026-12-07
- **Bugun → Boshlash** (quyuvchi): endi faqat o'sha bosqich va o'sha quymaning mahsulotlari ochiladi (tex kartada shu quyma tanlanganlar), masalan 5% → Qatiq 1L, Qatiq 5%, ... "← Barcha ishlar" bilan hammasi.
- **Quyish oynasi**: sarflangan quyma maydoni bo'sh turadi (bosqichdagi qoldiq avtomatik yozilmaydi); dona kiritilganda xira tavsiya chiqadi, quyuvchi o'zi yozadi (yozilmaguncha Boshlash yopiq). Yozilganda "Bosqichda: 496 kg  Qoladi: 476".
- **Yuvilgan idish va etiketka** birga: birida "⇄ Yuvilgan" bosilsa yoki soni o'zgartirilsa, ikkinchisi ham o'sha songa o'zgaradi (✕ ham ikkalasini yopadi).
- **Narx turi → "Sotuvchi narxni o'zgartira oladi (Oddiy savdo)"**: belgilansa har mahsulotga Min / Max ustunlari chiqadi. Shu narx turidagi mijozga sotganda / qaytarganda savatdagi narx (✎) bosilib o'zgartiriladi — Min / Max oralig'ida, bo'sh qolsa cheklovsiz. Server ham tekshiradi; mijoz almashsa o'zgartirilgan narx qaytadi. "Boshqa narx turi bilan to'ldirish" Min / Max'ni ham ko'chiradi.

## Ombor turlari: "Yarim tayyor" ham ombor oladi, 2026-12-07
- Admin → Ombor → Ombor turlari: endi "Yarim tayyor (quyma)" mahsulot turini ham biror ombor turiga biriktirish mumkin. Shunda masalan "Mayizli tvorog KG" o'z omboriga ega bo'ladi: boshlang'ich qoldiq, qaytarish shu yerga tushadi, Oddiy savdoda qoldig'i bo'lmasa ham ko'rinadi.
- Biriktirilganda mavjud yarim tayyor qoldiqlar avtomatik ko'chirilmaydi (separatordan chiqqan qaymoq xomashyo omborida, bosqichdagilar bosqichda qoladi) — ishlab chiqarish avvalgidek.

## Desktop savdo: miqdorga sakrash, chekni oldindan chiqarish, tahrirlash, balans ruxsati, internetsiz qidiruv, 2026-12-06
- **Mahsulot tanlash** (keng ekran / monoblok): chapdan mahsulot bosilsa savatda o'sha qatorga o'tadi, qator belgilanadi va miqdor maydoni tanlangan holda ochiladi (yashikli mahsulotda "Dona"); yozilgan son eskisini almashtiradi, keyingi mahsulot tanlansa avvalgisi saqlanadi. Telefonda avvalgidek +1.
- **5.8 "Oddiy savdoda mijoz balansini ko'rish"** (yangi ruxsat, hozircha savdo ruxsati bor hammaga yoqilgan): o'chirilsa sotuvchi mijozga sotadi, qaytaradi, Kirim oladi, lekin qarz / balansni hech qayerda ko'rmaydi (server javobidan ham olib tashlanadi). Chop etilgan chekda balans qoladi.
- **Internetsiz qidiruv**: mijozlar va mahsulotlar (har narx turidagi narxi bilan) qurilmada saqlanadi; internet bo'lmasa qidiruv shu ro'yxatdan ishlaydi.
- **🖨 Chek chiqarish** savat tepasida: Sotish / Qaytarishdan oldin savatdagi chekni chiqaradi ("Dastlabki chek", hech narsa saqlanmaydi). Admin → Savdo sozlamalari: "Sotishdan keyin chek avtomatik chiqsin" va "Qaytarishdan keyin ..." — o'chirilsa yakunda chek o'zi chiqmaydi.
- **5.9 Tahrirlash** (yangi ruxsat — o'z chekini; 5.5 bilan hammaning chekini): Savdolar → chek → Tahrirlash savdo oynasini o'sha mahsulot, miqdor va mijoz bilan ochadi ("✎ S-4 tahrirlanmoqda"). Yakunlanganda bitta qadamda eski chek bekor bo'ladi (ombor, kassa, mijoz balansi qaytariladi), yangisi yoziladi; to'lov qaytadan kiritiladi, kassa minusga tushmasligi tekshiriladi. Eski mahsulotlar eski narxida, yangi qo'shilgani joriy narxda. Chekda "S-4 o'rniga (tahrirlangan)", eskisida "Tahrirlandi → S-5". Internet kerak.

## Android ilova 2.11.0 (23): xonadon tarixida sotuvlar; Profilda monoblok PIN yo'q, 2026-12-06
- **Balanslar → Xonadonlar → xonadon** (buxgalter, 7.8): xonadon bizdan mahsulot ham olsa (kontragent kartasida "Mijoz"), uning sotuv va qaytarishlari to'lovlar bilan bir ro'yxatda:
  "Mahsulot sotildi S-4" — har mahsulot (miqdor × narx = summa), "Hisobdan" (qarzga) yoki "To'landi: Naqd / Karta", kim va qachon, bekor qilingani chizilgan.
  Qarzga sotuv to'lov kabi — biz xonadonga qarz summani kamaytiradi; to'liq to'langan sotuv tarixda ko'rinadi, balansni o'zgartirmaydi.
  Tepada umumiy balans va alohida: "Sut bo'yicha ... · Mahsulot bo'yicha ...". Har qatordan keyingi qoldiq ham umumiy.
- **Profil**: "Monoblok uchun PIN" olib tashlandi (PIN monoblokning o'zida yoki admin tomonidan qo'yiladi).
- APK ikonkasi avvalgidek — paneldagi Yaya logosi (yig'ishda paneldan olinadi).
- Bu APK'ga avvalgi barcha mobil o'zgarishlar ham kiradi: Balanslar va Kirim-chiqim, Hisobdan chiqarish ekrani, Yaroqsizga o'tkazish, internetsiz navbat (⏳ belgisi), xodim belgilari, savdo oynasi sozlamalari va boshqalar.

## Idish / xomashyoni ham sotish ("Sotuvda mavjud"), 2026-12-06
- Admin panel → Ombor → Mahsulotlar: turi **Idish / tara**, **Xomashyo**, Asosiy xomashyo, Etiketka yoki Boshqa bo'lgan mahsulot kartasida **"Sotuvda mavjud"** belgisi (masalan Bo'sh paqir 4 kg, 8 kg). Ro'yxatda "sotuvda" belgisi bilan ko'rinadi.
- Belgilansa, mahsulot **Savdo → Narx turlari → Narxlash** ro'yxatiga tushadi; u yerda narx qo'yib "Sotuvda mavjud"ni yoqsangiz — Oddiy sotuvda, agentga yuklamada, do'konga sotuvda va qaytarishlarda chiqadi (o'z omboridan, masalan Idish omboridan olinadi va qaytariladi).
- Tayyor, yarim tayyor va qayta ishlangan mahsulotlar avvalgidek o'zi sotuvda.

## Narxlash: boshqa narx turi bilan to'ldirish, 2026-12-06
- Admin panel → Savdo → Narx turi (yangi yoki mavjud): "Mahsulotlar" tepasida **"Boshqa narx turi bilan to'ldirish"** ro'yxati. Tanlangan narx turining narxlari va "Sotuvda mavjud" belgilari maydonlarga qo'yiladi (unda narxi yo'q mahsulotlar o'zgarmaydi); keraklisini o'zgartirib **Saqlash** bosiladi.

## Sut FIFO bo'yicha; Yaroqsizga o'tkazish qisman mas'ul joylardan ham, 2026-12-06
- Texnolog smenasi: sut har doim Sut omboridan **FIFO** bo'yicha (eng eski tannarxdan) olinadi; yetmasa va omborda manfiyga ruxsat bo'lsa, manfiyga tushadi. Smenani yopishda tanlangan sut yig'ish smenalari endi faqat **"Qabul qilingan sut"** hisob-kitobi uchun — tannarxga ta'sir qilmaydi. Inventarizatsiya buni o'zgartirmaydi.
- Yaroqsizga o'tkazish: omborchi endi nafaqat Tayyor mahsulot omboridan, balki qisman mas'ul bo'lgan omborlar va saqlash bosqichlaridan (masalan Sovuqxona) ham o'tkaza oladi ("Boshqa joyga o'tkazma" yoki bosqichda "Keyingi bosqichga o'tkazish" / "Oxliqqa berish" ruxsati bilan). Qisman joyda qoldiq ko'rsatilmaydi; yangi tayyor mahsuloti yo'q joy ro'yxatda chiqmaydi. Vozvrat omboridan — hech qachon.
- (Hisobdan chiqarish va Oxliq qisman joylardan avvaldan ishlardi; Sovuqxonadan hisobdan chiqarilgan / Oxliqqa berilgan mahsulot Qopqoq yopishga kelmaydi — bu ham avvaldan shunday.)

## Internetsiz ishlash: barcha kundalik amallar navbatga tushadi, 2026-12-06
- Internet yo'qligida endi bular ham to'xtamaydi — qurilma xotirasida navbatga tushadi va internet chiqqanda o'zi serverga yuboriladi:
  - Ishlab chiqarish: topshiriqni **Boshlash**, topshiriqni **Yakunlash**, Issiqxona / Sovuqxona / Qopqoq bosqichiga o'tkazish, Sotuvga o'tkazish;
  - Qayta ishlash: boshlash va yakunlash; Oxliq; agentga Yuklama;
  - Kassa: Kirim / Chiqim; Balanslar → xonadonga To'lov.
  - (Oddiy savdo, qaytarish, Hisobdan chiqarish, Yaroqsizga o'tkazish, Topshirish, qabul qilish avvaldan navbatga tushardi.)
- Ombor, Ishlab chiqarish, Qayta ishlash, Kassa va Balanslar ekranlari internetsiz ham oxirgi ko'rgan ma'lumot bilan ochiladi.
- Burchakdagi belgi: **⏳ 3 navbatda** (sariq) — yuborilishini kutayotganlar; **⚠ 1 yuborilmadi** (qizil) — server qabul qilmaganlar (masalan, qoldiq yetmay qolgan). Bosilsa ro'yxat: har birining nomi, kim, qachon; **Bekor qilish** (yuborilmaydi), **Qayta sinxronlash**, yuborilmaganini sababi bilan ko'rib, ro'yxatdan olib tashlash.
  - Desktopda belgi chap yuqorida, logotip yonida; telefonda — Bugun ekranining tepasida va boshqa barcha ekranlarda pastki o'ng burchakda.
- Har bir hujjatning o'z raqami bor: internet uzilib-ulanib ikki marta yuborilsa ham serverda bir marta saqlanadi (topshiriqni / qayta ishlashni yakunlash ham).
- Internetsiz boshlangan topshiriq internet chiqqanda ochiladi; keyin uni ro'yxatdan topib yakunlaysiz.
- Brauzer xotirasi to'lsa, avval eski ekran nusxalari o'chiriladi — navbatdagi hujjatlar hech qachon yo'qolmaydi.

## Ombor: "Yaroqsizga o'tkazish", 2026-12-06
- Ombor bo'limida (va Tezkor panelda) yangi amal **Yaroqsizga o'tkazish**: tayyor mahsulot omboridagi "Yangi" donali mahsulotning muddati o'tib qolsa, omborchi uni Vozvrat omboriga o'tkazadi — u yerda avtomatik "Muddati o'tgan" bo'ladi.
- Oyna Hisobdan chiqarish kabi: chapda mahsulotlar (rasm va "Yangi: N dona"), o'ngda "Vozvratga o'tadi" ro'yxati, soni − / +, pastda **Yakunlash**. Sabab, kim hisobiga, izoh yo'q; narx ko'rinmaydi.
- Faqat o'zi mas'ul tayyor mahsulot omboridan va faqat tayyor (donali) mahsulot; bor "Yangi"dan ko'p o'tkazib bo'lmaydi. Internet bo'lmasa navbatga qo'yiladi.
- Hujjatlarda "Yaroqsizga o'tkazish" deb chiqadi; xato bo'lsa Hujjatlardan bekor qilinadi (4.5 / 4.6) — mahsulot qaytadi.
- Yangi ruxsat **4.12 Yaroqsizga o'tkazish**. Hozir 4.7 Hisobdan chiqarish ruxsati bor va tayyor mahsulot omborining to'liq mas'uli bo'lganlarga bir marta avtomatik yoqildi; Omborchi andozasida ham bor.

## Xodimlar: "Foydalanuvchi" va "Xodim" belgilari, 2026-12-06
- Panel → Xodimlar → qo'shish / tahrirlash formasida ikki belgi:
  - **Foydalanuvchi** — ilovaga (telefon / desktop) login va parol bilan kiradi;
  - **Xodim** — kompaniya xodimi: balansi yuritiladi, Xodimlar ro'yxatida va "Kim bilan qildingiz"da chiqadi.
  - Kamida bittasi belgilangan bo'lishi shart. Ro'yxatda yangi "Turi" ustuni.
- Umumiy login (masalan "quyuvchi" — bir nechta odam kiradi): faqat **Foydalanuvchi**. U Balanslar → Xodimlar, ish haqi, "Kim hisobiga" va "Kim bilan qildingiz" ro'yxatlarida chiqmaydi.
  - Shunday login bilan ishlab chiqarishda "Kim bilan qildingiz"da hech kim oldindan belgilanmaydi — ishlagan odam o'zini va sheriklarini tanlaydi; tanlamasa saqlanmaydi.
- Login yo'q ishchi: faqat **Xodim** (oldingi "Oddiy xodim — ilovaga kirmaydi").
- "Foydalanuvchi" olib tashlansa — ochiq sessiyasi darhol to'xtaydi, PIN va monoblok o'chadi. Qayta yoqish uchun login va parol beriladi.
- Belgisi olinib, lekin hali balansi (qarzi / haqi) bor odam balanslarda ko'rinib turadi — pul yashirinmaydi.

## Desktop va savdo oynasi: oflayn, tezlik, sozlamalar, 2026-12-06
- **Savdo sozlamalari → Savdo oynasi** (panel): Oddiy savdoning chap tomonidagi mahsulot tanlash bo'limi hamma monoblok va telefonlarda bir xil:
  - ko'rinish: **Katak (plitka)**, **Ro'yxat (vertikal)** yoki **Gorizontal qatorlar** (yonma-yon, chapdan o'ngga aylanadi);
  - katak hajmi: Kichik / O'rta / Katta / Juda katta; rasmlar va qoldiq ko'rinsin-ko'rinmasin;
  - mahsulotlar tartibi: ↑ ↓, boshiga / oxiriga, "Alifbo bo'yicha". Yangi mahsulot ro'yxat oxiriga tushadi. Savat (o'ng tomon) o'zgarmaydi.
- Savdo qilayotganda boshqa bo'limga o'tib ketilsa (yoki ilova qayta ochilsa) **savat va tanlangan mijoz saqlanib qoladi** — qaytib kirganda qolgan joyidan davom etadi.
- **Oflayn**: desktop (va brauzer) ilova internetsiz ochiladi. Ilova fayllari, rasmlar va har bo'limning oxirgi ma'lumotlari qurilmada saqlanadi; internetsiz qilingan hujjatlar (sotuv, to'lov, hisobdan chiqarish...) navbatda turib, internet kelganda o'zi yuboriladi.
  - Login: shu qurilmada avval internet bilan kirgan odam parol bilan (monoblokda PIN bilan) internetsiz ham kira oladi. Birinchi marta kirish uchun internet kerak.
  - Monoblokda internetsiz qilingan ish, kim qilgan bo'lsa, o'sha odam nomidan yuboriladi (sessiyasi tugagan bo'lsa ham, ulangan monoblok yangisini oladi).
- **Tezlik**: server javoblari siqilib yuboriladi (ilova fayli ~1 MB → ~250 KB, ro'yxatlar ham), ilova fayllari qurilmada saqlanadi; sekin internetda ham 8 soniyadan ko'p kutmaydi — oxirgi saqlangan ma'lumot ko'rsatiladi. Ilovaning ichki xotirasi har safar butunlay qayta o'qilmaydi (desktopda sekinlashtirgan edi).
- **Monoblok**: vaqtinchalik ulash kodi o'rniga **doimiy ulash kodi** — panelda (Boshqaruv → Monobloklar → Tahrirlash) bir marta qo'yiladi, o'zgartirilmaguncha shu kod bilan kiriladi; bir nechta kompyuter shu kod bilan ulanishi mumkin. Eski monobloklarga kod avtomatik beriladi. "Uzish" — hamma ulangan kompyuterlarni uzadi.
  - Monoblok rejimidan chiqish — ismlar ekranining pastki o'ng burchagida juda kichik belgi (⏻), bosilsa tasdiqlash so'raladi.
- **Hisobdan chiqarish**: "To'kilgan (xodim aybi)" endi **"To'kilgan"**. Xodim hisobiga bo'ladigan sabab tanlansa, ro'yxat boshida **"Kompaniya"** ham chiqadi: Kompaniya — kompaniya xarajatiga, xodim — o'sha xodimga yoziladi (panelda ham).
- **Inventarizatsiya**: ombor so'ralmaydi — har mahsulot o'z turiga biriktirilgan omborda sanaladi ("To'liq" turida — sanalgan omborlarda sanalmaganlar 0 bo'ladi). Xaridlar allaqachon shunday: mahsulot o'z omboriga tushadi.
- **Manfiy qoldiq**: Omborlar ro'yxatida har ombor va bosqich (masalan Tayyor mahsulot ombori) uchun "Manfiy qoldiq" va "Ogohlantirish" belgisini istalgan payt bosib yoqish / o'chirish mumkin.
- **Desktop Yaya.exe** (yangi exe kerak): yuqori DPI ekranlarda (125%, 150%) tiniq ko'rinadi (avval Windows cho'zib, xira qilardi); oyna orqada qolganda ham sahifa sekinlashmaydi.

## Hisobdan chiqarish qayta tuzildi: idishsiz / idishi bilan, 2026-12-06
- Ilovada **Hisobdan chiqarish** Oddiy savdo kabi: chapda rasmli mahsulotlar va qoldig'i, tanlanganlari o'ngdagi **"Hisobdan chiqariladi"** ro'yxatiga o'tadi. Narx va tannarx ko'rinmaydi.
  - Idishli dona mahsulot (Tex kartada idish bor) qatorining burchagida almashtirgich: **Idishsiz** (odatiy, yashil) / **Idishi bilan**.
  - Pastda o'ngda sabablar (xodim aybi bo'lsa — kim hisobiga), izoh va **Yakunlash**. Telefonda ro'yxat "Ochish" bilan ochiladi.
- **Idishsiz**: idish va etiketka Idish/Etiketka omboriga **yuvilgan** holda, oxirgi xarid narxida qaytadi (Oxliq qoidasi); faqat qolgan tannarx hisobdan chiqadi (sababda P&L belgisi bo'lsa — kompaniya xarajatiga). Xodim aybi bo'lsa — xodimga ham faqat shu idishsiz qism yoziladi.
- **Idishi bilan**: butun tannarx hisobdan chiqadi (avvalgidek).
- Hujjat tafsilotida qaytgan idish/etiketka yashil "↩ omborga qaytdi (yuvilgan)" qatori bilan ko'rinadi. Omborchi Ombor → Hujjatlardan (4.5) bekor qilsa, hammasi — idish qaytishi ham — orqaga qaytadi.
- Panelning Hisobdan chiqarish formasida ham idishli mahsulot qatorida Idishsiz / Idishi bilan tanlovi bor. Eski ilova (tanlovsiz) yuborsa — butun tannarx hisobdan chiqadi.

## Ilovada Balanslar: xonadonga to'lov bir bosishda, 2026-12-06
- Balanslar → Xonadonlar: har xonadon yonida balans, burchakda **To'lov** tugmasi (1.5 "Joyida xonadonga to'lov qilish" ruxsati bo'lsa).
  - Bosilganda xonadon tanlangan, kassa — **Asosiy kassa, naqd** (o'zgartirilmaydi); faqat summa yoziladi va saqlanadi.
  - Yig'indilar (qarzdorlik / haqdorlik / balans) bitta ixcham qatorda — ro'yxat darhol ko'rinadi.
- Xonadonga to'lov qayta yuborilsa (aloqa uzilib qolganda) — ikkinchi to'lov yozilmaydi, o'sha to'lov qaytadi.

## Ilovada Moliya: balanslar va kunlik kirim-chiqim, 2026-12-06
- Ilovaning **Moliya** bo'limida endi faqat Kassa emas, ruxsatga qarab yana ikki ekran bor:
  - **Balanslar** (7.8–7.11): faqat ochiq guruhlar — Xonadonlar, Ta'minotchilar, Mijozlar, Agentlar, Xodimlar. Tepada bizga qarz / biz qarzmiz / umumiy balans, qidiruv va filtrlar, har birining balansi. Xonadonlarda olingan, to'langan va oxirgi to'lov; xonadon bosilsa — qarzlar va to'lovlar tarixi (har yozuvdan keyingi qoldiq bilan).
  - **Kirim-chiqim**: barcha kassalarning bir kunlik (bugun, orqaga kunlar bo'yicha) kirim va chiqimlari summalari bilan; kassa qoldig'i ko'rinmaydi. Balans ruxsati bor, lekin 7.4 yo'q xodimga ko'rinadi (7.4 bor bo'lsa — bularni Kassada ko'radi).
- Yangi ilova ekranlari keyingi APK bilan telefonlarga chiqadi.

## Yarim tayyor va qayta ishlangan mahsulotni sotish, 2026-12-06
- **Narxlar**: tayyor va yarim tayyor (quyma) mahsulotdan tashqari **qayta ishlangan** mahsulotga ham narx qo'yib sotuvga chiqarish mumkin.
- Yangi ruxsat **5.7 "Boshqa omborlardagi mahsulotni sotish"**: kassa mahsulotni avval o'z omboridan oladi, u yerda yo'q yoki yetmasa — butun miqdor bor boshqa ombor yoki bosqichdan avtomatik oladi (quyma bosqichdan to'g'ridan-to'g'ri sotiladi). Kassadagi qoldiq — hamma joylar yig'indisi.
  - Agent mashinalari, muddati o'tganlar / Vozvrat ombori va Sut ombori hisobga kirmaydi (sut sotuvga texnologning "Sotuvga o'tkazish" orqali chiqadi).
  - 5.1 ruxsati bor hammada bir marta avtomatik yoqiladi; keyin o'chirilsa — o'chiq qoladi. 5.7 bo'lmasa — faqat o'z omboridan (avvalgidek).
- O'z ombori yo'q mahsulotning toza qaytarishi oxirgi marta sotilgan joyiga qaytadi.

## Ajratish va asosiy separatsiya, 2026-12-05
- Yangi tarkib turi **Ajratish**: bir xomashyodan bir nechta mahsulot chiqadi (masalan 100 kg qaymoq → sariyog' + do'lta).
  - Tarkibda: nima ketadi (asosiy partiya) va chiqadigan mahsulotlar. Har biriga tannarx (qat'iy 1 kg uchun / foiz / qolgan) va o'z limiti (eng kami–eng ko'pi, kg, majburiy emas) beriladi.
  - Ishlab chiqarish bosqichida texnolog yoki admin topshiriq qilib boshlaydi. Yakunlashda ketgan xomashyo va har chiqqan mahsulot qo'lda kiritiladi.
  - Limitlar haqiqatda ketgan xomashyoga qarab moslashadi; biror mahsulot chegaradan chiqsa, topshiriq rahbar tasdig'iga ketadi.
  - Qat'iy tannarx ketgan xomashyo tannarxidan oshsa yoki "qolgan" mahsulot chiqmasa, topshiriq yakunlanmaydi ("avval ortiqcha xomashyoni hisobdan chiqaring"); P&L'ga farq yozilmaydi.
  - Chiqqan mahsulotlar bosqichda qoladi, keyingi qadamni Tex karta belgilaydi.
- **Asosiy separatsiya** (smenani yopadigan) faqat bitta bo'ladi va topshiriq sifatida boshlanmaydi. Tarkib formasida endi "Nima ketadi", kg chegaralari, shartli limitlar, tavsiya va muddat yo'q.
- Asosiy separatsiyaga **qaymoq ulushi limiti** (%): ulush = qaymoq ÷ separatsiyaga ketgan sut. Chegaradan chiqsa, texnolog ekranida ogohlantirish chiqadi va smena yopilishi rahbar tasdig'iga ketadi.
- Hisobotlarda "Ajratish" o'z nomi bilan; Dashboard xomashyo sarfiga Ajratishda ketgan xomashyo ham kiradi.

## APK yig'ish: paneldagi logo ishonchli olinadi, 2026-12-05
- 2.10.1 yig'ilganda paneldan logo olinmadi (push bilan bir vaqtda server Railway'da qayta ishga tushayotgan edi), ikonka loyihadagi nusxadan qo'yildi.
- Endi logo ~4 daqiqagacha qayta-qayta so'raladi; boshqa manzil sozlangan bo'lsa va javob bermasa, asosiy server manzili sinab ko'riladi. Har urinish logga yoziladi (manzil, HTTP kodi, hajm).
- Workflow faylining o'zi o'zgarsa ham APK yig'ish o'zi boshlanadi. Ilova kodi o'zgarmadi.

## Android ilova 2.10.1 (22), 2026-12-05
- Ilova ikonkasi — admin paneldagi kompaniya logosi: oddiy ikonka (oq fonda) va Android adaptiv ikonkasi (chetlari kesilmaydigan joy bilan).
- Logoning nusxasi loyihada ham saqlanadi (`mobile/assets/brand-icon.png`, `brand-foreground.png`).
  Har APK yig'ishda paneldagi logo qayta olinadi: panelda logo almashsa, keyingi APK'da o'zi yangilanadi.
  Panelga ulanib bo'lmasa, saqlangan nusxa ishlatiladi; logo umuman bo'lmasa, yig'ish xato bilan to'xtaydi.
- Kod o'zgarmadi.

## Android ilova 2.10.0 (21), 2026-12-05
- Yaya 2.0 ning hozirgi holatidagi birinchi Android APK: yangi dizayn, Bugun / Bo'limlar / Profil, Dashboard,
  Ombor, Savdo, Kassa, Ishlab chiqarish va boshqa barcha 2.0 o'zgarishlari (sut yig'uvchi oqimi o'zgarmagan).
- Telefonda monoblok rejimi va "Almashish" yo'q.
- APK GitHub'da yig'iladi (Actions → Android APK) va doimiy Yaya kaliti bilan imzolanadi: eski 2.0 ilova ustidan
  o'chirmasdan yangilanadi, yuborilmagan yozuvlar yo'qolmaydi.
- Keyingi APK: `mobile/app.json` dagi `versionCode` ni oshirib push qilinsa, yig'ish o'zi boshlanadi.

## Dashboard (rahbar) va telefonda monoblok yo'q, 2026-12-05
- **Telefonda "Monoblok rejimi" va "Almashish" yo'q:** shaxsiy telefonda boshqa xodimlar profillari ko'rinmaydi.
  Telefon = ekranning qisqa tomoni 600 px dan kichik. Monoblok, kompyuter va planshetda hammasi avvalgidek.
  Oldin monoblok qilib ulangan telefon bo'lsa, ulanishi o'chadi va oddiy login so'raladi.
- **Ilovada yangi "Dashboard" bo'limi** (8.4-ruxsat; Rahbarda bor, boshqalarga Ruxsatlarda beriladi). Tepada sana yoki davr tanlanadi (standart — bugun).
  Har bir raqam bosilganda ichma-ich ochiladi: mahsulot, xodim, bosqich, mijoz bo'yicha, eng oxirida alohida yozuvlar (vaqti, hujjati, kim).
  1. **Ishlab chiqarish:**
     - sarflangan sut (kg va so'm, nima uchun va kim ishlatgani bilan);
     - tayyorlangan mahsulot tannarxda (idishga quyilganlar va Tayyor mahsulot omboriga yetib kelgan donalik mahsulotlar, ikki marta sanalmaydi);
     - yo'qotish (qaysi, kim qilgan, qaysi bosqichda, kim hisobiga, yo'qotish turi);
     - quyma uchun sarflangan xomashyo;
     - sarflangan idish va etiketka (qaysi mahsulot uchun).
  2. **Omborlar** — hozirgi holat, ketma-ket: omborlar, bosqichlar, tayyor mahsulot, mashinalar, muddati o'tganlar.
     Har biri ichida: tannarxdagi qoldiq, jarayonda nima ketyapti, bugun nima qilindi.
  3. **Savdo:**
     - savdo (summa, tannarx, foyda);
     - qaytarish (Toza / Muddati o'tgan, foydadan qancha ayrildi);
     - sof savdo (10 sotilib 3 qaytsa — 7);
     - yalpi foyda. Har biri kimga sotilgan / kimdan qaytgan bo'yicha.
  4. **Foyda va zarar:** yalpi foyda, harajatlar, yo'qotishlar, hisobdan chiqarishlar, tannarx yo'qotilishi, boshqa daromadlar (bo'lsa), sof foyda.
     Sof foyda Foyda-zarar hisoboti bilan bir xil.
  5. **Balans:** mahsulotlar qoldig'i + debitorka + kassa (agentlarnikisiz) − kreditorka = umumiy balans.
     Debitorka va kreditorka kontragentlar va do'konlar bo'yicha.

## Yaya Windows ilovasi 1.0.0, 2026-12-05
- **Kompyuter / monoblok uchun Yaya.exe** (~1.1 MB). Windows 10/11 dagi Edge (WebView2) dvigatelida ishlaydi, alohida brauzer o'rnatmaydi, xotirani kam oladi (~45 MB).
  Yuklab olish: admin panel → Ilovani sinash → "Windows ilovani yuklab olish" (`/desktop/Yaya.exe`).
- **O'rnatish:** birinchi ochilganda o'zini `%LOCALAPPDATA%\Yaya2` ga ko'chiradi. Ish stoli va Pusk menyusiga "Yaya" yorlig'i qo'yiladi.
- **Kirish saqlanadi:** login, monoblok sozlamalari va boshqalar `%LOCALAPPDATA%\Yaya2\Data` da turadi; yangilanish ularga tegmaydi.
- **Yangilash:**
  - ilova ochilganda va har 30 daqiqada serverdan yangi versiyani tekshiradi;
  - yangisi bo'lsa pastki chap burchakda "Yangilash" tugmasi chiqadi;
  - bosilsa yangi exe yuklanadi, tekshiriladi (SHA-256), eskisi o'chiriladi, yangisi o'rniga qo'yilib ilova qayta ochiladi.
  Sahifalarning o'zi har deployda avtomatik yangilanadi (ular serverdan yuklanadi).
- **Internet yo'q bo'lsa** "Internet yo'q" sahifasi chiqadi, 10 soniyada o'zi qayta urinadi.
- **Yangi versiya chiqarish:** `desktop/version.txt` ni oshiring, `desktop/build.ps1` ni ishga tushiring, push qiling.

## Yaya 2.0 ilova — yig'iladigan menyu, ikonlar, klaviatura, 2026-12-05
- **Kompyuter / monoblok yon menyusi** nom yonidagi ‹‹ tugmasi bilan yig'iladi: faqat ikonlar qoladi, asosiy oyna kengayadi. ›› tugmasi qayta ochadi. Holat shu qurilmada saqlanadi.
  Kutayotgan ishlar soni yig'ilganda ikon ustida nuqta bo'lib ko'rinadi.
- **Bo'limlar raqam o'rniga ERP ikonlari bilan** (yon menyu, Bugun sahifasidagi kartalar, Bo'limlar ro'yxati):
  - Sut yig'ish, Ishlab chiqarish (zavod), Ombor, Savdo (savat);
  - Agent (yuk mashinasi), Moliya (kassa apparati), Hisobotlar (diagramma).
  Bugun va Profil ham chiziqli ikonda.
- **Monoblok raqam klaviaturasi endi maydonni yopmaydi:**
  - o'z burchagida turganda ekran klaviatura balandligiga qisqaradi (telefon klaviaturasi kabi), yozilayotgan maydon ko'rinishga suriladi;
  - qo'lda boshqa joyga surilgan klaviatura maydon ustiga tushsa, shu maydon uchun o'zi chetga (boshqa tomonga yoki tepaga / pastga) o'tadi.
- **Sotuv:**
  - mijoz tanlash tugmasi emoji o'rniga chiziqli "mijoz qo'shish" ikoni;
  - mijoz ismi oldidagi 👤 olib tashlandi.
- **Balanslar faqat son bilan:** manfiy bo'lsa minus bilan. "(+ bizga qarz, − biz qarzmiz)" kabi izohlar olib tashlandi; o'zgarish ustunida + qoladi.
- **Xodimlarni chalg'itadigan tushuntirish yozuvlari olib tashlandi:**
  - Agent, Kassa, Oxirgi ishlarim, Qabul qilinganlar, Hujjatlar, Yuklama, Oxliq;
  - Sotuvdagi qaytarish, savdoni bekor qilish;
  - Ishlab chiqarish: qaymoq, separatsiya, omborda qoldirish, sotuvga o'tkazish;
  - Inventarizatsiya.
  Sut yig'uvchi ekranlariga tegilmadi.

## Yaya 2.0 — Yaya 1.0 dan sut ma'lumotlarini yuklash, 2026-12-05
- Sozlamalar → Zaxira → **"🥛 Yaya 1.0 dan sut ma'lumotlarini yuklash"**. Yaya 1.0 ishlashda davom etadi; uning zaxirasini istalgan payt 2.0 ga yuklash mumkin.
- **Faqat sut qismi o'tadi:**
  - xonadonlar va ularning kartochkasi (telefon, manzil, boshlang'ich qarz);
  - xonadonlarga biriktirilgan sut mahsulotlari va narxlari;
  - kim kimdan yig'ishi;
  - smenalar, yig'imlar va qabul qilingan miqdorlar;
  - to'lovlar, tuzatishlar, o'chirilgan smenalar, Telegram bog'lanishlari.
- **2.0 da o'zgarmaydi:** mahsulotlar, tex kartalar, ombor va qoldiqlar, savdo, kassalar, xodimlar, ruxsatlar, parollar, sozlamalar.
  1.0 tarixi omborga sut qo'shmaydi.
- Har yuklashda 2.0 dagi sut qismi to'liq 1.0 dagidek bo'ladi. Shu faylni qayta yuklasa, hech narsa ikki marta qo'shilmaydi.
- **Moslash:**
  - sut mahsulotlari nomi bo'yicha. 2.0 da shu nomli sut mahsuloti bo'lmasa, hech narsa yuklanmaydi va qaysi mahsulot yetishmayotgani aytiladi. Mahsulot o'zidan o'zi yaratilmaydi;
  - sut yig'uvchilar login bo'yicha. 2.0 da shu login bo'lmasa, 1.0 dagi paroli bilan "Sut yig'uvchi" sifatida qo'shiladi. Mavjud xodimlarga tegilmaydi.
- **Ikki bosqich:**
  - avval "Tekshirish": fayldagi xonadon, smena va to'lovlar soni, mahsulotlar moslashuvi va yangi yig'uvchilar ko'rsatiladi. Bu bosqichda hech narsa saqlanmaydi;
  - keyin "Yuklash". Oldin "Sut yuklashdan oldin" avtomatik nusxasi olinadi va 3 kun saqlanadi.
- To'liq Import (barcha ma'lumotlarni almashtirish) kartasiga ogohlantirish qo'shildi: u Yaya 1.0 zaxirasi uchun emas.

## Yaya 2.0 — Ruxsatlar kengaytirildi, 2026-12-05
- Hozirgi xodimlarga yangi qismlar ularning eski ruxsatiga teng holda avtomatik berildi, hech kim hozirgi ishidan mahrum bo'lmaydi. Ikki istisno — xato tuzatildi:
  - **barcha kassalarni ko'rish** endi faqat 7.4 bilan. Avval "Kassa amallari" bo'lgan kassa mas'uli (masalan Seh kassa) Asosiy kassani ham ko'rardi;
  - xonadonlar balansi ruxsati (7.8) endi ta'minotchi, mijoz va xodim balanslarini ko'rsatmaydi. Omborchi endi faqat o'z kassasini, o'zi qilgan kirim va to'lovlarni ko'radi.
- **Ishlab chiqarish** (3.1–3.14):
  - yangi qatorlar:
    - 3.4 Qadoqlash: ombordan olib;
    - 3.5 Issiqxona — qabul qilish va sonini kiritish;
    - 3.6 Sovuqxona — qabul qilish va sonini kiritish;
    - 3.7 Issiqxona / Sovuqxona: singanini hisobdan chiqarish;
    - 3.10 O'zi bajargan oxirgi ishlar;
    - 3.11 O'zi bajargan ishni bekor qilish.
  - O'z ishini bekor qilish endi ruxsat bilan. Bekor qilish faqat keyingi bosqich hali olmagan bo'lsa ishlaydi; xomashyo o'z joyiga qaytadi.
  - Shablonlar: Texnolog faqat quyma tayyorlaydi; yangi **Issiqxona xodimi** shabloni (Issiqxona va Sovuqxona).
- **Issiqxona / Sovuqxona** sanab qabul qilishda **"Kamchilik (singan, yetmagan)"** maydoni bor.
  - Kamchilik oldingi bosqichdan "Bosqichda kamchilik" sababi bilan hisobdan chiqariladi.
  - Ish bekor qilinsa, kamchilik ham qaytadi.
- **Ilova → Ishlab chiqarish → Oxirgi ishlarim**: o'zi bajargan ishlar ro'yxati. Birini ochsa — nima ishlatilgani, nima chiqqani, kamchilik va "Bekor qilish".
- **Ombor** (4.1–4.11):
  - yangi qatorlar:
    - 4.3 Oxirgi qabul qilganlari;
    - 4.4 O'z omborining hujjatlari;
    - 4.5 O'zi o'tkazgan hujjatni bekor qilish (4.6 — istalganini).
  - Ilovada yangi ekranlar: **Qabul qilinganlar** — mas'ul omborga kirgan tayyor mahsulot va qayerdan kelgani: Ishlab chiqarish, Mijoz qaytarishi, Agent qaytarishi, Qayta ishlash, Topshirish.
  - **Hujjatlar** — faqat ombor hujjatlari. Birini ochsa — tafsiloti va "Bekor qilish".
- **Savdo**: 5.1 sotish va 5.2 qaytarish alohida. Faqat sotadi, faqat qaytaradi yoki ikkalasini qiladi.
  - 5.3 o'z cheklari, 5.4 o'z chekini bekor qilish, 5.5 barcha sotuvchilarning cheklari.
- **Moliya**:
  - 7.1 Kassaga kirim qilish — mas'ul bo'lmagan kassaga kirim, mas'ul qabul qilguncha kutib turadi. Kassalar qoldig'i ko'rinmaydi.
  - 7.2 O'zi qilgan kirim / chiqimlar.
  - 7.3 O'zi mas'ul kassa.
  - 7.4 Barcha kassalar.
  - 7.5 Kassa amallari.
  - 7.6 Bekor qilish.
  - 7.7 Foyda-zarar.
  - Balanslar 7.8–7.11 bo'yicha alohida: xonadonlar; ta'minotchilar; mijozlar va agentlar; xodimlar.

## Yaya 2.0 — Bosqichlarga avtomatik topshiriqlar va Qadoqlash, 2026-12-05
- **Bugun → avtomatik topshiriqlar**: mahsulot Tex kartasida bosqich yoqilgan bo'lsa va oldingi bosqichda shu mahsulot (yoki uning quymasi / kg mahsuloti) turgan bo'lsa, o'sha bosqichga mas'ul xodimlarga "Bugun"da topshiriq chiqadi — bugungi rejada bo'lmasa ham. Masalan texnolog 100 kg 5% qatiq quymasi qildi → quyuvchilarda "5% siyro: 100 kg · Quyish · Ishlab chiqarishda kutmoqda → 5% qatiq 400 g" (Boshlash); keyin Issiqxona, Sovuqxona, Qopqoq, Tayyor mahsulot ombori mas'ullarida "… 10 dona · … kutmoqda" (Ochish). Hamma bosqichlar uchun.
- Tex kartada o'zidan oldin bosqich bo'lmasa (masalan sotib olingan kg mahsulotni qadoqlash) — topshiriq chiqmaydi, xodim "+" bilan o'zi boshlaydi.
- **Qadoqlash limiti** (Ishlab chiqarish → Bosqichlar, "Quyish limiti" yonida): quyishdan alohida, gramm bilan (1 donaga nettodan −/+). Qoida quyishdagidek: chegaradan chiqsa ogohlantirish, "Baribir saqlash" — Tasdiqlashga. Ilovada qadoqlashda ham "… dona orasida bo'lishi kerak" ko'rsatiladi.
- Idish va etiketka Tex kartadan, chiqqan dona soniga qarab ombordan avtomatik yechiladi (avvalgidek); ishbay haq Tex kartadagi turdan (masalan 90 so'm).
- **Tex karta**: bir mahsulotda ham Quyish, ham Qadoqlash yoqib bo'lmaydi — bittasi.
- **Ruxsatlar**: yangi **3.3 Qadoqlash (ishbay haq bilan)** (`prod.pack`) va **Qadoqlovchi** shabloni (qadoqlash + topshirish + hisobdan chiqarish). Keyingi raqamlar bittaga surildi (3.4 Qopqoq … 3.8 Tex karta).

## Yaya 2.0 — Yashikdagi soni va "Quti turi bilan ishlash", 2026-12-05
- **Mahsulot kartasi** (Ombor → Mahsulotlar): yangi maydon **📦 Yashikdagi soni** — 1 yashikka shu mahsulotdan nechta birlik sig'adi (masalan 11). O'lchov birligidan alohida, pastda turadi; bo'sh qoldirilsa mahsulot yashik bilan sotilmaydi. Butun son, kamida 2. Variantlar asosiy mahsulotdan oladi.
- **Savdo sozlamalari**: alohida kartada **Quti turi bilan ishlash** (yoqib-o'chirish, butun korxona uchun). O'chiq bo'lsa hammasi hozirgidek faqat dona bilan.
- Yoqilganda yashik soni kiritilgan mahsulotlarda miqdor **yashik + dona** bilan kiritiladi (5 yashik → 55, 5 yashik + 3 → 58, jami yonida ko'rinadi):
  - Sotuv oynasi savati (monoblok va telefon; raqam tugmalari bilan ham, maydon bosilganda belgilanadi);
  - Yuklama (panel): "Buyurtma uchun" va "Zaxira" ustunlari;
  - Buyurtmalar: panel va Yaya Agent ilovasi.
- **Cheklar** (sotuv cheki, yuklama — do'kon cheki va agent uchun jami): "5 yashik + 3 (58)". Hujjatlarga faqat jami miqdor yoziladi.

## Yaya 2.0 — Sotuv savati: miqdor kiritish tuzatildi, 2026-12-04
- Savatdagi miqdorni o'chirish (klaviaturadagi ⌫ yoki monoblok raqam tugmalaridagi ⌫) endi mahsulotni savatdan o'chirmaydi. Maydon bo'sh qoldirilsa — avvalgi miqdor qoladi. Mahsulotni o'chirish faqat 🗑 tugmasi bilan.
- Miqdor bosilganda u avtomatik belgilanadi: yozilgan birinchi raqam eski miqdor o'rnini egallaydi (masalan 1 turganda 5 bosilsa — 5, 15 emas). Telefon klaviaturasida ham, monoblokning raqam tugmalarida ham.
- Savatdan chiqilganda monoblok raqam tugmalari yopiladi (yashirin maydonga yozib qo'ymaydi).

## Yaya 2.0 — Tezkor panel: emoji o'rniga haqiqiy belgilar (icon), 2026-12-04
- Tezkor panel amallari endi multfilm emoji emas, ERP / biznes ilovalardagi kabi chiziqli belgilar (Material Design Icons) bilan ko'rsatiladi; ⚡ tugmaning o'zi ham belgi.
- Panel: **Xodimlar → ⚡ Tezkor panel** — emoji maydoni o'rniga belgini bosib, 47 ta belgidan birini tanlash; pastda "Ilovada:" ko'rinishi.
- Har amalning o'z standart belgisi bor (Sotuv — savat, Topshirish — yuk mashinasi, Inventarizatsiya — tekshiruv varag'i...). Avval emoji bilan saqlanganlar standart belgiga o'tadi.
- Ilova: belgilar `react-native-svg` bilan chiziladi — telefon ilovasining keyingi APK yig'ilishiga ham kiradi.

## Yaya 2.0 — Tezkor panel (⚡), 2026-12-04
- Ilovada (monoblok va telefon) yumaloq **⚡** tugma: bosilganda xodimning tezkor amallari doira bo'ylab ochiladi (6 tagacha). Faqat emoji ko'rinadi; nomi uzoq bosilganda (sichqoncha bilan — ustiga olib borganda) chiqadi.
- Tugmani barmoq bilan ekranning istalgan joyiga surish mumkin — joyi shu qurilmada har bir xodim uchun eslab qolinadi.
- Amallar: Sotuv, Savdolar, Mijozlar; Mijozdan / Agentdan to'lov olish, Xodimga to'lov (yangi Kassa kirimi/chiqimi shu to'lov turi tanlangan holda ochiladi — kontragent, kassa, summa, usulni xodim tanlaydi), Kassaga kirim, Kassadan chiqim, Kassa; Oxliq joylash, Topshirish, Hisobdan chiqarish, Inventarizatsiya, Ombor; Ishlab chiqarish smenasi, Qayta ishlash; Sut smenalari, Kunlik hisobot.
- Panel: **Xodimlar → ⚡ Tezkor panel** — har bir xodimga amallar tanlanadi, har biriga emoji (standart emoji bor, o'zgartirish mumkin), tartibi ↑↓. **Boshqa xodimdan nusxa olish**. Xodimda ruxsati yo'q amal tanlansa — qizil ogohlantirish (ilovada u ko'rinmaydi).
- Hech narsa tanlanmagan xodimda ⚡ tugma chiqmaydi.

## Yaya 2.0 — Inventarizatsiya ortiqchasi: tannarx so'raladi, "Oxirgi narx" ko'rinadi, 2026-12-04
- Sanoqda ombordagidan ko'p chiqsa, tizim har bir mahsulot uchun 1 birlik tannarxini so'raydi (maydon bo'sh turadi, oldindan to'ldirilmaydi); ortiqcha omborga aynan shu yozilgan tannarxda kiradi.
- Maydon oldida ma'lumot: **Oxirgi narx** — mahsulot oxirgi marta xariddan yoki ishlab chiqarishdan omborga qanday tannarxda kirgani, hujjati va sanasi bilan (masalan "800 · Xarid · XK-1"). Raqamni bossangiz maydonga qo'yiladi. Xarid / ishlab chiqarish bo'lmagan bo'lsa — "Oxirgi narx: yo'q".
- Tannarxni ko'rmaydigan xodimga bu ma'lumot ko'rinmaydi (avvalgidek).

## Yaya 2.0 — Omborni o'chirish, 2026-12-04
- **Ombor → Omborlar**: nofaol omborda **O'chirish** tugmasi (tasdiq so'raladi). Faqat ichida mahsulot bo'lmasa o'chadi.
- Hech qachon ishlatilmagan ombor butunlay o'chadi; tarixi bor ombor ro'yxatdan yo'qoladi, eski hujjatlarda nomi qoladi.
- O'chirib bo'lmaydi: bosqichlar, agent mashinasi omborlari, Ombor turining asosiy ombori, sut qabul qilinadigan ombor (avval boshqasini tanlash kerak).

## Yaya 2.0 — Mahsulot va xodim rasmlari, 2026-12-04
- **Ombor → Mahsulotlar** (yangi yoki tahrirlash) va **Boshqaruv → Xodimlar** (yangi yoki tahrirlash): kartaning tepasida **Rasm yuklash** — qurilma xotirasidan (galereya / fayl) tanlanadi; **Olib tashlash** ham bor.
- Rasm brauzerning o'zida kvadrat qilib qirqiladi va 320×320 JPEG ga kichraytiriladi (odatda 20–40 KB) — serverga og'irlik tushmaydi; bazada saqlanadi (zaxira nusxaga ham kiradi).
- Mahsulot rasmi: Savdo → Sotuv ro'yxatida (monoblokda katta plitka, telefonda qator) va savatdagi qatorda.
- Xodim rasmi: monoblokda "Ismingizni tanlang" oynasida va ilovada Profil tepasida, ism oldida. Rasm bo'lmasa — avvalgidek bosh harflar.

## Yaya 2.0 — Mahsulot tannarxini o'zgartirish, 2026-12-04
- **Ombor → Tannarxni o'zgartirish** (faqat panel, tannarxni ko'rish huquqi bilan; saqlash uchun ombor boshqaruvi ham kerak). Mahsulot tanlanadi: kompaniyadagi umumiy miqdor, hozirgi o'rtacha tannarx va umumiy summa, joylar bo'yicha qoldiq ko'rinadi.
  Yangi tannarx (1 birlik uchun) yoziladi — yangi umumiy summa va farq chiqadi.
- Qoldiq: omborlar va bosqichlardagi barcha partiyalar yangi tannarxga o'tadi; agent mashinalaridagi mahsulot kirmaydi (u allaqachon agentga sotilgan). Keyingi chiqimlar yangi tannarx bilan ketadi.
- Savol: **Yo'qotilgan tannarx Kompaniya zarariga yozilsinmi?** (oshganda — daromadiga). Ha — Foyda-zararda "Mahsulot tannarxining o'zgarishi" qatori (kamaysa xarajat, oshsa daromad). Yo'q — faqat ombor qoldig'i qiymati o'zgaradi.
- Hujjat **TO-n** ("Tannarx o'zgarishi"), sahifada ro'yxati. Bekor qilsa bo'ladi — eski tannarx va Foyda-zarar yozuvi qaytadi; o'shandan beri mahsulot sotilgan, ishlatilgan yoki ko'chirilgan bo'lsa, bekor qilinmaydi (yangi o'zgarish bilan to'g'rilanadi).

## Yaya 2.0 — Mijozlardan "Pul olish" va tasdiq kutayotgan kirim, 2026-12-04
- **Savdo → Mijozlar** (monoblok va telefon): har mijoz qatorida **Pul olish** tugmasi. Kassaga kirim ochiladi: "Mijoz to'lovi" va o'sha mijoz tanlangan, balansi ko'rinadi — faqat summani yozib saqlash qoladi. Tepada kassa tanlanadi; xodim to'liq mas'ul bo'lgan kassa standart tanlangan.
- **Qoida:** xodim o'zi to'liq mas'ul bo'lmagan kassaga kirim qilsa, kirim **Kutilmoqda** bo'ladi — kassaga ham, kontragent balansiga ham hali tushmaydi. Kassaning to'liq mas'uliga tasdiq so'rovi boradi (ilovada "Bugun" ro'yxatida, Moliya va panel Moliya → Kassa sahifasida "Tasdiq kutayotgan kirimlar").
  Bir bosishda tranzaksiya ochiladi: **Qabul qilish** — kassaga tushadi, "Bajarilgan"; **Bekor qilish** — qabul qilinmaydi ("Qabul qilinmadi"), amalni qaytadan qilish kerak. Rahbar ham qabul qila oladi. Rahbar kiritgan va to'liq mas'uli yo'q kassaga kirim darhol tushadi.
- Kassaning qisman mas'uli to'lov usullarini ko'ra olmayotgan edi — tuzatildi.
- Panel Kirim / Chiqim: kontragent ro'yxati faqat qidiruvda chiqadi; tanlangach ro'yxat yopiladi, faqat tanlangani (balansi bilan) ko'rinadi.

## Yaya 2.0 — Sabablar va Inventarizatsiyada Xarajat / Daromad moddasi, 2026-12-04
- **Sabablar** (Ombor → Sozlamalar → Hisobdan chiqarish sabablari; Ishlab chiqarish → Sabablar: Texnolog, Qayta ishlash): "Kompaniya xarajatiga" bo'lgan sababga belgi —
  **Xarajat moddasi — Foyda-zararga yozilsin**. Belgisiz sabab bo'yicha zarar Foyda-zararga yozilmaydi. "Tannarxga" va "Xodim hisobiga" sabablarida belgi ishlatilmaydi.
  Agentning hisobdan chiqarishi ham shu ombor sababi belgisiga qaraydi.
- **Inventarizatsiya** (Ombor → Sozlamalar, yangi karta): ikki belgi — **Kamomad (yutqazish) — Xarajat moddasi** va **Ortiqcha (yutish) — Daromad moddasi**. Butun korxona uchun.
- Belgilarni istalgan payt yoqib-o'chirish mumkin: o'sha paytdan keyingi yozuvlarga ta'sir qiladi, eskilari o'zgarmaydi. Hozirgi va yangi ochiladigan sabablar, inventarizatsiya — boshidan yoqilgan.

## Yaya 2.0 — Tranzaksiya turlarida Daromad / Xarajat moddasi, 2026-12-04
- "Boshqa" (kontragentsiz) tranzaksiya turiga belgi: **Daromad moddasi** (Kirim turi) yoki **Xarajat moddasi** (Chiqim turi) — "Foyda-zararga yozilsin".
- Belgilangan tur Foyda-zararda o'z nomi bilan qator bo'ladi; belgilanmagan tur faqat kassa kirdi-chiqdisida ko'rinadi (masalan qarz berish, egasining puli).
- Belgini istalgan payt yoqib-o'chirish mumkin: o'sha paytdan keyingi tranzaksiyalarga ta'sir qiladi, eski yozuvlar o'zgarmaydi.
- Mavjud turlar avvalgidek yozishda davom etadi (belgisi yoqilgan); yangi tur belgisiz ochiladi. Kontragent turlarida belgi yo'q (ular balansni o'zgartiradi).

## Yaya 2.0 — Kassa balansini o'rnatish (faqat panel), 2026-12-04
- Moliya → Kassa sahifasining eng pastida kichik havola **"Kassa balansini o'rnatish →"**.
- Ochilganda: **Kassani tanlang** (Asosiy / Seh), keyin har to'lov usuli (Naqd, Karta, O'tkazma) uchun **Tizimda / Real / Farq**. Bo'sh qoldirilgan usul o'zgarmaydi. Izoh ixtiyoriy.
- Saqlanganda kassa real summaga to'g'rilanadi; Kassa harakatlarida farq **"Kassa to'g'rilanishi"** (hujjat KT-…) bo'lib yoziladi: ko'p chiqsa Kirim, kam chiqsa Chiqim.
  Foyda-zararda ham "Kassa to'g'rilanishi" qatori (ortiqcha — daromad, kamomad — xarajat). Tranzaksiyani ochib "Bekor qilish" mumkin — hammasi teskari yoziladi.
- Faqat "Kassa (to'liq)" ruxsati borlarga; mobil ilovada yo'q.

## Yaya 2.0 — Bitta orqaga tugmasi, 2026-12-04
- Bo'lim ichida forma ochilganda (masalan Moliya → "+ Kirim", Ombor → sanoq natijasi, Ishlab chiqarish → bosqich) bo'lim sarlavhasi va tablari yashirinadi —
  ekranda faqat formaning o'z "‹" tugmasi qoladi. Orqaga bosilganda bo'lim sarlavhasi qaytadi. Telefonda ham, monoblokda ham.

## Yaya 2.0 — Telefonda Sotuv: pastki savat paneli, 2026-12-04
- Telefonda mahsulotlar ro'yxati butun ekranni egallaydi; pastda **savat paneli** (nechta mahsulot, jami summa, mijoz) turadi.
  Panel bosilsa savat ochiladi (miqdor, mijoz, Qaytarish / Sotish); "‹ Mahsulotlar" bilan ro'yxatga qaytiladi. Sotuvdan keyin ro'yxat yana ochiladi.
- Savatdagi mahsulot ro'yxatda ko'k chiziq va soni bilan belgilanadi. Kompyuter / monoblok ko'rinishi o'zgarmagan; sotuv mantig'i o'zgarmagan.

## Yaya 2.0 — Monoblok / kompyuter ko'rinishi (15.6", 1366×768), 2026-12-04
- Keng ekranda pastki menyu o'rniga **chap yon panel**: Bugun, ochiq bo'limlar raqami va kutayotgan ishlar soni bilan, pastda ism (Profil) va "⇄ Boshqa xodim".
  Istalgan bo'limga bir bosishda o'tiladi; forma ochiq bo'lsa ham yon panel turadi.
- Bo'lim nomi va uning tablari bir qatorda (ekran balandligi tejaladi).
- Sotuv: mahsulotlar katta plitkalarda (sensorli ekran uchun), savatdagi soni plitka burchagida.
- Ishlab chiqarish bosqichlari ikki ustunda; hisobot ko'rsatkichlari bir qatorda; formalar (hisobdan chiqarish, kirim/chiqim, smena yopish…) o'rtada, o'qishga qulay kenglikda.
- Telefon ko'rinishi o'zgarmadi.

## Yaya 2.0 — Panelning yangi ko'rinishi, 2026-12-04
- Panel ham ilova bilan bir xil uslubda: logotip ko'ki, yumshoq kulrang-ko'k fon, yumaloq kartochkalar va tugmalar.
- Tepadagi menyu bir qatorda (sig'masa yon tomonga suriladi), ichki bo'limlar tagiga chiziq bilan belgilanadi.
- Jadval sarlavhalari va ko'rsatkich nomlari kichik bosh harflarda; holat yorliqlari rangli yumshoq fonda; tungi rejim ranglari ilovadagidek.
- Faqat ko'rinish o'zgardi — panel ishlashi o'sha-o'sha.
- Ilovada kirish oynasi kartochkada ("Tizimga kirish"), monoblokda o'rtada; PIN oynasi (qulf, yangi PIN, monoblokka kirish) — yumaloq tugmalar, nuqtalar ko'k.

## Yaya 2.0 — Ilovaning yangi ko'rinishi "Bugungi ishlar", 2026-12-04
- **Pastki menyu: Bugun / Bo'limlar / Profil.** Ranglar logotip ko'kida (#1B10A3), tungi rejim ham yangilandi.
- **Bugun** — sana, ism va lavozim, "Bugungi ishlar" ro'yxati: qabul kutayotgan sut smenalari ("Ochish"), qabul qilinishi kerak bo'lgan ombor hujjatlari ("Ko'rish"),
  rahbar tasdig'ini kutayotganlar (panelda), smena boshlanmagan bo'lsa "Ishlab chiqarishni boshlang". Ish yo'q bo'lsa — yashil "Hozircha kutib turgan ish yo'q".
  Pastida bo'limlarga tez o'tish plitkalari (monoblok va kompyuterda katta plitkalar).
- **Bo'limlar** — ruxsatlar bo'limlari raqami bilan (1 Sut yig'ish, 3 Ishlab chiqarish, 4 Ombor, 5 Savdo, 7 Moliya, 8 Hisobotlar); faqat xodimga ochiq bo'limlar ko'rinadi.
  Bo'lim ichida — orqaga tugmasi va bir nechta oyna bo'lsa, tepada tablar.
- Ombor: amallar katta belgili plitkalarda, "Qabul qilishingiz kerak" sariq blokda soni bilan, ombor/bosqich yorliqlari.
  Savdo, Moliya (kassa jami — ko'k blokda), Ishlab chiqarish, Profil (ism bosh harflari bilan), monoblokda ism tanlash — yangi uslubda.
- Holat yorliqlari (Qabul kutmoqda, O'tkazilgan, Kirim/Chiqim…) — rangli yumshoq fonda.
- Savdolar telefonda — jadval o'rniga kartochkalar; chek alohida ochiladi ("‹ Ro'yxatga qaytish"). Monoblokda oynalar ekran bo'ylab cho'zilmaydi:
  Ombor amallari bir qatorda, omborlar ikki ustunda, Moliya filtrlari bir qatorda.
- Ish mantig'i o'zgarmadi; sut yig'uvchining smena ochish/yopish, qabul, joyida to'lov, xonadon qo'shish oynalari o'sha-o'sha.

## Yaya 2.0 — Rollar yo'q: har bir xodimga o'z ruxsatlari, 2026-12-04
- **Rollar olib tashlandi.** Endi har bir xodimning o'z ruxsatlar ro'yxati bor: masalan sut yig'uvchiga ombor ruxsati berilsa, u ombor amallarini ham qila oladi.
  Panel → Boshqaruv → Xodimlar → **"Ruxsatlar"** tugmasi: 9 bo'lim (Sut yig'ish, Ta'minot, Ishlab chiqarish, Ombor, Savdo, Agent, Moliya, Hisobotlar, Boshqaruv) va
  raqamlangan katakchalar (1.1 … 9.8). "Shablondan belgilash" va "Boshqa xodimdan nusxa" faqat katakchalarni belgilaydi — "Saqlash" bosilmaguncha hech narsa o'zgarmaydi.
- **Ruxsat shablonlari** (eski "Rollar va ruxsatlar" o'rnida): faqat yangi xodimni tez belgilash uchun. Shablon xodimga saqlanmaydi — keyin shablon o'zgarsa,
  avval qo'shilgan xodimlar o'zgarmaydi.
- **Rahbar** — xodim kartochkasidagi belgi (eski Admin roli): doim barcha ruxsatlar (sut yig'ish va agent ishidan tashqari); oxirgi faol rahbarni olib tashlab bo'lmaydi.
- Xodim kartochkasida **Lavozimi** (masalan "Texnolog") — faqat nom, ilovada ism yonida ko'rinadi. Agent — "Agent" ruxsati bor odam.
- Bir martalik: har bir xodim o'z rolining ruxsatlarini o'z ruxsati sifatida, rol nomini lavozim sifatida oldi — hech kimning qila oladigan ishi o'zgarmadi.
  Ruxsat kalitlari va server qoidalari o'zgarmadi; eski zaxira nusxalar ham tiklanadi.

## Yaya 2.0 — Texnolog: Omborda qoldirish, 2026-12-04
- **Omborda qoldirish** — texnologning Ombor tabida, "Sotuvga o'tkazish" va "Hisobdan chiqarish" yonida: qabul qilingan sutning ertaga ishlatiladigan qismi
  Sut omborida qoladi (hech narsa ko'chmaydi; 0 kiritilsa bekor bo'ladi). Keyingi ochilgan smenada bu miqdor **"Ombordan olindi"** bo'lib qabul qilingan sutga
  avtomatik qo'shiladi (bir marta); tannarxi o'sha kungi yig'uvchi smenalari sutidan olinadi.
- Sut omboridagi uchala harakat ham **faqat boshlangan smena ichida**: smena ochilmaguncha texnologga bu tugmalar ko'rinmaydi. Smena ichida Sut omboridan hisobdan
  chiqarilgan sut endi smena yopish hisobotida sabab bilan ko'rinadi va jamiga kiradi (ilgari yo'qotish sifatida yana bir marta chiqib ketardi).
- Smena yopish hisoboti: Qabul qilingan sut → (Ombordan olindi, Jami) → Sarflandi (yog'li / yog'siz) → Separator qaymog'i → Sotuvga o'tkazildi → Hisobdan chiqarildi
  (sabab) → Omborda qoldi → Jami → Yo'qotish. Bo'lmagan istisnolar (0) ko'rsatilmaydi. Panelda smena sahifasida ham shunday.

## Yaya 2.0 — Bosqichlarda xomashyo saqlanmaydi, Texnolog: Sotuvga o'tkazish, "Ko'rdim", 2026-12-04
- **Umumiy qoida**: Ishlab chiqarish, Quyish, Qadoqlash, Qayta ishlash bosqichlarida sut, xomashyo, idish, etiketka, toza qaymoq saqlanmaydi — ular doim o'z omboridan
  sarflanadi (o'z omboriga qaytadi). Ilgari oldingi bosqichda ozgina etiketka bo'lsa, hammasi o'sha bosqichdan olinib, u yer manfiyga tushardi ("Etiketka ... manfiy
  qoldiqqa tushdi"). Bosqichlarda faqat ular yasagan narsa (quyma va h.k.) turadi.
- Bir martalik: bosqichlarda qolib ketgan xomashyo / idish / etiketka o'z omboriga ko'chirildi, bosqichdagi minus o'z omboridan yopildi (Topshirish hujjatlari,
  izohi "... bosqichda saqlanmaydi"). O'z omborida yetmagan qator o'z joyida qoldi.
- **Texnolog — Sotuvga o'tkazish** (ilova → Ombor, "Hisobdan chiqarish" yonida, faqat smena ochiq bo'lsa): yog'li yoki yog'siz sut va miqdor → "O'tkazish". Sut
  darhol Tayyor mahsulot omboriga o'tadi (omborchi qabul qilishi shart emas) va Oddiy savdoda sotiladi (narxi Narx turlarida qo'yiladi). Yog'siz sut ishlatilgandek
  hisoblanadi — smenada separator qaymog'i kiritiladi. Smena yopish hisobotida yangi qator: "Sotuvga o'tkazildi" (yog'li / yog'siz); yo'qotish = qabul − (sarflangan +
  separator qaymog'i + sotuvga o'tkazilgan).
- **Ogohlantirish "Ko'rdim"**: bir marta bosilgandan keyin o'sha odamga boshqa chiqmaydi (serverda eslab qolinadi, har qanday qurilmada). Rahbarlar ro'yxatida
  sababi yo'qolguncha turadi.
- **"Daromad va xarajat moddalari" loyihadan butunlay olib tashlandi.** Foyda-zarar qatorlari manbaning o'z nomi bilan yoziladi: kompaniya daromad /
  xarajatlari — Moliya → Tranzaksiya turlari ("Boshqa" turining nomi qator bo'ladi, nomi o'zgarsa o'tgan yozuvlar ham o'zgaradi); hisobdan chiqarish —
  faqat sabab tanlanadi, tannarxi "Hisobdan chiqarish — sabab nomi" qatorida zarar sifatida ko'rinadi (texnolog / qayta ishlash sabablari ham shunday);
  inventarizatsiya kamomadi / ortiqchasi, savdo tushumi, tannarx va boshqa tizim qatorlari avtomatik. Sabablardan "Xarajat moddasi" maydoni,
  eski "Xarajat" / "Boshqa kirim" kiritish yo'llari olib tashlandi. Eski bazadagi yozuvlar o'z modda nomi bilan qoladi, eski hisobdan chiqarishlar
  sabab nomini oladi; eski zaxira fayllari ham tiklanadi.

## Yaya 2.0 — Balanslar bo'limi va Balanslarni o'rnatish, 2026-12-03
- **Balanslar** — yangi bo'lim (Moliya yonida): Xonadonlar, Ta'minotchilar, Mijozlar, Agentlar, Xodimlar, Kontragent, Balanslarni o'rnatish. Har bir sahifa tepasida
  jami "Bizga qarz", "Biz qarzmiz" va umumiy balans (+ bizga qarz, − biz qarzmiz); qidiruv va Hammasi / Bizga qarzlar / Biz qarzmiz / Nol filtri. Bu yerda yangi
  kontragent qo'shilmaydi — ular o'z bo'limlarida.
- Xonadonlar, Ta'minotchilar, Xodimlar qatorida **To'lov qilish** — Kassa "Yangi chiqim" oynasi o'sha tur va kontragent tanlangan holda ochiladi (Asosiy kassa);
  Mijozlar va Agentlarda **Pul olish** — "Yangi kirim". Kontragent sahifasida har bir kontragentning barcha rollari bo'yicha umumiy balansi (tugmasiz).
- **Balanslarni o'rnatish**: hujjatlar ro'yxati (BO-n, sana va vaqt, kimlar va qancha, izoh) va **Yaratish** — izoh, qidiruvdan istalgancha kontragent (rol bilan),
  har birida "Tizimda", "Haqiqat" va avtomatik "Farqi". Saqlangach balans shu "haqiqat"dan davom etadi; hujjatni sabab bilan bekor qilish mumkin (balanslar qaytadi).
- Olib tashlandi: Sut yig'ish → "Qarzlar va to'lovlar" (qarzlar endi Balanslar → Xonadonlar, to'lovlar Kassa → Chiqim), Moliya → eski "Balanslar", hamma eski
  boshlang'ich qoldiq maydonlari va Kassadagi "Boshlang'ich qoldiq" tugmasi. Xonadon kartasidagi "To'lov" tugmasi Kassa chiqim oynasini ochadi.
- Ilova: "Qarzlar" va "To'lovlar" bo'limlari olib tashlandi (yig'uvchining "To'lovlarim" qoladi).

## Yaya 2.0 — Kassa: Kirim / Chiqim va Tranzaksiya turlari, 2026-12-03
- **Kassa** (Moliya → Kassa; ilova va monoblokda yangi "Kassa" bo'limi): tepada jami pul va har bir kassa — har birida Naqd / Karta / O'tkazma qancha.
  Pastda kompaniya kassalaridagi hamma harakat (qaysi bo'limdan bo'lmasin): Kirim yoki Chiqim, summa, to'lov turi, to'lov usuli, kontragent; kassa, Kirim / Chiqim,
  tur va sana bo'yicha filtr. Har bir yozuv hujjat kabi ochiladi ("Tranzaksiya ma'lumotlari"): kontragent balansi oldin / o'zgarish / keyin va **Bekor qilish** (sabab bilan,
  hammasi teskari yoziladi). Oddiy savdo va dalada qilingan xonadon to'lovi o'z joyidan bekor qilinadi.
- **Yangi Kirim / Chiqim** (panelda yon oyna, ilovada alohida ekran): kassa, to'lov turi, to'lov usuli, summa, izoh. Tur kontragentli bo'lsa (Mijoz to'lovi, Agent to'lovi,
  Ta'minotchiga to'lov, Xodimga to'lov, Xonadonga to'lov...) — faqat o'sha bo'lim kontragentlari ro'yxati chiqadi va uning balansi o'zgaradi (oldin → keyin ko'rinadi).
  "Xonadonga to'lov" sut hisobidagi to'lov ham bo'ladi (Xonadon to'lovlaridan bekor qilinsa — tranzaksiya ham bekor bo'ladi). "Agent to'lovi" agent qo'lidagi naqddan oladi.
- **Tranzaksiya turlari** (Moliya → Tranzaksiya turlari): qo'shish, tahrirlash, o'chirish. Har bir turda yo'nalish (Kirim / Chiqim) va kim: Kontragent (Mijoz / Ta'minotchi /
  Xodim / Agent / Xonadon — balansiga ta'sir qiladi) yoki Boshqa — kompaniya daromadi / xarajati, tur nomi Foyda-zararda alohida qator. Eski "Boshqa xarajat / daromad"
  va qo'shilgan xarajat moddalari tur bo'ldi. Ishlatilgan tur o'chirilmaydi — o'chirib qo'yiladi (yo'nalishi va bo'limi o'zgarmaydi).
- **Faqat ikki kassa: Asosiy va Seh.** Yig'uvchilar va boshqa qo'shimcha kassalardagi pul Asosiy kassaga o'tkazildi (to'lov usuli bo'yicha), kassalar yopildi.
  Yig'uvchi xonadonga dalada to'lasa — pul Asosiy kassadan chiqadi. Yangi kassa ochish tugmasi olib tashlandi.
- **Agent kassalari Kassada ko'rinmaydi** — agent qo'lidagi naqd Agent bo'limida (agent kartasi, "Ombor va kassa"); kontragent kartasida agent balansiga qo'shiladi.
  "Kassadan kassaga" — faqat kompaniya kassalari orasida.
- **Kassani sanash olib tashlandi** (eski sanoq hujjatlari Hujjatlarda qoladi). Eski "Xarajat" / "Boshqa kirim" tugmalari o'rniga Kirim / Chiqim.
- **Oddiy savdo kassasi** (Savdo sozlamalari): oddiy savdoning naqd puli shu kassaga tushadi va qaytarishda shu kassadan beriladi (odatda Seh kassa); karta va o'tkazma — Asosiy kassaga.
- 117 ta test.

## Yaya 2.0 — Yaroqli / Yaroqsiz qayta ishlash, 2026-12-03
- **Mahsulot turi "Qayta ishlangan"** (Suzma 5%, Achigan qatiq...) — kg mahsulot; Narxlarda sotuvga yoqilsa sotiladi. Ombor turlarida unga ombor belgilanadi
  ("Qayta ishlangan" ombori) — belgilanmaguncha qayta ishlash ishlamaydi.
- **Yangi bosqich "Yaroqsiz qayta ishlash"** ("Yaroqli qayta ishlash" yonida). **Tex karta**: Vozvrat omboridan keyin ikki yo'l — Yaroqli va / yoki Yaroqsiz;
  har biriga "Qayta ishlangan mahsulot" tanlanadi. Vozvrat ombori va qayta ishlash bosqichlari ishlab chiqarish zanjiridan alohida
  (tayyor mahsulot omboridan Vozvratga "o'tkazish" yo'q — u yerga faqat muddati o'tgan qaytarish tushadi).
- **Qayta ishlash** (ilova va monoblok, yangi bo'lim; qayta ishlovchi, bosqich mas'uli yoki rahbar) — ikki qadam:
  - **Boshlash**: Vozvrat omboridan mahsulot va miqdori tanlanadi ("Hammasini tanlash" — hammasi); mahsulot bosqichga o'tadi.
  - **Yakunlash**: har bir mahsulot alohida — Tex kartadagi idish va etiketka "Yuvilgan" bo'lib o'z omboriga oxirgi xarid narxida qaytadi, qolgan tannarx
    netto og'irligicha "Qayta ishlangan" mahsulotga o'tadi (10 × Qatiq 5% 400 g, tannarxi 6 000 → idish 800, etiketka 260, 4 kg Suzma = 49 400, 1 kg 12 350).
    Kg miqdori o'zgartirilishi mumkin — umumiy tannarx o'zgarmaydi (3,8 kg chiqsa 1 kg 13 000). Chiqmagan idish / etiketka sababi bilan kiritiladi:
    tannarxi (oxirgi xarid narxi) kompaniya xarajatiga yoki tanlangan xodim hisobiga yoziladi — kg mahsulotga ham, idish narxiga ham tushmaydi.
  - Boshlangani bekor qilinsa mahsulot Vozvratga qaytadi; yakunlanganini faqat rahbar bekor qiladi (hammasi teskari).
- **Panel → Ishlab chiqarish → Smenalar → Qayta ishlash** (Yaroqli / Yaroqsiz / Hammasi): har bir QI-hujjat — nima olindi, nima chiqdi, yo'qotish, kim; tannarx faqat ruxsati borlarga.
- Qayta ishlash sabablari "Tannarxga" ta'sirida bo'lmaydi (faqat kompaniya xarajati yoki xodim hisobi). Yo'qotish sababi rad etilganda javob ikki marta yuborilib
  qoladigan xato tuzatildi. 114 ta test.

## Yaya 2.0 — Kontragentlar, "Agent" bo'limi, narxlar shaxslarga, 2026-12-02
- Reja: **docs/AGENT_ILOVA.md** — agent endi kompaniyaning asosiy mijozi (diller), alohida "Yaya Agent" ilovasi.
- **Kontragentlar** (panel): balansi bor hamma — xonadon, mijoz, ta'minotchi, xodim, agent. Ulardan biri ochilsa — o'zi kontragent bo'ladi
  (yoki "Kontragent — mavjudlardan tanlash": ismi, telefoni, manzili kontragentdan olinadi va o'zgarmaydi). "+ Kontragent" — bir nechta bo'lim belgilab
  ochiladi (masalan ham xonadon, ham mijoz). Kartada hamma akt-sverka birga va umumiy balans (musbat — bizga qarz); ism / telefon / manzil / joylashuv
  faqat kartada o'zgartiriladi va hamma bo'limga o'tadi. Narx turi kartaga qo'yilsa — odamning hamma ko'rinishiga ishlaydi.
- **Hisobotlar va harakatlarni tozalash** (Boshqaruv → Sozlamalar): yangi belgi — "Xonadonlar, ta'minotchilar va mijozlar ham o'chirilsin"
  (ularning kontragentlari ham; xodimlar va agentlar qoladi). Oldin avtomatik zaxira olinadi (3 kun).
- **Oddiy xodim / agent** — ilovaga kirmaydi (login va parol shart emas, faqat balansi); login va parol keyin Xodimlar / Agentlar bo'limida beriladi.
- **Yaya 2.0 ilovasi va monoblokdan agent ishlari olib tashlandi** ("Do'konlar", "Yuklama", kechki qabul) — keyin "Yaya Agent" build'iga o'tadi.
- **Panel → Agent** bo'limi: Agentlar (agent shu yerda qo'shiladi), Do'konlar, Buyurtmalar, Agentga sotuv, Agentdan qaytarish va to'lov, Ombor va kassa,
  2-narx, Agent ruxsatlari (qaytarish limiti, qarz limiti), Qaytarish limitlari va Buyurtma tavsiyalari (hali yuzaki), Mashinalar, Hisobotlar, Sozlamalar.
- **Rollar va Xodimlar** — faqat kompaniya xodimlari (agent roli va agentlar ko'rinmaydi).
- **Narxlar** endi shaxslarga: tanlangan kontragent → turkum (Barcha agentlar = **1-narx**, xodimlar, ta'minotchilar, xonadonlar) → Tanlanmagan mijozlar.
  Do'kon narxlari **Agent → 2-narx**ga o'tdi (minimal / tavsiya / maksimal, do'konlarga sotuvda); eski "Do'kon narxi" tavsiya narx bo'ldi (agent ilovasi ishga tushguncha do'konlarga sotuv yo'q — faqat agent oladi). 113 ta test.

## Yaya 2.0 — Mijozlar, xomashyo o'z omboridan, qisman mas'ul soddalashdi, 2026-12-01
- **Mijozlar** bo'limi: panelda (Savdo → Mijozlar) va monoblokda — ro'yxat, qidiruv, qo'shish / tahrirlash, balans, xaridlar va qaytarishlar.
  Kassada "Kim?" so'ralmaydi — hamma oddiy mijoz (xodim / ta'minotchi bilan birlashtirish keyin "Kontragentlar" bo'limida).
  Bitta mijozga alohida narx: Narxlar → Tanlangan mijozlar.
- **Xomashyo qayerdan sarflanadi**: bosqichda faqat o'zi chiqargan mahsulot turadi. Idish, etiketka, xomashyo — o'z omboridan
  (Ombor turlari; yoki xodim mas'ul bo'lgan boshqa ombordan), hech qachon bosqichning o'zidan emas. Oldingi bosqich chiqargan quyma — o'sha bosqichdan;
  ko'p sarflansa u yerda manfiyga tushadi (ogohlantirish bilan). Texnolog / quyuvchi ekranida idish qoldig'i ko'rinmaydi.
- **Qisman mas'ul**: uzun ro'yxat o'rniga 3 ta belgi — Kirim, Chiqim, Qoldiq (qoldiqni ko'radi va sanaydi). Eski belgilanganlar ishlayveradi. 112 ta test.

## Yaya 2.0 — Quyish limiti, Mahsulotlar tannarxi, Narx turlari, Hududlar, 2026-12-01
- **Texnolog**: "Bugungi rejalar"da donalik mahsulot nomlari ko'rinmaydi (faqat quyma). Rang: kulrang — boshlanmagan, sariq — jarayonda,
  to'q yashil — bajarildi (yoki ko'proq), och yashil — yakunlangan, lekin rejadan kam. Smena yopilganda faqat "Yopildi".
- **Quyish**: idish va etiketka soni chiqadigan dona soniga teng (qo'lda o'zgartirilmaydi, ma'lumot sifatida ko'rinadi; faqat Yangi / Yuvilgan bo'linadi).
  Quyma qatorida "Bosqichda: N kg". **Quyish limiti** (Bosqichlar sahifasi): nettodan −10 / +20 gr (hozircha bitta umumiy diapazon).
  Chegaradan chiqsa ogohlantirish, 3 soniyadan keyin "Baribir saqlash" → admin tasdig'iga; rad etilsa hammasi shu bosqichda qoladi.
  "Yo'qotish sabablari"dagi "Quyish" bo'limi olib tashlandi.
- **Ombor → Mahsulotlar tannarxi**: har bir partiya — qayerda, holati (Faol / Sotilgan / Ishlatilgan / O'chirilgan), kirim sanasi, miqdor,
  QX siz tannarx (qo'shimcha xarajatlarsiz), tannarx, jami; filtrlar va sahifalash. Qo'shimcha xarajat endi har partiyada alohida saqlanadi
  (eski partiyalarda QX siz = tannarx).
- **Inventarizatsiya**: ortiqcha chiqsa tannarxi so'raladi (oxirgi kirim narxi tavsiya qilinadi); summani ko'rmaydigan xodim faqat qoralama saqlaydi.
- **Boshlang'ich qoldiq** hamma joydan olib tashlandi (ombor, kassa, xodim, ta'minotchi, do'kon, sut yetkazuvchi); eski summalar hisobotlarda qoladi.
  O'rniga keyinroq "Balanslarni o'rnatish" bo'limi.
- **Mahsulotlar**: qidiruv, Turi / Turkum / Ombor bo'yicha filtr; Turkum ro'yxatdan tanlanadi (+ yangi turkum). "Sotuvda mavjud" belgisi olib tashlandi.
- **Yuklama**: omborchi buyurtmada yo'q mahsulotni ham qidirib zaxira sifatida qo'shadi.
- **Narxlar** qayta tuzildi: narx turlari ro'yxati → "Narxlash": nomi, kimlarga (Turkum: do'kon turi / barcha do'konlar / xodimlar / ta'minotchilar /
  xonadonlar; Tanlangan mijozlar; Tanlanmagan mijozlar), har mahsulotga narx va "Sotuvda mavjud" (belgilansa narx majburiy; belgilanmasa agentning
  sotuv / buyurtma / qaytarish ro'yxatida va kassada chiqmaydi). Agent va bitta do'kon narxlari olib tashlandi; eski umumiy / tur / chakana narxlar
  narx turlariga o'tkazildi. Oddiy sotuvda mijoz tanlansa — uning narxi (yangi mijozga "Xodim / Ta'minotchi / Xonadon" belgisi).
  Narx kiritilgandan keyin katakning oqarib qolishi yo'q.
- **Hududlar**: Savdo sozlamalarida ro'yxat (tartib, tahrir); do'kon formasida tanlanadi. 110 ta test.

## Yaya 2.0 — Tex kartada har bir bosqichga qo'shimcha xarajat, 2026-11-30
- Tex kartada yoqilgan har bir bosqichga (Issiqxona, Sovuqxona, Qopqoq yopish, Tayyor mahsulot ombori... va Quyish / Qadoqlash) **Qo'shimcha xarajat**
  tanlanadi ("Qo'shimcha xarajatlar" turlaridan, 1 dona uchun). U mahsulot tannarxiga qo'shiladi va bajargan xodim(lar)ga ishbay sifatida yoziladi.
  Tanlanmasa — bosqichdan o'tadi, pul sarflanmaydi ("kim bilan qildingiz" ham so'ralmaydi). Ishlab chiqarish bosqichida yo'q (u quyma kg da ishlaydi).
- Bosqichning o'zidagi "Ishbay haq" maydoni olib tashlandi; jonli bazadagi bosqich narxlari (masalan Qopqoq yopish 90) shu nomli xarajat turiga
  aylantirilib, shu bosqich yoqilgan hamma Tex kartalarga qo'yildi. 106 ta test.

## Yaya 2.0 — Bitta "Tayyor mahsulot ombori", 2026-11-30
- Ikkinchi "Tayyor mahsulot ombori (4)" (Ombor turlari o'zi yaratgan, bosqich bilan bir xil nomli) birlashtirildi: tayyor mahsulotlar ombori endi
  "Tayyor mahsulot ombori" bosqichi; (4) dagi qoldiq o'z tannarxida unga o'tkazildi (o'tkazma hujjati bilan), mas'ullari unga ham mas'ul bo'ldi,
  (4) o'chirildi (tarixi saqlanadi). Manfiyga ruxsat — avvalgi ombordagidek. Bundan keyin ikkinchisi yaratilmaydi. 104 ta test.

## Yaya 2.0 — Oxliq: Sovuqxonadan ham, 2026-11-30
- Oxliqqa tayyor mahsulot faqat "Tayyor mahsulot ombori"dan emas, u turgan istalgan o'zgarmas bosqichdan (Sovuqxona, Qopqoq yopish...) ham olinadi
  (Vozvrat omboridan — yo'q). Mahsuloti bor joy birinchi ochiladi; bir nechta joy bo'lsa tepada tanlanadi. 102 ta test.

## Yaya 2.0 — Texnolog oynasi: Umumiy sut, separator qaymog'i istalgan payt, 2026-11-30
- Texnolog oynasining tepasida **UMUMIY** (kg) = smenadagi Yog'li sut + Yog'siz sut + Separator qaymog'i; pastida shu uchtasi alohida.
- **"+ Separator qaymog'i"** — istalgan payt klaviatura bilan kiritiladi (o'zgartirish, o'chirish mumkin); darhol Umumiyga qo'shiladi.
  Smena yopilganda qayta so'ralmaydi: yopishda separatsiya shu raqam bilan o'zi o'tkaziladi (qaymoq qat'iy narxda, qolgan xarajat yog'siz sutga).
  Kiritilmagan bo'lsa va yog'siz sut ishlatilgan bo'lsa — yopish oynasida so'raladi.
- **"+ Qo'shish"** — barcha "Tayyorlash" (quyma) tarkiblari: rejada bo'lsa ham, bugun allaqachon qilingan bo'lsa ham; tanlansa darhol topshiriq oynasi ochiladi.
  Bir smenada bitta quyma ikki marta qilinsa, smena hisobotida "1-partiya", "2-partiya" deb ko'rinadi. 101 ta test.

## Yaya 2.0 — Quyish va qadoqlash Tex kartada (tarkibsiz), 2026-11-30
- **Quyish va Qadoqlash uchun tarkib yo'q.** Mahsulotning Tex kartasida shu bosqich yoqilsa, so'raladi: **Nima quyiladi** (odatda Ishlab chiqarish
  quymasi; sotib olingan mahsulotni qadoqlashda — o'sha mahsulot), **Idishi**, **Etiketkasi** va **Ish bay haq** ("Qo'shimcha xarajatlar" turlaridan;
  turning narxi o'zgarsa, hamma mahsulotda o'zgaradi). 1 donaga: quyma netto og'irligicha + 1 idish + 1 etiketka. Idish tanlanmasa saqlanmaydi.
- **Tarkiblar** endi faqat quyma (Tayyorlash) va Separatsiya uchun. Bazadagi qo'lda yozilgan quyish / qadoqlash / qayta ishlash tarkiblari o'chirildi:
  ularning idishi, etiketkasi va ish haqi turi Tex kartaga ko'chirildi; tugallanmagan topshiriqlari bekor qilindi (hali hech narsa yozilmagan edi).
- **"Yaroqsiz qayta ishlash"** bosqichi, **"Qayta ishlash"** tarkib turi va **"Qaytgan mahsulot" / "Qayta ishlangan"** mahsulot turlari olib tashlandi
  (keyingi qismda qayta ko'riladi). Shu turdagi mahsulotlar "Boshqa" bo'ldi. Bosqich ishlatilgan bo'lsa — o'chmaydi, nofaol bo'ladi.
- Quyish topshirig'ining vaqt chegarasi (daqiqa) hozircha Tex kartada yo'q. 101 ta test.

## Yaya 2.0 — Oxliq, idish statuslari, Tex kartada idish, 2026-11-30
- **Oxliq** (ilovada omborchi uchun yangi bo'lim, panelda Ombor → Oxliq): texnolog ombordan olgan tayyor mahsulotlar sotuvga o'xshab kiritiladi
  (mahsulotni bosish, savat, Saqlash). Mahsulotlar ombordan chiqadi; idishi va etiketkasi **"Yuvilgan"** statusi bilan Idish omboriga
  oxirgi xarid narxida qaytadi; qolgan tannarx netto og'irlik bo'yicha **Oxliq** (kg) bo'lib texnolog bosqichiga o'tadi
  (masalan 2 × 5% qatiq + 3 × 25% smetana → 2 kg, 25 700 so'm, 1 kg 12 850). Texnolog uni topshiriqda qo'shimcha xomashyo sifatida ishlatadi.
  Bekor qilish — aniq teskari (Oxliq yoki yuvilgan idish ishlatilgan bo'lsa bekor qilinmaydi). Ruxsat: to'liq mas'ul yoki "Oxliqqa berish" belgisi bor qisman mas'ul.
- **Idish va etiketka statuslari:** Yangi / Yuvilgan. Qoldiqlarda status alohida ko'rinadi (masalan "Yangi 90 · Yuvilgan 5") va filtrlanadi.
  Ta'minotchiga faqat yangi idish qaytariladi.
- **Tex kartada idish va etiketka:** har bir tayyor mahsulotga tanlanadi. Quyishda idish va etiketka Tex kartadan olinadi
  (tarkibdagi idish qatori o'rniga; umumiy quyish tarkibiga o'zi qo'shiladi).
- **Quyish oynasida:** idish va etiketka nomining o'ng tepasida kichik belgi — **Yangi** (yashil) yoki **Yuvilgan** (ko'k). "⇄ Yuvilgan" tugmasi bilan
  nechtasi yuvilganligi yoziladi, qolgani Yangi (aralash: "Yangi 6 · Yuvilgan 4"). Yuvilgan yetmasa — xato. 103 ta test.

## Yaya 2.0 — Mas'ul shaxs turlari, 2026-11-30
- Ombor, bosqich va kassada mas'ul endi ikki xil (docs/MASUL_SHAXS.md):
  **To'liq mas'ul** — qoldiqni real vaqtda ko'radi, hamma amalni qiladi, inventarizatsiya, kamomadga javobgar;
  **Qisman mas'ul** — faqat belgilangan amallar (Kirim / Chiqim / Boshqa ro'yxatidan), qoldiqni ko'rmaydi, hujjatlardan faqat o'zinikini ko'radi.
- Mas'ullar oynasi (ombor, bosqich, kassa tahrirlashda): xodim qo'shish, To'liq / Qisman, qismanga amallar va andozalar ("Faqat kirim", "Faqat chiqim",
  "Kirim va chiqim (qoldiqsiz)"). Ro'yxatlarda qisman mas'ullar "(qisman)" deb belgilanadi. Bitta joyda bir nechta to'liq va qisman mas'ul.
- Qisman mas'ul qoldiqdan ko'p olmoqchi bo'lsa — faqat "omborda yetarli emas" (necha dona borligi aytilmaydi).
- O'tkazmani faqat to'liq mas'ul yoki "O'tkazmani qabul qilish" belgisi bor qisman mas'ul qabul qiladi (xabar ham faqat ularga).
- Inventarizatsiya kamomadi faqat shu joyning to'liq mas'uliga yoziladi (har safar tanlanadi).
- Quyish oynasida quyma qatori yonida "Bosqichda hozir: …" (har 10 soniyada yangilanadi). Ilovada qisman mas'ul joylar qoldiqsiz ko'rinadi, ulardan berish mumkin.
- Hozirgi barcha mas'ullar to'liq mas'ul bo'lib qoldi. 101 ta test.

## Yaya 2.0 — Savdolar (monoblok), 2026-11-30
- Ilovada (monoblok) yangi **Savdolar** bo'limi: tepada **Sotuv / Qaytarish** almashtirgichi va qidiruv (mijoz yoki raqam); ro'yxatda raqam, holati
  (Yakunlangan / Bekor qilingan), mijoz, jami, sana. Faqat oddiy sotuvlar — agentlar sotuvi bu yerda ko'rinmaydi.
- Tanlangan hujjatning **cheki** o'ngda: sotuvchi, mijoz, telefon, sana, mahsulotlar, jami, to'lovlar, mijoz balansi oldin / keyin.
- **Chop etish**, **Bekor qilish** (sabab bilan: mahsulot omborga qaytadi, pul kassadan chiqadi yoki mijoz balansi tiklanadi; kassada pul yetmasa — bekor qilinmaydi)
  va sotuvdan **Qaytarish** — Sotuv ekraniga o'tib, shu savdoning mijozi va mahsulotlari bilan qaytarish oynasi ochiladi. 99 ta test.

## Yaya 2.0 — Oddiy sotuv (monoblok), 2026-11-30
- Ilovada (monoblok) yangi **Sotuv** bo'limi: chapda mahsulotlar (qidiruv yoki ro'yxatdan tanlash, narxi va qoldig'i bilan), o'ngda mijoz va savat.
- **Mijoz** ixtiyoriy: qidirish yoki yangi qo'shish (ism, telefon); tanlansa balansi (qarzi) ko'rinadi. Qarzga sotish uchun mijoz shart.
- **Savat**: − / + yoki miqdorni bosib klaviaturadan kiritish, o'chirish, tozalash; umumiy miqdor va jami hisoblanadi.
- **Sotish**: to'lov oynasi — Jami va Qoldiq; summani yozib Naqd / Karta / Bank / Qarzdorlik tugmalari bilan bir necha usulda to'lash; Yakunlash.
  Naqd — Seh kassaga, karta va bank — asosiy kassaga, qarzdorlik — mijoz balansiga. Mahsulot o'z omboridan chiqadi (FIFO), foyda-zararga yoziladi.
- **Qaytarish**: Toza (o'z omboriga, status "Yangi") yoki Muddati o'tgan (Vozvrat omboriga, status "Muddati o'tgan"). Mijoz tanlangan bo'lsa qarzidan ayriladi,
  aks holda pul kassadan qaytariladi (to'lov turlari bilan).
- Amaldan keyin **chek** chiqadi (chek sozlamalari bilan bir xil; do'kon o'rnida mijoz, agent o'rnida sotuvchi, mashina chiqmaydi).
- Savdo → Narxlar: yangi **"Oddiy sotuv"** narxi ustuni (bo'sh bo'lsa umumiy narx olinadi).
- Yangi ruxsat "Sotuvchi: oddiy sotuv (monoblokda)" — Omborchi va Menejer rollariga berildi. 98 ta test.

## Yaya 2.0 — Ta'minot bo'limi, 2026-11-29
- Panelda yangi **Ta'minot** guruhi: Xaridlar, Qaytarish, Ta'minotchilar (Moliyadagi "Yetkazib beruvchilar" shu yerga ko'chdi, ma'lumotlari saqlandi).
- **Xarid**: sana, ta'minotchi; mahsulotni qidirib qo'shish — mavjud miqdor, qaysi omborga tushishi, kirim narxi (yonida shu ta'minotchidan oxirgi narx), jami.
  Har bir mahsulot o'z turidagi omborga yangi partiya bo'lib tushadi — tannarx FIFO. Sut (yig'uvchilar suti va asosiy sut) ta'minotdan olinmaydi.
- **To'lov**: bir nechta to'lov qo'shish mumkin — kassa (asosiy, seh, agentlar kassasi) va to'lov turi bilan; to'lanmagani ta'minotchiga qarz.
  Pastda: Balans, Summa, To'landi, Qarz, Keyingi balans.
- **Ta'minotchiga qaytarish**: ta'minotchi, sabab, mahsulot, miqdor, narx (oxirgi xarid narxi, o'zgartirish mumkin); mahsulot o'z omboridan chiqadi,
  ta'minotchi qarzidan ayriladi, tannarx bilan farq foyda-zararga yoziladi.
- Xarid va qaytarishni **bekor qilish** mumkin: mahsulot qaytadi / chiqadi, to'lovlar o'z kassasiga qaytadi, balans tiklanadi (mahsulot ishlatilgan bo'lsa — yo'q).
- **Ta'minotchilar**: balans (biz qarzdormiz / bizga qarzdor), xaridlar soni, oxirgi xarid; qo'shish, tahrirlash, to'lov, akt-sverka; hujjati va balansi yo'qlarini o'chirish.
- Yangi ruxsatlar: "Ta'minot: ko'rish" va "Ta'minot: boshqarish" (Menejer roliga berildi). 96 ta test.

## Yaya 2.0 — Savdo 11.6: hisobotlar, 2026-11-29
- Savdo → **Hisobotlar** (davr va agent bo'yicha filtr):
  - **Buyurtma ↔ sotuv** — har bir do'kon va mahsulot: buyurtma, sotildi, farq (ko'p — yashil, kam — qizil), tashrif bo'lmagani; agentlar bo'yicha jami va bajarilish %.
    "Tavsiya" ustuni tavsiya qoidasi qo'shilgach to'ladi.
  - **Sotuv** — agentlar, mashinalar, do'konlar, mahsulotlar yoki kunlar kesimida: sotildi, qaytarildi, sof sotuv, naqd / karta / bank; tannarx va foyda faqat
    "Tannarxni ko'rish" ruxsati borlarga.
  - **Do'konlar qarzi** — har bir agentga biriktirilgan do'konlar: umumiy qarz va har bir do'kon (limitdan oshgani qizil, oxirgi tashrif / to'lov). Mashina bo'yicha qarz yo'q.
  - **Do'kon akt-sverkasi** — boshlang'ich qoldiq, har bir sotuv / qaytarish / to'lov mahsulotlari bilan, qoldiq.
  - **Qaytarishlar** — do'konlar va mahsulotlar bo'yicha qaytish %.
  - **Do'kon analitikasi** — tashriflar, sof sotuv, o'rtacha, qaytish %, buyurtma bajarilishi, qarz, oxirgi tashrif. 93 ta test.

## Yaya 2.0 — Savdo 11.5: kechki qaytarish, kassa topshirish, statuslar, 2026-11-29
- Savdo → **Kunlik yopilish**: har bir agent bo'yicha yuklandi, tashriflar, sotildi, qaytarildi, naqd / karta / bank, kassaga topshirdi, kassasida, mashinada, qaytarish holati.
- **Omborga qaytarish**: agent ilovasidan mashinadagi hamma mahsulotni yuboradi (toza — o'z omboriga, muddati o'tgan — Vozvrat omboriga).
  Omborchi (panel yoki monoblok) **qabul qiladi yoki rad etadi** — sanash va farq yozish yo'q. Qabul qilinmaguncha mahsulot mashinada, agentda "Qabul kutilmoqda".
- **Kassaga topshirish**: agent summani (hammasi yoki bir qismi) yuboradi; kassir **qabul qiladi** (asosiy kassaga) yoki **rad etadi** (agent kassasida qoladi). Kamomad tushunchasi yo'q.
- **Agentning hisobdan chiqarishi**: agent o'z mashinasidagi (yangi yoki muddati o'tgan) mahsulotni sabab tanlab hisobdan chiqaradi; "xodim aybi bilan" sabab agent balansiga yoziladi.
- **Agent balansi** kassadan va ish haqidan alohida; bugungi ish, hisobot jadvallari va mashina qoldig'i bilan birga ko'rsatilmaydi. Akt-sverka faqat ko'rish uchun (Agentlar → Akt-sverka); qo'lda yozuv yo'q.
- **Statuslar**: "Yangi" va "Muddati o'tgan". Do'kondan qaytgan har bir mahsulot "Muddati o'tgan" (Vozvrat omborida ham, qayta ishlovchi olguncha);
  ishlab chiqarilgan va mashinada sotilmay qolgani "Yangi". Ombor → Qoldiqlar: Status ustuni va filtri; agent ilovasida mashina qoldig'i statusi bilan.
- Ertalab agentga yuklama berilgach, o'sha kunning buyurtmasini hech kim (panel ham) o'zgartira yoki bekor qila olmaydi.
- Do'kondagi sotuv va qaytarish endi **foyda-zarar**ga yoziladi (savdo tushumi va sotilgan mahsulot tannarxi). 92 ta test.

## Yaya 2.0 — Savdo 11.4: do'kondagi ish (agent ilovasi), 2026-11-29
- Agent ilovasi → **Do'konlar**: "Bugungi yo'nalish" (bugungi buyurtmali do'konlar; joylashuvga ruxsat berilsa eng yaqindan) va boshqa do'konlar.
  Do'konni **chapga sursa** Google xaritada yo'l ochiladi. Tashrif qilinganlar ✓ / ⏭ bilan pastga tushadi.
- Do'konni ochganda **tashrif**: 1) Qaytarish (muddati o'tgan) — har biridan o'tgan safar sotilganidan ko'p emas, o'tgan sotuv narxida qarzdan ayriladi,
  mashinaning alohida "muddati o'tgan" omboriga tushadi; 2) Sotuv — bugungi buyurtma tayyor ro'yxat, o'zgartirish mumkin, ortig'i faqat zaxiradan
  (boshqa do'konlar buyurtmasidan emas); 3) To'lov — naqd agent kassasiga, karta / bank asosiy kassaga; **Tashrif yakuni** — oldingi qarz, qaytarildi,
  sotildi, to'landi, qolgan qarz bitta ekranda. Yakunlangach keyingi buyurtma ekrani o'zi ochiladi.
- **Tashrif bo'lmadi**: sabab tanlanadi; bugungi buyurtma ertaga ko'chadi yoki bekor bo'ladi (mahsuloti zaxiraga tushadi).
- Hammasi **internetsiz** ishlaydi: tashrif navbatda turadi, ro'yxatda ⏳ bilan bajarilgan ko'rinadi, mashina qoldig'i va qarz shu zahoti o'zgaradi.
- Buyurtma holati: to'liq berilsa "Yetkazildi", kam berilsa "Qisman". Tashrif hujjatlari ombor bo'limidan bekor qilinmaydi. 91 ta test.

## Yaya 2.0 — Savdo 11.3: ertalabki yuklama, zaxira, cheklar, 2026-11-29
- Savdo → **Yuklama** (panel) va ilovada **Yuklama** bo'limi (omborchi, monoblok): bugungi agentlar; agentning do'konlari, buyurtmalari,
  summasi va qarzi; mahsulotlar bo'yicha buyurtma, yuklangani va ombordagi qoldiq.
- Omborchi buyurtma uchun miqdor va **zaxira** kiritib "Agentga yuborish" ni bosadi: Ombor → Mashina o'tkazmasi (sotuv emas).
  Omborda yetmasa yuborilmaydi. Mahsulot agent qabul qilmaguncha ombordan chiqmaydi.
- **Agent ilovasida** yuklama chiqadi: "Qabul qildim" (mahsulot mashinaga o'tadi, bugungi buyurtmalar "Yuklandi") yoki "Rad etish" (sababi bilan) —
  omborchi to'g'irlab qayta yuboradi. Qabul qilinmagan yuklamani omborchi bekor qila oladi.
- **Cheklar (80 / 58 mm)**: har bir do'kon uchun (mahsulot, narx, summa, oldingi va keyingi qarz, imzo) va agent uchun jami (zaxira, do'konlar ro'yxati).
  Yuborgach o'zi chop etiladi (monoblok printeri); istalgan payt qayta chop etish mumkin.
- Savdo sozlamalari → **Chek sozlamalari**: qatorlarni ↑ ↓ bilan tartiblash, ko'rsatish / yashirish, eni, shrift, yuqori va pastki matn, namuna.
- Yangi ruxsat "Omborchi: agentlarga yuklama berish" — Omborchi va Menejer rollariga berildi. 90 ta test.

## Yaya 2.0 — Savdo 11.2: buyurtmalar va reja, 2026-11-29
- Savdo → **Buyurtmalar**: yetkazish sanasi, agent, holat va do'kon bo'yicha filtr; mahsulotlar bo'yicha jami; panelda yangi buyurtma,
  tahrirlash, bekor qilish. Har bir buyurtmada qaysi kun rejasiga tushishi va qachongacha o'zgartirish mumkinligi ko'rinadi.
- Bir do'konga bir sanaga bitta buyurtma; do'konning keyingi tashrif sanasi buyurtma sanasiga o'zi o'zgaradi.
- **Agent ilovasi** — yangi "Do'konlar" bo'limi: o'z do'konlari (keyingi tashrif, qarzi, buyurtmasi), do'konni ochib keyingi tashrif uchun buyurtma
  berish yoki o'zgartirish. Internet bo'lmasa buyurtma navbatda turadi va keyin o'zi yuboriladi (ikki marta yozilmaydi).
- Agent faqat o'z do'koniga, kamida "tashriflar orasi" kundan keyingi sanaga va qulf vaqtigacha yoza oladi; panel qulfdan keyin ham o'zgartira oladi.
- **Reja** endi = buyurtmalar (yetkazishdan "N kun oldin", Savdo sozlamalari) + qo'lda qo'shilgan (zaxira, oddiy sotuv). Reja sahifasida ikkalasi alohida ustunda.
- Tuzatish: menejer Savdo sahifalarini ko'ra olmas edi (ko'rish ruxsatlarining biri yetarli bo'lishi kerak edi). 89 ta test.

## Yaya 2.0 — Savdo 11.1: do'konlar, agentlar, mashinalar, narxlar, 2026-11-29
- Panelda yangi **Savdo** guruhi: Do'konlar, Agentlar, Mashinalar, Narxlar, Savdo sozlamalari (reja: docs/STAGE11.md).
- **Do'konlar**: egasi, telefon, manzil, hudud, turi, agenti, keyingi tashrif sanasi, qarz limiti, boshlang'ich qarz; xaritada belgilash;
  filtrlar; bir nechta do'konni birdan agentga biriktirish; Excel eksport / shablon / import (avval tekshiriladi).
- **Rollar**: yangi "Agent" va "Supervayzer". (Bo'limlar bo'yicha ruxsatlar va xodimga istisnolar — keyinroq, ruxsatlar sahifasi qayta tuzilganda.)
- **Mashinalar**: har biri alohida ombor ("Mashina" turi); bir vaqtda bitta mas'ul agent, almashtirish tarixi saqlanadi; agent mashina omborining mas'uli bo'ladi.
- Har bir agentga **agent kassasi** o'zi ochiladi; **Seh kassa** qo'shildi.
- **Narxlar**: umumiy, agent, do'kon turi (qat'iy), aniq do'kon — eng aniqi ustun; jadvalda tahrirlash va Excel import. Narxni faqat "Sotuv narxlarini belgilash" ruxsati borlar (admin) o'zgartiradi.
- **Savdo sozlamalari**: do'kon turlari; keyingi buyurtma muddati, tashriflar orasi, buyurtmalar rejaga aylanishi va kun farqi, buyurtmani o'zgartirish muddati.
- Mashina ombori "Ombor turlari"ga biriktirilmaydi va mahsulot turi o'zgarganda undan mahsulot ko'chirilmaydi. 86 ta test.

## Yaya 2.0 — Ishlab chiqarish → Smenalar, 2026-11-28
- "Texnolog smenalari" endi **Smenalar**: Texnolog (smenalar), Quyish, Qopqoq yopish, Qayta ishlash (Yaroqli / Yaroqsiz) — bajarilgan
  topshiriqlar kim bajargani bilan; sana va **Xodim** bo'yicha filtr. "Amaldagi ishni o'chirish"da qayta ishlash bosqichlari ham bor.

## Yaya 2.0 — Ombor turlari, 2026-11-28
- Ombor → **Ombor turlari**: har bir tur qaysi mahsulot turlari (Xomashyo, Idish, Etiketka, Tayyor...) qaysi omborda turishini belgilaydi.
  Bitta turga bitta ombor (yoki "shu nomda yangi ombor yaratish"); bitta mahsulot turi bitta ombor turida. Boshida hozirgi tartibdan to'ldirildi.
- Mahsulot ochishda / tahrirlashda "Turi" ostida qaysi omborga tushishi ko'rinadi; Mahsulotlar ro'yxatida "Ombori" ustuni.
- Tur ombori yoki tarkibi o'zgarsa, mahsulotlar qoldig'i shu zahoti yangi omborga o'tadi. 82 ta test.

## Yaya 2.0 — Hisobotlar va harakatlarni tozalash, 2026-11-28
- Sozlamalarda yangi tozalash turi (o'sha 3 qadam: tushundim, misol, parol + "HISOBOTLARNI TOZALASH"): barcha hisobotlar,
  smenalar, topshiriqlar, rejalar, qoldiqlar, hujjatlar (boshlang'ich qoldiq, xarid, o'tkazish, hisobdan chiqarish, inventarizatsiya),
  balanslar va boshlang'ich qarzlar, kassa harakatlari, tasdiq kutayotganlar, ogohlantirishlar o'chadi.
  Mahsulotlar, omborlar, bosqichlar, tarkiblar, xodimlar, rollar, parollar, qurilmalar, monobloklar, xonadonlar va narxlar,
  ishbay haq turlari, kassalar, sozlamalar qoladi. Tiklash nusxasi 3 kun. Har bir jadval ikki ro'yxatdan birida (test tekshiradi). 81 ta test.

## Yaya 2.0 — O'z ombori, qidiruv, monoblok klaviaturasi, ishbay haq turlari, 2026-11-28
- Ombor → Qoldiqlar: "Topshirish" olib tashlandi.
- **Har bir mahsulotning o'z ombori turiga qarab** (xomashyo → Xomashyo ombori, idish va etiketka → Idish ombori, tayyor →
  Tayyor mahsulot ombori...; yo'q bo'lsa o'zi yaratiladi). Boshlang'ich qoldiqda "Turiga qarab" — har bir qator o'z omboriga.
  Turi o'zgarsa qoldig'i shu zahoti yangi omboriga o'tadi. Ishlab chiqarish xomashyoni o'z omboridan oladi. (Xaridlar — keyingi bosqichda.)
- Paneldagi barcha uzun ro'yxatlarda (mahsulot, xomashyo, idish, ombor, xodim) yozib qidirish va tanlash.
- Monoblok klaviaturasi: odatdagi 4×3 (1 2 3 / 4 5 6 / 7 8 9 / , 0 ⌫); ⠿⠿⠿ ni ushlab istalgan joyga surish, − / + bilan o'lcham.
- Texnolog ekrani: tarkiblar ro'yxati o'rniga "+ Qo'shish" — qidirib bugungi ishlab chiqarishga qo'shadi.
- Sozlamalar: tarkibda "tavsiya ko'rsatilsin", rejada "reja tavsiya bo'lib chiqsin".
- Alternativ / variant xomashyo: katta tugmalar o'rniga ⇄ belgisi — yarim oynada ro'yxat.
- **Qo'shimcha xarajatlar** (Ishlab chiqarish): ishbay haq turlari (Quyish, Qopqoq yopish...) bir marta kiritiladi, tarkibda tanlanadi;
  akt sverkada qaysi topshiriq va mahsulotdan olingani ko'rinadi.
- **Amaldagi ishni o'chirish** texnolog, quyuvchi, qopqoq yopuvchi va qadoqlash uchun (Texnolog smenalari sahifasida). 80 ta test.

## Yaya 2.0 — Sinxronlash tuzatildi, amaldagi smenalarni o'chirish, 2026-11-28
- **Xato tuzatildi:** ilova kimdir kirmagan holatda (monoblok ro'yxati yoki chiqib qayta kirish) sinxronlashni boshlasa,
  keyin internet bo'lsa ham hech narsa yuborilmas va yangilanmas edi — endi internet bo'lsa har bir yozuv darhol serverga ketadi,
  internet yo'q bo'lsa qurilmada saqlanib, internet qaytgach o'zi yuboriladi.
- Monoblokda bir xodimning yuborilmagan yozuvlari boshqa xodim nomidan hech qachon yuborilmaydi.
- **Amaldagi smenalarni o'chirish** (Sut yig'ish → Smenalar, faqat admin, parol bilan): qabul qilinmagan barcha smenalar
  yozuvlari bilan o'chadi, qabul qilinganlari qoladi; telefonlardagi nusxalar ham o'chadi; tiklash nusxasi 3 kun. 74 ta test.

## Yaya 2.0 — Reja, asosiy xomashyo, yangi smena yakuni (10-bosqich, 3-qism), 2026-11-27
- **Reja** va **Reja hisoboti**; texnologga "Bugungi rejalar" (quyma kg), quyuvchiga mahsulot bo'yicha reja soni.
- Tarkib: asosiy xomashyo tavsiyasi va nisbatdagi tavsiyalar (xira), boshqa xomashyo qo'shish; quyishda quyma bosqichdagidan ko'p emas.
- **Asosiy xomashyo** turi; "Sut ombori", "Yog'li sut"; "Xom sut (ombor)" turi olib tashlandi.
- **Separatsiya** alohida qadam; **qabul qilingan sut** yig'uvchi smenalaridan tanlanadi; yo'qotish to'liq kiritiladi;
  sut tanlangan smenalar tannarxida, yo'qotish asosiy xomashyo qiymati ulushiga ko'ra.
- Oflayn yozuvlar ro'yxati, qayta sinxronlash, bekor qilish; monoblok klaviaturasi sozlamasi. 73 ta test.

## Yaya 2.0 — Tex karta (10-bosqich, 2-qism), 2026-11-26
- Ishlab chiqarish xaritasi → **Tex karta**, faqat tayyor mahsulot uchun: "Ishlab chiqarish"da quyma mahsuloti (quyma
  tarkibi), "Quyish"/"Qadoqlash"da tarkib tanlanadi; bir quymadan bir nechta tayyor mahsulot.
- Umumiy quyish / qadoqlash tarkiblari (mahsulotni Tex karta bog'laydi). Quyuvchi quyma bo'yicha mahsulotni tanlaydi.
- Ishlab chiqarish bosqichida ishbay haq va "kim bilan" yo'q; ishbay faqat quyish, qadoqlash, qopqoq yopishda.
- Mahsulot belgilari: "Sotuv uchun mavjud", "Xomashyo".
- Reja (buyurtma asosida) — keyingi bosqichga. 72 ta avtomatik test.

## Yaya 2.0 — bosqichlar va ishlab chiqarish xaritasi (10-bosqich, 1-qism), 2026-11-25
- **Bosqichlar:** 10 ta bosqich ombor sifatida (o'zgaradigan / o'zgarmas, ishbay haq, mas'ullar, tartib); har bir
  mahsulotning ishlab chiqarish xaritasi; bosqichlar jurnali. Har bir amal oldingi bosqichdan oladi.
- **Haqiqiy tannarx:** manfiy qoldiqdan olingan mahsulot keyin kelgan mahsulot bilan haqiqiy tannarxda yopiladi (butun zanjir FIFO).
- **Texnolog:** sut Xom sut omboridan to'g'ridan-to'g'ri; separatsiya smena oxirida (yog'siz sutni oldindan ishlatish mumkin).
- **"Mening qo'limda" yo'q:** eski qoldiqlar bosqichlarga o'tdi; xodimga topshirish yo'q.
- **Variantli mahsulotlar** ("Zakvaska / 499"), Excel importda ham; Mahsulotlar sahifasida import tugmasi.
- **Laboratoriya** butunlay olib tashlandi. **Issiqxona taymeri** olib tashlandi. **Qopqoq yopish** — faqat miqdor.
- **"Bu ishni kim bilan qildingiz?"** — o'zi belgilangan; ish haqi teng bo'linadi.
- **Monoblok:** "Monoblokdan foydalanadi" belgisi, takrorlanmas PIN, katta raqam tugmalari.
- 70 ta avtomatik test (butun zanjir bosqichlar bilan qayta yozildi).

## Yaya 2.0 — omborgacha fokus, 2026-11-22
- Sotuv, qaytarish, mijozlar, narxlar, savdo sozlamalari, "Sotuvchi" roli, savdo hisobotlari va sotuv grafigi olib
  tashlandi (panel, ilova, server). 11–12-bosqichlarda distributsiya bilan yangi uslubda qaytadi.
- Bazadagi eski savdo ma'lumotlari saqlanib qoldi. Sotuvchilar tizimga kira olmaydi, bo'sh kassalari yopildi.
- Kassalar va to'lov turlarini boshqarish — **Moliya → Kassalar**ga ko'chdi.
- Muddati o'tgan mahsulot qayta ishlashga oddiy topshirish orqali boradi (tayyor ombor → "Muddati o'tganlar" → qayta ishlovchi).
- Bosh panel: "Savdo" bloki o'rniga sut va ishlab chiqarishga ketgan sut grafiklari; Balanslar'da mijozlar yo'q.
- 69 ta avtomatik test.

## Yaya 2.0 — butun zanjir (ERP), 2026-11-18 — 2026-11-21
Server va panel; mobil ilova brauzer versiyasida (`/app/`) sinalgan, APK hali yig'ilmagan. Batafsil: docs/ERP_PLAN.md.
- **Ombor:** omborlar va mas'ullar, partiyalar va FIFO, topshirish → qabul, hisobdan chiqarish (xodim hisobiga ham),
  inventarizatsiya (kamomad kim hisobiga — so'raladi), boshlang'ich qoldiq va Excel import; yig'uvchilar suti → bitta "Xom sut".
- **Ishlab chiqarish:** tarkiblar va alternativlar, texnolog smenasi, qaynatishdagi yo'qotishni tannarxga taqsimlash,
  separatsiya, nisbatdagi limitlar va **shartli limitlar** ("shu xomashyo ishlatilsa — X–Y kg") va rahbar tasdig'i; quyish va qopqoq (ishbay haq bo'linishi), issiqxona turish vaqti va
  kechikish ogohlantirishlari; muddati o'tganlarni qayta ishlash.
- **Savdo:** mijozlar, narxlar, sotuv, 80 mm chek, qaytarish turlari, qaytgan tannarx, muddati o'tgan siyosati, to'lovlar.
- **Moliya:** kassalar, xarajat va kirim, o'tkazmalar, yetkazib beruvchilar va xarid, oylik (avtomatik oklad, bonus,
  jarima, to'lov), foyda-zarar; xonadonlarga to'lov kassadan chiqadi (panelda kassa tanlanadi, yig'uvchi to'lasa —
  uning o'z kassasidan; bekor qilinsa pul qaytadi); **kassa nazorati** — kassani sanash (ortiqcha — kirim, kamomad —
  kim hisobiga, so'raladi); **Balanslar** sahifasi — kassalar, mijozlar, xonadonlar, yetkazib beruvchilar, xodimlar.
- **Ish joyi:** monoblok (PIN bilan almashish), internetsiz navbat.
- **Hisobotlar:** savdo, ishlab chiqarish, ombor harakati, yo'qotishlar, muddatlar, xodimlar; Excel; Bosh panel grafiklari.
- **Panel:** bo'limlar bo'yicha guruhlangan menyu va "Bosh panel".
- Panelda sahifani yangilaganda (masalan #pnl) bosh sahifaga qaytib ketish tuzatildi.
- 71 ta avtomatik test, jumladan butun zanjir va buxgalteriya muvozanati, xodimlarga summa sizmasligi, zaxira/tiklash.

## Yaya 2.0 — mustaqil nusxa (2026-11-16)
- Loyiha asl Yaya'dan ajratildi: oʻz reposi (`abdullayev7052-bot/Yaya_2_0`), oʻz serveri
  (https://yaya2-production.up.railway.app, Railway, Yevropa hududi) va oʻz bazasi.
- Ilova nomi "Yaya 2.0", paketi `uz.yaya2.collector` (Android va iOS) — asl Yaya ilovasini almashtirmaydi,
  telefonda uning yonida alohida oʻrnatiladi.
- Ilovaning standart serveri va APK yigʻishda logo olinadigan manzil yangi serverga oʻtkazildi.
- Mobil versiya 2.9.3 (20) oʻzgarmadi.

## 2.9.3 (20) — 2026-11-11
- Aloqa uzilib qolgan soʻrovlar avtomatik qayta yuboriladi (2 marta: 0,7 va 1,4 soniyadan keyin).
  Faqat xavfsiz takrorlanadigan soʻrovlar: barcha oʻqishlar va sinxron (takror yuborish ikki marta yozmaydi).
  Server aniq rad javobi bergan boʻlsa, qayta urinilmaydi.
- Natija: aloqa yomon joyda xonadonlar roʻyxati boʻshab qolmaydi, yopilgan smena ofisga tezroq yetadi.
- Server kodi oʻzgarmadi.

## 2.9.2 (19) — 2026-10-24
- Tuzatish: paneldagi kompaniya logosi APK ikonkasi sifatida ishlatilmayotgan edi. Endi yigʻish paytida logo
  ilova ikonkasi, adaptiv ikonka, kirish ekrani logosi va favicon oʻrniga yoziladi.
- Paneldagi logo oʻzgarsa, keyingi yigʻishda oʻzi olinadi — kod oʻzgartirish shart emas.

## 2.9.1 (18) — 2026-10-24
- **Sinxron xatolari ekrani:** qizil "qabul qilinmadi" satri bosilganda server rad etgan har bir yozuv
  koʻrinadi (qaysi xonadon/smena/toʻlov, miqdor, vaqt, aniq sabab). Bittalab yoki hammasini bekor qilish
  yoki qayta yuborish mumkin.
- **Xonadonlar roʻyxati himoyasi:** uzilib qolgan yoki chala server javobi endi xato hisoblanadi va oxirgi
  toʻgʻri roʻyxat saqlanadi (avval roʻyxat va ruxsatlar vaqtincha yoʻqolib qolardi). Boʻsh roʻyxatda
  "yangilash" tugmasi bor.
- **Laboratoriya:** "Bor/Yoʻq" turidagi koʻrsatkichda "Bor" tanlansa, kg kiritiladi; limitdan oshsa
  "Normada emas" chiqadi va hisobot admin koʻrigi uchun belgilanadi. Limit panelda har bir koʻrsatkich
  uchun sozlanadi.

## 2.8.3 (17) — 2026-10-23
- Ilova ikonkasi va kirish ekrani logosi tozalandi.
- "Kun" boʻlimida real/nominal tannarx tugmasi ixchamlashtirildi.
- Panel: Integratsiya va Sozlamalar sahifalaridagi ortiqcha izoh matnlari olib tashlandi.

## 2.8.2 (16) — 2026-10-23
- Pastki boʻlimlar paneli siqilmaydi: boʻlim kam boʻlsa kenglikni toʻldiradi, koʻp boʻlsa suriladi.
- Laboratoriya tafsilotida maʼlumotni kim va qachon kiritgani (va kim koʻrib chiqqani) koʻrinadi.
- Kirish ekranida video oʻynalmaydi — faqat logo koʻrsatiladi (Android'da video ustidan "panjara" chiqib
  qolardi).
- Ilovadagi ortiqcha matnlar qisqartirildi.
- Backup boti: "Hozir yuborish" har bir manzil (Admin / Kanal) natijasini Telegram xatosi bilan alohida
  koʻrsatadi.

## 2.8.1 (15) — 2026-10-23
- Yangi ruxsat **"oʻz toʻlovlarini koʻrish"** (`payments.view_own`): sut yigʻuvchi faqat oʻzi kiritgan
  toʻlovlarni koʻradi, boshqa xonadonlar qarzini va kompaniya balanslarini koʻrmaydi.
- Ilovada "Toʻlovlarim" boʻlimi: kun yoki oraliq boʻyicha, nusxalash bilan.

## 2.8.0 (14) — 2026-10-22
- **Xaridlar** (panel): qabul qilingan smenadagi har bir xonadon tashrifi raqamlangan xarid
  (`24-2` — 24-smenadagi 2-xonadon). Smenadagi qabul farqi alohida yakuniy qator. Filtrlar: sana, sut
  yigʻuvchi, xonadon, smena; CSV eksport; mahsulot boʻyicha tafsilot.
- **Toʻlov raqamlari:** har bir toʻlov doimiy tartib raqamiga ega (`#36`).
- **Integratsiya** (panel) — ikkita Telegram bot, tokeni panelda kiritiladi:
  - *Xonadon boti:* telefon raqami orqali roʻyxatdan oʻtish (tizimda yoʻq raqam oʻta olmaydi); xarid,
    toʻlov, bekor qilingan toʻlov va balans tahriri haqida xabar; Xaridlar / Toʻlovlar / Balans / Profil
    tugmalari; xabar turlari va maydonlari sozlanadi.
  - *Backup boti:* har kuni belgilangan vaqtda AES-256 shifrlangan zaxira Admin ID va ixtiyoriy kanalga
    yuboriladi; faqat koʻrsatilgan admin foydalana oladi.
- Ilova: bir kunlik toʻlovlarni nusxalash (jami va har xonadon summasi).
- Yangi ruxsat `collect.detail_own`: sut yigʻuvchi oʻzining qabul qilingan smenasi tafsilotini ochadi va
  nusxalaydi (narxlar ruxsat boʻlmasa yashirin).

## v2.8 server — 2026-10-20
- **Laboratoriya** boʻlimi: qabul qilingan smenalar uchun sifat koʻrsatkichlari, limitlar,
  qizil/sariq/yashil holatlar. Laborant faqat smena raqami, sut yigʻuvchi va jami kg ni koʻradi — narx va
  xonadonlarni koʻrmaydi. Yangi "Laborant" roli va `lab.*` ruxsatlari.
- Boʻsh joy tuzatildi (smena yorliqlari ostida).
- Balansi 0 boʻlgan oʻchirilgan xonadonni tarixi bilan butunlay oʻchirish.
- Smena yopilishi bilan qabul qiluvchilarga darhol koʻrinadi.

## Undan oldin
2.7 va undan oldingi versiyalar bu faylda yozilmagan. Qisqacha tarix: [PLAN.md](PLAN.md) dagi bosqichlar
jadvali va `git log`.
