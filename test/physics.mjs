// Run: node test/physics.mjs  — drives the car model through standard manoeuvres
import assert from 'node:assert/strict';
import { CarPhysics } from '../js/player.js';

const run = (secs, k, c = new CarPhysics()) => { for (let t = 0; t < secs; t += 1 / 60) c.step(1 / 60, k); return c; };
const fwd = (c) => c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h);
const lat = (c) => c.vx * Math.cos(c.h) - c.vz * Math.sin(c.h);

const c = run(6, { gas: true });
const v6 = fwd(c) * 3.6; console.log('0-6s km/h', v6.toFixed(0));
assert.ok(v6 > 85 && v6 < 115, 'acceleration');
run(20, { gas: true }, c); const top = fwd(c) * 3.6; console.log('top km/h', top.toFixed(0));
assert.ok(top > 105 && top < 125, 'top speed');
let t = 0; while (fwd(c) > 0.1 && t < 10) { c.step(1 / 60, { brake: true }); t += 1 / 60; }
console.log('brake from top s', t.toFixed(2)); assert.ok(t > 2 && t < 4.5, 'braking');

// steady corner at ~60 km/h: stable yaw, small slide
const s = run(4, { gas: true }); const h0 = s.h; run(3, { gas: true, left: true }, s);
console.log('60kmh left turn: yaw', (s.h - h0).toFixed(2), 'r', s.r.toFixed(2), 'lat', lat(s).toFixed(2));
assert.ok(s.h - h0 > 0.5 && Math.abs(s.slipR) < 0.12 && s.r > 0.3 && fwd(s) > 10, 'grippy left turn, no spin');
// release: settles straight
run(2, {}, s); console.log('after release r', s.r.toFixed(3)); assert.ok(Math.abs(s.r) < 0.05, 'settles');

// handbrake turn at speed slides the rear
const d = run(5, { gas: true }); run(0.8, { left: true, handbrake: true }, d);
console.log('handbrake slip deg', (d.slipR * 57.3).toFixed(1)); assert.ok(Math.abs(d.slipR) > 0.15 && Math.abs(d.slipR) < 0.8, 'controllable drift');
run(4, {}, d); assert.ok(Math.abs(d.r) < 0.05 && Number.isFinite(d.x), 'recovers');

// reverse + steering: low speed, nose swings right when steering left
const r = run(3, { brake: true, left: true });
console.log('reverse km/h', (fwd(r) * 3.6).toFixed(0), 'yaw', r.h.toFixed(2));
assert.ok(fwd(r) < -5 && r.h < 0, 'reverse steering');
console.log('ok');
