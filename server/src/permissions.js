// Catalogue of everything a role can be allowed to do. Every staff member —
// owner, manager, storekeeper, accountant, milk collector — is one user with one
// role; the role's permissions decide what they see in the mobile app.
// The web panel is a separate, admin-level tool (panel.access).

export const PERMISSIONS = [
  // --- collecting milk (mobile app)
  { key: 'collect.shift', group: 'Sut qabul qilish (smena)', label: 'Smena ochish, xonadondan sut qabul qilish va smenani yopish' },
  { key: 'collect.edit_own', group: 'Sut qabul qilish (smena)', label: 'Ochiq smenadagi o\'z yozuvini tahrirlash' },
  { key: 'collect.delete_own', group: 'Sut qabul qilish (smena)', label: 'Ochiq smenadagi o\'z yozuvini o\'chirish' },
  { key: 'collect.copy_cancelled', group: 'Sut qabul qilish (smena)', label: 'O\'zining bekor qilingan smenasini nusxalash' },
  { key: 'collect.view_own_shifts', group: 'Sut qabul qilish (smena)', label: 'O\'zining avvalgi smenalarini ko\'rish' },
  { key: 'collect.detail_own', group: 'Sut qabul qilish (smena)', label: 'O\'zining qabul qilingan smenasi tafsilotini ko\'rish va nusxalash' },

  // --- suppliers
  { key: 'suppliers.card_own', group: 'Xonadonlar', label: 'O\'ziga biriktirilganlarning kartochkasi: kg tarixi va qarz qoldig\'i (narxsiz)' },
  { key: 'suppliers.view', group: 'Xonadonlar', label: 'Barcha xonadonlar va kartochkalarini ko\'rish' },
  { key: 'suppliers.create', group: 'Xonadonlar', label: 'Yangi xonadon qo\'shish' },
  { key: 'suppliers.edit', group: 'Xonadonlar', label: 'Xonadon ma\'lumotlarini (ism, telefon) o\'zgartirish' },
  { key: 'suppliers.location', group: 'Xonadonlar', label: 'Xonadon manzili va xaritadagi joyini belgilash/tahrirlash' },
  { key: 'suppliers.import', group: 'Xonadonlar', label: 'Excel orqali import va eksport' },
  { key: 'prices.view', group: 'Xonadonlar', label: 'Narx va summalarni ko\'rish', hint: 'O\'chirilsa, faqat kg ko\'rinadi' },
  { key: 'prices.manage', group: 'Xonadonlar', label: 'Narxlarni belgilash' },

  // --- shifts
  { key: 'shifts.view_all', group: 'Smenalar', label: 'Barcha smenalarni, jumladan hozir ochiq (jonli) smenalarni ko\'rish' },
  { key: 'shifts.accept', group: 'Smenalar', label: 'Yopilgan smenani qabul qilish' },
  { key: 'shifts.cancel', group: 'Smenalar', label: 'Smenani bekor qilish' },
  { key: 'shifts.copy', group: 'Smenalar', label: 'Har qanday bekor qilingan smenani nusxalash' },
  { key: 'diff.view', group: 'Smenalar', label: 'Qabul farqini ko\'rish (real miqdor, yutuq/yo\'qotish)', hint: 'Smena yopilgani bilan qabul qilingan real miqdor orasidagi farq' },

  // --- money
  { key: 'debts.view', group: 'Qarzlar va to\'lovlar', label: 'Balanslar: xonadonlar — qarzlar va to\'lovlar tarixi' },
  { key: 'payments.view_own', group: 'Qarzlar va to\'lovlar', label: 'Faqat o\'zi qilgan to\'lovlar tarixini ko\'rish', hint: 'Umumiy balanslar yoki boshqa xonadonlar qarzi ko\'rinmaydi' },
  { key: 'payments.create', group: 'Qarzlar va to\'lovlar', label: 'Xonadonga to\'lov qilish' },
  { key: 'payments.void', group: 'Qarzlar va to\'lovlar', label: 'To\'lovni bekor qilish' },


  // --- warehouse (Yaya 2.0)
  { key: 'stock.view_all', group: 'Ombor', label: "Barcha omborlar va xodimlar zimmasidagi qoldiqlarni ko'rish", hint: "O'chirilsa, faqat o'z zimmasidagi va o'zi mas'ul omborlar ko'rinadi" },
  { key: 'stock.view', group: 'Ombor', label: "Umumiy qoldiqni ko'rish (agent mashinalarisiz, summalarsiz)" },
  { key: 'stock.costs', group: 'Ombor', label: "Tannarx va summalarni ko'rish (ombor, hujjatlar)", hint: "Oddiy xodimlarga bermang: o'chirilsa, server summalarni umuman yubormaydi" },
  { key: 'stock.transfer', group: 'Ombor', label: "Mahsulotni topshirish va qabul qilish" },
  { key: 'stock.inventory', group: 'Ombor', label: "Inventarizatsiya o'tkazish (mas'ul omborida)" },
  { key: 'stock.writeoff', group: 'Ombor', label: "Hisobdan chiqarish (singan, yo'qolgan, to'kilgan)" },
  { key: 'stock.expire', group: 'Ombor', label: "Yaroqsizga o'tkazish: tayyor mahsulot omboridagi muddati o'tganini Vozvrat omboriga" },
  { key: 'stock.opening', group: 'Ombor', label: "Boshlang'ich qoldiq kiritish va Excel import" },
  { key: 'stock.received', group: 'Ombor', label: "O'zi mas'ul omborga oxirgi kirgan tayyor mahsulotlar (ishlab chiqarish, mijoz / agent qaytarishi) — tafsiloti bilan" },
  { key: 'stock.docs_own', group: 'Ombor', label: "O'zi mas'ul ombor va o'zi qilgan hujjatlarni ko'rish" },
  { key: 'stock.cancel_own', group: 'Ombor', label: "O'zi o'tkazgan ombor hujjatini bekor qilish (keyingisi olmaguncha)" },
  { key: 'stock.cancel', group: 'Ombor', label: "Istalgan o'tkazilgan ombor hujjatini bekor qilish" },
  { key: 'stock.manage', group: 'Ombor', label: "Omborlar, mas'ullar, sabablar va ombor sozlamalari; istalgan joy nomidan ishlash" },
  { key: 'alerts.view', group: 'Ombor', label: "Ogohlantirishlarni ko'rish (manfiy qoldiq va boshqalar)" },

  // --- production (Yaya 2.0)
  { key: 'prod.work', group: 'Ishlab chiqarish', label: "Texnolog: smena ochish, tarkib bo'yicha topshiriq bajarish, smenani yopish" },
  { key: 'prod.pour', group: 'Ishlab chiqarish', label: "Quyuvchi: idishga quyish topshiriqlari (ishbay haq bilan)" },
  { key: 'prod.pack', group: 'Ishlab chiqarish', label: "Qadoqlovchi: kg / quyma mahsulotni idishga qadoqlash topshiriqlari (ishbay haq bilan)" },
  { key: 'prod.pack_store', group: 'Ishlab chiqarish', label: "Qadoqlovchi: Tex kartada oldingi bosqich bo'lmasa, mahsulotni ombordan olib qadoqlash" },
  { key: 'prod.incubator', group: 'Ishlab chiqarish', label: "Issiqxona: oldingi bosqichdan mahsulotni qabul qilish va sonini kiritish (kamchilik bilan)" },
  { key: 'prod.cold', group: 'Ishlab chiqarish', label: "Sovuqxona: oldingi bosqichdan mahsulotni qabul qilish va sonini kiritish (kamchilik bilan)" },
  { key: 'prod.stage_writeoff', group: 'Ishlab chiqarish', label: "Issiqxona / Sovuqxona: singan, buzilgan mahsulotni hisobdan chiqarish (sabab bilan)" },
  { key: 'prod.history_own', group: 'Ishlab chiqarish', label: "O'zi bajargan oxirgi ishlarni tafsiloti bilan ko'rish" },
  { key: 'prod.cancel_own', group: 'Ishlab chiqarish', label: "O'zi bajargan ishni bekor qilish (keyingi bosqich olmaguncha)" },
  { key: 'prod.reprocess', group: 'Ishlab chiqarish', label: "Qayta ishlovchi: muddati o'tgan mahsulotni qayta ishlash (idish va ichidagini ajratish)" },
  { key: 'prod.cap', group: 'Ishlab chiqarish', label: "Qopqoq yopuvchi: qopqoq yopish topshiriqlari (ishbay haq bilan)" },
  { key: 'prod.view', group: 'Ishlab chiqarish', label: "Barcha texnolog smenalari va topshiriqlarini ko'rish" },
  { key: 'prod.approve', group: 'Ishlab chiqarish', label: "Limitdan chiqqan topshiriq va smenani tasdiqlash yoki rad etish" },
  { key: 'prod.keep_store', group: 'Ishlab chiqarish', label: "Omborda qoldirish: bosqichdagi kg quymaning bir qismini Tayyor mahsulot omboriga o'tkazish" },
  { key: 'prod.manage', group: 'Ishlab chiqarish', label: "Tarkiblar, separatsiya, yo'qotish sabablari va limitlarni sozlash" },


  // --- sales (Yaya 2.0, stage 11)
  { key: 'sales.agent', group: 'Savdo', label: "Agent: do'konlarga sotuv, qaytarish, to'lov va buyurtma (telefonda)" },
  { key: 'sales.supervisor', group: 'Savdo', label: "Supervayzer: agentlar va do'konlar nazorati (Yaya Agent ilovasida)" },
  { key: 'sup.shop_edit', group: 'Savdo', label: "Supervayzer: do'kon ma'lumotini o'zgartirish" },
  { key: 'sup.shop_add', group: 'Savdo', label: "Supervayzer: yangi do'kon ochish" },
  { key: 'sup.task', group: 'Savdo', label: 'Supervayzer: agentlarga vazifa berish' },
  { key: 'sup.sums', group: 'Savdo', label: 'Supervayzer: agentning kompaniya bilan hisobida summalar' },
  { key: 'sup.prices', group: 'Savdo', label: "Supervayzer: do'kon narxlarini ko'rish" },
  { key: 'sup.order', group: 'Savdo', label: "Supervayzer: do'konga buyurtma yozish" },
  { key: 'sales.view', group: 'Savdo', label: "Do'konlar, agentlar, mashinalar va buyurtmalarni ko'rish" },
  { key: 'sales.manage', group: 'Savdo', label: "Do'konlar (import bilan), mashinalar, agentlarni biriktirish, savdo sozlamalari" },
  { key: 'sales.load', group: 'Savdo', label: "Omborchi: agentlarga ertalabki yuklama berish va chek chiqarish" },
  { key: 'sales.cash', group: 'Savdo', label: "Kassir: agentlardan naqd pulni qabul qilish (kassa topshirish)" },
  { key: 'sales.agent_money', group: 'Savdo', label: "Agentlarning kassasi va foydasini ko'rish" },
  { key: 'sales.totals', group: 'Savdo', label: "Buyurtmalar: mahsulotlar bo'yicha jami buyurtma (do'konlarsiz)" },
  { key: 'sales.pos', group: 'Savdo', label: "Sotuvchi: oddiy savdo — sotish (monoblokda)" },
  { key: 'sales.pos_any', group: 'Savdo', label: "Oddiy savdo: o'z omborida bo'lmasa — boshqa ombor yoki bosqichdagi mahsulotni sotish" },
  { key: 'sales.pos_return', group: 'Savdo', label: "Sotuvchi: oddiy savdo — mijozdan qaytarish" },
  { key: 'sales.pos_own', group: 'Savdo', label: "O'zi qilgan sotuv / qaytarishlar — cheklari bilan" },
  { key: 'sales.pos_cancel_own', group: 'Savdo', label: "O'z chekini bekor qilish" },
  { key: 'sales.pos_balance', group: 'Savdo', label: "Oddiy savdoda mijoz balansini ko'rish" },
  { key: 'sales.pos_edit_own', group: 'Savdo', label: "O'z sotuv / qaytarish chekini tahrirlash" },
  { key: 'sales.pos_all', group: 'Savdo', label: "Barcha sotuvchilarning sotuv / qaytarishlari; istalgan chekni bekor qilish" },
  { key: 'sales.prices', group: 'Savdo', label: "Sotuv narxlarini belgilash (umumiy, do'kon turi, agent, do'kon)", hint: "Do'kon turi narxi qat'iy — odatda faqat admin" },

  // --- supply (Ta'minot)
  { key: 'supply.view', group: "Ta'minot", label: "Xaridlar, qaytarishlar va ta'minotchilarni ko'rish (narxlar bilan)" },
  { key: 'supply.manage', group: "Ta'minot", label: "Xarid, ta'minotchiga qaytarish, to'lov va ularni bekor qilish; ta'minotchilarni boshqarish" },

  // --- finance (Yaya 2.0)
  { key: 'finance.cash_in', group: 'Moliya', label: "Kassaga kirim qilish (mas'ul bo'lmagan kassaga — mas'ul qabul qilguncha kutib turadi)" },
  { key: 'finance.own', group: 'Moliya', label: "O'zi qilgan kirim, chiqim va to'lovlarni ko'rish" },
  { key: 'finance.keeper', group: 'Moliya', label: "O'zi mas'ul kassa: qoldiq va shu kassaning kirim-chiqimlari" },
  { key: 'finance.view', group: 'Moliya', label: "Barcha kassalar (Asosiy kassa ham): qoldiq, kirim-chiqimlar va moliya hujjatlari" },
  { key: 'finance.cash', group: 'Moliya', label: "Kassa amallari istalgan kassada: kirim, chiqim, kassadan kassaga o'tkazma, boshlang'ich qoldiq" },
  { key: 'finance.move_own', group: 'Moliya', label: "O'zi mas'ul kassadan boshqa kassaga o'tkazma (boshqa kassalarning qoldig'i ko'rinmaydi)" },
  { key: 'finance.cancel', group: 'Moliya', label: "Kassa kirim / chiqimini bekor qilish" },
  { key: 'finance.pnl', group: 'Moliya', label: "Foyda-zarar" },
  { key: 'balances.vendors', group: 'Moliya', label: "Balanslar: ta'minotchilar va kontragentlar" },
  { key: 'balances.customers', group: 'Moliya', label: "Balanslar: mijozlar va agentlar" },
  { key: 'balances.staff', group: 'Moliya', label: "Balanslar: xodimlar" },
  { key: 'finance.vendors', group: 'Moliya', label: "Yetkazib beruvchilar: xarid (kirim) va ularga to'lov" },
  { key: 'finance.payroll', group: 'Moliya', label: "Oylik: oklad, bonus, jarima, xodimga to'lov", hint: "Xodimlar ish haqini ko'radi — faqat rahbar/buxgalterga" },

  // --- reports
  { key: 'reports.view', group: 'Hisobotlar', label: 'Hisobotlar, o\'rtacha tannarx, kunlik ko\'rsatkichlar' },
  { key: 'reports.export', group: 'Hisobotlar', label: 'Hisobotni Excel\'ga yuklab olish' },
  { key: 'reports.dashboard', group: 'Hisobotlar', label: "Dashboard (rahbar): ishlab chiqarish, omborlar, savdo, foyda-zarar, balans — tannarx va foyda bilan" },

  // --- administration
  { key: 'panel.access', group: 'Boshqaruv', label: 'Veb boshqaruv paneliga kirish' },
  { key: 'staff.manage', group: 'Boshqaruv', label: 'Xodimlar, rollar, ruxsatlar va qurilmalarni boshqarish' },
  { key: 'catalog.manage', group: 'Boshqaruv', label: 'Mahsulotlarni boshqarish' },
  { key: 'settings.manage', group: 'Boshqaruv', label: 'Sozlamalar (logo, kompaniya nomi)' },
  { key: 'integrations.manage', group: 'Boshqaruv', label: 'Integratsiya: Telegram botlar (xonadon boti, rahbar boti, zaxira boti)' },
  { key: 'audit.view', group: 'Boshqaruv', label: 'Harakatlar jurnalini ko\'rish' },
  { key: 'data.backup', group: 'Boshqaruv', label: 'Zaxira nusxa: eksport, import, tarixni tozalash' },
  { key: 'tester.use', group: 'Boshqaruv', label: 'Ilovani brauzerda sinash' },
];

