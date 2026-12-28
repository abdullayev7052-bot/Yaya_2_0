// Production API (Yaya 2.0), under /api/erp/prod. Work happens at stages: a stage's
// keepers run it (see erp/stages.js). The technologist's production stage has a
// shift (milk reconciled at its end). Managers see everything (prod.view), approve
// over-limit tasks and shifts (prod.approve) and set stages, maps and recipes
// (prod.manage). Sums are stripped for anyone without stock.costs.
import bcrypt from 'bcryptjs';
import { hideStock } from '../erp/keepers.js';
import { agentIds } from '../erp/sales.js';
import { audit } from '../db/index.js';
import { getSetting, setSetting } from '../settings.js';
import { saveSafety } from '../backup.js';
import { makeGuard } from '../auth.js';
import { StockError, clearStageItems, stageLeftovers } from '../erp/stock.js';
import { TEX_STAGES, syncTexRecipes } from '../erp/tex.js';
import {
  approvals, approveShift, approveTask, cancelTask, closeShift, correctTask, completeTask, deleteActiveWork, keepTask, listRecipes, listShifts, milkShifts, myShift, openShift,
  recipeDetail, setShiftCream, shiftToSale, keepToStore, setShiftKeep, toSaleProducts, rejectShiftApproval, rejectTaskApproval, saveRecipe, separateShift, setShiftMilk, shiftDetail, stageJournal, taskDetail, texApply, pourLimit, listUnitLimits, saveUnitLimits,
} from '../erp/production.js';
import { getStage, isKeeper, keptWarehouses, prevStage, productMap, saveStage, setBatchFrom, setProductMap, setProductPack, stageBoard, stageList, texRecipes } from '../erp/stages.js';
import { acceptBatch, acceptedCards, answerLimit, limitWaiting, batchDetail, batchReady, batchesOn, cancelBatch, correctBatch, cancelMulti, fillOf, finishMulti, finishPour, freeQty, multiDetail, startMulti, startPour, listBatches, myCards, myDone, todayDone, pourBatch, setBatchMode, stepBatch } from '../erp/batches.js';
import { stripCosts } from './erp.js';
import { cancelReprocess, finishReprocess, isReprocess, listReprocess, reprocessDetail, reprocessProducts, reprocessStages, startReprocess } from '../erp/reprocess.js';
import { deletePlan, listPlans, planOf, planReport, planView, savePlan, today } from '../erp/plans.js';

