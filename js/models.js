// Procedural mid-poly models: vehicles, people, trees. Everything is merged into a few
// vertex-coloured geometries so whole fleets render as a handful of instanced draw calls.
import * as THREE from '../lib/three.js';
import { mergeGeometries, RoundedBoxGeometry } from '../lib/three.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _c = new THREE.Color();

// Collects parts as non-indexed geometry with position/normal/color, then merges.
export class Builder {
  constructor() { this.parts = []; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    _m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(_m);
    _c.set(color);
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.parts.push(g);
    return this;
  }
  box(w, h, d, color, x, y, z, rx, ry, rz) { return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz); }
  rbox(w, h, d, r, color, x, y, z, rx, ry, rz) { return this.add(new RoundedBoxGeometry(w, h, d, 3, r), color, x, y, z, rx, ry, rz); }
  build() { const g = mergeGeometries(this.parts); g.computeBoundingSphere(); return g; }
}

const GLASS = 0x1c2530, DARK = 0x262626, BLACK = 0x141414, HEAD = 0xfff2cf, TAIL = 0xc81e1e, CHROME = 0xb8b8b8, WHITE = 0xffffff;

// Unit wheel: radius 1, width 1, axle along X. Scale per vehicle in the instance matrix.
export function wheelGeometry() {
  const b = new Builder();
  const cyl = (r, h, seg) => new THREE.CylinderGeometry(r, r, h, seg);
  b.add(cyl(1, 1, 22), 0x1d1d1d, 0, 0, 0, 0, 0, Math.PI / 2);
  b.add(new THREE.TorusGeometry(0.86, 0.14, 6, 22), 0x262626, 0.5, 0, 0, 0, Math.PI / 2, 0);
  b.add(new THREE.TorusGeometry(0.86, 0.14, 6, 22), 0x262626, -0.5, 0, 0, 0, Math.PI / 2, 0);
  b.add(cyl(0.6, 1.04, 16), CHROME, 0, 0, 0, 0, 0, Math.PI / 2);
  b.add(cyl(0.22, 1.1, 10), 0x6f6f6f, 0, 0, 0, 0, 0, Math.PI / 2);
  for (let i = 0; i < 5; i++) b.box(1.08, 0.12, 0.62, 0x9a9a9a, 0, 0, 0, i * Math.PI / 5, 0, 0);
  return b.build();
}

// Each vehicle spec: paint (white, tinted per instance), trim (fixed colours), wheels, collision radius info.
// Forward is +Z, origin at ground centre. Left (kerb side for left-hand traffic) is +X.
export function carSpec() {
  const p = new Builder(), t = new Builder();
  p.rbox(1.8, 0.62, 4.3, 0.18, WHITE, 0, 0.64, 0);                // lower body
  p.rbox(1.7, 0.22, 1.25, 0.1, WHITE, 0, 0.98, 1.35, -0.08, 0, 0); // bonnet bulge
  p.rbox(1.58, 0.1, 1.9, 0.05, WHITE, 0, 1.47, -0.3);             // roof
  for (const s of [-1, 1]) {
    p.box(0.07, 0.56, 0.08, WHITE, s * 0.76, 1.2, 0.74, -0.55, 0, 0);   // A pillar
    p.box(0.07, 0.5, 0.1, WHITE, s * 0.79, 1.2, -0.3);                  // B pillar
    p.box(0.07, 0.56, 0.08, WHITE, s * 0.76, 1.2, -1.3, 0.5, 0, 0);     // C pillar
    p.box(0.2, 0.1, 0.12, WHITE, s * 0.95, 1.06, 0.66);                 // mirror
  }
  t.rbox(1.56, 0.5, 2.15, 0.14, GLASS, 0, 1.19, -0.3);            // glasshouse
  t.rbox(1.86, 0.22, 0.3, 0.09, DARK, 0, 0.42, 2.08);             // bumpers
  t.rbox(1.86, 0.22, 0.3, 0.09, DARK, 0, 0.42, -2.08);
  t.box(0.86, 0.16, 0.05, BLACK, 0, 0.64, 2.15);                  // grille
  t.box(0.1, 0.12, 0.08, BLACK, 0.6, 0.92, 2.0);
  for (const s of [-1, 1]) {
    t.box(0.34, 0.13, 0.06, HEAD, s * 0.62, 0.74, 2.14);
    t.box(0.38, 0.13, 0.06, TAIL, s * 0.58, 0.76, -2.15);
    for (const z of [1.36, -1.36]) t.add(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 18), BLACK, s * 0.905, 0.36, z, 0, 0, Math.PI / 2);
    t.box(0.02, 0.04, 0.9, BLACK, s * 0.905, 0.72, 0.35);               // door handles line
  }
  t.box(0.5, 0.14, 0.03, 0xeeeeee, 0, 0.55, -2.24);                // plate
  return { paint: p.build(), trim: t.build(), wheelR: 0.34, wheelW: 0.24,
    wheels: [[0.8, 1.36], [-0.8, 1.36], [0.8, -1.36], [-0.8, -1.36]], length: 4.3, width: 1.8, steerAxle: 1.36,
    lights: { head: [[0.62, 0.74, 2.15], [-0.62, 0.74, 2.15]], tail: [[0.58, 0.76, -2.16], [-0.58, 0.76, -2.16]] } };
}

