import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EARTH_RADIUS_UNITS } from './orbital.js';

const EARTH_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  void main() {
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const EARTH_FRAGMENT = /* glsl */ `
  uniform sampler2D dayMap;
  uniform sampler2D nightMap;
  uniform vec3 sunDirection;
  varying vec2 vUv;
  varying vec3 vNormalW;
  void main() {
    vec3 n = normalize(vNormalW);
    float d = dot(n, sunDirection);
    float dayMix = smoothstep(-0.12, 0.28, d);
    vec3 dayCol = pow(texture2D(dayMap, vUv).rgb, vec3(0.85));
    vec3 nightCol = texture2D(nightMap, vUv).rgb;
    float diff = max(d, 0.0);
    vec3 day = dayCol * (0.22 + 1.35 * diff);
    vec3 night = nightCol * 1.7 + vec3(0.002, 0.003, 0.007);
    vec3 col = mix(night, day, dayMix);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const ATMO_VERTEX = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vNormalW;
  void main() {
    vNormalV = normalize(normalMatrix * normal);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ATMO_FRAGMENT = /* glsl */ `
  uniform vec3 glowColor;
  uniform vec3 sunDirection;
  varying vec3 vNormalV;
  varying vec3 vNormalW;
  void main() {
    float rim = pow(max(0.0, 0.74 - dot(vNormalV, vec3(0.0, 0.0, 1.0))), 3.5);
    float sun = smoothstep(-0.4, 0.4, dot(normalize(vNormalW), sunDirection));
    float intensity = rim * (0.22 + 0.95 * sun);
    gl_FragColor = vec4(glowColor, 1.0) * intensity;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createStars() {
  const group = new THREE.Group();
  const makeLayer = (count, size, radiusMin, radiusMax, opacity) => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const r = radiusMin + Math.random() * (radiusMax - radiusMin);
      positions[i * 3] = r * s * Math.cos(phi);
      positions[i * 3 + 1] = r * u;
      positions[i * 3 + 2] = r * s * Math.sin(phi);
      const warm = Math.random();
      if (warm < 0.12) c.setRGB(1.0, 0.82, 0.6);
      else if (warm < 0.24) c.setRGB(0.7, 0.82, 1.0);
      else c.setRGB(1, 1, 1);
      const b = 0.35 + Math.random() * 0.65;
      colors[i * 3] = c.r * b;
      colors[i * 3 + 1] = c.g * b;
      colors[i * 3 + 2] = c.b * b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    group.add(points);
  };
  makeLayer(2400, 1.4, 1500, 1900, 0.75);
  makeLayer(220, 2.6, 1500, 1900, 0.95);
  return group;
}

export function createScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050507);

  const camera = new THREE.PerspectiveCamera(
    45,
    container.clientWidth / container.clientHeight,
    0.05,
    6000,
  );
  camera.position.set(13, 7, 15.5);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.9;
  controls.minDistance = EARTH_RADIUS_UNITS * 1.15;
  controls.maxDistance = 400;
  controls.enablePan = false;

  scene.add(createStars());

  const textureLoader = new THREE.TextureLoader();
  const dayMap = textureLoader.load('./textures/earth_day.jpg');
  const nightMap = textureLoader.load('./textures/earth_night.jpg');
  dayMap.colorSpace = THREE.SRGBColorSpace;
  nightMap.colorSpace = THREE.SRGBColorSpace;
  dayMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  nightMap.anisotropy = dayMap.anisotropy;

  const earthUniforms = {
    dayMap: { value: dayMap },
    nightMap: { value: nightMap },
    sunDirection: { value: new THREE.Vector3(1, 0, 0) },
  };
  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_RADIUS_UNITS, 96, 64),
    new THREE.ShaderMaterial({
      uniforms: earthUniforms,
      vertexShader: EARTH_VERTEX,
      fragmentShader: EARTH_FRAGMENT,
    }),
  );
  scene.add(earth);

  const atmoUniforms = {
    glowColor: { value: new THREE.Color('#ff8a3d') },
    sunDirection: { value: new THREE.Vector3(1, 0, 0) },
  };
  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_RADIUS_UNITS * 1.09, 96, 64),
    new THREE.ShaderMaterial({
      uniforms: atmoUniforms,
      vertexShader: ATMO_VERTEX,
      fragmentShader: ATMO_FRAGMENT,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    }),
  );
  scene.add(atmosphere);

  const setSunDirection = (sun) => {
    earthUniforms.sunDirection.value.set(sun.x, sun.y, sun.z);
    atmoUniforms.sunDirection.value.set(sun.x, sun.y, sun.z);
  };

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', resize);

  return { renderer, scene, camera, controls, earth, setSunDirection, resize };
}
