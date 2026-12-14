// HD-сцены видений: модели из Blender (glTF), свет от настоящего неба (HDR),
// рельеф и столкновения. Старые сцены из простых фигур остаются для остальных видений.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
const gltf = new GLTFLoader().setDRACOLoader(draco);
const texLoader = new THREE.TextureLoader();

// Сцены: файлы (путь от /assets/ и размер в КБ — только для полосы загрузки) и свет каждой сцены.
// Текстуры земли общие: браузер берёт их из кэша, если первое видение уже открывали.
const GROUND = {
  grass: ['khanate/grass_ground_Diffuse.jpg', 238], grassN: ['khanate/grass_ground_nor_gl.jpg', 412],
  dirt: ['khanate/forest_ground_04_Diffuse.jpg', 379], dirtN: ['khanate/forest_ground_04_nor_gl.jpg', 417],
};
const PACKS = {
  // Аул Керея и Жанибека: утро, солнце высоко слева-сзади.
  khanate: {
    files: { aul: ['khanate/aul.glb', 1907], cast: ['khanate/cast.glb', 3310], sky: ['khanate/sky_1k.hdr', 412], bg: ['khanate/sky_2k.jpg', 438], ...GROUND },
    sun: { dir: [-0.47, 0.574, 0.671], color: [1, 0.93, 0.82], power: 2.6 },
    env: 0.85, bg: 1.2, fog: [[0.62, 0.6, 0.6], 40, 170],
    grass: [0.56, 0.55, 0.36], tint: [0.85, 0.95, 0.75], ground: [1, 1, 1],
  },
  // Холм Ордабасы: вечер, низкое солнце за спиной у того, кто поднимается на холм; внизу долина и реки.
  ordabasy: {
    files: { aul: ['ordabasy/aul.glb', 2028], cast: ['ordabasy/cast.glb', 2544], sky: ['ordabasy/sky_1k.hdr', 320], bg: ['ordabasy/sky_2k.jpg', 294], ...GROUND },
    sun: { dir: [0.784, 0.242, 0.571], color: [1, 0.8, 0.6], power: 3.0 },
    env: 0.8, bg: 1.15, fog: [[0.66, 0.66, 0.66], 70, 420],
    grass: [0.66, 0.58, 0.36], tint: [1.0, 0.92, 0.7], ground: [1.06, 0.98, 0.82],
  },
  // Торгай, 1916: пасмурная осенняя степь, первый снег пятнами и хлопья в воздухе.
  torgai: {
    files: { aul: ['torgai/aul.glb', 1928], cast: ['torgai/cast.glb', 2602], sky: ['torgai/sky_1k.hdr', 375], bg: ['torgai/sky_2k.jpg', 312], ...GROUND },
    sun: { dir: [-0.401, 0.743, 0.535], color: [0.86, 0.9, 1.0], power: 1.1 },
    env: 1.05, bg: 1.0, fog: [[0.58, 0.6, 0.64], 30, 230],
    posts: [-22, -11, 0, 11, 22].map((x) => [x, -20]), // телеграфные столбы
    grass: [0.5, 0.45, 0.32], tint: [0.95, 0.88, 0.72], ground: [0.96, 0.92, 0.82], snow: 1,
  },
  // Оренбург, декабрь 1917: заснеженная площадь между домами, снег идёт.
  alash: {
    files: { aul: ['alash/aul.glb', 474], cast: ['alash/cast.glb', 2483], sky: ['alash/sky_1k.hdr', 170], bg: ['alash/sky_2k.jpg', 64], ...GROUND },
    sun: { dir: [-0.401, 0.743, 0.535], color: [0.85, 0.89, 1.0], power: 1.0 },
    env: 1.0, bg: 1.0, fog: [[0.45, 0.48, 0.53], 30, 190],
    grass: [0.5, 0.45, 0.32], tint: [0.95, 0.9, 0.82], ground: [0.85, 0.8, 0.74], snow: 1,
    posts: [-22, -11, 0, 11, 22].map((x) => [x, -24.5]),
  },
  // Алма-Ата, декабрь 1991: ясное зимнее утро, площадь перед Верховным Советом, за ним горы.
  ind: {
    files: { aul: ['ind/aul.glb', 1269], cast: ['ind/cast.glb', 2005], sky: ['ind/sky_1k.hdr', 362], bg: ['ind/sky_2k.jpg', 59], ...GROUND },
    sun: { dir: [0.75, 0.42, 0.55], color: [1, 0.92, 0.8], power: 2.2 },
    env: 0.85, bg: 1.05, fog: [[0.56, 0.68, 0.84], 70, 520],
    grass: [0.5, 0.45, 0.32], tint: [0.95, 0.9, 0.82], ground: [0.85, 0.8, 0.74], snow: 1, flakes: false,
    posts: [[6.5, -10.5]], // флагшток перед зданием
  },
};
const VERSION = 1;
const packs = new Map();