export const PERMISSION_KEYS = new Set(PERMISSIONS.map((p) => p.key));

// What the admin ticks (2026-12-04 redesign: no roles). Each numbered item is one
// tick-box under one of 9 sections and stands for one or more keys above — the
// keys themselves (and so every server rule) did not change.
export const SECTIONS = [
  { no: 1, name: "Sut yig'ish" }, { no: 2, name: "Ta'minot" }, { no: 3, name: 'Ishlab chiqarish' },
  { no: 4, name: 'Ombor' }, { no: 5, name: 'Savdo' }, { no: 6, name: 'Agent' },
  { no: 7, name: 'Moliya' }, { no: 8, name: 'Hisobotlar' }, { no: 9, name: 'Boshqaruv' },
];
export const PERMISSION_ITEMS = [
  { no: '1.1', label: "Smena ochish, xonadondan sut qabul qilish, smenani yopish", keys: ['collect.shift'] },
  { no: '1.2', label: "Ochiq smenadagi o'z yozuvini tahrirlash va o'chirish", keys: ['collect.edit_own', 'collect.delete_own'] },
  { no: '1.3', label: "O'z smenalari tarixi, bekor qilinganini nusxalash", keys: ['collect.view_own_shifts', 'collect.detail_own', 'collect.copy_cancelled'] },
  { no: '1.4', label: "Yangi xonadon qo'shish", keys: ['suppliers.create'] },
  { no: '1.5', label: "Joyida xonadonga to'lov qilish (o'z to'lovlari tarixi bilan)", keys: ['payments.create', 'payments.view_own'] },
  { no: '1.6', label: "Biriktirilgan xonadonlar kartochkasi (kg va qarz, narxsiz)", keys: ['suppliers.card_own'] },
  { no: '1.7', label: "Xonadon manzili va xaritadagi joyini belgilash", keys: ['suppliers.location'] },
  { no: '1.8', label: "Barcha smenalarni ko'rish (jonli ham)", keys: ['shifts.view_all'] },
  { no: '1.9', label: "Smenani qabul qilish, bekor qilish, nusxalash", keys: ['shifts.accept', 'shifts.cancel', 'shifts.copy'] },
  { no: '1.10', label: "Qabul farqini ko'rish", hint: "Yopilgan va qabul qilingan real miqdor farqi", keys: ['diff.view'] },
  { no: '1.11', label: "Barcha xonadonlar", hint: "O'chirilsa — faqat o'ziga yashirilmaganlar", keys: ['suppliers.view'] },
  { no: '1.12', label: "Xonadon ma'lumotini tahrirlash, Excel import va eksport", keys: ['suppliers.edit', 'suppliers.import'] },
  { no: '1.13', label: "Sut narxi va summalarni ko'rish", hint: "O'chirilsa — faqat kg", keys: ['prices.view'] },
  { no: '1.14', label: "Sut narxlarini belgilash", keys: ['prices.manage'] },
  { no: '1.15', label: "Xonadonga to'lovni bekor qilish", keys: ['payments.void'] },
  { no: '2.1', label: "Xaridlar, qaytarishlar va ta'minotchilarni ko'rish", keys: ['supply.view'] },
  { no: '2.2', label: "Xarid, ta'minotchiga qaytarish, bekor qilish; ta'minotchilarni boshqarish", keys: ['supply.manage'] },
  { no: '2.3', label: "Yetkazib beruvchilar: kirim va ularga to'lov", keys: ['finance.vendors'] },
  { no: '3.1', label: "Texnolog smenasi", hint: "Topshiriq, separatsiya, sotuvga o'tkazish, omborda qoldirish, yopish", keys: ['prod.work'] },
  { no: '3.2', label: "Quyish (ishbay haq bilan)", keys: ['prod.pour'] },
  { no: '3.3', label: "Qadoqlash (ishbay haq bilan)", hint: "O'ziga o'tgan quyma / kg mahsulotni Tex kartadagi idish va etiketkaga qadoqlash; qadoqlash limiti bilan", keys: ['prod.pack'] },
  { no: '3.4', label: "Qadoqlash: ombordan olib", hint: "Tex kartada oldingi bosqich bo'lmasa — \"+\" bilan xomashyo omboridan olib qadoqlaydi", keys: ['prod.pack_store'] },
  { no: '3.5', label: "Issiqxona: qabul qilish va sonini kiritish", hint: "Oldingi bosqichdan (masalan Quyishdan) kelganini sanab oladi; kamchilik yo'qotish bo'lib yoziladi", keys: ['prod.incubator'] },
  { no: '3.6', label: "Sovuqxona: qabul qilish va sonini kiritish", hint: "Issiqxonadan kelganini sanab oladi (bu — Issiqxonadan topshirish ham)", keys: ['prod.cold'] },
  { no: '3.7', label: "Issiqxona / Sovuqxona: singanini hisobdan chiqarish", hint: "Sabab bilan; faqat o'zi mas'ul bosqichda", keys: ['prod.stage_writeoff'] },
  { no: '3.8', label: "Qopqoq yopish (ishbay haq bilan)", keys: ['prod.cap'] },
  { no: '3.9', label: "Qayta ishlash (yaroqli / yaroqsiz)", keys: ['prod.reprocess'] },
  { no: '3.10', label: "O'zi bajargan oxirgi ishlar — tafsiloti bilan", hint: "Ishlatilgan xomashyo, chiqqan miqdor, kamchilik", keys: ['prod.history_own'] },
  { no: '3.11', label: "O'zi bajargan ishni bekor qilish", hint: "Keyingi bosqich hali olmagan bo'lsa; xomashyo o'z omboriga qaytadi, keyingi bosqichga topshiriq chiqmaydi", keys: ['prod.cancel_own'] },
  { no: '3.12', label: "Barcha smenalar va topshiriqlarni ko'rish", keys: ['prod.view'] },
  { no: '3.13', label: "Limitdan chiqqan ishni tasdiqlash / rad etish; istalgan ishni bekor qilish", keys: ['prod.approve'] },
  { no: '3.14', label: "Tex karta, tarkiblar, yo'qotish sabablari va limitlar", keys: ['prod.manage'] },
  { no: '3.15', label: "Qadoqlash / Quyish: \"Omborda qoldirish\"", hint: "Bosqichda kutayotgan kg quymaning bir qismini idishga quymay, kg holida Tayyor mahsulot omboriga o'tkazadi (sotuvga tayyor)", keys: ['prod.keep_store'] },
  { no: '4.1', label: "Barcha omborlar qoldig'ini ko'rish", hint: "O'chirilsa — faqat o'zi mas'ul joylar", keys: ['stock.view_all'] },
  { no: '4.2', label: "Topshirish va qabul qilish", keys: ['stock.transfer'] },
  { no: '4.3', label: "Oxirgi qabul qilganlari", hint: "O'zi mas'ul omborga kirgan tayyor mahsulot: ishlab chiqarishdan, mijoz yoki agent qaytarishidan — tafsiloti bilan", keys: ['stock.received'] },
  { no: '4.4', label: "O'z omborining hujjatlari", hint: "O'zi mas'ul ombor va o'zi qilgan kirim, chiqim, topshirishlar", keys: ['stock.docs_own'] },
  { no: '4.5', label: "O'zi o'tkazgan hujjatni bekor qilish", hint: "Mahsulot hali ishlatilmagan bo'lsa", keys: ['stock.cancel_own'] },
  { no: '4.6', label: "Istalgan ombor hujjatini bekor qilish", keys: ['stock.cancel'] },
  { no: '4.7', label: "Hisobdan chiqarish", keys: ['stock.writeoff'] },
  { no: '4.8', label: "Inventarizatsiya", keys: ['stock.inventory'] },
  { no: '4.9', label: "Boshlang'ich qoldiq va Excel import", keys: ['stock.opening'] },
  { no: '4.10', label: "Ogohlantirishlarni ko'rish", keys: ['alerts.view'] },
  { no: '4.11', label: "Omborlar, mas'ullar va ombor sozlamalari", keys: ['stock.manage'] },
  { no: '4.12', label: "Yaroqsizga o'tkazish", hint: "Tayyor mahsulot omboridagi Yangi mahsulotning muddati o'tsa — Vozvrat omboriga (Muddati o'tgan) o'tkazadi. Faqat o'zi mas'ul tayyor mahsulot omboridan", keys: ['stock.expire'] },
  { no: '4.13', label: "Umumiy qoldiqni ko'rish", hint: "Nimadan qancha borligi (agent mashinalarisiz, summalarsiz). Bu ruxsatsiz hisobdan chiqarish va sanoqda mahsulot miqdori ko'rinmaydi", keys: ['stock.view'] },
  { no: '5.1', label: "Oddiy savdo — sotish", keys: ['sales.pos'] },
  { no: '5.2', label: "Oddiy savdo — qaytarish", hint: "Faqat 5.2 — faqat qaytaradi; 5.1 va 5.2 — ikkalasi", keys: ['sales.pos_return'] },
  { no: '5.3', label: "O'zi qilgan sotuv / qaytarishlar — cheklari bilan", keys: ['sales.pos_own'] },
  { no: '5.4', label: "O'z chekini bekor qilish", keys: ['sales.pos_cancel_own'] },
  { no: '5.5', label: "Barcha sotuvchilarning sotuv / qaytarishlari", hint: "Istalgan chekni ko'rish va bekor qilish", keys: ['sales.pos_all'] },
  { no: '5.6', label: "Sotuv narxlarini belgilash", hint: "Do'kon turi narxi qat'iy — odatda faqat rahbar", keys: ['sales.prices'] },
  { no: '5.7', label: "Boshqa omborlardagi mahsulotni sotish", hint: "Mahsulot o'z omborida yo'q yoki yetmasa — qoldig'i bor boshqa ombor yoki bosqichdan avtomatik oladi", keys: ['sales.pos_any'] },
  { no: '5.8', label: "Oddiy savdoda mijoz balansini ko'rish", hint: "O'chirilsa sotuvchi mijozga sotadi / qaytaradi, lekin uning qarzi qancha qolganini ko'rmaydi (chekda balans qoladi)", keys: ['sales.pos_balance'] },
  { no: '5.9', label: "O'z sotuv / qaytarish chekini tahrirlash", hint: "Savdolar → chek → Tahrirlash: savat o'sha mahsulotlar va mijoz bilan ochiladi; yakunlansa eski chek avtomatik bekor bo'ladi. 5.5 bilan — istalgan chek", keys: ['sales.pos_edit_own'] },
  { no: '6.1', label: "Agent: do'konlarga sotuv, qaytarish, to'lov, buyurtma", hint: "Agent ilovasi — keyinroq", keys: ['sales.agent'] },
  { no: '6.2', label: "Agentlarga ertalabki yuklama berish", keys: ['sales.load'] },
  { no: '6.3', label: "Agentlardan naqd pulni qabul qilish", hint: "Kassa topshirish va xarajatlarni tasdiqlash. Faqat shu ruxsat ochadi (6.5 emas)", keys: ['sales.cash'] },
  { no: '6.4', label: "Do'konlar, agentlar, mashinalar va buyurtmalarni ko'rish", keys: ['sales.view'] },
  { no: '6.5', label: "Do'konlar, mashinalar, agentlarni boshqarish", keys: ['sales.manage'] },
  { no: '6.6', label: "Agentlar kassasi va foydasini ko'rish", hint: "Har bir agentning kassasidagi puli, topgan va olgan foydasi. Omborchiga odatda berilmaydi", keys: ['sales.agent_money'] },
  { no: '6.7', label: "Buyurtmalar bo'limi (ilovada)", hint: "Qaysi mahsulotdan nechta buyurtma borligi: do'konlar va summalar ko'rinmaydi", keys: ['sales.totals'] },
  { no: '6.8', label: "Supervayzer: agentlar, do'konlar va vazifalar nazorati", hint: "Yaya Agent ilovasida o'z oynalari ochiladi. Sotuv, qaytarish va to'lov qila olmaydi, agent foydasi ko'rinmaydi", keys: ['sales.supervisor'] },
  { no: '6.9', label: "Supervayzer: do'kon ma'lumotini o'zgartirish", keys: ['sup.shop_edit'] },
  { no: '6.10', label: "Supervayzer: yangi do'kon ochish va agentga biriktirish", keys: ['sup.shop_add'] },
  { no: '6.11', label: "Supervayzer: agentlarga vazifa berish", keys: ['sup.task'] },
  { no: '6.12', label: "Supervayzer: agentning kompaniya bilan hisobida summalar", hint: "O'chirilsa akt sverka va mahsulot harakatida faqat mahsulot va soni qoladi", keys: ['sup.sums'] },
  { no: '6.13', label: "Supervayzer: do'kon narxlarini ko'rish", hint: "Faqat ko'rish, o'zgartirish yo'q", keys: ['sup.prices'] },
  { no: '6.14', label: "Supervayzer: do'konga buyurtma yozish", hint: "Standart holatda o'chiq", keys: ['sup.order'] },
  { no: '7.1', label: "Kassaga kirim qilish", hint: "Mas'ul bo'lmagan kassaga kirim kutib turadi — kassa mas'uli qabul qiladi", keys: ['finance.cash_in'] },
  { no: '7.2', label: "O'zi qilgan kirim, chiqim va to'lovlarni ko'rish", keys: ['finance.own'] },
  { no: '7.3', label: "O'zi mas'ul kassa: qoldiq va kirim-chiqimlari", hint: "Faqat mas'ul qilingan kassasi; boshqa kassalar ko'rinmaydi", keys: ['finance.keeper'] },
  { no: '7.4', label: "Barcha kassalar: qoldiq va kirim-chiqimlar", hint: "Asosiy kassa ham; moliya hujjatlari", keys: ['finance.view'] },
  { no: '7.5', label: "Kassa amallari istalgan kassada", hint: "Kirim, chiqim, kassadan kassaga o'tkazma, boshlang'ich qoldiq, kassalar va tranzaksiya turlari", keys: ['finance.cash'] },
  { no: '7.6', label: "Kirim / chiqimni bekor qilish", keys: ['finance.cancel'] },
  { no: '7.7', label: "Foyda-zarar", keys: ['finance.pnl'] },
  { no: '7.8', label: "Balanslar: xonadonlar", keys: ['debts.view'] },
  { no: '7.9', label: "Balanslar: ta'minotchilar va kontragentlar", keys: ['balances.vendors'] },
  { no: '7.10', label: "Balanslar: mijozlar va agentlar", keys: ['balances.customers'] },
  { no: '7.11', label: "Balanslar: xodimlar", keys: ['balances.staff'] },
  { no: '7.12', label: "Oylik, bonus, jarima", hint: "Ish haqi ko'rinadi — faqat rahbar / buxgalter", keys: ['finance.payroll'] },
  { no: '7.13', label: "Kassadan kassaga o'tkazma (o'z kassasidan)", hint: "Faqat o'zi mas'ul kassadan istalgan boshqa kassaga; boshqa kassalarning qoldig'i ko'rinmaydi", keys: ['finance.move_own'] },
  { no: '8.1', label: "Hisobotlar va kunlik ko'rsatkichlar", keys: ['reports.view'] },
  { no: '8.2', label: "Excel'ga yuklab olish", keys: ['reports.export'] },
  { no: '8.3', label: "Tannarx va summalarni ko'rish", hint: "Oddiy xodimlarga bermang: server summalarni umuman yubormaydi", keys: ['stock.costs'] },
  { no: '8.4', label: "Dashboard (ilovada)", hint: "Ishlab chiqarish, omborlar, savdo, foyda-zarar va balans — tannarx va foyda bilan; odatda faqat rahbar", keys: ['reports.dashboard'] },
  { no: '9.1', label: "Xodimlar, ruxsatlar va qurilmalar", keys: ['staff.manage'] },
  { no: '9.2', label: "Mahsulotlar", keys: ['catalog.manage'] },
  { no: '9.3', label: "Sozlamalar (logo, kompaniya nomi)", keys: ['settings.manage'] },
  { no: '9.4', label: "Integratsiyalar (Telegram botlar)", keys: ['integrations.manage'] },
  { no: '9.5', label: "Harakatlar jurnali", keys: ['audit.view'] },
  { no: '9.6', label: "Zaxira nusxa va tozalash", keys: ['data.backup'] },
  { no: '9.7', label: "Veb boshqaruv paneliga kirish", keys: ['panel.access'] },
  { no: '9.8', label: "Ilovani brauzerda sinash", keys: ['tester.use'] },
].map((it) => ({ ...it, section: Number(it.no.split('.')[0]) }));
// Item numbers -> keys ("1.1-1.5" ranges allowed), for the built-in templates.
export function keysOf(...nos) {
  const out = new Set();
  const n = (s) => s.split('.').map(Number);
  for (const spec of nos) {
    const [a, b = a] = spec.split('-');
    const [as, ai] = n(a); const [, bi] = n(b);
    for (const it of PERMISSION_ITEMS) { const [s, i] = n(it.no); if (s === as && i >= ai && i <= bi) it.keys.forEach((k) => out.add(k)); }
  }
  return [...out];
}
const ALL = PERMISSIONS.map((p) => p.key);

