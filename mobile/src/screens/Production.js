import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as api from '../api';
import { ask, notify } from '../dialog';
import { Btn, Chip, Err, Header, Keypad, Pill, READABLE, PickSheet, fmtDT, kioskField, textMatch, toNumber, useLoad, FORM } from '../components';
import * as store from '../db';
import { C, fmtQty, s } from '../ui';
import { HoldChip, PackTable, PourTable, StockBtn, shortText } from './Pour';

// Stages (Yaya 2.0, stage 10): every person runs the stages they are responsible
// for. A stage shows what is waiting in the stage before it; a "change" stage makes
// something new from its recipe (materials are taken by themselves from the
// warehouses the person keeps), a "keep" stage moves the same product on. The
// technologist sees the shift's milk at the top, with separation (entered at the
// end of the shift). "Who did it with you" decides the piece wages.
// No sums anywhere — the server does not send them to staff.

const Q = "Internet yo'q — navbatga qo'yildi, internet chiqqanda o'zi yuboriladi (yuqoridagi ⏳ belgisida ko'rinadi)";
const prod = (method, path, body, opts) => api.erp(method, `/prod${path}`, body, opts);
// Responsible for "Tayyorlash": the stage's own list says so, no permission is needed (asked once).
let prepMine = false;
export async function loadPrepMine() { try { prepMine = !!(await prod('GET', '/prep/mine')).mine; } catch { prepMine = false; } }
export const canProduce = () => prepMine || api.canAny('prod.work', 'prod.pour', 'prod.pack', 'prod.cap', 'prod.incubator', 'prod.cold', 'prod.reprocess', 'prod.manage', 'stock.transfer');
const PER_UNIT = new Set(['pour', 'pack', 'cap', 'reprocess']);

const TASK = { open: ['Jarayonda', 'warn'], approval: ['Rahbar tasdig\'ini kutmoqda', 'warn'], done: ['Bajarildi', 'ok'], cancelled: ['Bekor qilingan', 'err'] };
function Badge({ map, status }) {
  const [t, color] = map[status] ?? [status, null];
  return <Pill text={t} tone={color || 'muted'} />;
}
const weightKg = (unit, qty) => { const u = String(unit || 'kg').toLowerCase(); return u === 'g' || u === 'gramm' ? qty / 1000 : u === 'dona' ? 0 : qty; };
const r3 = (n) => Math.round(n * 1000) / 1000;

export function Num({ value, onChange, unit, width = 120, placeholder = '0' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <TextInput style={[s.input, { width, paddingVertical: 8, fontSize: 18, textAlign: 'right' }]} keyboardType="decimal-pad" value={String(value ?? '')}
        {...kioskField(value, onChange)} placeholder={placeholder} placeholderTextColor={C.placeholder} />
      {!!unit && <Text style={[s.muted, { minWidth: 30 }]}>{unit}</Text>}
    </View>
  );
}

