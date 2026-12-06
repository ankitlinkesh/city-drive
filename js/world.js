// City layout: loads the GLB assets, places them on a road grid, and merges everything static
// into a few vertex-coloured meshes per 100 m chunk (few draw calls, good for phones).
import * as THREE from '../lib/three.js';
import { GLTFLoader, DRACOLoader, mergeGeometries } from '../lib/three.js';
import { treeGeometries } from './models.js';

export const PITCH = 50;          // road centre to road centre
export const N = 6;               // blocks per side
export const HALF = N * PITCH / 2; // 150: outer ring road centre line
export const ROAD_HALF = 5;       // road tile (4 m) scaled 2.5x = 10 m
export const LANE = 1.75;         // lane centre offset from road centre line
export const KERB = 0.15;         // sidewalk / block surface height
export const BOUND = HALF + 7;    // drivable limit
const TILE_SCALE = [2.5, 1, 2.5]; // widen roads, keep real kerb height
const SEGMENT_SCALE = [2.5, 1, 10];
const ROAD_Y = 0.056;            // tile pivot is mid-thickness: lift asphalt top to y=0
const CHUNK = 50;

export const lineCoord = (i) => -HALF + i * PITCH; // i = 0..N

// Deterministic RNG so the city is the same on every visit.
export function rng(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

const BUILDINGS = ['cloudline-tower', 'sageworks-offices', 'meadow-apartments', 'apartment-block-01', 'harborlight-hospital',
  'cornerleaf-cafe', 'freshfield-market', 'mossline-garage', 'ember-fire-station', 'willowbrook-school', 'sunbeam-cottage'];
const PROPS = ['classic-street-lamp', 'traffic-light', 'park-bench', 'bench-01', 'fire-hydrant', 'city-litter-bin', 'recycling-trio',
  'bike-rack', 'street-planter', 'pillar-post-box', 'parking-meter', 'bus-stop-sign', 'bus-shelter', 'newsstand-kiosk', 'phone-booth',
  'utility-cabinet', 'market-stall', 'plaza-fountain', 'picnic-table', 'swing-set', 'park-slide', 'cafe-table-chairs', 'parasol-table',
  'advertising-column', 'flagpole', 'drinking-fountain', 'ev-charging-point', 'traffic-bollard', 'street-name-sign'];
const ROADS = ['road-straight-accessible-01', 'road-corner-accessible-01', 'road-4way-accessible-01'];
export const ASSET_NAMES = [...BUILDINGS, ...PROPS, ...ROADS];

// ---------- asset loading / flattening ----------
const _col = new THREE.Color();
function flatten(root) {
  root.updateMatrixWorld(true);
  const parts = [], colliders = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    const isCollider = /collider/i.test(o.name) || /collider/i.test(mat.name) || /^Colliders/.test(o.parent?.name || '');
    if (isCollider) {
      o.geometry.computeBoundingBox();
      colliders.push(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
      return;
    }
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count, out = new Float32Array(n * 3), src = g.attributes.color;
    let bucket = 'opaque';
    _col.copy(mat.color || _col.set(1, 1, 1));
    const ei = mat.emissive ? (mat.emissive.r + mat.emissive.g + mat.emissive.b) * (mat.emissiveIntensity ?? 1) : 0;
    if (ei > 0.3) { bucket = 'glow'; _col.copy(mat.emissive).multiplyScalar(Math.min(1, mat.emissiveIntensity ?? 1)); }
    else if (mat.transparent || mat.opacity < 0.99 || /glass/i.test(mat.name)) bucket = 'glass';
    if (/signal-lens/.test(o.name)) _col.multiplyScalar(0.25), bucket = 'opaque'; // live signal heads are drawn separately
    for (let i = 0; i < n; i++) {
      const r = src ? src.getX(i) : 1, gg = src ? src.getY(i) : 1, b = src ? src.getZ(i) : 1;
      out[i * 3] = r * _col.r; out[i * 3 + 1] = gg * _col.g; out[i * 3 + 2] = b * _col.b;
    }
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.setAttribute('color', new THREE.BufferAttribute(out, 3));
    parts.push({ geo: g, bucket });
  });
  return { parts, colliders };
}

