// Видение: 3D-путешествие в событие истории Казахстана.
// Ученик «проваливается» в прошлое, расспрашивает людей, собирает подсказки
// и называет событие, год и героя — как в вопросе ЕНТ. Тогда видение отпускает.
import * as THREE from 'three';
import { VISIONS } from './vision-data.js';

requireName(); // из app.js: без имени — на главную

// ---------- DOM ----------
const $ = (id) => document.getElementById(id);
const canvas = $('scene'), haze = $('haze'), hud = $('hud'), hint = $('hint');
const talkEl = $('talk'), talkName = $('talk-name'), talkText = $('talk-text'), talkQs = $('talk-questions');
const notesEl = $('notes'), notesList = $('notes-list'), notesEmpty = $('notes-empty');
const screen = $('screen'), screenBody = $('screen-body'), toastEl = $('toast');
const guessBtn = $('open-guess');

// ---------- Three.js ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 500);
camera.rotation.order = 'YXZ';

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

// ---------- Состояние ----------
const state = { mode: 'menu', index: 0, v: null, clues: [], known: new Set(), asked: new Set(), mistakes: 0, talk: null, unlockedToast: false };
const player = { pos: new THREE.Vector3(0, 0, 10), yaw: 0, pitch: -0.04, auto: null };
let world = null, npcs = [], obstacles = [], ticks = [], ground = null;

// ---------- Мир ----------
function noise(x, z) { return Math.sin(x * 0.13 + Math.sin(z * 0.07) * 2) * 0.5 + Math.sin(z * 0.11 + x * 0.05) * 0.5; }
function groundH(x, z, hills) {
  const r = Math.hypot(x, z);
  if (r < 38) return 0;
  const k = r - 38;
  return k * k * 0.004 * hills * (1.2 + noise(x, z));
}

function buildWorld(v) {
  if (world) {
    scene.remove(world);
    world.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.map) o.material.map.dispose(); });
  }
  world = new THREE.Group();
  scene.add(world);
  npcs = []; obstacles = []; ticks = [];
  const w = v.world;

  // небо — градиентная сфера, туман того же цвета, что горизонт
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(w.skyTop) }, bottom: { value: new THREE.Color(w.skyBottom) } },
    vertexShader: 'varying vec3 vP; void main(){ vec4 p = modelMatrix * vec4(position, 1.0); vP = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = normalize(vP - cameraPosition).y; gl_FragColor = vec4(mix(bottom, top, smoothstep(-0.02, 0.45, h)), 1.0); }',
  }));
  sky.onBeforeRender = () => sky.position.copy(camera.position);
  world.add(sky);
  scene.fog = new THREE.Fog(w.skyBottom, 40, 240);

  world.add(new THREE.HemisphereLight(w.skyTop, w.ground[1], 1.1));
  const sun = new THREE.DirectionalLight('#fff2d6', w.sun);
  sun.position.set(30, 40, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 120 });
  sun.shadow.bias = -0.0005;
  world.add(sun);

  // земля с пятнами цвета и холмами вдали
  const geo = new THREE.PlaneGeometry(420, 420, 110, 110).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, colors = [];
  const c1 = new THREE.Color(w.ground[0]), c2 = new THREE.Color(w.ground[1]), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, groundH(x, z, w.hills));
    c.copy(c1).lerp(c2, (noise(x * 1.7, z * 1.7) + 1) / 2);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
  ground.receiveShadow = true;
  world.add(ground);

  // горы по кругу
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.sin(i * 7) * 0.1, d = 150 + (i % 3) * 25;
    const h = (w.snowPeaks ? 40 : 18) + Math.abs(Math.sin(i * 3.7)) * (w.snowPeaks ? 45 : 16);
    const r = h * 0.9 + 15;
    const x = Math.cos(a) * d, z = Math.sin(a) * d, y = groundH(x, z, w.hills) - 2;
    world.add(mesh(new THREE.ConeGeometry(r, h, 7), w.mountains, x, y + h / 2, z));
    if (w.snowPeaks) world.add(mesh(new THREE.ConeGeometry(r * 0.32, h * 0.32, 7), '#f4f6fa', x, y + h - h * 0.16 + 0.3, z));
  }

  // трава
  const tuft = new THREE.ConeGeometry(0.07, 0.35, 4);
  const grass = new THREE.InstancedMesh(tuft, mat(w.grass), 900);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 900; i++) {
    const a = Math.random() * Math.PI * 2, r = 2 + Math.sqrt(Math.random()) * 60;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, s = 0.6 + Math.random() * 0.9;
    m4.makeScale(s, s, s).setPosition(x, groundH(x, z, w.hills) + 0.15 * s, z);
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

  v.props.forEach((p) => PROPS[p.type](p, w));
  v.npcs.forEach(makeNpc);
  addMotes(w.mote);

  world.traverse((o) => { if (o.isMesh && o !== ground && o !== sky) { o.castShadow = true; o.receiveShadow = true; } });
}