export function loadPack(name, onProgress) {
  if (packs.has(name)) return packs.get(name);
  const cfg = PACKS[name], FILES = cfg.files, done = {};
  const total = Object.values(FILES).reduce((s, f) => s + f[1], 0);
  const report = () => onProgress?.(Object.values(done).reduce((s, x) => s + x, 0) / total);
  const track = (k) => (e) => { if (e.total) { done[k] = (e.loaded / e.total) * FILES[k][1]; report(); } };
  const finish = (k) => (x) => { done[k] = FILES[k][1]; report(); return x; };
  const url = (k) => `/assets/${FILES[k][0]}?v=${VERSION}`;
  const tex = (k, srgb) => texLoader.loadAsync(url(k)).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return finish(k)(t);
  });
  const p = Promise.all([
    gltf.loadAsync(url('aul'), track('aul')).then(finish('aul')),
    gltf.loadAsync(url('cast'), track('cast')).then(finish('cast')),
    new RGBELoader().loadAsync(url('sky'), track('sky')).then(finish('sky')),
    tex('bg', true), tex('grass', true), tex('grassN'), tex('dirt', true), tex('dirtN'),
  ]).then(([aul, cast, sky, bg, grass, grassN, dirt, dirtN]) => prepare({ cfg, aul: aul.scene, cast: cast.scene, sky, bg, grass, grassN, dirt, dirtN }));
  p.catch(() => packs.delete(name)); // при ошибке сети — попробовать снова в следующий раз
  packs.set(name, p);
  return p;
}