// Collecting milk is a specific field job. Admins and office staff manage and
// pay but never open a shift, so these are kept out of the admin role too.
export const COLLECT_PERMS = ['collect.shift', 'collect.edit_own', 'collect.delete_own', 'collect.copy_cancelled', 'collect.view_own_shifts', 'collect.detail_own'];
// The admin has every permission except the collector ones, so the mobile app
// never offers an admin a shift to open. Losing collect.* cannot lock anyone out.
// Selling from a vehicle is a field job too (the agent's screen).
export const AGENT_PERMS = ['sales.agent'];
// The supervisor of the agents (2026-12-28): the same app, screens and rights of their own, apart
// from both the agent and the admin. The first key opens the app, the others are ticked one by one.
export const SUP_PERMS = ['sales.supervisor', 'sup.shop_edit', 'sup.shop_add', 'sup.task', 'sup.sums', 'sup.prices', 'sup.order'];
const ADMIN_PERMS = ALL.filter((k) => !COLLECT_PERMS.includes(k) && !AGENT_PERMS.includes(k) && !SUP_PERMS.includes(k));
// What a warehouse or workshop worker needs: hand over / accept, count, write off.
export const STOCK_WORKER_PERMS = ['stock.transfer', 'stock.inventory', 'stock.writeoff'];
// Every production worker sees and (until the next stage takes it) undoes their own work.
const OWN_WORK = ['prod.history_own', 'prod.cancel_own'];