const PROPS = {
  yurt(p) {
    const g = new THREE.Group(), s = p.s || 1, felt = p.color || '#ece3cf';
    g.add(mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.7, 20), felt, 0, 0.85, 0));
    g.add(mesh(new THREE.CylinderGeometry(2.22, 2.22, 0.22, 20), '#a8322a', 0, 1.45, 0));
    g.add(mesh(new THREE.ConeGeometry(2.45, 1.35, 20), felt, 0, 2.35, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.14, 12), '#6b4a2a', 0, 3.0, 0));
    g.add(mesh(new THREE.BoxGeometry(0.85, 1.35, 0.1), '#b5482f', 0, 0.68, 2.18));
    g.add(mesh(new THREE.BoxGeometry(0.6, 1.1, 0.12), '#d9b24a', 0, 0.62, 2.2));
    g.scale.setScalar(s);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.rot || 0;
    world.add(g);
    obstacles.push({ x: p.x, z: p.z, r: 2.3 * s });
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
    flame.castShadow = false;
    g.add(flame, inner);
    const light = new THREE.PointLight('#ff8a3a', 6, 12, 1.6);
    light.position.y = 1;
    g.add(light);
    g.position.set(p.x, 0, p.z);
    world.add(g);
    obstacles.push({ x: p.x, z: p.z, r: 0.9 });
    ticks.push((t) => {
      const f = 1 + Math.sin(t * 13) * 0.08 + Math.sin(t * 7.3) * 0.07;
      flame.scale.set(f, f * (1 + Math.sin(t * 9) * 0.1), f);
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
    const flagGeo = new THREE.PlaneGeometry(1.4, 0.8, 8, 1).translate(0.7, 0, 0);
    const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: p.color, side: THREE.DoubleSide, roughness: 0.9 }));
    flag.position.set(0.05, 3.0, 0);
    g.add(flag);
    g.position.set(p.x, 0, p.z);
    world.add(g);
    obstacles.push({ x: p.x, z: p.z, r: 0.4 });
    const base = flagGeo.attributes.position.array.slice();
    ticks.push((t) => {
      const a = flagGeo.attributes.position;
      for (let i = 0; i < a.count; i++) {
        const x = base[i * 3];
        a.setZ(i, Math.sin(x * 3 - t * 4) * 0.12 * x);
      }
      a.needsUpdate = true;
    });
  },
  horse(p) {
    const g = new THREE.Group(), body = p.color || '#7a4a2a', dark = '#1d1510';
    g.add(mesh(new THREE.BoxGeometry(1.4, 0.55, 0.45), body, 0, 1.05, 0));
    const neck = new THREE.Group();
    neck.position.set(0.6, 1.2, 0);
    const n = mesh(new THREE.BoxGeometry(0.28, 0.75, 0.28), body, 0, 0.3, 0);
    neck.add(n);
    neck.add(mesh(new THREE.BoxGeometry(0.1, 0.7, 0.3), dark, -0.12, 0.32, 0));
    neck.add(mesh(new THREE.BoxGeometry(0.55, 0.24, 0.24), body, 0.2, 0.7, 0));
    neck.rotation.z = -0.55;
    g.add(neck);
    for (const [x, z] of [[0.55, 0.15], [0.55, -0.15], [-0.55, 0.15], [-0.55, -0.15]]) {
      g.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.82, 6), body, x, 0.41, z));
    }
    const tail = mesh(new THREE.CylinderGeometry(0.03, 0.1, 0.7, 6), dark, -0.82, 0.85, 0);
    tail.rotation.z = 0.5;
    g.add(tail);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.rot || 0;
    world.add(g);
    obstacles.push({ x: p.x, z: p.z, r: 1 });
    const phase = Math.random() * 10;
    ticks.push((t) => {
      neck.rotation.z = -0.55 - (Math.sin(t * 0.4 + phase) > 0.3 ? 0.9 : 0) * 0.6; // пасётся
      tail.rotation.x = Math.sin(t * 2 + phase) * 0.25;
    });
  },
  tree(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.12, 0.2, 1.8, 6), '#5a3b22', 0, 0.9, 0));
    const crown = mesh(new THREE.SphereGeometry(0.9, 7, 6), '#4d7a35', 0, 3, 0);
    crown.scale.set(1, 2.1, 1);
    g.add(crown);
    g.position.set(p.x, 0, p.z);
    world.add(g);
  },
  stone(p) {
    const s = p.s || 1;
    const m = mesh(new THREE.DodecahedronGeometry(0.5 * s), '#8a8780', p.x, 0.25 * s, p.z);
    m.rotation.set(1, 2, 3);
    world.add(m);
    obstacles.push({ x: p.x, z: p.z, r: 0.5 * s });
  },
  river(p) {
    const r = mesh(new THREE.PlaneGeometry(420, p.w).rotateX(-Math.PI / 2), '#4f86b8', 0, 0.03, p.z, { roughness: 0.25, metalness: 0.1, flatShading: false });
    world.add(r);
  },
  board(p) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), '#5a3b22', -0.7, 1.1, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.2, 6), '#5a3b22', 0.7, 1.1, 0));
    g.add(mesh(new THREE.BoxGeometry(1.6, 1.15, 0.06), '#6b4a2a', 0, 1.5, 0));
    const c = document.createElement('canvas');
    c.width = 512; c.height = 380;
    const x = c.getContext('2d');
    x.fillStyle = '#efe7d2'; x.fillRect(0, 0, 512, 380);
    x.fillStyle = '#2a2018'; x.textAlign = 'center';
    x.font = 'bold 54px Georgia, serif'; x.fillText('ВЫСОЧАЙШIЙ', 256, 70);
    x.font = 'bold 64px Georgia, serif'; x.fillText('УКАЗЪ', 256, 140);
    x.font = '30px Georgia, serif';
    ['25 iюня 1916 г.', 'о привлеченiи мужского', 'инородческаго населенiя', 'на тыловыя работы'].forEach((s, i) => x.fillText(s, 256, 200 + i * 42));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.04), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 }));
    paper.position.set(0, 1.5, 0.04);
    g.add(paper);
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.rot || 0;
    world.add(g);
    obstacles.push({ x: p.x, z: p.z, r: 0.9 });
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
      const pts = tops.filter((_, i) => i % 2 === side);
      const curve = [];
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
};

