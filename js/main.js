import * as THREE from '../lib/three.js';
import { loadAssets, buildCity } from './world.js';
import { Traffic } from './traffic.js';
import { People } from './people.js';
import { Player, Input, ChaseCam } from './player.js';
import { Sky, NightLights } from './sky.js';

const touch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (touch) document.body.classList.add('touch');
const $ = (id) => document.getElementById(id);

// ---------- quality ----------
const QUALITY = {
  High: { dpr: 2, shadow: 2048, shadowR: 45, far: 330 },
  Medium: { dpr: 1.5, shadow: 1024, shadowR: 32, far: 250 },
  Low: { dpr: 1, shadow: 0, shadowR: 0, far: 190 },
};
const order = ['High', 'Medium', 'Low'];
let quality = touch ? 'Medium' : 'High', autoQuality = true;

const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !touch, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbcd3e6, 90, 330);

const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 340);
const hemi = new THREE.HemisphereLight(0xdfefff, 0x6b7a52, 1.35);
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6); // the moon at night
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(hemi, sun, sun.target);
const sky = new Sky(scene, sun, hemi);
let night = localStorage.getItem('cityDriveNight') === '1', nightLights, beam;
function setNight(n) {
  night = n;
  sky.setNight(n, renderer);
  if (nightLights) nightLights.group.visible = n;
  if (beam) beam.intensity = n ? 420 : 0; // kept in the scene by day so toggling never recompiles shaders
  $('btnTime').textContent = 'Time: ' + (n ? 'Night' : 'Day');
  try { localStorage.setItem('cityDriveNight', n ? '1' : '0'); } catch { /* private mode */ }
}

function applyQuality(name) {
  quality = name;
  const q = QUALITY[name];
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.dpr));
  const wantShadow = q.shadow > 0;
  if (renderer.shadowMap.enabled !== wantShadow) {
    renderer.shadowMap.enabled = wantShadow;
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }
  sun.castShadow = wantShadow;
  if (wantShadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    sun.shadow.map?.dispose(); sun.shadow.map = null;
    Object.assign(sun.shadow.camera, { left: -q.shadowR, right: q.shadowR, top: q.shadowR, bottom: -q.shadowR, near: 10, far: 180 });
    sun.shadow.camera.updateProjectionMatrix();
  }
  scene.fog.far = q.far; scene.fog.near = q.far * 0.3; camera.far = q.far + 10; camera.updateProjectionMatrix();
  $('btnQuality').textContent = 'Quality: ' + name;
  resize();
}
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

// ---------- load + build ----------
let player, traffic, people, world, chase, input;
let state = 'loading'; // loading -> intro (flight) -> ready (flight done, waiting) -> play
const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
function setStage(text, f) {
  $('stage').textContent = text;
  $('loadPct').textContent = Math.round(f * 100) + '%';
  $('barFill').style.width = f * 100 + '%';
}

async function init() {
  const assets = await loadAssets((f, done, total) => setStage(`Loading models ${done}/${total}`, f * 0.7));
  setStage('Building roads and blocks', 0.74); await nextPaint();
  world = buildCity(scene, assets, touch);
  setStage('Spawning traffic and people', 0.86); await nextPaint();
  traffic = new Traffic(scene, touch ? 20 : 30, world.signals);
  people = new People(scene, touch ? 55 : 110, world.sidewalkPaths);
  player = new Player(scene);
  input = new Input();
  chase = new ChaseCam(camera);
  input.onKey = (code) => {
    if (state !== 'play') return;
    if (code === 'KeyC') chase.next(); if (code === 'KeyR') player.reset(); if (code === 'KeyN') setNight(!night);
  };
  nightLights = new NightLights(scene, world.lamps, traffic.vehicles.length);
  // player headlight beam
  beam = new THREE.SpotLight(0xfff0d6, 0, 70, 0.5, 0.55, 1.2);
  beam.position.set(0, 0.8, 2.2); beam.target.position.set(0, -0.5, 20);
  player.group.add(beam, beam.target);
  setNight(night);
  setStage('Compiling shaders', 0.93); await nextPaint();
  applyQuality(quality);
  buildIntro();
  introPose(0);
  traffic.render(); people.render();
  await (renderer.compileAsync ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera));
  setStage('Ready', 1);
  await new Promise((r) => setTimeout(r, 250));
  renderer.setAnimationLoop(frame);
  startIntro();
}

