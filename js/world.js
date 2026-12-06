// City layout: loads the GLB assets, places them on a road grid, and merges everything static
// into a few vertex-coloured meshes per 100 m chunk (few draw calls, good for phones).
import * as THREE from '../lib/three.js';
import { GLTFLoader, DRACOLoader, mergeGeometries } from '../lib/three.js';
import { treeGeometries } from './models.js';

export const PITCH = 60;          // road centre to road centre (20 m road + 40 m block)
export const N = 6;               // blocks per side
export const HALF = N * PITCH / 2; // 180: outer ring road centre line
export const ROAD_HALF = 10;      // 4-lane road: tile widened to 20 m (see widenRoad)
export const LANES = [2.075, 5.975]; // inner / outer (kerb-side) lane centres from the road centre line
export const LANE = LANES[0];
const DIVIDER = 4.025;            // dashed line between the two lanes of one direction
const CARRIAGEWAY = 8.8;          // kerb face distance from the road centre line
export const KERB = 0.15;         // sidewalk / block surface height
export const BOUND = HALF + 12;   // drivable limit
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
// standalone models whose pivot is mid-height: they get dropped onto the ground when placed
const LOOSE = ['ac-unit-01', 'boulangerie-01', 'cafe-brasserie-01', 'brick-pallet', 'cement-bag-pallet', 'concrete-chunks',
  'dump-truck', 'excavator', 'chicken-coop'];
export const ASSET_NAMES = [...BUILDINGS, ...PROPS, ...ROADS, ...LOOSE, 'traffic-cone', 'park-railing-section'];

// Widen a 4 m road tile to 20 m by stretching only the asphalt between the centre dash and the edge
// lines; dashes, edge lines, kerbs and sidewalks keep the 2.5x size so line widths stay realistic.
// Tile-local units: centre dash |t|<0.05, edge line 1.17..1.27, kerb/sidewalk to 2.0.
function widenT(t) {
  const a = Math.abs(t), sg = Math.sign(t);
  if (a <= 0.05) return t * 2.5;
  if (a <= 1.17) return sg * (0.125 + (a - 0.05) * (7.8 / 1.12));
  return sg * (7.925 + (a - 1.17) * 2.5);
}
function widenRoad(asset, axes) {
  const parts = asset.parts.map((p) => {
    const g = p.geo.clone(), pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      if (axes.includes('x')) pos.setX(i, widenT(pos.getX(i)));
      if (axes.includes('z')) pos.setZ(i, widenT(pos.getZ(i)));
    }
    return { geo: g, bucket: p.bucket };
  });
  return { parts, colliders: [], box: asset.box };
}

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
  const box = new THREE.Box3();
  for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
  return { parts, colliders, box };
}

// Flat roof spots (asset-local) found by raycasting the model from above; cached per asset.
const _ray = new THREE.Raycaster(), _down = new THREE.Vector3(0, -1, 0);
function roofSpots(asset) {
  if (asset.roof) return asset.roof;
  const mesh = new THREE.Mesh(mergeGeometries(asset.parts.filter((p) => p.bucket === 'opaque').map((p) => p.geo), false));
  const { min, max } = asset.box, top = max.y + 1;
  const hitY = (x, z) => { _ray.set(new THREE.Vector3(x, top, z), _down); const h = _ray.intersectObject(mesh)[0]; return h && h.face.normal.y > 0.95 ? h.point.y : -1; };
  const hits = [];
  for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) {
    const x = min.x + (max.x - min.x) * i / 8, z = min.z + (max.z - min.z) * j / 8, y = hitY(x, z);
    if (y < 2.5) continue;
    // the 1 x 0.5 m unit needs flat roof under all four corners
    if ([[-0.7, -0.4], [0.7, -0.4], [-0.7, 0.4], [0.7, 0.4]].every(([dx, dz]) => Math.abs(hitY(x + dx, z + dz) - y) < 0.05)) hits.push({ x, z, y });
  }
  const roofY = Math.max(...hits.map((h) => h.y), 0);
  asset.roof = hits.filter((h) => roofY - h.y < 0.3).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
  mesh.geometry.dispose();
  return asset.roof;
}