function addMotes(color) {
  const n = 260, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.random() * 26;
    arr.set([Math.cos(a) * r, 0.3 + Math.random() * 6, Math.sin(a) * r], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.09, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
  world.add(pts);
  ticks.push((t, dt) => {
    for (let i = 0; i < n; i++) {
      let y = arr[i * 3 + 1] + dt * 0.25;
      if (y > 6.3) y = 0.3;
      arr[i * 3 + 1] = y;
      arr[i * 3] += Math.sin(t + i) * dt * 0.15;
    }
    geo.attributes.position.needsUpdate = true;
  });
}

// ---------- Люди ----------
const SKIN = '#c8946a';
function makeNpc(d) {
  const o = d.outfit, g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.26, 0.46, 1.2, 10), o.robe, 0, 0.6, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.47, 0.47, 0.08, 10), o.trim, 0, 0.04, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.09, 10), o.trim, 0, 1.08, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.46, 10), o.robe, 0, 1.38, 0));
  g.add(mesh(new THREE.BoxGeometry(0.06, 0.5, 0.04), o.trim, 0, 1.36, 0.25));

  const arms = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(0.3 * side, 1.56, 0);
    arm.add(mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.62, 7), o.robe, 0, -0.31, 0));
    arm.add(mesh(new THREE.SphereGeometry(0.07, 7, 5), SKIN, 0, -0.64, 0));
    arm.rotation.z = 0.16 * side;
    g.add(arm);
    arms.push(arm);
  }

  const head = new THREE.Group();
  head.position.y = 1.8;
  head.add(mesh(new THREE.SphereGeometry(0.17, 12, 9), SKIN));
  head.add(mesh(new THREE.SphereGeometry(0.022, 6, 4), '#1a1410', -0.06, 0.03, 0.155));
  head.add(mesh(new THREE.SphereGeometry(0.022, 6, 4), '#1a1410', 0.06, 0.03, 0.155));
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
  label.position.y = 2.55;
  g.add(label);

  g.position.set(d.x, 0, d.z);
  g.rotation.y = Math.atan2(state.v.start.x - d.x, state.v.start.z - d.z);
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
    case 'helmet':
      head.add(mesh(new THREE.ConeGeometry(0.2, 0.36, 12), '#8d9299', 0, 0.3, 0, { metalness: 0.6, roughness: 0.4 }));
      head.add(mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.16, 5), '#d9b24a', 0, 0.54, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.22, 12, 1, true), '#6e737a', 0, -0.05, -0.02, { side: THREE.DoubleSide }));
      break;
    case 'turban': {
      const t = mesh(new THREE.SphereGeometry(0.22, 12, 8), '#f4f1e8', 0, 0.15, 0);
      t.scale.set(1, 0.65, 1);
      head.add(t);
      break;
    }
    case 'kimeshek':
      head.add(mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.2, 12), '#f4f1e8', 0, 0.17, 0));
      head.add(mesh(new THREE.CylinderGeometry(0.19, 0.3, 0.34, 12), '#f4f1e8', 0, -0.2, -0.03));
      break;
    case 'cap':
      head.add(mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.1, 12), '#202020', 0, 0.14, 0));
      head.add(mesh(new THREE.TorusGeometry(0.17, 0.012, 4, 14).rotateX(Math.PI / 2), '#d9b24a', 0, 0.12, 0));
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
      item.position.set(0.5, 1.42, 0.3);
      right.rotation.set(-1.2, 0, 0.3);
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
  c.width = 640; c.height = 128;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, fog: false }));
  s.scale.set(2.5, 0.5, 1);
  s.renderOrder = 10;
  return s;
}

