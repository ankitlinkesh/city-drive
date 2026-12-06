import * as THREE from '../lib/three.js';
import { loadAssets, buildCity } from './world.js';
import { Traffic } from './traffic.js';
import { People } from './people.js';
import { Player, Input, ChaseCam } from './player.js';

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
const sky = new THREE.Color(0xbcd3e6);
scene.background = (() => {
  const c = document.createElement('canvas'); c.width = 2; c.height = 256;
  const g = c.getContext('2d'), grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#6f9fcf'); grd.addColorStop(0.62, '#bcd3e6'); grd.addColorStop(1, '#dfe8ee');
  g.fillStyle = grd; g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
scene.fog = new THREE.Fog(sky, 90, 330);

const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 340);
scene.add(new THREE.HemisphereLight(0xdfefff, 0x6b7a52, 1.35));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.6);
const SUN_OFF = new THREE.Vector3(38, 70, 26);
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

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
async function init() {
  const assets = await loadAssets((f) => { $('loadPct').textContent = Math.round(f * 100); $('barFill').style.width = f * 100 + '%'; });
  $('loadText').textContent = 'Building city…';
  await new Promise(requestAnimationFrame);
  world = buildCity(scene, assets);
  traffic = new Traffic(scene, touch ? 20 : 30, world.signals);
  people = new People(scene, touch ? 55 : 110, world.sidewalkPaths);
  player = new Player(scene);
  input = new Input();
  chase = new ChaseCam(camera);
  input.onKey = (code) => { if (code === 'KeyC') chase.next(); if (code === 'KeyR') player.reset(); };
  applyQuality(quality);
  // compile shaders before the first frame of play
  traffic.render(); people.render(); chase.update(0.016, player);
  renderer.compile(scene, camera);
  $('loadText').hidden = true; $('bar').hidden = true; $('help').hidden = false;
  renderer.setAnimationLoop(frame);
}

$('btnStart').addEventListener('click', async () => {
  $('overlay').hidden = true; $('hud').hidden = false; $('touch').hidden = !touch;
  running = true;
  if (touch) {
    try { await document.documentElement.requestFullscreen?.(); await screen.orientation?.lock?.('landscape'); } catch { /* not supported: fine */ }
  }
});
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
  chase.update(dt, player);
  if (sun.castShadow) {
    sun.target.position.copy(player.pos);
    sun.position.copy(player.pos).add(SUN_OFF);
  } else sun.position.copy(SUN_OFF);
  renderer.render(scene, camera);
  if (running) $('kmh').textContent = Math.round(Math.abs(player.speed) * 3.6);

  // auto-lower quality if the device struggles (measured over 3 s windows)
  fpsT += dt; fpsN++;
  if (fpsT > 3) {
    const fps = fpsN / fpsT; fpsT = 0; fpsN = 0;
    if (autoQuality && running && fps < 38 && quality !== 'Low' && now - lastDrop > 6000) { lastDrop = now; applyQuality(order[order.indexOf(quality) + 1]); }
  }
}

init().catch((e) => { console.error(e); $('loadText').textContent = 'Failed to load: ' + e.message; });