export function truckSpec() {
  const p = new Builder(), t = new Builder();
  p.rbox(2.3, 1.75, 2.0, 0.16, WHITE, 0, 1.8, 2.55);              // cab
  p.rbox(2.1, 0.4, 1.4, 0.12, WHITE, 0, 2.85, 2.3);              // roof fairing
  for (const s of [-1, 1]) {
    p.rbox(0.5, 0.18, 0.9, 0.06, WHITE, s * 1.0, 1.08, 2.6);     // front fenders
    t.box(0.04, 0.6, 0.85, GLASS, s * 1.15, 2.2, 2.85);           // side windows
    t.box(0.08, 0.32, 0.08, DARK, s * 1.28, 2.2, 3.45);           // mirror
    t.box(0.04, 0.2, 4.6, 0x3a3a3a, s * 1.235, 1.2, -1.1);        // side guard
    t.box(0.3, 0.14, 0.06, HEAD, s * 0.85, 1.05, 3.57);
    t.box(0.3, 0.14, 0.06, TAIL, s * 0.95, 1.05, -3.62);
  }
  t.box(1.95, 0.72, 0.05, GLASS, 0, 2.2, 3.56);                    // windscreen
  t.box(1.4, 0.55, 0.05, BLACK, 0, 1.38, 3.56);                    // grille
  for (let i = 0; i < 5; i++) t.box(1.3, 0.04, 0.06, 0x555555, 0, 1.18 + i * 0.1, 3.58);
  t.rbox(2.36, 0.3, 0.3, 0.08, DARK, 0, 0.82, 3.55);               // bumper
  t.box(1.8, 0.32, 7.0, 0x2c2c2c, 0, 0.8, -0.1);                   // chassis
  t.rbox(2.46, 2.7, 5.1, 0.07, 0xe9e7e1, 0, 2.43, -1.05);           // cargo box
  t.box(2.47, 0.3, 5.12, 0x4a4a4a, 0, 1.2, -1.05);                  // cargo floor rail
  for (let i = 0; i < 6; i++) t.box(2.48, 0.04, 0.04, 0xc8c6c0, 0, 1.5 + i * 0.42, -3.61);
  t.box(0.04, 2.4, 0.04, 0x8a8a8a, 0, 2.5, -3.61);
  return { paint: p.build(), trim: t.build(), wheelR: 0.5, wheelW: 0.34,
    wheels: [[1.02, 2.55], [-1.02, 2.55], [1.02, -1.55], [-1.02, -1.55], [1.02, -2.65], [-1.02, -2.65]], length: 7.3, width: 2.46, steerAxle: 2.55,
    lights: { head: [[0.85, 1.05, 3.58], [-0.85, 1.05, 3.58]], tail: [[0.95, 1.05, -3.63], [-0.95, 1.05, -3.63]] } };
}

