/*!
 * Anime2.5DRig — deformer.js
 * Turns a pose into vertex positions.
 *
 * All head parts sit on one shared relief (a dome fitted to the face) that is
 * rotated in 3D and projected back, so features foreshorten together and never
 * slide apart. The torso uses a wider, flatter relief. Both are smooth fields of
 * the rest position: neighbouring layers that touch in the drawing keep touching.
 * Pure computation; runs in the browser and in Node.
 * MIT License
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./hair.js'), require('./shapes.js'), require('./runtime.js'));
  else root.RigDeformer = factory(root.RigHair, root.RigShapes, root.RigRuntime);
})(typeof self !== 'undefined' ? self : this, function (Hair, Shapes, RT) {
  'use strict';
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const lerp = (a, b, t) => a + (b - a) * t;
  // 1 at the centre, 0 on the silhouette, towards -1 far outside; C1 continuous.
  const relief = q => q <= 1 ? 1 - q : 1 / q - 1;

  // Head relief: broad and never negative, so the outline of the head keeps its
  // shape and only the features inside it shift and foreshorten.
  const headRelief = q => q < 2.2 ? (1 - q / 2.2) * (1 - q / 2.2) : 0;

  // Deliberately small: the head mostly moves as a whole and keeps the drawn shape;
  // the relief only adds a hint of depth.
  const YAW = 0.15, PITCH_UP = 0.09, PITCH_DOWN = 0.09, ROLL = 0.13, BODY_YAW = 0.12, LEAN = 0.036;
  // Flat features are glued to the face; free-standing parts use their full depth.
  const RELIEF_GAIN = { eyewhite: 0.3, irides: 0.3, eyelash: 0.3, eye_close: 0.3, eye_close2: 0.3, mouth_open: 0.3, mouth_close: 0.3, facedetail: 0.3, eyebrow: 0.45 };
  // Ears tuck behind the cheek on both sides: the far one slips back, the near one stays attached.
  const EARS = { ears: 1, earwear: 1 }, EAR_FAR = -0.09, EAR_NEAR = 0.24;
  const CROWN_DEPTH = 1.12;
  const HAIR = { 'front hair': 1, 'side hair': 1, ahoge: 1, 'back hair': 1, headwear: 1 };
  const FRONT = { 'front hair': 1, 'side hair': 1, ahoge: 1 };

  /** Where the drawn open/closed variants swap, in units of the open parameter. */
  function eyeSwap(ease) { return 0.10 + ease * 0.45; }
  function mouthSwap(ease) { return 0.05 + ease * 0.35; }

  function create(canvas) {
    let A = null, G = null, shapes = {}, base = null, layers = [], F = null;
    const bust = { x: 0, v: 0 }, bustX = { x: 0, v: 0 }, out = [0, 0], tmp = [0, 0];

    function setAnchors(anchors, rest, chest) {
      A = anchors; base = rest;
      const f = A.face, R = Math.max(1, (f.x1 - f.x0) / 2), Rh = Math.max(1, (f.y1 - f.y0) / 2);
      const top = layers.filter(L => L.bn === 'topwear'), hairs = layers.filter(L => HAIR[L.bn] && L.bn !== 'ahoge');
      const crown = hairs.length ? Math.min(...hairs.map(L => L.y)) : f.y0;
      const wide = top.length ? (Math.max(...top.map(L => L.x + L.w)) - Math.min(...top.map(L => L.x))) / 2 : R * 1.5;
      G = { crown, cx: f.cx, cy: (f.y0 + f.y1) / 2 + (f.cy - rest.face.cy), R, Rh, S: A.faceScale, NP: A.neckPivot, BP: A.bodyPivot,
        neckTop: Math.min(A.neckTop, f.y1), neckBottom: A.neckBottom, hang: f.y1 - Rh * 0.12, chest,
        bodyR: Math.max(R, wide), waist: chest.cy + chest.ry * 2, H: canvas.h };
      for (const L of layers) prepare(L);
    }
    function setModel(list, shapeData) {
      layers = list; shapes = shapeData || {};
      for (const L of layers) {
        L.chains = null;
        if (L.strands && L.strands.length) {
          const count = L.phys === 'sway' ? 5 : 8;
          L.chains = L.strands.map((s, i) => Hair.createStrand(s, count, i * 1.37 + L.z * 0.7));
          const k = Hair.skin(L.base, L.chains); L.weights = k.weights; L.along = k.along;
        }
      }
      bust.x = bust.v = bustX.x = bustX.v = 0;
    }
    // Per-vertex data that depends on anchors but not on the pose.
    function prepare(L) {
      const n = L.base.length / 2;
      L.lid = null; L.lip = null; L.block = null;
      const side = L.side, eye = side && shapes['eye' + side], a = side && A['eye' + side];
      if (eye && a && (L.fade === 'eyeOpen' || L.fade === 'eyeClose' || L.fade === 'eyeClose2')) {
        const shift = a.closeY - base['eye' + side].closeY, o = eye.open;
        const mean = o.bottom.reduce((s, v) => s + v, 0) / o.bottom.length;
        L.lid = new Float32Array(n * 3);
        for (let v = 0; v < n; v++) {
          const x = L.base[v * 2], b = Shapes.at(o.x0, o.bottom, x);
          L.lid[v * 3] = Shapes.at(o.x0, o.top, x); L.lid[v * 3 + 1] = b;
          L.lid[v * 3 + 2] = eye.line ? Shapes.at(eye.line.x0, eye.line.y, x) + shift : a.closeY + (b - mean) * 0.4;
        }
      }
      if (L.bn === 'mouth_open' && shapes.mouth) {
        const o = shapes.mouth.open, line = shapes.mouth.line, m = A.mouth;
        const wide = line ? clamp((line.x1 - line.x0) / Math.max(1, o.x1 - o.x0), 0.8, 1.7) : 1;
        L.lip = new Float32Array(n * 3); L.lipWide = wide;
        for (let v = 0; v < n; v++) {
          const x = L.base[v * 2];
          L.lip[v * 3] = Shapes.at(o.x0, o.top, x); L.lip[v * 3 + 1] = Shapes.at(o.x0, o.bottom, x);
          L.lip[v * 3 + 2] = line ? Shapes.at(line.x0, line.y, m.cx + (x - m.cx) * wide) : m.y0 + (m.y1 - m.y0) * 0.3;
        }
      }
      if (L.bn === 'front hair' && L.along) {
        const w = G.R * 0.44, soft = G.R * 0.24; L.block = new Float32Array(n * 3);
        for (let v = 0; v < n; v++) {
          const x = L.base[v * 2], p = smooth((x - G.cx + w) / soft + 0.5), q = smooth((x - G.cx - w) / soft + 0.5);
          L.block[v * 3] = 1 - p; L.block[v * 3 + 1] = p * (1 - q); L.block[v * 3 + 2] = q;
        }
      }
    }

    // ---- pose → frame constants ----
    function begin(e) {
      const vol = e.volume == null ? 1 : e.volume;
      const yaw = e.angleX * YAW * vol, pitch = e.angleY * (e.angleY > 0 ? PITCH_UP : PITCH_DOWN) * vol, roll = e.angleZ * ROLL, turn = e.bodyTurn * BODY_YAW * vol;
      F = { cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch), cr: Math.cos(roll), sr: Math.sin(roll),
        ct: Math.cos(turn), st: Math.sin(turn), lean: e.body * LEAN, tx: e.angleX * 12 * G.S, ty: -e.angleY * 8 * G.S,
        breath: e.breath, breathHead: e.breathHead, focal: G.R * 9, dome: G.R * 0.66, chest: G.bodyR * 0.42, px: 0, py: 0 };
      bodyField(G.NP.cx, Math.min(G.NP.cy, G.neckBottom), 0.9, tmp);
      F.px = tmp[0] - G.NP.cx; F.py = tmp[1] - Math.min(G.NP.cy, G.neckBottom);
    }
    function headField(x, y, depth, gain, bias, hair, o) {
      const yy = hair && y > G.hang ? G.hang : y;
      const X = x - G.cx, Y = yy - G.cy, u = X / (G.R * 1.06), v = Y / (G.Rh * 1.3);
      // Front and back hair are one surface at the crown and part further down.
      let top = 1;   // the top of the head is outline too, so it moves less than the fringe
      if (hair) { depth = lerp(CROWN_DEPTH, depth, smooth((y - G.crown) / G.Rh * 0.85)); top = lerp(0.3, 1, smooth((y - G.crown) / G.Rh * 0.9)); }
      const curved = clamp((depth - 0.5) * 2, 0, 1);
      const z = (F.dome * headRelief(u * u + 0.45 * v * v) * curved + ((depth - 1) * gain + bias) * G.R) * top;
      const x1 = X * (1 + F.cy) / 2 + z * F.sy, z1 = z * F.cy - X * F.sy, y1 = Y * F.cp - z1 * F.sp, z2 = z1 * F.cp + Y * F.sp;
      const k = (F.focal - z) / (F.focal - z2);
      const rx = G.cx + x1 * k + F.tx - G.NP.cx, ry = G.cy + y1 * k + F.ty - G.NP.cy;
      let px = G.NP.cx + rx * F.cr - ry * F.sr + F.px, py = G.NP.cy + rx * F.sr + ry * F.cr + F.py - F.breathHead * 0.8 * G.S;
      if (yy !== y) {
        // Hanging hair is draped: it follows its attachment and settles below it.
        const follow = 1 - 0.7 * smooth((y - G.hang) / (G.Rh * 4));
        px = x + (px - x) * follow; py = y + (py - yy) * follow;
      }
      o[0] = px; o[1] = py;
    }
    function bodyField(x, y, depth, o) {
      const X = x - G.NP.cx, u = X / G.bodyR;
      const z = F.chest * relief(u * u) + (depth - 0.9) * G.bodyR * 0.35;
      const w = 1 - 0.75 * smooth((y - G.waist) / Math.max(1, G.H - G.waist));
      const g = (y - G.chest.cy) / (G.chest.ry * 1.3);
      o[0] = x + (X * F.ct + z * F.st - X) * w + X * F.breath * 0.006 * Math.exp(-g * g);
      o[1] = y - F.breath * 3.4 * G.S * smooth((G.waist - y) / Math.max(1, G.waist - G.neckBottom));
    }
    function leanField(o) {
      if (!F.lean) return;
      const s = clamp((G.BP.cy - o[1]) / Math.max(1, G.BP.cy - G.NP.cy), 0, 1);
      const a = F.lean * (0.35 + 0.65 * s) * smooth(s * 1.6), c = Math.cos(a), n = Math.sin(a), rx = o[0] - G.BP.cx, ry = o[1] - G.BP.cy;
      o[0] = G.BP.cx + rx * c - ry * n; o[1] = G.BP.cy + rx * n + ry * c;
    }
    // Share of the head motion that a body point receives (neck and collar).
    function neckShare(L, x, y) {
      if (L.group === 'head') return 1;
      const t = smooth((G.neckBottom - y) / Math.max(1, G.neckBottom - G.neckTop));
      if (L.bn === 'neck') return t * 0.9;
      if (L.bn !== 'topwear' && L.bn !== 'neckwear') return 0;
      const d = (x - G.NP.cx) / (G.R * 0.62); return t * 0.8 * Math.exp(-d * d * d * d);
    }
    function place(L, x, y, o) {
      const w = neckShare(L, x, y);
      if (w < 1) bodyField(x, y, L.depth, o);
      if (w > 0) {
        const bx = o[0], by = o[1];
        if (w < 1) headField(x, y, 0.94, 0.6, 0, false, o);
        else headField(x, y, L.depth, RELIEF_GAIN[L.bn] || 0.95, EARS[L.bn] ? ((x - G.cx) * F.sy < 0 ? EAR_NEAR : EAR_FAR) : 0, !!HAIR[L.bn], o);
        if (w < 1) { o[0] = lerp(bx, o[0], w); o[1] = lerp(by, o[1], w); }
      }
      leanField(o);
    }

    // ---- local features (rest space) ----
    function lidClose(open, ease) {
      const mid = eyeSwap(ease) + 0.075;
      return Math.pow(clamp((1 - open) / (1 - mid), 0, 1), 3.2);
    }
    function mouthGape(open, ease) {
      const from = mouthSwap(ease); return Math.pow(clamp((open - from) / (1 - from), 0, 1), 0.8);
    }
    function deform(L, e) {
      const b = L.base, cur = L.cur, n = b.length, bn = L.bn, side = L.side, S = G.S;
      const eye = side === 'L' ? A.eyeL : side === 'R' ? A.eyeR : null, open = side === 'L' ? e.eyeOpenL : e.eyeOpenR;
      const lid = L.lid, closed = eye ? lidClose(open, e.eyeEase) : 0, lower = closed * closed, squint = eye ? Math.max(0, e.mouthForm) * 0.10 : 0;
      const m = A.mouth, gape = mouthGape(e.mouthOpen, e.mouthEase), half = Math.max(1, (m.x1 - m.x0) / 2), wideX = 1 + (e.mouthWide || 0) * 0.28;
      const cx = L.x + L.w / 2, cy = L.y + L.h / 2;
      const kind = L.phys === 'sway' ? 'acc' : FRONT[bn] ? 'front' : 'back';
      const amp = !L.chains || !e.physics ? 0 : kind === 'acc' ? e.accAmp : kind === 'front' ? e.fhAmp / 2 : e.physAmp / 2, nS = L.chains ? L.chains.length : 0;
      let ca = 1, sa = 0, angle = 0;
      if (L.fade === 'eyeClose' || L.fade === 'eyeClose2') angle = e.eyeCAng * 0.3 * (side === 'L' ? 1 : -1);
      else if (bn === 'eyebrow') angle = (side === 'L' ? e.browAngL + e.browAngSym : e.browAngR - e.browAngSym) * 0.30;
      else if (bn === 'mouth_close') angle = e.mouthCAng * 0.35;
      if (angle) { ca = Math.cos(angle); sa = Math.sin(angle); }
      const eyeW = eye ? eye.x1 - eye.x0 : 0, eyeH = eye ? eye.y1 - eye.y0 : 0;
      const gazeX = eye ? e.eyeX * eyeW * 0.15 : 0, gazeY = eye ? e.eyeY * eyeH * 0.15 : 0, round = 1 - 0.10 * Math.abs(e.eyeX);
      for (let k = 0, v = 0; k < n; k += 2, v++) {
        let x = b[k], y = b[k + 1];
        if (eye) {
          if (bn === 'irides') {
            x = eye.icx + (x - eye.icx) * e.irisScale * (e.irisBounceX || 1) * round + gazeX;
            y = eye.icy + (y - eye.icy) * e.irisScale * (e.irisBounceY || 1) - gazeY + closed * (eye.closeY - eye.icy) * 0.45;
          } else if (L.fade === 'eyeOpen') {
            if (lid) {
              const top = lid[v * 3], bottom = lid[v * 3 + 1], line = lid[v * 3 + 2] + e.eyeCY * 14 * S, h = Math.max(1, bottom - top);
              const up = (line - top) * closed, down = (line - bottom) * lower - h * squint * (1 - closed);
              const t = (y - top) / h;
              // Eye whites fold continuously; lashes keep their drawn thickness.
              y += bn === 'eyewhite' ? lerp(up, down, clamp(t, 0, 1)) : lerp(up, down, smooth((t - 0.35) / 0.4));
            } else y = eye.closeY + (y - eye.closeY) * (1 - 0.92 * closed);
          } else if (L.fade === 'eyeClose' || L.fade === 'eyeClose2') {
            const s = side === 'L' ? e.eyeScaleL : e.eyeScaleR;
            if (s !== 1) { const ex = (eye.x0 + eye.x1) / 2, ey = (eye.y0 + eye.y1) / 2; x = ex + (x - ex) * s; y = ey + (y - ey) * s; }
            y += e.eyeCY * 14 * S;
            if (lid) y -= (lid[v * 3 + 2] - lid[v * 3]) * (1 - closed) * 0.8;   // meets the lid on its way down
          } else if (bn === 'eyebrow') y += (-e.brow * 9 + closed * 3) * S;
        }
        if (bn === 'mouth_open') {
          x = m.cx + (x - m.cx) * wideX * lerp(L.lipWide || 1, 1, smooth(gape * 1.6));
          if (L.lip) {
            const top = L.lip[v * 3], h = Math.max(1, L.lip[v * 3 + 1] - top), line = L.lip[v * 3 + 2] + e.mouthCY * 14 * S;
            const t = (y - top) / h, thin = line + (t - 0.4) * h * 0.12, full = top + (y - top) * (1 - (wideX - 1) * 0.5);
            y = lerp(thin, full, gape);
          } else y = m.y0 + (y - m.y0) * (0.3 + 0.7 * gape);
        }
        if (bn === 'mouth_close') { y += e.mouthCY * 14 * S; x = m.cx + (x - m.cx) * lerp(1, wideX, 0.6); }
        if (angle) {
          const ox = bn === 'mouth_close' ? m.cx : cx, oy = bn === 'mouth_close' ? m.cy : cy, rx = x - ox, ry = y - oy;
          x = ox + rx * ca - ry * sa; y = oy + rx * sa + ry * ca;
        }
        if (bn === 'mouth_open' || bn === 'mouth_close') {
          const q = Math.min(3, Math.pow(Math.abs(x - m.cx) / (half + 4 * S), 1.5));
          y -= e.mouthForm * (bn === 'mouth_open' ? 6 : 2.4) * S * (q - 0.35);
          if (e.mouthScale !== 1) { x = m.cx + (x - m.cx) * e.mouthScale; y = m.cy + (y - m.cy) * e.mouthScale; }
        }
        if (bn === 'face' && y > m.cy) y += gape * 6 * S * smooth((y - m.cy) / Math.max(1, A.face.y1 - m.cy));

        place(L, x, y, out); x = out[0]; y = out[1];

        if (bn === 'topwear') {
          const c = G.chest, gx = (b[k] - c.cx) / c.rx, gy = (b[k + 1] - (c.cy + e.bustY * 70 * S)) / c.ry, w = e.bust * Math.exp(-gx * gx - gy * gy);
          x += bust.dx * w; y += bust.dy * w;
        } else if (bn === 'handwear') {
          const w = smooth((b[k + 1] - L.y) / L.h * 1.15);
          y += (e.armPos * 40 - e.armY * 30 * w) * S; x += e.armY * 6 * S * w * (b[k] < G.NP.cx ? 1 : -1);
        }
        if (L.block) { const w = Math.pow(L.along[v], 1.4) * 22 * S; x += (e.bangL * L.block[v * 3] + e.bangC * L.block[v * 3 + 1] + e.bangR * L.block[v * 3 + 2]) * w; }
        if (amp) {
          const u = L.along[v];
          for (let s = 0; s < nS; s++) {
            const w = L.weights[v * nS + s]; if (w < 0.004) continue;
            Hair.sample(L.chains[s], u, tmp); x += tmp[0] * w * amp; y += tmp[1] * w * amp;
          }
        }
        cur[k] = x; cur[k + 1] = y;
      }
    }
    bust.dx = bust.dy = 0;
    /** Advance the physics of one frame. Call after begin(). */
    function simulate(e, t, dt, windy) {
      const roll = Math.asin(clamp(F.sr, -1, 1)), wind = windy ? (e.wind == null ? 1 : e.wind) : 0;
      const gust = Math.max(0, Math.sin(t * 0.37) * Math.sin(t * 0.83 + 1.3)) * 2.2;
      for (const L of layers) {
        if (!L.chains) continue;
        const kind = L.phys === 'sway' ? 'acc' : FRONT[L.bn] ? 'front' : 'back';
        const o = { soft: kind === 'acc' ? 0.6 : kind === 'front' ? e.fhSoft : e.soft, wind, gust, t, scale: G.S, lean: L.group === 'head' ? Math.sin(roll) * 0.35 : 0,
          damping: kind === 'acc' ? 0.12 : 0.24 };
        for (const c of L.chains) {
          for (let i = 0; i < c.n; i++) { place(L, c.rest[i * 2], c.rest[i * 2 + 1], out); c.target[i * 2] = out[0]; c.target[i * 2 + 1] = out[1]; }
          Hair.step(c, dt, o);
        }
      }
      place({ group: 'body', bn: 'topwear', depth: 0.9 }, G.chest.cx, G.chest.cy, out);
      const ty = out[1] - G.chest.cy - e.angleY * 4 * G.S, tx = out[0] - G.chest.cx;
      RT.spring(bust, ty, 140, 4.6, dt); RT.spring(bustX, tx, 140, 5.2, dt);
      const cap = 14 * G.S; bust.dy = clamp((bust.x - ty) * 1.5, -cap, cap); bust.dx = clamp((bustX.x - tx) * 0.5, -cap, cap);
    }
    function settle() {
      bust.dx = bust.dy = 0;
      for (const L of layers) if (L.chains) for (const c of L.chains) c.ready = false;
    }
    return { setModel, setAnchors, begin, simulate, deform, place, settle, lidClose, get frame() { return F; }, get geometry() { return G; } };
  }
  return { create, eyeSwap, mouthSwap };
});
