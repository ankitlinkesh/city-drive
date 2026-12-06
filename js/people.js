// Pedestrians walk loops on the sidewalk around each block and hop aside when the player drives at them.
import * as THREE from '../lib/three.js';
import { KERB, rng } from './world.js';
import { personParts } from './models.js';

const SKIN = [0x8d5a3b, 0xa86f4c, 0xc68e64, 0xe0b48f, 0x6b4129, 0xf0caa8];
const SHIRT = [0xe7e7e7, 0x2f5fa8, 0xb3262b, 0x3e7a4f, 0xe0b52f, 0x2b2d31, 0xd96f2b, 0x7d4f9e, 0x4aa3b5, 0xf08fa8];
const PANTS = [0x2b3a55, 0x2b2d31, 0x6b5a45, 0x8a8f96, 0x3d4a3b, 0x1f3f6e];
const HAIR = [0x1a1410, 0x2e1f14, 0x4a3020, 0x7a5a3a, 0x0d0d0d, 0x9a9a9a];

export class People {
  constructor(scene, count, paths) {
    const R = rng(7), P = personParts(), pick = (a) => a[Math.floor(R() * a.length)];
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    const mk = (g, n) => { const m = new THREE.InstancedMesh(g, mat, n); m.castShadow = true; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; };
    this.torso = mk(P.torso, count); this.head = mk(P.head, count); this.hair = mk(P.hair, count);
    this.arm = mk(P.arm, count * 2); this.leg = mk(P.leg, count * 2);
    const c = new THREE.Color();
    this.people = [];
    for (let i = 0; i < count; i++) {
      const path = paths[Math.floor(R() * paths.length)];
      const shirt = pick(SHIRT), pants = pick(PANTS);
      this.torso.setColorAt(i, c.set(shirt)); this.head.setColorAt(i, c.set(pick(SKIN))); this.hair.setColorAt(i, c.set(pick(HAIR)));
      this.arm.setColorAt(i * 2, c.set(shirt)); this.arm.setColorAt(i * 2 + 1, c.set(shirt));
      this.leg.setColorAt(i * 2, c.set(pants)); this.leg.setColorAt(i * 2 + 1, c.set(pants));
      this.people.push({ path, s: R() * 8 * path.h, dirn: R() < 0.5 ? 1 : -1, speed: 1.0 + R() * 0.6, phase: R() * 6.28,
        scale: 0.9 + R() * 0.18, off: 0, offV: 0, hop: 0, pos: new THREE.Vector3(), h: 0 });
    }
    this._m = new THREE.Matrix4(); this._b = new THREE.Matrix4(); this._t = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3();
  }

  // position on block perimeter: s in [0, 8h)
  static perim(path, s, out) {
    const h = path.h, L = 8 * h; s = ((s % L) + L) % L;
    const side = Math.floor(s / (2 * h)), t = s - side * 2 * h - h;
    // sides: 0 south (+x), 1 east (+z), 2 north (-x), 3 west (-z); outward normal
    const pts = [[t, -h, 1, 0, 0, -1], [h, t, 0, 1, 1, 0], [-t, h, -1, 0, 0, 1], [-h, -t, 0, -1, -1, 0]][side];
    out.x = path.cx + pts[0]; out.z = path.cz + pts[1];
    return pts; // [.., .., dirX, dirZ, outX, outZ]
  }

  update(dt, player) {
    const v = this._v;
    for (const p of this.people) {
      p.s += p.speed * p.dirn * dt;
      const pts = People.perim(p.path, p.s, v);
      const dx = pts[2] * p.dirn, dz = pts[3] * p.dirn;
      // dodge: step inward (away from the road) when the player comes close and fast
      let want = 0;
      if (player) {
        const rx = v.x + pts[4] * p.off - player.pos.x, rz = v.z + pts[5] * p.off - player.pos.z, d2 = rx * rx + rz * rz;
        if (d2 < 49 && Math.abs(player.speed) > 2) { want = -2.6; if (d2 < 9) p.hop = Math.max(p.hop, 0.35); }
      }
      p.off += (want - p.off) * Math.min(1, dt * (want < p.off ? 9 : 1.5));
      p.hop = Math.max(0, p.hop - dt);
      p.pos.set(v.x + pts[4] * p.off, KERB, v.z + pts[5] * p.off);
      p.h = Math.atan2(dx, dz);
      p.phase += dt * p.speed * 5.2;
    }
  }

  render() {
    const m = this._m, b = this._b, t = this._t, q = this._q, s = new THREE.Vector3();
    this.people.forEach((p, i) => {
      const sw = Math.sin(p.phase), bob = Math.abs(Math.cos(p.phase)) * 0.04 + (p.hop > 0 ? Math.sin(p.hop / 0.35 * Math.PI) * 0.45 : 0);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.h);
      b.compose(this._v.set(p.pos.x, p.pos.y + bob, p.pos.z), q, s.setScalar(p.scale));
      this.torso.setMatrixAt(i, b); this.head.setMatrixAt(i, b); this.hair.setMatrixAt(i, b);
      for (const k of [0, 1]) {
        const side = k ? -1 : 1;
        m.makeTranslation(side * 0.25, 1.5, 0).multiply(t.makeRotationX(sw * 0.5 * side)).premultiply(b);
        this.arm.setMatrixAt(i * 2 + k, m);
        m.makeTranslation(side * 0.1, 0.9, 0).multiply(t.makeRotationX(-sw * 0.55 * side)).premultiply(b);
        this.leg.setMatrixAt(i * 2 + k, m);
      }
    });
    for (const x of [this.torso, this.head, this.hair, this.arm, this.leg]) x.instanceMatrix.needsUpdate = true;
  }
}