export async function loadAssets(onProgress) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_u, done, total) => onProgress(done / total);
  const loader = new GLTFLoader(manager);
  const draco = new DRACOLoader(); draco.setDecoderPath('lib/draco/'); loader.setDRACOLoader(draco);
  const out = {};
  await Promise.all(ASSET_NAMES.map((n) => loader.loadAsync(`assets/${n}.glb`).then((g) => { out[n] = flatten(g.scene); })));
  draco.dispose();
  return out;
}

// ---------- collision (static AABBs in a spatial hash) ----------
export class Collision {
  constructor(cell = 8) { this.cell = cell; this.map = new Map(); this.stamp = 0; }
  key(i, j) { return i * 10007 + j; }
  addBox(minX, minZ, maxX, maxZ) {
    const b = { minX, minZ, maxX, maxZ, s: 0 }, c = this.cell;
    for (let i = Math.floor(minX / c); i <= Math.floor(maxX / c); i++)
      for (let j = Math.floor(minZ / c); j <= Math.floor(maxZ / c); j++) {
        const k = this.key(i, j); let arr = this.map.get(k); if (!arr) this.map.set(k, arr = []); arr.push(b);
      }
  }
  // Pushes circle centre p {x,z} out of boxes. Returns summed push normal (x,z) or null.
  resolve(p, r) {
    const c = this.cell, s = ++this.stamp; let nx = 0, nz = 0, hit = false;
    for (let i = Math.floor((p.x - r) / c); i <= Math.floor((p.x + r) / c); i++)
      for (let j = Math.floor((p.z - r) / c); j <= Math.floor((p.z + r) / c); j++) {
        const arr = this.map.get(this.key(i, j)); if (!arr) continue;
        for (const b of arr) {
          if (b.s === s) continue; b.s = s;
          const cx = Math.max(b.minX, Math.min(p.x, b.maxX)), cz = Math.max(b.minZ, Math.min(p.z, b.maxZ));
          let dx = p.x - cx, dz = p.z - cz; const d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-5) { // centre inside box: push out along the shallowest axis
            const l = p.x - b.minX, rr = b.maxX - p.x, t = p.z - b.minZ, bt = b.maxZ - p.z, m = Math.min(l, rr, t, bt);
            dx = m === l ? -1 : m === rr ? 1 : 0; dz = m === t ? -1 : m === bt ? 1 : 0; d = 0;
            p.x += dx * (m + r); p.z += dz * (m + r);
          } else { dx /= d; dz /= d; p.x += dx * (r - d); p.z += dz * (r - d); }
          nx += dx; nz += dz; hit = true;
        }
      }
    return hit ? { x: nx, z: nz } : null;
  }
}

// ---------- static batching ----------
class Batcher {
  constructor(collision) { this.chunks = new Map(); this.collision = collision; }
  bucket(x, z, name) {
    const k = Math.floor((x + HALF + 10) / CHUNK) + ',' + Math.floor((z + HALF + 10) / CHUNK);
    let c = this.chunks.get(k); if (!c) this.chunks.set(k, c = { opaque: [], glass: [], glow: [], road: [] });
    return c[name];
  }
  place(asset, x, z, rotY = 0, y = KERB, s = 1, solid = true, only = null) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rotY), Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s));
    for (const p of asset.parts) this.bucket(x, z, only || p.bucket).push(p.geo.clone().applyMatrix4(m));
    if (solid) for (const b of asset.colliders) {
      const w = b.clone().applyMatrix4(m);
      if (w.max.y - y < 0.7 || w.max.x - w.min.x > 60) continue; // ground plates / plazas are drivable
      this.collision.addBox(w.min.x, w.min.z, w.max.x, w.max.z);
    }
  }
  slab(x, z, w, d, h, color, y = 0) {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed(); g.deleteAttribute('uv');
    g.translate(x, y + h / 2, z);
    const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.bucket(x, z, 'opaque').push(g);
  }
  build(scene, mats) {
    const meshes = [];
    for (const c of this.chunks.values())
      for (const name of ['opaque', 'glass', 'glow', 'road']) {
        if (!c[name].length) continue;
        const g = mergeGeometries(c[name]); g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, mats[name] || mats.opaque);
        mesh.castShadow = name !== 'glow' && name !== 'road'; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
        scene.add(mesh); meshes.push(mesh);
      }
    return meshes;
  }
}

