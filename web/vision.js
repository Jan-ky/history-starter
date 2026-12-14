// Видение (Аян): 3D-путешествие по истории Казахстана.
// Два режима:
//  1. Сюжетные видения: ученик попадает в событие, расспрашивает людей, собирает подсказки
//     и называет событие, год и героя — как в вопросе ЕНТ. Очки — на сервер.
//  2. Машина времени: шкала всех событий Казахстана (с сервера, /api/vision/events).
//     Можно перенестись в любой год: мир меняется по эпохе, шежіреші рассказывает о событии.
import * as THREE from 'three';
import { VISIONS, UI, ERAS, eraOf } from './vision-data.js?v=18';
import { loadPack, addPack, animatePerson } from './vision-hd.js?v=7';

requireName(); // из app.js: без имени — в меню игр

// ---------- Язык ----------
let lang = localStorage.getItem('vision.lang') === 'kk' ? 'kk' : 'ru';
const L = (x) => (x == null ? '' : typeof x === 'string' ? x : x[lang] ?? x.ru);
const t = (key, vars = {}) => L(UI[key]).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
const T2 = (ru, kk) => ({ ru, kk });
const evTitle = (e) => (lang === 'kk' && e.title_kk ? e.title_kk : e.title);
// Год события: year, а не start. В наборе у части событий start на год больше
// («29 августа 1949»: start 1950), и событие попадало не в ту эпоху.
const evYear = (e) => e.year ?? e.start;
// Точный год есть не у всех: у «конец IX в.» или «1830-е гг.» год не спросишь.
const exactYear = (e) => /\d{3,4}/.test(e.date_label) && !/в\.|тыс\.|-е/.test(e.date_label);
function evDate(e) {
  if (lang !== 'kk') return e.date_label;
  return e.date_label
    .replace(/до н\. э\./g, 'б.з.д.').replace(/тыс\./g, 'мыңжылдық').replace(/(\d)\s*в\./g, '$1 ғ.').replace(/\bв\./g, 'ғ.')
    .replace(/начало/g, 'басы').replace(/конец/g, 'соңы').replace(/середина/g, 'ортасы').replace(/гг\./g, 'жж.').replace(/г\./g, 'ж.')
    .replace(/или/g, 'не')
    .replace(/января/g, 'қаңтар').replace(/февраля/g, 'ақпан').replace(/марта/g, 'наурыз').replace(/апреля/g, 'сәуір')
    .replace(/мая/g, 'мамыр').replace(/июня/g, 'маусым').replace(/июля/g, 'шілде').replace(/августа/g, 'тамыз')
    .replace(/сентября/g, 'қыркүйек').replace(/октября/g, 'қазан').replace(/ноября/g, 'қараша').replace(/декабря/g, 'желтоқсан')
    .replace(/январь/g, 'қаңтар').replace(/февраль/g, 'ақпан').replace(/апрель/g, 'сәуір').replace(/июль/g, 'шілде')
    .replace(/июнь/g, 'маусым').replace(/декабрь/g, 'желтоқсан').replace(/октябрь/g, 'қазан').replace(/ноябрь/g, 'қараша');
}

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $('scene'), haze = $('haze'), hud = $('hud'), hint = $('hint');
const talkEl = $('talk'), talkName = $('talk-name'), talkText = $('talk-text'), talkQs = $('talk-questions');
const notesEl = $('notes'), notesList = $('notes-list'), notesEmpty = $('notes-empty');
const machineEl = $('machine'), screen = $('screen'), screenBody = $('screen-body'), toastEl = $('toast');
const guessBtn = $('open-guess');

// ---------- Three.js ----------
// Скорость: на телефонах и слабых ноутбуках меньше пикселей, проще тени, меньше травы.
const MOBILE = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !MOBILE && devicePixelRatio <= 1, powerPreference: 'high-performance' });
let pixelRatio = MOBILE ? 1 : Math.min(devicePixelRatio, 1.5);
renderer.setPixelRatio(pixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false; // тени пересчитываем не каждый кадр (см. frame)
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
// для замеров скорости: vision.html#debug
if (location.hash === '#debug') window.__vision = { renderer, scene: null, camera: null };
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 600);
camera.rotation.order = 'YXZ';

if (window.__vision) Object.assign(window.__vision, { scene, camera });

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

const mats = new Map();
function mat(color, extra = {}) {
  const key = color + JSON.stringify(extra);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true, ...extra }));
  return mats.get(key);
}
function mesh(geo, color, x = 0, y = 0, z = 0, extra) {
  const m = new THREE.Mesh(geo, typeof color === 'string' ? mat(color, extra) : color);
  m.position.set(x, y, z);
  return m;
}
const texCache = new Map();
function canvasTex(key, w, h, draw) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, tex);
  return tex;
}

// ---------- Состояние ----------
const state = { mode: 'menu', index: 0, v: null, kind: 'story', ev: null, clues: [], known: new Set(), asked: new Set(), mistakes: 0, talk: null, unlockedToast: false };
const player = { pos: new THREE.Vector3(0, 0, 10), y: 0, vel: new THREE.Vector2(), yaw: 0, pitch: -0.04, auto: null };
let world = null, npcs = [], obstacles = [], ticks = [], ground = null, hills = 1, snowy = false;
let events = [], machineIndex = 0;
// HD-сцена (модели из Blender): высота земли, граница прогулки и покадровая анимация света.
let heightAt = groundH, walkLimit = 26, hdTick = null;

// ---------- Мир ----------
function noise(x, z) { return Math.sin(x * 0.13 + Math.sin(z * 0.07) * 2) * 0.5 + Math.sin(z * 0.11 + x * 0.05) * 0.5; }
function groundH(x, z) {
  const r = Math.hypot(x, z);
  if (r < 38) return 0;
  const k = r - 38;
  return k * k * 0.004 * hills * (1.2 + noise(x, z));
}