function questionsLeft(n) { return n.d.lines.some((_, i) => !state.asked.has(n.d.id + ':' + i)); }

function drawLabel(n) {
  const c = n.label.material.map.image, g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  const text = state.known.has(n.d.id) ? n.d.name : '';
  const left = questionsLeft(n);
  const badge = (x) => {
    g.fillStyle = '#e6bf63'; g.strokeStyle = '#16161a'; g.lineWidth = 4;
    g.beginPath(); g.arc(x, 64, 30, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = '#16161a'; g.font = 'bold 44px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('?', x, 66);
  };
  if (text) {
    g.font = 'bold 40px system-ui, sans-serif';
    const w = g.measureText(text).width + 40, x = 320 - w / 2 - (left ? 36 : 0);
    g.fillStyle = '#fff'; g.strokeStyle = '#16161a'; g.lineWidth = 4;
    g.beginPath(); g.roundRect(x, 32, w, 64, 10); g.fill(); g.stroke();
    g.fillStyle = '#16161a'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(text, x + 20, 66);
    if (left) badge(x + w + 40);
  } else if (left) badge(320);
  n.label.material.map.needsUpdate = true;
}

// ---------- Управление ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'KeyE' && state.mode === 'play') { const n = nearestNpc(3.2); if (n) openTalk(n); }
  if (e.code === 'Escape') { if (state.mode === 'talk') closeTalk(); notesEl.hidden = true; }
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

function nearestNpc(max) {
  let best = null, bd = max;
  for (const n of npcs) {
    const d = Math.hypot(player.pos.x - n.d.x, player.pos.z - n.d.z);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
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
  const r = Math.hypot(player.pos.x, player.pos.z), lim = 26;
  if (r > lim) { player.pos.x *= lim / r; player.pos.z *= lim / r; }
}

// ---------- Кадр ----------
const clock = new THREE.Clock();
let walkPhase = 0;
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  update(dt, t);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function update(dt, t) {
  let moving = false;
  if (state.mode === 'menu') player.yaw += dt * 0.06;

  if (state.mode === 'play') {
    const f = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const turn = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0);
    player.yaw += turn * dt * 1.8;
    const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 7 : 4.2;
    if (f || s) {
      player.auto = null;
      const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
      const len = Math.hypot(f, s);
      player.pos.x += ((fx * f + Math.cos(player.yaw) * s) / len) * speed * dt;
      player.pos.z += ((fz * f - Math.sin(player.yaw) * s) / len) * speed * dt;
      moving = true;
    } else if (player.auto) {
      const a = player.auto, dx = a.x - player.pos.x, dz = a.z - player.pos.z, d = Math.hypot(dx, dz);
      const npcDist = a.npc ? Math.hypot(a.npc.d.x - player.pos.x, a.npc.d.z - player.pos.z) : Infinity;
      a.stuck = (a.prev !== undefined && a.prev - d < speed * dt * 0.3) ? (a.stuck || 0) + dt : 0; // упёрся в препятствие
      a.prev = d;
      if (d < 0.15 || npcDist < 2.7 || a.stuck > 0.4) {
        player.auto = null;
        if (a.npc && npcDist < 4.5) openTalk(a.npc);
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
    const text = near ? `E или клик — заговорить: ${state.known.has(near.d.id) ? near.d.name : near.d.look.toLowerCase()}` : '';
    hint.hidden = !text;
    if (text && hint.textContent !== text) hint.textContent = text;
  } else hint.hidden = true;

  if (state.mode === 'talk' && state.talk) {
    const n = state.talk, dx = n.d.x - player.pos.x, dz = n.d.z - player.pos.z;
    player.yaw = lerpAngle(player.yaw, Math.atan2(-dx, -dz) + 0.25, Math.min(1, dt * 4));
    player.pitch += (-0.06 - player.pitch) * Math.min(1, dt * 4);
  }

  walkPhase += moving ? dt * 9 : 0;
  camera.position.set(player.pos.x, 1.62 + (moving ? Math.sin(walkPhase) * 0.04 : 0), player.pos.z);
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;

  for (const n of npcs) {
    n.g.position.y = Math.sin(t * 1.6 + n.phase) * 0.012;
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
    n.head.rotation.y += (look - n.head.rotation.y) * Math.min(1, dt * 4);
    if (talking) n.arms[0].rotation.z = 0.16 * -1 - Math.max(0, Math.sin(t * 5)) * 0.25;
  }
  for (const f of ticks) f(t, dt);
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
  talkEl.hidden = false;
  renderTalk(n.d.hello);
}

function renderTalk(text) {
  const n = state.talk, d = n.d;
  talkName.textContent = state.known.has(d.id) ? d.name : d.look;
  typeText(text);
  talkQs.textContent = '';
  d.lines.forEach((line, i) => {
    const b = document.createElement('button');
    const asked = state.asked.has(d.id + ':' + i);
    b.className = 'btn' + (asked ? ' asked' : '');
    b.textContent = (asked ? '✓ ' : '') + line.q;
    b.onclick = () => ask(n, line, i);
    talkQs.append(b);
  });
  const bye = document.createElement('button');
  bye.className = 'btn';
  bye.textContent = 'Отойти';
  bye.onclick = closeTalk;
  talkQs.append(bye);
}

function ask(n, line, i) {
  state.asked.add(n.d.id + ':' + i);
  if (line.reveal) state.known.add(n.d.id);
  if (line.clue) addClue(line.clue, state.known.has(n.d.id) ? n.d.name : n.d.look);
  drawLabel(n);
  renderTalk(line.a);
}

function closeTalk() {
  clearInterval(typing);
  talkEl.hidden = true;
  if (state.talk) state.talk.label.visible = true;
  state.talk = null;
  state.mode = 'play';
}

function addClue(text, from) {
  if (state.clues.some((c) => c.text === text)) return;
  state.clues.push({ text, from });
  toast('В дәптер: ' + text);
  renderNotes();
  if (state.clues.length >= state.v.need && !state.unlockedToast) {
    state.unlockedToast = true;
    setTimeout(() => toast('Кажется, ты понял, где ты. Нажми «Где я?»'), 2600);
  }
}

function renderNotes() {
  notesList.textContent = '';
  for (const c of state.clues) {
    const li = document.createElement('li');
    li.textContent = c.text;
    const small = document.createElement('small');
    small.textContent = c.from;
    li.append(small);
    notesList.append(li);
  }
  notesEmpty.hidden = state.clues.length > 0;
  const total = state.v.npcs.reduce((s, n) => s + n.lines.filter((l) => l.clue).length, 0);
  $('hud-clues').textContent = `Подсказки: ${state.clues.length} из ${total} · нужно ${state.v.need}`;
  guessBtn.disabled = state.clues.length < state.v.need;
}

let toastTimer = null;
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2400);
}

$('talk-close').onclick = closeTalk;
$('open-notes').onclick = () => { notesEl.hidden = !notesEl.hidden; };
$('notes-close').onclick = () => { notesEl.hidden = true; };
guessBtn.onclick = showGuess;

// ---------- Экраны ----------
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, attrs);
  e.append(...children);
  return e;
}
// Рекорды хранит сервер (/api/vision/best); без сервера — запасной вариант в браузере.
let bests = {};
function best(id) { return Number(bests[id] || 0); }
async function loadBests() {
  try {
    bests = await getJSON('/api/vision/best?player=' + encodeURIComponent(playerName()));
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
  loadBests().then(() => { if (state.mode === 'menu' && !state.resultShown) renderMenu(); });
}

function renderMenu() {
  state.mode = 'menu';
  state.resultShown = false;
  hud.hidden = true; talkEl.hidden = true; notesEl.hidden = true;
  screen.hidden = false;
  const list = el('div', { className: 'stack' });
  VISIONS.forEach((v, i) => {
    const b = best(v.id);
    const btn = el('button', { className: 'btn card' },
      `Видение ${i + 1} · ${b ? `${v.title}, ${v.date}` : v.teaser}`,
      el('small', {}, b ? `Пройдено: ${b} очков из 100` : 'Не пройдено. Ты не знаешь, куда попадёшь.'));
    btn.onclick = () => enterVision(i);
    list.append(btn);
  });
  screenBody.replaceChildren(
    el('h1', {}, 'Видение'),
    el('p', {}, 'Ты задремал над учебником истории — и проснулся в прошлом. Где ты? Когда? Расспроси людей вокруг, собери подсказки в дәптер и назови событие, год и главного героя. Только тогда видение тебя отпустит.'),
    el('p', { className: 'keys muted', innerHTML: '<kbd>W A S D</kbd> — идти, тяни мышью — осмотреться, клик по человеку или <kbd>E</kbd> — заговорить. На телефоне: тяни пальцем, коснись человека или земли.' }),
    list,
  );
}

function enterVision(i) {
  state.index = i;
  state.v = VISIONS[i];
  state.mode = 'entering';
  Object.assign(state, { clues: [], known: new Set(), asked: new Set(), mistakes: 0, talk: null, unlockedToast: false, run: newRun() });
  canvas.classList.add('dream');
  haze.className = 'on';
  screen.hidden = true;
  setTimeout(() => {
    buildWorld(state.v);
    player.pos.set(state.v.start.x, 0, state.v.start.z);
    player.yaw = 0.35; // люди — слева от взгляда
    player.pitch = -0.04;
    player.auto = null;
    renderNotes();
    $('hud-title').textContent = `Видение ${i + 1} · где я?`;
    hud.hidden = false;
    state.mode = 'play';
    requestAnimationFrame(() => { canvas.classList.remove('dream'); haze.className = 'soft'; });
    setTimeout(() => toast('Люди слева о чём-то говорят. Подойди и спроси.'), 1800);
  }, 900);
}

function showGuess() {
  if (state.mode === 'talk') closeTalk();
  state.mode = 'guess';
  notesEl.hidden = true;
  screen.hidden = false;
  const v = state.v, picks = [], locked = [];
  const msg = el('p', { className: 'muted' });
  const blocks = v.quiz.map((q, qi) => {
    const row = el('div', { className: 'quiz-row' });
    const shuffled = [...q.options].sort(() => Math.random() - 0.5);
    for (const opt of shuffled) {
      const b = el('button', { className: 'btn' }, opt);
      b.onclick = () => {
        if (locked[qi]) return;
        row.querySelectorAll('.btn').forEach((x) => x.classList.remove('picked', 'wrong'));
        b.classList.add('picked');
        picks[qi] = opt;
      };
      row.append(b);
    }
    return el('div', {}, el('h2', {}, q.q), row);
  });
  const check = el('button', { className: 'btn primary' }, 'Проверить');
  const back = el('button', { className: 'btn' }, 'Вернуться к людям');
  back.onclick = () => { screen.hidden = true; state.mode = 'play'; };
  check.onclick = () => {
    if (v.quiz.some((_, qi) => !picks[qi])) { msg.textContent = 'Ответь на все три вопроса.'; return; }
    let wrong = 0;
    v.quiz.forEach((q, qi) => {
      const btn = [...blocks[qi].querySelectorAll('.btn')].find((b) => b.textContent === picks[qi]);
      if (picks[qi] === q.options[0]) { btn.classList.add('right'); locked[qi] = true; }
      else if (!locked[qi]) { btn.classList.add('wrong'); wrong++; picks[qi] = null; }
    });
    if (!wrong) return leaveVision();
    state.mistakes += wrong;
    msg.textContent = `Видение не отпускает: ошибок — ${wrong}. Загляни в дәптер или расспроси людей ещё.`;
  };
  screenBody.replaceChildren(
    el('h1', {}, 'Где и когда я?'),
    el('p', { className: 'muted' }, 'Назови событие, год и героя. За каждую ошибку очков станет меньше.'),
    ...blocks, msg, el('div', { className: 'stack' }, check, back),
  );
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
  const saved = el('p', { className: 'muted' }, 'Сохраняю очки…');
  postJSON('/api/vision/result', { player: playerName(), vision: v.id, run: state.run, mistakes: state.mistakes })
    .then((r) => {
      bests[v.id] = r.best;
      saved.textContent = r.points ? `Зачислено ${r.points} очков. Всего у тебя: ${r.total}.` : `Это прохождение уже засчитано. Всего у тебя: ${r.total}.`;
    })
    .catch(() => {
      if (score > best(v.id)) { bests[v.id] = score; localStorage.setItem('vision.best.' + v.id, score); }
      saved.textContent = 'Сервер не ответил: рекорд сохранён только в этом браузере.';
    });
  state.resultShown = true;
  canvas.classList.remove('dream');
  haze.className = '';
  state.mode = 'menu';
  screen.hidden = false;
  const next = VISIONS[state.index + 1];
  const buttons = el('div', { className: 'stack' });
  if (next) {
    const b = el('button', { className: 'btn primary' }, 'Следующее видение');
    b.onclick = () => enterVision(state.index + 1);
    buttons.append(b);
  }
  const menu = el('button', { className: 'btn' }, 'Все видения');
  menu.onclick = showMenu;
  buttons.append(menu);
  screenBody.replaceChildren(
    el('p', { className: 'muted' }, 'Ты открываешь глаза. Учебник всё ещё лежит перед тобой.'),
    el('h1', {}, v.title),
    el('p', {}, el('b', {}, v.date), ' · ', v.place, ' · тема ЕНТ № ', String(v.topic)),
    el('p', { className: 'score' }, `Очки: ${score} из 100 · ошибок: ${state.mistakes} · подсказок собрано: ${state.clues.length}`),
    saved,
    el('h2', {}, 'Что запомнить'),
    el('ul', {}, ...v.facts.map((f) => el('li', {}, f))),
    el('p', { className: 'fact' }, v.ent),
    buttons,
  );
}

// ---------- Старт ----------
state.v = VISIONS[0];
buildWorld(state.v);
player.pos.set(0, 0, 4);
resize();
showMenu();
frame();