// rotation (multiple of 90deg) that maps the corner tile's open sides (-X, +Z) onto the wanted pair
function cornerRot(a, b) {
  for (let k = 0; k < 4; k++) {
    const r = k * Math.PI / 2, rot = (x, z) => [Math.round(x * Math.cos(r) + z * Math.sin(r)), Math.round(-x * Math.sin(r) + z * Math.cos(r))];
    const s = [rot(-1, 0), rot(0, 1)].map((v) => v.join()).sort().join('|');
    if (s === [a, b].map((v) => v.join()).sort().join('|')) return r;
  }
  return 0;
}

// ---------- city generation ----------
export function buildCity(scene, A, quality) {
  const collision = new Collision();
  const batch = new Batcher(collision);
  const R = rng(1337);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const trees = []; // {x,z,s,type}
  const sidewalkPaths = []; // block rectangles for pedestrians
  let heavy = 0;
  const signals = []; // traffic light heads {x,z,axis}

  // Roads
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = lineCoord(i), z = lineCoord(j);
    const corner = (i === 0 || i === N) && (j === 0 || j === N);
    if (corner) batch.place(A['road-corner-accessible-01'], x, z, cornerRot([i === 0 ? 1 : -1, 0], [0, j === 0 ? 1 : -1]), ROAD_Y, TILE_SCALE, false, 'road');
    else batch.place(A['road-4way-accessible-01'], x, z, 0, ROAD_Y, TILE_SCALE, false, 'road');
    // one straight tile stretched over the whole 40 m segment: 3.4k tris instead of 4x that, and 5 m lane dashes
    if (i < N) batch.place(A['road-straight-accessible-01'], x + PITCH / 2, z, Math.PI / 2, ROAD_Y, SEGMENT_SCALE, false, 'road');
    if (j < N) batch.place(A['road-straight-accessible-01'], x, z + PITCH / 2, 0, ROAD_Y, SEGMENT_SCALE, false, 'road');
  }

  const PARKS = new Set(['0,0', '5,3', '2,4', '3,1']);
  const PLAZAS = new Set(['4,4', '1,2']);
  const pools = {
    down: ['cloudline-tower', 'sageworks-offices', 'meadow-apartments', 'apartment-block-01', 'cloudline-tower', 'harborlight-hospital'],
    mid: ['sageworks-offices', 'meadow-apartments', 'cornerleaf-cafe', 'freshfield-market', 'mossline-garage', 'ember-fire-station', 'harborlight-hospital', 'willowbrook-school', 'apartment-block-01'],
    out: ['sunbeam-cottage', 'sunbeam-cottage', 'sunbeam-cottage', 'willowbrook-school', 'cornerleaf-cafe', 'meadow-apartments', 'mossline-garage', 'ember-fire-station'],
  };
  const edgeProps = ['fire-hydrant', 'city-litter-bin', 'bike-rack', 'street-planter', 'pillar-post-box', 'parking-meter', 'phone-booth',
    'utility-cabinet', 'advertising-column', 'recycling-trio', 'newsstand-kiosk', 'ev-charging-point', 'street-name-sign', 'traffic-bollard'];

  for (let bi = 0; bi < N; bi++) for (let bj = 0; bj < N; bj++) {
    const cx = lineCoord(bi) + PITCH / 2, cz = lineCoord(bj) + PITCH / 2, key = bi + ',' + bj;
    const ring = Math.max(Math.abs(bi - 2.5), Math.abs(bj - 2.5));
    const inner = PITCH - 2 * ROAD_HALF; // 40
    const isPark = PARKS.has(key), isPlaza = PLAZAS.has(key);
    const surface = isPark ? 0x8dbb5e : (ring > 2 ? 0x9cc46c : 0xc9c4b8);
    batch.slab(cx, cz, inner, inner, KERB, surface);
    sidewalkPaths.push({ cx, cz, h: inner / 2 + 0.55 });

    if (isPark) {
      batch.slab(cx, cz, inner, 3, 0.02, 0xd8cfb8, KERB); batch.slab(cx, cz, 3, inner, 0.02, 0xd8cfb8, KERB);
      batch.place(A['plaza-fountain'], cx, cz);
      for (const [dx, dz, r] of [[5, 0, -Math.PI / 2], [-5, 0, Math.PI / 2], [0, 5, Math.PI], [0, -5, 0]]) batch.place(A[dx === 5 ? 'bench-01' : 'park-bench'], cx + dx, cz + dz, r);
      batch.place(A['swing-set'], cx + 10, cz + 10, R() * 6);
      batch.place(A['park-slide'], cx - 10, cz + 10, R() * 6);
      batch.place(A['picnic-table'], cx + 10, cz - 10, R() * 6);
      batch.place(A['picnic-table'], cx + 13, cz - 13, R() * 6);
      batch.place(A['drinking-fountain'], cx - 3, cz - 3);
      batch.place(A['flagpole'], cx - 10, cz - 10);
      for (let t = 0; t < 22; t++) {
        const a = R() * Math.PI * 2, d = 7 + R() * 11, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        if (Math.abs(x - cx) < 2.5 || Math.abs(z - cz) < 2.5 || (Math.abs(Math.abs(x - cx) - 10) < 3 && Math.abs(Math.abs(z - cz) - 10) < 3)) continue;
        trees.push({ x, z, s: 0.8 + R() * 0.5, type: R() < 0.3 ? 'pine' : 'round' });
      }
    } else if (isPlaza) {
      batch.place(A['plaza-fountain'], cx, cz);
      for (let k = 0; k < 4; k++) batch.place(A['market-stall'], cx - 12 + k * 8, cz - 10, 0);
      for (let k = 0; k < 4; k++) batch.place(A['market-stall'], cx - 12 + k * 8, cz + 10, Math.PI);
      for (const [dx, dz] of [[-12, 0], [12, 0], [-7, 4], [7, -4]]) batch.place(A[R() < 0.5 ? 'parasol-table' : 'cafe-table-chairs'], cx + dx, cz + dz, R() * 6);
      batch.place(A['newsstand-kiosk'], cx + 15, cz + 2, -Math.PI / 2);
      for (const [dx, dz] of [[-16, -16], [16, 16], [-16, 16], [16, -16]]) trees.push({ x: cx + dx, z: cz + dz, s: 0.9, type: 'round' });
    } else {
      const pool = ring < 1 ? pools.down : ring < 2 ? pools.mid : pools.out;
      for (const [qx, qz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        let name = pick(pool); const facingZ = R() < 0.5;
        if (name === 'apartment-block-01' && heavy++ >= 3) name = 'meadow-apartments'; // 35k-tri model: keep a few
        const rot = facingZ ? (qz > 0 ? 0 : Math.PI) : (qx > 0 ? Math.PI / 2 : -Math.PI / 2);
        batch.place(A[name], cx + qx * 10, cz + qz * 10, rot);
      }
      if (ring > 2) for (let t = 0; t < 3; t++) trees.push({ x: cx + (R() - 0.5) * 3, z: cz + (R() - 0.5) * 30, s: 0.7 + R() * 0.3, type: 'round' });
    }

    // Sidewalk props along each of the 4 edges, facing the road.
    const E = inner / 2 - 0.8;
    for (const [ex, ez, rot] of [[0, 1, 0], [0, -1, Math.PI], [1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2]]) {
      const along = (t) => [cx + ex * E + (ez !== 0 ? t : 0), cz + ez * E + (ex !== 0 ? t : 0)];
      for (const t of [-11, 11]) { const [x, z] = along(t); batch.place(A['classic-street-lamp'], x, z, rot); }
      const busStop = R() < 0.18 && !isPark;
      if (busStop) {
        const [x, z] = along(2); batch.place(A['bus-shelter'], x - ex * 0.6, z - ez * 0.6, rot + Math.PI);
        const [x2, z2] = along(6); batch.place(A['bus-stop-sign'], x2, z2, rot);
      }
      for (const t of [-15, -5, 5, 15]) {
        if (busStop && t === 5) continue;
        if (R() < 0.55) { const [x, z] = along(t + (R() - 0.5) * 2); batch.place(A[pick(edgeProps)], x, z, rot); }
      }
    }
    // Traffic light on each block corner, facing out diagonally.
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      // This corner sits just before the junction, on the kerb side, for traffic heading d.
      const x = cx + sx * E, z = cz + sz * E, dx = (sx + sz) / 2, dz = (sz - sx) / 2, rot = Math.atan2(-dx, -dz);
      batch.place(A['traffic-light'], x, z, rot);
      signals.push({ x, z, rot, i: Math.round((cx + sx * PITCH / 2 + HALF) / PITCH), j: Math.round((cz + sz * PITCH / 2 + HALF) / PITCH), axis: dx !== 0 ? 'x' : 'z' });
    }
  }

  // Tree belt outside the ring road hides the world edge.
  for (let t = 0; t < 260; t++) {
    const side = Math.floor(R() * 4), u = (R() * 2 - 1) * (HALF + 40), d = HALF + 14 + R() * 34;
    const [x, z] = side === 0 ? [u, d] : side === 1 ? [u, -d] : side === 2 ? [d, u] : [-d, u];
    trees.push({ x, z, s: 0.9 + R() * 0.8, type: R() < 0.5 ? 'pine' : 'round', y: 0 });
  }

  const mats = {
    opaque: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
    glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.35 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
  };
  const meshes = batch.build(scene, mats);

  // Trees: two instanced meshes.
  const tg = treeGeometries(), tmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  for (const type of ['round', 'pine']) {
    const list = trees.filter((t) => t.type === type);
    const im = new THREE.InstancedMesh(tg[type], tmat, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, R() * 6.28);
      m.compose(new THREE.Vector3(t.x, t.y ?? KERB, t.z), q, new THREE.Vector3(t.s, t.s * (0.9 + R() * 0.25), t.s));
      im.setMatrixAt(i, m); im.setColorAt(i, col.setHSL(0, 0, 0.85 + R() * 0.25));
      if (t.y === undefined) collision.addBox(t.x - 0.3, t.z - 0.3, t.x + 0.3, t.z + 0.3);
    });
    im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere();
    scene.add(im); meshes.push(im);
  }

  // Ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), new THREE.MeshStandardMaterial({ color: 0x86ad58, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; ground.receiveShadow = true;
  scene.add(ground);

  return { collision, sidewalkPaths, signals, meshes };
}

// Surface height under a point: asphalt is ~0 on the road, kerb height on sidewalks and blocks.
export function groundY(x, z) {
  const dx = Math.abs(((x + HALF) % PITCH + PITCH) % PITCH - PITCH / 2), dz = Math.abs(((z + HALF) % PITCH + PITCH) % PITCH - PITCH / 2);
  const onRoad = PITCH / 2 - dx < 3.9 || PITCH / 2 - dz < 3.9;
  return onRoad && Math.abs(x) < HALF + 3.9 && Math.abs(z) < HALF + 3.9 ? 0.02 : KERB;
}
