import * as THREE from 'three';
import './style.css';
import { GROUPS, CATEGORIES, groupUrl } from './config.js';
import {
  parseTleText,
  computeGmst,
  propagateEci,
  propagateToScene,
  eciToScene,
  geodeticFromEci,
  latLonToScene,
  sunDirectionScene,
  isOccluded,
  EARTH_RADIUS_UNITS,
} from './lib/orbital.js';
import { createScene } from './lib/scene.js';
import { SatelliteSwarm, pickObject } from './lib/swarm.js';
import { FALLBACK_TLES } from './data/fallback.js';

// ---------- Mistral-style pixel logo ----------
const LOGO_MATRIX = [
  [0, 4, 8],
  [0, 1, 4, 7, 8],
  [0, 2, 4, 6, 8],
  [0, 4, 8],
  [0, 4, 8],
];
const LOGO_COLORS = ['#FFD800', '#FFAF00', '#FF8205', '#FF7000', '#FA500F'];
function logoSvg() {
  let rects = '';
  LOGO_MATRIX.forEach((cols, y) => {
    for (const x of cols) {
      rects += `<rect x="${x + 0.08}" y="${y + 0.08}" width="0.84" height="0.84" fill="${LOGO_COLORS[y]}"/>`;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 5" shape-rendering="crispEdges">${rects}</svg>`;
}

// ---------- dom ----------
const $ = (id) => document.getElementById(id);
const dom = {
  clock: $('clock'),
  simState: $('sim-state'),
  simControls: $('sim-controls'),
  syncBtn: $('sync-btn'),
  dataStatus: $('data-status'),
  dataStatusText: $('data-status-text'),
  objCount: $('obj-count'),
  refreshBtn: $('refresh-btn'),
  groupList: $('group-list'),
  search: $('search'),
  searchResults: $('search-results'),
  telemetry: $('telemetry'),
  telemetryTag: $('telemetry-tag'),
  tally: $('tally'),
  labels: $('labels'),
  reticle: $('reticle'),
  reticleLabel: $('reticle-label'),
  loading: $('loading'),
  loadingBar: $('loading-bar-fill'),
  loadingLog: $('loading-log'),
  scene: $('scene'),
};
$('logo-top').innerHTML = logoSvg();
$('logo-loading').innerHTML = logoSvg();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- state ----------
const state = {
  simTimeMs: Date.now(),
  speed: 1,
  lastSpeed: 1,
  swarms: new Map(), // groupId -> SatelliteSwarm
  groupState: new Map(), // groupId -> { status, count }
  selected: null, // { record, groupId }
  tracking: false,
  stationLabels: [], // { div, swarm, index }
};
for (const g of GROUPS) {
  state.groupState.set(g.id, { status: g.enabled ? 'loading' : 'off', count: 0 });
}

// ---------- three setup ----------
let three;
try {
  three = createScene(dom.scene);
} catch (err) {
  dom.loadingLog.innerHTML = '<div class="log-line err">> WEBGL INITIALIZATION FAILED — THIS CONSOLE REQUIRES WEBGL</div>';
  throw err;
}
const { renderer, scene, camera, controls, setSunDirection } = three;

// ---------- selection visuals ----------
const TRAIL_POINTS = 256;
const trailGeometry = new THREE.BufferGeometry();
trailGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((TRAIL_POINTS + 1) * 3), 3));
const trailMaterial = new THREE.LineBasicMaterial({
  color: 0xffd800,
  transparent: true,
  opacity: 0.75,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
const trailLine = new THREE.Line(trailGeometry, trailMaterial);
trailLine.frustumCulled = false;
trailLine.visible = false;
scene.add(trailLine);

const marker = new THREE.Mesh(
  new THREE.RingGeometry(0.07, 0.1, 40),
  new THREE.MeshBasicMaterial({
    color: 0xffd800,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  }),
);
marker.visible = false;
scene.add(marker);

const beamGeometry = new THREE.BufferGeometry();
beamGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
const beam = new THREE.Line(
  beamGeometry,
  new THREE.LineBasicMaterial({
    color: 0xff7000,
    transparent: true,
    opacity: 0.35,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }),
);
beam.frustumCulled = false;
beam.visible = false;
scene.add(beam);

// ---------- data loading ----------
async function fetchGroupText(group) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(groupUrl(group.id), { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!/(^|\n)1 /.test(text)) throw new Error('no TLE data');
    return text;
  } finally {
    clearTimeout(timeout);
  }
}

async function loadOneGroup(group, { initial = false } = {}) {
  const gs = state.groupState.get(group.id);
  gs.status = 'loading';
  renderGroupRow(group);
  updateDataStatus();

  let records = null;
  let source = 'live';
  try {
    const text = await fetchGroupText(group);
    records = parseTleText(text);
    if (!records.length) throw new Error('parse failed');
  } catch {
    const fallback = FALLBACK_TLES[group.id];
    if (fallback) {
      records = parseTleText(fallback);
      source = 'fallback';
    } else {
      gs.status = 'error';
      gs.count = 0;
      group.enabled = false;
      renderGroupRow(group);
      updateDataStatus();
      if (initial) logLoading(`ACQUIRING TLE · ${group.label} ··· FAILED`, 'err');
      return;
    }
  }

  const existing = state.swarms.get(group.id);
  if (existing) {
    scene.remove(existing.points);
    existing.dispose();
  }
  const swarm = new SatelliteSwarm(records, CATEGORIES[group.category]);
  swarm.setViewportHeight(dom.scene.clientHeight);
  swarm.setActive(group.enabled);
  scene.add(swarm.points);
  state.swarms.set(group.id, swarm);

  gs.status = source;
  gs.count = records.length;
  renderGroupRow(group);
  updateDataStatus();
  updateObjCount();
  updateTally();
  if (group.category === 'station') rebuildStationLabels();
  if (initial) {
    logLoading(
      `ACQUIRING TLE · ${group.label} ··· ${records.length} OBJECTS${source === 'fallback' ? ' · CACHE' : ''}`,
      source === 'fallback' ? 'warn' : 'ok',
    );
  }
}

async function loadGroups(groups, { initial = false } = {}) {
  const queue = [...groups];
  const worker = async () => {
    while (queue.length) {
      const group = queue.shift();
      await loadOneGroup(group, { initial });
      if (initial) progressLoading();
      await sleep(300); // respect CelesTrak rate limits
    }
  };
  await Promise.all(Array.from({ length: 3 }, worker));
}

async function toggleGroup(group, enabled) {
  group.enabled = enabled;
  let swarm = state.swarms.get(group.id);
  if (enabled && !swarm) {
    await loadOneGroup(group);
    swarm = state.swarms.get(group.id);
  }
  const gs = state.groupState.get(group.id);
  if (swarm && gs.status !== 'error') swarm.setActive(enabled);
  if (!enabled && !swarm) gs.status = 'off';
  renderGroupRow(group);
  updateDataStatus();
  updateObjCount();
  updateTally();
  if (group.category === 'station') rebuildStationLabels();
}

// ---------- group list ui ----------
function buildGroupList() {
  dom.groupList.innerHTML = '';
  for (const group of GROUPS) {
    const cat = CATEGORIES[group.category];
    const row = document.createElement('label');
    row.className = 'group-row';
    row.id = `group-row-${group.id}`;
    row.innerHTML = `
      <input type="checkbox" ${group.enabled ? 'checked' : ''} />
      <span class="g-dot" style="background:${cat.color};color:${cat.color}"></span>
      <span class="g-label">${group.label}</span>
      ${group.heavy ? '<span class="g-heavy">LARGE</span>' : ''}
      <span class="g-status"></span>
      <span class="g-count">—</span>
    `;
    const input = row.querySelector('input');
    input.addEventListener('change', () => toggleGroup(group, input.checked));
    dom.groupList.appendChild(row);
  }
  for (const group of GROUPS) renderGroupRow(group);
}

function renderGroupRow(group) {
  const row = document.getElementById(`group-row-${group.id}`);
  if (!row) return;
  const gs = state.groupState.get(group.id);
  row.classList.toggle('off', !group.enabled);
  row.querySelector('input').checked = group.enabled;
  const statusEl = row.querySelector('.g-status');
  const countEl = row.querySelector('.g-count');
  statusEl.className = 'g-status';
  switch (gs.status) {
    case 'loading':
      statusEl.textContent = '···';
      countEl.textContent = '—';
      break;
    case 'error':
      statusEl.textContent = 'ERR';
      statusEl.classList.add('err');
      countEl.textContent = '0';
      break;
    case 'fallback':
      statusEl.textContent = 'CACHE';
      statusEl.classList.add('fb');
      countEl.textContent = gs.count.toLocaleString();
      break;
    case 'live':
      statusEl.textContent = '';
      countEl.textContent = gs.count.toLocaleString();
      break;
    default:
      statusEl.textContent = '';
      countEl.textContent = '—';
  }
}

// ---------- status / counts ----------
function activeSwarms() {
  return [...state.swarms.values()].filter((s) => s.active);
}

function updateDataStatus() {
  const enabledStates = GROUPS.filter((g) => g.enabled).map((g) => state.groupState.get(g.id).status);
  let cls = 'live';
  let text = 'TLE LINK · LIVE · CELESTRAK';
  if (!enabledStates.length) {
    cls = 'offline';
    text = 'TLE LINK · NO GROUPS ENABLED';
  } else if (enabledStates.some((s) => s === 'loading')) {
    cls = '';
    text = 'TLE LINK ··· ACQUIRING';
  } else if (enabledStates.every((s) => s === 'fallback' || s === 'error')) {
    cls = 'offline';
    text = 'TLE LINK · OFFLINE CACHE';
  } else if (enabledStates.some((s) => s === 'fallback' || s === 'error')) {
    cls = 'degraded';
    text = 'TLE LINK · DEGRADED · PARTIAL CACHE';
  }
  dom.dataStatus.className = cls;
  dom.dataStatusText.textContent = text;
}

function updateObjCount() {
  const total = activeSwarms().reduce((n, s) => n + s.records.length, 0);
  dom.objCount.innerHTML = `TRACKED ··· <b>${total.toLocaleString()}</b>`;
}

function updateTally() {
  const totals = {};
  for (const swarm of activeSwarms()) {
    const key = swarm.category.label;
    totals[key] = (totals[key] || 0) + swarm.records.length;
  }
  dom.tally.innerHTML = Object.values(CATEGORIES)
    .map((cat) => {
      const n = totals[cat.label] || 0;
      return `<span class="tally-item" style="${n ? '' : 'opacity:0.35'}"><span class="g-dot" style="background:${cat.color};color:${cat.color}"></span>${cat.label} <b>${n.toLocaleString()}</b></span>`;
    })
    .join('');
}

// ---------- clock / sim speed ----------
function updateClock() {
  const iso = new Date(state.simTimeMs).toISOString();
  dom.clock.textContent = `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
  dom.simState.textContent =
    state.speed === 0 ? 'SIMULATION PAUSED' : state.speed === 1 ? 'REAL-TIME SYNC' : `SIMULATION ×${state.speed}`;
}

function setSpeed(speed) {
  if (speed !== 0) state.lastSpeed = speed;
  state.speed = speed;
  dom.simControls.querySelectorAll('button[data-speed]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.speed) === speed);
  });
  updateClock();
}

function togglePause() {
  if (state.speed === 0) setSpeed(state.lastSpeed || 1);
  else setSpeed(0);
}

dom.simControls.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-speed]');
  if (!btn) return;
  const speed = Number(btn.dataset.speed);
  if (speed === 0) togglePause();
  else setSpeed(speed);
});
dom.syncBtn.addEventListener('click', () => {
  state.simTimeMs = Date.now();
  updateClock();
});
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.key === 'Escape') {
    clearSelection();
    dom.searchResults.hidden = true;
  }
});

// ---------- selection ----------
function categoryOf(groupId) {
  const group = GROUPS.find((g) => g.id === groupId);
  return CATEGORIES[group ? group.category : 'satellite'];
}

function selectRecord(record, groupId) {
  state.selected = { record, groupId };
  state.tracking = false;
  const cat = categoryOf(groupId);
  trailMaterial.color.set(cat.color);
  marker.material.color.set(cat.color);
  trailLine.visible = true;
  marker.visible = true;
  beam.visible = true;
  dom.reticle.hidden = false;
  renderTelemetry();
}

function clearSelection() {
  state.selected = null;
  state.tracking = false;
  trailLine.visible = false;
  marker.visible = false;
  beam.visible = false;
  dom.reticle.hidden = true;
  renderTelemetry();
}

function toggleTracking() {
  if (!state.selected) return;
  state.tracking = !state.tracking;
  const btn = $('track-btn');
  if (btn) btn.classList.toggle('active', state.tracking);
}

// ---------- telemetry ----------
const selPos = {};
const selGeodetic = { latDeg: 0, lonDeg: 0, altKm: 0 };
let selVelocity = 0;

function renderTelemetry() {
  const sel = state.selected;
  if (!sel) {
    dom.telemetryTag.textContent = 'STANDBY';
    dom.telemetry.innerHTML = `<div class="telemetry-empty"><p>NO TARGET SELECTED</p><p class="dim">CLICK AN OBJECT IN THE VIEWPORT<br />OR USE CATALOG SEARCH</p></div>`;
    return;
  }
  const { record } = sel;
  const cat = categoryOf(sel.groupId);
  const group = GROUPS.find((g) => g.id === sel.groupId);
  const cached = state.groupState.get(sel.groupId)?.status === 'fallback';
  dom.telemetryTag.textContent = 'LOCKED';
  dom.telemetry.innerHTML = `
    <div class="t-name">${escapeHtml(record.name)}</div>
    <div class="t-sub">NORAD ${escapeHtml(record.noradId)} · ${escapeHtml(group ? group.label : '')}</div>
    <div class="t-cat" style="color:${cat.color}"><span class="g-dot" style="background:${cat.color}"></span>${cat.label}</div>
    <div class="t-grid">
      <div class="t-cell"><label>ALTITUDE</label><div class="val" id="t-alt">---<small>KM</small></div></div>
      <div class="t-cell"><label>VELOCITY</label><div class="val" id="t-vel">---<small>KM/S</small></div></div>
      <div class="t-cell"><label>LATITUDE</label><div class="val" id="t-lat">---<small>°</small></div></div>
      <div class="t-cell"><label>LONGITUDE</label><div class="val" id="t-lon">---<small>°</small></div></div>
      <div class="t-cell"><label>INCLINATION</label><div class="val">${record.inclinationDeg.toFixed(2)}<small>°</small></div></div>
      <div class="t-cell"><label>PERIOD</label><div class="val">${record.periodMin.toFixed(1)}<small>MIN</small></div></div>
      <div class="t-cell"><label>APOGEE</label><div class="val">${Math.round(record.apogeeKm).toLocaleString()}<small>KM</small></div></div>
      <div class="t-cell"><label>PERIGEE</label><div class="val">${Math.round(record.perigeeKm).toLocaleString()}<small>KM</small></div></div>
      <div class="t-cell"><label>ECCENTRICITY</label><div class="val">${record.eccentricity.toFixed(4)}</div></div>
      <div class="t-cell"><label>MEAN MOTION</label><div class="val">${record.meanMotionRevDay.toFixed(2)}<small>REV/D</small></div></div>
      <div class="t-cell wide"><label>TLE EPOCH · AGE</label><div class="val" style="font-size:11px">${record.epoch.toISOString().slice(0, 16).replace('T', ' ')} UTC · <span id="t-age">---</span></div></div>
    </div>
    <div class="t-actions">
      <button type="button" class="btn" id="track-btn">◎ TRACK</button>
      <button type="button" class="btn" id="clear-btn">✕ CLEAR</button>
    </div>
    <div class="t-note">POSITION PROPAGATED IN REAL TIME WITH SGP4 FROM LATEST NORAD TWO-LINE ELEMENTS.${cached ? ' DATA FROM OFFLINE CACHE.' : ''}</div>
  `;
  $('track-btn').addEventListener('click', toggleTracking);
  $('clear-btn').addEventListener('click', clearSelection);
  updateTelemetryValues();
}

function updateTelemetryValues() {
  const sel = state.selected;
  if (!sel) return;
  const alt = $('t-alt');
  if (!alt) return;
  alt.innerHTML = `${selGeodetic.altKm.toFixed(0)}<small>KM</small>`;
  $('t-vel').innerHTML = `${selVelocity.toFixed(2)}<small>KM/S</small>`;
  $('t-lat').innerHTML = `${selGeodetic.latDeg.toFixed(2)}<small>°</small>`;
  $('t-lon').innerHTML = `${selGeodetic.lonDeg.toFixed(2)}<small>°</small>`;
  const ageH = (state.simTimeMs - sel.record.epoch.getTime()) / 3600000;
  $('t-age').textContent = `${ageH < 0 ? '-' : ''}${Math.abs(ageH).toFixed(1)} H`;
}

// ---------- per-frame selection update ----------
const trailPoint = {};
const surfacePoint = {};
function updateSelection(simDate, gmst) {
  const sel = state.selected;
  if (!sel) return;
  const pv = propagateEci(sel.record, simDate);
  if (!pv) {
    dom.reticle.style.display = 'none';
    return;
  }
  const pos = eciToScene(pv.position, gmst, selPos);
  selVelocity = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
  const geo = geodeticFromEci(pv.position, gmst);
  selGeodetic.latDeg = geo.latDeg;
  selGeodetic.lonDeg = geo.lonDeg;
  selGeodetic.altKm = geo.altKm;

  // orbit trail: one full period centered on now
  const T = sel.record.periodMin * 60000;
  const t0 = state.simTimeMs - T / 2;
  const arr = trailGeometry.attributes.position.array;
  let last = { x: 0, y: 0, z: 0 };
  for (let i = 0; i <= TRAIL_POINTS; i++) {
    const t = new Date(t0 + (T * i) / TRAIL_POINTS);
    const sp = propagateToScene(sel.record, t, computeGmst(t), trailPoint);
    if (sp) last = { x: sp.x, y: sp.y, z: sp.z };
    arr[i * 3] = last.x;
    arr[i * 3 + 1] = last.y;
    arr[i * 3 + 2] = last.z;
  }
  trailGeometry.attributes.position.needsUpdate = true;

  // ground marker + downlink beam
  const surface = latLonToScene(geo.latDeg, geo.lonDeg, EARTH_RADIUS_UNITS * 1.001, surfacePoint);
  marker.position.set(surface.x, surface.y, surface.z);
  marker.lookAt(surface.x * 2, surface.y * 2, surface.z * 2);
  const beamArr = beamGeometry.attributes.position.array;
  beamArr[0] = pos.x; beamArr[1] = pos.y; beamArr[2] = pos.z;
  beamArr[3] = surface.x; beamArr[4] = surface.y; beamArr[5] = surface.z;
  beamGeometry.attributes.position.needsUpdate = true;

  updateReticle(pos);

  if (state.tracking) {
    controls.target.lerp(new THREE.Vector3(pos.x, pos.y, pos.z), 0.25);
  }
}

// ---------- screen projection: reticle + labels ----------
const projVec = new THREE.Vector3();
function projectToScreen(pos) {
  projVec.set(pos.x, pos.y, pos.z).project(camera);
  return {
    x: (projVec.x * 0.5 + 0.5) * window.innerWidth,
    y: (-projVec.y * 0.5 + 0.5) * window.innerHeight,
    visible: projVec.z > -1 && projVec.z < 1,
  };
}

function updateReticle(pos) {
  const s = projectToScreen(pos);
  if (!s.visible || isOccluded(camera.position, pos)) {
    dom.reticle.style.display = 'none';
    return;
  }
  dom.reticle.style.display = 'block';
  dom.reticle.style.left = `${s.x}px`;
  dom.reticle.style.top = `${s.y}px`;
  dom.reticleLabel.textContent = `${state.selected.record.name} · ${selGeodetic.altKm.toFixed(0)} KM`;
}

function rebuildStationLabels() {
  for (const entry of state.stationLabels) entry.div.remove();
  state.stationLabels = [];
  for (const group of GROUPS) {
    if (group.category !== 'station' || !group.enabled) continue;
    const swarm = state.swarms.get(group.id);
    if (!swarm) continue;
    swarm.records.forEach((record, index) => {
      const div = document.createElement('div');
      div.className = 'obj-label';
      div.textContent = record.name;
      dom.labels.appendChild(div);
      state.stationLabels.push({ div, swarm, index });
    });
  }
}

const labelPos = {};
function updateLabels() {
  for (const entry of state.stationLabels) {
    if (!entry.swarm.active) {
      entry.div.style.display = 'none';
      continue;
    }
    const o = entry.index * 3;
    const arr = entry.swarm.positions;
    labelPos.x = arr[o];
    labelPos.y = arr[o + 1];
    labelPos.z = arr[o + 2];
    if (labelPos.x >= 1e6) {
      entry.div.style.display = 'none';
      continue;
    }
    const s = projectToScreen(labelPos);
    if (!s.visible || isOccluded(camera.position, labelPos)) {
      entry.div.style.display = 'none';
      continue;
    }
    entry.div.style.display = 'block';
    entry.div.style.left = `${s.x}px`;
    entry.div.style.top = `${s.y}px`;
  }
}

// ---------- picking ----------
let pointerDown = null;
renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDown = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!pointerDown) return;
  const dist = Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y);
  pointerDown = null;
  if (dist > 5) return; // drag, not click
  const rect = renderer.domElement.getBoundingClientRect();
  const hit = pickObject(activeSwarms(), camera, e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height);
  if (hit) {
    const entry = [...state.swarms.entries()].find(([, s]) => s === hit.swarm);
    selectRecord(hit.record, entry ? entry[0] : null);
  }
});

let lastHoverCheck = 0;
renderer.domElement.addEventListener('pointermove', (e) => {
  const now = performance.now();
  if (now - lastHoverCheck < 160) return;
  lastHoverCheck = now;
  const rect = renderer.domElement.getBoundingClientRect();
  const hit = pickObject(activeSwarms(), camera, e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, 10);
  renderer.domElement.style.cursor = hit ? 'pointer' : 'grab';
});

// ---------- search ----------
let currentResults = [];
let searchTimer = null;
dom.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 120);
});
dom.search.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && currentResults.length) {
    selectRecord(currentResults[0].record, currentResults[0].groupId);
    dom.searchResults.hidden = true;
    dom.search.value = '';
    currentResults = [];
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.search-wrap')) dom.searchResults.hidden = true;
});

function searchRank(record, q) {
  const name = record.name.toLowerCase();
  if (record.noradId === q) return 0;
  if (name.startsWith(q)) return 1;
  if (name.includes(q)) return 2;
  return 3;
}

function runSearch() {
  const q = dom.search.value.trim().toLowerCase();
  if (!q) {
    dom.searchResults.hidden = true;
    currentResults = [];
    return;
  }
  const matches = [];
  for (const [groupId, swarm] of state.swarms) {
    for (const record of swarm.records) {
      if (record.name.toLowerCase().includes(q) || record.noradId.includes(q)) {
        matches.push({ record, groupId });
      }
    }
  }
  matches.sort((a, b) => searchRank(a.record, q) - searchRank(b.record, q));
  currentResults = matches.slice(0, 8);
  dom.searchResults.innerHTML = currentResults.length
    ? currentResults
        .map(
          ({ record }, i) =>
            `<button type="button" class="search-result" data-i="${i}"><span class="sr-name">${escapeHtml(record.name)}</span><span class="sr-id">${escapeHtml(record.noradId)}</span></button>`,
        )
        .join('')
    : '<div class="search-empty">NO MATCHES IN LOADED CATALOG</div>';
  dom.searchResults.hidden = false;
  dom.searchResults.querySelectorAll('.search-result').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { record, groupId } = currentResults[Number(btn.dataset.i)];
      selectRecord(record, groupId);
      dom.searchResults.hidden = true;
      dom.search.value = '';
      currentResults = [];
    });
  });
}

// ---------- loading overlay ----------
let loadingDone = 0;
let loadingTotal = 1;
function logLoading(text, cls) {
  const div = document.createElement('div');
  div.className = `log-line ${cls || ''}`;
  div.textContent = `> ${text}`;
  dom.loadingLog.appendChild(div);
  while (dom.loadingLog.children.length > 8) dom.loadingLog.firstChild.remove();
}
function progressLoading() {
  loadingDone++;
  dom.loadingBar.style.width = `${Math.min(100, (loadingDone / loadingTotal) * 100)}%`;
}

// ---------- refresh ----------
dom.refreshBtn.addEventListener('click', async () => {
  dom.refreshBtn.disabled = true;
  await loadGroups(GROUPS.filter((g) => g.enabled));
  dom.refreshBtn.disabled = false;
  updateObjCount();
  updateTally();
});

window.addEventListener('resize', () => {
  for (const swarm of state.swarms.values()) swarm.setViewportHeight(dom.scene.clientHeight);
});

// ---------- main loop ----------
let lastFrameMs = performance.now();
let lastPosUpdateMs = 0;
let lastUiUpdateMs = 0;
const sunTmp = {};
const originVec = new THREE.Vector3();
const trackVec = new THREE.Vector3();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(now - lastFrameMs, 120);
  lastFrameMs = now;
  state.simTimeMs += dt * state.speed;
  const simDate = new Date(state.simTimeMs);
  const gmst = computeGmst(simDate);

  setSunDirection(sunDirectionScene(simDate, sunTmp));

  const swarms = activeSwarms();
  const total = swarms.reduce((n, s) => n + s.records.length, 0);
  const minInterval = total > 6000 ? 45 : 0;
  if (now - lastPosUpdateMs >= minInterval) {
    for (const swarm of swarms) swarm.update(simDate, gmst);
    lastPosUpdateMs = now;
  }

  updateSelection(simDate, gmst);
  updateLabels();

  if (state.tracking && state.selected) {
    // target follows selected object (set in updateSelection)
  } else {
    controls.target.lerp(originVec, 0.1);
  }
  controls.update();

  if (now - lastUiUpdateMs > 200) {
    updateClock();
    updateTelemetryValues();
    lastUiUpdateMs = now;
  }

  renderer.render(scene, camera);
}

// ---------- init ----------
async function init() {
  buildGroupList();
  updateTally();
  updateObjCount();
  updateDataStatus();
  updateClock();
  setSpeed(1);

  const initialGroups = GROUPS.filter((g) => g.enabled);
  loadingTotal = initialGroups.length || 1;
  logLoading('MISTRAL ORBITAL COMMAND · BOOT SEQUENCE', '');
  logLoading('ESTABLISHING UPLINK TO CELESTRAK/NORAD ···', '');
  await loadGroups(initialGroups, { initial: true });
  logLoading('CATALOG ONLINE · RENDERING ORBITAL PICTURE', 'ok');
  progressLoading();
  setTimeout(() => dom.loading.classList.add('hidden'), 400);
  requestAnimationFrame(frame);
}

init();

// debug/console handle for tinkering in devtools
window.__orbitalCommand = { state, scene, camera, renderer, controls, activeSwarms, selectRecord };
