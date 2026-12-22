'use strict';
// Mesh, outline measurement, volumetric deformation, strand dynamics, motion.
const assert = require('node:assert/strict');
const Mesh = require('../lib/mesh.js'), Shapes = require('../lib/shapes.js'), Hair = require('../lib/hair.js');
const Deformer = require('../lib/deformer.js'), Motion = require('../lib/motion.js'), Rigger = require('../lib/rigger.js');

function layer(name, x, y, w, h, inside) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (!inside || inside((i + 0.5) / w * 2 - 1, (j + 0.5) / h * 2 - 1)) data.set([200, 180, 170, 255], (j * w + i) * 4);
  return { name, left: x, top: y, right: x + w, bottom: y + h, imageData: { width: w, height: h, data } };
}
const oval = (u, v) => u * u + v * v < 1;
const psd = { width: 640, height: 640, children: [
  layer('back hair', 180, 40, 280, 420), layer('neck', 285, 270, 70, 90), layer('topwear', 170, 330, 300, 300), layer('ears', 205, 160, 230, 50),
  layer('face', 220, 70, 200, 230, oval), layer('eyewhite', 250, 165, 50, 30, oval), layer('eyewhite_2', 340, 165, 50, 30, oval),
  layer('irides', 265, 166, 20, 28, oval), layer('irides_2', 355, 166, 20, 28, oval), layer('eyelash', 246, 160, 58, 8), layer('eyelash_2', 336, 160, 58, 8),
  layer('eye_close', 248, 184, 54, 6), layer('eye_close_2', 338, 184, 54, 6), layer('mouth_open', 300, 240, 40, 24, oval), layer('mouth_close', 295, 243, 50, 4),
  layer('front hair', 210, 50, 220, 130, (u, v) => v < 0.2 || Math.abs((u * 2.5) % 1) < 0.6)] };
const rig = Rigger.buildRig(psd);

// ---- meshes keep all paint, skip empty cells and stay in range ----
for (const [w, h] of [[10, 10], [4000, 16000], [16000, 3]]) {
  const g = Mesh.gridSize(w, h, 6); assert.ok((g.nx + 1) * (g.ny + 1) <= Mesh.MAX_VERTICES && g.nx >= 2 && g.ny >= 2);
}
const diagonal = layer('d', 0, 0, 200, 200, (u, v) => Math.abs(u - v) < 0.1), full = layer('f', 0, 0, 200, 200);
const part = l => ({ x: 0, y: 0, w: 200, h: 200, img: l.imageData });
const sparse = Mesh.build(part(diagonal), 10), dense = Mesh.build(part(full), 10);
assert.ok(sparse.indices.length < dense.indices.length * 0.35, 'empty cells are dropped');
assert.equal(dense.indices.length, 20 * 20 * 6);
assert.ok(Math.max(...sparse.indices) === sparse.positions.length / 2 - 1, 'no unused vertices');
const covered = new Uint8Array(400);
for (let i = 0; i < sparse.indices.length; i += 3) {
  const xs = [0, 1, 2].map(k => sparse.positions[sparse.indices[i + k] * 2]), ys = [0, 1, 2].map(k => sparse.positions[sparse.indices[i + k] * 2 + 1]);
  covered[Math.round(Math.min(...ys) / 10) * 20 + Math.round(Math.min(...xs) / 10)]++;
}
for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if (diagonal.imageData.data[(y * 200 + x) * 4 + 3]) assert.equal(covered[(y / 10 | 0) * 20 + (x / 10 | 0)], 2, 'painted pixel is covered');

// ---- outlines ----
const eye = rig.shapes.eyeL, mid = Math.round((eye.open.x0 + eye.open.x1) / 2);
assert.ok(Math.abs(Shapes.at(eye.open.x0, eye.open.top, mid) - 165) < 2.5 && Math.abs(Shapes.at(eye.open.x0, eye.open.bottom, mid) - 195) < 2.5);
assert.ok(Math.abs(Shapes.at(eye.line.x0, eye.line.y, mid) - 187) < 1);
assert.equal(Shapes.at(0, [3, 5], -9), 3); assert.equal(Shapes.at(0, [3, 5], 0.5), 4); assert.equal(Shapes.at(0, [3, 5], 99), 5);
assert.equal(Shapes.outline([]), null);
assert.ok(rig.layers.filter(l => l.strands).every(l => l.strands.every(s => s.path.length >= 1 && s.path.every(p => p.every(Number.isFinite)))));

