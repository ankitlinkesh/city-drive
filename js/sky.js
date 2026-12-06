// Day / night: sky gradient, sun and moon discs, stars, light rig, plus night-only lights
// (street lamp glows and ground pools, vehicle head and tail lights). Switched manually only.
import * as THREE from '../lib/three.js';
import { KERB, rng } from './world.js';

// Sky dome colours by elevation; below and at the horizon it is exactly the fog colour, so the
// fogged ground blends into the sky with no seam from any camera angle.
function domeColors(geo, fog, horizon, zenith) {
  const p = geo.attributes.position, out = new Float32Array(p.count * 3), c = new THREE.Color();
  const F = new THREE.Color(fog), H = new THREE.Color(horizon), Z = new THREE.Color(zenith);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y <= 0) c.copy(F); else if (y < 0.05) c.lerpColors(F, H, y / 0.05); else c.lerpColors(H, Z, Math.min(1, Math.pow((y - 0.05) / 0.6, 0.8)));
    out.set([c.r, c.g, c.b], i * 3);
  }
  return new THREE.BufferAttribute(out, 3);
}
function radial(size, stops) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, col] of stops) grd.addColorStop(at, col);
  g.fillStyle = grd; g.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}
function moonTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), R = rng(5);
  g.fillStyle = '#e9edf4'; g.beginPath(); g.arc(64, 64, 63, 0, Math.PI * 2); g.fill();
  for (let i = 0; i < 14; i++) { // soft maria / craters
    g.fillStyle = `rgba(150,158,172,${0.18 + R() * 0.25})`;
    g.beginPath(); g.arc(20 + R() * 88, 20 + R() * 88, 4 + R() * 14, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const skyMat = (o) => new THREE.MeshBasicMaterial({ fog: false, depthWrite: false, transparent: true, ...o });
const addMat = (o) => ({ fog: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending, ...o });

const DAY = {
  horizon: 0x93bce3, zenith: 0x3c78bd, fog: 0xc4d8ea, exposure: 1.05,
  hemi: [0xdfefff, 0x6b7a52, 1.35], light: [0xfff1dc, 2.6], dir: new THREE.Vector3(70, 45, 40),
};
const NIGHT = {
  horizon: 0x111a2c, zenith: 0x02040a, fog: 0x161d2b, exposure: 1.0,
  hemi: [0x6f84b3, 0x14141a, 0.5], light: [0xb8c8ff, 0.6], dir: new THREE.Vector3(-60, 55, -45),
};

export class Sky {
  constructor(scene, light, hemi) {
    Object.assign(this, { scene, light, hemi, night: false });
    this.lightOffset = new THREE.Vector3();
    this.group = new THREE.Group(); // follows the camera so everything sits "at infinity"
    scene.add(this.group);
    const dg = new THREE.SphereGeometry(1, 32, 20);
    this.domeDay = domeColors(dg, DAY.fog, DAY.horizon, DAY.zenith); this.domeNight = domeColors(dg, NIGHT.fog, NIGHT.horizon, NIGHT.zenith);
    dg.setAttribute('color', this.domeDay);
    this.dome = new THREE.Mesh(dg, skyMat({ vertexColors: true, side: THREE.BackSide, transparent: false }));
    this.dome.renderOrder = -2; this.group.add(this.dome);
    const disc = new THREE.CircleGeometry(1, 40);
    this.sun = new THREE.Group();
    this.sun.add(new THREE.Mesh(disc, skyMat({ color: 0xfff7e0 })));
    const sunHalo = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), skyMat({ map: radial(128, [[0, 'rgba(255,240,200,0.55)'], [0.25, 'rgba(255,230,180,0.18)'], [1, 'rgba(255,230,180,0)']]), blending: THREE.AdditiveBlending }));
    sunHalo.position.z = -0.01; this.sun.add(sunHalo);
    this.moon = new THREE.Group();
    this.moon.add(new THREE.Mesh(disc, skyMat({ map: moonTexture() })));
    const moonHalo = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), skyMat({ map: radial(128, [[0, 'rgba(190,205,240,0.35)'], [0.3, 'rgba(160,180,230,0.08)'], [1, 'rgba(160,180,230,0)']]), blending: THREE.AdditiveBlending }));
    moonHalo.position.z = -0.01; this.moon.add(moonHalo);
    // stars: random points on the upper sky, varied brightness
    const R = rng(11), n = 1800, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = R() * 2 * Math.PI, y = 0.04 + Math.pow(R(), 0.8) * 0.96, r = Math.sqrt(1 - y * y), b = 0.35 + R() * 0.65;
      pos.set([Math.cos(u) * r, y, Math.sin(u) * r], i * 3); col.set([b, b, b * (0.9 + R() * 0.15)], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, transparent: true }));
    this.group.add(this.sun, this.moon, this.stars);
    for (const o of [this.sun, this.moon, this.stars]) o.renderOrder = -1;
  }

  setNight(night, renderer) {
    this.night = night;
    const P = night ? NIGHT : DAY;
    this.dome.geometry.setAttribute('color', night ? this.domeNight : this.domeDay);
    this.scene.background = new THREE.Color(P.fog);
    this.scene.fog.color.set(P.fog);
    this.hemi.color.set(P.hemi[0]); this.hemi.groundColor.set(P.hemi[1]); this.hemi.intensity = P.hemi[2];
    this.light.color.set(P.light[0]); this.light.intensity = P.light[1];
    this.lightOffset.copy(P.dir);
    renderer.toneMappingExposure = P.exposure;
    this.sun.visible = !night; this.moon.visible = night; this.stars.visible = night;
  }

  update(camera) {
    // discs sit lower than the light itself so they show in the chase view (shadows keep the real angle)
    const R = camera.far * 0.8, dir = this.lightOffset.clone().setY(this.lightOffset.y * 0.4).normalize();
    this.group.position.copy(camera.position);
    for (const [o, size] of [[this.sun, 0.03], [this.moon, 0.026]]) {
      o.position.copy(dir).multiplyScalar(R); o.scale.setScalar(R * size);
      o.lookAt(camera.position);
    }
    this.stars.scale.setScalar(R * 0.95);
    this.dome.scale.setScalar(camera.far * 0.97);
  }
}