// Built-in roles created on first start. "admin" is locked to every management
// permission so the owner can never lock themselves out.
export const BUILTIN_ROLES = [
  { code: 'admin', name: 'Admin', locked: 1, perms: ADMIN_PERMS },
  { code: 'manager', name: 'Menejer', locked: 0,
    perms: ALL.filter((k) => !['panel.access', 'staff.manage', 'settings.manage', 'integrations.manage', 'audit.view', 'data.backup', 'tester.use',
      ...COLLECT_PERMS, ...AGENT_PERMS, ...SUP_PERMS, 'sales.prices', 'reports.dashboard'].includes(k)) },
  { code: 'storekeeper', name: 'Omborchi', locked: 0,
    perms: ['shifts.view_all', 'shifts.accept', 'shifts.cancel', 'shifts.copy', 'diff.view', 'suppliers.view', 'debts.view', 'payments.create', 'reports.view',
      ...STOCK_WORKER_PERMS, 'stock.expire', 'stock.received', 'stock.docs_own', 'stock.cancel_own', 'sales.load', 'sales.totals', 'sales.pos', 'sales.pos_any', 'sales.pos_return', 'sales.pos_own', 'sales.pos_cancel_own', 'sales.pos_balance',
      'finance.cash_in', 'finance.own', 'finance.keeper'] },
  { code: 'viewer', name: 'Buxgalter', locked: 0,
    perms: ['shifts.view_all', 'shifts.accept', 'shifts.cancel', 'diff.view', 'suppliers.view', 'suppliers.edit', 'suppliers.location',
      'prices.view', 'prices.manage', 'debts.view', 'payments.create', 'payments.void', 'reports.view', 'reports.export'] },
  { code: 'collector', name: 'Sut yig\'uvchi', locked: 0,
    perms: [...COLLECT_PERMS, 'suppliers.card_own', 'suppliers.location', 'payments.create'] },
  // Production: each worker does only their own stage (the technologist never pours, caps or packs).
  { code: 'technologist', name: 'Texnolog', locked: 0, perms: ['prod.work', ...OWN_WORK, 'stock.transfer', 'stock.writeoff'] },
  { code: 'pourer', name: 'Quyuvchi', locked: 0, perms: ['prod.pour', ...OWN_WORK, 'stock.transfer', 'stock.writeoff'] },
  { code: 'packer', name: 'Qadoqlovchi', locked: 0, perms: ['prod.pack', 'prod.pack_store', ...OWN_WORK, 'stock.transfer', 'stock.writeoff'] },
  { code: 'incubator', name: 'Issiqxona xodimi', locked: 0, perms: ['prod.incubator', 'prod.cold', 'prod.stage_writeoff', ...OWN_WORK] },
  { code: 'reprocessor', name: 'Qayta ishlovchi', locked: 0, perms: ['prod.reprocess', ...OWN_WORK, 'stock.transfer', 'stock.writeoff'] },
  { code: 'capper', name: 'Qopqoq yopuvchi', locked: 0, perms: ['prod.cap', ...OWN_WORK, 'stock.transfer', 'stock.writeoff'] },
  { code: 'agent', name: 'Agent', locked: 0, perms: ['sales.agent'] },
  { code: 'supervisor', name: 'Supervayzer', locked: 0, perms: SUP_PERMS.filter((k) => k !== 'sup.order') },
];

