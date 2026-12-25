# Namuna korxona (`/demo/`)

Xodimlarga Yaya 2.0 ni ko'rsatish uchun. Haqiqiy web ilovalar (Yaya 2.0 va Yaya Agent) va haqiqiy server kodi ochgan odamning brauzerida, namuna bazada ishlaydi. Jonli API'ga so'rov yuborilmaydi (CSP ham taqiqlaydi: faqat dars fayllari va kalitlariga ruxsat). O'zgarishlar shu brauzerda kun oxirigacha saqlanadi.

- `build.mjs <webapp> <agentapp> <chiqish>` — yig'ish (Dockerfile har deployda o'zi bajaradi, shuning uchun namuna ilova bilan birga yangilanadi; yig'ilmasa, deploy namunasiz davom etadi).
- `backend.js`, `shim/` — serverni brauzerda ishlatish (better-sqlite3 o'rniga sql.js, Fastify o'rniga kichik o'rinbosar).
- `page/` — xodim tanlash oynasi, jarayonlar matni (`shell.js`), ilova oynasi uchun ko'prik (`bridge.js`).
- `page/pleyer.js`, `page/darslar.js`, `page/v/` — video darslar: pleyer, darslar ro'yxati (yaratilgan fayl) va shifrlangan videolar. Har faylning kaliti `HMAC(VIDEO_KEY, "dars:ID")`, uni server `POST /demo/kalit/ID` orqali beradi; repo ochiq, shuning uchun kalit ham, shifrlanmagan video ham bu yerga qo'yilmaydi. Kimga qaysi dars ko'rinishi: `shell.js` dagi `LES`.
- `sample.gz` — namuna baza (hamma ism, do'kon va narx o'ylab topilgan). Qayta yaratish: `npm run seed`. Sanalar ochilgan kunga suriladi; `backend.js` dagi `SEED_DAY` seed'dagi `TODAY` bilan bir xil bo'lsin.
- Mahalliy ko'rish: `npm run build`, keyin server `/demo/` da beradi.

Namunada yo'q: boshqaruv paneli, printer, Excel fayllari.