// ---- deformation ----
const layers = rig.layers.map(l => {
  const L = Object.assign({}, l); L.bn = Rigger.baseName(l.name.replace(/_(l|r)$/, ''));
  const m = Mesh.build(l, Mesh.cellFor(L.bn, 640)); L.base = m.positions; L.cur = new Float32Array(m.positions); L.idx = m.indices; return L;
});
const A = rig.anchors, fh = A.face.y1 - A.face.y0;
const chest = { cx: A.neckPivot.cx, cy: A.neckBottom + fh * 0.6, rx: 120, ry: fh * 0.45 };
const D = Deformer.create(rig.canvas); D.setModel(layers, rig.shapes); D.setAnchors(A, JSON.parse(JSON.stringify(A)), chest);
const REST = { angleX: 0, angleY: 0, angleZ: 0, eyeOpenL: 1, eyeOpenR: 1, eyeX: 0, eyeY: 0, brow: 0, mouthOpen: 1, mouthForm: 0, mouthCY: 0, mouthWide: 0, body: 0, bodyTurn: 0,
  physAmp: 2, soft: 2, fhAmp: 2, fhSoft: 0.4, accAmp: 1, wind: 1, volume: 1, browAngL: 0, browAngR: 0, browAngSym: 0, bangL: 0, bangC: 0, bangR: 0, armY: 0, armPos: 0,
  bust: 2.5, bustY: 1, irisScale: 1, mouthEase: 0.72, eyeEase: 0.3, eyeCY: 0, eyeCAng: 0, mouthCAng: 0, eyeScaleL: 1, eyeScaleR: 1, mouthScale: 1, breath: 0, breathHead: 0, physics: true };
const named = n => layers.find(l => l.name === n);
function pose(change, frames = 1, windy = false) {
  const e = Object.assign({}, REST, change);
  for (let i = 0; i < frames; i++) { D.begin(e); D.simulate(e, i / 60, 1 / 60, windy); }
  layers.forEach(l => D.deform(l, e)); return e;
}
function atRest(L) { for (let k = 0; k < L.base.length; k++) assert.ok(Math.abs(L.cur[k] - L.base[k]) < 0.02, 'the neutral pose is the drawing: ' + L.name + ' ' + (L.cur[k] - L.base[k])); }
D.settle(); pose({}); atRest(named('mouth_open'));   // fully open = as drawn
pose({ mouthOpen: 0 }); layers.filter(L => L.fade !== 'eyeClose' && L.fade !== 'mouthOpen').forEach(atRest);

function folded(L) {   // share of triangles that flipped over
  let bad = 0; const area = (p, a, b, c) => (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[a * 2 + 1]) - (p[c * 2] - p[a * 2]) * (p[b * 2 + 1] - p[a * 2 + 1]);
  for (let i = 0; i < L.idx.length; i += 3) { const [a, b, c] = L.idx.subarray(i, i + 3); if (area(L.cur, a, b, c) * area(L.base, a, b, c) < 0) bad++; }
  return bad / (L.idx.length / 3);
}
for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 1]) {
  D.settle(); pose({ angleX: x, angleY: y, angleZ: z, body: x, bodyTurn: x });
  for (const n of ['face', 'eyewhite_l', 'eyewhite_2_r', 'mouth_open', 'topwear', 'neck']) assert.equal(folded(named(n)), 0, n + ' folds at ' + [x, y, z]);
  for (const L of layers) for (const v of L.cur) assert.ok(Number.isFinite(v));
}
const width = L => { let a = 1e9, b = -1e9; for (let k = 0; k < L.cur.length; k += 2) { a = Math.min(a, L.cur[k]); b = Math.max(b, L.cur[k]); } return b - a; };
D.settle(); pose({ angleX: 1 });
const left = width(named('eyewhite_l')), right = width(named('eyewhite_2_r'));
assert.ok(right < left * 0.97 && right > left * 0.75, 'the far eye is slightly narrower, not squashed (' + left.toFixed(1) + ' / ' + right.toFixed(1) + ')');
pose({ angleX: 1, volume: 0 }); assert.ok(Math.abs(width(named('eyewhite_l')) - width(named('eyewhite_2_r'))) < 0.1, 'volume 0 is flat');
// Seams: iris and eye white stay together on the relief at every angle.
const q = [0, 0], r = [0, 0]; D.begin(Object.assign({}, REST, { angleX: 1, angleY: -1 }));
D.place(named('eyewhite_l'), 275, 180, q); D.place(named('irides_l'), 275, 180, r); assert.ok(Math.hypot(q[0] - r[0], q[1] - r[1]) < 1);
// Lids meet on the drawn closing line without squashing the iris.
D.settle(); pose({ eyeOpenL: 0, eyeOpenR: 0 });
const white = named('eyewhite_l'); let lo = 1e9, hi = -1e9;
for (let k = 0; k < white.cur.length; k += 2) if (Math.abs(white.base[k] - 275) < 6 && white.base[k + 1] > 166 && white.base[k + 1] < 194) { lo = Math.min(lo, white.cur[k + 1]); hi = Math.max(hi, white.cur[k + 1]); }
assert.ok(hi - lo < 1.5 && Math.abs((hi + lo) / 2 - 187) < 2, 'closed lids meet on the line: ' + lo + ' ' + hi);
const iris = named('irides_l'); assert.ok(Math.abs(width(iris) - 20) < 6);
for (const v of [0, 0.3, 0.6, 1]) assert.ok(D.lidClose(v, 0.3) >= 0 && D.lidClose(v, 0.3) <= 1);