// "Reja" on the production screen (2026-12-24): off until the leader switches it on in the panel
const planShown = (db) => getSetting(db, 'erp_plan_shown') === '1';
export default async function productionRoutes(app, { db }) {
  const need = makeGuard(app, db);
  const has = (req, p) => req.me.perms.has(p);
  const bad = (reply, msg, details) => { const [m, dt] = hideStock(db, reply.request?.me, msg, details); return reply.code(400).send({ error: m, details: dt }); };
  const deny = (reply) => reply.code(403).send({ error: "Ruxsat yo'q" });
  const log = (req, action, details) => audit(db, req.actor, action, details);
  const run = (reply, fn) => {
    try { return fn(); } catch (e) { if (e instanceof StockError) return bad(reply, e.message, e.details); throw e; }
  };
  app.addHook('preSerialization', async (req, reply, payload) => (req.me && !req.me.perms.has('stock.costs') ? stripCosts(payload) : payload));

  const viewAll = (req) => has(req, 'prod.view') || has(req, 'prod.approve') || has(req, 'prod.manage');
  const manager = (req) => has(req, 'prod.manage') || has(req, 'stock.manage');
  // A stage is run by its keepers (and managers).
  const runs = (req, stageId) => manager(req) || isKeeper(db, req.me.id, Number(stageId));
  const finishedId = () => db.prepare("SELECT id FROM warehouses WHERE stage_code = 'finished' AND is_stage = 1").get()?.id;
  const myStages = (req) => keptWarehouses(db, req.me.id).filter((id) => getStage(db, id));
  const taskOf = (id) => db.prepare('SELECT * FROM prod_tasks WHERE id = ?').get(Number(id));

  // ---------------------------------------------------------------- delete the current work of a stage
  // Admin only, re-confirmed with the admin's own password; a safety copy is kept 3 days.
  app.post('/delete-active', need('staff.manage'), async (req, reply) => {
    const b = req.body ?? {};
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.me.id);
    if (!row || !bcrypt.compareSync(String(b.password ?? ''), row.password_hash)) return bad(reply, "Admin paroli noto'g'ri");
    const userId = Number(b.userId) || null;
    const safety = saveSafety(db, "Amaldagi ishlab chiqarishni o'chirishdan oldin", req.actor);
    return run(reply, () => {
      const deleted = deleteActiveWork(db, req.actor, { stage: String(b.stage ?? ''), userId });
      log(req, 'prod.delete_active', { stage: b.stage, userId, deleted, safety });
      return { ok: true, deleted, safety };
    });
  });

  // Admin only: what stands at the production stages, and clearing the chosen rows at no cost
  // (nothing to Foyda-zarar); a safety copy of the database is kept.
  app.get('/stage-leftovers', need('staff.manage'), async () => stageLeftovers(db));
  app.post('/stage-leftovers/clear', need('staff.manage'), async (req, reply) => {
    const safety = saveSafety(db, 'Bosqich qoldiqlarini tozalashdan oldin', req.actor);
    return run(reply, () => {
      const cleared = clearStageItems(db, req.body?.items, { note: String(req.body?.note ?? '').slice(0, 300) || null, actor: req.actor });
      log(req, 'prod.clear_stage_leftovers', { cleared, safety });
      return { ok: true, cleared, safety };
    });
  });

  // ---------------------------------------------------------------- "Qo'shimcha xarajatlar": piece-wage types
  // Kept once (Quyish, Qopqoq yopish...) with the rate per unit; recipes pick them.
  app.get('/wage-types', need(), async (req) => db.prepare(`SELECT w.*, (SELECT COUNT(DISTINCT recipe_id) FROM recipe_rates WHERE wage_type_id = w.id) AS recipes
    FROM wage_types w ${req.query.all === '1' ? '' : 'WHERE w.active = 1'} ORDER BY w.active DESC, w.sort, w.name`).all());
  const wageBody = (b, reply) => {
    const name = String(b?.name ?? '').trim().slice(0, 60);
    const amount = Number(b?.amount);
    if (!name) { bad(reply, 'Nomi shart'); return null; }
    if (!(amount >= 0)) { bad(reply, "1 birlik uchun summa noto'g'ri"); return null; }
    return { name, amount };
  };
  app.post('/wage-types', need('prod.manage'), async (req, reply) => {
    const d = wageBody(req.body, reply); if (!d) return reply;
    if (db.prepare('SELECT 1 FROM wage_types WHERE lower(name) = lower(?)').get(d.name)) return bad(reply, 'Bunday nomli tur bor');
    const id = Number(db.prepare('INSERT INTO wage_types (name, amount) VALUES (?, ?)').run(d.name, d.amount).lastInsertRowid);
    log(req, 'wage_type.create', { id, ...d });
    return { id };
  });
  app.patch('/wage-types/:id', need('prod.manage'), async (req, reply) => {
    const w = db.prepare('SELECT * FROM wage_types WHERE id = ?').get(Number(req.params.id));
    if (!w) return reply.code(404).send({ error: 'Topilmadi' });
    const d = wageBody({ name: req.body?.name ?? w.name, amount: req.body?.amount ?? w.amount }, reply); if (!d) return reply;
    if (db.prepare('SELECT 1 FROM wage_types WHERE lower(name) = lower(?) AND id <> ?').get(d.name, w.id)) return bad(reply, 'Bunday nomli tur bor');
    db.prepare('UPDATE wage_types SET name = ?, amount = ?, active = COALESCE(?, active) WHERE id = ?')
      .run(d.name, d.amount, req.body?.active == null ? null : Number(!!req.body.active), w.id);
    log(req, 'wage_type.update', { id: w.id, ...d });
    return { ok: true };
  });

  // ---------------------------------------------------------------- stages and maps
  app.get('/stages', need(), async (req) => stageList(db, { all: req.query.all === '1' && manager(req) }));
  app.post('/stages', need('prod.manage'), async (req, reply) => run(reply, () => {
    const id = saveStage(db, null, req.body ?? {});
    log(req, 'stage.create', { id, name: req.body?.name });
    return stageList(db, { all: true }).find((s) => s.id === id);
  }));
  app.put('/stages/:id', need('prod.manage'), async (req, reply) => run(reply, () => {
    const id = saveStage(db, Number(req.params.id), req.body ?? {});
    log(req, 'stage.update', { id, name: req.body?.name });
    return stageList(db, { all: true }).find((s) => s.id === id);
  }));
  // Is this person responsible for Tayyorlash (it needs no other permission)?
  app.get('/prep/mine', need(), async (req) => ({ mine: myStages(req).some((id) => { const w = getStage(db, id); return w.stage_code === 'prep' && !!w.active; }) }));
  // My stages with what is in them and what is waiting (managers: all with ?all=1).
  app.get('/board', need(), async (req) => ({
    stages: stageBoard(db, req.me.id, { all: req.query.all === '1' && viewAll(req) }),
    shift: (() => { const s = myShift(db, req.me.id); return s ? shiftDetail(db, s.id) : null; })(),
    // Today's plan: as quyma for the technologist, per product for the pourer.
    // hidden while the panel says so (Reja → "Ishlab chiqarishda ko'rsatish").
    plan: planShown(db) ? planView(db) : { day: today(), tech: [], pour: [], suggest: false },
    // Partiya cards: the counts I wrote and, for the storekeeper, the last accepted ones.
    ...(batchesOn(db) ? { batches: { mine: myCards(db, req.me.id), done: myDone(db, req.me.id), today: todayDone(db, myStages(req)), accepted: runs(req, finishedId()) ? acceptedCards(db) : [] } } : {}),
    // My unfinished tasks (started, waiting for a manager, or sent back).
    tasks: db.prepare("SELECT id FROM prod_tasks WHERE user_id = ? AND status IN ('open','approval') ORDER BY id DESC").all(req.me.id).map((t) => taskDetail(db, t.id)),
  }));
  app.get('/map/:productId', need(), async (req) => productMap(db, Number(req.params.productId)));
  // The Tex karta editor: every stage, whether it is on, its recipe and the recipes it may use.
  app.get('/tex/:productId', need(), async (req, reply) => {
    const p = db.prepare('SELECT id, name, kind, pack_id, label_id, batch_from FROM products WHERE id = ?').get(Number(req.params.productId));
    if (!p) return reply.code(404).send({ error: 'Topilmadi' });
    const on = new Map(productMap(db, p.id).map((s) => [s.id, s]));
    const list = (kind) => db.prepare('SELECT id, name FROM products WHERE kind = ? AND active = 1 AND has_variants = 0 ORDER BY name').all(kind);
    const wageTypes = db.prepare('SELECT id, name, amount FROM wage_types WHERE active = 1 ORDER BY sort, name').all();
    const fills = db.prepare("SELECT id, name FROM products WHERE kind IN ('semi', 'raw', 'main_raw') AND active = 1 AND has_variants = 0 ORDER BY kind = 'semi' DESC, name").all();
    return { product: p, packs: list('pack'), labels: list('label'), recycled: list('recycled'), wageTypes, fills, stages: db.prepare('SELECT * FROM warehouses WHERE is_stage = 1 AND active = 1 ORDER BY sort, id').all().map((w) => ({
      id: w.id, name: w.name, code: w.stage_code, type: w.stage_type, on: on.has(w.id), recipe_id: on.get(w.id)?.recipe_id ?? null,
      tex: TEX_STAGES.has(w.stage_code), reprocess: isReprocess(w.stage_code), wage_type_id: on.get(w.id)?.wage_type_id ?? null, fill_id: on.get(w.id)?.fill_id ?? null,
      recipes: w.stage_type === 'change' ? texRecipes(db, p.id, w) : [] })) };
  });
  app.put('/map/:productId', need('prod.manage'), async (req, reply) => run(reply, () => {
    const map = db.transaction(() => {
      if (req.body && ('packId' in req.body || 'labelId' in req.body)) setProductPack(db, Number(req.params.productId), req.body);
      setProductMap(db, Number(req.params.productId), req.body?.stages ?? req.body?.stageIds);
      if (req.body?.batchFrom !== undefined) setBatchFrom(db, Number(req.params.productId), req.body.batchFrom);
      // Quyish / Qadoqlash: the hidden recipe from the quyma, container, label and wage
      // strict (refuse what is missing) when saved from the Tex karta editor (it sends the container)
      syncTexRecipes(db, Number(req.params.productId), { strict: !!req.body && 'packId' in req.body });
      return productMap(db, Number(req.params.productId));
    })();
    log(req, 'product.map', { productId: Number(req.params.productId), stages: map.map((s) => s.name), ...(req.body?.batchFrom !== undefined ? { batchFrom: req.body.batchFrom } : {}) });
    return map;
  }));
  // "Oxirgi ishlarim" starts with the counts that can still be corrected
  app.get('/journal/mine', need(), async (req, reply) => {
    if (!viewAll(req) && !has(req, 'prod.history_own')) return deny(reply);
    const on = batchesOn(db);
    const open = on ? myCards(db, req.me.id) : [];
    if (req.query.all !== '1') return open;
    // the whole "Oxirgi ishlarim": the cards still open, the accepted ones, and the work no card stands
    // for (the technologist's, Tayyorlash; every stage while the cards are off); Qayta ishlash is a
    // document of its own
    const own = (code) => !on || ['produce', 'prep', 'reprocess_ok', 'reprocess_bad'].includes(code);
    return {
      open, done: on ? myDone(db, req.me.id) : [],
      accepted: on && runs(req, finishedId()) ? { stage: { ...getStage(db, finishedId()), code: 'finished' }, items: acceptedCards(db) } : null,
      tasks: stageJournal(db, { userId: req.me.id }).filter((t) => own(getStage(db, t.stage_id)?.stage_code)),
      reprocess: listReprocess(db, { userId: req.me.id, actor: req.actor, limit: 100 }),
    };
  });
  app.get('/journal', need(), async (req, reply) => {
    const stageId = Number(req.query.stageId) || null;
    if (!viewAll(req) && !has(req, 'prod.history_own')) return deny(reply);
    if (!viewAll(req) && !(stageId && runs(req, stageId))) return stageJournal(db, { userId: req.me.id, from: req.query.from || null, to: req.query.to || null });
    return stageJournal(db, { stageId, userId: Number(req.query.userId) || null, from: req.query.from || null, to: req.query.to || null });
  });

  // ---------------------------------------------------------------- recipes
  app.get('/recipes', need(), async (req, reply) => {
    if (viewAll(req) && req.query.mine !== '1') return listRecipes(db, { all: req.query.all === '1' && has(req, 'prod.manage') });
    return listRecipes(db, { stageIds: myStages(req) });
  });
  // ?productId: pouring that product — its Tex karta's container and label in place
  app.get('/recipes/:id', need(), async (req, reply) => {
    const pid = Number(req.query.productId) || null;
    const r = texApply(db, recipeDetail(db, Number(req.params.id)), pid);
    if (!r) return reply.code(404).send({ error: 'Topilmadi' });
    // pouring / packing: the limit (grams a unit around the product's netto weight)
    if (r.kind === 'pour' || r.kind === 'pack') {
      return { ...r, ...pourLimit(db, pid ?? r.product_id) };
    }
    return r;
  });
  // Quyish / Qadoqlash limitlari: each product's lightest and heaviest unit, grams
  app.get('/unit-limits', need(), async () => listUnitLimits(db));
  app.put('/unit-limits', need('prod.manage'), async (req, reply) => run(reply, () => {
    const items = saveUnitLimits(db, req.body?.items);
    log(req, 'prod.unit_limits', { items });
    return listUnitLimits(db);
  }));
  app.post('/recipes', need('prod.manage'), async (req, reply) => run(reply, () => {
    const id = saveRecipe(db, null, req.body ?? {});
    log(req, 'recipe.create', { id, name: req.body?.name });
    return recipeDetail(db, id);
  }));
  app.put('/recipes/:id', need('prod.manage'), async (req, reply) => run(reply, () => {
    const id = saveRecipe(db, Number(req.params.id), req.body ?? {});
    log(req, 'recipe.update', { id, name: req.body?.name });
    return recipeDetail(db, id);
  }));

  // ---------------------------------------------------------------- the technologist's shift
  app.get('/shift', need(), async (req) => {
    const s = myShift(db, req.me.id);
    return { shift: s ? shiftDetail(db, s.id) : null };
  });
  app.post('/shift', need(), async (req, reply) => run(reply, () => {
    const s = openShift(db, { uuid: req.body?.uuid, userId: req.me.id });
    log(req, 'prod.shift.open', { id: s.id, number: s.number });
    return { shift: shiftDetail(db, s.id) };
  }));
  // "Qabul qilingan sut": the accepted collector shifts this shift used (each once).
  app.get('/milk-shifts', need(), async (req) => {
    const s = myShift(db, req.me.id);
    return milkShifts(db, s);
  });
  app.put('/shifts/:id/milk', need(), async (req, reply) => run(reply, () => {
    const d = setShiftMilk(db, Number(req.params.id), req.body?.shiftIds, req.me.id);
    log(req, 'prod.shift.milk', { id: d.id, shifts: req.body?.shiftIds });
    return { shift: d };
  }));
  // "Sotuvga o'tkazish": whole / skim milk from the open shift straight to the finished-goods warehouse
  app.get('/to-sale/products', need(), async () => toSaleProducts(db));
  app.post('/to-sale', need(), async (req, reply) => run(reply, () => {
    const r = shiftToSale(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'prod.shift.to_sale', { doc: r.doc.id, productId: req.body?.productId, qty: req.body?.qty });
    return r;
  }));
  // "Omborda qoldirish" (3.15): part of a quyma waiting at a stage → Tayyor mahsulot ombori by weight
  app.post('/keep-store', need('prod.keep_store'), async (req, reply) => run(reply, () => {
    const r = keepToStore(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'prod.keep_store', { doc: r.doc.id, productId: req.body?.productId, qty: req.body?.qty });
    return r;
  }));
  // "Omborda qoldirish": milk left in Sut ombori for the next shift
  app.put('/shift/keep', need(), async (req, reply) => run(reply, () => {
    const d = setShiftKeep(db, req.body ?? {}, { userId: req.me.id });
    log(req, 'prod.shift.keep', { id: d.id, qty: req.body?.qty });
    return { shift: d };
  }));
  // The separator cream, any time during the shift (posted at closing).
  app.put('/shifts/:id/cream', need(), async (req, reply) => run(reply, () => {
    const d = setShiftCream(db, Number(req.params.id), req.body ?? {}, { userId: req.me.id });
    log(req, 'prod.shift.cream', { id: d.id, outputs: req.body?.outputs });
    return { shift: d };
  }));
  // Separation, before closing: skim milk made = skim milk used; the cream is entered.
  app.post('/shifts/:id/separation', need(), async (req, reply) => run(reply, () => {
    const d = separateShift(db, Number(req.params.id), req.body ?? {}, { actor: req.actor, userId: req.me.id });
    log(req, 'prod.shift.separation', { id: d.id });
    return { shift: d };
  }));
  app.post('/shifts/:id/close', need(), async (req, reply) => {
    const s = db.prepare('SELECT * FROM prod_shifts WHERE id = ?').get(Number(req.params.id));
    if (!s) return reply.code(404).send({ error: 'Topilmadi' });
    if (s.user_id !== req.me.id) return deny(reply);
    return run(reply, () => {
      const r = closeShift(db, s.id, req.body ?? {}, { actor: req.actor });
      log(req, r.needApproval ? 'prod.shift.approval' : 'prod.shift.close', { id: s.id, number: s.number });
      return r;
    });
  });

  // ---------------------------------------------------------------- shifts (managers)
  app.get('/shifts', need(), async (req) => {
    if (!viewAll(req)) return listShifts(db, { userId: req.me.id });
    return listShifts(db, { status: req.query.status || null, from: req.query.from || null, to: req.query.to || null, userId: Number(req.query.userId) || null });
  });
  app.get('/shifts/:id', need(), async (req, reply) => {
    const d = shiftDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (d.user_id !== req.me.id && !viewAll(req)) return deny(reply);
    return d;
  });
  app.post('/shifts/:id/approve', need('prod.approve'), async (req, reply) => run(reply, () => {
    const r = approveShift(db, Number(req.params.id), req.actor, req.body?.note);
    log(req, 'prod.shift.approve', { id: Number(req.params.id), note: req.body?.note });
    return r;
  }));
  app.post('/shifts/:id/reject', need('prod.approve'), async (req, reply) => run(reply, () => {
    const r = rejectShiftApproval(db, Number(req.params.id), req.actor, req.body?.note);
    log(req, 'prod.shift.reject', { id: Number(req.params.id), note: req.body?.note });
    return r;
  }));

  // ---------------------------------------------------------------- "Partiya" cards (erp/batches.js)
  const OLD_APP = 'Ish tartibi yangilandi — ilovani yangilang';
  const NOT_YOURS = { error: "Siz bu bosqichga mas'ul emassiz" };
  const codeOf = (id) => getStage(db, id)?.stage_code;
  const who = (req) => ({ actor: req.actor, userId: req.me.id });
  const stagePerm = (req, stageId) => runs(req, stageId) && (manager(req) || !['incubator', 'cold'].includes(codeOf(stageId)) || has(req, `prod.${codeOf(stageId)}`));
  const sees = (req, b) => viewAll(req) || b.user_id === req.me.id || runs(req, finishedId()) || b.steps.some((s) => runs(req, s.stage_id));
  app.get('/batches/mode', need(), async (req) => (manager(req) ? batchReady(db) : { on: batchesOn(db) }));
  app.put('/batches/mode', need('staff.manage'), async (req, reply) => run(reply, () => {
    const r = setBatchMode(db, req.body?.on === true);
    log(req, 'prod.batch.mode', { on: r.on });
    return r;
  }));
  app.get('/batches/free/:productId', need(), async (req) => freeQty(db, Number(req.params.productId)));
  app.get('/batches', need(), async (req, reply) => {
    const q = req.query;
    if (!viewAll(req) && !runs(req, q.stageId ? q.stageId : finishedId())) return deny(reply);
    return listBatches(db, { status: q.status === 'all' ? null : q.status || 'open', stageId: Number(q.stageId) || null, from: q.from, to: q.to, limit: q.limit });
  });
  app.get('/batches/:id', need(), async (req, reply) => {
    const b = batchDetail(db, Number(req.params.id));
    if (!b) return reply.code(404).send({ error: 'Topilmadi' });
    return sees(req, b) ? b : deny(reply);
  });
  app.post('/batches', need(), async (req, reply) => {
    const b = req.body ?? {};
    const old = b.batchId ? batchDetail(db, Number(b.batchId)) : null;
    if (b.batchId && !old) return reply.code(404).send({ error: 'Topilmadi' });
    if (old && old.user_id !== req.me.id && !manager(req)) return deny(reply);
    if (!runs(req, old?.stage_id ?? b.stageId)) return reply.code(403).send(NOT_YOURS);
    return run(reply, () => {
      const r = pourBatch(db, b, who(req));
      log(req, 'prod.batch.pour', { id: r.id, units: b.units });
      return r;
    });
  });
  app.post('/batches/:id/step', need(), async (req, reply) => {
    if (!stagePerm(req, req.body?.stageId)) return reply.code(403).send(NOT_YOURS);
    return run(reply, () => {
      const r = stepBatch(db, Number(req.params.id), req.body, who(req));
      log(req, 'prod.batch.step', { id: r.id, stageId: req.body.stageId, qty: req.body.qty });
      return r;
    });
  });
  for (const [path, fn] of [['accept', acceptBatch], ['correct', correctBatch]]) {
    app.post(`/batches/:id/${path}`, need(), async (req, reply) => {
      if (!runs(req, finishedId())) return reply.code(403).send({ error: "Omborga qabul qilishga ruxsat yo'q" });
      return run(reply, () => {
        const r = fn(db, Number(req.params.id), req.body ?? {}, { ...who(req), leader: has(req, 'prod.approve') });
        log(req, `prod.batch.${path}`, { id: r.id, qty: req.body?.qty });
        return r;
      });
    });
  }
  // "Baribir saqlash": the leader approves the weight or sends the card back to its author
  for (const [path, ok] of [['limit-approve', true], ['limit-reject', false]]) {
    app.post(`/batches/:id/${path}`, need('prod.approve'), async (req, reply) => run(reply, () => {
      const r = answerLimit(db, Number(req.params.id), ok, req.body?.note, req.actor);
      log(req, ok ? 'prod.batch.limit_ok' : 'prod.batch.limit_no', { id: r.id, label: r.label, note: req.body?.note });
      return r;
    }));
  }
  app.post('/batches/:id/cancel', need(), async (req, reply) => {
    const b = batchDetail(db, Number(req.params.id));
    if (!b) return reply.code(404).send({ error: 'Topilmadi' });
    // the author, until the next stage has counted it; the leader any time before acceptance
    const own = b.user_id === req.me.id && !b.steps.slice(1).some((s) => s.qty != null);
    if (!own && !has(req, 'prod.approve')) return deny(reply);
    return run(reply, () => {
      const r = cancelBatch(db, b.id, req.body?.reason, req.actor);
      log(req, 'prod.batch.cancel', { id: b.id, reason: req.body?.reason });
      return r;
    });
  });

  // ---------------------------------------------------------------- tasks
  // A 'change' stage: start from its recipe, then complete with the real quantities.
  app.post('/tasks', need(), async (req, reply) => {
    const r = db.prepare('SELECT stage_id FROM recipes WHERE id = ?').get(Number(req.body?.recipeId));
    const stageId = Number(req.body?.stageId) || r?.stage_id;
    if (!stageId) return bad(reply, 'Bosqichni tanlang');
    if (!runs(req, stageId)) return reply.code(403).send({ error: 'Siz bu bosqichga mas\'ul emassiz' });
    // Qadoqlash with no stage before it on the Tex karta = from a warehouse: 3.4
    if (getStage(db, stageId)?.stage_code === 'pack' && !manager(req)) {
      const pid = Number(req.body?.productId) || db.prepare('SELECT product_id FROM recipes WHERE id = ?').get(Number(req.body?.recipeId))?.product_id;
      if (pid && !prevStage(db, pid, stageId) && !has(req, 'prod.pack_store')) return reply.code(403).send({ error: "Ombordan olib qadoqlashga ruxsat yo'q" });
    }
    return run(reply, () => {
      const t = startPour(db, { ...req.body, stageId }, { actor: req.actor, userId: req.me.id });
      log(req, 'prod.task.create', { id: t.id, number: t.number, stageId });
      return taskDetail(db, t.id);
    });
  });
  // "Multi quyish": several products of one quyma in one go (erp/batches.js)
  app.post('/multi', need(), async (req, reply) => {
    const stageId = Number(req.body?.stageId);
    if (!runs(req, stageId)) return reply.code(403).send(NOT_YOURS);
    if (codeOf(stageId) === 'pack' && !manager(req) && !has(req, 'prod.pack_store') && (req.body?.items ?? []).some((x) => !prevStage(db, Number(x.productId), stageId))) {
      return reply.code(403).send({ error: "Ombordan olib qadoqlashga ruxsat yo'q" });
    }
    return run(reply, () => {
      const m = startMulti(db, req.body ?? {}, who(req));
      log(req, 'prod.multi.start', { id: m.id, stageId, qty: m.qty, products: m.items.map((x) => x.product_id) });
      return m;
    });
  });
  // the author (or a manager) finishes and drops it, like any started task
  const multiOf = (req, reply, look = false) => {
    const m = multiDetail(db, req.params.id);
    if (!m) { reply.code(404).send({ error: 'Topilmadi' }); return null; }
    if (m.user_id !== req.me.id && !manager(req) && !(look && (viewAll(req) || runs(req, m.stage_id)))) { deny(reply); return null; }
    return m;
  };
  app.get('/multi/:id', need(), async (req, reply) => multiOf(req, reply, true) ?? reply);
  app.post('/multi/:id/complete', need(), async (req, reply) => {
    if (!multiOf(req, reply)) return reply;
    return run(reply, () => {
      const batches = finishMulti(db, req.params.id, req.body ?? {}, { actor: req.actor });
      log(req, 'prod.multi.done', { id: req.params.id, qty: req.body?.qty, cards: batches.map((b) => b.id) });
      return { batches };
    });
  });
  app.post('/multi/:id/cancel', need(), async (req, reply) => {
    if (!multiOf(req, reply)) return reply;
    return run(reply, () => {
      const r = cancelMulti(db, req.params.id, req.actor, req.body?.reason);
      log(req, 'prod.multi.cancel', { id: req.params.id, reason: req.body?.reason });
      return r;
    });
  });
  // A 'keep' stage: one step (move qty on from the previous stage).
  app.post('/moves', need(), async (req, reply) => {
    const stageId = Number(req.body?.stageId);
    if (!runs(req, stageId)) return reply.code(403).send({ error: 'Siz bu bosqichga mas\'ul emassiz' });
    if (batchesOn(db)) return bad(reply, OLD_APP);
    const need2 = { incubator: 'prod.incubator', cold: 'prod.cold' }[getStage(db, stageId)?.stage_code];
    if (need2 && !manager(req) && !has(req, need2)) return reply.code(403).send({ error: "Bu bosqichda qabul qilishga ruxsat yo'q" });
    return run(reply, () => {
      const r = keepTask(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
      log(req, 'prod.move', { id: r.task.id, stageId, productId: req.body?.productId, qty: req.body?.qty, lost: req.body?.lost });
      return r;
    });
  });
  app.get('/tasks/:id', need(), async (req, reply) => {
    const t = taskDetail(db, Number(req.params.id));
    if (!t) return reply.code(404).send({ error: 'Topilmadi' });
    if (t.user_id !== req.me.id && !viewAll(req) && !(t.stage_id && runs(req, t.stage_id))) return deny(reply);
    // a pour started while Partiya cards are on: finishing it opens a card
    if (batchesOn(db) && t.status === 'open' && ['pour', 'pack'].includes(t.kind)) return { ...t, batch_mode: true, fill: fillOf(db, taskOf(t.id)) };
    return t;
  });
  app.post('/tasks/:id/complete', need(), async (req, reply) => {
    const t = taskOf(req.params.id);
    if (!t) return reply.code(404).send({ error: 'Topilmadi' });
    if (t.user_id !== req.me.id && !manager(req)) return deny(reply);
    return run(reply, () => {
      if (['pour', 'pack'].includes(t.kind) && (batchesOn(db) || JSON.parse(t.result || '{}').card)) {
        const card = finishPour(db, t, req.body ?? {}, { actor: req.actor, userId: t.user_id });
        log(req, 'prod.batch.pour', { id: card.id, units: req.body?.outputQty });
        return { batch: card, task: taskDetail(db, t.id) };
      }
      const r = completeTask(db, t.id, req.body ?? {}, { actor: req.actor });
      log(req, r.needApproval ? 'prod.task.approval' : 'prod.task.done', { id: t.id });
      return r;
    });
  });
  app.post('/tasks/:id/cancel', need(), async (req, reply) => {
    const t = taskOf(req.params.id);
    if (!t) return reply.code(404).send({ error: 'Topilmadi' });
    // own work: 3.11 (an unfinished task can always be dropped); anyone's: 3.13
    if (!has(req, 'prod.approve') && (t.user_id !== req.me.id || (t.status !== 'open' && !has(req, 'prod.cancel_own')))) return deny(reply);
    return run(reply, () => {
      const r = cancelTask(db, t.id, req.actor, req.body?.reason);
      log(req, 'prod.task.cancel', { id: t.id, reason: req.body?.reason });
      return r;
    });
  });
  // Tuzatish: a finished pouring / packing task or stage move with a wrong count — its author, or the leader (3.13)
  app.post('/tasks/:id/correct', need(), async (req, reply) => {
    const t = taskOf(req.params.id);
    if (!t) return reply.code(404).send({ error: 'Topilmadi' });
    if (t.user_id !== req.me.id && !has(req, 'prod.approve')) return deny(reply);
    return run(reply, () => {
      const r = correctTask(db, t.id, req.body ?? {}, { actor: req.actor, userId: req.me.id });
      log(req, 'prod.task.correct', { id: t.id, qty: req.body?.qty, note: req.body?.note });
      return r;
    });
  });
  app.post('/tasks/:id/approve', need('prod.approve'), async (req, reply) => run(reply, () => {
    const r = approveTask(db, Number(req.params.id), req.actor, req.body?.note);
    log(req, 'prod.task.approve', { id: Number(req.params.id), note: req.body?.note });
    return r;
  }));
  app.post('/tasks/:id/reject', need('prod.approve'), async (req, reply) => run(reply, () => {
    const r = rejectTaskApproval(db, Number(req.params.id), req.actor, req.body?.note);
    log(req, 'prod.task.reject', { id: Number(req.params.id), note: req.body?.note });
    return r;
  }));

  app.get('/approvals', need('prod.approve'), async () => ({ ...approvals(db), batches: limitWaiting(db) }));

  // ---------------------------------------------------------------- Reja (plan)
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
  app.get('/plans', need(), async (req) => listPlans(db, { from: isDay(req.query.from) ? req.query.from : null, to: isDay(req.query.to) ? req.query.to : null }));
  app.get('/plans/view', need(), async (req) => planView(db, isDay(req.query.day) ? req.query.day : today()));
  app.get('/plans/shown', need(), async () => ({ shown: planShown(db) }));
  app.put('/plans/shown', need('prod.manage'), async (req) => {
    setSetting(db, 'erp_plan_shown', req.body?.shown ? '1' : '0');
    log(req, 'plan.shown', { shown: planShown(db) });
    return { shown: planShown(db) };
  });
  app.get('/plans/report', need(), async (req, reply) => {
    if (!viewAll(req)) return deny(reply);
    const to = isDay(req.query.to) ? req.query.to : today();
    const from = isDay(req.query.from) ? req.query.from : `${to.slice(0, 7)}-01`;
    return planReport(db, { from, to });
  });
  app.get('/plans/:day', need(), async (req, reply) => planOf(db, req.params.day) ?? reply.code(404).send({ error: 'Topilmadi' }));
  app.put('/plans/:day', need('prod.manage'), async (req, reply) => run(reply, () => {
    const p = savePlan(db, req.params.day, req.body?.lines, req.actor, { suggest: req.body?.suggest });
    log(req, 'plan.save', { day: req.params.day, lines: p.lines.length });
    return p;
  }));
  app.delete('/plans/:day', need('prod.manage'), async (req, reply) => run(reply, () => {
    deletePlan(db, req.params.day);
    log(req, 'plan.delete', { day: req.params.day });
    return { ok: true };
  }));
  // ---------------------------------------------------------------- Yaroqli / Yaroqsiz qayta ishlash
  // The reprocessor (prod.reprocess), a keeper of the stage, or a manager. Two steps:
  // Boshlash (products from Vozvrat to the stage), Yakunlash (containers / labels back
  // "Yuvilgan", the rest becomes the recycled product). Costs are stripped as everywhere.
  const repStages = (req) => reprocessStages(db).filter((st) => manager(req) || has(req, 'prod.reprocess') || isKeeper(db, req.me.id, st.id));
  const repOk = (req, stageId) => repStages(req).some((st) => st.id === Number(stageId));
  const repAll = (req) => viewAll(req) || manager(req);
  app.get('/reprocess/stages', need(), async (req) => repStages(req));
  app.get('/reprocess/products', need(), async (req, reply) => {
    if (!repOk(req, req.query.stageId)) return deny(reply);
    return run(reply, () => reprocessProducts(db, Number(req.query.stageId), { showStock: true }));
  });
  // whom a lost container may be charged to
  app.get('/reprocess/staff', need(), async (req, reply) => {
    if (!repStages(req).length) return deny(reply);
    const agents = new Set(agentIds(db));
    return db.prepare('SELECT u.id, u.name FROM users u WHERE u.active = 1 AND COALESCE(u.is_staff, 1) = 1 ORDER BY u.name').all().filter((u) => !agents.has(u.id));
  });
  app.get('/reprocess', need(), async (req, reply) => {
    if (!repAll(req) && !repStages(req).length) return deny(reply);
    return listReprocess(db, { from: isDay(req.query.from) ? req.query.from : null, to: isDay(req.query.to) ? req.query.to : null,
      stageId: Number(req.query.stageId) || null, phase: req.query.phase === 'open' ? 'open' : null,
      // a worker sees what is open at their stages and what they did
      userId: repAll(req) || req.query.phase === 'open' ? null : req.me.id })
      .filter((d) => repAll(req) || repOk(req, d.stage_id));
  });
  app.get('/reprocess/:id', need(), async (req, reply) => {
    const d = reprocessDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!repAll(req) && !repOk(req, d.stage_id)) return deny(reply);
    return d;
  });
  app.post('/reprocess', need(), async (req, reply) => {
    if (!repOk(req, req.body?.stageId)) return deny(reply);
    return run(reply, () => {
      const d = startReprocess(db, req.body ?? {}, { actor: req.actor, userId: req.me.id });
      log(req, 'reprocess.start', { id: d.id, number: d.number, stage: d.stage });
      return d;
    });
  });
  app.post('/reprocess/:id/finish', need(), async (req, reply) => {
    const d = reprocessDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!repOk(req, d.stage_id)) return deny(reply);
    // sent again from the app's offline queue after it went through: the same answer
    if (d.finished_at && d.status === 'posted') return d;
    return run(reply, () => {
      const x = finishReprocess(db, d.id, req.body ?? {}, { actor: req.actor });
      log(req, 'reprocess.finish', { id: x.id, number: x.number });
      return x;
    });
  });
  // a started one by whoever runs the stage; a finished one only by a manager
  app.post('/reprocess/:id/cancel', need(), async (req, reply) => {
    const d = reprocessDetail(db, Number(req.params.id));
    if (!d) return reply.code(404).send({ error: 'Topilmadi' });
    if (!(manager(req) || (d.phase === 'open' && repOk(req, d.stage_id)))) return deny(reply);
    return run(reply, () => {
      const x = cancelReprocess(db, d.id, String(req.body?.reason ?? '').trim() || 'Bekor qilindi', req.actor);
      log(req, 'reprocess.cancel', { id: x.id, number: x.number, reason: req.body?.reason });
      return x;
    });
  });
}
