// Run: node test/check.mjs  (pure-logic checks; rendering is tested in the browser)
import assert from 'node:assert/strict';
import { Collision, groundY, KERB, lineCoord } from '../js/world.js';
import { People } from '../js/people.js';

const c = new Collision();
c.addBox(0, 0, 4, 4);
const p = { x: 5, z: 2 };
assert.ok(c.resolve(p, 1.5), 'circle overlapping box edge is pushed');
assert.ok(Math.abs(p.x - 5.5) < 1e-9 && p.z === 2, 'pushed out along +x to radius');
const q = { x: 1, z: 2 };
c.resolve(q, 0.5);
assert.ok(q.x <= -0.5 + 1e-9, 'centre inside box exits via nearest side');
assert.equal(c.resolve({ x: 10, z: 10 }, 1), null, 'far circle untouched');

assert.equal(groundY(lineCoord(3), 12), 0.02, 'road centre is asphalt');
assert.equal(groundY(lineCoord(3) + 20, lineCoord(2) + 25), KERB, 'block interior is kerb height');

const path = { cx: 0, cz: 0, h: 10 }, v = {};
for (const s of [0, 13, 37, 55, 79]) {
  People.perim(path, s, v);
  assert.ok(Math.abs(Math.max(Math.abs(v.x), Math.abs(v.z)) - 10) < 1e-9, `perimeter point ${s} on rectangle`);
}
console.log('ok');
