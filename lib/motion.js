/*!
 * Anime2.5DRig — motion.js
 * Procedural performance: idle drift, gaze shifts led by the eyes, blinking,
 * babble with vowel shapes, and the followers that turn targets into motion.
 * All randomness comes from one seedable generator, so takes are repeatable.
 * MIT License
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RigMotion = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  function random(seed) {
    let s = seed >>> 0 || 1;
    return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  // Smooth value noise in [-1, 1]; `lane` selects an independent curve.
  function noise(t, lane) {
    const i = Math.floor(t), f = t - i, w = f * f * f * (f * (f * 6 - 15) + 10);
    const h = n => { let q = Math.imul(n ^ (lane * 374761393), 668265263); q = Math.imul(q ^ (q >>> 13), 1274126177); return ((q ^ (q >>> 16)) >>> 0) / 2147483648 - 1; };
    return h(i) + (h(i + 1) - h(i)) * w;
  }
  // Response speed (rad/s) per parameter. Eyes and lids are fast, the torso is slow.
  const SPEED = { angleX: 13, angleY: 13, angleZ: 10, body: 6, bodyTurn: 5.5, eyeX: 42, eyeY: 42, eyeOpenL: 70, eyeOpenR: 70,
    mouthOpen: 38, mouthWide: 26, mouthForm: 18, brow: 20 };
  const DEFAULT_SPEED = 18;
  // [openness, width]: a, i, u, e, o
  const VOWELS = [[1, 0.1], [0.42, 0.85], [0.38, -0.75], [0.62, 0.5], [0.72, -0.6]];

  // Exact critically damped follower: stable for any frame time.
  function follow(s, target, w, dt) {
    const d = s.x - target, k = (s.v + w * d) * dt, e = Math.exp(-w * dt);
    s.x = target + (d + k) * e; s.v = (s.v - w * k) * e;
    return s.x;
  }
  function create(seed) {
    const rnd = random(seed || (Date.now() ^ 0x5bd1e995)), pm = () => rnd() * 2 - 1;
    const state = {};
    const look = { x: 0, y: 0, hx: 0, hy: 0, hz: 0, b: 0, next: 0, headAt: 0, pending: null };
    const blink = { t: -1, next: 1.8, variant: 1, opened: false }; let sparkle = -1;
    const talk = { on: false, state: 0, syl: 0, open: 0, wide: 0 };
    let nudge = 0;

    function idle(t, o) {
      o.angleX += 0.16 * noise(t * 0.33, 1) + 0.05 * noise(t * 0.9, 2);
      o.angleY += 0.12 * noise(t * 0.29, 3); o.angleZ += 0.16 * noise(t * 0.24, 4);
      o.body += 0.16 * noise(t * 0.2, 5); o.bodyTurn += 0.12 * noise(t * 0.17, 6);
      o.eyeX += 0.05 * noise(t * 1.7, 7); o.eyeY += 0.04 * noise(t * 1.5, 8);
    }
    function wander(t, o) {
      if (t > look.next) {
        look.next = t + 1.2 + rnd() * 3;
        const small = rnd() < 0.4, x = pm() * (small ? 0.35 : 0.8), y = pm() * (small ? 0.2 : 0.45);
        if (Math.abs(x - look.x) > 0.6 && rnd() < 0.45) nudge = 1;   // large gaze shifts often come with a blink
        look.x = x; look.y = y;
        look.pending = small ? null : { x: x * 0.7, y: y * 0.75, z: pm() * 0.4, b: pm() * 0.35 }; look.headAt = t + 0.09 + rnd() * 0.12;
      }
      if (look.pending && t > look.headAt) { look.hx = look.pending.x; look.hy = look.pending.y; look.hz = look.pending.z; look.b = look.pending.b; look.pending = null; }
      o.angleX += look.hx; o.angleY += look.hy; o.angleZ += look.hz; o.body += look.b;
      // While the head catches up the eyes return towards the centre.
      const head = state.angleX ? state.angleX.x : 0, headY = state.angleY ? state.angleY.x : 0;
      o.eyeX += clamp(look.x - head * 0.55, -0.8, 0.8); o.eyeY += clamp(look.y - headY * 0.55, -0.6, 0.6);
    }
    function blinking(t, dt, o, long) {
      if (blink.t < 0 && (t > blink.next || nudge)) {
        blink.t = 0; blink.opened = false; blink.variant = long && !nudge && rnd() < 0.2 ? 2 : 1; nudge = 0;
        blink.next = t + (rnd() < 0.16 ? 0.34 : 1.8 + rnd() * 3.8);
      }
      if (blink.t < 0) return;
      blink.t += dt;
      const hold = blink.variant === 2 ? 1.1 : 0.11, d = blink.t; let v;
      if (d < 0.07) v = 1 - d / 0.07;
      else if (d < 0.07 + hold) v = 0;
      else {
        const u = (d - 0.07 - hold) / 0.2; v = u >= 1 ? 1 : 1 - (1 - u) * (1 - u);
        if (!blink.opened && u > 0.15) { blink.opened = true; sparkle = 0; }
        if (u >= 1.2) { blink.t = -1; blink.variant = 1; }
      }
      o.eyeOpenL = Math.min(o.eyeOpenL, v); o.eyeOpenR = Math.min(o.eyeOpenR, v);
    }
    function babble(t, o) {
      if (t > talk.state) { talk.on = !talk.on; talk.state = t + (talk.on ? 1.1 + rnd() * 2.4 : 0.6 + rnd() * 1.8); talk.syl = t; }
      if (!talk.on) { talk.open = 0; talk.wide = 0; }
      else if (t > talk.syl) {
        talk.syl = t + 0.085 + rnd() * 0.11;
        if (rnd() < 0.2) talk.open = 0.05;
        else { const v = VOWELS[Math.floor(rnd() * VOWELS.length)], a = 0.7 + rnd() * 0.3; talk.open = 0.3 + 0.7 * v[0] * a; talk.wide = v[1] * a; }
      }
      o.mouthOpen = Math.max(o.mouthOpen, talk.open); o.mouthWide += talk.wide * 0.8;
      if (talk.on) { o.angleY += 0.05 * noise(t * 2.3, 9); o.brow += 0.12 * Math.max(0, noise(t * 0.9, 10)); }
    }
    /** Move every parameter towards its target. `ranges` limits both. */
    function track(target, cur, ranges, dt, scale) {
      for (const k in cur) {
        const r = ranges[k], s = state[k] || (state[k] = { x: cur[k], v: 0 });
        const goal = r ? clamp(target[k], r[0], r[1]) : target[k];
        s.x = cur[k]; follow(s, goal, (SPEED[k] || DEFAULT_SPEED) * (scale || 1), dt);
        if (r) s.x = clamp(s.x, r[0], r[1]);
        cur[k] = s.x;
      }
    }
    // Small elastic squash of the irises when the eyes open again.
    function irisSpring(dt, e) {
      e.irisBounceX = e.irisBounceY = 1;
      if (sparkle < 0) return;
      sparkle += dt; const p = sparkle / 0.5; if (p >= 1) { sparkle = -1; return; }
      const a = 0.075 * Math.exp(-3 * p) * Math.sin(p * Math.PI * 4); e.irisBounceX = 1 + a; e.irisBounceY = 1 - a;
    }
    function reset() { for (const k in state) delete state[k]; stopBlink(); look.pending = null; }
    function stopBlink() { blink.t = -1; blink.variant = 1; sparkle = -1; nudge = 0; }
    return { idle, wander, blinking, babble, track, irisSpring, reset, stopBlink, get blinkVariant() { return blink.variant; } };
  }
  return { create, noise, random, follow, SPEED };
});
