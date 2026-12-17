export const CELESTRAK_BASE = 'https://celestrak.org/NORAD/elements/gp.php';

export const CATEGORIES = {
  station:       { label: 'STATIONS',       color: '#ffffff', size: 0.20 },
  satellite:     { label: 'PAYLOADS',       color: '#ff7000', size: 0.115 },
  nav:           { label: 'NAVIGATION',     color: '#ffd800', size: 0.135 },
  science:       { label: 'SCIENCE / WX',   color: '#ffaf00', size: 0.115 },
  constellation: { label: 'CONSTELLATIONS', color: '#ffe3a3', size: 0.095 },
  debris:        { label: 'DEBRIS',         color: '#ff3b30', size: 0.115 },
};

export const GROUPS = [
  { id: 'stations',           label: 'SPACE STATIONS',     category: 'station',       enabled: true  },
  { id: 'last-30-days',       label: 'LAUNCHES · 30D',     category: 'satellite',     enabled: false },
  { id: 'weather',            label: 'WEATHER',            category: 'science',       enabled: true  },
  { id: 'goes',               label: 'GOES',               category: 'science',       enabled: false },
  { id: 'resource',           label: 'EARTH RESOURCES',    category: 'science',       enabled: false },
  { id: 'science',            label: 'SPACE SCIENCE',      category: 'science',       enabled: false },
  { id: 'geo',                label: 'GEOSTATIONARY BELT', category: 'satellite',     enabled: true  },
  { id: 'gps-ops',            label: 'GPS',                category: 'nav',           enabled: true  },
  { id: 'galileo',            label: 'GALILEO',            category: 'nav',           enabled: true  },
  { id: 'beidou',             label: 'BEIDOU',             category: 'nav',           enabled: false },
  { id: 'cubesat',            label: 'CUBESATS',           category: 'satellite',     enabled: false },
  { id: 'amateur',            label: 'AMATEUR RADIO',      category: 'satellite',     enabled: false },
  { id: 'visual',             label: 'VISUAL / BRIGHT',    category: 'satellite',     enabled: false },
  { id: 'analyst',            label: 'ANALYST',            category: 'satellite',     enabled: false },
  { id: 'starlink',           label: 'STARLINK',           category: 'constellation', enabled: false, heavy: true },
  { id: 'oneweb',             label: 'ONEWEB',             category: 'constellation', enabled: false },
  { id: 'active',             label: 'ALL ACTIVE',         category: 'satellite',     enabled: false, heavy: true },
  { id: 'cosmos-2251-debris', label: 'COSMOS-2251 DEBRIS', category: 'debris',        enabled: true  },
  { id: 'iridium-33-debris',  label: 'IRIDIUM-33 DEBRIS',  category: 'debris',        enabled: true  },
  { id: 'fengyun-1c-debris',  label: 'FENGYUN-1C DEBRIS',  category: 'debris',        enabled: false, heavy: true },
];

export function groupUrl(id) {
  return `${CELESTRAK_BASE}?GROUP=${encodeURIComponent(id)}&FORMAT=tle`;
}