// v3 permission keys -> v4 keys (used once by the v3 -> v4 migration).
export const V3_TO_V4 = {
  'dashboard.view': ['reports.view'], 'reports.view': ['reports.view'], 'reports.export': ['reports.export'],
  'amounts.view': ['prices.view'], 'collections.view': ['shifts.view_all'], 'collections.edit': ['shifts.cancel'],
  'collections.void': ['shifts.cancel'], 'shifts.view': ['shifts.view_all'], 'shifts.approve': ['shifts.accept', 'shifts.cancel', 'shifts.copy'],
  'suppliers.view': ['suppliers.view'], 'suppliers.manage': ['suppliers.create', 'suppliers.edit', 'suppliers.location', 'suppliers.import'],
  'prices.manage': ['prices.manage'], 'payments.view': ['debts.view'], 'payments.create': ['payments.create'],
  'payments.void': ['payments.void'], 'employees.manage': ['staff.manage'], 'catalog.manage': ['catalog.manage'],
  'tester.use': ['tester.use'], 'users.manage': ['staff.manage'], 'settings.manage': ['settings.manage'], 'audit.view': ['audit.view'],
  'app.collect': ['collect.shift'], 'app.edit_own': ['collect.edit_own'], 'app.void_own': ['collect.delete_own'],
  'app.history': ['collect.copy_cancelled'], 'app.pay': ['payments.create', 'suppliers.card_own'],
};

// No roles any more (2026-12-04): each person has their own list (users.permissions).
// The "roles" table only keeps the templates that pre-tick boxes. The owner
// (role_id = the locked "admin" row, shown as "Rahbar") always has everything but
// the field jobs. A person with no list of their own yet (an old backup, a record
// written straight to the table) still takes the template they point at.
export function permsOf(db, userId) {
  const u = db.prepare('SELECT u.permissions, r.code, r.permissions AS role_perms FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?').get(userId);
  if (!u) return new Set();
  if (u.code === 'admin') return new Set(ADMIN_PERMS);
  const list = u.permissions != null ? u.permissions : u.role_perms;
  const perms = new Set(JSON.parse(list || '[]').filter((k) => PERMISSION_KEYS.has(k)));
  // a supervisor is an employee of the company, never one of the agents they look after
  if (perms.has('sales.supervisor')) for (const k of AGENT_PERMS) perms.delete(k);
  return perms;
}
export const OWNER_PERMS = ADMIN_PERMS;
