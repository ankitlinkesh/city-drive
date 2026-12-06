// AI traffic: cars, trucks and buses drive the road grid on the left (Indian rule),
// obey traffic lights and keep distance. All vehicles of a type share instanced meshes.
import * as THREE from '../lib/three.js';
import { N, LANES, ROAD_HALF, lineCoord, rng } from './world.js';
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
      const v = { type, idx, sp, a: [ai, aj], b: [bi, bj], prev: null, curve: null, u: 0, speed: 0,
        cruise: { car: 11, truck: 8.5, bus: 8 }[type] * (0.85 + this.R() * 0.3), spin: 0, steer: 0,
        pref: type === 'car' && this.R() < 0.6 ? 0 : 1, lane: 0,
        pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), len: sp.length, width: sp.width, circles: [] };
      v.lane = v.pref;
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

  // Lane 0 = inner, 1 = outer (kerb side). Left turns go kerb lane to kerb lane, right turns inner to inner.
  exitLane(v) { return v.kind === 'l' ? 1 : v.kind === 'r' ? 0 : v.lane; }
  laneOff(d, lane) { const l = left(d); return new THREE.Vector3(l.x * LANES[lane], 0, l.z * LANES[lane]); }

  segment(v) {
    const A = node(...v.a), B = node(...v.b);
    const d = B.clone().sub(A).normalize();
    v.onSeg = true; v.d = d; v.axis = d.x !== 0 ? 'x' : 'z'; v.jKey = null;
    // pick the next junction exit now, so lane choice and the junction check know where we are going
    const [bi, bj] = v.b, [ai, aj] = v.a, opts = [];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = bi + di, nj = bj + dj;
      if (!this.valid(ni, nj) || (ni === ai && nj === aj)) continue;
      opts.push({ n: [ni, nj], w: di === bi - ai && dj === bj - aj ? 2 : 1 });
    }
    let r = this.R() * opts.reduce((t, o) => t + o.w, 0);
    v.next = opts[0].n;
    for (const o of opts) { r -= o.w; if (r <= 0) { v.next = o.n; break; } }
    const d2 = node(...v.next).sub(B).normalize(), cross = d.x * d2.z - d.z * d2.x;
    v.kind = cross < -0.5 ? 'l' : cross > 0.5 ? 'r' : 's'; // left turns are the short kerb-side turn here
    const from = v.lane, to = v.kind === 'l' ? 1 : v.kind === 'r' ? 0 : v.pref;
    const p0 = A.clone().addScaledVector(d, ROAD_HALF).add(this.laneOff(d, from));
    const p3 = B.clone().addScaledVector(d, -ROAD_HALF).add(this.laneOff(d, to));
    v.curve = from === to ? new THREE.LineCurve3(p0, p3)
      : new THREE.CubicBezierCurve3(p0, p0.clone().addScaledVector(d, 15), p3.clone().addScaledVector(d, -15), p3); // lane change
    v.lc = from === to ? null : to === 1 ? 'l' : 'r'; // lane 1 is the kerb (left) side
    v.lane = to;
  }

  turn(v) {
    const [bi, bj] = v.b, next = v.next;
    const B = node(bi, bj), d1 = v.d, d2 = node(...next).sub(B).normalize();
    const out = this.exitLane(v), o1 = this.laneOff(d1, v.lane), o2 = this.laneOff(d2, out);
    const p0 = B.clone().addScaledVector(d1, -ROAD_HALF).add(o1);
    const p2 = B.clone().addScaledVector(d2, ROAD_HALF).add(o2);
    const p1 = Math.abs(d1.dot(d2)) > 0.9 ? p0.clone().lerp(p2, 0.5) : B.clone().add(o1).add(o2); // lane lines' intersection
    v.curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
    v.onSeg = false; v.jKey = bi + ',' + bj; v.d1 = d1;
    v.a = v.b; v.b = next; v.d = d2; v.lane = out;
    v.steer = v.kind === 'l' ? 0.45 : v.kind === 'r' ? -0.45 : 0; // wheel yaw: + = left
  }

  // Junction rules: enter only if no crossing path is inside, a right turn has a gap in oncoming
  // traffic, and the exit lane has room (never block the box).
  canEnter(v, player) {
    const [bi, bj] = v.b, key = bi + ',' + bj, d1 = v.d, B = node(bi, bj);
    const d2 = node(...v.next).sub(B).normalize(), out = this.exitLane(v);
    const E = B.clone().addScaledVector(d2, ROAD_HALF).add(this.laneOff(d2, out)); // start of my exit lane
    const inExit = (p) => { const x = p.x - E.x, z = p.z - E.z, along = x * d2.x + z * d2.z; return Math.abs(x * d2.z - z * d2.x) < 1.9 ? along : null; };
    let need = v.len + 2.5;
    for (const o of this.vehicles) {
      if (o === v || o.onSeg || o.jKey !== key) continue;
      const dot = o.d1.x * d1.x + o.d1.z * d1.z;
      if (dot < 0.9 && (dot > -0.9 || v.kind === 'r' || o.kind === 'r')) return false; // crossing paths
      if (o.b[0] === v.next[0] && o.b[1] === v.next[1] && o.lane === out) need += o.len + 2; // heading into my exit lane
    }
    for (const o of this.vehicles) {
      if (o === v || !o.onSeg) continue;
      if (o.a[0] === bi && o.a[1] === bj && o.b[0] === v.next[0] && o.b[1] === v.next[1]) {
        const along = inExit(o.pos);
        if (along !== null && along - o.len / 2 < need) return false; // exit lane backed up
      }
      if (v.kind === 'r' && o.b[0] === bi && o.b[1] === bj && o.d.x * d1.x + o.d.z * d1.z < -0.9) {
        const rem = o.curve.getLength() - o.u; // oncoming car about to cross my path
        if (rem < 18 && o.speed > 1 && this.light(bi, bj, o.axis) !== 'red') return false;
      }
    }
    if (player) {
      if (Math.abs(player.pos.x - B.x) < ROAD_HALF + 1 && Math.abs(player.pos.z - B.z) < ROAD_HALF + 1) return false; // player in the box
      const along = inExit(player.pos);
      if (along !== null && along > -2.5 && along < need) return false; // player blocking my exit
    }
    return true;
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
        // indicator: during a lane change, then from 35 m before a turning junction
        v.ind = v.lc && v.u < 26 ? v.lc : v.kind !== 's' && rem < 35 ? v.kind : null;
        const stop = st === 'red' || (st === 'amber' && rem > 7) || (rem < 12 && !this.canEnter(v, player));
        // stop line sits 3 m before the junction so long buses turning clear waiting cars; inside 1 m we are committed
        if (stop && rem > 1) target = Math.min(target, Math.max(0, rem - 3.2) * 0.9);
      } else { target = Math.min(target, 7); v.ind = v.kind !== 's' ? v.kind : null; }
      // merging: let anything alongside in the target lane go first, then slot in behind it
      if (v.onSeg && v.curve.isCubicBezierCurve3 && v.u < 28) for (const o of all) {
        if (o === v || !o.onSeg || o.lane !== v.lane || o.a[0] !== v.a[0] || o.a[1] !== v.a[1] || o.b[0] !== v.b[0] || o.b[1] !== v.b[1]) continue;
        const along = (o.pos.x - v.pos.x) * v.d.x + (o.pos.z - v.pos.z) * v.d.z;
        if (along > -(v.len + o.len) / 2 - 4 && along < (v.len + o.len) / 2 + 1) target = Math.min(target, Math.max(0, o.speed - 2));
      }
      // keep distance from anything ahead in our path
      const look = v.onSeg ? 22 : 9, lat = v.onSeg ? 1.9 : 1.5;
      for (const o of all) {
        if (o === v) continue;
        // inside a junction, cars queued at the other approaches are not in our way
        if (!v.onSeg && o.onSeg && (o.a[0] !== v.a[0] || o.a[1] !== v.a[1])) continue;
        target = this.follow(v, o.pos, o.len, target, look, lat);
      }
      if (player) target = this.follow(v, player.pos, player.len, target, look, lat);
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

  follow(v, p, olen, target, look, lat) {
    const rx = p.x - v.pos.x, rz = p.z - v.pos.z;
    const ahead = rx * v.dir.x + rz * v.dir.z;
    if (ahead <= 0 || ahead > look) return target;
    const side = Math.abs(rx * v.dir.z - rz * v.dir.x);
    if (side > lat) return target;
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
