// Player car: arcade physics with grip/drift, static + traffic collision, chase camera, keyboard + touch input.
import * as THREE from '../lib/three.js';
import { carSpec, wheelGeometry } from './models.js';
import { BOUND, groundY, lineCoord, LANE } from './world.js';


export class Input {
  constructor() {
    this.k = {};
    const map = { KeyW: 'gas', ArrowUp: 'gas', KeyS: 'brake', ArrowDown: 'brake', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'handbrake' };
    addEventListener('keydown', (e) => { if (map[e.code]) { this.k[map[e.code]] = true; e.preventDefault(); } if (!e.repeat) this.onKey?.(e.code); });
    addEventListener('keyup', (e) => { if (map[e.code]) this.k[map[e.code]] = false; });
    addEventListener('blur', () => { this.k = {}; });
    for (const b of document.querySelectorAll('.tbtn')) {
      const key = b.dataset.key;
      const on = (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); this.k[key] = true; b.classList.add('on'); };
      const off = (e) => { e.preventDefault(); this.k[key] = false; b.classList.remove('on'); };
      b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }
}

export class Player {
  constructor(scene) {
    const sp = carSpec();
    this.sp = sp;
    this.group = new THREE.Group();
    this.body = new THREE.Group();
    const paint = new THREE.Mesh(sp.paint, new THREE.MeshStandardMaterial({ color: 0xe23b2e, roughness: 0.3, metalness: 0.3 }));
    const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
    const trim = new THREE.Mesh(sp.trim, trimMat);
    // racing stripes so the player car reads at a glance
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.02, 4.32), new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.4 }));
    stripe.position.set(0, 0.96, 0); stripe.scale.set(1, 1, 1);
    const roofStripe = stripe.clone(); roofStripe.position.set(0, 1.53, -0.3); roofStripe.scale.set(1, 1, 0.44);
    for (const m of [paint, trim, stripe, roofStripe]) { m.castShadow = true; m.receiveShadow = true; this.body.add(m); }
    this.group.add(this.body);
    const wg = wheelGeometry();
    this.wheels = sp.wheels.map(([x, z]) => {
      const pivot = new THREE.Group(); pivot.position.set(x, sp.wheelR, z);
      const w = new THREE.Mesh(wg, trimMat); w.scale.set(sp.wheelW, sp.wheelR, sp.wheelR); w.castShadow = true;
      pivot.add(w); this.group.add(pivot); return { pivot, w, front: z > 0 };
    });
    scene.add(this.group);
    this.len = sp.length;
    this.pos = this.group.position;
    this.phys = new CarPhysics();
    this.reset();
  }

  reset() {
    // start on the left lane of a central road, heading +Z
    this.phys.reset(lineCoord(3) + LANE, lineCoord(2) + 20, 0);
    this.pos.set(this.phys.x, 0.02, this.phys.z);
    this.h = 0; this.speed = 0; this.pitch = 0; this.roll = 0; this.pv = 0; this.rv = 0; this.spin = 0;
  }

  // Collision impulse at contact arm (relative to centre) along normal n: bounces and spins the car.
  hit(nx, nz, armX, armZ, e = 0.2) {
    const p = this.phys;
    const vcx = p.vx + p.r * armZ, vcz = p.vz - p.r * armX, vn = vcx * nx + vcz * nz;
    if (vn >= 0) return;
    const rn = armZ * nx - armX * nz, j = -(1 + e) * vn / (1 / p.m + rn * rn / p.I);
    p.vx += j * nx / p.m; p.vz += j * nz / p.m; p.r += rn * j / p.I;
    // scrape: lose some tangential speed too
    const tx = -nz, tz = nx, vt = p.vx * tx + p.vz * tz;
    p.vx -= tx * vt * 0.15; p.vz -= tz * vt * 0.15;
  }

  update(dt, input, collision, traffic) {
    const p = this.phys;
    p.step(dt, input.k);
    const fx = Math.sin(p.h), fz = Math.cos(p.h);
    // static collision: two circles along the body
    for (const s of [1.25, -1.25]) {
      const c = { x: p.x + fx * s, z: p.z + fz * s };
      const n = collision.resolve(c, 0.95);
      if (!n) continue;
      p.x = c.x - fx * s; p.z = c.z - fz * s;
      const l = Math.hypot(n.x, n.z) || 1;
      this.hit(n.x / l, n.z / l, fx * s - n.x / l * 0.95, fz * s - n.z / l * 0.95);
    }
    // traffic: AI vehicles are immovable; push the player out and bounce
    for (const v of traffic.vehicles) {
      const dx0 = v.pos.x - p.x, dz0 = v.pos.z - p.z;
      if (dx0 * dx0 + dz0 * dz0 > 100) continue;
      for (const s of [1.25, -1.25]) for (const c of v.circles) {
        const px = p.x + fx * s, pz = p.z + fz * s, dx = px - c.x, dz = pz - c.z, d = Math.hypot(dx, dz), r = c.r + 0.95;
        if (d >= r || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d;
        p.x += nx * (r - d); p.z += nz * (r - d);
        // AI car moves: hit relative to its velocity
        p.vx -= v.dir.x * v.speed; p.vz -= v.dir.z * v.speed;
        this.hit(nx, nz, fx * s - nx * 0.95, fz * s - nz * 0.95, 0.3);
        p.vx += v.dir.x * v.speed; p.vz += v.dir.z * v.speed;
      }
    }
    if (Math.abs(p.x) > BOUND) { p.x = Math.sign(p.x) * BOUND; p.vx *= -0.3; }
    if (Math.abs(p.z) > BOUND) { p.z = Math.sign(p.z) * BOUND; p.vz *= -0.3; }

    this.h = p.h;
    this.speed = p.vx * fx + p.vz * fz;
    this.pos.x = p.x; this.pos.z = p.z;
    this.pos.y += (groundY(p.x, p.z) - this.pos.y) * Math.min(1, dt * 12);

    // suspension: springs chase pitch from braking/accel and roll from cornering
    const tp = THREE.MathUtils.clamp(-p.ax * 0.007, -0.06, 0.06), tr = THREE.MathUtils.clamp(p.ay * 0.009, -0.08, 0.08);
    this.pv += ((tp - this.pitch) * 120 - this.pv * 14) * dt; this.pitch += this.pv * dt;
    this.rv += ((tr - this.roll) * 120 - this.rv * 14) * dt; this.roll += this.rv * dt;
    this.group.rotation.y = p.h;
    this.body.rotation.set(this.pitch, 0, this.roll);
    this.spin += this.speed * dt / this.sp.wheelR;
    for (const w of this.wheels) { w.w.rotation.x = this.spin; w.pivot.rotation.y = w.front ? p.delta : 0; }
    this.dir = { x: fx, z: fz };
  }
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Two-axle car with tyre slip, weight transfer and yaw inertia, tuned "arcade-plus":
// grippy, slight understeer balance, handbrake drifts, settles straight when you let go.
// Units m, kg, s. Heading h: forward (sin h, cos h); +yaw turns left; left axis (cos h, -sin h).
export class CarPhysics {
  constructor() {
    this.m = 1200; this.I = 1700; this.a = 1.2; this.b = 1.5; this.cgH = 0.45; this.mu = 1.25;
    this.reset(0, 0, 0);
  }
  reset(x, z, h) {
    this.x = x; this.z = z; this.h = h; this.vx = 0; this.vz = 0; this.r = 0;
    this.steer = 0; this.delta = 0; this.ax = 0; this.ay = 0; this.slipR = 0;
  }
  step(dt, k) {
    const steerIn = (k.left ? 1 : 0) - (k.right ? 1 : 0);
    const rate = !steerIn ? 5 : steerIn * this.steer < 0 ? 8 : 3.2; // centre and counter-steer faster than turn-in
    this.steer += clamp(steerIn - this.steer, -rate * dt, rate * dt);
    const n = Math.max(1, Math.ceil(dt / 0.008)); // tyre forces are stiff: substep at <= 8 ms
    for (let i = 0; i < n; i++) this.sub(dt / n, k);
  }
  sub(dt, k) {
    const { m, I, a, b } = this, L = a + b, g = 9.81;
    const fx = Math.sin(this.h), fz = Math.cos(this.h), lx = fz, lz = -fx;
    let vF = this.vx * fx + this.vz * fz, vL = this.vx * lx + this.vz * lz;
    const speed = Math.abs(vF), dir = vF >= 0 ? 1 : -1;
    const d = this.delta = this.steer * 0.55 / (1 + speed / 7); // less lock at speed keeps the front near peak grip

    // longitudinal: power-limited engine (rear drive), brakes, drag
    let drive = 0, brake = 0;
    if (k.gas) { if (vF < -0.5) brake = 11; else drive = Math.min(m * 8, 110000 / Math.max(vF, 1)); }
    if (k.brake) { if (vF > 0.5) brake = 11; else if (vF > -8) drive = -m * 5; }
    if (k.handbrake) brake = Math.max(brake, 3.5);
    let Fx = drive - 3.0 * vF * Math.abs(vF) - 40 * vF;
    if (!k.gas && !k.brake) Fx -= dir * Math.min(450, speed * 600); // engine braking

    // weight transfer from last step's longitudinal accel
    const wt = clamp(m * this.ax * this.cgH / L, -0.35 * m * g, 0.35 * m * g);
    const Fzf = m * g * b / L - wt, Fzr = m * g * a / L + wt;

    // slip angles and lateral tyre forces (simplified Pacejka: peak ~7 deg, gentle fall-off)
    const vs = Math.max(speed, 3);
    const af = Math.atan((vL + this.r * a) / vs) - d * dir, ar = Math.atan((vL - this.r * b) / vs);
    const curve = (s, c) => Math.sin(c * Math.atan(17 * s));
    const muR = this.mu * (k.handbrake ? 0.6 : 1.15);   // rear bias = stable; handbrake breaks rear loose
    const Fyf = -this.mu * Fzf * curve(af, 1.4);           // front falls off past peak: overcooked = understeer
    let Fyr = -muR * Fzr * curve(ar, k.handbrake ? 1.4 : 1); // rear only saturates unless handbraking
    const use = Math.min(0.9, Math.abs(drive) / (muR * Fzr * 1.3)); // traction circle: throttle costs rear grip
    Fyr *= Math.sqrt(1 - use * use);

    const FxT = Fx - Fyf * Math.sin(d), FyT = Fyf * Math.cos(d) + Fyr;
    let torque = a * Fyf * Math.cos(d) - b * Fyr;
    torque += I * (k.handbrake ? 1.4 : 3) * ar;             // arcade assist: catch rear slides (less while drifting)
    if (!k.handbrake && !steerIn(k)) torque -= this.r * I * 1.5; // settle straight when steering is released

    const aF = FxT / m, aL = FyT / m;
    this.vx += (fx * aF + lx * aL) * dt; this.vz += (fz * aF + lz * aL) * dt;
    this.r += torque / I * dt;

    // brakes: slow forward speed toward 0 without reversing it
    vF = this.vx * fx + this.vz * fz; vL = this.vx * lx + this.vz * lz;
    if (brake) vF = Math.sign(vF) * Math.max(0, Math.abs(vF) - brake * dt);

    // crawling: tyre model is meaningless near 0, blend to pure rolling (kinematic) motion
    const kb = clamp((speed - 1) / 4, 0, 1);
    const rKin = vF / L * Math.tan(d);
    this.r = rKin + (this.r - rKin) * kb;
    vL *= kb + (1 - kb) * Math.exp(-12 * dt);
    this.vx = fx * vF + lx * vL; this.vz = fz * vF + lz * vL;

    this.h += this.r * dt;
    this.x += this.vx * dt; this.z += this.vz * dt;
    this.ax = aF; this.ay = vF * this.r; this.slipR = ar;
  }
}
const steerIn = (k) => (k.left ? 1 : 0) - (k.right ? 1 : 0);

export class ChaseCam {
  constructor(camera) { this.cam = camera; this.mode = 0; this.look = new THREE.Vector3(); this.first = true; this.yaw = 0; this.blend = 1; }
  // take over from wherever the camera is now, easing in over ~1.6 s (used after the intro flight)
  takeOver(look, h) { this.first = false; this.look.copy(look); this.yaw = h; this.blend = 0; }
  next() { this.mode = (this.mode + 1) % 3; this.first = true; }
  update(dt, p) {
    const cam = this.cam;
    this.blend = Math.min(1, this.blend + dt / 1.6);
    const ease = 0.08 + 0.92 * this.blend * this.blend;
    // follow the car heading, smoothed (yaw lag gives a sense of speed in turns)
    let d = p.h - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * (this.mode === 2 ? 20 : 4.5));
    if (this.first) this.yaw = p.h;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const [dist, height, ahead] = [[8.2, 3.2, 4], [14, 6.5, 3], [-0.2, 1.25, 12]][this.mode];
    const target = new THREE.Vector3(p.pos.x - fx * dist, p.pos.y + height, p.pos.z - fz * dist);
    const lookAt = new THREE.Vector3(p.pos.x + fx * ahead, p.pos.y + (this.mode === 2 ? 1.1 : 1.3), p.pos.z + fz * ahead);
    if (this.first) { cam.position.copy(target); this.look.copy(lookAt); this.first = false; }
    const a = this.mode === 2 ? 1 : 1 - Math.exp(-dt * 7 * ease);
    cam.position.lerp(target, a); this.look.lerp(lookAt, this.mode === 2 ? 1 : 1 - Math.exp(-dt * 10 * ease));
    cam.lookAt(this.look);
    const fov = 62 + Math.min(14, Math.abs(p.speed) * 0.45);
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix(); }
  }
}