// Night-only lights. All fake (sprites and additive decals): hundreds of real lights would sink phones.
export class NightLights {
  constructor(scene, lamps, maxVehicles) {
    this.group = new THREE.Group(); this.group.visible = false; scene.add(this.group);
    const glow = radial(64, [[0, 'rgba(255,255,255,1)'], [0.2, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]);
    const pool = radial(128, [[0, 'rgba(255,255,255,0.5)'], [0.45, 'rgba(255,255,255,0.2)'], [1, 'rgba(255,255,255,0)']]);
    // warm pools of light on the ground under every lamp
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ ...addMat({ map: pool, color: 0xffb060 }),
      polygonOffset: true, polygonOffsetFactor: -4 }), lamps.length);
    const m = new THREE.Matrix4();
    lamps.forEach((l, i) => pools.setMatrixAt(i, m.compose(new THREE.Vector3(l.x, KERB + 0.04, l.z), new THREE.Quaternion(), new THREE.Vector3(13, 1, 13))));
    pools.computeBoundingSphere();
    // halos around the lamp heads
    const pts = (arr, o) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const p = new THREE.Points(g, new THREE.PointsMaterial(addMat({ map: glow, ...o }))); p.frustumCulled = false; return p;
    };
    const heads = new Float32Array(lamps.length * 3);
    lamps.forEach((l, i) => heads.set([l.x, l.y, l.z], i * 3));
    this.head = pts(new Float32Array((maxVehicles + 1) * 6), { size: 1.4, color: 0xfff2d2 });
    this.tail = pts(new Float32Array((maxVehicles + 1) * 6), { size: 0.9, color: 0xff2a14 });
    this.group.add(pools, pts(heads, { size: 1.0, color: 0xffb35c, opacity: 0.85 }), this.head, this.tail);
    // turn indicators: day and night, so outside the night-only group
    this.ind = pts(new Float32Array(maxVehicles * 6), { size: 0.75, color: 0xffa31a, blending: THREE.NormalBlending });
    scene.add(this.ind);
  }

  // vehicle lights: spec.lights.{head,tail} are local [x(left), y, z(forward)] positions
  update(traffic, player, time) {
    const I = this.ind.geometry.attributes.position, blink = time % 0.7 < 0.38;
    let h = 0, t = 0, k = 0;
    const H = this.head.geometry.attributes.position, T = this.tail.geometry.attributes.position;
    const put = (attr, i, pos, dir, [x, y, z], push) => {
      const zz = z + push * Math.sign(z);
      attr.setXYZ(i, pos.x + dir.z * x + dir.x * zz, pos.y + y, pos.z - dir.x * x + dir.z * zz);
    };
    const one = (pos, dir, L) => {
      for (const p of L.head) put(H, h++, pos, dir, p, 0.12);
      for (const p of L.tail) put(T, t++, pos, dir, p, 0.08);
    };
    if (blink) for (const v of traffic.vehicles) if (v.ind) {
      const side = v.ind === 'l' ? 1 : -1, L = v.sp.lights; // local +x is the left side
      for (const [x, y, z] of [L.head[0], L.tail[0]]) put(I, k++, v.pos, v.dir, [side * (Math.abs(x) + 0.18), y, z], 0.1);
    }
    I.needsUpdate = true; this.ind.geometry.setDrawRange(0, k);
    if (!this.group.visible) return;
    for (const v of traffic.vehicles) one(v.pos, v.dir, v.sp.lights);
    one(player.pos, player.dir || { x: Math.sin(player.h), z: Math.cos(player.h) }, player.sp.lights);
    H.needsUpdate = T.needsUpdate = true;
    this.head.geometry.setDrawRange(0, h); this.tail.geometry.setDrawRange(0, t);
  }
}