export function busSpec() {
  const p = new Builder(), t = new Builder();
  p.rbox(2.5, 2.6, 10.5, 0.22, WHITE, 0, 1.68, 0);                 // body
  t.rbox(2.3, 0.18, 9.4, 0.08, 0xf1f1ee, 0, 3.02, 0);               // roof unit
  t.rbox(1.6, 0.3, 2.2, 0.1, 0xdadad6, 0, 3.2, -2.5);               // AC pod
  for (const s of [-1, 1]) {
    t.box(0.04, 1.0, 8.4, GLASS, s * 1.255, 2.18, -0.45);           // window band
    for (let i = 0; i < 7; i++) t.box(0.05, 1.0, 0.08, 0x3a3a3a, s * 1.26, 2.18, -4.4 + i * 1.32);
    t.box(0.04, 0.12, 10.0, 0xdddddd, s * 1.255, 1.3, 0);           // trim line
    t.box(0.42, 0.16, 0.06, HEAD, s * 0.85, 0.85, 5.26);
    t.box(0.3, 0.3, 0.06, TAIL, s * 0.95, 1.0, -5.26);
    t.box(0.1, 0.5, 0.1, DARK, s * 1.35, 2.5, 5.0);                 // mirror
    for (const z of [3.4, -3.0]) t.add(new THREE.CylinderGeometry(0.62, 0.62, 0.03, 18), BLACK, s * 1.257, 0.5, z, 0, 0, Math.PI / 2);
  }
  // doors on kerb (+X) side
  t.box(0.05, 2.2, 1.1, 0x2a333d, 1.26, 1.45, 4.3);
  t.box(0.05, 2.2, 1.1, 0x2a333d, 1.26, 1.45, -0.6);
  t.box(2.25, 1.4, 0.05, GLASS, 0, 2.05, 5.255);                    // windscreen
  t.box(1.7, 0.26, 0.06, 0xffb100, 0, 2.86, 5.26);                  // destination sign
  t.box(2.0, 0.8, 0.05, GLASS, 0, 2.3, -5.255);                     // rear window
  t.rbox(2.56, 0.32, 0.3, 0.09, DARK, 0, 0.55, 5.2);
  t.rbox(2.56, 0.32, 0.3, 0.09, DARK, 0, 0.55, -5.2);
  return { paint: p.build(), trim: t.build(), wheelR: 0.5, wheelW: 0.32,
    wheels: [[1.08, 3.4], [-1.08, 3.4], [1.08, -3.0], [-1.08, -3.0]], length: 10.5, width: 2.5, steerAxle: 3.4,
    lights: { head: [[0.85, 0.85, 5.27], [-0.85, 0.85, 5.27]], tail: [[0.95, 1.0, -5.27], [-0.95, 1.0, -5.27]] } };
}

// People: separate unit parts, each instanced. Vertex colour white = tinted by instance colour.
export function personParts() {
  const torso = new Builder()
    .add(new THREE.CapsuleGeometry(0.19, 0.36, 4, 12), WHITE, 0, 1.2, 0, 0, 0, 0, 1, 1, 0.62)
    .add(new THREE.CylinderGeometry(0.17, 0.15, 0.12, 12), 0x3a3a3a, 0, 0.9, 0, 0, 0, 0, 1, 1, 0.7) // belt
    .build();
  const head = new Builder()
    .add(new THREE.SphereGeometry(0.12, 14, 10), WHITE, 0, 1.72, 0, 0, 0, 0, 0.92, 1.05, 1)
    .add(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 8), WHITE, 0, 1.6, 0)
    .add(new THREE.SphereGeometry(0.02, 6, 4), 0x161616, 0.045, 1.74, 0.105)
    .add(new THREE.SphereGeometry(0.02, 6, 4), 0x161616, -0.045, 1.74, 0.105)
    .build();
  const hair = new Builder()
    .add(new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), WHITE, 0, 1.735, -0.012, -0.25, 0, 0, 0.94, 1.05, 1.02)
    .build();
  // limbs pivot at the top (shoulder / hip) = origin
  const arm = new Builder()
    .add(new THREE.CapsuleGeometry(0.055, 0.48, 3, 8), WHITE, 0, -0.29, 0)
    .add(new THREE.SphereGeometry(0.055, 8, 6), 0xd9a884, 0, -0.62, 0)
    .build();
  const leg = new Builder()
    .add(new THREE.CapsuleGeometry(0.075, 0.7, 3, 8), WHITE, 0, -0.42, 0)
    .add(new THREE.BoxGeometry(0.13, 0.08, 0.24), 0x202020, 0, -0.86, 0.04)
    .build();
  return { torso, head, hair, arm, leg };
}

export function treeGeometries() {
  const round = new Builder()
    .add(new THREE.CylinderGeometry(0.14, 0.22, 2.4, 8), 0x6b4a32, 0, 1.2, 0)
    .add(new THREE.IcosahedronGeometry(1.5, 1), 0x4f8a3c, 0, 3.2, 0)
    .add(new THREE.IcosahedronGeometry(1.05, 1), 0x5d9a45, 0.75, 2.75, 0.35)
    .add(new THREE.IcosahedronGeometry(1.1, 1), 0x467d36, -0.6, 2.9, -0.45)
    .add(new THREE.IcosahedronGeometry(0.9, 1), 0x56923f, 0.1, 4.1, 0.2)
    .build();
  const pine = new Builder()
    .add(new THREE.CylinderGeometry(0.12, 0.2, 1.6, 7), 0x5e4029, 0, 0.8, 0)
    .add(new THREE.ConeGeometry(1.5, 2.0, 9), 0x2f6b3a, 0, 2.2, 0)
    .add(new THREE.ConeGeometry(1.15, 1.8, 9), 0x37773f, 0, 3.3, 0)
    .add(new THREE.ConeGeometry(0.75, 1.5, 9), 0x3f8446, 0, 4.3, 0)
    .build();
  round.computeVertexNormals(); pine.computeVertexNormals(); // faceted look
  return { round, pine };
}
