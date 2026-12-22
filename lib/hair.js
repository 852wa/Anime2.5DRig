/*!
 * Anime2.5DRig — hair.js
 * Strand dynamics. Every strand is a chain of particles that follows its posed
 * rest shape: the root is stiff, the tip is loose, segments keep their length.
 * The result is a displacement per node which is blended onto the mesh.
 * MIT License
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RigHair = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const STEP = 1 / 120, MAX_STEPS = 12;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // Resample a strand to evenly spaced nodes from root to tip.
  function nodesOf(strand, count) {
    const path = strand.path && strand.path.length > 1 ? strand.path : [[strand.x, strand.rootY], [strand.x, strand.tipY]];
    const acc = [0];
    for (let i = 1; i < path.length; i++) acc.push(acc[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const total = acc[acc.length - 1] || 1, out = [];
    for (let k = 0, j = 1; k < count; k++) {
      const d = total * k / (count - 1);
      while (j < path.length - 1 && acc[j] < d) j++;
      const seg = acc[j] - acc[j - 1] || 1, t = clamp((d - acc[j - 1]) / seg, 0, 1);
      out.push([path[j - 1][0] + (path[j][0] - path[j - 1][0]) * t, path[j - 1][1] + (path[j][1] - path[j - 1][1]) * t]);
    }
    return { nodes: out, length: total };
  }
  function createStrand(strand, count, seed) {
    const { nodes, length } = nodesOf(strand, count), n = nodes.length;
    const rest = new Float64Array(n * 2);
    nodes.forEach((p, i) => { rest[i * 2] = p[0]; rest[i * 2 + 1] = p[1]; });
    return { rest, n, length, seed: seed || 0, target: new Float64Array(rest), previous: new Float64Array(rest), pos: new Float64Array(rest),
      vel: new Float64Array(n * 2), off: new Float64Array(n * 2), ready: false, left: 0 };
  }
  function reset(s) {
    s.pos.set(s.target); s.previous.set(s.target); s.vel.fill(0); s.off.fill(0); s.ready = true; s.left = 0;
  }
  /**
   * Advance one strand. `s.target` holds the posed rest nodes of this frame.
   * o = {soft, wind, gust, t, scale, lean, damping}; soft 0 (wire) … 3 (silk).
   */
  function step(s, dt, o) {
    const n = s.n;
    if (!s.ready) { reset(s); return; }
    s.left += dt;
    const count = Math.min(MAX_STEPS, Math.floor(s.left / STEP + 1e-6));
    s.left = count === MAX_STEPS ? 0 : Math.max(0, s.left - count * STEP);
    const softness = 1 + Math.max(0, o.soft) * 0.75, limit = Math.max(4, s.length * 0.4);
    const zeta = o.damping || 0.24;
    for (let q = 1; q <= count; q++) {
      const f = q / count, time = o.t - dt + dt * f;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), k = i * 2;
        const tx = s.previous[k] + (s.target[k] - s.previous[k]) * f, ty = s.previous[k + 1] + (s.target[k + 1] - s.previous[k + 1]) * f;
        if (i === 0) { s.pos[0] = tx; s.pos[1] = ty; continue; }
        // Natural frequency falls from root to tip, so motion travels down the strand.
        const w = 2 * Math.PI * (4.6 * (1 - u) * (1 - u) + 2.5 / softness), w2 = w * w;
        const breeze = o.wind * o.scale * u * u * (26 * Math.sin(time * 1.15 + s.seed - u * 1.6) + 15 * Math.sin(time * 2.7 + s.seed * 1.7 - u * 2.6) + 10 * (o.gust || 0));
        const ax = -w2 * (s.pos[k] - tx - o.lean * s.length * u * u) - 2 * zeta * w * s.vel[k] + breeze * 4;
        const ay = -w2 * (s.pos[k + 1] - ty) - 2 * zeta * w * s.vel[k + 1];
        s.vel[k] += ax * STEP; s.vel[k + 1] += ay * STEP;
        const px = s.pos[k], py = s.pos[k + 1];
        let x = px + s.vel[k] * STEP, y = py + s.vel[k + 1] * STEP;
        // Keep the segment length (one Gauss-Seidel pass from root to tip).
        const rx = s.target[k] - s.target[k - 2], ry = s.target[k + 1] - s.target[k - 1], want = Math.hypot(rx, ry);
        const dx = x - s.pos[k - 2], dy = y - s.pos[k - 1], len = Math.hypot(dx, dy) || 1, g = 1 + (want / len - 1) * 0.8;
        x = s.pos[k - 2] + dx * g; y = s.pos[k - 1] + dy * g;
        // Never leave the neighbourhood of the drawing.
        const ex = x - tx, ey = y - ty, e = Math.hypot(ex, ey), m = limit * u;
        if (e > m) { x = tx + ex * m / e; y = ty + ey * m / e; }
        s.vel[k] = (x - px) / STEP; s.vel[k + 1] = (y - py) / STEP;
        s.pos[k] = x; s.pos[k + 1] = y;
      }
    }
    if (count) s.previous.set(s.target);
    for (let k = 0; k < n * 2; k++) s.off[k] = s.pos[k] - s.previous[k];
  }
  /** Smooth (Catmull-Rom) displacement at u ∈ [0,1] along the strand. */
  function sample(s, u, out) {
    const f = clamp(u, 0, 1) * (s.n - 1), i = Math.min(s.n - 2, f | 0), t = f - i, o = s.off;
    const a = Math.max(0, i - 1) * 2, b = i * 2, c = b + 2, d = Math.min(s.n - 1, i + 2) * 2, t2 = t * t, t3 = t2 * t;
    const wa = -0.5 * t3 + t2 - 0.5 * t, wb = 1.5 * t3 - 2.5 * t2 + 1, wc = -1.5 * t3 + 2 * t2 + 0.5 * t, wd = 0.5 * t3 - 0.5 * t2;
    out[0] = o[a] * wa + o[b] * wb + o[c] * wc + o[d] * wd;
    out[1] = o[a + 1] * wa + o[b + 1] * wb + o[c + 1] * wc + o[d + 1] * wd;
  }
  /** Per-vertex strand weights and position along the strand. */
  function skin(vertices, strands) {
    const nv = vertices.length / 2, nS = strands.length, weights = new Float32Array(nv * nS), along = new Float32Array(nv);
    let spacing = 110;
    if (nS > 1) {
      const gaps = []; for (let i = 1; i < nS; i++) gaps.push(Math.abs(strands[i].rest[strands[i].n * 2 - 2] - strands[i - 1].rest[strands[i - 1].n * 2 - 2]));
      gaps.sort((a, b) => a - b); spacing = Math.max(12, gaps[gaps.length >> 1]);
    }
    const sigma2 = Math.pow(spacing * 0.62, 2);
    for (let v = 0; v < nv; v++) {
      const x = vertices[v * 2], y = vertices[v * 2 + 1];
      let total = 0, u = 0, best = Infinity, bestS = 0, bestU = 0;
      for (let q = 0; q < nS; q++) {
        const r = strands[q].rest, n = strands[q].n;
        let d2 = Infinity, uu = 0;
        for (let i = 0; i < n - 1; i++) {
          const ax = r[i * 2], ay = r[i * 2 + 1], bx = r[i * 2 + 2] - ax, by = r[i * 2 + 3] - ay, l2 = bx * bx + by * by || 1;
          const t = clamp(((x - ax) * bx + (y - ay) * by) / l2, 0, 1), dd = Math.pow(x - ax - bx * t, 2) + Math.pow(y - ay - by * t, 2);
          if (dd < d2) { d2 = dd; uu = (i + t) / (n - 1); }
        }
        if (d2 < best) { best = d2; bestS = q; bestU = uu; }
        const w = Math.exp(-d2 / sigma2); weights[v * nS + q] = w; total += w; u += w * uu;
      }
      if (total > 1e-5) { for (let q = 0; q < nS; q++) weights[v * nS + q] /= total; along[v] = u / total; }
      else { for (let q = 0; q < nS; q++) weights[v * nS + q] = q === bestS ? 1 : 0; along[v] = bestU; }
    }
    return { weights, along };
  }
  return { createStrand, reset, step, sample, skin, STEP };
});