// Один раз после загрузки: материалы под браузер, рельеф, препятствия, кости персонажей.
function prepare(pk) {
  pk.aul.traverse((o) => { o.userData.pack = true; });
  pk.cast.traverse((o) => { o.userData.pack = true; });
  pk.sky.mapping = THREE.EquirectangularReflectionMapping;
  pk.bg.mapping = THREE.EquirectangularReflectionMapping;
  pk.bg.wrapS = pk.bg.wrapT = THREE.ClampToEdgeWrapping;

  const time = { value: 0 };
  pk.time = time;
  const obstacles = [];
  pk.aul.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    m.vertexColors = false;
    o.receiveShadow = true;
    o.castShadow = true;
    if (o.name.startsWith('terrain') || o.name === 'valley') {
      pk.groundMat ??= terrainMaterial(pk);
      o.material = pk.groundMat;
      o.castShadow = false;
      if (o.name.startsWith('terrain')) pk.terrain = o;
    } else if (m.name === 'grass_cards') {
      Object.assign(m, { transparent: false, alphaTest: 0.5, side: THREE.DoubleSide, depthWrite: true, roughness: 0.85 });
      m.color.setRGB(...pk.cfg.grass); // сухая степная трава: без подкраски текстура в браузере выходит белёсой
      grassWind(m, time);
      o.castShadow = false;
    } else if (m.name === 'water') {
      Object.assign(m, { roughness: 0.08, metalness: 0 });
      o.castShadow = false;
    } else if (/^flag/.test(m.name)) {
      m.side = THREE.DoubleSide;
      flagWind(m, time);
    } else if (m.transparent || m.alphaMode === 'BLEND' || /hair/.test(m.name)) {
      Object.assign(m, { transparent: false, alphaTest: 0.4, side: THREE.DoubleSide, depthWrite: true });
      o.castShadow = false;
    }
    if (/^(far_|valley|rivers)/.test(o.name)) { o.castShadow = false; o.receiveShadow = false; }
    if (o.name.startsWith('carpet_plaza')) { o.castShadow = false; if (m.map) m.map.anisotropy = 8; } // плиты под ногами: не смазывать под углом
  });
  // Препятствия: юрты, костёр, казан, коновязь — по их размерам.
  for (const o of pk.aul.children) {
    if (/terrain|grass|valley|rivers|far_|carpet|drifts|_flag|_tail|telegraph|board_paper/.test(o.name)) continue; // по ним ходят или они далеко
    if (o.userData.hw) { wallCircles(o, obstacles); continue; } // дом: стены, а не один большой круг
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
    const long = Math.max(s.x, s.z), short = Math.min(s.x, s.z);
    if (long > short * 2) { // вытянутое: цепочка кругов
      const n = Math.ceil(long / short), alongX = s.x > s.z;
      for (let i = 0; i < n; i++) {
        const k = (i + 0.5) / n - 0.5;
        obstacles.push({ x: c.x + (alongX ? k * s.x : 0), z: c.z + (alongX ? 0 : k * s.z), r: short / 2 + 0.05 });
      }
    } else obstacles.push({ x: c.x, z: c.z, r: long / 2 - (/yurt/.test(o.name) ? 0.15 : -0.05) });
  }
  obstacles.push(...(pk.cfg.posts || []).map(([x, z]) => ({ x, z, r: 0.16 })));
  pk.obstacles = obstacles;
  pk.heightAt = heightField(pk.terrain);

  // Огонь костра: тёплый свет, который чуть дрожит.
  const fire = pk.aul.getObjectByName('campfire');
  if (fire) pk.firePos = new THREE.Box3().setFromObject(fire).getCenter(new THREE.Vector3());

  // Персонажи: каждый в своей «обёртке», ноги на нуле, центр на оси.
  pk.people = {};
  for (const node of [...pk.cast.children]) {
    const id = node.name.replace(/^npc_/, '');
    const holder = new THREE.Group();
    holder.add(node);
    const b = new THREE.Box3().setFromObject(node), c = b.getCenter(new THREE.Vector3());
    node.position.x -= c.x; node.position.z -= c.z; node.position.y -= b.min.y;
    const bones = {};
    node.traverse((o) => {
      if (o.isBone) {
        const key = o.name.replace(/_\d+$/, '');
        if (!bones[key]) bones[key] = o;
      }
      if (!o.isMesh) return;
      o.frustumCulled = false; // кости двигают сетку, а рамка считается по позе покоя
      const m = o.material;
      m.vertexColors = false;
      if (/^flag/.test(m.name)) { m.side = THREE.DoubleSide; flagWind(m, time); }
      if (m.transparent || m.alphaMode === 'BLEND' || /hair|fur_fringe|uki/.test(m.name)) {
        Object.assign(m, { transparent: false, alphaTest: 0.4, side: THREE.DoubleSide, depthWrite: true });
        o.castShadow = false;
      } else o.castShadow = true;
      o.receiveShadow = true;
    });
    const rest = {};
    for (const [k, bone] of Object.entries(bones)) rest[k] = bone.quaternion.clone();
    pk.people[id] = { holder, bones, rest, height: b.max.y - b.min.y };
  }
  return pk;
}

// Препятствия вдоль стен дома: половины ширины и глубины записаны в модели.
function wallCircles(house, out) {
  house.updateWorldMatrix(true, false);
  const { hw, hd } = house.userData, v = new THREE.Vector3();
  const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % 4];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.6);
    for (let k = 0; k < n; k++) {
      v.set(ax + ((bx - ax) * k) / n, 0, az + ((bz - az) * k) / n).applyMatrix4(house.matrixWorld);
      out.push({ x: v.x, z: v.z, r: 0.45 });
    }
  }
}