// "Who did it with you?" — the person doing it is ticked; others can be added. A shared login
// (Foydalanuvchi, not Xodim) is nobody: nothing is ticked and the people pick themselves.
export const myTeam = () => { const me = api.me(); return me && me.isStaff !== false ? [me.id] : []; };
export function Workers({ staff, team, setTeam }) {
  const me = api.me();
  return (
    <View style={[s.card, { gap: 8 }]}>
      <Text style={s.muted}>Kim bilan qildingiz?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(staff ?? []).filter((u) => u.is_staff !== 0 && (u.worker !== 0 || u.id === me?.id)).map((u) => (
          <Chip key={u.id} label={u.id === me?.id ? `${u.name} (men)` : u.name} on={team.includes(u.id)}
            onPress={() => setTeam(team.includes(u.id) ? (team.length > 1 ? team.filter((x) => x !== u.id) : team) : [...team, u.id])} />
        ))}
      </View>
      <Text style={team.length ? s.muted : s.err}>{team.length ? `${team.length} kishi` : "Ishni kim qilganini tanlang"}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- my stages
export function Production({ tick, focus, onAll, onTask, onNew, onClose, onMove, onMulti, onMultiNew }) {
  const wide = useWindowDimensions().width >= 900;
  const { data, err, busy, load } = useLoad(() => prod('GET', '/board'), [tick]);
  // today's plan for a product (pourer)
  const planOf = (w) => (data?.plan?.pour ?? []).find((x) => x.product_id === w.product_id);
  // from Bugun → Boshlash: only that stage and the products of that one quyma (its Tex kartas)
  const allStages = (data?.stages ?? []).filter((x) => x.code !== 'reprocess_ok' && x.code !== 'reprocess_bad');
  const focused = focus && allStages.some((x) => x.id === focus.stageId) ? focus : null;
  const stages = focused ? allStages.filter((x) => x.id === focused.stageId) : allStages;
  const sh = data?.shift;
  const produce = focused ? null : stages.find((x) => x.code === 'produce');
  const sm = sh?.summary;
  const today = useToday();
  const [adding, setAdding] = useState(null); // the produce stage while "+ Qo'shish" is open
  const [creamOpen, setCreamOpen] = useState(false);
  const [more, setMore] = useState({}); // stage id → its "+ Qo'shish" part is open
  const [pick, setPick] = useState(null); // "Multi quyish": { stageId, key: the quyma, ids } — products marked by holding one
  const quymaKey = (w) => (w.waiting ? `${w.waiting.product_id}:${w.waiting.from}` : null);
  // started multi pours: their tasks stand as one row
  const multis = Object.values((data?.tasks ?? []).filter((t) => t.multi && t.status === 'open').reduce((g, t) => { (g[t.multi] ??= { id: t.multi, tasks: [] }).tasks.push(t); return g; }, {}));
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Err err={err} />
      {focused && <Btn title="← Barcha ishlar" kind="ghost" onPress={onAll} />}
      {data && !stages.length && (
        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.h2}>Bosqich biriktirilmagan</Text>
          <Text style={s.muted}>Rahbar sizni bosqichga mas'ul qilib belgilasin (panel → Ishlab chiqarish → Bosqichlar).</Text>
        </View>
      )}
      {produce && (
        <View style={[s.card, { gap: 8 }]}>
          {/* Umumiy = the shift's Yog'li sut + Yog'siz sut + Separator qaymog'i (entered any time) */}
          <View style={{ backgroundColor: C.accent, borderRadius: 14, padding: 14, gap: 8 }}>
            <Text style={{ color: C.accentText, opacity: 0.85, fontSize: 13, letterSpacing: 1 }}>UMUMIY{sh ? ` · ${sh.label}` : ''}</Text>
            <Text style={{ color: C.accentText, fontSize: 40, fontWeight: '800', letterSpacing: -0.5 }}>{fmtQty(sm?.total ?? 0)} <Text style={{ fontSize: 18, fontWeight: '400' }}>kg</Text></Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {[["Yog'li sut", sm?.milk_direct ?? 0], ["Yog'siz sut", sm?.skim_used ?? 0]].map(([t, q]) => (
                <View key={t} style={{ borderWidth: 1, borderColor: C.accentText, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6, opacity: 0.9 }}>
                  <Text style={{ color: C.accentText }}>{t} {fmtQty(q)}</Text>
                </View>
              ))}
              {sm?.separated ? (
                <View style={{ borderWidth: 1, borderColor: C.accentText, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6 }}><Text style={{ color: C.accentText }}>Separator qaymog'i {fmtQty(sm.cream)}</Text></View>
              ) : (
                <Pressable disabled={!sh || sh.status !== 'open'} onPress={() => setCreamOpen(true)}
                  style={({ pressed }) => [{ backgroundColor: C.accentText, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6, opacity: !sh || sh.status !== 'open' ? 0.5 : 1 }, pressed && { opacity: 0.7 }]}>
                  <Text style={{ color: C.accent, fontWeight: '600' }}>{sm?.cream_input > 0 ? `Separator qaymog'i ${fmtQty(sm.cream_input)} ✎` : "+ Separator qaymog'i"}</Text>
                </Pressable>
              )}
            </View>
          </View>
          {sh ? (
            <>
              <Text style={s.muted}>Qabul qilingan (tanlangan smenalar): {fmtQty(sm?.received ?? 0)} kg · ochildi {fmtDT(sh.opened_at)}</Text>
              {sm?.need_separation && <Text style={{ color: C.warn }}>Yog'siz sut ishlatildi — separator qaymog'ini kiriting</Text>}
              {sh.status === 'approval' && <Text style={{ color: C.warn }}>Smena yakuni rahbar tasdig'ini kutmoqda</Text>}
              {!!sh.approval_note && <Text style={{ color: C.err }}>Rahbar: {sh.approval_note}</Text>}
            </>
          ) : null}
          {sh?.status === 'open' && <Btn title="Smenani yopish" kind="ghost" onPress={onClose} />}
          {creamOpen && sh && <CreamSheet shift={sh} onClose={() => setCreamOpen(false)} onSaved={() => { setCreamOpen(false); load(); }} />}
        </View>
      )}
      {produce && !!data?.plan?.tech?.length && (
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.h2}>Bugungi rejalar</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {data.plan.tech.map((t) => {
              const left = Math.max(0, r3(t.qty - t.made));
              // grey — not started; yellow — a batch is cooking; dark green — the plan is made
              // (or more); light green — finished, but less than planned
              const [bg, fg, label] = t.started ? ['#E3B341', '#2A1F00', 'jarayonda']
                : t.made >= t.qty - 0.001 && t.made > 0 ? ['#1B6B47', '#FFFFFF', 'bajarildi']
                : t.made > 0 ? ['#8FD3A8', '#0B3320', 'rejadan kam']
                : ['#9AA3A0', '#FFFFFF', 'boshlanmagan'];
              return (
                <Pressable key={t.recipe_id} onPress={() => onNew({ stageId: produce.id, recipeId: t.recipe_id, planKg: left || t.qty, planHint: data.plan.suggest !== false })}
                  style={({ pressed }) => [s.card, { minWidth: 150, flexGrow: 1, flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderColor: bg, borderWidth: 2 }, pressed && { opacity: 0.6 }]}>
                  <View style={{ backgroundColor: bg, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 6, minWidth: 64, alignItems: 'center' }}>
                    <Text style={{ color: fg, fontWeight: '700' }}>{fmtQty(t.qty)} {t.unit}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.text, { fontWeight: '700' }]}>{t.quyma}</Text>
                    <Text style={s.muted}>{t.made ? `chiqdi ${fmtQty(t.made)} · ` : ''}{label}</Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
      {(focused ? [] : multis).map((m) => (
        <Pressable key={m.id} onPress={() => onMulti(m.id)} style={({ pressed }) => [s.card, { gap: 4, backgroundColor: C.warnSoft, borderColor: C.warnSoft }, pressed && { opacity: 0.6 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { fontWeight: '700', flex: 1 }]}>Multi quyish: {m.tasks.slice().reverse().map((t) => t.product).join(' + ')}</Text>
            <Badge map={TASK} status="open" />
          </View>
          <Text style={s.muted}>{m.tasks.slice().reverse().map((t) => `${fmtQty(t.factor)} dona`).join(' + ')} · {fmtQty(m.tasks.reduce((a, t) => a + t.plan.filter((l) => !PACK.has(l.product_kind)).reduce((b, l) => b + l.qty, 0), 0))} kg</Text>
        </Pressable>
      ))}
      {(focused ? [] : (data?.tasks ?? []).filter((t) => !(t.multi && t.status === 'open'))).map((t) => (
        <Pressable key={t.id} onPress={() => onTask(t.id)} style={({ pressed }) => [s.card, { gap: 4, backgroundColor: C.warnSoft, borderColor: C.warnSoft }, pressed && { opacity: 0.6 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={[s.text, { fontWeight: '700', flex: 1 }]}>{data.batches && (t.kind === 'pour' || t.kind === 'pack') ? '' : `${t.label} · `}{t.product ?? t.recipe ?? t.stage}</Text>
            <Badge map={TASK} status={t.status} />
          </View>
          <Text style={s.muted}>{t.plan.map((l) => `${l.product} ${fmtQty(l.qty)} ${l.unit}`).join(' · ')}</Text>
          {!!t.approval_note && t.status === 'open' && <Text style={{ color: C.err }}>Rad etildi: {t.approval_note}</Text>}
        </Pressable>
      ))}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}>
      {stages.map((st) => (
        <View key={st.id} style={[s.card, { gap: 8, flexBasis: wide ? '45%' : '100%', flexGrow: 1 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[s.h2, { flex: 1 }]}>{st.name}</Text>
            <Pill text={st.type_label} />
          </View>
          {st.type === 'change' && (st.code === 'produce' || st.code === 'prep') ? (
            // Few details on the technologist's screen (Tayyorlash is the same): only what was added for today
            // (besides the plan above), and "+ Qo'shish" to pick another quyma by search.
            <>
              {today.list.map((rid) => {
                const w = st.waiting.find((x) => x.recipe_id === rid);
                if (!w) return null;
                return (
                  <View key={rid} style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: C.line }}>
                    <Pressable onPress={() => onNew({ stageId: st.id, recipeId: rid })} style={({ pressed }) => [{ flex: 1, paddingVertical: 10 }, pressed && { opacity: 0.6 }]}>
                      <Text style={[s.text, { fontWeight: '600' }]}>{w.recipe}{w.product && w.product !== w.recipe ? ` → ${w.product}` : ''}</Text>
                    </Pressable>
                    <Pressable onPress={() => today.remove(rid)} hitSlop={10} style={{ padding: 8 }}><Text style={{ color: C.muted, fontSize: 16 }}>✕</Text></Pressable>
                  </View>
                );
              })}
              <Btn title="+ Qo'shish" kind="ghost" onPress={() => setAdding(st)} />
            </>
          ) : st.type === 'change' ? (
            // Grouped by what waits (e.g. one quyma for several products): the worker chooses what to make.
            // What has nothing waiting (made from a warehouse, a quyma at 0 or below) sits behind "+ Qo'shish".
            (() => {
              const groups = Object.values(st.waiting.reduce((g, w) => {
                // "Partiya: Ombordan" products stand apart: never shown by themselves
                const k = w.waiting ? `${w.waiting.product_id}:${w.waiting.from}${w.stock ? ':s' : ''}` : `x${w.product_id}`;
                (g[k] ??= { head: w.waiting, stock: !!w.stock, items: [] }).items.push(w);
                return g;
              }, {})).filter((grp) => !focused || ((!grp.stock || (pick && pick.key === focused.key)) && grp.head && `${grp.head.product_id}:${grp.head.from}` === focused.key));
              const mark = pick?.stageId === st.id ? pick : null;
              const flip = (w) => setPick((o) => { const ids = o.ids.includes(w.product_id) ? o.ids.filter((x) => x !== w.product_id) : [...o.ids, w.product_id]; return ids.length ? { ...o, ids } : null; });
              const openMulti = () => {
                const items = mark.ids.map((pid) => st.waiting.find((w) => w.product_id === pid)).filter(Boolean);
                const h = items[0].waiting;
                onMultiNew({ stageId: st.id, items, avail: h.qty, waiting: { ...h, common: st.common } });
              };
              const live = (grp) => !grp.stock && grp.head && grp.head.qty > 0.0005;
              const shown = focused || more[st.id] ? groups : groups.filter(live);
              const hidden = focused ? 0 : groups.length - groups.filter(live).length;
              return [...shown.map((grp, gi) => (
              <View key={gi} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 8, gap: 6 }}>
                {grp.head ? <Text style={{ color: grp.head.qty > 0 ? C.ok : C.muted, fontWeight: '600' }}>{grp.head.product}: {fmtQty(grp.head.qty)} {grp.head.unit} — {grp.head.from_name}da</Text> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {grp.items.slice().sort((x, y) => (planOf(y)?.plan ?? 0) - (planOf(x)?.plan ?? 0)).map((w) => {
                    const pl = planOf(w);
                    const left = pl ? Math.max(0, r3(pl.plan - pl.made)) : null;
                    const on = !!mark?.ids.includes(w.product_id);
                    return (
                      <HoldChip key={w.product_id} on={on} dim={!!pick && (!mark || quymaKey(w) !== mark.key)} holdable={!pick && !!data.batches && !!w.waiting && weightKg(w.waiting.unit, 1) === 1}
                        onHold={() => setPick({ stageId: st.id, key: quymaKey(w), ids: [w.product_id] })}
                        onPress={() => (mark ? flip(w) : onNew({ stageId: st.id, recipeId: w.recipe_id, productId: w.product_id, productName: w.product, planUnits: left || null, planHint: data?.plan?.suggest !== false, avail: grp.head?.qty ?? null, waiting: grp.head ? { productId: grp.head.product_id, from: grp.head.from, common: st.common, stock: !!w.stock } : null }))}
                        style={{ borderWidth: 1, borderColor: pl ? C.accent : C.line, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                        <Text style={[s.text, on && { color: C.accentText, fontWeight: '700' }]}>{on ? '✓ ' : ''}{w.product}</Text>
                        {pl && <View style={{ backgroundColor: C.accent, borderRadius: 99, paddingHorizontal: 6 }}><Text style={{ color: C.accentText, fontSize: 12, fontWeight: '700' }}>{fmtQty(left)}</Text></View>}
                      </HoldChip>
                    );
                  })}
                </View>
                {!!mark && mark.ids.length > 1 && grp.items.some((w) => w.product_id === mark.ids[0]) && (
                  <Pressable onPress={openMulti} accessibilityLabel="Multi quyishga o'tish" style={({ pressed }) => [{ backgroundColor: C.accent, borderRadius: 14, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', gap: 8, alignItems: 'center' }, pressed && { opacity: 0.6 }]}>
                    <Text style={{ color: C.accentText, fontWeight: '700', fontSize: 16 }}>{mark.ids.length} ta</Text>
                    <Text style={{ color: C.accentText, fontWeight: '800', fontSize: 22 }}>→</Text>
                  </Pressable>
                )}
                </View>
                {!!mark && grp.items.some((w) => w.product_id === mark.ids[0]) && (
                  <Pressable onPress={() => setPick(null)} hitSlop={6} style={{ alignSelf: 'flex-start', paddingVertical: 4 }}><Text style={{ color: C.err }}>Tanlashni bekor qilish</Text></Pressable>
                )}
              </View>
            )), ...(hidden ? [<Pressable key="more" onPress={() => setMore((m) => ({ ...m, [st.id]: !m[st.id] }))}
                style={({ pressed }) => [{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 10 }, pressed && { opacity: 0.6 }]}>
                <Text style={{ color: C.accent, fontWeight: '600' }}>{more[st.id] ? '− Yopish' : `+ Qo'shish (${hidden})`}</Text>
              </Pressable>] : []),
              ...(st.waiting.length ? [] : [<Text key="none" style={s.muted}>Tex kartalarda bu bosqich uchun mahsulot yo'q</Text>])];
            })()
          ) : (
            st.waiting.length ? st.waiting.map((w) => (w.batch_id ? (
              <Pressable key={w.batch_id} onPress={() => onMove({ stage: st, item: w })}
                style={({ pressed }) => [{ paddingVertical: 10, borderTopWidth: 1, borderColor: C.line, gap: 2 }, pressed && { opacity: 0.6 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[s.text, { fontWeight: '600', flex: 1 }, !w.ready && { color: C.muted }]}>{w.product}</Text>
                  <Text style={[s.text, { fontWeight: '800', fontSize: 18 }, !w.ready && { color: C.muted }]}>{fmtQty(w.qty)} {w.unit}</Text>
                </View>
                <Text style={s.muted}>{w.label} · {w.from_name}{w.ready ? '' : ` · ${w.wait_for.join(', ')} hali yozmagan`}</Text>
              </Pressable>
            ) : (
              <Pressable key={w.product_id} onPress={() => onMove({ stage: st, item: w })}
                style={({ pressed }) => [{ paddingVertical: 10, borderTopWidth: 1, borderColor: C.line, gap: 2 }, pressed && { opacity: 0.6 }]}>
                <Text style={[s.text, { fontWeight: '600' }]}>{w.product}</Text>
                <Text style={{ color: C.ok }}>{w.from_name}da kutmoqda: {fmtQty(w.qty)} {w.unit}</Text>
              </Pressable>
            ))) : <Text style={s.muted}>{data.batches ? "Hozircha yangi partiya yo'q" : "Oldingi bosqichda kutayotgan mahsulot yo'q"}</Text>
          )}
          {!focused && st.code === 'finished' && !!data.batches?.accepted.length && (
            <CardList title="Oxirgi qabul qilinganlar — tuzatish mumkin" items={data.batches.accepted} onPick={(x) => onMove({ stage: st, item: x, correct: true })} />
          )}
          {/* today's finished work of the stage; corrections are in "Oxirgi ishlarim" */}
          {!focused && st.code !== 'finished' && !!data.batches?.today?.some((x) => x.stage_id === st.id) && (
            <CardList title="Bugun tugallangan" items={data.batches.today.filter((x) => x.stage_id === st.id)} />
          )}
          {/* no "Oxirgi ishlarim" for this person: the correction stays here */}
          {!focused && !api.canAny('prod.history_own', 'prod.view') && !!data.batches?.mine.some((x) => x.stage_id === st.id) && (
            <CardList title="Omborchi qabul qilguncha tuzatish mumkin" items={data.batches.mine.filter((x) => x.stage_id === st.id)} onPick={(x) => onMove({ stage: st, item: { ...x, edit: true } })} />
          )}
          {!focused && !!st.contents.length && st.code !== 'produce' && !(data.batches && st.code === 'finished') && (
            <View style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
              <Text style={s.muted}>Shu bosqichda turibdi:</Text>
              {st.contents.map((c) => <Text key={c.product_id} style={{ color: c.qty < 0 ? C.err : C.text }}>{c.product}: {fmtQty(c.qty)} {c.unit}</Text>)}
            </View>
          )}
        </View>
      ))}
      </View>
      <PickSheet visible={!!adding} title="Bugungi ishlab chiqarishga qo'shish" placeholder="🔍  Tarkib yoki mahsulot nomi"
        items={(adding?.waiting ?? []).filter((w) => w.kind === 'cook' || w.kind === 'split')
          .map((w) => ({ key: w.recipe_id, label: w.recipe, sub: w.kind === 'split' ? 'Ajratish' : w.product && w.product !== w.recipe ? `→ ${w.product}` : null }))}
        onPick={(x) => { const st = adding; if (!today.list.includes(x.key)) today.add(x.key); setAdding(null); onNew({ stageId: st.id, recipeId: x.key }); }} onClose={() => setAdding(null)} />
    </ScrollView>
  );
}

// Partiya cards already written / accepted. A worker's own stay open; the storekeeper's are folded.
// stages: the rows name their stage (a list not shown under one)
export function CardList({ title, items, onPick, stages }) {
  const [open, setOpen] = useState(items.some((x) => x.sort != null));
  return (
    <View style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
      <Pressable onPress={() => setOpen(!open)} style={({ pressed }) => [{ paddingVertical: 6 }, pressed && { opacity: 0.6 }]}>
        <Text style={{ color: C.accent, fontWeight: '600' }}>{open ? '−' : '+'} {title} ({items.length})</Text>
      </Pressable>
      {open && items.map((x) => (
        <Pressable key={`${x.batch_id}-${x.stage_id ?? 0}`} disabled={!onPick} onPress={() => onPick?.(x)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }, pressed && { opacity: 0.6 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.text}>{x.product}</Text>
            <Text style={s.muted}>{stages && x.stage ? `${x.stage} · ` : ''}{x.label} · {fmtDT(x.at)}</Text>
            {x.kg > 0 && <Text style={s.muted}>Quyma: <Text style={{ color: C.text, fontWeight: '700' }}>{fmtQty(x.kg)} kg</Text></Text>}
            {x.sort === 0 && x.limit_state === 'wait' && <Text style={{ color: C.warn }}>Vazni: rahbar tasdig'ini kutmoqda</Text>}
            {x.sort === 0 && x.limit_state === 'rejected' && <Text style={{ color: C.err }}>Rahbar rad etdi{x.limit_answer ? `: ${x.limit_answer}` : ''}. Sonini tuzating</Text>}
          </View>
          {x.was != null && <Text style={[s.muted, { textDecorationLine: 'line-through' }]}>{fmtQty(x.was)}</Text>}
          <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(x.qty)} {x.unit}</Text>
          <Text style={{ color: onPick ? C.accent : C.ok }}>{onPick ? '✎' : '✓'}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// The count does not fit the product's weight limit: a warning only, nothing is stopped or waited for.
// lim: { min, max } units; kg: the quyma used; count: units written. card: true — a Partiya card.
export function PourWarn({ lim, kg, count, card = true, name, tail = true }) {
  if (!lim || !(kg > 0) || !(count > 0) || (count >= lim.min && (lim.max == null || count <= lim.max))) return null;
  return (
    <View style={[s.card, { borderColor: C.err, borderWidth: 2, gap: 4 }]}>
      <Text style={{ color: C.err, fontWeight: '700' }}>⚠️ {name ? `${name}: l` : 'L'}imitdan tashqarida. {fmtQty(kg)} kg dan {lim.max == null ? `${lim.min} – ∞` : lim.min === lim.max ? lim.min : `${Math.min(lim.min, lim.max)} – ${Math.max(lim.min, lim.max)}`} dona chiqishi kerak. Siz {fmtQty(count)} dona yozdingiz, hozir 1 donaga {Math.round((kg * 1000) / count)} gr to'g'ri kelyapti{lim.lo != null || lim.hi != null ? ` (ruxsat ${lim.lo ?? 0}–${lim.hi ?? '∞'} gr)` : ''}.</Text>
      {tail && <Text style={s.muted}>Soni yoki kg to'g'riligini tekshiring. {card ? "Keyingi bosqichga o'taveradi, omborga qabul qilish uchun rahbar tasdiqlaydi." : 'Yakunlansa, rahbar tasdig\'iga boradi.'}</Text>}
    </View>
  );
}

// What the technologist added to today's production (besides the plan), kept on
// this device per person and day.
function useToday() {
  const key = `prodToday:${api.me()?.id ?? 0}:${new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10)}`;
  const [list, setList] = useState(() => store.getKv(key, []));
  const save = (next) => { store.setKv(key, next); setList(next); };
  return { list, add: (id) => save([...list.filter((x) => x !== id), id]), remove: (id) => save(list.filter((x) => x !== id)) };
}

// ---------------------------------------------------------------- start a task at a 'change' stage
// only "Omborda qoldirish" is filled in, nothing is poured
const keepOnly_ = (can, f, qty) => can && !(f > 0) && qty > 0;
export function NewTask({ stageId, recipeId, productId, productName, planKg, planUnits, planHint = true, avail, waiting = null, onBack, onDone }) {
  // pouring a product: its Tex karta's container and label come in place of the recipe's
  const { data, err } = useLoad(() => Promise.all([prod('GET', `/recipes/${recipeId}${productId ? `?productId=${productId}` : ''}`), api.erp('GET', '/products?stock=1')]), [recipeId, productId]);
  const [r, products] = data ?? [null, []];
  const [units, setUnits] = useState('');
  const [over, setOver] = useState({});
  const [extra, setExtra] = useState([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [altFor, setAltFor] = useState(null); // the line whose ⇄ list is open
  // "Omborda qoldirish" (3.15): part of the waiting quyma goes to Tayyor mahsulot ombori by weight
  const [keep, setKeep] = useState('');
  const keepQty = toNumber(keep || 0) || 0;
  const canKeep = !!waiting && !waiting.common && api.can('prod.keep_store');
  const perUnit = r && PER_UNIT.has(r.kind);
  // what this stage holds right now (its keeper sees it): refreshed every 10 s
  const [stageStock, setStageStock] = useState({});
  useEffect(() => {
    let alive = true;
    const pull = () => api.erp('GET', `/stock?warehouseId=${stageId}`).then((x) => { if (alive) setStageStock(Object.fromEntries(x.rows.map((row) => [row.product_id, row.qty]))); }).catch(() => {});
    pull();
    const t = setInterval(pull, 10000);
    return () => { alive = false; clearInterval(t); };
  }, [stageId]);
  // Grey suggested numbers: off for a recipe set so in the panel; the plan is used
  // as a suggestion unless that day's plan says not to.
  const sug = r?.suggest !== 0;
  const planKgS = planHint ? planKg : null;
  const planUnitsS = planHint ? planUnits : null;
  // Main raw materials (milk, skim milk) lead; the rest follow their total. Tayyorlash has none:
  // every line stands alone at the recipe's own amount and may be removed.
  const prep = r?.stage_code === 'prep';
  const mains = r && !prep ? r.lines.filter((l) => l.product_kind === 'main_raw') : [];
  const expected = r ? (r.out_min != null && r.out_max != null ? (r.out_min + r.out_max) / 2 : r.base_weight) : 0;
  const mainSuggest = (l) => (sug && planKgS && r.base_milk > 0 && expected > 0 ? r3((planKgS * r.base_milk / expected) * (l.qty / r.base_milk)) : null);
  const mainVal = (l) => (over[l.id]?.qty ?? '') !== '' ? toNumber(over[l.id].qty) : (mainSuggest(l) ?? 0);
  const mainTotal = mains.reduce((a, l) => a + mainVal(l), 0);
  const f = !r ? 0 : prep ? 1 : perUnit ? toNumber(units || (sug ? planUnitsS ?? 0 : 0)) : r.base_milk > 0 ? mainTotal / r.base_milk : toNumber(units || 1);
  const lines = r ? r.lines.map((l) => {
    const o = over[l.id] ?? {};
    const pid = o.productId ?? l.product_id;
    const alt = l.alts.find((a) => a.product_id === pid || a.variants.some((v) => v.id === pid));
    const base = alt ?? l;
    const variant = base.variants?.find((v) => v.id === pid);
    const main = !prep && l.product_kind === 'main_raw';
    const suggest = !sug ? null : main ? mainSuggest(l) : r3((alt?.qty ?? l.qty) * f);
    const typed = o.qty ?? '';
    // containers / labels: how many are washed ("Yuvilgan"); the rest are new
    const pack = PACK.has(l.product_kind);
    const fixed = pack && perUnit; // pouring / packing: as many as the units, never typed
    const used = fixed ? r3((alt?.qty ?? l.qty) * f) : typed !== '' ? toNumber(typed) : (suggest ?? 0);
    const semi = products.find((x) => x.id === pid)?.kind === 'semi';
    const washed = pack && o.washed != null ? Math.min(toNumber(o.washed || 0), used) : 0;
    // ✕ (technologist): this material is not used this time — it goes as 0, another one is added by search
    const removed = !!o.removed && !main && !fixed;
    return { l, base, pid, main, name: variant?.name ?? base.product, unit: base.unit, variants: base.variants ?? [],
      typed, suggest, pack, fixed, semi, used: removed ? 0 : used, washed: removed ? 0 : washed, washOpen: pack && o.washed != null && !removed, removed };
  }) : [];
  // a washed container comes with its label stuck on: "Yuvilgan" on one sets every container / label line
  // (open, the number, ✕) the same way
  const setWashed = (v) => setOver((o) => {
    const n = { ...o };
    for (const x of lines.filter((y) => y.pack)) {
      const y = { ...(n[x.l.id] ?? {}) };
      if (v === undefined) delete y.washed; else y.washed = v;
      n[x.l.id] = y;
    }
    return n;
  });
  // the same limit as at "Yakunlash", already while the numbers are typed
  const pourKg = perUnit ? lines.filter((x) => !x.pack).reduce((a, x) => a + weightKg(x.unit, x.used), 0) : 0;
  const pourLim = r?.kind === 'pour' || r?.kind === 'pack' ? pourRangeOf(r.pour_limit, r.out_netto_g, pourKg) : null;
  // pouring: the quyma used is typed by hand (the grey number is only a hint)
  const semiMissing = perUnit && lines.some((x) => x.semi && x.typed === '');
  const isPour = r?.kind === 'pour' || r?.kind === 'pack';
  // "Partiya: Ochiq": never more than the open partiya holds (the server checks it again)
  const fromOpen = isPour && waiting && waiting.common && !waiting.stock && avail != null ? lines.find((x) => x.pid === waiting.productId) : null;
  const short = fromOpen && f > 0 && fromOpen.used > avail + 0.0005 ? shortText(fromOpen.name, avail, fromOpen.used, fromOpen.unit) : null;
  const packs = isPour ? lines.filter((x) => x.pack) : [];
  const washedTyped = packs.map((x) => over[x.l.id]?.washed).find((v) => v != null);
  const startBtn = <StockBtn title={busy ? '...' : keepOnly_(canKeep, f, keepQty) ? "Omborga o'tkazish" : 'Boshlash'} short={short} onPress={() => start()} disabled={busy || (!keepOnly_(canKeep, f, keepQty) && (!(f > 0) || semiMissing)) || (prep && !lines.some((x) => x.used > 0) && !extra.some((e) => toNumber(e.qty || 0) > 0))} />;
  const found = search.trim().length >= 2 ? products.filter((x) => textMatch(x.name, search) && !lines.some((l) => l.pid === x.id) && !extra.some((e) => e.productId === x.id)).slice(0, 8) : [];
  const keepOnly = keepOnly_(canKeep, f, keepQty);
  const sendKeep = () => api.send('POST', '/api/erp/prod/keep-store', { uuid: randomUUID(), stageId, productId: waiting.productId, fromId: waiting.from, qty: keepQty },
    `Omborda qoldirish: ${fmtQty(keepQty)} kg`);
  const start = async () => {
    setBusy(true);
    if (keepOnly) {
      try {
        const k = await sendKeep();
        if (k.queued) notify("Navbatga qo'yildi", "Internet yo'q — internet chiqqanda o'zi yuboriladi.");
        else notify('Omborda qoldirildi', `${fmtQty(keepQty)} kg Tayyor mahsulot omboriga o'tdi`);
        onBack();
      } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
      return;
    }
    try {
      const t = await api.send('POST', '/api/erp/prod/tasks', {
        uuid: randomUUID(), stageId, recipeId: r.id, ...(productId ? { productId } : {}),
        ...(prep ? { factor: 1 } : perUnit ? { units: f } : r.base_milk > 0 ? { milkQty: r3(mainTotal) } : { factor: f }),
        // without suggestions an empty line means nothing of it was used
        lines: lines.map((x) => ({ lineId: x.l.id, productId: x.pid, ...(x.removed ? { qty: 0 } : x.typed !== '' ? { qty: toNumber(x.typed) } : x.main || !sug ? { qty: x.suggest ?? 0 } : {}), ...(x.washed > 0 ? { washed: x.washed } : {}) })),
        extra: extra.filter((e) => toNumber(e.qty || 0) > 0).map((e) => ({ productId: e.productId, qty: toNumber(e.qty) })),
      }, `Topshiriq boshlash: ${productName ?? r.name}`);
      // the quyma not poured goes to Tayyor mahsulot ombori after the task took its share
      if (canKeep && keepQty > 0) {
        try { await sendKeep(); } catch (e) { notify('Omborda qoldirilmadi', e.message); }
      }
      // no internet: it starts when the connection is back; then it shows in the list to finish
      if (t.queued) { notify('Navbatga qo\'yildi', "Internet yo'q — topshiriq internet chiqqanda o'zi ochiladi. Keyin uni ro'yxatdan topib yakunlaysiz (⏳ belgisida ko'rinadi)."); onBack(); return; }
      onDone(t.id);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title={productName ?? (r ? r.name : 'Topshiriq')} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err} />
        {isPour && (
          <PourTable rows={[{ key: 0, name: productName ?? r.product ?? r.name, src: r, units, hint: sug && planUnitsS ? planUnitsS : null, kg: pourKg }]} onUnits={(_, v) => setUnits(v)}>
            {!!planUnits && <Text style={s.muted}>Reja: {fmtQty(planUnits)} dona</Text>}
          </PourTable>
        )}
        {r && (
          <View style={[s.card, { gap: 8 }]}>
            {!!planKg && <Text style={{ color: C.accent, fontWeight: '600' }}>Reja: {fmtQty(planKg)} kg {r.product}</Text>}
            {perUnit && !isPour && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={s.text}>Nechta dona?{planUnits ? ` (reja: ${fmtQty(planUnits)})` : ''}</Text>
                <Num value={units} onChange={setUnits} unit="dona" placeholder={sug && planUnitsS ? String(planUnitsS) : '0'} />
              </View>
            )}
            {!perUnit && !prep && !(r.base_milk > 0) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={s.text}>Necha partiya?</Text>
                <Num value={units} onChange={setUnits} unit="×" placeholder="1" />
              </View>
            )}
            <Text style={s.muted}>{perUnit ? (sug ? "Sarflanadi — xira raqamlar tavsiya, bosib o'zgartirasiz:" : 'Sarflanadi — miqdorlarni kiriting:') : sug ? "Tarkib — xira raqamlar tavsiya, bosib o'zgartirasiz:" : 'Tarkib — sarflangan miqdorlarni kiriting:'}</Text>
            {lines.filter((x) => !(isPour && x.pack)).map((x) => x.removed ? (
              <View key={x.l.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <Text style={[s.muted, { textDecorationLine: 'line-through', flex: 1 }]}>{x.name} — ishlatilmaydi</Text>
                <Pressable onPress={() => setOver((o) => ({ ...o, [x.l.id]: { ...(o[x.l.id] ?? {}), removed: false } }))} hitSlop={8}><Text style={{ color: C.accent }}>↺ Qaytarish</Text></Pressable>
              </View>
            ) : (
              <View key={x.l.id} style={{ gap: 6, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Pressable disabled={!(x.l.alts.length || x.variants.length)} onPress={() => setAltFor(x)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flexShrink: 1 }}>
                      {x.pack && <PackBadge used={x.used} washed={x.washed} />}
                      <Text style={[s.text, x.main && { fontWeight: '700' }]}>{x.name}{x.main ? '  · asosiy' : ''}</Text>
                      {perUnit && x.semi && avail != null && (() => {
                        const keepHere = canKeep && x.pid === waiting.productId ? keepQty : 0;
                        const left = r3(avail - x.used - keepHere);
                        return (
                          <Text style={{ color: STAGE_C, fontSize: 16, fontWeight: '800' }}>Bosqichda: {fmtQty(avail)} {x.unit}
                            {(x.typed !== '' || keepHere > 0) && <Text style={{ color: left < 0 ? C.err : C.warn, fontSize: 15, fontWeight: '600' }}>{'    '}Qoladi: {fmtQty(left)}</Text>}
                          </Text>
                        );
                      })()}
                    </View>
                    {(x.l.alts.length > 0 || x.variants.length > 0) && (
                      <View style={{ borderWidth: 1, borderColor: C.accent, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 }}>
                        <Text style={{ color: C.accent, fontSize: 18, fontWeight: '700' }}>⇄</Text>
                      </View>
                    )}
                  </Pressable>
                  {x.fixed ? <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(x.used)} {x.unit}</Text>
                    : <Num value={x.typed} placeholder={x.suggest != null ? String(x.suggest) : '0'} unit={x.unit}
                    onChange={(v) => setOver((o) => ({ ...o, [x.l.id]: { ...(o[x.l.id] ?? {}), qty: v } }))} />}
                  {!perUnit && !x.main && !x.fixed && (
                    <Pressable onPress={() => setOver((o) => ({ ...o, [x.l.id]: { ...(o[x.l.id] ?? {}), removed: true } }))} hitSlop={8} accessibilityLabel="Olib tashlash">
                      <Text style={{ color: C.err, fontSize: 18 }}>✕</Text>
                    </Pressable>
                  )}
                </View>
                {perUnit && x.semi && canKeep && x.pid === waiting.productId && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: C.accent, fontSize: 15, fontWeight: '600' }}>Omborda qoldirish</Text>
                      <Text style={{ color: C.muted, fontSize: 12 }}>kg holida Tayyor mahsulot omboriga — sotuvga tayyor</Text>
                    </View>
                    {avail > 0 && <Pressable onPress={() => setKeep(String(Math.max(0, r3(avail - x.used))))} hitSlop={6}><Text style={{ color: C.accent }}>Qolganini</Text></Pressable>}
                    <Num value={keep} onChange={setKeep} unit={x.unit} placeholder="0" />
                  </View>
                )}
                {!perUnit && x.semi && stageStock[x.pid] != null && <Text style={{ color: C.accent, fontSize: 13, textAlign: 'right' }}>Bosqichda hozir: {fmtQty(stageStock[x.pid])} {x.unit}</Text>}
                {x.pack && (x.washOpen ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <Text style={{ color: WASHED, flex: 1 }}>Yuvilganlari (qolgani Yangi):</Text>
                    <Num value={over[x.l.id]?.washed ?? ''} unit={x.unit} onChange={(v) => setWashed(v)} />
                    <Pressable onPress={() => setWashed(undefined)}><Text style={{ color: C.err, fontSize: 18 }}>✕</Text></Pressable>
                  </View>
                ) : (
                  <Pressable onPress={() => setWashed(String(x.used || ''))}
                    style={{ alignSelf: 'flex-end', borderWidth: 1, borderColor: WASHED, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
                    <Text style={{ color: WASHED }}>⇄ Yuvilgan</Text>
                  </Pressable>
                ))}
                {x.variants.length > 0 && !x.variants.some((v) => v.id === x.pid) && <Text style={{ color: C.warn, fontSize: 13 }}>⇄ bosib variantini tanlang — tanlanmasa omborda ko'pi olinadi</Text>}
              </View>
            ))}
            {extra.map((e, i) => (
              <View key={e.productId} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }}>
                <Text style={[s.text, { flex: 1 }]}>{e.name}</Text>
                <Num value={e.qty} unit={e.unit} onChange={(v) => setExtra((xs) => xs.map((y, j) => (j === i ? { ...y, qty: v } : y)))} />
                <Pressable onPress={() => setExtra((xs) => xs.filter((_, j) => j !== i))}><Text style={{ color: C.err, fontSize: 18 }}>✕</Text></Pressable>
              </View>
            ))}
            {!perUnit && (
              <View style={{ gap: 6 }}>
                <TextInput style={[s.input, { paddingVertical: 8 }]} value={search} onChangeText={setSearch} placeholder="+ Boshqa xomashyo qidirish" placeholderTextColor={C.placeholder} />
                {found.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {found.map((p) => <Chip key={p.id} label={p.name} on={false} onPress={() => { setExtra((xs) => [...xs, { productId: p.id, name: p.name, unit: p.unit, qty: '' }]); setSearch(''); }} />)}
                </View>}
              </View>
            )}
            {semiMissing && f > 0 && <Text style={{ color: C.warn }}>Sarflangan quyma miqdorini kiriting</Text>}
            {!isPour && startBtn}
          </View>
        )}
        <PackTable groups={[{ key: 0, name: '', used: f, washed: washedTyped, lines: packs.map((x) => ({ id: x.l.id, name: x.name, swap: x.l.alts.length > 0 || x.variants.length > 0, pick: x.variants.length > 0 && !x.variants.some((v) => v.id === x.pid) })) }]}
          onWashed={(_, v) => setWashed(v)} onSwap={(_, id) => setAltFor(packs.find((x) => x.l.id === id))} />
        {isPour && startBtn}
        <PourWarn lim={pourLim} kg={pourKg} count={f} />
        <PickSheet visible={!!altFor} title={altFor ? `${altFor.l.product} — o'rniga` : ''} placeholder="🔍  Xomashyo nomi"
          items={altFor ? altOptions(altFor) : []}
          onPick={(o) => { setOver((v) => ({ ...v, [altFor.l.id]: { ...(v[altFor.l.id] ?? {}), productId: o.key } })); setAltFor(null); }}
          onClose={() => setAltFor(null)} />
      </ScrollView>
    </View>
  );
}

// The ⇄ list of a recipe line: the material itself, its alternatives, and the
// variants of whichever is a variant product (e.g. Zakvaska / 499, / 505).
// Container / label status: Yangi (green) or Yuvilgan (blue), small, top right of the name.
const PACK = new Set(['pack', 'label']);
const NEW_C = '#16a34a';
const STAGE_C = '#ca8a04'; // "Bosqichda: X kg" — yellow, bold
const WASHED = '#2563eb';
export function PackBadge({ used, washed }) {
  const fresh = Math.max(0, (used || 0) - (washed || 0));
  const tag = (t, c) => <Text key={t} style={{ color: c, borderColor: c, borderWidth: 1, borderRadius: 6, paddingHorizontal: 5, fontSize: 11, fontWeight: '700' }}>{t}</Text>;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 4, marginBottom: 2 }}>
      {washed > 0 && fresh > 0 ? [tag(`Yangi ${fmtQty(fresh)}`, NEW_C), tag(`Yuvilgan ${fmtQty(washed)}`, WASHED)] : washed > 0 ? tag('Yuvilgan', WASHED) : tag('Yangi', NEW_C)}
    </View>
  );
}

// The allowed number of units for this much quyma (same as the server's pourRange).
export function pourRangeOf(lim, nettoG, quymaKg) {
  if (!lim || !(nettoG > 0) || !(quymaKg > 0)) return null;
  const lo = lim.minus != null ? nettoG - lim.minus : null;
  const hi = lim.plus != null ? nettoG + lim.plus : null;
  const g = quymaKg * 1000;
  return { lo, hi, min: hi ? Math.ceil(g / hi - 1e-9) : 1, max: lo > 0 ? Math.floor(g / lo + 1e-9) : null };
}

export function altOptions(x) {
  const out = [];
  for (const a of [{ product_id: x.l.product_id, product: x.l.product, variants: x.l.variants ?? [] }, ...x.l.alts]) {
    const vs = a.variants ?? [];
    if (vs.length) for (const v of vs) out.push({ key: v.id, label: v.name ?? `${a.product} / ${v.variant}`, on: v.id === x.pid });
    else out.push({ key: a.product_id, label: a.product, sub: a.product_id === x.l.product_id ? 'tarkibdagi' : 'alternativ', on: a.product_id === x.pid });
  }
  return out;
}

// ---------------------------------------------------------------- finish a task
export function TaskScreen({ id, onBack, onDone }) {
  const { data, err, load } = useLoad(async () => {
    const t = await prod('GET', `/tasks/${id}`);
    const [r, meta] = await Promise.all([t.recipe_id ? prod('GET', `/recipes/${t.recipe_id}${t.product_id ? `?productId=${t.product_id}` : ''}`) : null, api.erp('GET', '/meta')]);
    return { t, r, meta };
  }, [id]);
  const me = api.me();
  const [workers, setWorkers] = useState(null);
  const [qty, setQty] = useState({});
  const [out, setOut] = useState({});
  const [busy, setBusy] = useState(false);
  const [drain, setDrain] = useState(false); // "Quyma tugadi"
  const [wash, setWash] = useState(null); // washed containers typed here; null: as at the start
  const t = data?.t; const r = data?.r; const meta = data?.meta;
  const perUnit = r && PER_UNIT.has(r.kind);
  const team = workers ?? myTeam();
  const outCount = perUnit && t ? toNumber(out[t.product_id ?? r?.product_id] ?? String(t.factor)) : 0;
  // pouring / packing: containers and labels are as many as came out (washed ones kept)
  const inputs = useMemo(() => (t ? t.plan.map((l) => (perUnit && PACK.has(l.product_kind)
    ? { ...l, qty: String(outCount), fixed: true, washed: Math.min(wash ? toNumber(wash.v || 0) : l.washed ?? 0, outCount) }
    : { ...l, qty: qty[l.productId] ?? String(l.qty) })) : []), [t, qty, perUnit, outCount, wash]);
  // what went in by weight (quyma, or the kg product being packed) — not the containers / labels
  const quymaKg = inputs.filter((l) => !PACK.has(l.product_kind)).reduce((a, l) => a + weightKg(l.unit, toNumber(l.qty || 0)), 0);
  if (!t) return <View style={{ flex: 1 }}><Header title="Topshiriq" onBack={onBack} /><Err err={err} /></View>;
  if (r?.kind === 'reprocess') return <ReprocessTask t={t} r={r} onBack={onBack} onDone={onDone} reload={load} />;
  const inWeight = inputs.reduce((a, l) => a + weightKg(l.unit, toNumber(l.qty || 0)), 0);
  const scale = r?.base_weight > 0 ? inWeight / r.base_weight : 1;
  // Conditional limit: when all its products are used, its range applies (most specific wins).
  const used = new Set(inputs.filter((l) => toNumber(l.qty || 0) > 0).map((l) => Number(l.productId)));
  const rule = (r?.limits ?? []).filter((x) => x.product_ids.every((pid) => used.has(pid))).sort((x, y) => y.product_ids.length - x.product_ids.length)[0] ?? null;
  const lo = rule ? rule.out_min : r?.out_min; const hi = rule ? rule.out_max : r?.out_max;
  const range = r && !PER_UNIT.has(r.kind) && (lo != null || hi != null) ? { min: lo == null ? null : lo * scale, max: hi == null ? null : hi * scale, rule: rule ? (rule.name || rule.products.join(' + ')) : null } : null;
  // The output: the product chosen for this task (its Tex karta gave the recipe), else the recipe's own.
  const outId = t.product_id ?? r?.product_id;
  // several outputs (Ajratish): each with its own range, scaled by what went in
  const multi = r?.kind === 'separation' || r?.kind === 'split';
  const outs = multi ? r.outputs.map((o) => ({ productId: o.product_id, name: o.product, unit: o.unit,
    min: o.out_min == null ? null : o.out_min * scale, max: o.out_max == null ? null : o.out_max * scale })) : [{ productId: outId, name: t.product ?? r?.product, unit: t.product_unit ?? r?.unit }];
  const outOff = (o) => { const q = toNumber(out[o.productId] || 0); return (o.min != null || o.max != null) && out[o.productId] != null && out[o.productId] !== '' && ((o.min != null && q < o.min - 0.0005) || (o.max != null && q > o.max + 0.0005)); };
  const outWeight = perUnit ? toNumber(out[outId] ?? String(t.factor)) : outs.reduce((a, o) => a + weightKg(o.unit, toNumber(out[o.productId] || 0)), 0);
  // "Who did it with you" only where a piece wage is paid (never in production).
  const paid = (r?.rates?.length ?? 0) > 0;
  const outside = range && outWeight > 0 && ((range.min != null && outWeight < range.min - 0.0005) || (range.max != null && outWeight > range.max + 0.0005));
  const editable = t.status === 'open';
  // Partiya: what is left of the quyma after this pour; a small rest may go into its cost
  const fillQty = t.fill ? toNumber(inputs.find((l) => l.productId === t.fill.productId)?.qty || 0) : 0;
  const fillLeft = t.fill ? r3(t.fill.free - fillQty) : 0;
  const short = t.fill?.held && fillLeft < -0.0005 ? shortText(t.plan.find((l) => l.productId === t.fill.productId)?.product, t.fill.free, fillQty) : null;
  const isPour = editable && (r?.kind === 'pour' || r?.kind === 'pack');
  const packs = isPour ? inputs.filter((l) => PACK.has(l.product_kind)) : [];
  const washedAt = Math.max(0, ...packs.map((l) => t.plan.find((x) => x.productId === l.productId)?.washed ?? 0));
  const canDrain = !!t.batch_mode && fillQty > 0 && fillLeft > 0.0005 && fillLeft <= fillQty * t.fill.max + 0.0005;

  // the pouring / packing limit: grams a unit around the netto weight
  const pr = r?.kind === 'pour' || r?.kind === 'pack' ? pourRangeOf(r.pour_limit, r.out_netto_g, quymaKg) : null;
  const pourBad = !!pr && outCount > 0 && (outCount < pr.min || (pr.max != null && outCount > pr.max));
  // a pour that becomes a Partiya card: its TQ number is of no use to anyone
  const name = t.batch_mode ? (t.product ?? t.recipe) : t.label;
  const finish = async () => {
    setBusy(true);
    try {
      const body = { lines: inputs.map((l) => ({ productId: l.productId, qty: toNumber(l.qty), ...(l.washed ? { washed: Math.min(l.washed, toNumber(l.qty)) } : {}) })), ...(paid ? { workers: team } : {}), ...(pr ? { force: true } : {}), ...(canDrain && drain ? { drain: true } : {}) };
      if (!multi) body.outputQty = toNumber(out[outId] ?? (perUnit ? String(t.factor) : 0));
      else body.outputs = outs.map((o) => ({ productId: o.productId, qty: toNumber(out[o.productId] || 0) }));
      const res = await api.send('POST', `/api/erp/prod/tasks/${t.id}/complete`, body, t.batch_mode ? `Yakunlash: ${name}` : `${t.label} yakunlash: ${t.product ?? t.recipe ?? ''}`);
      if (res.queued) { onDone(`${name}: ${Q}`); return; }
      if (res.batch) { onDone(`${res.batch.label} · ${res.batch.product} ${fmtQty(res.batch.current)} ${res.batch.unit} — keyingi bosqichga o'tdi`); return; }
      onDone(res.needApproval ? `${t.label}: chiqish limitdan tashqarida — rahbar tasdig'iga yuborildi` : `${t.label} bajarildi`);
    } catch (e) { notify('Xatolik', e.message); load(); } finally { setBusy(false); }
  };
  const cancel = () => ask('Bekor qilish', `${name} bekor qilinsinmi? Ishlatilgan mahsulot qayerdan olingan bo'lsa, o'sha yerga qaytadi.`, 'Ha', async () => {
    try { await prod('POST', `/tasks/${t.id}/cancel`, { reason: 'Xodim bekor qildi' }); onDone(`${name} bekor qilindi`); } catch (e) { notify('Xatolik', e.message); }
  });

  return (
    <View style={{ flex: 1 }}>
      <Header title={t.batch_mode ? name : `${t.label} · ${t.product ?? t.recipe}`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...READABLE }} keyboardShouldPersistTaps="handled">
        <Badge map={TASK} status={t.status} />
        {!!t.approval_note && <Text style={{ color: t.status === 'open' ? C.err : C.muted }}>Rahbar: {t.approval_note}</Text>}
        <View style={[s.card, { gap: 4 }]}>
          <Text style={[s.muted, { marginBottom: 4 }]}>Ishlatildi (ombordan o'zi ayriladi)</Text>
          {inputs.filter((l) => !packs.includes(l)).map((l) => (
            <View key={l.productId} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 }}>
              <View style={{ flex: 1 }}>
                {PACK.has(l.product_kind) && <PackBadge used={toNumber(l.qty || 0)} washed={Math.min(l.washed ?? 0, toNumber(l.qty || 0))} />}
                <Text style={s.text}>{l.product}</Text>
              </View>
              {editable && !l.fixed ? <Num value={l.qty} unit={l.unit} onChange={(v) => setQty((q) => ({ ...q, [l.productId]: v }))} />
                : editable ? <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(toNumber(l.qty))} {l.unit}</Text>
                : <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty((t.result?.lines ?? []).find((x) => x.productId === l.productId)?.qty ?? l.qty)} {l.unit}</Text>}
            </View>
          ))}
        </View>
        {isPour && <PourTable rows={[{ key: outId, name: outs[0].name, src: r, units: out[outId] ?? String(t.factor), kg: quymaKg }]} onUnits={(k, v) => setOut((x) => ({ ...x, [k]: v }))} />}
        <PackTable groups={[{ key: 0, name: '', used: outCount, washed: wash ? wash.v : washedAt > 0 ? String(washedAt) : undefined, lines: packs.map((l) => ({ id: l.productId, name: l.product })) }]}
          onWashed={(_, v) => setWash({ v })} />
        {!isPour && <View style={[s.card, { gap: 6 }]}>
          <Text style={s.muted}>{multi || r?.stage_code === 'prep' ? 'Nima chiqdi (tarozida)' : perUnit ? 'Nechta chiqdi' : 'Tayyor quyma og\'irligi (tarozida)'}</Text>
          {t.status === 'done' ? t.outputs.map((o, i) => <Text key={o.product_id} style={s.text}>{o.product}: <Text style={{ fontWeight: '700' }}>{fmtQty(i === 0 && t.fixes?.length ? t.final_qty : o.qty)} {o.unit}</Text>{i === 0 && t.fixes?.length ? <Text style={s.muted}> (avval {fmtQty(o.qty)}, tuzatilgan)</Text> : null}</Text>) : outs.map((o) => (
            <View key={o.productId} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>{o.name}</Text>
                {editable && (o.min != null || o.max != null) && <Text style={{ color: outOff(o) ? C.err : C.muted, fontSize: 13 }}>Ruxsat: {fmtQty(o.min ?? 0)} – {o.max == null ? '∞' : fmtQty(o.max)} {o.unit}{outOff(o) ? ' — chegaradan tashqarida, rahbar tasdiqlaydi' : ''}</Text>}
              </View>
              {editable ? <Num value={out[o.productId] ?? (perUnit ? String(t.factor) : '')} unit={o.unit} onChange={(v) => setOut((x) => ({ ...x, [o.productId]: v }))} /> : null}
            </View>
          ))}
          {range && editable && <Text style={{ color: outside ? C.err : C.muted }}>Ruxsat etilgan: {fmtQty(range.min ?? 0)} – {range.max == null ? '∞' : fmtQty(range.max)} kg{range.rule ? ` (shartli: ${range.rule})` : ''}{outside ? ' — chegaradan tashqarida, rahbar tasdiqlaydi' : ''}</Text>}
          {t.status === 'approval' && <Text style={{ color: C.warn }}>Chiqish chegaradan tashqarida. Rahbar tasdiqlashini kuting.</Text>}
        </View>}
        {editable && paid && <Workers staff={meta?.staff} team={team} setTeam={setWorkers} />}
        {t.batch_mode && !!t.fill && fillLeft > 0.0005 && (canDrain ? (
          <View style={[s.card, { gap: 8 }]}>
            <Chip label={`${drain ? '✓ ' : ''}Quyma tugadi`} on={drain} onPress={() => setDrain(!drain)} />
            <Text style={s.muted}>{drain ? `Qolgan ${fmtQty(fillLeft)} kg shu partiya tannarxiga qo'shiladi` : `Quymadan ${fmtQty(fillLeft)} kg qoladi. Boshqa quyilmasa, "Quyma tugadi"ni belgilang.`}</Text>
          </View>
        ) : <Text style={s.muted}>Quymadan {fmtQty(fillLeft)} kg qoladi</Text>)}
        {pr && editable && <Text style={{ color: pourBad ? C.err : C.muted }}>Ruxsat: {pr.min} – {pr.max ?? '∞'} dona ({pr.lo ?? 0}–{pr.hi ?? '∞'} gr donasiga)</Text>}
        {editable && <PourWarn lim={pr} kg={quymaKg} count={outCount} card={!!t.batch_mode} />}
        {editable && <StockBtn title={busy ? '...' : 'Yakunlash'} short={short} onPress={finish}
          disabled={busy || !(outWeight > 0 || outs.some((o) => toNumber(out[o.productId] || 0) > 0))} />}
        {t.fixable && (t.user_id === me?.id || api.can('prod.approve')) && <FixCard t={t} onDone={onDone} />}
        {t.card && <Text style={s.muted}>Bu ish partiyadan yozilgan. Xato bo'lsa, omborchi partiyaning o'zida tuzatadi.</Text>}
        {/* an unfinished task can be dropped; done work — 3.11 (own) or 3.13 (anyone's) */}
        {!t.card && (t.status === 'open' || ((t.status === 'done' || t.status === 'approval') && (api.can('prod.approve') || (api.can('prod.cancel_own') && t.user_id === api.me()?.id)))) && <Btn title="Bekor qilish" kind="warn" onPress={cancel} />}
      </ScrollView>
    </View>
  );
}

// Tuzatish: a finished pouring / packing task or stage move whose count was wrong. Fewer → the
// extra units are taken out where they sit now (this stage or a later one), containers and labels
// go back to their warehouse, the piece wage of them is taken back. More → the units are made /
// brought on (containers, labels and the wage used). Its author or the leader.
function FixCard({ t, onDone }) {
  const now = t.final_qty ?? t.outputs?.[0]?.qty ?? 0;
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const q = toNumber(qty || 0);
  const ok = qty !== '' && q >= 0 && Math.abs(q - now) > 0.0005;
  const unit = t.outputs?.[0]?.unit ?? t.product_unit ?? 'dona';
  const save = () => ask('Tuzatish', `${t.label}: ${fmtQty(now)} → ${fmtQty(q)} ${unit}. ${q < now
    ? `Ortiqcha ${fmtQty(now - q)} ta turgan joyidan olib tashlanadi${t.kind === 'keep' ? ' (oldingi bosqichga qaytadi)' : ', idish va etiketka omborga qaytadi'}, ishbay haqi kamayadi.`
    : `Yana ${fmtQty(q - now)} ta qo'shiladi${t.kind === 'keep' ? ' (oldingi bosqichdan olinadi)' : ', idish va etiketka ombordan olinadi'}, ishbay haqi qo'shiladi.`} Davom etilsinmi?`, 'Ha', async () => {
    setBusy(true);
    try { await prod('POST', `/tasks/${t.id}/correct`, { qty: q, note: note.trim() || null }); onDone(`${t.label} tuzatildi: ${fmtQty(now)} → ${fmtQty(q)}`); } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  });
  return (
    <View style={[s.card, { gap: 8 }]}>
      <Text style={s.h2}>Tuzatish</Text>
      <Text style={s.muted}>Soni noto'g'ri yozilgan bo'lsa — to'g'ri sonini kiriting. Hozir: {fmtQty(now)} {unit}</Text>
      {(t.fixes ?? []).map((f) => <Text key={f.docId} style={s.muted}>✎ {fmtQty(f.from)} → {fmtQty(f.to)} · {fmtDT(f.at)} · {String(f.by ?? '').replace(/^user:/, '')}{f.note ? ` · ${f.note}` : ''}</Text>)}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[s.text, { flex: 1 }]}>To'g'ri soni</Text>
        <Num value={qty} unit={unit} onChange={setQty} />
      </View>
      <TextInput style={s.input} value={note} onChangeText={setNote} placeholder="Sababi (ixtiyoriy)" placeholderTextColor={C.placeholder} />
      <Btn title={busy ? '...' : 'Tuzatish'} kind="warn" disabled={busy || !ok} onPress={save} />
    </View>
  );
}

// ---------------------------------------------------------------- a 'keep' stage: move on
export function MoveScreen({ stage, item, onBack, onDone }) {
  const { data: meta } = useLoad(() => api.erp('GET', '/meta'), []);
  const me = api.me();
  const [qty, setQty] = useState(String(item.qty));
  const [lost, setLost] = useState('');
  const [workers, setWorkers] = useState(null);
  const [busy, setBusy] = useState(false);
  const team = workers ?? myTeam();
  const q = toNumber(qty || 0);
  const lq = toNumber(lost || 0);
  const more = q + lq > item.qty + 0.0005;
  const save = async () => {
    setBusy(true);
    try {
      const r = await api.send('POST', '/api/erp/prod/moves', { uuid: randomUUID(), stageId: stage.id, productId: item.product_id, qty: q, lost: lq || undefined, workers: team }, `${stage.name}: ${item.product} ${fmtQty(q)} ${item.unit}`);
      if (r.queued) { onDone(`${stage.name}: ${Q}`); return; }
      onDone(`${stage.name}: ${fmtQty(q)} ${item.unit} ${item.product}${lq > 0 ? ` · kamchilik ${fmtQty(lq)}` : ''}`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title={stage.name} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 8 }]}>
          <Text style={[s.text, { fontWeight: '700' }]}>{item.product}</Text>
          <Text style={s.muted}>{item.from_name}da: {fmtQty(item.qty)} {item.unit}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={s.text}>Nechtasi?</Text>
            <Num value={qty} onChange={setQty} unit={item.unit} />
          </View>
          {/* counted fewer (broken, missing): the shortfall is written off where it came from */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={s.text}>Kamchilik (singan, yetmagan)</Text>
            <Num value={lost} onChange={setLost} unit={item.unit} />
          </View>
          {lq > 0 && <Text style={s.muted}>{fmtQty(lq)} {item.unit} "{item.from_name}"dan "Bosqichda kamchilik" bo'lib hisobdan chiqariladi</Text>}
          {more && <Text style={{ color: C.err }}>"{item.from_name}"da hisobdagidan ko'p — u manfiyga tushadi va rahbarga xabar boradi</Text>}
          {q > 0 && q + lq < item.qty - 0.0005 && <Text style={s.muted}>Qolgan {fmtQty(r3(item.qty - q - lq))} {item.unit} "{item.from_name}"da qoladi</Text>}
        </View>
        {!!item.paid && <Workers staff={meta?.staff} team={team} setTeam={setWorkers} />}
        <Btn title={busy ? '...' : 'Tasdiqlash'} onPress={save} disabled={busy || !(q > 0)} />
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- separation and the end of the shift
// "Qabul qilingan sut" is never typed: it comes from the accepted collector shifts the
// technologist ticks (⬇). Separation is its own step: the skim milk made is what the
// shift used; only the cream is entered (separation never loses anything). The loss
// = received − (milk used + skim milk + cream) must be explained in full.
function MilkShiftPicker({ shift, onBack, onSaved }) {
  const { data, err } = useLoad(() => prod('GET', '/milk-shifts'), []);
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const chosen = sel ?? new Set((data ?? []).filter((x) => x.selected).map((x) => x.id));
  const total = (data ?? []).filter((x) => chosen.has(x.id)).reduce((a, x) => a + x.qty, 0);
  const toggle = (x) => { if (x.used) return; const n = new Set(chosen); if (n.has(x.id)) n.delete(x.id); else n.add(x.id); setSel(n); };
  const save = async () => {
    setBusy(true);
    try { await prod('PUT', `/shifts/${shift.id}/milk`, { shiftIds: [...chosen] }); onSaved(); } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Qabul qilingan sut" onBack={onBack} />
      <View style={[s.card, { margin: 12, marginBottom: 0, alignItems: 'center' }]}>
        <Text style={s.muted}>Tanlangan smenalar: {chosen.size} ta</Text>
        <Text style={{ fontSize: 30, fontWeight: '700', color: C.text }}>{fmtQty(r3(total))} kg</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 12, gap: 8, ...READABLE }}>
        <Err err={err} />
        {(data ?? []).map((x) => (
          <Pressable key={x.id} onPress={() => toggle(x)} style={({ pressed }) => [s.card, { flexDirection: 'row', alignItems: 'center', gap: 12, opacity: x.used ? 0.45 : 1 }, pressed && !x.used && { opacity: 0.6 }]}>
            <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: C.accent, backgroundColor: chosen.has(x.id) ? C.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {chosen.has(x.id) && <Text style={{ color: C.accentText, fontWeight: '700' }}>✓</Text>}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.text, { fontWeight: '700' }]}>Smena {x.label} · {x.collector}</Text>
              <Text style={s.muted}>{fmtDT(x.accepted_at)}{x.used ? ' · boshqa smenada hisoblangan' : ''}</Text>
            </View>
            <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(x.qty)} kg</Text>
          </Pressable>
        ))}
        {data && !data.length && <Text style={s.muted}>Qabul qilingan smena yo'q</Text>}
      </ScrollView>
      <View style={{ padding: 12 }}><Btn title={busy ? '...' : 'Saqlash'} onPress={save} disabled={busy} /></View>
    </View>
  );
}

// The separator cream, any time during the shift (posted with the separation at closing).
function CreamSheet({ shift, onClose, onSaved }) {
  const out = (shift.summary.separation_recipe?.outputs ?? []).find((o) => o.mode !== 'rest');
  const cur = out ? shift.summary.sep_input?.[out.product_id] : null;
  const [v, setV] = useState(cur ? String(cur).replace('.', ',') : '');
  const [busy, setBusy] = useState(false);
  const save = async (qty) => {
    if (!out) { notify('Xatolik', "Separatsiya tarkibi yo'q (panel → Tarkiblar)"); return; }
    setBusy(true);
    try { await prod('PUT', `/shifts/${shift.id}/cream`, { outputs: [{ productId: out.product_id, qty }] }); onSaved(); } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' }} onPress={onClose} />
      <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, gap: 12 }}>
        <Text style={[s.h2, { fontSize: 20 }]}>Separatordan chiqqan qaymoq</Text>
        <View style={[s.card, { alignItems: 'center', paddingVertical: 14 }]}>
          <Text style={{ fontSize: 40, fontWeight: '600', color: C.text }}>{v || '0'} <Text style={{ fontSize: 18, color: C.muted }}>kg</Text></Text>
        </View>
        <View style={{ height: 290 }}><Keypad value={v} onChange={setV} onSubmit={() => save(toNumber(v || 0))} onCancel={onClose} decimals={3} /></View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Btn title="O'chirish" kind="ghost" style={{ flex: 1 }} onPress={() => save(0)} disabled={busy} />
          <Btn title={busy ? '...' : 'Saqlash'} style={{ flex: 1 }} onPress={() => save(toNumber(v || 0))} disabled={busy} />
        </View>
      </View>
    </Modal>
  );
}

export function CloseShift({ onBack, onDone }) {
  const { data, err, load } = useLoad(async () => {
    const [{ shift }, meta] = await Promise.all([prod('GET', '/shift'), api.erp('GET', '/meta')]);
    return { shift, meta };
  }, []);
  const [picking, setPicking] = useState(false);
  const [sepVals, setSepVals] = useState({});
  const [loss, setLoss] = useState({});
  const [busy, setBusy] = useState(false);
  if (!data?.shift) return <View style={{ flex: 1 }}><Header title="Smenani yopish" onBack={onBack} /><Err err={err} /></View>;
  const { shift, meta } = data;
  if (picking) return <MilkShiftPicker shift={shift} onBack={() => setPicking(false)} onSaved={() => { setPicking(false); load(); }} />;
  const sm = shift.summary;
  const reasons = meta.techReasons ?? [];
  const lossSum = r3(reasons.reduce((a, x) => a + toNumber(loss[x.id] || 0), 0));
  const lossQty = Math.max(0, sm.loss_qty);
  const openTasks = shift.tasks.filter((t) => t.status === 'open' || t.status === 'approval');
  const sepRecipe = sm.separation_recipe;
  const separate = async () => {
    setBusy(true);
    try {
      await prod('PUT', `/shifts/${shift.id}/cream`, { outputs: (sepRecipe?.outputs ?? []).filter((o) => o.mode !== 'rest').map((o) => ({ productId: o.product_id, qty: toNumber(sepVals[o.product_id] || 0) })) });
      await load();
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const submit = async () => {
    setBusy(true);
    try {
      const res = await prod('POST', `/shifts/${shift.id}/close`, { losses: reasons.map((x) => ({ reasonId: x.id, qty: toNumber(loss[x.id] || 0) })).filter((l) => l.qty > 0) });
      onDone(res.needApproval ? (res.creamOff && !res.over?.length ? 'Qaymoq ulushi chegaradan tashqarida — smena rahbar tasdig\'iga yuborildi' : 'Limitdan oshgan — smena rahbar tasdig\'iga yuborildi') : `${shift.label} yopildi`);
    } catch (e) { notify('Xatolik', e.message); } finally { setBusy(false); }
  };
  const Row = ({ label, value, bold, sub, color }) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3, paddingLeft: sub ? 16 : 0 }}>
      <Text style={[sub ? s.muted : s.text, bold && { fontWeight: '700' }]}>{label}</Text>
      <Text style={[s.text, { fontWeight: bold ? '700' : '600' }, color && { color }]}>{value}</Text>
    </View>
  );
  const canClose = !openTasks.length && !sm.need_separation && (sm.total <= (sm.carry_in ?? 0) + 0.0005 || sm.milk_shifts.length) && sm.loss_qty >= -0.0005 && Math.abs(lossSum - lossQty) <= 0.0005;
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${shift.label} — yopish`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        {openTasks.length > 0 && <Text style={s.err}>Avval ochiq topshiriqlarni yakunlang: {openTasks.map((t) => t.label).join(', ')}</Text>}
        {/* separation first: the skim milk made is what the shift used */}
        {sepRecipe && !sm.separated && !(sm.cream_input > 0) && sm.skim_used > 0 && (
          <View style={[s.card, { gap: 8, borderColor: C.accent }]}>
            <Text style={[s.text, { fontWeight: '700' }]}>Separatsiya</Text>
            {sepRecipe.outputs.map((o) => (o.mode === 'rest' ? (
              <Row key={o.product_id} label={`${o.product} (smenada sarflangan)`} value={`${fmtQty(o.qty ?? 0)} ${o.unit}`} />
            ) : (
              <View key={o.product_id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[s.text, { flex: 1 }]}>{o.product} — chiqdi</Text>
                <Num value={sepVals[o.product_id] ?? ''} onChange={(x) => setSepVals((m) => ({ ...m, [o.product_id]: x }))} unit={o.unit} />
              </View>
            )))}
            <Btn title={busy ? '...' : 'Saqlash'} onPress={separate} disabled={busy} />
          </View>
        )}
        <View style={[s.card, { gap: 2 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }}>
            <Text style={[s.text, { fontWeight: '700' }]}>Qabul qilingan sut: {fmtQty(sm.received)} kg</Text>
            <Pressable onPress={() => setPicking(true)} style={[s.card, { paddingVertical: 6, paddingHorizontal: 12 }]}><Text style={{ fontSize: 20 }}>⬇</Text></Pressable>
          </View>
          {/* the exceptions show only when they happened */}
          {sm.carry_in > 0 && <Row label={`Ombordan olindi${sm.carry_from ? ` (${sm.carry_from})` : ''}`} value={`${fmtQty(sm.carry_in)} kg`} />}
          {sm.carry_in > 0 && <Row label="Jami" value={`${fmtQty(sm.available)} kg`} bold />}
          <View style={{ height: 6 }} />
          <Row label="Sarflandi" value={`${fmtQty(r3(sm.milk_direct + sm.skim_used))} kg`} bold />
          <Row label="Yog'li sut" value={`${fmtQty(sm.milk_direct)} kg`} sub />
          <Row label="Yog'siz sut" value={`${fmtQty(sm.skim_used)} kg`} sub />
          <Row label="Separator qaymog'i" value={sm.cream != null ? `${fmtQty(sm.cream)} kg` : sm.cream_input > 0 ? `${fmtQty(sm.cream_input)} kg` : 'kiritilmagan'} />
          {/* the cream share of the separated milk against the main separation's limit */}
          {sm.cream_share != null && sm.cream_limit && <Text style={{ color: sm.cream_outside ? C.err : C.muted, fontSize: 13 }}>
            Qaymoq ulushi {String(sm.cream_share).replace('.', ',')}% (ruxsat {sm.cream_limit.min ?? '—'}–{sm.cream_limit.max ?? '—'}%){sm.cream_outside ? ' — chegaradan tashqarida: smena yopilishi rahbar tasdig\'iga ketadi' : ''}</Text>}
          {sm.to_sale > 0 && <Row label="Sotuvga o'tkazildi" value={`${fmtQty(sm.to_sale)} kg`} />}
          {sm.to_sale_milk > 0 && sm.to_sale_skim > 0 && <Row label="Yog'li sut" value={`${fmtQty(sm.to_sale_milk)} kg`} sub />}
          {sm.to_sale_milk > 0 && sm.to_sale_skim > 0 && <Row label="Yog'siz sut" value={`${fmtQty(sm.to_sale_skim)} kg`} sub />}
          {(sm.writeoffs ?? []).map((w) => <Row key={w.reason} label={`Hisobdan chiqarildi (${w.reason})`} value={`${fmtQty(w.qty)} kg`} />)}
          {sm.prep_milk > 0 && <Row label={'"Tayyorlash"ga ishlatildi'} value={`${fmtQty(sm.prep_milk)} kg`} />}
          {sm.kept > 0 && <Row label="Omborda qoldi" value={`${fmtQty(sm.kept)} kg`} />}
          <Row label="Jami" value={`${fmtQty(sm.total)} kg`} bold />
          <Row label="Yo'qotish" value={`${fmtQty(sm.loss_qty)} kg`} bold color={sm.loss_qty < -0.0005 ? C.err : C.warn} />
          {sm.loss_qty < -0.0005 && <Text style={s.err}>Qabul qilingan sut sarflangandan kam — yana smena tanlang (⬇)</Text>}
        </View>
        {lossQty > 0.0005 && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.muted}>Yo'qotish miqdori va sababini kiriting ({fmtQty(lossQty)} kg)</Text>
            {reasons.map((x) => {
              const allowed = x.limit_qty != null && x.limit_base > 0 ? (x.limit_qty * sm.total) / x.limit_base : null;
              const v = toNumber(loss[x.id] || 0);
              return (
                <View key={x.id} style={{ gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={[s.text, { flex: 1 }]}>{x.name}</Text>
                    <Num value={loss[x.id] ?? ''} onChange={(y) => setLoss((l) => ({ ...l, [x.id]: y }))} unit="kg" />
                  </View>
                  {allowed != null && <Text style={{ fontSize: 13, color: v > allowed + 0.0005 ? C.err : C.muted }}>Limit: {fmtQty(r3(allowed))} kg gacha{v > allowed + 0.0005 ? ' — oshib ketdi, rahbar tasdiqlaydi' : ''}</Text>}
                </View>
              );
            })}
            <Text style={{ fontWeight: '700', color: Math.abs(lossSum - lossQty) <= 0.0005 ? C.ok : C.err }}>Kiritildi: {fmtQty(lossSum)} / {fmtQty(lossQty)} kg</Text>
          </View>
        )}
        <Btn title={busy ? '...' : 'Smenani yopish'} onPress={submit} disabled={busy || !canClose} />
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------- reprocessing
// Expired product taken apart: the container (fixed count per unit) and the content
// (by netto weight, editable within its range). Containers that did not come out
// must be explained: the missing count is filled in, the worker picks the reasons.
function ReprocessTask({ t, r, onBack, onDone, reload }) {
  const { data: reasons } = useLoad(() => api.erp('GET', '/reasons?section=reprocess'), []);
  const units = t.plan.reduce((a, l) => a + l.qty, 0);
  const netto = r.lines[0]?.netto_g;
  const outs = r.outputs.map((o) => {
    const per = o.per_unit ?? (netto ? netto / 1000 : 1);
    return { ...o, expected: Math.round(per * units * 1000) / 1000,
      min: o.min_per_unit != null ? Math.round(o.min_per_unit * units * 1000) / 1000 : null,
      max: o.max_per_unit != null ? Math.round(o.max_per_unit * units * 1000) / 1000 : null };
  });
  const [vals, setVals] = useState({});
  const [short, setShort] = useState({});
  const [busy, setBusy] = useState(false);
  const val = (o) => (vals[o.product_id] ?? String(o.expected));
  const box = outs.find((o) => o.is_container);
  const missing = box ? Math.max(0, Math.round((box.expected - toNumber(val(box) || 0)) * 1000) / 1000) : 0;
  const active = (reasons ?? []).filter((x) => x.active);
  // The missing count goes to the first reason until the worker splits it.
  const shortOf = (id, i) => (short[id] ?? (i === 0 && !Object.keys(short).length ? String(missing) : ''));
  const told = active.reduce((a, x, i) => a + toNumber(shortOf(x.id, i) || 0), 0);
  const editable = t.status === 'open';

  const finish = async () => {
    setBusy(true);
    try {
      const res = await api.send('POST', `/api/erp/prod/tasks/${t.id}/complete`, {
        outputs: outs.map((o) => ({ productId: o.product_id, qty: toNumber(val(o) || 0) })),
        shortfall: missing > 0 ? active.map((x, i) => ({ reasonId: x.id, qty: toNumber(shortOf(x.id, i) || 0) })).filter((x) => x.qty > 0) : [],
      }, `${t.label} yakunlash: ${t.recipe ?? ''}`);
      if (res.queued) { onDone(`${t.label}: ${Q}`); return; }
      onDone(res.needApproval ? `${t.label}: miqdor chegaradan tashqarida — rahbar tasdig'iga yuborildi` : `${t.label} bajarildi`);
    } catch (e) { notify('Xatolik', e.message); reload(); } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title={`${t.label} · ${t.recipe}`} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Badge map={TASK} status={t.status} />
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.text}>{t.plan[0]?.product}: <Text style={{ fontWeight: '700' }}>{fmtQty(units)} {t.plan[0]?.unit}</Text></Text>
          <Text style={s.muted}>Shundan chiqdi:</Text>
          {outs.map((o) => {
            const v = toNumber(val(o) || 0);
            const bad = !o.is_container && ((o.min != null && v < o.min - 0.0005) || (o.max != null && v > o.max + 0.0005));
            return (
              <View key={o.product_id} style={{ gap: 2, paddingVertical: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={[s.text, { flex: 1 }]}>{o.product}</Text>
                  {editable ? <Num value={val(o)} unit={o.unit} onChange={(x) => setVals((m) => ({ ...m, [o.product_id]: x }))} />
                    : <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty((t.outputs.find((x) => x.product_id === o.product_id)?.qty) ?? 0)} {o.unit}</Text>}
                </View>
                {editable && <Text style={{ fontSize: 13, color: bad ? C.err : C.muted }}>
                  {o.is_container ? `Chiqishi kerak: ${fmtQty(o.expected)}` : `Hisob: ${fmtQty(o.expected)}${o.min != null || o.max != null ? ` · ruxsat ${fmtQty(o.min ?? 0)}–${o.max == null ? '∞' : fmtQty(o.max)}` : ''}`}
                  {bad ? ' — chegaradan tashqarida, rahbar tasdiqlaydi' : ''}</Text>}
              </View>
            );
          })}
        </View>
        {editable && missing > 0 && (
          <View style={[s.card, { gap: 8, borderColor: C.warn }]}>
            <Text style={[s.text, { fontWeight: '700' }]}>{fmtQty(box.expected)} ta chiqishi kerak edi, {fmtQty(toNumber(val(box) || 0))} ta kiritdingiz — qolgan {fmtQty(missing)} tasi nima bo'ldi?</Text>
            {active.map((x, i) => (
              <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[s.text, { flex: 1 }]}>{x.name}</Text>
                <Num value={shortOf(x.id, i)} unit="dona" onChange={(v) => setShort((m) => ({ ...Object.fromEntries(active.map((y, j) => [y.id, shortOf(y.id, j)])), ...m, [x.id]: v }))} />
              </View>
            ))}
            {Math.abs(told - missing) > 0.0005 && <Text style={s.err}>Jami {fmtQty(missing)} ta bo'lishi kerak (hozir {fmtQty(told)})</Text>}
          </View>
        )}
        {editable && <Btn title={busy ? '...' : 'Yakunlash'} onPress={finish} disabled={busy || (missing > 0 && Math.abs(told - missing) > 0.0005)} />}
        {t.status === 'approval' && <Text style={{ color: C.warn }}>Rahbar tasdig'ini kuting.</Text>}
      </ScrollView>
    </View>
  );
}

// "Omborda qoldirish" (technologist, open shift): part of the received milk stays in Sut ombori
// for tomorrow; the next shift takes it in automatically ("Ombordan olindi"). 0 clears it.
export function KeepForm({ onBack, onDone }) {
  const { data, err } = useLoad(() => prod('GET', '/shift'), []);
  const sh = data?.shift;
  const [qty, setQty] = useState(null);
  const [busy, setBusy] = useState(false);
  const [e, setE] = useState(null);
  const val = qty ?? (sh?.keep_qty ? String(sh.keep_qty) : '');
  const save = async () => {
    const q = toNumber(val || 0);
    if (!(q >= 0)) { setE(new Error("Miqdor noto'g'ri")); return; }
    setBusy(true); setE(null);
    try {
      await prod('PUT', '/shift/keep', { qty: q });
      onDone(q > 0 ? `${fmtQty(q)} kg sut omborda qoldi — ertangi smenaga qo'shiladi` : 'Omborda qoldirish bekor qilindi');
    } catch (x) { setE(x); setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Omborda qoldirish" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err || e} />
        {sh && sh.status !== 'open' && <Text style={s.err}>Ochiq smena yo'q — avval ishlab chiqarishni boshlang</Text>}
        <View style={[s.card, { gap: 10 }]}>
          {sh?.milk && <Text style={s.text}>{sh.milk.warehouse}da hozir: <Text style={{ fontWeight: '700' }}>{fmtQty(sh.milk.book)} kg</Text></Text>}
          <Text style={s.muted}>Omborda qoladigan miqdor (kg)</Text>
          <TextInput style={s.input} value={val} onChangeText={setQty} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={C.placeholder} />
          {!!sh?.keep_qty && <Text style={s.muted}>0 kiritilsa omborda qoldirish bekor bo'ladi</Text>}
        </View>
        <Btn title={busy ? '…' : 'Saqlash'} onPress={save} disabled={busy || !sh || sh.status !== 'open' || val === ''} />
      </ScrollView>
    </View>
  );
}

// "Sotuvga o'tkazish" (technologist, open shift): whole or skim milk straight to the
// finished-goods warehouse — nobody accepts it; it is sold there through Oddiy savdo.
// It shows in the shift's close report.
export function ToSaleForm({ onBack, onDone }) {
  const { data, err } = useLoad(() => prod('GET', '/to-sale/products'), []);
  const [pid, setPid] = useState(null);
  const [qty, setQty] = useState('');
  const [busy, setBusy] = useState(false);
  const [e, setE] = useState(null);
  const list = data ?? [];
  const cur = list.find((x) => x.id === pid) ?? null;
  const save = async () => {
    const q = toNumber(qty);
    if (!cur) { setE(new Error("Yog'li yoki yog'siz sutni tanlang")); return; }
    if (!(q > 0)) { setE(new Error('Miqdorni kiriting')); return; }
    setBusy(true); setE(null);
    try {
      const r = await api.send('POST', '/api/erp/prod/to-sale', { uuid: randomUUID(), productId: cur.id, qty: q }, `Sotuvga o'tkazish: ${cur.name} ${fmtQty(q)} ${cur.unit}`);
      if (r.queued) { onDone(Q); return; }
      onDone(`${cur.name} ${fmtQty(q)} ${cur.unit} sotuvga o'tkazildi`);
    } catch (x) { setE(x); setBusy(false); }
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Sotuvga o'tkazish" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, ...FORM }} keyboardShouldPersistTaps="handled">
        <Err err={err || e} />
        <View style={[s.card, { gap: 10 }]}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {list.map((x) => <Chip key={x.id} label={x.name} on={x.id === pid} onPress={() => setPid(x.id)} />)}
          </View>
          {cur?.skim && <Text style={{ color: C.warn }}>Yog'siz sut — smenada separator qaymog'ini kiritish kerak bo'ladi</Text>}
          <Text style={s.muted}>Miqdor ({cur?.unit ?? 'kg'})</Text>
          <TextInput style={s.input} value={qty} onChangeText={setQty} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={C.placeholder} />
        </View>
        <Btn title={busy ? '…' : "O'tkazish"} onPress={save} disabled={busy || !cur || !(toNumber(qty) > 0)} />
      </ScrollView>
    </View>
  );
}