// ---- strands ----
function swing(fps, soft) {
  const s = Hair.createStrand({ x: 100, rootY: 0, tipY: 300 }, 8, 0); let peak = 0;
  for (let i = 0; i < fps * 8; i++) {
    for (let k = 0; k < 8; k++) { s.target[k * 2] = s.rest[k * 2] + (i > 2 ? 60 : 0); s.target[k * 2 + 1] = s.rest[k * 2 + 1]; }
    Hair.step(s, 1 / fps, { soft, wind: 0, gust: 0, t: i / fps, scale: 1, lean: 0 });
    peak = Math.max(peak, Math.abs(s.off[14])); for (const v of s.off) assert.ok(Number.isFinite(v));
    for (let k = 1; k < 8; k++) assert.ok(Math.abs(s.off[k * 2]) <= 300 * 0.4 + 1);
  }
  return { peak, end: Math.abs(s.off[14]), root: Math.abs(s.off[0]) };
}
for (const fps of [15, 30, 60, 144, 240]) { const a = swing(fps, 2); assert.ok(a.peak > 15 && a.end < 0.5 && a.root < 1e-9, 'strand at ' + fps + 'fps ' + JSON.stringify(a)); }
D.settle(); pose({}, 240, true);
assert.ok(Math.max(...named('front hair').cur.map((v, k) => Math.abs(v - named('front hair').base[k]))) < 30, 'a breeze is gentle');

// ---- motion ----
const ranges = { angleX: [-1, 1], eyeOpenL: [0, 1], eyeOpenR: [0, 1], mouthOpen: [0, 1] };
function take(seed, fps) {
  const m = Motion.create(seed), cur = Object.assign({}, REST, { mouthOpen: 0 }), log = []; let closed = 0, talk = 0;
  for (let i = 0; i < fps * 20; i++) {
    const t = i / fps, tgt = Object.assign({}, REST, { mouthOpen: 0 });
    m.idle(t, tgt); m.wander(t, tgt); m.babble(t, tgt); m.blinking(t, 1 / fps, tgt, false); m.track(tgt, cur, ranges, 1 / fps);
    assert.ok(cur.angleX >= -1 && cur.angleX <= 1 && cur.eyeOpenL >= 0 && cur.eyeOpenL <= 1);
    if (cur.eyeOpenL < 0.08) closed++; if (cur.mouthOpen > 0.4) talk++; log.push(cur.angleX);
  }
  return { log, closed, talk };
}
const one = take(7, 60), again = take(7, 60);
assert.deepEqual(one.log, again.log, 'the same seed gives the same take'); assert.notDeepEqual(one.log, take(8, 60).log);
assert.ok(one.closed > 10 && one.closed < 60 * 20 * 0.15 && one.talk > 30, 'blinks close fully but briefly: ' + one.closed + ' / ' + one.talk);
assert.ok(take(7, 30).closed > 4, 'blinks survive 30 fps');
const f = { x: 0, v: 0 }; Motion.follow(f, 1, 70, 0.5); assert.ok(Math.abs(f.x - 1) < 1e-6 && Math.abs(f.v) < 1e-6);

console.log('engine tests: mesh, outlines, deformation, strands, motion passed');
