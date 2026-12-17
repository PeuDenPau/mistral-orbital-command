import * as THREE from 'three';
import { propagateToScene, isOccluded, EARTH_RADIUS_UNITS } from './orbital.js';

const POINT_VERTEX = /* glsl */ `
  uniform float uSize;
  uniform float uScale;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(uSize * uScale / max(-mvPosition.z, 0.1), 1.5, 42.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const POINT_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    vec2 c = gl_PointCoord - vec2(0.5);
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.12, d);
    gl_FragColor = vec4(uColor, a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const HIDDEN_COORD = 1e7;
const tmpVec = {};

export class SatelliteSwarm {
  constructor(records, category) {
    this.records = records;
    this.category = category;
    this.positions = new Float32Array(records.length * 3);
    this.positions.fill(HIDDEN_COORD);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(category.color) },
        uSize: { value: category.size },
        uScale: { value: 500 },
        uOpacity: { value: 0.95 },
      },
      vertexShader: POINT_VERTEX,
      fragmentShader: POINT_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.active = true;
  }

  setViewportHeight(heightPx) {
    this.material.uniforms.uScale.value = heightPx * 0.5;
  }

  update(date, gmst) {
    const arr = this.positions;
    const records = this.records;
    for (let i = 0; i < records.length; i++) {
      const p = propagateToScene(records[i], date, gmst, tmpVec);
      const o = i * 3;
      if (p) {
        arr[o] = p.x;
        arr[o + 1] = p.y;
        arr[o + 2] = p.z;
      } else {
        arr[o] = HIDDEN_COORD;
        arr[o + 1] = HIDDEN_COORD;
        arr[o + 2] = HIDDEN_COORD;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }

  setActive(active) {
    this.active = active;
    this.points.visible = active;
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

const projected = new THREE.Vector3();
const pointPos = {};

export function pickObject(swarms, camera, px, py, width, height, thresholdPx = 14) {
  let best = null;
  const threshold2 = thresholdPx * thresholdPx;
  for (const swarm of swarms) {
    if (!swarm.active) continue;
    const arr = swarm.positions;
    const records = swarm.records;
    for (let i = 0; i < records.length; i++) {
      const o = i * 3;
      const x = arr[o];
      if (x >= HIDDEN_COORD) continue;
      pointPos.x = x;
      pointPos.y = arr[o + 1];
      pointPos.z = arr[o + 2];
      projected.set(x, pointPos.y, pointPos.z).project(camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const sx = (projected.x * 0.5 + 0.5) * width;
      const sy = (-projected.y * 0.5 + 0.5) * height;
      const dx = sx - px;
      const dy = sy - py;
      const d2 = dx * dx + dy * dy;
      if (d2 > threshold2) continue;
      if (best && d2 >= best.d2) continue;
      if (isOccluded(camera.position, pointPos, EARTH_RADIUS_UNITS)) continue;
      best = { swarm, index: i, record: records[i], d2 };
    }
  }
  return best;
}
