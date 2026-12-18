// A square 320 px picture from the phone's own memory, as a data: URL.
import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

export async function pickPhoto() {
  const r = await Picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
  const a = r.canceled ? null : r.assets?.[0];
  if (!a) return null;
  const n = Math.min(a.width, a.height);
  const c = ImageManipulator.manipulate(a.uri);
  if (a.width !== a.height) c.crop({ originX: Math.floor((a.width - n) / 2), originY: Math.floor((a.height - n) / 2), width: n, height: n });
  c.resize({ width: 320, height: 320 });
  const img = await c.renderAsync();
  const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
  return `data:image/jpeg;base64,${out.base64}`;
}