// Земля: трава и вытоптанная земля смешиваются по маске (красный канал цвета вершин),
// зелёный канал чуть меняет оттенок — как в Blender.
function terrainMaterial(pk) {
  pk.grass.repeat.set(36, 36);
  pk.grassN.repeat.set(36, 36);
  const m = new THREE.MeshStandardMaterial({ map: pk.grass, normalMap: pk.grassN, roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.dirtMap = { value: pk.dirt };
    s.uniforms.dirtNormal = { value: pk.dirtN };
    s.uniforms.dirtScale = { value: 28.6 / 36 };
    s.uniforms.groundTint = { value: new THREE.Vector3(...pk.cfg.tint) };
    s.uniforms.groundMul = { value: new THREE.Vector3(...pk.cfg.ground) };
    s.uniforms.snowAmount = { value: pk.cfg.snow || 0 };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 color;\nvarying vec3 vMask;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMask = color.rgb;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D dirtMap;\nuniform sampler2D dirtNormal;\nuniform float dirtScale;\nuniform vec3 groundTint;\nuniform vec3 groundMul;\nuniform float snowAmount;\nvarying vec3 vMask;')
      .replace('#include <map_fragment>', `
        vec4 grassC = texture2D(map, vMapUv);
        vec4 dirtC = texture2D(dirtMap, vMapUv * dirtScale);
        vec4 groundC = mix(grassC, dirtC, vMask.x);
        groundC.rgb *= mix(vec3(1.0), groundTint, vMask.y) * groundMul;
        // снег лежит пятнами (синий канал маски); крупинки травы и камней чуть проступают
        float snow = snowAmount * smoothstep(0.08, 0.75, vMask.z - grassC.g * 0.25);
        groundC.rgb = mix(groundC.rgb, vec3(0.62, 0.65, 0.7) * (0.9 + grassC.g * 0.45), snow);
        diffuseColor *= groundC;`)
      .replace('#include <normal_fragment_maps>', `
        vec3 nGrass = texture2D(normalMap, vNormalMapUv).xyz;
        vec3 nDirt = texture2D(dirtNormal, vNormalMapUv * dirtScale).xyz;
        vec3 mapN = mix(nGrass, nDirt, vMask.x) * 2.0 - 1.0;
        mapN.xy *= normalScale;
        normal = normalize(tbn * mapN);`);
  };
  return m;
}

// Трава качается от ветра: верх карточки (uv.y) сдвигается, низ стоит.
function grassWind(m, time) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float bend = uv.y * uv.y;
        float ph = position.x * 0.35 + position.z * 0.27;
        transformed.x += sin(uTime * 1.7 + ph) * 0.06 * bend;
        transformed.z += cos(uTime * 1.3 + ph * 1.3) * 0.04 * bend;`)
      .replace('#include <common>', '#include <common>\nvarying float vBlade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlade = uv.y;');
    // у земли трава темнее — пучок сам себя затеняет
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBlade;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(0.45, 1.0, smoothstep(0.0, 0.6, vBlade));');
  };
}

// Полотнище флага и вымпела полощется: у древка (uv.x = 0) стоит, к свободному краю волна сильнее.
function flagWind(m, time) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float free = uv.x;
        transformed.z += sin(uTime * 4.2 - uv.x * 7.0 + position.y * 2.0) * 0.09 * free;
        transformed.y += sin(uTime * 3.1 - uv.x * 5.0) * 0.025 * free;`);
  };
}

// Падающий снег: хлопья в коробке вокруг ученика, движение считает видеокарта.
function snowfall(count) {
  const BOX = 26, HIGH = 9;
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) pos.set([(Math.random() - 0.5) * BOX, Math.random() * HIGH, (Math.random() - 0.5) * BOX], i * 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const time = { value: 0 };
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    transparent: true,
    depthWrite: false,
    vertexShader: `uniform float uTime; varying float vFade;
      void main() {
        vec3 p = position;
        p.y = mod(position.y - uTime * 0.55, ${HIGH}.0);
        p.x += sin(uTime * 0.8 + position.z) * 0.35;
        p.z += cos(uTime * 0.6 + position.x) * 0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = min(9.0, 40.0 / -mv.z);
        vFade = smoothstep(0.6, 2.5, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vFade;
      void main() {
        float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(vec3(0.93, 0.95, 1.0), a * 0.75 * vFade);
      }`,
  });
  const points = new THREE.Points(g, m);
  points.frustumCulled = false;
  points.userData.time = time;
  return points;
}