// cfg: { world, props, npcs, start }
function buildWorld(cfg) {
  if (world) {
    scene.remove(world);
    // модели HD-сцены остаются в памяти: при следующем входе их не нужно грузить заново
    world.traverse((o) => { if (o.geometry && !o.userData.pack) o.geometry.dispose(); });
  }
  world = new THREE.Group();
  scene.add(world);
  npcs = []; obstacles = []; ticks = [];
  scene.background = null; scene.environment = null;
  heightAt = groundH; walkLimit = 26; hdTick = null;
  if (cfg.hdPack) return buildHdWorld(cfg);
  const w = cfg.world;
  hills = w.hills ?? 1;
  snowy = !!w.snow;

  const time = w.time || 'day';
  const sunDir = time === 'evening' ? new THREE.Vector3(-0.85, 0.28, 0.2) : new THREE.Vector3(0.55, 0.62, 0.55);
  sunDir.normalize();
  const skyTop = new THREE.Color(w.skyTop), skyBottom = new THREE.Color(w.skyBottom);
  if (time === 'evening') { skyBottom.lerp(new THREE.Color('#ffae6b'), 0.45); skyTop.lerp(new THREE.Color('#5a5f9c'), 0.3); }

  // небо — градиент с диском солнца, туман того же цвета, что горизонт
  const sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    uniforms: { top: { value: skyTop }, bottom: { value: skyBottom }, sunDir: { value: sunDir }, sunOn: { value: time === 'overcast' ? 0 : 1 } },
    vertexShader: 'varying vec3 vP; void main(){ vec4 p = modelMatrix * vec4(position, 1.0); vP = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; uniform float sunOn; varying vec3 vP;
      void main(){ vec3 d = normalize(vP - cameraPosition); float h = d.y;
        vec3 c = mix(bottom, top, smoothstep(-0.02, 0.5, h));
        float s = max(dot(d, sunDir), 0.0);
        c += sunOn * (vec3(1.0, 0.85, 0.6) * pow(s, 12.0) * 0.35 + vec3(1.0, 0.97, 0.88) * smoothstep(0.9975, 0.999, s));
        gl_FragColor = vec4(c, 1.0); }`,
  }));
  sky.onBeforeRender = () => sky.position.copy(camera.position);
  world.add(sky);
  scene.fog = new THREE.Fog(skyBottom, 45, 260);

  world.add(new THREE.HemisphereLight(skyTop, w.ground[1], time === 'overcast' ? 1.5 : time === 'evening' ? 1.4 : 1.05));
  const sun = new THREE.DirectionalLight(time === 'evening' ? '#ffc18a' : '#fff2d6', w.sun * (time === 'overcast' ? 0.7 : 1));
  sun.position.copy(sunDir).multiplyScalar(60);
  sun.castShadow = true;
  sun.shadow.mapSize.set(MOBILE ? 512 : 1024, MOBILE ? 512 : 1024);
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 150 });
  sun.shadow.bias = -0.0005;
  world.add(sun);

  // земля с пятнами цвета и холмами вдали
  const geo = new THREE.PlaneGeometry(460, 460, 72, 72).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, colors = [];
  const c1 = new THREE.Color(w.ground[0]), c2 = new THREE.Color(w.ground[1]), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, groundH(x, z));
    c.copy(c1).lerp(c2, (noise(x * 1.7, z * 1.7) + 1) / 2);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
  ground.receiveShadow = true;
  world.add(ground);

  // горы
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.sin(i * 7) * 0.1, d = 170 + (i % 3) * 25;
    const h = (w.snowPeaks ? 45 : 18) + Math.abs(Math.sin(i * 3.7)) * (w.snowPeaks ? 50 : 16);
    const r = h * 0.9 + 15;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, y = groundH(x, z) - 2;
    world.add(mesh(new THREE.ConeGeometry(r, h, 7), w.mountains, x, y + h / 2, z));
    if (w.snowPeaks) world.add(mesh(new THREE.ConeGeometry(r * 0.32, h * 0.32, 7), '#f4f6fa', x, y + h - h * 0.16 + 0.3, z));
  }

  // облака
  const clouds = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({ color: time === 'overcast' ? '#c9ccd2' : '#ffffff', flatShading: true, roughness: 1, emissive: '#ffffff', emissiveIntensity: time === 'overcast' ? 0.05 : 0.35 });
  for (let i = 0; i < (time === 'overcast' ? 22 : 12); i++) {
    const g = new THREE.Group(), a = Math.random() * Math.PI * 2, d = 70 + Math.random() * 130;
    for (let k = 0; k < 5; k++) {
      const p = new THREE.Mesh(new THREE.IcosahedronGeometry(5 + Math.random() * 5, 0), cloudMat);
      p.position.set(k * 6 - 12, Math.random() * 3, Math.random() * 6);
      p.scale.y = 0.55;
      p.userData.noShadow = true;
      g.add(p);
    }
    g.position.set(Math.cos(a) * d, 55 + Math.random() * 25, Math.sin(a) * d);
    g.rotation.y = Math.random() * 3;
    clouds.add(g);
  }
  world.add(clouds);
  ticks.push((_, dt) => { clouds.rotation.y += dt * 0.004; });

  // трава
  const tuft = new THREE.ConeGeometry(0.07, 0.35, 4);
  const tufts = MOBILE ? 350 : 700;
  const grass = new THREE.InstancedMesh(tuft, mat(w.grass), tufts);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < tufts; i++) {
    const a = Math.random() * Math.PI * 2, r = 2 + Math.sqrt(Math.random()) * 60;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, s = 0.6 + Math.random() * 0.9;
    m4.makeScale(s, s, s).setPosition(x, groundH(x, z) + 0.15 * s, z);
    grass.setMatrixAt(i, m4);
  }
  world.add(grass);

  if (w.snow) {
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2, r = 4 + Math.random() * 40;
      const p = mesh(new THREE.CircleGeometry(0.6 + Math.random() * 1.6, 7).rotateX(-Math.PI / 2), '#f1f2f4', Math.cos(a) * r, 0.02, Math.sin(a) * r);
      p.scale.set(1, 1, 0.5 + Math.random());
      world.add(p);
    }
  }

  cfg.props.forEach((p) => PROPS[p.type](p));
  cfg.npcs.forEach((d) => makeNpc(d, cfg.start));
  addMotes(w.mote, w.snow);

  // тени отбрасывают и принимают только крупные предметы: мелкие детали (глаза, пуговицы) — без теней
  world.traverse((o) => {
    if (!o.isMesh || o === ground || o === sky || o.userData.noShadow || o.isInstancedMesh) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const r = o.geometry.boundingSphere.radius * Math.max(o.scale.x, o.scale.y, o.scale.z);
    if (r > 0.45) { o.castShadow = true; o.receiveShadow = r > 1.5; }
  });
  renderer.shadowMap.needsUpdate = true;
}

function buildHdWorld(cfg) {
  const hd = addPack(cfg.hdPack, { world, scene, renderer, mobile: MOBILE });
  heightAt = hd.heightAt;
  ground = hd.ground;
  obstacles.push(...hd.obstacles);
  walkLimit = cfg.hd.limit || 28;
  hdTick = hd.tick;
  cfg.npcs.forEach((d) => (hd.people[d.id] ? makeHdNpc(d, hd.people[d.id], cfg) : makeNpc(d, cfg.start)));
  renderer.shadowMap.needsUpdate = true;
}

// Человек из Blender: свой скелет, смотрит на ученика, говорит руками.
function makeHdNpc(d, p, cfg) {
  const g = p.holder;
  // стоят вполоборота к тому месту, откуда приходит ученик
  const fx = (cfg.hd.face?.x ?? cfg.start.x * 0.5) - d.x, fz = (cfg.hd.face?.z ?? cfg.start.z * 0.5) - d.z;
  g.position.set(d.x, heightAt(d.x, d.z), d.z);
  g.rotation.set(0, Math.atan2(fx, fz), 0);
  if (p.label) g.remove(p.label);
  const label = makeLabel();
  label.position.y = p.height + 0.45;
  g.add(label);
  p.label = label;
  world.add(g);
  const n = { d, g, head: null, label, arms: null, base: g.rotation.y, phase: Math.random() * 6, hd: p, look: 0, talk: 0 };
  g.traverse((m) => { m.userData.npc = n; });
  npcs.push(n);
  obstacles.push({ x: d.x, z: d.z, r: 0.5 });
  drawLabel(n);
}

function windowTex(wall, rows, cols, glass) {
  return canvasTex(`win:${wall}:${rows}:${cols}:${glass}`, 256, 256, (g, w, h) => {
    g.fillStyle = wall; g.fillRect(0, 0, w, h);
    const cw = w / cols, rh = h / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      g.fillStyle = Math.random() < 0.18 ? '#f6d98a' : glass;
      g.fillRect(c * cw + cw * 0.22, r * rh + rh * 0.2, cw * 0.56, rh * 0.55);
    }
  });
}
function signMesh(text, width) {
  const tex = canvasTex('sign:' + text, 512, 96, (g, w, h) => {
    g.fillStyle = '#1d2a4a'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f2e6c4'; g.font = 'bold 54px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 3, w - 20);
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(width, width * 0.19), new THREE.MeshStandardMaterial({ map: tex }));
}
function place(g, p, r) {
  g.position.set(p.x, 0, p.z);
  g.rotation.y = p.rot || 0;
  world.add(g);
  if (r) obstacles.push({ x: p.x, z: p.z, r });
}

const PROPS = {
  yurt(p) {
    const g = new THREE.Group(), s = p.s || 1, felt = p.color || '#ece3cf';
    g.add(mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.7, 20), felt, 0, 0.85, 0));
    g.add(mesh(new THREE.CylinderGeometry(2.22, 2.22, 0.22, 20), '#a8322a', 0, 1.45, 0));
    g.add(mesh(new THREE.CylinderGeometry(2.23, 2.23, 0.08, 20), '#d9b24a', 0, 1.3, 0));
    g.add(mesh(new THREE.ConeGeometry(2.45, 1.35, 20), felt, 0, 2.35, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.14, 12), '#6b4a2a', 0, 3.0, 0));
    g.add(mesh(new THREE.BoxGeometry(0.85, 1.35, 0.1), '#b5482f', 0, 0.68, 2.18));
    g.add(mesh(new THREE.BoxGeometry(0.6, 1.1, 0.12), '#d9b24a', 0, 0.62, 2.2));
    if (snowy) g.add(mesh(new THREE.ConeGeometry(2.3, 0.9, 20), '#f4f5f7', 0, 2.62, 0));
    g.scale.setScalar(s);
    place(g, p, 2.3 * s);
  },
  fire(p) {
    const g = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const log = mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.9, 6), '#5a3b22', 0, 0.12, 0);
      log.rotation.set(Math.PI / 2, 0, (i * Math.PI) / 4);
      log.rotation.order = 'ZXY';
      g.add(log);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.add(mesh(new THREE.DodecahedronGeometry(0.16), '#7d7a74', Math.cos(a) * 0.6, 0.08, Math.sin(a) * 0.6));
    }
    const flame = mesh(new THREE.ConeGeometry(0.28, 0.8, 7), '#ff9a2e', 0, 0.55, 0, { emissive: '#ff6a00', emissiveIntensity: 1.4 });
    const inner = mesh(new THREE.ConeGeometry(0.15, 0.5, 6), '#ffe27a', 0, 0.45, 0, { emissive: '#ffd040', emissiveIntensity: 1.6 });
    flame.userData.noShadow = inner.userData.noShadow = true;
    g.add(flame, inner);
    const light = new THREE.PointLight('#ff8a3a', 6, 12, 1.6);
    light.position.y = 1;
    g.add(light);
    place(g, p, 0.9);
    ticks.push((time) => {
      const f = 1 + Math.sin(time * 13) * 0.08 + Math.sin(time * 7.3) * 0.07;
      flame.scale.set(f, f * (1 + Math.sin(time * 9) * 0.1), f);
      inner.scale.setScalar(2 - f);
      light.intensity = 5 + f * 2;
    });
  },
  tug(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 4, 6), '#6b4a2a', 0, 2, 0));
    g.add(mesh(new THREE.SphereGeometry(0.12, 8, 6), '#d9b24a', 0, 4.05, 0));
    const tail = mesh(new THREE.ConeGeometry(0.18, 0.7, 6), p.color === '#f2efe6' ? '#f2efe6' : '#2a1d14', 0, 3.6, 0);
    tail.rotation.x = Math.PI;
    g.add(tail);
    waveFlag(g, new THREE.MeshStandardMaterial({ color: p.color, side: THREE.DoubleSide, roughness: 0.9 }), 1.4, 0.8, 3.0);
    place(g, p, 0.4);
  },
  flag(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 7, 8), '#c8ccd2', 0, 3.5, 0, { metalness: 0.5, roughness: 0.4 }));
    let m;
    if (p.sun) {
      const tex = canvasTex('flag-kz', 512, 256, (x, w, h) => {
        x.fillStyle = '#00a3d9'; x.fillRect(0, 0, w, h);
        x.fillStyle = '#f5c400';
        for (let i = 0; i < 16; i++) x.fillRect(14, 10 + i * 15, 18, 8); // орнамент у древка
        x.beginPath(); x.arc(w / 2, h * 0.42, 46, 0, Math.PI * 2); x.fill();
        for (let i = 0; i < 32; i++) {
          const a = (i / 32) * Math.PI * 2;
          x.beginPath(); x.moveTo(w / 2 + Math.cos(a) * 52, h * 0.42 + Math.sin(a) * 52);
          x.lineTo(w / 2 + Math.cos(a + 0.05) * 74, h * 0.42 + Math.sin(a + 0.05) * 74);
          x.lineTo(w / 2 + Math.cos(a + 0.1) * 52, h * 0.42 + Math.sin(a + 0.1) * 52); x.fill();
        }
        x.beginPath(); // крылья орла
        x.moveTo(w / 2 - 95, h * 0.72); x.quadraticCurveTo(w / 2, h * 0.58, w / 2 + 95, h * 0.72);
        x.quadraticCurveTo(w / 2, h * 0.86, w / 2 - 95, h * 0.72); x.fill();
      });
      m = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 });
    } else m = new THREE.MeshStandardMaterial({ color: p.color, side: THREE.DoubleSide, roughness: 0.9 });
    waveFlag(g, m, 2.2, 1.1, 6.2);
    place(g, p, 0.3);
  },
  horse(p) { animal(p, false); },
  camel(p) { animal({ ...p, color: p.color || '#c9a46a' }, true); },
  tree(p) {
    const g = new THREE.Group();
    if (p.fir) {
      g.add(mesh(new THREE.CylinderGeometry(0.12, 0.18, 1.2, 6), '#5a3b22', 0, 0.6, 0));
      for (let k = 0; k < 3; k++) {
        g.add(mesh(new THREE.ConeGeometry(1.3 - k * 0.3, 1.6, 7), '#2f5a3a', 0, 1.6 + k * 1, 0));
        if (snowy) g.add(mesh(new THREE.ConeGeometry(0.7 - k * 0.15, 0.6, 7), '#f4f5f7', 0, 2.1 + k * 1, 0));
      }
    } else {
      g.add(mesh(new THREE.CylinderGeometry(0.12, 0.2, 1.8, 6), '#5a3b22', 0, 0.9, 0));
      const crown = mesh(new THREE.SphereGeometry(0.9, 7, 6), snowy ? '#8a8f7a' : '#4d7a35', 0, 3, 0);
      crown.scale.set(1, 2.1, 1);
      g.add(crown);
    }
    place(g, p, 0.4);
  },
  stone(p) {
    const s = p.s || 1;
    const m = mesh(new THREE.DodecahedronGeometry(0.5 * s), '#8a8780', p.x, 0.25 * s, p.z);
    m.rotation.set(1, 2, 3);
    world.add(m);
    obstacles.push({ x: p.x, z: p.z, r: 0.5 * s });
  },
  river(p) {
    world.add(mesh(new THREE.PlaneGeometry(460, p.w).rotateX(-Math.PI / 2), '#4f86b8', 0, 0.03, p.z, { roughness: 0.2, metalness: 0.15, flatShading: false }));
  },
  board(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), '#5a3b22', -0.7, 1.1, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), '#5a3b22', 0.7, 1.1, 0));
    g.add(mesh(new THREE.BoxGeometry(1.6, 1.15, 0.06), '#6b4a2a', 0, 1.5, 0));
    const tex = canvasTex('decree', 512, 380, (x) => {
      x.fillStyle = '#efe7d2'; x.fillRect(0, 0, 512, 380);
      x.fillStyle = '#2a2018'; x.textAlign = 'center';
      x.font = 'bold 54px Georgia, serif'; x.fillText('ВЫСОЧАЙШIЙ', 256, 70);
      x.font = 'bold 64px Georgia, serif'; x.fillText('УКАЗЪ', 256, 140);
      x.font = '30px Georgia, serif';
      ['25 iюня 1916 г.', 'о привлеченiи мужского', 'инородческаго населенiя', 'на тыловыя работы'].forEach((s, i) => x.fillText(s, 256, 200 + i * 42));
    });
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.04), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
    paper.position.set(0, 1.5, 0.04);
    g.add(paper);
    place(g, p, 0.9);
  },
  poles(p) {
    const tops = [];
    for (let x = -60; x <= 60; x += 15) {
      world.add(mesh(new THREE.CylinderGeometry(0.08, 0.11, 6, 6), '#4a3a2a', x, 3, p.z));
      world.add(mesh(new THREE.BoxGeometry(0.08, 0.08, 1.2), '#4a3a2a', x, 5.6, p.z));
      tops.push(new THREE.Vector3(x, 5.62, p.z - 0.5), new THREE.Vector3(x, 5.62, p.z + 0.5));
    }
    const lineMat = new THREE.LineBasicMaterial({ color: '#2a2a2a' });
    for (const side of [0, 1]) {
      const pts = tops.filter((_, i) => i % 2 === side), curve = [];
      for (let i = 0; i < pts.length - 1; i++) {
        for (let k = 0; k <= 8; k++) {
          const q = pts[i].clone().lerp(pts[i + 1], k / 8);
          q.y -= Math.sin((k / 8) * Math.PI) * 0.6;
          curve.push(q);
        }
      }
      world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve), lineMat));
    }
  },
  // дом XIX — начала XX века: стены с окнами и скатная крыша
  house(p) {
    const g = new THREE.Group(), w = p.w || 7, h = p.h || 5, d = w * 0.7, col = p.color || '#c9a77a';
    const front = new THREE.MeshStandardMaterial({ map: windowTex(col, 2, Math.max(3, Math.round(w / 2)), '#2d3a4a'), roughness: 0.9 });
    const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [mat(col), mat(col), mat(col), mat(col), front, front]);
    walls.position.y = h / 2;
    g.add(walls);
    const roof = mesh(new THREE.ConeGeometry(w * 0.74, h * 0.45, 4), snowy ? '#eef0f3' : '#5d3a2a', 0, h + h * 0.22, 0);
    roof.rotation.y = Math.PI / 4;
    roof.scale.z = d / w;
    g.add(roof);
    if (p.label) { const s = signMesh(p.label, w * 0.6); s.position.set(0, h * 0.82, d / 2 + 0.02); g.add(s); }
    place(g, p, Math.max(w, d) * 0.62);
  },
  // многоэтажный дом советского и нашего времени
  tower(p) {
    const g = new THREE.Group(), w = p.w || 8, h = p.h || 12, d = p.d || 6;
    const side = new THREE.MeshStandardMaterial({ map: windowTex(p.color || '#d8d2c4', Math.round(h / 2.6), Math.round(w / 1.6), p.glass || '#3d566e'), roughness: 0.85 });
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), side);
    b.position.y = h / 2;
    g.add(b);
    g.add(mesh(new THREE.BoxGeometry(w + 0.3, 0.3, d + 0.3), snowy ? '#eef0f3' : '#7a7a7a', 0, h + 0.15, 0));
    if (p.label) { const s = signMesh(p.label, w * 0.7); s.position.set(0, h + 1.2, 0); g.add(s); }
    place(g, p, Math.max(w, d) * 0.6);
  },
  lamp(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.05, 0.08, 3.4, 6), '#2a2d33', 0, 1.7, 0));
    g.add(mesh(new THREE.SphereGeometry(0.2, 8, 6), '#fff1c4', 0, 3.5, 0, { emissive: '#ffd27a', emissiveIntensity: 1.2 }));
    place(g, p, 0.25);
  },
  sledge(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(1.8, 0.4, 0.9), '#6b4a2a', 0, 0.45, 0));
    g.add(mesh(new THREE.BoxGeometry(2.1, 0.06, 0.06), '#3a2a1e', 0, 0.12, 0.4));
    g.add(mesh(new THREE.BoxGeometry(2.1, 0.06, 0.06), '#3a2a1e', 0, 0.12, -0.4));
    place(g, p, 1);
  },
  car(p) {
    const g = new THREE.Group(), c = p.color || '#e9e4d8';
    g.add(mesh(new THREE.BoxGeometry(3.6, 0.7, 1.6), c, 0, 0.65, 0));
    g.add(mesh(new THREE.BoxGeometry(1.9, 0.6, 1.45), c, -0.2, 1.3, 0));
    g.add(mesh(new THREE.BoxGeometry(1.7, 0.45, 1.5), '#2d3a4a', -0.2, 1.3, 0, { roughness: 0.2 }));
    for (const [x, z] of [[1.1, 0.8], [1.1, -0.8], [-1.2, 0.8], [-1.2, -0.8]]) {
      const wh = mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 12), '#1a1a1a', x, 0.35, z);
      wh.rotation.x = Math.PI / 2;
      g.add(wh);
    }
    place(g, p, 1.9);
  },
  // курган сакского вождя
  kurgan(p) {
    const s = p.s || 1;
    const m = mesh(new THREE.SphereGeometry(4 * s, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#9a8a5a', p.x, 0, p.z);
    m.scale.y = 0.4;
    world.add(m);
    obstacles.push({ x: p.x, z: p.z, r: 4 * s });
  },
  // каменное изваяние — балбал
  balbal(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(0.55, 1.4, 0.35), '#8e8a80', 0, 0.7, 0));
    g.add(mesh(new THREE.SphereGeometry(0.26, 7, 6), '#8e8a80', 0, 1.6, 0));
    g.add(mesh(new THREE.BoxGeometry(0.3, 0.05, 0.05), '#6e6a60', 0, 1.62, 0.24));
    g.add(mesh(new THREE.BoxGeometry(0.1, 0.4, 0.06), '#6e6a60', 0.12, 1.05, 0.18));
    place(g, p, 0.4);
  },
  // полуземлянка эпохи энеолита и бронзы (Ботай)
  hut(p) {
    const g = new THREE.Group();
    const dome = mesh(new THREE.SphereGeometry(2, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), '#7a6248', 0, 0, 0);
    dome.scale.y = 0.75;
    g.add(dome);
    g.add(mesh(new THREE.BoxGeometry(0.8, 1, 0.6), '#2a1d14', 0, 0.5, 1.75));
    for (let i = 0; i < 6; i++) {
      const pole = mesh(new THREE.CylinderGeometry(0.04, 0.05, 1, 5), '#5a3b22', Math.cos(i) * 0.3, 1.6, Math.sin(i) * 0.3);
      pole.rotation.set(Math.sin(i) * 0.4, 0, Math.cos(i) * 0.4);
      g.add(pole);
    }
    place(g, p, 2);
  },
  // город Великого Шёлкового пути: глинобитная стена и дома с куполами
  city(p) {
    const g = new THREE.Group(), wall = '#c9a878';
    g.add(mesh(new THREE.BoxGeometry(34, 3.2, 1.2), wall, 0, 1.6, 0));
    for (let i = -16; i <= 16; i += 2) g.add(mesh(new THREE.BoxGeometry(0.9, 0.6, 1.25), wall, i, 3.5, 0));
    for (const x of [-17, 17]) g.add(mesh(new THREE.CylinderGeometry(1.4, 1.6, 4.5, 10), wall, x, 2.25, 0));
    g.add(mesh(new THREE.BoxGeometry(3, 2.6, 1.4), '#5a3b22', 0, 1.3, 0.1));
    for (const [x, z, h, dome] of [[-9, -5, 4, '#c9a878'], [-2, -7, 6, '#3f8fa8'], [6, -5, 4.5, '#c9a878'], [11, -8, 5, '#c9a878']]) {
      g.add(mesh(new THREE.BoxGeometry(4, h, 4), wall, x, h / 2, z));
      g.add(mesh(new THREE.SphereGeometry(1.7, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), dome, x, h, z));
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.rot || 0;
    world.add(g);
  },
  // мавзолей с голубым куполом (Ходжа Ахмед Яссауи, Туркестан)
  mausoleum(p) {
    const g = new THREE.Group(), wall = '#cdb08a';
    g.add(mesh(new THREE.BoxGeometry(10, 9, 8), wall, 0, 4.5, 0));
    g.add(mesh(new THREE.BoxGeometry(12, 13, 2.5), wall, 0, 6.5, 4));
    g.add(mesh(new THREE.BoxGeometry(4, 8, 0.3), '#3a2a1e', 0, 4, 5.3));
    g.add(mesh(new THREE.CylinderGeometry(3, 3, 2, 16), '#3f8fa8', 0, 10, -1));
    const dome = mesh(new THREE.SphereGeometry(3.2, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), '#2f9fbf', 0, 11, -1, { roughness: 0.4 });
    dome.scale.y = 1.3;
    g.add(dome);
    place(g, p, 7);
  },
  // Байтерек (Астана, с 2002 года)
  baiterek(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(3.5, 4, 1.5, 16), '#e9e6df', 0, 0.75, 0));
    g.add(mesh(new THREE.CylinderGeometry(1.1, 2.4, 26, 12), '#f4f2ec', 0, 14, 0));
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const rib = mesh(new THREE.CylinderGeometry(0.12, 0.12, 6, 5), '#f4f2ec', Math.cos(a) * 2.6, 29, Math.sin(a) * 2.6);
      rib.rotation.set(Math.sin(a) * 0.35, 0, -Math.cos(a) * 0.35);
      g.add(rib);
    }
    g.add(mesh(new THREE.SphereGeometry(3, 20, 14), '#f2c14e', 0, 31, 0, { metalness: 0.7, roughness: 0.25, flatShading: false }));
    place(g, p, 4);
  },
};

function waveFlag(g, material, w, h, y) {
  const geo = new THREE.PlaneGeometry(w, h, 10, 1).translate(w / 2, 0, 0);
  const flag = new THREE.Mesh(geo, material);
  flag.position.set(0.05, y, 0);
  g.add(flag);
  const base = geo.attributes.position.array.slice();
  ticks.push((time) => {
    const a = geo.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const x = base[i * 3];
      a.setZ(i, Math.sin(x * 3 - time * 4) * 0.12 * x);
    }
    a.needsUpdate = true;
  });
}

function animal(p, camel) {
  const g = new THREE.Group(), body = p.color || '#7a4a2a', dark = '#1d1510';
  const leg = camel ? 1.1 : 0.82;
  g.add(mesh(new THREE.BoxGeometry(1.4, 0.55, 0.45), body, 0, leg + 0.23, 0));
  if (camel) {
    g.add(mesh(new THREE.SphereGeometry(0.32, 8, 6), body, 0.25, leg + 0.6, 0));
    g.add(mesh(new THREE.SphereGeometry(0.3, 8, 6), body, -0.35, leg + 0.58, 0));
  }
  const neck = new THREE.Group();
  neck.position.set(0.6, leg + 0.38, 0);
  neck.add(mesh(new THREE.BoxGeometry(0.26, camel ? 0.95 : 0.75, 0.26), body, 0, 0.3, 0));
  if (!camel) neck.add(mesh(new THREE.BoxGeometry(0.1, 0.7, 0.3), dark, -0.12, 0.32, 0));
  neck.add(mesh(new THREE.BoxGeometry(0.55, 0.24, 0.24), body, 0.2, camel ? 0.8 : 0.7, 0));
  neck.rotation.z = camel ? -0.2 : -0.55;
  g.add(neck);
  for (const [x, z] of [[0.55, 0.15], [0.55, -0.15], [-0.55, 0.15], [-0.55, -0.15]]) {
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, leg, 6), body, x, leg / 2, z));
  }
  const tail = mesh(new THREE.CylinderGeometry(0.03, 0.1, 0.7, 6), dark, -0.82, leg + 0.05, 0);
  tail.rotation.z = 0.5;
  g.add(tail);
  place(g, p, 1);
  const phase = Math.random() * 10, base = neck.rotation.z;
  ticks.push((time) => {
    neck.rotation.z = base - (Math.sin(time * 0.4 + phase) > 0.3 ? 0.55 : 0); // пасётся
    tail.rotation.x = Math.sin(time * 2 + phase) * 0.25;
  });
}

function addMotes(color, snow) {
  const n = Math.round((snow ? 600 : 260) * (MOBILE ? 0.5 : 1)), arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 26;
    arr.set([Math.cos(a) * r, 0.3 + Math.random() * 8, Math.sin(a) * r], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  // Круглая мягкая точка вместо квадрата: без текстуры частицы у самой камеры
  // превращались в крупные белые квадраты, похожие на ошибку отрисовки.
  const dot = canvasTex('mote-dot', 32, 32, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.45, 'rgba(255,255,255,.75)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
  world.add(new THREE.Points(geo, new THREE.PointsMaterial({
    color, map: dot, size: snow ? 0.08 : 0.06, transparent: true, opacity: snow ? 0.9 : 0.7,
    depthWrite: false, blending: snow ? THREE.NormalBlending : THREE.AdditiveBlending,
  })));
  ticks.push((time, dt) => {
    for (let i = 0; i < n; i++) {
      let y = arr[i * 3 + 1] + (snow ? -dt * 0.7 : dt * 0.25);
      if (y > 8.3) y = 0.3;
      if (y < 0) y = 8;
      arr[i * 3 + 1] = y;
      arr[i * 3] += Math.sin(time + i) * dt * (snow ? 0.3 : 0.15);
    }
    geo.attributes.position.needsUpdate = true;
  });
}

// ---------- Люди ----------
const SKIN = '#c8946a';
function makeNpc(d, start) {
  const o = d.outfit, g = new THREE.Group();
  if (o.coat) {
    g.add(mesh(new THREE.CylinderGeometry(0.27, 0.34, 0.9, 10), o.robe, 0, 0.9, 0));
    for (const x of [-0.11, 0.11]) {
      g.add(mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.48, 7), '#25252b', x, 0.24, 0));
      g.add(mesh(new THREE.BoxGeometry(0.13, 0.08, 0.24), '#151515', x, 0.04, 0.04));
    }
    g.add(mesh(new THREE.CylinderGeometry(0.345, 0.345, 0.05, 10), o.trim, 0, 0.46, 0));
  } else {
    g.add(mesh(new THREE.CylinderGeometry(0.26, 0.46, 1.2, 10), o.robe, 0, 0.6, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.08, 10), o.trim, 0, 0.04, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.09, 10), o.trim, 0, 1.08, 0));
    for (const x of [-0.12, 0.12]) g.add(mesh(new THREE.BoxGeometry(0.13, 0.08, 0.26), '#2a1d14', x, 0.04, 0.12));
  }
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.46, 10), o.robe, 0, 1.38, 0));
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.5, 0.04), o.trim, 0, 1.36, 0.25));

  const arms = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(0.3 * side, 1.56, 0);
    arm.add(mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.62, 7), o.robe, 0, -0.31, 0));
    arm.add(mesh(new THREE.CylinderGeometry(0.098, 0.098, 0.06, 7), o.trim, 0, -0.58, 0));
    arm.add(mesh(new THREE.SphereGeometry(0.07, 7, 5), SKIN, 0, -0.66, 0));
    arm.rotation.z = 0.16 * side;
    g.add(arm);
    arms.push(arm);
  }

  const head = new THREE.Group();
  head.position.y = 1.8;
  head.add(mesh(new THREE.SphereGeometry(0.17, 14, 10), SKIN));
  for (const x of [-0.06, 0.06]) {
    head.add(mesh(new THREE.SphereGeometry(0.022, 6, 4), '#1a1410', x, 0.03, 0.155));
    head.add(mesh(new THREE.BoxGeometry(0.06, 0.014, 0.02), o.beard || '#2a1d14', x, 0.075, 0.15));
  }
  const nose = mesh(new THREE.ConeGeometry(0.025, 0.06, 5), '#b98258', 0, -0.01, 0.175);
  nose.rotation.x = Math.PI / 2;
  head.add(nose);
  if (o.beard) {
    const beard = mesh(new THREE.ConeGeometry(0.1, 0.22, 7), o.beard, 0, -0.17, 0.1);
    beard.rotation.x = Math.PI;
    head.add(beard);
    head.add(mesh(new THREE.BoxGeometry(0.14, 0.03, 0.03), o.beard, 0, -0.06, 0.16));
  }
  addHat(head, o);
  g.add(head);
  addHold(g, arms, o.hold);

  const label = makeLabel();
  label.position.y = 2.6;
  g.add(label);

  g.position.set(d.x, 0, d.z);
  g.rotation.y = Math.atan2(start.x - d.x, start.z - d.z);
  world.add(g);
  const n = { d, g, head, label, arms, base: g.rotation.y, phase: Math.random() * 6 };
  g.traverse((m) => { m.userData.npc = n; });
  npcs.push(n);
  obstacles.push({ x: d.x, z: d.z, r: 0.55 });
  drawLabel(n);
}

function addHat(head, o) {
  const fur = '#5a3b22';
  switch (o.hat) {
    case 'crown':
      head.add(mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.16, 12), fur, 0, 0.16, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.14, 12), o.hatTop, 0, 0.3, 0));
      head.add(mesh(new THREE.TorusGeometry(0.195, 0.02, 5, 14).rotateX(Math.PI / 2), '#d9b24a', 0, 0.22, 0));
      { const f = mesh(new THREE.ConeGeometry(0.04, 0.42, 6), '#f4f1e8', 0.05, 0.5, -0.03); f.rotation.z = -0.3; head.add(f); }
      break;
    case 'borik':
      head.add(mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.16, 12), fur, 0, 0.16, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.13, 12), o.hatTop || '#7a2430', 0, 0.29, 0));
      break;
    case 'kalpak':
      head.add(mesh(new THREE.ConeGeometry(0.21, 0.46, 12), '#f2efe6', 0, 0.32, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.05, 12), '#1d1d1d', 0, 0.11, 0));
      break;
    case 'saka': // остроконечная шапка, как у «Золотого человека»
      head.add(mesh(new THREE.ConeGeometry(0.19, 0.6, 10), '#2a2420', 0, 0.38, 0));
      for (let i = 0; i < 4; i++) head.add(mesh(new THREE.ConeGeometry(0.03, 0.12, 4), '#e6bf63', 0, 0.2 + i * 0.12, 0.13 - i * 0.03));
      break;
    case 'helmet':
      head.add(mesh(new THREE.ConeGeometry(0.2, 0.36, 12), '#8d9299', 0, 0.3, 0, { metalness: 0.6, roughness: 0.4 }));
      head.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.16, 5), '#d9b24a', 0, 0.54, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.22, 12, 1, true), '#6e737a', 0, -0.05, -0.02, { side: THREE.DoubleSide }));
      break;
    case 'turban': {
      const tb = mesh(new THREE.SphereGeometry(0.22, 12, 8), '#f4f1e8', 0, 0.15, 0);
      tb.scale.set(1, 0.65, 1);
      head.add(tb);
      break;
    }
    case 'kimeshek': { // белый тюрбан сверху и покрывало вокруг лица; спереди вырез — лицо открыто
      head.add(mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.2, 12), '#f4f1e8', 0, 0.17, 0));
      const wrap = mesh(new THREE.CylinderGeometry(0.2, 0.31, 0.42, 14, 1, true, 0.75, Math.PI * 2 - 1.5), '#f4f1e8', 0, -0.13, -0.01, { side: THREE.DoubleSide });
      head.add(wrap);
      head.add(mesh(new THREE.TorusGeometry(0.175, 0.025, 6, 16, Math.PI * 1.25).rotateZ(-Math.PI * 0.125), '#f4f1e8', 0, 0.0, 0.06));
      break;
    }
    case 'scarf':
      head.add(mesh(new THREE.SphereGeometry(0.19, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), o.trim || '#e8e0cc', 0, 0.0, -0.02));
      head.add(mesh(new THREE.ConeGeometry(0.16, 0.35, 10), o.trim || '#e8e0cc', 0, -0.15, -0.1));
      break;
    case 'cap':
      head.add(mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.1, 12), '#202020', 0, 0.14, 0));
      head.add(mesh(new THREE.TorusGeometry(0.17, 0.012, 4, 14).rotateX(Math.PI / 2), '#d9b24a', 0, 0.12, 0));
      break;
    case 'cap-soviet':
      head.add(mesh(new THREE.CylinderGeometry(0.2, 0.17, 0.09, 12), '#3a3d44', 0, 0.15, -0.01));
      head.add(mesh(new THREE.BoxGeometry(0.2, 0.02, 0.1), '#2a2d33', 0, 0.11, 0.17));
      break;
    case 'furcap':
      head.add(mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.2, 12), '#2a2422', 0, 0.18, 0));
      break;
    case 'bare':
      head.add(mesh(new THREE.SphereGeometry(0.178, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), '#1d1510', 0, 0.01, -0.01));
      break;
    case 'tymak':
      head.add(mesh(new THREE.SphereGeometry(0.22, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), fur, 0, 0.06, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.12, 10), o.hatTop || '#4a4038', 0, 0.26, 0));
      head.add(mesh(new THREE.BoxGeometry(0.07, 0.24, 0.15), fur, -0.19, -0.05, 0));
      head.add(mesh(new THREE.BoxGeometry(0.07, 0.24, 0.15), fur, 0.19, -0.05, 0));
      break;
  }
}

function addHold(g, [left, right], hold) {
  if (!hold) return;
  const item = new THREE.Group();
  switch (hold) {
    case 'dombra': {
      const body = mesh(new THREE.SphereGeometry(0.14, 10, 8), '#8a5a2b');
      body.scale.set(1, 1.4, 0.45);
      item.add(body, mesh(new THREE.BoxGeometry(0.05, 0.6, 0.03), '#5a3b22', 0, 0.45, 0));
      item.position.set(0.02, 1.25, 0.32);
      item.rotation.z = 0.95;
      left.rotation.x = -0.9; right.rotation.x = -0.7;
      break;
    }
    case 'book':
      item.add(mesh(new THREE.BoxGeometry(0.3, 0.05, 0.38), '#2d4a35'));
      item.add(mesh(new THREE.BoxGeometry(0.28, 0.055, 0.36), '#f1e9d2', 0, 0.005, 0.005));
      item.position.set(0, 1.2, 0.36);
      item.rotation.x = 0.5;
      left.rotation.x = -1; right.rotation.x = -1;
      break;
    case 'paper':
      item.add(mesh(new THREE.BoxGeometry(0.32, 0.42, 0.01), '#efe7d2'));
      item.position.set(0, 1.3, 0.4);
      item.rotation.x = -0.35;
      left.rotation.x = -1.1; right.rotation.x = -1.1;
      break;
    case 'falcon': {
      const b = mesh(new THREE.SphereGeometry(0.11, 8, 6), '#6b4a2a');
      b.scale.set(0.8, 1.3, 0.9);
      item.add(b, mesh(new THREE.SphereGeometry(0.07, 8, 6), '#7a5a3a', 0, 0.17, 0.02));
      const beak = mesh(new THREE.ConeGeometry(0.025, 0.07, 5), '#e0b020', 0, 0.17, 0.09);
      beak.rotation.x = Math.PI / 2;
      item.add(beak);
      item.position.set(0.5, 1.12, 0.42);
      right.rotation.set(-1.25, 0, 0.3);
      break;
    }
    case 'staff':
    case 'spear':
      item.add(mesh(new THREE.CylinderGeometry(0.025, 0.03, 2.4, 6), '#6b4a2a', 0, 1.2, 0));
      if (hold === 'spear') item.add(mesh(new THREE.ConeGeometry(0.05, 0.3, 6), '#b8bec6', 0, 2.5, 0, { metalness: 0.6, roughness: 0.4 }));
      item.position.set(0.45, 0, 0.2);
      right.rotation.set(-0.35, 0, 0.1);
      break;
    case 'rifle':
      item.add(mesh(new THREE.BoxGeometry(0.05, 1.1, 0.07), '#3a2a1e'));
      item.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.5, 5), '#30343a', 0, 0.75, 0));
      item.position.set(0.12, 1.35, -0.3);
      item.rotation.z = 0.6;
      break;
  }
  g.add(item);
}

function makeLabel() {
  const c = document.createElement('canvas');
  c.width = 768; c.height = 128;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, fog: false, toneMapped: false }));
  s.scale.set(3, 0.5, 1);
  s.renderOrder = 10;
  return s;
}

function questionsLeft(n) { return n.d.chron || n.d.lines.some((_, i) => !state.asked.has(n.d.id + ':' + i)); }
function isKnown(d) { return d.known || state.known.has(d.id); }

function drawLabel(n) {
  const c = n.label.material.map.image, g = c.getContext('2d'), mid = c.width / 2;
  g.clearRect(0, 0, c.width, c.height);
  const text = isKnown(n.d) ? L(n.d.name) : '';
  const left = questionsLeft(n);
  const badge = (x) => {
    g.fillStyle = '#e6bf63'; g.strokeStyle = '#16161a'; g.lineWidth = 4;
    g.beginPath(); g.arc(x, 64, 30, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#16161a'; g.font = 'bold 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('?', x, 66);
  };
  if (text) {
    g.font = 'bold 40px system-ui, sans-serif';
    const w = Math.min(g.measureText(text).width + 40, 620), x = mid - w / 2 - (left ? 36 : 0);
    g.fillStyle = '#fff'; g.strokeStyle = '#16161a'; g.lineWidth = 4;
    g.beginPath(); g.roundRect(x, 32, w, 64, 10); g.fill(); g.stroke();
    g.fillStyle = '#16161a'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(text, x + 20, 66, w - 40);
    if (left) badge(x + w + 40);
  } else if (left) badge(mid);
  n.label.material.map.needsUpdate = true;
}

// ---------- Мини-видения машины времени ----------
// Для любого события: мир его эпохи, шежіреші рассказывает о нём, двое местных — для атмосферы.
const SLOTS = [[-13, -6], [-15, 4], [7, -12], [11, -3], [-6, -15], [2, -17], [13, 8], [-17, -14]];
const HERDS = [[8, 5], [11, 7], [9, 10], [6, 8]];
function eraProps(era, year) {
  const P = [], s = (i, extra) => ({ x: SLOTS[i][0], z: SLOTS[i][1], rot: (i * 1.3) % 3, ...extra });
  const herd = (type, n, colors) => HERDS.slice(0, n).forEach(([x, z], i) => P.push({ type, x, z, rot: i * 1.7, color: colors?.[i] }));
  switch (era.id) {
    case 'stone':
      [0, 1, 3, 4, 6].forEach((i) => P.push(s(i, { type: 'hut' })));
      herd('horse', 4, ['#8a6a44', '#c9b48a', '#5a4030', '#a07a50']);
      P.push({ type: 'fire', x: -4.5, z: 0.5 }, { type: 'stone', x: 4, z: 2 }, { type: 'stone', x: -10, z: 10, s: 1.5 });
      break;
    case 'saka':
      P.push({ type: 'kurgan', x: -14, z: -14, s: 1.4 }, { type: 'kurgan', x: 6, z: -18 }, { type: 'kurgan', x: 16, z: -6, s: 0.8 });
      [1, 3, 6].forEach((i) => P.push(s(i, { type: 'yurt', color: '#d8c8a8' })));
      P.push({ type: 'tug', x: -9.5, z: -2, color: '#b8342b' }, { type: 'fire', x: -4.5, z: 0.5 }, { type: 'balbal', x: 3, z: -6 });
      herd('horse', 3, ['#c9a46a', '#5a4030', '#8a5a33']);
      break;
    case 'turk':
      P.push({ type: 'city', x: 0, z: -22 }, { type: 'balbal', x: -9, z: -6 }, { type: 'balbal', x: -10.5, z: -5 }, { type: 'balbal', x: 4, z: -8 });
      [1, 6].forEach((i) => P.push(s(i, { type: 'yurt' })));
      P.push({ type: 'tug', x: -9.5, z: -1, color: '#2b5fb4' }, { type: 'fire', x: -4.5, z: 0.5 });
      herd('camel', 2);
      P.push({ type: 'horse', x: 9, z: 10, rot: 1 });
      break;
    case 'horde':
      [0, 1, 3, 4, 6].forEach((i) => P.push(s(i, { type: 'yurt' })));
      if (year >= 1390) P.push({ type: 'mausoleum', x: 4, z: -24, rot: 0.2 });
      P.push({ type: 'tug', x: -9.5, z: -2, color: '#f2efe6' }, { type: 'fire', x: -4.5, z: 0.5 });
      herd('camel', 2);
      P.push({ type: 'horse', x: 9, z: 10, rot: 1 }, { type: 'horse', x: 6, z: 8, rot: 2, color: '#3a2a20' });
      break;
    case 'khanate':
      [0, 1, 2, 3, 4, 6].forEach((i) => P.push(s(i, { type: 'yurt' })));
      P.push({ type: 'tug', x: -9.5, z: -2, color: '#2b5fb4' }, { type: 'fire', x: -4.5, z: 0.5 });
      herd('horse', 4, ['#7a4a2a', '#d8c7a0', '#3a2a20', '#8a5a33']);
      break;
    case 'empire':
      [0, 1, 4].forEach((i) => P.push(s(i, { type: 'yurt', color: '#d0c6ae' })));
      P.push(s(2, { type: 'house', w: 7, h: 4, color: '#8a6a4a' }), s(3, { type: 'house', w: 6, h: 4, color: '#9a7a5a' }));
      if (year >= 1870) P.push({ type: 'poles', z: -22 });
      P.push({ type: 'fire', x: -4.5, z: 0.5 });
      herd('horse', 2, ['#5a4030', '#2c2019']);
      break;
    case 'soviet':
      P.push(s(0, { type: 'tower', w: 9, h: 12, color: '#d8d0c0' }), s(2, { type: 'tower', w: 12, h: 9, color: '#e2dccf' }),
        s(3, { type: 'tower', w: 7, h: 15, color: '#cfc8b8' }), s(5, { type: 'tower', w: 10, h: 10, color: '#d6cfbf' }));
      P.push({ type: 'flag', x: 6, z: -8, color: '#c8282a' }, { type: 'lamp', x: -3, z: -4 }, { type: 'lamp', x: 5, z: 2 }, { type: 'poles', z: -26 });
      if (year >= 1950) P.push({ type: 'car', x: 9, z: 5, rot: 1.2, color: '#6a8a6a' });
      P.push({ type: 'tree', x: -9, z: 8, fir: true }, { type: 'tree', x: 12, z: 9, fir: true });
      break;
    default: // modern
      P.push(s(0, { type: 'tower', w: 8, h: 22, color: '#bcd4e6', glass: '#5a8fb8' }), s(2, { type: 'tower', w: 12, h: 12, color: '#e8eef2', glass: '#3d6f96' }),
        s(3, { type: 'tower', w: 7, h: 28, color: '#c8dbe8', glass: '#4a86b0' }), s(5, { type: 'tower', w: 10, h: 16, color: '#dfe7ec', glass: '#356a92' }));
      P.push({ type: 'flag', x: 6, z: -8, sun: true }, { type: 'lamp', x: -3, z: -4 }, { type: 'lamp', x: 5, z: 2 });
      if (year >= 2002) P.push({ type: 'baiterek', x: -2, z: -40 });
      P.push({ type: 'car', x: 9, z: 5, rot: 1.2, color: '#d23a3a' }, { type: 'tree', x: -9, z: 8 }, { type: 'tree', x: 12, z: 9 });
  }
  return P;
}

const AMBIENT = {
  stone: { look: T2('Охотник в шкурах', 'Аң терісін киген аңшы'), outfit: { robe: '#7a5a3a', trim: '#5a3b22', hat: 'bare', beard: '#2a1d14', hold: 'spear' },
    say: T2('Мы приручили коней: теперь у нас есть молоко и мясо круглый год.', 'Жылқыны қолға үйреттік: енді жыл бойы сүт пен ет бар.') },
  saka: { look: T2('Сакский воин', 'Сақ жауынгері'), outfit: { robe: '#8a2a1e', trim: '#e6bf63', hat: 'saka', beard: '#2a1d14', hold: 'spear' },
    say: T2('Наши вожди носят остроконечные шапки, а в курганах их хоронят с золотом.', 'Көсемдеріміз шошақ бөрік киеді, оларды қорғандарға алтынмен жерлейді.') },
  turk: { look: T2('Караванщик', 'Керуенші'), outfit: { robe: '#6a4a8a', trim: '#e8e0cc', hat: 'turban', beard: '#2a1d14' },
    say: T2('Караваны идут по Великому Шёлковому пути: из Китая — шёлк, обратно — кони и серебро.', 'Керуендер Ұлы Жібек жолымен жүреді: Қытайдан — жібек, кері — жылқы мен күміс.') },
  horde: { look: T2('Нукер в шлеме', 'Дулығалы нөкер'), outfit: { robe: '#5a4a2a', trim: '#8d9299', hat: 'helmet', beard: '#2a1d14', hold: 'spear' },
    say: T2('Степью правят потомки Чингисхана. В ставке говорят о новых походах.', 'Даланы Шыңғыс ханның ұрпақтары билейді. Ордада жаңа жорықтар туралы айтады.') },
  khanate: { look: T2('Жигит в бөрике', 'Бөрікті жігіт'), outfit: { robe: '#2d4f7a', trim: '#d9b24a', hat: 'borik', hatTop: '#2d4f7a' },
    say: T2('Весной наши аулы кочуют на жайляу, а зимой возвращаются на кыстау.', 'Көктемде ауылдарымыз жайлауға көшеді, қыста қыстауға қайтады.') },
  empire: { look: T2('Аульный учитель', 'Ауыл мұғалімі'), outfit: { robe: '#4a4038', trim: '#8a7a5a', hat: 'tymak', hatTop: '#4a4038', beard: '#3a2a20', hold: 'book' },
    say: T2('В уезде открыли русско-казахскую школу. Наши дети учатся читать и писать.', 'Уезде орыс-қазақ мектебі ашылды. Балаларымыз оқып-жазуды үйреніп жатыр.') },
  soviet: { look: T2('Рабочий в кепке', 'Кепкалы жұмысшы'), outfit: { robe: '#3a4a5a', trim: '#2a2a2a', hat: 'cap-soviet', coat: true },
    say: T2('Строим заводы, шахты и железные дороги — всё по пятилетнему плану.', 'Зауыттар, шахталар, темір жолдар салып жатырмыз — бәрі бесжылдық жоспар бойынша.') },
  modern: { look: T2('Выпускница', 'Түлек қыз'), outfit: { robe: '#2b5fb4', trim: '#f4f1e8', hat: 'scarf', hold: 'book', coat: true },
    say: T2('Готовлюсь к ЕНТ. История Казахстана — мой любимый предмет!', 'ҰБТ-ға дайындалып жүрмін. Қазақстан тарихы — сүйікті пәнім!') },
};

function miniConfig(e) {
  const year = evYear(e), era = eraOf(year), amb = AMBIENT[era.id];
  const modern = era.id === 'soviet' || era.id === 'modern';
  const chron = {
    id: 'chron', chron: true, known: true, lines: [], name: modern ? UI.teacher : UI.chronicler, look: modern ? UI.teacher : UI.chroniclerLook,
    x: -5.5, z: 2.5, outfit: modern ? { robe: '#3a3226', trim: '#6b5a3a', hat: 'bare', beard: '#9a9a9a', hold: 'book', coat: true } : { robe: '#5b4a3a', trim: '#c9a46a', hat: 'kalpak', beard: '#f0f0f0', hold: 'dombra' },
  };
  const local = { id: 'amb', known: true, lines: [], name: amb.look, look: amb.look, x: -2.5, z: -3, outfit: amb.outfit, hello: amb.say };
  const apa = { id: 'apa', known: true, lines: [], name: T2('Апа', 'Апа'), look: T2('Апа', 'Апа'), x: -8, z: -2.5,
    outfit: modern ? { robe: '#6a2d3a', trim: '#e8e0cc', hat: 'scarf', coat: true } : { robe: '#8c3b2a', trim: '#f2efe6', hat: 'kimeshek' },
    hello: modern ? T2('Заходи, попей чаю, путник.', 'Кір, шай іш, жолаушы.') : T2('Садись, выпей кумыса, путь был долгий.', 'Отыр, қымыз іш, жолың ұзақ болды ғой.') };
  return { world: era.world, props: eraProps(era, year), npcs: [chron, local, apa], start: { x: 0, z: 10 } };
}

// ---------- Управление ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'KeyE' && state.mode === 'play') { const n = nearestNpc(3.2); if (n) openTalk(n); }
  if (e.code === 'KeyT' && (state.mode === 'play' || state.mode === 'menu')) toggleMachine();
  if (e.code === 'Escape') { if (state.mode === 'talk') closeTalk(); notesEl.hidden = true; machineEl.hidden = true; }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: 0 };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag || state.mode !== 'play') return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.moved > 5) canvas.classList.add('dragging');
  player.yaw -= dx * 0.005;
  player.pitch = Math.max(-0.9, Math.min(0.6, player.pitch - dy * 0.004));
});
canvas.addEventListener('pointerup', (e) => {
  canvas.classList.remove('dragging');
  if (drag && drag.moved < 6 && state.mode === 'play') clickAt(e);
  drag = null;
});

const ray = new THREE.Raycaster();
function clickAt(e) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hitNpc = ray.intersectObjects(npcs.map((n) => n.g), true)[0];
  if (hitNpc) return walkTo(hitNpc.object.userData.npc);
  // Далёкий человек на экране узкий, палец или мышь легко промахнуться.
  // Ищем того, чья фигура (от ног до головы) ближе всего к точке нажатия, — до 48 px.
  const px = e.clientX - r.left, py = e.clientY - r.top;
  let close = null, closeD = 48;
  for (const n of npcs) {
    for (const h of [0.4, 1.0, 1.7, 2.6]) {
      const v = new THREE.Vector3(n.d.x, h, n.d.z).project(camera);
      if (v.z > 1) continue; // за спиной
      const d = Math.hypot((v.x + 1) / 2 * r.width - px, (1 - v.y) / 2 * r.height - py);
      if (d < closeD) { closeD = d; close = n; }
    }
  }
  if (close) return walkTo(close);
  const hitGround = ray.intersectObject(ground)[0];
  if (!hitGround) return;
  const p = hitGround.point;
  const near = npcs.find((n) => Math.hypot(n.d.x - p.x, n.d.z - p.z) < 1.3); // клик у ног — тоже разговор
  if (near) return walkTo(near);
  player.auto = { x: p.x, z: p.z };
}

function walkTo(n) {
  const dx = player.pos.x - n.d.x, dz = player.pos.z - n.d.z, len = Math.hypot(dx, dz) || 1;
  if (len < 3.2) return openTalk(n);
  player.auto = { x: n.d.x + (dx / len) * 2.4, z: n.d.z + (dz / len) * 2.4, npc: n };
}

// Ближайший человек в пределах max. Тот, кто перед глазами (±70°), важнее того, кто за спиной:
// иначе подсказка «заговорить» называет человека, которого ученик не видит.
function nearestNpc(max) {
  let best = null, bd = max, front = null, fd = max;
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  for (const n of npcs) {
    const dx = n.d.x - player.pos.x, dz = n.d.z - player.pos.z, d = Math.hypot(dx, dz);
    if (d < bd) { bd = d; best = n; }
    if (d < fd && (dx * fx + dz * fz) / (d || 1) > 0.34) { fd = d; front = n; }
  }
  return front || best;
}

function lerpAngle(a, b, k) {
  const d = ((((b - a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  return a + d * k;
}

function collide() {
  for (const o of obstacles) {
    const dx = player.pos.x - o.x, dz = player.pos.z - o.z, d = Math.hypot(dx, dz), min = o.r + 0.35;
    if (d < min && d > 0.0001) { player.pos.x = o.x + (dx / d) * min; player.pos.z = o.z + (dz / d) * min; }
  }
  const r = Math.hypot(player.pos.x, player.pos.z), lim = walkLimit;
  if (r > lim) { player.pos.x *= lim / r; player.pos.z *= lim / r; }
}

// ---------- Кадр ----------
const clock = new THREE.Clock();
let walkPhase = 0;
let frameNo = 0, slow = 0;
function frame() {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const raw = clock.getDelta(), dt = Math.min(raw, 0.05), time = clock.elapsedTime;
  frameNo++;
  // в меню и за экранами сцена — только фон: рисуем через кадр
  if ((state.mode === 'menu' || state.mode === 'guess' || state.mode === 'browse') && frameNo % 2) return;
  update(dt, time);
  if (frameNo % 3 === 0) renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  // если кадры долго дольше 45 мс (меньше ~22 FPS) — снижаем разрешение, но не ниже 0.75
  slow = raw > 0.045 && raw < 0.5 ? slow + raw : Math.max(0, slow - raw * 0.5);
  if (slow > 2 && pixelRatio > 0.75) {
    pixelRatio = Math.max(0.75, pixelRatio - 0.25);
    renderer.setPixelRatio(pixelRatio);
    resize();
    slow = 0;
  }
}

function update(dt, time) {
  let moving = false;
  if (state.mode === 'menu') player.yaw += dt * 0.06;

  if (state.mode === 'play') {
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - joy.y;
    const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + joy.x;
    const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
    player.yaw += turn * dt * 1.8;
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 7 : 4.2;
    // Скорость набирается и гасится плавно: шаг не «дёргается» при нажатии и отпускании.
    const len = Math.hypot(f, s), k = Math.min(1, dt * (len ? 9 : 12));
    const want = len ? Math.min(1, len) * speed : 0;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const vx = len ? ((fx * f + Math.cos(player.yaw) * s) / len) * want : 0;
    const vz = len ? ((fz * f - Math.sin(player.yaw) * s) / len) * want : 0;
    player.vel.x += (vx - player.vel.x) * k;
    player.vel.y += (vz - player.vel.y) * k;
    if (len) player.auto = null;
    if (len || player.vel.lengthSq() > 0.01) {
      player.pos.x += player.vel.x * dt;
      player.pos.z += player.vel.y * dt;
      moving = player.vel.lengthSq() > 0.5;
    } else if (player.auto) {
      const a = player.auto, dx = a.x - player.pos.x, dz = a.z - player.pos.z, d = Math.hypot(dx, dz);
      const npcDist = a.npc ? Math.hypot(a.npc.d.x - player.pos.x, a.npc.d.z - player.pos.z) : Infinity;
      a.stuck = (a.prev !== undefined && a.prev - d < speed * dt * 0.3) ? (a.stuck || 0) + dt : 0; // упёрся в препятствие
      a.prev = d;
      if (d < 0.15 || npcDist < 2.7 || a.stuck > 0.4) {
        player.auto = null;
        // Шёл к человеку, но упёрся в костёр или соседа — всё равно заговорить:
        // ученик нажал на человека, значит, хочет разговора, а не второго нажатия.
        if (a.npc) openTalk(a.npc);
      } else {
        const step = Math.min(d, speed * dt);
        player.pos.x += (dx / d) * step;
        player.pos.z += (dz / d) * step;
        player.yaw = lerpAngle(player.yaw, Math.atan2(-dx, -dz), Math.min(1, dt * 5));
        moving = true;
      }
    }
    collide();
    const near = nearestNpc(3.2);
    const text = near ? t('talkHint', { who: isKnown(near.d) ? L(near.d.name) : L(near.d.look).toLowerCase() }) : '';
    hint.hidden = !text;
    if (text && hint.textContent !== text) hint.textContent = text;
  } else hint.hidden = true;

  if (state.mode === 'talk' && state.talk) {
    const n = state.talk, dx = n.d.x - player.pos.x, dz = n.d.z - player.pos.z;
    player.yaw = lerpAngle(player.yaw, Math.atan2(-dx, -dz) + 0.25, Math.min(1, dt * 4));
    player.pitch += (-0.06 - player.pitch) * Math.min(1, dt * 4);
  }

  walkPhase += moving ? dt * 9 : 0;
  player.y += (heightAt(player.pos.x, player.pos.z) - player.y) * Math.min(1, dt * 10);
  camera.position.set(player.pos.x, player.y + 1.62 + (moving ? Math.sin(walkPhase) * 0.035 : 0), player.pos.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;

  for (const n of npcs) {
    if (!n.hd) n.g.position.y = Math.sin(time * 1.6 + n.phase) * 0.012;
    const dx = player.pos.x - n.d.x, dz = player.pos.z - n.d.z, d = Math.hypot(dx, dz);
    const talking = state.talk === n;
    if (talking) n.g.rotation.y = lerpAngle(n.g.rotation.y, Math.atan2(dx, dz), Math.min(1, dt * 3));
    else n.g.rotation.y = lerpAngle(n.g.rotation.y, n.base, Math.min(1, dt));
    let look = 0;
    if (d < 7) {
      look = Math.atan2(dx, dz) - n.g.rotation.y;
      look = Math.atan2(Math.sin(look), Math.cos(look));
      look = Math.max(-1, Math.min(1, look));
    }
    if (n.hd) {
      n.look += (look - n.look) * Math.min(1, dt * 4);
      n.talk += ((talking ? 1 : 0) - n.talk) * Math.min(1, dt * 3);
      animatePerson(n.hd, time, n.phase, n.look, talking, n.talk);
      continue;
    }
    n.head.rotation.y += (look - n.head.rotation.y) * Math.min(1, dt * 4);
    if (talking) n.arms[0].rotation.z = -0.16 - Math.max(0, Math.sin(time * 5)) * 0.25;
  }
  hdTick?.(time, player.pos);
  joyEl.hidden = !(MOBILE && state.mode === 'play');
  for (const f of ticks) f(time, dt);
}

// ---------- Разговор и дәптер ----------
let typing = null;
function typeText(text) {
  clearInterval(typing);
  let i = 0;
  talkText.textContent = '';
  typing = setInterval(() => {
    i += 2;
    talkText.textContent = text.slice(0, i);
    if (i >= text.length) clearInterval(typing);
  }, 18);
  talkText.onclick = () => { clearInterval(typing); talkText.textContent = text; };
}

function openTalk(n) {
  state.mode = 'talk';
  state.talk = n;
  n.label.visible = false;
  player.auto = null;
  notesEl.hidden = true;
  machineEl.hidden = true;
  talkEl.hidden = false;
  if (n.d.chron) return chronTalk(t('chronHello', { date: evDate(state.ev) }));
  renderTalk(L(n.d.hello));
}

function renderTalk(text) {
  const n = state.talk, d = n.d;
  talkName.textContent = isKnown(d) ? L(d.name) : L(d.look);
  typeText(text);
  talkQs.textContent = '';
  d.lines.forEach((line, i) => {
    const asked = state.asked.has(d.id + ':' + i);
    talkQs.append(button((asked ? '✓ ' : '') + L(line.q), 'btn' + (asked ? ' asked' : ''), () => ask(n, line, i)));
  });
  talkQs.append(button(t('leave'), 'btn', closeTalk));
}

function ask(n, line, i) {
  state.asked.add(n.d.id + ':' + i);
  if (line.reveal) state.known.add(n.d.id);
  if (line.clue) addClue(line.clue, isKnown(n.d) ? n.d.name : n.d.look);
  drawLabel(n);
  renderTalk(L(line.a));
}

// шежіреші: рассказывает о событии из набора данных и проверяет дату
function chronTalk(text) {
  const n = state.talk, e = state.ev;
  talkName.textContent = L(n.d.name);
  typeText(text);
  talkQs.textContent = '';
  talkQs.append(
    button(t('qWhat'), 'btn', () => chronTalk(`${evTitle(e)}. ${t('textRu')}${e.text}`)),
    button(t('qWhere'), 'btn', () => chronTalk(t('aWhere', { place: e.place }))),
    button(t('qWhen'), 'btn', () => chronTalk(t('aWhen', { date: evDate(e) }))),
    ...(exactYear(e) ? [button(t('qTest'), 'btn primary', chronTest)] : []),
    button(t('leave'), 'btn', closeTalk),
  );
}

// Вопрос о годе задаёт и проверяет сервер: каждое событие засчитывается один раз,
// а счёт «знаю даты» хранится в базе и одинаков на телефоне и ноутбуке.
async function chronTest() {
  const e = state.ev;
  typeText(t('testQ', { title: evTitle(e) }));
  const yl = (n) => (n < 0 ? `${-n} ${lang === 'kk' ? 'б.з.д.' : 'до н. э.'}` : String(n));
  talkQs.textContent = '';
  let q;
  try {
    q = await getJSON('/api/vision/machine/question?event=' + encodeURIComponent(e.id));
  } catch (err) {
    talkQs.append(button(t('leave'), 'btn', closeTalk));
    return toast(err.message);
  }
  const row = el('div', { className: 'opt-row' });
  let done = false;
  const buttons = q.options.map((year) => {
    const b = button(yl(year), 'btn', async () => {
      if (done) return;
      done = true;
      buttons.forEach((x) => (x.disabled = true));
      try {
        const r = await postJSON('/api/vision/machine/answer', { qid: q.qid, pick: year });
        b.classList.add(r.correct ? 'right' : 'wrong');
        if (!r.correct) buttons[q.options.indexOf(r.right)]?.classList.add('right'); // показать верный
        if (r.correct) addClue(T2(`${e.date_label} — ${e.title}`, `${evDate(e)} — ${evTitle(e)}`), UI.chronicler);
        typeText(r.correct ? t('testRight') + (r.points ? ` +${r.points}` : '') : t('testWrong', { date: evDate(e) }));
        machineKnownCount = r.known;
        machineTotal = r.total;
        renderMachineScore();
      } catch (err) {
        toast(err.message);
      }
    });
    row.append(b);
    return b;
  });
  talkQs.append(row, button(t('leave'), 'btn', closeTalk));
}

function closeTalk() {
  clearInterval(typing);
  talkEl.hidden = true;
  if (state.talk) state.talk.label.visible = true;
  state.talk = null;
  state.mode = 'play';
}

function addClue(text, from) {
  if (state.clues.some((c) => L(c.text) === L(text))) return;
  state.clues.push({ text, from });
  toast(t('toDaptar') + L(text));
  renderNotes();
  if (state.kind === 'story' && state.clues.length >= state.v.need && !state.unlockedToast) {
    state.unlockedToast = true;
    setTimeout(() => toast(t('unlocked')), 2600);
  }
}

function renderNotes() {
  notesList.textContent = '';
  for (const c of state.clues) notesList.append(el('li', {}, L(c.text), el('small', {}, L(c.from))));
  notesEmpty.hidden = state.clues.length > 0;
  if (state.kind === 'story') {
    const total = state.v.npcs.reduce((s, n) => s + n.lines.filter((l) => l.clue).length, 0);
    $('hud-clues').textContent = t('clues', { n: state.clues.length, t: total, need: state.v.need });
    guessBtn.hidden = false;
    guessBtn.disabled = state.clues.length < state.v.need;
  } else if (state.ev) {
    $('hud-clues').textContent = evTitle(state.ev);
    guessBtn.hidden = true;
  }
}

let toastTimer = null;
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2600);
}

$('talk-close').onclick = closeTalk;
$('open-notes').onclick = () => { notesEl.hidden = !notesEl.hidden; machineEl.hidden = true; };
$('notes-close').onclick = () => { notesEl.hidden = true; };
$('open-machine').onclick = () => toggleMachine();
$('machine-close').onclick = () => { machineEl.hidden = true; };
guessBtn.onclick = showGuess;

// ---------- Экраны ----------
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, attrs);
  e.append(...children);
  return e;
}
function button(text, className, onclick) {
  const b = el('button', { className }, text);
  b.onclick = onclick;
  return b;
}

// Рекорды хранит сервер (/api/vision/best); без сервера — запасной вариант в браузере.
let bests = {};
function best(id) { return Number(bests[id] || 0); }
async function loadBests() {
  try {
    bests = await getJSON('/api/vision/best');
  } catch {
    bests = {};
    VISIONS.forEach((v) => { bests[v.id] = Number(localStorage.getItem('vision.best.' + v.id) || 0); });
  }
}
function newRun() {
  return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function showMenu() {
  renderMenu();
  // Пока ученик читает меню, модели первого видения загружаются; потом аул становится фоном.
  const v0 = VISIONS[0];
  if (v0.hd && !world.userData.hd) {
    loadPack(v0.hd.pack).then((pk) => {
      if (state.mode !== 'menu') return;
      buildWorld({ ...v0, hdPack: pk });
      world.userData.hd = true;
      player.pos.set(0, 0, 4);
      player.y = heightAt(0, 4);
    }).catch(() => {});
  }
  loadBests().then(() => { if (state.mode === 'menu' && !state.resultShown) renderMenu(); });
}

function renderMenu() {
  state.mode = 'menu';
  state.resultShown = false;
  hud.hidden = true; talkEl.hidden = true; notesEl.hidden = true; machineEl.hidden = true;
  screen.hidden = false;
  const list = el('div', { className: 'stack' });
  VISIONS.forEach((v, i) => {
    const b = best(v.id);
    const card = button(`${t('vision')} ${i + 1} · ${b ? `${L(v.title)}, ${L(v.date)}` : L(v.teaser)}`, 'btn card', () => enterVision(i));
    card.append(el('small', {}, b ? t('solved', { n: b }) : t('notSolved')));
    list.append(card);
  });
  screenBody.replaceChildren(
    el('h1', {}, t('title')),
    el('p', {}, t('intro')),
    el('p', { className: 'keys muted', innerHTML: t('keys') }),
    el('h2', {}, '⏳ ' + t('machine')),
    el('p', { className: 'muted' }, t('machineHint')),
    button(t('openMachine'), 'btn primary', () => openMachine()),
    el('h2', {}, t('stories')),
    el('p', { className: 'muted' }, t('storiesHint')),
    list,
  );
}

function travel(cfg, after) {
  canvas.classList.add('dream');
  haze.className = 'on';
  screen.hidden = true;
  talkEl.hidden = true; notesEl.hidden = true; machineEl.hidden = true;
  state.mode = 'entering';
  const wait = new Promise((ok) => setTimeout(ok, 900));
  Promise.all([withPack(cfg), wait]).then(([c]) => {
    hideLoading();
    buildWorld(c);
    player.pos.set(c.start.x, 0, c.start.z);
    player.y = heightAt(c.start.x, c.start.z);
    player.vel.set(0, 0);
    player.yaw = c.hdPack ? c.hd.yaw ?? 0 : 0.35; // в простых сценах люди — слева от взгляда
    player.pitch = -0.04;
    player.auto = null;
    after();
    hud.hidden = false;
    state.mode = 'play';
    // в HD-сцене фиолетовую дымку снимаем совсем: она гасит настоящее небо
    requestAnimationFrame(() => { canvas.classList.remove('dream'); haze.className = c.hdPack ? '' : 'soft'; });
    setTimeout(() => toast(t(!c.hdPack ? 'peopleLeft' : ['alash', 'ind'].includes(c.hd.pack) ? 'peopleSquare' : 'peopleAhead')), 1800);
  });
}

// Модели видения: загружаются один раз (≈9 МБ), дальше берутся из памяти.
// Если сеть подвела — видение открывается в простой графике, играть можно.
function withPack(cfg) {
  if (!cfg.hd) return Promise.resolve(cfg);
  return loadPack(cfg.hd.pack, showLoading)
    .then((pk) => ({ ...cfg, hdPack: pk }))
    .catch(() => { hideLoading(); setTimeout(() => toast(t('loadFail')), 1200); return cfg; });
}
const loadingEl = $('loading');
function showLoading(p) {
  if (state.mode !== 'entering') return;
  loadingEl.hidden = false;
  loadingEl.querySelector('span').textContent = t('loading', { p: Math.round(p * 100) });
  loadingEl.querySelector('i').style.width = `${Math.round(p * 100)}%`;
}
function hideLoading() { loadingEl.hidden = true; }

// ---------- Джойстик на телефоне ----------
const joyEl = $('joy'), joyKnob = joyEl.querySelector('i');
const joy = { x: 0, y: 0, id: null };
joyEl.addEventListener('pointerdown', (e) => {
  joy.id = e.pointerId;
  try { joyEl.setPointerCapture(e.pointerId); } catch { /* палец уже ушёл */ }
  moveJoy(e);
});
joyEl.addEventListener('pointermove', (e) => { if (e.pointerId === joy.id) moveJoy(e); });
for (const ev of ['pointerup', 'pointercancel']) {
  joyEl.addEventListener(ev, (e) => {
    if (e.pointerId !== joy.id) return;
    joy.id = null; joy.x = 0; joy.y = 0;
    joyKnob.style.transform = '';
  });
}
function moveJoy(e) {
  const r = joyEl.getBoundingClientRect(), R = r.width / 2;
  let dx = (e.clientX - r.left - R) / R, dy = (e.clientY - r.top - R) / R;
  const d = Math.hypot(dx, dy);
  if (d > 1) { dx /= d; dy /= d; }
  joy.x = Math.abs(dx) < 0.12 ? 0 : dx;
  joy.y = Math.abs(dy) < 0.12 ? 0 : dy;
  joyKnob.style.transform = `translate(${dx * R * 0.55}px, ${dy * R * 0.55}px)`;
}

function resetRun(kind) {
  Object.assign(state, { kind, clues: [], known: new Set(), asked: new Set(), mistakes: 0, talk: null, unlockedToast: false, run: newRun() });
}

function enterVision(i) {
  state.index = i;
  state.v = VISIONS[i];
  state.ev = events.find((e) => e.id === state.v.event) || null;
  resetRun('story');
  travel(state.v, () => {
    renderNotes();
    setHudTitle();
  });
}

function enterEvent(e) {
  const story = VISIONS.findIndex((v) => v.event === e.id);
  if (story >= 0) return enterVision(story);
  state.ev = e;
  resetRun('machine');
  travel(miniConfig(e), () => {
    renderNotes();
    setHudTitle();
  });
}

function setHudTitle() {
  $('hud-title').textContent = state.kind === 'story'
    ? `${t('vision')} ${state.index + 1} · ${t('whereAmI').toLowerCase()}`
    : `⏳ ${evDate(state.ev)} · ${L(eraOf(evYear(state.ev)).name)}`;
}

function showGuess() {
  if (state.mode === 'talk') closeTalk();
  state.mode = 'guess';
  notesEl.hidden = true; machineEl.hidden = true;
  screen.hidden = false;
  const v = state.v, picks = [], locked = [];
  const msg = el('p', { className: 'muted' });
  const blocks = v.quiz.map((q, qi) => {
    const row = el('div', { className: 'quiz-row' });
    const shuffled = q.options.map((o, k) => ({ text: L(o), right: k === 0 })).sort(() => Math.random() - 0.5);
    for (const opt of shuffled) {
      const b = button(opt.text, 'btn', () => {
        if (locked[qi]) return;
        row.querySelectorAll('.btn').forEach((x) => x.classList.remove('picked', 'wrong'));
        b.classList.add('picked');
        picks[qi] = { opt, b };
      });
      row.append(b);
    }
    return el('div', {}, el('h2', {}, L(q.q)), row);
  });
  const check = button(t('check'), 'btn primary', () => {
    if (v.quiz.some((_, qi) => !picks[qi])) { msg.textContent = t('answerAll'); return; }
    let wrong = 0;
    v.quiz.forEach((_, qi) => {
      const p = picks[qi];
      if (p.opt.right) { p.b.classList.add('right'); locked[qi] = true; }
      else if (!locked[qi]) { p.b.classList.add('wrong'); wrong++; picks[qi] = null; }
    });
    if (!wrong) return leaveVision();
    state.mistakes += wrong;
    msg.textContent = t('wrong', { n: wrong });
  });
  const back = button(t('backToPeople'), 'btn', () => { screen.hidden = true; state.mode = 'play'; });
  screenBody.replaceChildren(el('h1', {}, t('guessTitle')), el('p', { className: 'muted' }, t('guessHint')), ...blocks, msg, el('div', { className: 'stack' }, check, back));
}

function leaveVision() {
  state.mode = 'exit';
  screen.hidden = true;
  hud.hidden = true;
  canvas.classList.add('dream');
  haze.className = 'on';
  setTimeout(showResult, 2300);
}

function showResult() {
  const v = state.v, score = Math.max(20, 100 - 15 * state.mistakes);
  const saved = el('p', { className: 'muted' }, t('saving'));
  postJSON('/api/vision/result', { vision: v.id, run: state.run, mistakes: state.mistakes })
    .then((r) => {
      bests[v.id] = r.best;
      saved.textContent = r.points ? t('saved', { p: r.points, t: r.total }) : t('savedAgain', { t: r.total });
    })
    .catch(() => {
      if (score > best(v.id)) { bests[v.id] = score; localStorage.setItem('vision.best.' + v.id, score); }
      saved.textContent = t('savedLocal');
    });
  state.resultShown = true;
  canvas.classList.remove('dream');
  haze.className = '';
  state.mode = 'menu';
  screen.hidden = false;
  const buttons = el('div', { className: 'stack' });
  if (VISIONS[state.index + 1]) buttons.append(button(t('next'), 'btn primary', () => enterVision(state.index + 1)));
  buttons.append(button('⏳ ' + t('machine'), 'btn', () => openMachine(v.event)));
  buttons.append(button(t('allVisions'), 'btn', showMenu));
  screenBody.replaceChildren(
    el('p', { className: 'muted' }, t('wake')),
    el('h1', {}, L(v.title)),
    el('p', {}, el('b', {}, L(v.date)), ' · ', L(v.place), ' · ', t('entTopic'), String(v.topic)),
    el('p', { className: 'score' }, t('score', { s: score, m: state.mistakes, c: state.clues.length })),
    saved,
    el('h2', {}, t('remember')),
    el('ul', {}, ...v.facts.map((f) => el('li', {}, L(f)))),
    el('p', { className: 'fact' }, L(v.ent)),
    buttons,
  );
}

// ---------- Машина времени ----------
const range = $('m-range');
async function loadEvents() {
  try {
    events = await getJSON('/api/vision/events');
  } catch {
    events = [];
  }
  range.max = Math.max(0, events.length - 1);
}

function toggleMachine() {
  if (machineEl.hidden) openMachine(); else machineEl.hidden = true;
}

function openMachine(eventId) {
  if (state.mode === 'talk') closeTalk();
  notesEl.hidden = true;
  if (!events.length) { toast('/api/vision/events — нет связи с сервером'); return; }
  if (state.mode === 'menu') { screen.hidden = true; state.mode = 'browse'; }
  const i = events.findIndex((e) => e.id === (eventId || state.ev?.id));
  setMachine(i >= 0 ? i : machineIndex);
  machineEl.hidden = false;
}

function setMachine(i) {
  machineIndex = Math.max(0, Math.min(events.length - 1, i));
  range.value = machineIndex;
  const e = events[machineIndex];
  if (!e) return;
  const era = eraOf(evYear(e));
  $('m-era').textContent = L(era.name);
  $('m-date').textContent = evDate(e);
  $('m-title').textContent = evTitle(e);
  const meta = [e.place];
  if (VISIONS.some((v) => v.event === e.id)) meta.unshift(t('storyMark'));
  if (e.in_ent_100) meta.push('★ ' + t('ent100'));
  $('m-meta').textContent = meta.join(' · ');
  const chips = $('m-eras');
  chips.textContent = '';
  for (const er of ERAS) {
    const first = events.findIndex((x) => eraOf(evYear(x)) === er);
    if (first >= 0) chips.append(button(L(er.name), er === era ? 'on' : '', () => setMachine(first)));
  }
  chips.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  renderMachineScore();
}
let machineKnownCount = 0, machineTotal = 0;
function renderMachineScore() {
  $('m-score').textContent = t('machineScore', { n: machineKnownCount, total: machineTotal || events.length });
}
async function loadMachineKnown() {
  try {
    const r = await getJSON('/api/vision/machine/known');
    machineKnownCount = r.known;
    machineTotal = r.total;
    renderMachineScore();
  } catch { /* нет связи — счёт обновится после ответа */ }
}

range.addEventListener('input', () => setMachine(Number(range.value)));
$('m-prev').onclick = () => setMachine(machineIndex - 1);
$('m-next').onclick = () => setMachine(machineIndex + 1);
$('m-go').onclick = () => { if (events[machineIndex]) enterEvent(events[machineIndex]); };
$('machine-close').onclick = () => {
  machineEl.hidden = true;
  if (state.mode === 'browse') showMenu(); // закрыли машину времени из меню — вернуться в меню
};

// ---------- Язык интерфейса ----------
function applyLang() {
  document.documentElement.lang = lang;
  document.title = `${t('title')} · 3D`;
  document.querySelectorAll('[data-t]').forEach((n) => { n.textContent = t(n.dataset.t); });
  $('lang').textContent = t('lang');
  if (state.mode === 'talk') closeTalk();
  for (const n of npcs) drawLabel(n);
  if (state.v && !hud.hidden) { renderNotes(); setHudTitle(); }
  if (!machineEl.hidden) setMachine(machineIndex);
  if (state.mode === 'menu' && !state.resultShown) renderMenu();
}
$('lang').onclick = () => {
  lang = lang === 'ru' ? 'kk' : 'ru';
  localStorage.setItem('vision.lang', lang);
  applyLang();
};

// ---------- Старт ----------
state.v = VISIONS[0];
buildWorld(VISIONS[0]);
player.pos.set(0, 0, 4);
resize();
applyLang();
showMenu();
loadEvents().then(loadMachineKnown);
frame();