// ---------- intro flight ----------
// High over the city corner, sweep across downtown, then drop down the boulevard and settle
// exactly on the chase-camera pose behind the player's car, so starting is seamless.
const INTRO_SECS = 10;
let posPath, lookPath, introT = 0;
const introLook = new THREE.Vector3();
function buildIntro() {
  const p = player.pos, V = (x, y, z) => new THREE.Vector3(x, y, z);
  const fx = Math.sin(player.h), fz = Math.cos(player.h);
  const end = V(p.x - fx * 8.2, p.y + 3.2, p.z - fz * 8.2), endLook = V(p.x + fx * 4, p.y + 1.3, p.z + fz * 4);
  posPath = new THREE.CatmullRomCurve3([V(-210, 120, 190), V(-110, 72, 80), V(-55, 44, -70), V(p.x - 4, 22, p.z - 78), V(p.x - 1, 8, p.z - 30), end], false, 'centripetal');
  lookPath = new THREE.CatmullRomCurve3([V(0, 0, 0), V(0, 8, -10), V(p.x, 4, p.z - 10), V(p.x, 2, p.z), V(p.x, 1.6, p.z + 6), endLook], false, 'centripetal');
}
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);
function introPose(t) {
  const u = smoother(Math.min(1, t / INTRO_SECS));
  posPath.getPoint(u, camera.position);
  lookPath.getPoint(u, introLook);
  camera.lookAt(introLook);
}
function startIntro() {
  state = 'intro';
  // see the whole city from the air: push fog and far plane out for the flight only
  scene.fog.near = 140; scene.fog.far = 560; camera.far = 600; camera.fov = 55; camera.updateProjectionMatrix();
  $('intro').hidden = false;
  $('loader').classList.add('out');
  setTimeout(() => { $('loader').hidden = true; $('fade').classList.add('clear'); }, 600);
  setTimeout(() => $('intro').classList.add('show-title'), 1800);
  setTimeout(() => $('intro').classList.add('show-prompt'), 3200);
}

function startDriving() {
  if (state !== 'intro' && state !== 'ready') return;
  state = 'play'; running = true;
  $('intro').classList.add('go', 'show-prompt');
  setTimeout(() => { $('intro').hidden = true; }, 1100);
  $('fade').classList.add('clear');
  $('hud').hidden = false; $('touch').hidden = !touch;
  requestAnimationFrame(() => { $('hud').classList.remove('pre'); $('touch').classList.remove('pre'); });
  applyQuality(quality); // restores fog / far plane for play
  chase.takeOver(introLook, player.h);
  if (touch) {
    document.documentElement.requestFullscreen?.().then(() => screen.orientation?.lock?.('landscape')).catch(() => { /* not supported: fine */ });
  }
}
addEventListener('keydown', (e) => { if (state === 'intro' || state === 'ready') { e.preventDefault(); startDriving(); } });
$('intro').addEventListener('pointerdown', (e) => { e.preventDefault(); startDriving(); });
$('hud').classList.add('pre'); $('touch').classList.add('pre');

$('btnTime').addEventListener('click', (e) => { setNight(!night); e.currentTarget.blur(); });
$('btnCam').addEventListener('click', (e) => { chase.next(); e.currentTarget.blur(); });
$('btnReset').addEventListener('click', (e) => { player.reset(); e.currentTarget.blur(); });
$('btnQuality').addEventListener('click', (e) => { autoQuality = false; applyQuality(order[(order.indexOf(quality) + 1) % 3]); e.currentTarget.blur(); });

// ---------- loop ----------
let running = false, last = performance.now(), fpsT = 0, fpsN = 0, lastDrop = 0;
const idleInput = { k: {} };
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  player.update(dt, running ? input : idleInput, world.collision, traffic);
  traffic.update(dt, player);
  people.update(dt, player);
  traffic.render(); people.render();
  let focus = player.pos;
  if (state === 'play') chase.update(dt, player);
  else {
    introT += dt;
    introPose(introT);
    focus = introLook;
    if (state === 'intro' && introT >= INTRO_SECS) state = 'ready';
  }
  sun.target.position.copy(focus);
  sun.position.copy(focus).add(sky.lightOffset);
  // near plane scales with camera height: high intro shots keep depth precision, no road z-fighting
  const near = THREE.MathUtils.clamp(camera.position.y / 12, 0.1, 3);
  if (Math.abs(camera.near - near) > 0.01) { camera.near = near; camera.updateProjectionMatrix(); }
  sky.update(camera);
  nightLights.update(traffic, player, performance.now() / 1000);
  renderer.render(scene, camera);
  if (running) $('kmh').textContent = Math.round(Math.abs(player.speed) * 3.6);

  // auto-lower quality if the device struggles (measured over 3 s windows)
  fpsT += dt; fpsN++;
  if (fpsT > 3) {
    const fps = fpsN / fpsT; fpsT = 0; fpsN = 0;
    if (autoQuality && running && fps < 38 && quality !== 'Low' && now - lastDrop > 6000) { lastDrop = now; applyQuality(order[order.indexOf(quality) + 1]); }
  }
}

init().catch((e) => { console.error(e); $('stage').textContent = 'Failed to load: ' + e.message; });