// Высота земли в любой точке: сетка из вершин рельефа и билинейная интерполяция.
function heightField(terrain) {
  const pos = terrain.geometry.attributes.position;
  terrain.updateWorldMatrix(true, false);
  const v = new THREE.Vector3();
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i); if (x < minX) minX = x; if (x > maxX) maxX = x; }
  const n = Math.round(Math.sqrt(pos.count)), step = (maxX - minX) / (n - 1);
  const H = new Float32Array(n * n);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(terrain.matrixWorld);
    const ix = Math.round((v.x - minX) / step), iz = Math.round((v.z - minX) / step);
    if (ix >= 0 && iz >= 0 && ix < n && iz < n) H[iz * n + ix] = v.y;
  }
  return (x, z) => {
    const fx = Math.min(n - 1.001, Math.max(0, (x - minX) / step)), fz = Math.min(n - 1.001, Math.max(0, (z - minX) / step));
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz;
    const a = H[iz * n + ix], b = H[iz * n + ix + 1], c = H[(iz + 1) * n + ix], d = H[(iz + 1) * n + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
}

// Сцена в мир игры. Возвращает то, что нужно движку: свет, высоты, препятствия, людей.
const envCache = new WeakMap();
export function addPack(pk, { world, scene, renderer, mobile }) {
  if (!envCache.has(pk)) {
    const pm = new THREE.PMREMGenerator(renderer);
    envCache.set(pk, pm.fromEquirectangular(pk.sky).texture);
    pm.dispose();
  }
  scene.environment = envCache.get(pk);
  const cfg = pk.cfg;
  scene.environmentIntensity = cfg.env;
  scene.background = pk.bg;
  scene.backgroundIntensity = cfg.bg;
  scene.backgroundRotation.set(0, 0, 0);
  scene.fog = new THREE.Fog(new THREE.Color(...cfg.fog[0]), cfg.fog[1], cfg.fog[2]);
  world.add(pk.aul);

  // Солнце — то же, что в Blender и на небе этой сцены.
  const sun = new THREE.DirectionalLight(new THREE.Color(...cfg.sun.color), cfg.sun.power);
  const sunDir = new THREE.Vector3(...cfg.sun.dir).normalize();
  sun.castShadow = true;
  const size = mobile ? 16 : 24;
  sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 1, far: 140 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  world.add(sun, sun.target);

  let fire = null;
  if (pk.firePos) {
    fire = new THREE.PointLight(0xff8a3d, 6, 9, 2);
    fire.position.copy(pk.firePos).add(new THREE.Vector3(0, 0.5, 0));
    world.add(fire);
  }
  const snow = cfg.snow && cfg.flakes !== false ? snowfall(mobile ? 700 : 1600) : null;
  if (snow) world.add(snow);

  // Каждый кадр: тень ходит за игроком, трава качается, огонь дрожит.
  const tick = (time, playerPos) => {
    pk.time.value = time;
    // Тень привязана к сетке текселей, чтобы края не «рябили» при ходьбе.
    const texel = (size * 2) / sun.shadow.mapSize.x;
    const cx = Math.round(playerPos.x / texel) * texel, cz = Math.round(playerPos.z / texel) * texel;
    sun.target.position.set(cx, 0, cz);
    sun.position.copy(sunDir).multiplyScalar(60).add(sun.target.position);
    if (fire) fire.intensity = 5 + Math.sin(time * 13) * 0.6 + Math.sin(time * 7.3) * 0.8;
    if (snow) { snow.userData.time.value = time; snow.position.set(playerPos.x, 0, playerPos.z); }
  };
  return { heightAt: pk.heightAt, obstacles: pk.obstacles, people: pk.people, ground: pk.terrain, tick };
}

// Живой человек: дышит, смотрит на ученика, при разговоре жестикулирует.
const qa = new THREE.Quaternion(), ax = new THREE.Vector3();
function turn(bone, rest, axis, angle) {
  if (!bone) return;
  ax.set(...axis);
  bone.quaternion.copy(rest).multiply(qa.setFromAxisAngle(ax, angle));
}
export function animatePerson(p, time, phase, look, talking, talk) {
  const b = p.bones, r = p.rest;
  const breath = Math.sin(time * 1.5 + phase);
  turn(b.spine, r.spine, [1, 0, 0], breath * 0.012);
  turn(b.chest, r.chest, [1, 0, 0], breath * 0.018);
  turn(b.neck, r.neck, [0, 1, 0], look * 0.4);
  if (b.head) {
    turn(b.head, r.head, [0, 1, 0], look * 0.6);
    // кивок во время разговора
    if (talking) b.head.quaternion.multiply(qa.setFromAxisAngle(ax.set(1, 0, 0), Math.sin(time * 2.4) * 0.05 * talk));
  }
  // Правая рука объясняет: плечо чуть вперёд и в сторону, локоть согнут, кисть ходит вверх-вниз.
  // Оси костей из Blender: X — вперёд (минус), Z — от тела.
  const wave = Math.sin(time * 2.2 + phase);
  if (b.upper_armR) {
    turn(b.upper_armR, r.upper_armR, [1, 0, 0], -talk * (0.32 + wave * 0.06));
    b.upper_armR.quaternion.multiply(qa.setFromAxisAngle(ax.set(0, 0, 1), talk * 0.18));
  }
  turn(b.forearmR, r.forearmR, [1, 0, 0], -talk * (1.15 + wave * 0.22));
  turn(b.handR, r.handR, [0, 0, 1], talk * Math.sin(time * 3.1 + phase) * 0.25);
  // левая рука в покое чуть покачивается с дыханием
  turn(b.upper_armL, r.upper_armL, [1, 0, 0], breath * 0.02);
}
