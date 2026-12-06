// AI traffic: cars, trucks and buses drive the road grid on the left (Indian rule),
// obey traffic lights and keep distance. All vehicles of a type share instanced meshes.
import * as THREE from '../lib/three.js';
import { N, LANE, ROAD_HALF, lineCoord, rng } from './world.js';
import { carSpec, truckSpec, busSpec, wheelGeometry } from './models.js';

const CYCLE = 18; // s: 0-7 z green, 7-9 z amber, 9-16 x green, 16-18 x amber
const PAINT = {
  car: [0xf2f2f2, 0xb9bcc2, 0x2b2d31, 0xb3262b, 0x2f5fa8, 0x6c7178, 0xe0b52f, 0x3e7a4f, 0x8a2f4a, 0xd96f2b],
  truck: [0xf0f0f0, 0xc23b2c, 0x2c58a0, 0xe08a1f, 0x3c7a46],
  bus: [0xf0b323, 0xc9342c, 0x2e6fb0, 0x2f8a6a],
};

const left = (d) => ({ x: d.z, z: -d.x });
const node = (i, j) => new THREE.Vector3(lineCoord(i), 0, lineCoord(j));

export class Traffic {
  constructor(scene, count, signals) {
    this.R = rng(42);
    this.phase = [];
    for (let i = 0; i <= N; i++) { this.phase[i] = []; for (let j = 0; j <= N; j++) this.phase[i][j] = this.R() * CYCLE; }
    this.t = 0;
    this.signals = signals;

    const specs = { car: carSpec(), truck: truckSpec(), bus: busSpec() };
    this.specs = specs;
    const counts = { car: Math.round(count * 0.62), truck: Math.round(count * 0.19) };
    counts.bus = count - counts.car - counts.truck;

    const paintMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.25 });
    const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 });
    this.meshes = {};
    let wheelTotal = 0;
    for (const type of ['car', 'truck', 'bus']) {
      const sp = specs[type], n = counts[type];
      const paint = new THREE.InstancedMesh(sp.paint, paintMat, n), trim = new THREE.InstancedMesh(sp.trim, trimMat, n);
      for (const m of [paint, trim]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }
      this.meshes[type] = { paint, trim };
      wheelTotal += n * sp.wheels.length;
    }
    this.wheels = new THREE.InstancedMesh(wheelGeometry(), trimMat, wheelTotal);
    this.wheels.castShadow = true; this.wheels.frustumCulled = false; this.wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.wheels);

    // Spawn on distinct directed road segments.
    const edges = [];
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++)
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (this.valid(i + di, j + dj)) edges.push([i, j, i + di, j + dj]);
    for (let k = edges.length - 1; k > 0; k--) { const r = Math.floor(this.R() * (k + 1)); [edges[k], edges[r]] = [edges[r], edges[k]]; }

    this.vehicles = [];
    const col = new THREE.Color();
    let e = 0;
    for (const type of ['car', 'truck', 'bus']) for (let idx = 0; idx < counts[type]; idx++) {
      const [ai, aj, bi, bj] = edges[e++ % edges.length], sp = specs[type];
      const v = { type, idx, sp, a: [ai, aj], b: [bi, bj], prev: null, curve: null, u: 0, speed: 0, wait: 0,
        cruise: { car: 11, truck: 8.5, bus: 8 }[type] * (0.85 + this.R() * 0.3), spin: 0, steer: 0,
        pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), len: sp.length, width: sp.width, circles: [] };
      this.segment(v);
      v.u = 4 + this.R() * (v.curve.getLength() - 12);
      this.place(v);
      const palette = PAINT[type];
      this.meshes[type].paint.setColorAt(idx, col.set(palette[Math.floor(this.R() * palette.length)]));
      this.vehicles.push(v);
    }
    for (const type of ['car', 'truck', 'bus']) this.meshes[type].paint.instanceColor.needsUpdate = true;

    // Live signal heads: one emissive sphere per traffic light.
    this.heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 10, 8), new THREE.MeshBasicMaterial(), signals.length);
    this.heads.frustumCulled = false;
    this.heads.setColorAt(0, col); // allocate instanceColor
    scene.add(this.heads);
    this.lastSig = '';
    this.updateSignals(true);
    this._m = new THREE.Matrix4(); this._w = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._r = new THREE.Matrix4();
  }

  valid(i, j) { return i >= 0 && j >= 0 && i <= N && j <= N; }

  // 'green' | 'amber' | 'red' for traffic travelling along axis at junction (i,j)
  light(i, j, axis) {
    const t = (this.t + this.phase[i][j]) % CYCLE;
    if (axis === 'z') return t < 7 ? 'green' : t < 9 ? 'amber' : 'red';
    return t < 9 ? 'red' : t < 16 ? 'green' : 'amber';
  }

  segment(v) {
    const A = node(...v.a), B = node(...v.b);
    const d = B.clone().sub(A).normalize(), l = left(d);
    const off = new THREE.Vector3(l.x * LANE, 0, l.z * LANE);
    v.curve = new THREE.LineCurve3(A.clone().addScaledVector(d, ROAD_HALF).add(off), B.clone().addScaledVector(d, -ROAD_HALF).add(off));
    v.onSeg = true; v.d = d; v.axis = d.x !== 0 ? 'x' : 'z';
  }

  turn(v) {
    const [bi, bj] = v.b, [ai, aj] = v.a;
    const opts = [];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = bi + di, nj = bj + dj;
      if (!this.valid(ni, nj) || (ni === ai && nj === aj)) continue;
      const straight = di === bi - ai && dj === bj - aj;
      opts.push({ n: [ni, nj], w: straight ? 2 : 1 });
    }
    let r = this.R() * opts.reduce((s, o) => s + o.w, 0), next = opts[0].n;
    for (const o of opts) { r -= o.w; if (r <= 0) { next = o.n; break; } }
    const B = node(bi, bj), d1 = v.d, d2 = node(...next).sub(B).normalize();
    const l1 = left(d1), l2 = left(d2);
    const p0 = B.clone().addScaledVector(d1, -ROAD_HALF).add(new THREE.Vector3(l1.x * LANE, 0, l1.z * LANE));
    const p2 = B.clone().addScaledVector(d2, ROAD_HALF).add(new THREE.Vector3(l2.x * LANE, 0, l2.z * LANE));
    const p1 = Math.abs(d1.dot(d2)) > 0.9 ? p0.clone().lerp(p2, 0.5) : B.clone().add(new THREE.Vector3((l1.x + l2.x) * LANE, 0, (l1.z + l2.z) * LANE));
    v.curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
    v.onSeg = false; v.a = v.b; v.b = next; v.d = d2;
    v.steer = Math.sign(d1.x * d2.z - d1.z * d2.x) * 0.45; // + = turning left
  }

  place(v) {
    const len = v.curve.getLength();
    const u = Math.min(1, Math.max(0, v.u / len));
    v.curve.getPointAt(u, v.pos);
    v.curve.getTangentAt(u, v.dir);
  }

  // Others: array of {pos, dir?, len} including the player.
  update(dt, player) {
    this.t += dt;
    const all = this.vehicles;
    for (const v of all) {
      const len = v.curve.getLength();
      let target = v.cruise;
      if (v.onSeg) {
        const rem = len - v.u, st = this.light(v.b[0], v.b[1], v.axis);
        if (st === 'red' || (st === 'amber' && rem > 7)) if (rem > 0.2) target = Math.min(target, Math.max(0, rem - 0.6) * 0.9);
      } else target = Math.min(target, 7);
      // keep distance from anything ahead in our path
      const look = v.onSeg ? 22 : 9, lat = v.onSeg ? 1.9 : 1.5;
      let ignore = v.wait > 5;
      for (const o of all) if (o !== v) target = this.follow(v, o.pos, o.len, target, look, lat, ignore);
      if (player) target = this.follow(v, player.pos, player.len, target, look, lat, false);
      v.wait = target < 0.5 && v.speed < 0.5 && !v.onSeg ? v.wait + dt : (v.speed > 1 ? 0 : v.wait + dt * 0.25);
      if (v.wait > 8) v.wait = 0;
      v.speed += Math.max(-9 * dt, Math.min(2.8 * dt, target - v.speed));
      v.u += v.speed * dt;
      if (v.u >= len) {
        v.u -= len;
        if (v.onSeg) this.turn(v); else { v.steer = 0; this.segment(v); }
      }
      this.place(v);
      v.spin += v.speed * dt / v.sp.wheelR;
      // collision circles for the player
      const n = Math.max(2, Math.round(v.len / 2.2));
      v.circles.length = 0;
      for (let k = 0; k < n; k++) {
        const s = (k / (n - 1) - 0.5) * (v.len - v.width);
        v.circles.push({ x: v.pos.x + v.dir.x * s, z: v.pos.z + v.dir.z * s, r: v.width / 2 + 0.05 });
      }
    }
    this.updateSignals(false);
  }

  follow(v, p, olen, target, look, lat, ignore) {
    const rx = p.x - v.pos.x, rz = p.z - v.pos.z;
    const ahead = rx * v.dir.x + rz * v.dir.z;
    if (ahead <= 0 || ahead > look) return target;
    const side = Math.abs(rx * v.dir.z - rz * v.dir.x);
    if (side > lat) return target;
    if (ignore && ahead > (v.len + olen) / 2 + 0.5) return target;
    const gap = ahead - (v.len + olen) / 2;
    return Math.min(target, Math.max(0, (gap - 2.2) * 1.1));
  }

  updateSignals(force) {
    const key = Math.floor(this.t * 2);
    if (!force && key === this.lastSig) return;
    this.lastSig = key;
    const m = new THREE.Matrix4(), c = new THREE.Color();
    this.signals.forEach((s, k) => {
      const st = this.light(s.i, s.j, s.axis), y = st === 'red' ? 4.74 : st === 'amber' ? 4.28 : 3.82;
      m.makeTranslation(s.x + Math.sin(s.rot) * 0.2, 0.18 + y, s.z + Math.cos(s.rot) * 0.2);
      this.heads.setMatrixAt(k, m);
      this.heads.setColorAt(k, c.set(st === 'red' ? 0xff2a1a : st === 'amber' ? 0xffb000 : 0x2bff6a));
    });
    this.heads.instanceMatrix.needsUpdate = true; this.heads.instanceColor.needsUpdate = true;
  }

  render() {
    const m = this._m, w = this._w, q = this._q, s = this._s;
    let wi = 0;
    for (const v of this.vehicles) {
      const h = Math.atan2(v.dir.x, v.dir.z);
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, h);
      m.compose(v.pos, q, s.set(1, 1, 1));
      const mm = this.meshes[v.type];
      mm.paint.setMatrixAt(v.idx, m); mm.trim.setMatrixAt(v.idx, m);
      const sp = v.sp;
      for (const [wx, wz] of sp.wheels) {
        const steer = wz === sp.steerAxle ? v.steer : 0;
        // wheel = vehicle * translate * steer(Y) * spin(X) * scale
        w.makeTranslation(wx, sp.wheelR, wz).multiply(this._r.makeRotationY(steer)).multiply(this._r.makeRotationX(v.spin))
          .multiply(this._r.makeScale(sp.wheelW, sp.wheelR, sp.wheelR)).premultiply(m);
        this.wheels.setMatrixAt(wi++, w);
      }
    }
    for (const t of ['car', 'truck', 'bus']) { this.meshes[t].paint.instanceMatrix.needsUpdate = true; this.meshes[t].trim.instanceMatrix.needsUpdate = true; }
    this.wheels.instanceMatrix.needsUpdate = true;
  }
}
