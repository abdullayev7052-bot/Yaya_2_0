# Firebase (Google push) ulash — Yaya Agent

Firebase ulanmasa ham push xabarlar ishlaydi: ilova ochiq bo'lsa 30 soniyada, yopiq bo'lsa telefon
o'zi tekshirganda (taxminan 15 daqiqada bir, Android o'zi vaqtini tanlaydi) keladi. Firebase ulansa
xabar ilova yopiq bo'lsa ham **darhol** keladi. Firebase Cloud Messaging bepul.

Kerak bo'ladigan ikki narsa:
1. `google-services-agent.json` — ilovaga (APK ga) kiradi. Bu sir emas, repoga qo'shiladi.
2. Xizmat hisobi kaliti (service account, JSON) — serverga (Railway). Bu **sir**: faqat Railway ga qo'yiladi, hech kimga yuborilmaydi, repoga qo'shilmaydi.

## 1. Loyiha ochish
1. https://console.firebase.google.com ga Google hisobingiz bilan kiring.
2. **Create a project** (Loyiha yaratish) → nomi: masalan `Yaya Agent` → Google Analytics so'ralsa **o'chiring** (kerak emas) → **Create project**.

## 2. Android ilovani qo'shish
1. Loyiha sahifasida Android belgisi (**Add app → Android**).
2. **Android package name**: `uz.yaya2.agent` (aynan shunday).
3. App nickname: `Yaya Agent`. SHA-1 shart emas — bo'sh qoldiring.
4. **Register app** → **Download google-services.json**.
5. Faylni `google-services-agent.json` deb qayta nomlang va `mobile/` papkasiga qo'ying (yoki Claude ga bering — u qo'yadi). Qolgan qadamlarni (SDK qo'shish) o'tkazib yuboring: ilova o'zi tayyor.

## 3. Server kaliti
1. Firebase da ⚙ → **Project settings** → **Service accounts** yorlig'i.
2. **Generate new private key** → **Generate key**: JSON fayl yuklanadi.
3. Railway → Yaya loyihasi → servis → **Variables** → **New Variable**:
   - Name: `FCM_SERVICE_ACCOUNT`
   - Value: yuklangan JSON faylning **butun matni** (Bloknotda ochib, hammasini nusxalab qo'ying).
4. Saqlang — Railway serverni qayta ishga tushiradi.
5. Tekshirish: admin panel → Agent → Push xabarlar: "● Firebase ulangan (loyiha nomi)".

## 4. Ilovani yangilash
`google-services-agent.json` repoda bo'lgach, keyingi Yaya Agent APK (versionCode oshirilib) Firebase bilan
yig'iladi. Agent yangi APK ni o'rnatib, ilovaga bir marta kirsa — telefoni serverga yoziladi va xabarlar
darhol kela boshlaydi. Eski APK lar odatdagidek (tekshirib) ishlayveradi.

## Xavfsizlik
- Xizmat hisobi kaliti faqat Railway da. Yo'qolsa yoki oshkor bo'lsa: Firebase → Service accounts → Google Cloud → kalitni o'chirib, yangisini yarating va Railway dagi qiymatni almashtiring.
- `google-services-agent.json` ilova ichida baribir ochiq turadi, u sir emas.