export async function loadAssets(onProgress) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_u, done, total) => onProgress(done / total, done, total);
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
    if (asset.loose) y -= asset.box.min.y * (Array.isArray(s) ? s[1] : s);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, rotY), Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s));
    for (const p of asset.parts) this.bucket(x, z, only || p.bucket).push(p.geo.clone().applyMatrix4(m));
    if (solid) for (const b of asset.colliders.length ? asset.colliders : [asset.box]) {
      const w = b.clone().applyMatrix4(m);
      if (w.max.y - y < 0.7 || w.max.x - w.min.x > 60) continue; // ground plates / plazas are drivable
      this.collision.addBox(w.min.x, w.min.z, w.max.x, w.max.z);
    }
  }
  slab(x, z, w, d, h, color, y = 0, bucket = 'opaque') {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed(); g.deleteAttribute('uv');
    g.translate(x, y + h / 2, z);
    const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.bucket(x, z, bucket).push(g);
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
export function buildCity(scene, A, lite = false) {
  // phones: fewer of the triangle-heavy models (AC unit 3.7k, townhouse ~17k tris each)
  const AC_MAX = lite ? 16 : 40, TOWNHOUSE_MAX = lite ? 6 : 12;
  const collision = new Collision();
  const batch = new Batcher(collision);
  const R = rng(1337);
  const pick = (arr) => arr[Math.floor(R() * arr.length)];
  const trees = []; // {x,z,s,type}
  const sidewalkPaths = []; // block rectangles for pedestrians
  let heavy = 0, acCount = 0, townhouses = 0, coops = 0;
  const signals = []; // traffic light heads {x,z,axis}
  // street lamps: remember each head position for the night glow (head = the lamp's emissive parts)
  const lamps = [], LA = A['classic-street-lamp'], headBox = new THREE.Box3();
  LA.parts = LA.parts.filter((p) => p.bucket !== 'glass'); // dark tinted shell hides the lit lens
  for (const p of LA.parts) if (p.bucket === 'glow') { p.geo.computeBoundingBox(); headBox.union(p.geo.boundingBox); }
  const head = headBox.isEmpty() ? new THREE.Vector3(0, LA.box.max.y - 0.4, 0) : headBox.getCenter(new THREE.Vector3());
  const lamp = (x, z, rot) => {
    batch.place(LA, x, z, rot);
    const c = Math.cos(rot), s = Math.sin(rot);
    lamps.push({ x: x + head.x * c + head.z * s, y: KERB + head.y, z: z - head.x * s + head.z * c });
  };

  // Roads: 4 lanes (2 each way), built from the asset tiles widened to 20 m
  for (const n of LOOSE) A[n].loose = true;
  const straight = widenRoad(A['road-straight-accessible-01'], 'x');
  const cross = widenRoad(A['road-4way-accessible-01'], 'xz'), bend = widenRoad(A['road-corner-accessible-01'], 'xz');
  const seg = PITCH - 2 * ROAD_HALF; // 40 m between junctions
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = lineCoord(i), z = lineCoord(j);
    const corner = (i === 0 || i === N) && (j === 0 || j === N);
    if (corner) batch.place(bend, x, z, cornerRot([i === 0 ? 1 : -1, 0], [0, j === 0 ? 1 : -1]), ROAD_Y, 1, false, 'road');
    else batch.place(cross, x, z, 0, ROAD_Y, 1, false, 'road');
    // one straight tile stretched over the whole segment (stretched centre dashes become 5 m dashes)
    if (i < N) batch.place(straight, x + PITCH / 2, z, Math.PI / 2, ROAD_Y, [1, 1, seg / 4], false, 'road');
    if (j < N) batch.place(straight, x, z + PITCH / 2, 0, ROAD_Y, [1, 1, seg / 4], false, 'road');
    // dashed lane dividers, 3 m dash / 6 m gap
    for (const side of [-DIVIDER, DIVIDER]) for (let t = -seg / 2 + 3; t < seg / 2 - 2; t += 9) {
      if (i < N) batch.slab(x + PITCH / 2 + t, z + side, 3, 0.14, 0.012, 0xf0f0ea, 0, 'road');
      if (j < N) batch.slab(x + side, z + PITCH / 2 + t, 0.14, 3, 0.012, 0xf0f0ea, 0, 'road');
    }
  }

  const PARKS = new Set(['0,0', '5,3', '2,4', '3,1']);
  const PLAZAS = new Set(['4,4', '1,2']);
  const SITES = new Set(['4,1']); // construction site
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
    const isPark = PARKS.has(key), isPlaza = PLAZAS.has(key), isSite = SITES.has(key);
    const surface = isPark ? 0x8dbb5e : isSite ? 0xa08360 : (ring > 2 ? 0x9cc46c : 0xc9c4b8);
    batch.slab(cx, cz, inner, inner, KERB, surface);
    sidewalkPaths.push({ cx, cz, h: inner / 2 + 0.5 });

    if (isPark) {
      batch.slab(cx, cz, inner, 3, 0.02, 0xd8cfb8, KERB); batch.slab(cx, cz, 3, inner, 0.02, 0xd8cfb8, KERB);
      batch.place(A['plaza-fountain'], cx, cz);
      for (const [dx, dz] of [[9, 2.4], [-9, -2.4], [2.4, -9], [-2.4, 9]]) lamp(cx + dx, cz + dz, Math.atan2(-dx, -dz)); // path lamps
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
    } else if (isSite) {
      // fenced construction site: excavator, dump truck, material pallets, rubble, cones
      for (const [ex, ez, rot] of [[0, 1, 0], [0, -1, 0], [1, 0, Math.PI / 2], [-1, 0, Math.PI / 2]])
        for (let t = -15; t <= 15; t += 3) {
          if (ez === 1 && Math.abs(t) < 4) continue; // gate on the +z side
          batch.place(A['park-railing-section'], cx + ex * 17 + (ez ? t : 0), cz + ez * 17 + (ex ? t : 0), rot);
        }
      batch.place(A['excavator'], cx - 6, cz - 2, 0.6, KERB, 2);
      batch.place(A['dump-truck'], cx + 5, cz + 4, Math.PI + 0.3, KERB, 2.2);
      // material yards: pallets in rows, some stacked two high (phones get the front row only)
      const stack = (name, x0, z0, cols, rows, h) => {
        for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
          if (lite && r > 0) continue;
          const x = cx + x0 + c * 1.25, z = cz + z0 + r * 1.25, jitter = (R() - 0.5) * 0.12;
          batch.place(A[name], x, z, jitter);
          if (R() < h) batch.place(A[name], x + (R() - 0.5) * 0.1, z, jitter + (R() - 0.5) * 0.2, KERB + 0.93, 1, false);
        }
      };
      stack('brick-pallet', 8.5, -14.5, 4, 2, 0.6);
      stack('cement-bag-pallet', 8.5, -10.5, 4, 2, 0.5);
      stack('brick-pallet', -14.5, -14.5, 2, 2, 0.5);
      stack('cement-bag-pallet', 12.5, -6, 2, 1, 1);
      // rubble mounds: chunks heaped with a smaller layer on top
      for (const [x, z, n] of [[-11, 8, 4], [-3, -12, 3], [-13, -4, 3], [1, 11, 2]]) for (let k = 0; k < (lite ? 2 : n); k++) {
        const a = R() * 6.28, d = k ? 0.6 + R() * 0.8 : 0;
        batch.place(A['concrete-chunks'], cx + x + Math.cos(a) * d, cz + z + Math.sin(a) * d, R() * 6.28,
          KERB + (k >= 2 ? 0.28 : 0), k >= 2 ? 0.9 + R() * 0.3 : 1.3 + R() * 0.5, k < 2);
      }
      for (let k = 0; k < 6; k++) batch.place(A['traffic-cone'], cx - 4 + k * 1.6, cz + 15.5, 0);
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
        const bx = cx + qx * 10, bz = cz + qz * 10;
        if (ring >= 1 && ring < 2 && townhouses < TOWNHOUSE_MAX && R() < 0.4) {
          // pair of narrow townhouses side by side, facing the street
          const c = Math.cos(rot), sn = Math.sin(rot);
          for (const o of [-2.7, 2.7]) batch.place(A[R() < 0.5 ? 'boulangerie-01' : 'cafe-brasserie-01'], bx + o * c, bz - o * sn, rot);
          townhouses += 2;
          continue;
        }
        batch.place(A[name], bx, bz, rot);
        // rooftop AC units on low/mid-rise roofs (tower roofs are never seen from the street)
        const spots = roofSpots(A[name]).filter((p) => p.y < 9);
        for (let u = 0, used = []; u < 2 && acCount < AC_MAX && spots.length; u++) {
          const p = spots[Math.floor(R() * Math.min(spots.length, 6))];
          if (used.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 2)) continue;
          used.push(p); acCount++;
          const c = Math.cos(rot), sn = Math.sin(rot), ac = A['ac-unit-01'];
          batch.place(ac, bx + p.x * c + p.z * sn, bz - p.x * sn + p.z * c, rot + Math.floor(R() * 4) * Math.PI / 2, KERB + p.y, 1, false); // loose: place() drops it onto the roof
        }
      }
      if (ring > 2 && coops < 4 && R() < 0.5) { batch.place(A['chicken-coop'], cx, cz, R() * 6); coops++; }
      else if (ring > 2) for (let t = 0; t < 3; t++) trees.push({ x: cx + (R() - 0.5) * 3, z: cz + (R() - 0.5) * 30, s: 0.7 + R() * 0.3, type: 'round' });
    }

    // Sidewalk props along each of the 4 edges, facing the road.
    const E = inner / 2 - 0.8;
    for (const [ex, ez, rot] of [[0, 1, 0], [0, -1, Math.PI], [1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2]]) {
      const along = (t) => [cx + ex * E + (ez !== 0 ? t : 0), cz + ez * E + (ex !== 0 ? t : 0)];
      for (const t of [-15, 0, 15]) { const [x, z] = along(t); lamp(x, z, rot); }
      const busStop = R() < 0.18 && !isPark;
      if (busStop) {
        const [x, z] = along(4.5); batch.place(A['bus-shelter'], x - ex * 0.6, z - ez * 0.6, rot + Math.PI);
        const [x2, z2] = along(8.5); batch.place(A['bus-stop-sign'], x2, z2, rot);
      }
      for (const t of [-10, -5, 6, 10]) {
        if (busStop && t > 0) continue;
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
    const side = Math.floor(R() * 4), u = (R() * 2 - 1) * (HALF + 40), d = HALF + 18 + R() * 34;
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
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshStandardMaterial({ color: 0x86ad58, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; ground.receiveShadow = true;
  scene.add(ground);

  return { collision, sidewalkPaths, signals, meshes, lamps };
}

// Surface height under a point: asphalt is ~0 on the road, kerb height on sidewalks and blocks.
export function groundY(x, z) {
  const dx = Math.abs(((x + HALF) % PITCH + PITCH) % PITCH - PITCH / 2), dz = Math.abs(((z + HALF) % PITCH + PITCH) % PITCH - PITCH / 2);
  const onRoad = PITCH / 2 - dx < CARRIAGEWAY || PITCH / 2 - dz < CARRIAGEWAY;
  return onRoad && Math.abs(x) < HALF + CARRIAGEWAY && Math.abs(z) < HALF + CARRIAGEWAY ? 0.02 : KERB;
}
