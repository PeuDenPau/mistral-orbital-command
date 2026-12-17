import * as satellite from 'satellite.js';

export const EARTH_RADIUS_KM = 6371;
export const KM_PER_UNIT = 1000;
export const EARTH_RADIUS_UNITS = EARTH_RADIUS_KM / KM_PER_UNIT;
export const MU_EARTH = 398600.4418; // km^3/s^2

const DEG = Math.PI / 180;

export function computeGmst(date) {
  return satellite.gstime(date);
}

function tleEpochDate(satrec) {
  const yr = satrec.epochyr;
  const year = yr < 57 ? 2000 + yr : 1900 + yr;
  return new Date(Date.UTC(year, 0, 1) + (satrec.epochdays - 1) * 86400000);
}

function makeRecord(name, line1, line2, satrec) {
  const nRadSec = satrec.no / 60;
  const semiMajorKm = Math.cbrt(MU_EARTH / (nRadSec * nRadSec));
  const eccentricity = satrec.ecco;
  return {
    name,
    noradId: line1.slice(2, 7).trim(),
    line1,
    line2,
    satrec,
    inclinationDeg: satellite.radiansToDegrees(satrec.inclo),
    raanDeg: satellite.radiansToDegrees(satrec.nodeo),
    eccentricity,
    periodMin: (2 * Math.PI) / satrec.no,
    meanMotionRevDay: (satrec.no * 1440) / (2 * Math.PI),
    semiMajorKm,
    apogeeKm: semiMajorKm * (1 + eccentricity) - EARTH_RADIUS_KM,
    perigeeKm: semiMajorKm * (1 - eccentricity) - EARTH_RADIUS_KM,
    epoch: tleEpochDate(satrec),
  };
}

export function parseTleText(text) {
  const lines = String(text).split(/\r?\n/);
  const records = [];
  let name = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('1 ')) {
      const line1 = line;
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const line2 = (lines[j] || '').trimEnd();
      if (!line2.startsWith('2 ')) continue;
      i = j;
      try {
        const satrec = satellite.twoline2satrec(line1, line2);
        if (!satrec || satrec.error || !(satrec.no > 0)) continue;
        records.push(makeRecord(name || `OBJECT ${line1.slice(2, 7).trim()}`, line1, line2, satrec));
      } catch {
        // skip malformed element sets
      }
      name = '';
    } else if (!line.startsWith('2 ')) {
      name = line.trim();
    }
  }
  return records;
}

export function propagateEci(record, date) {
  try {
    const pv = satellite.propagate(record.satrec, date);
    if (!pv || !pv.position || typeof pv.position.x !== 'number') return null;
    if (!Number.isFinite(pv.position.x) || !Number.isFinite(pv.position.y) || !Number.isFinite(pv.position.z)) return null;
    return pv;
  } catch {
    return null;
  }
}

export function ecfToScene(ecf, out = {}) {
  out.x = ecf.x / KM_PER_UNIT;
  out.y = ecf.z / KM_PER_UNIT;
  out.z = -ecf.y / KM_PER_UNIT;
  return out;
}

export function eciToScene(posEci, gmst, out = {}) {
  return ecfToScene(satellite.eciToEcf(posEci, gmst), out);
}

export function propagateToScene(record, date, gmst, out = {}) {
  const pv = propagateEci(record, date);
  if (!pv) return null;
  return eciToScene(pv.position, gmst, out);
}

export function geodeticFromEci(posEci, gmst) {
  const g = satellite.eciToGeodetic(posEci, gmst);
  return {
    latDeg: satellite.radiansToDegrees(g.latitude),
    lonDeg: satellite.radiansToDegrees(g.longitude),
    altKm: g.height,
  };
}

export function latLonToScene(latDeg, lonDeg, radiusUnits, out = {}) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const cosLat = Math.cos(lat);
  out.x = radiusUnits * cosLat * Math.cos(lon);
  out.y = radiusUnits * Math.sin(lat);
  out.z = -radiusUnits * cosLat * Math.sin(lon);
  return out;
}

export function sunDirectionScene(date, out = {}) {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) * DEG;
  const g = (357.528 + 0.9856003 * n) * DEG;
  const lambda = L + 1.915 * DEG * Math.sin(g) + 0.02 * DEG * Math.sin(2 * g);
  const eps = (23.439 - 0.0000004 * n) * DEG;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const eci = {
    x: Math.cos(ra) * Math.cos(dec),
    y: Math.sin(ra) * Math.cos(dec),
    z: Math.sin(dec),
  };
  const ecf = satellite.eciToEcf(eci, computeGmst(date));
  out.x = ecf.x;
  out.y = ecf.z;
  out.z = -ecf.y;
  const len = Math.hypot(out.x, out.y, out.z) || 1;
  out.x /= len;
  out.y /= len;
  out.z /= len;
  return out;
}

export function isOccluded(cam, p, radiusUnits = EARTH_RADIUS_UNITS) {
  const dx = p.x - cam.x;
  const dy = p.y - cam.y;
  const dz = p.z - cam.z;
  const a = dx * dx + dy * dy + dz * dz;
  if (a === 0) return false;
  const b = 2 * (cam.x * dx + cam.y * dy + cam.z * dz);
  const c = cam.x * cam.x + cam.y * cam.y + cam.z * cam.z - radiusUnits * radiusUnits;
  let disc = b * b - 4 * a * c;
  if (disc < 0) return false;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  return (t1 > 0 && t1 < 1) || (t2 > 0 && t2 < 1);
}
