// Player car: arcade physics with grip/drift, static + traffic collision, chase camera, keyboard + touch input.
import * as THREE from '../lib/three.js';
import { carSpec, wheelGeometry } from './models.js';
import { BOUND, groundY, lineCoord, LANE } from './world.js';

const MAX = 30, REV = -8, ENGINE = 10, BRAKE = 18, WHEELBASE = 2.72;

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
    this.reset();
  }

  reset() {
    // start on the left lane of a central road, heading +Z
    this.pos.set(lineCoord(3) + LANE, 0.02, lineCoord(2) + 12);
    this.h = 0; this.vel = new THREE.Vector2(); this.speed = 0; this.steer = 0; this.pitch = 0; this.roll = 0; this.spin = 0;
  }

  update(dt, input, collision, traffic) {
    const k = input.k;
    const fx = Math.sin(this.h), fz = Math.cos(this.h);   // forward
    const rx = -fz, rz = fx;                               // right
    let vF = this.vel.x * fx + this.vel.y * fz, vS = this.vel.x * rx + this.vel.y * rz;
    const prevF = vF;

    if (k.gas) vF += (vF < 0 ? BRAKE : ENGINE * (1 - Math.max(0, vF) / MAX)) * dt;
    if (k.brake) vF -= (vF > 0.3 ? BRAKE : 6) * dt;
    if (vF < REV) vF = REV;
    if (!k.gas && !k.brake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), (0.8 + 0.06 * Math.abs(vF)) * dt);
    if (k.handbrake) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 7 * dt);

    const steerIn = (k.left ? 1 : 0) - (k.right ? 1 : 0);
    this.steer += (steerIn - this.steer) * Math.min(1, dt * (steerIn ? 5 : 8));
    const angle = this.steer * 0.6 / (1 + Math.abs(vF) / 14);
    let yaw = vF / WHEELBASE * Math.tan(angle) * (k.handbrake ? 1.45 : 1);
    this.h += yaw * dt;

    vS *= Math.exp(-(k.handbrake ? 1.6 : 11) * dt);   // tyre grip kills sideways slide
    if (k.handbrake) vS += -yaw * Math.abs(vF) * 0.22 * dt * 4;

    const nfx = Math.sin(this.h), nfz = Math.cos(this.h);
    this.vel.set(nfx * vF + (-nfz) * vS, nfz * vF + nfx * vS);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.y * dt;

    // static collision: two circles along the body
    let hitN = null;
    for (const s of [1.25, -1.25]) {
      const c = { x: this.pos.x + nfx * s, z: this.pos.z + nfz * s };
      const n = collision.resolve(c, 0.95);
      if (n) { this.pos.x = c.x - nfx * s; this.pos.z = c.z - nfz * s; hitN = n; }
    }
    // traffic: push the player out of AI vehicles' circles
    for (const v of traffic.vehicles) {
      const dx0 = v.pos.x - this.pos.x, dz0 = v.pos.z - this.pos.z;
      if (dx0 * dx0 + dz0 * dz0 > 100) continue;
      for (const s of [1.25, -1.25]) for (const c of v.circles) {
        const px = this.pos.x + nfx * s, pz = this.pos.z + nfz * s, dx = px - c.x, dz = pz - c.z, d = Math.hypot(dx, dz), r = c.r + 0.95;
        if (d < r && d > 1e-4) { this.pos.x += dx / d * (r - d); this.pos.z += dz / d * (r - d); hitN = { x: dx, z: dz }; }
      }
    }
    if (hitN) {
      const l = Math.hypot(hitN.x, hitN.z) || 1, nx = hitN.x / l, nz = hitN.z / l, into = this.vel.x * nx + this.vel.y * nz;
      if (into < 0) { this.vel.x -= nx * into * 1.25; this.vel.y -= nz * into * 1.25; }
      this.vel.multiplyScalar(0.985);
    }
    for (const ax of ['x', 'z']) if (Math.abs(this.pos[ax]) > BOUND) { this.pos[ax] = Math.sign(this.pos[ax]) * BOUND; this.vel[ax === 'x' ? 'x' : 'y'] *= -0.3; }

    this.speed = this.vel.x * nfx + this.vel.y * nfz;
    this.pos.y += (groundY(this.pos.x, this.pos.z) - this.pos.y) * Math.min(1, dt * 12);

    // body motion
    const accel = (this.speed - prevF) / Math.max(dt, 1e-3);
    this.pitch += (THREE.MathUtils.clamp(-accel * 0.006, -0.05, 0.05) - this.pitch) * Math.min(1, dt * 6);
    this.roll += (THREE.MathUtils.clamp(yaw * this.speed * 0.006, -0.07, 0.07) - this.roll) * Math.min(1, dt * 6);
    this.group.rotation.y = this.h;
    this.body.rotation.set(this.pitch, 0, this.roll);
    this.spin += this.speed * dt / this.sp.wheelR;
    for (const w of this.wheels) { w.w.rotation.x = this.spin; w.pivot.rotation.y = w.front ? angle : 0; }
    this.dir = { x: nfx, z: nfz };
  }
}

export class ChaseCam {
  constructor(camera) { this.cam = camera; this.mode = 0; this.look = new THREE.Vector3(); this.first = true; this.yaw = 0; }
  next() { this.mode = (this.mode + 1) % 3; this.first = true; }
  update(dt, p) {
    const cam = this.cam;
    // follow the car heading, smoothed (yaw lag gives a sense of speed in turns)
    let d = p.h - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * (this.mode === 2 ? 20 : 4.5));
    if (this.first) this.yaw = p.h;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const [dist, height, ahead] = [[8.2, 3.2, 4], [14, 6.5, 3], [-0.2, 1.25, 12]][this.mode];
    const target = new THREE.Vector3(p.pos.x - fx * dist, p.pos.y + height, p.pos.z - fz * dist);
    const lookAt = new THREE.Vector3(p.pos.x + fx * ahead, p.pos.y + (this.mode === 2 ? 1.1 : 1.3), p.pos.z + fz * ahead);
    if (this.first) { cam.position.copy(target); this.look.copy(lookAt); this.first = false; }
    const a = this.mode === 2 ? 1 : 1 - Math.exp(-dt * 7);
    cam.position.lerp(target, a); this.look.lerp(lookAt, this.mode === 2 ? 1 : 1 - Math.exp(-dt * 10));
    cam.lookAt(this.look);
    const fov = 62 + Math.min(14, Math.abs(p.speed) * 0.45);
    if (Math.abs(cam.fov - fov) > 0.05) { cam.fov += (fov - cam.fov) * Math.min(1, dt * 3); cam.updateProjectionMatrix(); }
  }
}
