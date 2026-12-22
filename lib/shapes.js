/*!
 * Anime2.5DRig — shapes.js
 * Measures the drawn outlines the deformer needs: upper/lower edge of each eye
 * white and of the open mouth, and the centre line of the closed variants.
 * Pure functions; runs in the browser, in the worker and in Node.
 * MIT License
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RigShapes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const THRESHOLD = 48;

  function smoothArray(a, r) {
    const n = a.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, w = 0;
      for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= n) continue; const q = r + 1 - Math.abs(k); s += a[j] * q; w += q; }
      out[i] = s / w;
    }
    return out;
  }
  function fillGaps(a) {
    let last = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] == null) continue;
      if (last < 0) for (let k = 0; k < i; k++) a[k] = a[i];
      else for (let k = last + 1; k < i; k++) a[k] = a[last] + (a[i] - a[last]) * (k - last) / (i - last);
      last = i;
    }
    if (last < 0) return null;
    for (let k = last + 1; k < a.length; k++) a[k] = a[last];
    return a;
  }
  // Column scan over one or more parts: outer edges and alpha-weighted centre.
  function columns(parts) {
    if (!parts.length) return null;
    let x0 = Infinity, x1 = -Infinity;
    for (const p of parts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + p.w); }
    const n = Math.max(1, x1 - x0), top = new Array(n).fill(null), bottom = new Array(n).fill(null), sum = new Float64Array(n), mass = new Float64Array(n);
    for (const p of parts) {
      const d = p.img.data;
      for (let x = 0; x < p.w; x++) {
        const c = p.x + x - x0;
        for (let y = 0; y < p.h; y++) {
          const a = d[(y * p.w + x) * 4 + 3];
          if (a < THRESHOLD) continue;
          const yy = p.y + y;
          if (top[c] == null || yy < top[c]) top[c] = yy;
          if (bottom[c] == null || yy + 1 > bottom[c]) bottom[c] = yy + 1;
          sum[c] += (yy + 0.5) * a; mass[c] += a;
        }
      }
    }
    let first = 0, last = n - 1;
    while (first < n && top[first] == null) first++;
    while (last > first && top[last] == null) last--;
    if (first >= n) return null;
    const cut = a => fillGaps(a.slice(first, last + 1));
    return { x0: x0 + first, top: cut(top), bottom: cut(bottom), centre: cut(Array.from(sum, (s, i) => mass[i] ? s / mass[i] : null)) };
  }
  function outline(parts) {
    const c = columns(parts);
    if (!c) return null;
    const r = Math.max(1, Math.round(c.top.length / 24));
    return { x0: c.x0, x1: c.x0 + c.top.length - 1, top: smoothArray(c.top, r), bottom: smoothArray(c.bottom, r) };
  }
  function centreLine(parts) {
    const c = columns(parts);
    if (!c) return null;
    return { x0: c.x0, x1: c.x0 + c.centre.length - 1, y: smoothArray(c.centre, Math.max(1, Math.round(c.centre.length / 14))) };
  }
  /** Linear lookup with clamped ends. */
  function at(x0, values, x) {
    const f = x - x0, n = values.length - 1;
    if (f <= 0) return values[0];
    if (f >= n) return values[n];
    const i = f | 0; return values[i] + (values[i + 1] - values[i]) * (f - i);
  }
  function measure(layers, baseOf) {
    const pick = (role, side) => layers.filter(l => baseOf(l) === role && (!side || l.side === side));
    const out = {};
    for (const s of ['L', 'R']) {
      const white = outline(pick('eyewhite', s));
      if (white) out['eye' + s] = { open: white, line: centreLine(pick('eye_close', s)) };
    }
    const mouth = outline(pick('mouth_open'));
    if (mouth) out.mouth = { open: mouth, line: centreLine(pick('mouth_close')) };
    return out;
  }
  return { measure, outline, centreLine, at };
});
