import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTleText,
  propagateEci,
  propagateToScene,
  eciToScene,
  geodeticFromEci,
  latLonToScene,
  sunDirectionScene,
  isOccluded,
  computeGmst,
  EARTH_RADIUS_KM,
  KM_PER_UNIT,
} from '../src/lib/orbital.js';

// Live ISS (ZARYA) TLE fetched from CelesTrak, epoch 2026-12-17T12:20:24Z
const ISS_TLE = [
  'ISS (ZARYA)',
  '1 25544U 98067A   26351.51417285  .00004360  00000+0  84590-4 0  9992',
  '2 25544  51.6314 112.7510 0006962 138.7436 221.4080 15.49907948600171',
].join('\r\n');

test('parseTleText parses a named 3-line TLE with CRLF endings', () => {
  const records = parseTleText(ISS_TLE);
  assert.equal(records.length, 1);
  const r = records[0];
  assert.equal(r.name, 'ISS (ZARYA)');
  assert.equal(r.noradId, '25544');
  assert.ok(Math.abs(r.inclinationDeg - 51.6314) < 0.01);
  assert.ok(Math.abs(r.periodMin - 92.9) < 0.1, `period ${r.periodMin}`);
  assert.ok(Math.abs(r.eccentricity - 0.0006962) < 1e-7);
  assert.ok(r.apogeeKm > 350 && r.apogeeKm < 500, `apogee ${r.apogeeKm}`);
  assert.ok(r.perigeeKm > 350 && r.perigeeKm < 500, `perigee ${r.perigeeKm}`);
});

test('parseTleText derives the correct epoch date', () => {
  const [r] = parseTleText(ISS_TLE);
  assert.equal(r.epoch.getUTCFullYear(), 2026);
  assert.equal(r.epoch.getUTCMonth(), 11); // December
  assert.equal(r.epoch.getUTCDate(), 17);
  assert.equal(r.epoch.getUTCHours(), 12);
});

test('parseTleText handles nameless 2-line sets and skips garbage', () => {
  const text = [
    '1 25544U 98067A   26351.51417285  .00004360  00000+0  84590-4 0  9992',
    '2 25544  51.6314 112.7510 0006962 138.7436 221.4080 15.49907948600171',
    'not a tle line',
    '1 bad',
    '2 bad',
    '',
  ].join('\n');
  const records = parseTleText(text);
  assert.equal(records.length, 1);
  assert.match(records[0].name, /25544/);
});

test('propagateEci returns a finite LEO position near the TLE epoch', () => {
  const [r] = parseTleText(ISS_TLE);
  const pv = propagateEci(r, r.epoch);
  assert.ok(pv, 'propagation should succeed');
  const radius = Math.hypot(pv.position.x, pv.position.y, pv.position.z);
  assert.ok(radius > EARTH_RADIUS_KM + 300 && radius < EARTH_RADIUS_KM + 600, `radius ${radius}`);
  const speed = Math.hypot(pv.velocity.x, pv.velocity.y, pv.velocity.z);
  assert.ok(speed > 7 && speed < 8, `speed ${speed} km/s`);
});

test('scene mapping round-trips: ECI -> scene -> ECEF geocentric lat/lon -> scene', () => {
  const [r] = parseTleText(ISS_TLE);
  const gmst = computeGmst(r.epoch);
  const pv = propagateEci(r, r.epoch);
  const scene = eciToScene(pv.position, gmst);

  // inverse axis swap back to ECEF km
  const ecef = { x: scene.x * KM_PER_UNIT, y: -scene.z * KM_PER_UNIT, z: scene.y * KM_PER_UNIT };
  const rKm = Math.hypot(ecef.x, ecef.y, ecef.z);
  const latDeg = Math.asin(ecef.z / rKm) * (180 / Math.PI);
  const lonDeg = Math.atan2(ecef.y, ecef.x) * (180 / Math.PI);

  const back = latLonToScene(latDeg, lonDeg, rKm / KM_PER_UNIT);
  assert.ok(Math.abs(back.x - scene.x) < 1e-9);
  assert.ok(Math.abs(back.y - scene.y) < 1e-9);
  assert.ok(Math.abs(back.z - scene.z) < 1e-9);
});

test('geodeticFromEci returns sane ISS altitude and lat/lon ranges', () => {
  const [r] = parseTleText(ISS_TLE);
  const gmst = computeGmst(r.epoch);
  const pv = propagateEci(r, r.epoch);
  const geo = geodeticFromEci(pv.position, gmst);
  assert.ok(geo.altKm > 300 && geo.altKm < 600, `alt ${geo.altKm}`);
  assert.ok(Math.abs(geo.latDeg) <= 51.7, `lat ${geo.latDeg} must be within ISS inclination`);
  assert.ok(geo.lonDeg >= -180 && geo.lonDeg <= 180);
});

test('propagateToScene places the ISS above the Earth surface', () => {
  const [r] = parseTleText(ISS_TLE);
  const gmst = computeGmst(r.epoch);
  const p = propagateToScene(r, r.epoch, gmst);
  const radiusUnits = Math.hypot(p.x, p.y, p.z);
  assert.ok(radiusUnits > 6.6 && radiusUnits < 7.0, `scene radius ${radiusUnits}`);
});

test('sunDirectionScene returns a unit vector', () => {
  const s = sunDirectionScene(new Date('2026-12-17T12:00:00Z'));
  const len = Math.hypot(s.x, s.y, s.z);
  assert.ok(Math.abs(len - 1) < 1e-9, `length ${len}`);
});

test('isOccluded detects Earth blocking the view', () => {
  const cam = { x: 20, y: 0, z: 0 };
  assert.equal(isOccluded(cam, { x: -20, y: 0, z: 0 }), true, 'far side must be occluded');
  assert.equal(isOccluded(cam, { x: 10, y: 0, z: 0 }), false, 'near side must be visible');
  assert.equal(isOccluded(cam, { x: 0, y: 0, z: 20 }), false, 'side point must be visible');
  assert.equal(isOccluded(cam, { x: 5, y: 0, z: 20 }), false, 'near-side off-axis point must be visible');
  assert.equal(isOccluded(cam, { x: -15, y: 0, z: -5 }), true, 'point behind Earth limb must be occluded');
});
