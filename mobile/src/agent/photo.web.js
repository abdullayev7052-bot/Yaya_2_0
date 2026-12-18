// The same in the browser.
export const pickPhoto = () => new Promise((ok, fail) => {
  const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
  f.oncancel = () => ok(null);
  f.onchange = () => {
    if (!f.files[0]) { ok(null); return; }
    const img = new Image();
    img.onload = () => {
      const n = Math.min(img.width, img.height); const c = document.createElement('canvas'); c.width = 320; c.height = 320;
      c.getContext('2d').drawImage(img, (img.width - n) / 2, (img.height - n) / 2, n, n, 0, 0, 320, 320);
      URL.revokeObjectURL(img.src); ok(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => fail(new Error("Bu rasmni ochib bo'lmadi"));
    img.src = URL.createObjectURL(f.files[0]);
  };
  f.click();
});
