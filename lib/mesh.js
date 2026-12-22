/*!
 * Anime2.5DRig — mesh.js
 * Alpha-aware grid meshes: the density follows the role of a part, cells that
 * contain no paint are dropped and unused vertices are removed.
 * Pure functions; runs in the browser and in Node.
 * MIT License
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RigMesh = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_VERTICES = 65000;
  // Cell size in pixels of a 1280 px canvas. Small features bend the most.
  const CELL = { eyewhite: 7, irides: 10, eyelash: 7, eye_close: 7, eye_close2: 7, eyebrow: 10, mouth_open: 5, mouth_close: 6,
    nose: 12, face: 15, facedetail: 15, ears: 16, eyewear: 14, headwear: 18, earwear: 10, neck: 16, neckwear: 18,
    'front hair': 17, 'side hair': 17, ahoge: 12, 'back hair': 22, tail: 20 };
  const DEFAULT_CELL = 26;

  function gridSize(w, h, cell) {
    let nx = Math.max(2, Math.round(w / cell)), ny = Math.max(2, Math.round(h / cell));
    const total = (nx + 1) * (ny + 1);
    if (total > MAX_VERTICES) {
      const s = Math.sqrt(MAX_VERTICES / total);
      nx = Math.max(2, Math.floor(nx * s)); ny = Math.max(2, Math.floor(ny * s));
      while ((nx + 1) * (ny + 1) > MAX_VERTICES) { if (nx > ny) nx = Math.max(2, nx >> 1); else ny = Math.max(2, ny >> 1); }
    }
    return { nx, ny };
  }
  function cellFor(role, canvasSize) {
    return Math.max(3, (CELL[role] || DEFAULT_CELL) * canvasSize / 1280);
  }
  // Marks every cell that has paint inside it or within one pixel of its edge
  // (bilinear filtering reads that far).
  function paintedCells(img, nx, ny) {
    const W = img.width, H = img.height, d = img.data, used = new Uint8Array(nx * ny);
    const cx = new Int32Array(W), sx = nx / W, sy = ny / H;
    for (let x = 0; x < W; x++) cx[x] = Math.min(nx - 1, (x * sx) | 0);
    for (let y = 0; y < H; y++) {
      const a = Math.min(ny - 1, (Math.max(0, y - 1) * sy) | 0), b = Math.min(ny - 1, (Math.min(H - 1, y + 1) * sy) | 0);
      for (let x = 0, p = y * W * 4 + 3; x < W; x++, p += 4) {
        if (!d[p]) continue;
        const l = cx[x > 0 ? x - 1 : 0], r = cx[x < W - 1 ? x + 1 : x];
        used[a * nx + l] = used[a * nx + r] = used[b * nx + l] = used[b * nx + r] = 1;
      }
    }
    return used;
  }
  /** part = {x, y, w, h, img} → {positions, uvs, indices} in canvas pixels. */
  function build(part, cell) {
    const { nx, ny } = gridSize(part.w, part.h, cell);
    const used = part.img && part.img.data ? paintedCells(part.img, nx, ny) : new Uint8Array(nx * ny).fill(1);
    const map = new Int32Array((nx + 1) * (ny + 1)).fill(-1), order = [], tris = [];
    const vertex = i => { if (map[i] < 0) { map[i] = order.length; order.push(i); } return map[i]; };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      if (!used[j * nx + i]) continue;
      const k = j * (nx + 1) + i, a = vertex(k), b = vertex(k + 1), c = vertex(k + nx + 1), e = vertex(k + nx + 2);
      // Mirror the diagonal on both halves so symmetric parts bend symmetrically.
      if (i * 2 < nx) tris.push(a, b, c, b, e, c); else tris.push(a, b, e, a, e, c);
    }
    const n = order.length, positions = new Float32Array(n * 2), uvs = new Float32Array(n * 2);
    for (let v = 0; v < n; v++) {
      const u = (order[v] % (nx + 1)) / nx, t = Math.floor(order[v] / (nx + 1)) / ny;
      uvs[v * 2] = u; uvs[v * 2 + 1] = t;
      positions[v * 2] = part.x + part.w * u; positions[v * 2 + 1] = part.y + part.h * t;
    }
    return { positions, uvs, indices: new Uint16Array(tris) };
  }
  return { build, gridSize, cellFor, MAX_VERTICES };
});
