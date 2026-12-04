import { useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, Text, View, useWindowDimensions } from 'react-native';
import * as store from './db';
import { C } from './ui';

// Tezkor panel: a small round ⚡ button over every screen (monoblock and phone). It can be
// dragged anywhere (the place is kept per person on this device); a tap opens the
// person's shortcuts around it in a circle — emoji only, the name shows on a long press
// (or on hover with a mouse). The admin picks the shortcuts in the panel (Xodimlar →
// ⚡ Tezkor panel); Home only passes the ones this person may use.
const BTN = 56;
const ITEM = 54;

export function QuickPanel({ userId, items, onAction }) {
  const { width, height } = useWindowDimensions();
  const key = `quickPos:${userId}`;
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(null); // the key whose name is shown
  const [drag, setDrag] = useState(null);
  const [saved, setSaved] = useState(() => store.getKv(key) ?? null);
  const start = useRef({ x: 0, y: 0 });
  const moved = useRef(false);
  const dims = useRef({ width, height });
  dims.current = { width, height };
  const clamp = (x, y) => ({
    x: Math.min(Math.max(6, x), Math.max(6, dims.current.width - BTN - 6)),
    y: Math.min(Math.max(6, y), Math.max(6, dims.current.height - BTN - 6)),
  });
  // default: bottom right, above the phone's tab bar
  const home = () => ({ x: dims.current.width - BTN - 16, y: dims.current.height - BTN - 96 });
  const pos = drag ?? clamp(...Object.values(saved ?? home()));
  const posRef = useRef(pos);
  posRef.current = pos;
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { start.current = posRef.current; moved.current = false; },
    onPanResponderMove: (_e, g) => {
      if (Math.abs(g.dx) + Math.abs(g.dy) > 6) { moved.current = true; setOpen(false); }
      if (moved.current) setDrag(clamp(start.current.x + g.dx, start.current.y + g.dy));
    },
    onPanResponderRelease: (_e, g) => {
      if (!moved.current) { setOpen((o) => !o); setLabel(null); return; }
      const p = clamp(start.current.x + g.dx, start.current.y + g.dy);
      store.setKv(key, p); setSaved(p); setDrag(null);
    },
    onPanResponderTerminate: () => setDrag(null),
  })).current;

  if (!items.length) return null;
  // the shortcuts fan out towards the middle of the screen
  const cx = pos.x + BTN / 2;
  const cy = pos.y + BTN / 2;
  const n = items.length;
  const R = n <= 3 ? 84 : 100;
  const toward = Math.atan2(height / 2 - cy, width / 2 - cx);
  const span = n <= 1 ? 0 : Math.min(Math.PI * 1.15, (n - 1) * (Math.PI / 4.2));
  const spots = items.map((it, i) => {
    const a = toward - span / 2 + (n <= 1 ? 0 : (span * i) / (n - 1));
    const x = Math.min(Math.max(4, cx + R * Math.cos(a) - ITEM / 2), width - ITEM - 4);
    const y = Math.min(Math.max(4, cy + R * Math.sin(a) - ITEM / 2), height - ITEM - 4);
    return { it, x, y };
  });
  const shown = spots.find((x) => x.it.key === label);
  const web = Platform.OS === 'web';
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 50 }}>
      {open && <Pressable accessibilityLabel="Yopish" onPress={() => { setOpen(false); setLabel(null); }}
        style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.28)' }} />}
      {open && spots.map(({ it, x, y }) => (
        <Pressable key={it.key} accessibilityLabel={it.name}
          onPress={() => { setOpen(false); setLabel(null); onAction(it.key); }}
          onLongPress={() => setLabel(it.key)} delayLongPress={350}
          onHoverIn={() => setLabel(it.key)} onHoverOut={() => setLabel((k) => (k === it.key ? null : k))}
          style={({ pressed }) => ({ position: 'absolute', left: x, top: y, width: ITEM, height: ITEM, borderRadius: ITEM / 2,
            backgroundColor: C.card, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center',
            shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, elevation: 8, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
          <Text style={{ fontSize: 26 }}>{it.emoji}</Text>
        </Pressable>
      ))}
      {open && shown && (
        <View pointerEvents="none" style={{ position: 'absolute', left: Math.min(Math.max(6, shown.x + ITEM / 2 - 90), width - 186), top: shown.y > 44 ? shown.y - 36 : shown.y + ITEM + 6,
          width: 180, alignItems: 'center' }}>
          <Text style={{ backgroundColor: C.text, color: C.bg, fontSize: 14, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, overflow: 'hidden', textAlign: 'center' }}>{shown.it.name}</Text>
        </View>
      )}
      <View {...pan.panHandlers} accessibilityRole="button" accessibilityLabel="Tezkor panel"
        style={{ position: 'absolute', left: pos.x, top: pos.y, width: BTN, height: BTN, borderRadius: BTN / 2,
          backgroundColor: open ? C.text : C.accent, alignItems: 'center', justifyContent: 'center',
          shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 10, elevation: 12, ...(web ? { cursor: drag ? 'grabbing' : 'pointer', userSelect: 'none' } : {}) }}>
        <Text style={{ fontSize: 26, color: open ? C.bg : C.accentText }}>{open ? '✕' : '⚡'}</Text>
      </View>
    </View>
  );
}
