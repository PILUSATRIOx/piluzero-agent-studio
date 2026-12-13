(() => {
'use strict';

const canvas = document.getElementById('panggung');
const ctx = canvas.getContext('2d');

// ---- konstanta visual ----
const HORIZON_RATIO = 0.72; // garis cakrawala di 72% dari atas
const DPR_CAP = 1.5;
const STAR_COUNT = 260;
const BUILDING_JAN_RANGE = [8, 420]; // rentang jendela kota

// palet warna ledakan: emas, jingga karat, merah muda, toska, ungu, putih perak
const PALETS = [
  { nama: 'emas',       inti: [255, 210, 80],  tepi: [255, 160, 30] },
  { nama: 'jingga',     inti: [255, 150, 40],  tepi: [255, 100, 20] },
  { nama: 'merahPuda',  inti: [255, 120, 170], tepi: [230, 70, 140] },
  { nama: 'toska',      inti: [90, 220, 210],  tepi: [40, 170, 180] },
  { nama: 'ungu',       inti: [190, 130, 255], tepi: [130, 70, 220] },
  { nama: 'perak',      inti: [245, 245, 255], tepi: [190, 190, 215] }
];

// ---- state global ----
let W = 0, H = 0, DPR = 1;
let horizonY = 0;
let stars = [];
let buildings = [];
let rockets = [];
let sparks = [];
let smokes = [];
let lastTime = performance.now();
let beatTimer = 0;
let nextBeat = 2.2;
let finaleCooldown = 0;
let finaleNext = 12;
let seaFlash = 0; // intensitas kilau laut dari ledakan, 0..1
let seaGlows = []; // pancaran vertikal warna dari titik ledakan ke air
function addSeaGlow(cx, cy, pal, big) {
  const c = pal.inti;
  seaGlows.push({
    x: cx,
    y: cy,
    col: c,
    life: 1,
    decay: big ? 0.006 : 0.009,
    big
  });
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  horizonY = Math.round(H * HORIZON_RATIO);
  buildCity();
  buildStars();
}

function buildStars() {
  stars = [];
  for (let i = 0; i < STAR_COUNT; i++) {
    stars.push({
      x: Math.random() * W,
      y: Math.random() * (horizonY * 0.9),
      r: Math.random() * 1.1 + 0.3,
      a: Math.random() * 0.6 + 0.2,
      tw: Math.random() * Math.PI * 2,
      sp: Math.random() * 1.5 + 0.4
    });
  }
}

function buildCity() {
  buildings = [];
  let x = -10;
  while (x < W + 10) {
    const bw = 18 + Math.floor(Math.random() * 34);
    const bh = 24 + Math.floor(Math.random() * 70);
    const top = horizonY - bh;
    const wins = [];
    const cols = Math.max(2, Math.floor(bw / 9));
    const rows = Math.max(2, Math.floor(bh / 11));
    const total = rows * cols;
    const litCount = Math.floor(total * (0.28 + Math.random() * 0.3));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const lit = Math.random() < (litCount / total);
        const warm = Math.random() < 0.8;
        wins.push({
          nx: c / (cols - 1),
          ny: r / (rows - 1),
          lit,
          flick: Math.random() * Math.PI * 2,
          sp: 0.5 + Math.random() * 2,
          col: warm ? '255,214,140' : '170,220,255',
          bright: 0.55 + Math.random() * 0.4
        });
      }
    }
    buildings.push({ x, w: bw, top, wins, cols, rows, hasWater: true });
    x += bw + 3 + Math.floor(Math.random() * 6);
  }
}

// ---- utilitas warna ----
function lerp(a, b, t) { return a + (b - a) * t; }
function mixPalette(pal, t) {
  // t: 0=inti, 1=tepi
  return [
    Math.round(lerp(pal.inti[0], pal.tepi[0], t)),
    Math.round(lerp(pal.inti[1], pal.tepi[1], t)),
    Math.round(lerp(pal.inti[2], pal.tepi[2], t))
  ];
}

// ---- roket ----
function launchRocket(tx, ty) {
  // target titik ledakan
  const targetX = tx !== undefined ? tx : 80 + Math.random() * (W - 160);
  const targetY = ty !== undefined ? ty : 120 + Math.random() * (horizonY * 0.45);
  const startX = targetX + (Math.random() - 0.5) * 120;
  rockets.push({
    x: startX,
    y: horizonY - 4,
    tx: targetX,
    ty: targetY,
    vx: (targetX - startX) * 0.9,
    vy: -(260 + Math.random() * 140),
    trail: [],
    type: pickType(),
    pal: PALETS[Math.floor(Math.random() * PALETS.length)],
    big: false,
    trailLife: 0
  });
}

const TYPES = ['bola', 'cincin', 'willow', 'krisan', 'palem', 'hati', 'spiral', 'bertingkat'];
function pickType() {
  // bertingkat dan willow kurang sering agar irama natural
  const r = Math.random();
  if (r < 0.24) return 'bola';
  if (r < 0.40) return 'cincin';
  if (r < 0.54) return 'willow';
  if (r < 0.66) return 'krisan';
  if (r < 0.76) return 'palem';
  if (r < 0.85) return 'hati';
  if (r < 0.95) return 'spiral';
  return 'bertingkat';
}

function pickTypeBig() {
  const r = Math.random();
  if (r < 0.35) return 'bertingkat';
  if (r < 0.6) return 'willow';
  if (r < 0.8) return 'bola';
  return 'cincin';
}

// meledakkan roket: hasilkan 150-300 percikan sesuai tipe
function explode(r) {
  const cx = r.x, cy = r.y;
  const type = r.big ? pickTypeBig() : r.type;
  const base = r.big ? 320 : 240;
  const count = Math.floor(base + Math.random() * 40);
  const radius = H * 0.25;
  const speedMul = radius / 130;
  makeSparksForType(cx, cy, type, count, r.pal, speedMul, r.big);

  // kilau langit & laut
  flashSky(r.pal);
  seaFlash = Math.min(1, seaFlash + (r.big ? 1.0 : 0.85));
  // pancaran vertikal warna dari titik ledakan ke air
  addSeaGlow(cx, cy, r.pal, r.big);

  // asap tipis
  addSmoke(cx, cy, r.big);
}

function makeSparksForType(cx, cy, type, count, pal, mul, big) {
  switch (type) {
    case 'bola':
      sphereSparks(cx, cy, count, pal, mul);
      break;
    case 'cincin':
      ringSparks(cx, cy, count, pal, mul, big);
      break;
    case 'willow':
      willowSparks(cx, cy, count, pal, mul);
      break;
    case 'krisan':
      chrysanthemumSparks(cx, cy, count, pal, mul);
      break;
    case 'palem':
      palmSparks(cx, cy, count, pal, mul);
      break;
    case 'hati':
      heartSparks(cx, cy, count, pal, mul);
      break;
    case 'spiral':
      spiralSparks(cx, cy, count, pal, mul);
      break;
    case 'bertingkat':
      cascadeSparks(cx, cy, count, pal, mul, big);
      break;
  }
}

const MAX_SPARKS = 1600;
const TRAIL_POINTS = 14;

function addSpark(cx, cy, vx, vy, pal, extra) {
  if (sparks.length >= MAX_SPARKS) return;
  const t = Math.random();
  const c = mixPalette(pal, t);
  const lifeSec = (extra && extra.lifeSec) ? extra.lifeSec : 2.2 + Math.random() * 0.8;
  const decay = 1 / lifeSec;
  const s = {
    x: cx, y: cy,
    vx, vy,
    r: 1.0 + Math.random() * 1.2,
    life: 1,
    decay: extra && extra.decay ? extra.decay : decay,
    grav: extra && extra.grav !== undefined ? extra.grav : 0.16,
    drag: extra && extra.drag !== undefined ? extra.drag : 0.010,
    col: c,
    alpha: extra && extra.alpha !== undefined ? extra.alpha : 1,
    willow: extra ? !!extra.willow : false,
    reexplode: extra ? !!extra.reexplode : false,
    reexplodeAt: extra && extra.reexplodeAt !== undefined ? extra.reexplodeAt : 0.45,
    trail: true,
    trailArr: []
  };
  if (extra && extra.noTrail) { s.trail = false; s.trailArr = null; }
  sparks.push(s);
}

function sphereSparks(cx, cy, n, pal, mul) {
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = (140 + Math.random() * 190) * mul;
    addSpark(cx, cy, Math.cos(ang) * sp, Math.sin(ang) * sp, pal, { decay: 1 / (2 + Math.random() * 0.8), lifeSec: 2 + Math.random() * 0.8 });
  }
}

function ringSparks(cx, cy, n, pal, mul, big) {
  // cincin ganda: dua lapis sudut, sebagian horizontal sebagian melingkar
  const layers = big ? 3 : 2;
  const per = Math.ceil(n / layers);
  for (let l = 0; l < layers; l++) {
    const baseSp = (170 + l * 55) * mul;
    const tilt = Math.random(); // kemiringan cincin
    for (let i = 0; i < per; i++) {
      const ang = (i / per) * Math.PI * 2 + l * 0.4;
      const vx = Math.cos(ang) * baseSp;
      const vy = Math.sin(ang) * baseSp * (0.25 + tilt * 0.75);
      addSpark(cx, cy, vx, vy, pal, { decay: 1 / (2.4 + Math.random() * 0.6), lifeSec: 2.4 + Math.random() * 0.6 });
    }
  }
}

function willowSparks(cx, cy, n, pal, mul) {
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = (110 + Math.random() * 150) * mul;
    addSpark(cx, cy, Math.cos(ang) * sp, Math.sin(ang) * sp - 10, pal, {
      willow: true,
      decay: 1 / (2.5 + Math.random() * 0.5),
      lifeSec: 2.5 + Math.random() * 0.5,
      grav: 0.09,
      drag: 0.004,
      trail: true
    });
  }
}

function chrysanthemumSparks(cx, cy, n, pal, mul) {
  // dua warna: inti pal, luar pal kedua
  const pal2 = PALETS[(PALETS.indexOf(pal) + 2) % PALETS.length];
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = (145 + Math.random() * 185) * mul;
    const usePal = Math.random() < 0.5 ? pal : pal2;
    addSpark(cx, cy, Math.cos(ang) * sp, Math.sin(ang) * sp, usePal, { decay: 1 / (2.3 + Math.random() * 0.5), lifeSec: 2.3 + Math.random() * 0.5 });
  }
}

function palmSparks(cx, cy, n, pal, mul) {
  // palem: beberapa "tangkai" yang menyebar lalu menjuntai
  const fronds = 7 + Math.floor(Math.random() * 4);
  const per = Math.ceil(n / fronds);
  for (let f = 0; f < fronds; f++) {
    const dir = (f / fronds) * Math.PI * 2 + Math.random() * 0.3;
    const baseSp = (175 + Math.random() * 80) * mul;
    const vx0 = Math.cos(dir) * baseSp;
    const vy0 = Math.sin(dir) * baseSp - 30;
    for (let i = 0; i < per; i++) {
      const spread = (Math.random() - 0.5) * 0.35;
      const sp2 = baseSp * (0.9 + Math.random() * 0.2);
      addSpark(cx, cy,
        vx0 + Math.cos(dir + spread) * sp2 * 0.3,
        vy0 + Math.sin(dir + spread) * sp2 * 0.3,
        pal, { willow: true, decay: 1 / (2.5 + Math.random() * 0.5), lifeSec: 2.5 + Math.random() * 0.5, grav: 0.11, drag: 0.005, trail: true });
    }
  }
}

function heartSparks(cx, cy, n, pal, mul) {
  // kurva hati parametrik
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const hx = 16 * Math.pow(Math.sin(t), 3);
    const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    const scale = (7 + Math.random() * 2.0) * mul;
    const noise = (Math.random() - 0.5) * 6;
    addSpark(cx, cy, hx * scale + noise, hy * scale + noise, pal, { decay: 1 / (2.3 + Math.random() * 0.5), lifeSec: 2.3 + Math.random() * 0.5 });
  }
}

function spiralSparks(cx, cy, n, pal, mul) {
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const ang = t * Math.PI * 6 + Math.random() * 0.2;
    const sp = (65 + t * 215) * mul;
    const lifeSec = 2.2 + t * 0.6;
    addSpark(cx, cy, Math.cos(ang) * sp, Math.sin(ang) * sp, pal, { decay: 1 / lifeSec, lifeSec: lifeSec });
  }
}

function cascadeSparks(cx, cy, n, pal, mul, big) {
  // ledakan utama + sebagian percikan meledak lagi
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = (125 + Math.random() * 155) * mul;
    const willReexplode = Math.random() < 0.4;
    addSpark(cx, cy, Math.cos(ang) * sp, Math.sin(ang) * sp, pal, {
      decay: 1 / (willReexplode ? 2.6 : 2.2),
      lifeSec: willReexplode ? 2.6 : 2.2,
      reexplode: willReexplode,
      reexplodeAt: 0.35 + Math.random() * 0.3,
      trail: true
    });
  }
}

// kilau langit sementara
let skyFlash = 0; let skyFlashPal = null;
function flashSky(pal) {
  skyFlash = Math.min(1, skyFlash + 0.5);
  skyFlashPal = pal;
}

function addSmoke(cx, cy, big) {
  const puffs = big ? 5 : 3;
  for (let i = 0; i < puffs; i++) {
    smokes.push({
      x: cx + (Math.random() - 0.5) * 30,
      y: cy + (Math.random() - 0.5) * 30,
      r: 10 + Math.random() * 20,
      life: 1,
      decay: 0.003 + Math.random() * 0.003,
      vy: -4 - Math.random() * 6,
      vx: (Math.random() - 0.5) * 10
    });
  }
}

// ---- update ----
function update(dt) {
  const now = performance.now();
  // irama otomatis: 2-4 roket sekaligus
  beatTimer += dt;
  if (beatTimer >= nextBeat) {
    beatTimer = 0;
    nextBeat = 1.3 + Math.random() * 1.2;
    const burst = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < burst; i++) {
      launchRocket(
        60 + Math.random() * (W - 120),
        100 + Math.random() * (horizonY * 0.5)
      );
    }
  }

  // finale besar tiap 12 detik
  finaleCooldown += dt;
  if (finaleCooldown >= finaleNext) {
    finaleCooldown = 0;
    finaleNext = 12;
    // salvo finale
    const n = 6 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const r = {
        x: 80 + Math.random() * (W - 160),
        big: true
      };
      launchRocket(r.x, 90 + Math.random() * (horizonY * 0.4));
      rockets[rockets.length - 1].big = true;
      rockets[rockets.length - 1].type = pickTypeBig();
    }
  }

  // roket
  for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i];
    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.vy += 120 * dt; // gravitasi ringan saat naik
    r.trailLife += dt;
    // ekor percikan
    r.trail.push({ x: r.x, y: r.y, a: 1 });
    if (r.trail.length > 14) r.trail.shift();
    for (let t = 0; t < r.trail.length; t++) r.trail[t].a *= 0.92;

    // ledak saat mendekati target
    const remaining = Math.hypot(r.x - r.tx, r.y - r.ty);
    if (remaining < 26 || r.y < 60 || r.y > horizonY) {
      explode(r);
      rockets.splice(i, 1);
    }
  }

  // percikan
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.vy += s.grav * 60 * dt; // gravitasi
    s.vx *= (1 - s.drag);
    s.vy *= (1 - s.drag); // hambatan udara
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.life -= s.decay * dt;

    // reexplode (bertingkat)
    if (s.reexplode && s.life < s.reexplodeAt) {
      s.reexplode = false;
      const sub = 8 + Math.floor(Math.random() * 8);
      for (let k = 0; k < sub; k++) {
        const ang = Math.random() * Math.PI * 2;
        const sp = 20 + Math.random() * 50;
        addSpark(s.x, s.y, Math.cos(ang) * sp, Math.sin(ang) * sp, {
          inti: s.col, tepi: [s.col[0] * 0.7, s.col[1] * 0.7, s.col[2] * 0.7]
        }, { decay: 0.010, r: 1.0 });
      }
    }

    // jejak cahaya
    if (s.trailArr) {
      s.trailArr.push({ x: s.x, y: s.y, a: s.life });
      if (s.trailArr.length > TRAIL_POINTS) s.trailArr.shift();
    }

    if (s.life <= 0) sparks.splice(i, 1);
  }

  // asap
  for (let i = smokes.length - 1; i >= 0; i--) {
    const m = smokes[i];
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.r += 12 * dt;
    m.life -= m.decay * 60 * dt;
    if (m.life <= 0) smokes.splice(i, 1);
  }

  // redup kilau
  skyFlash = Math.max(0, skyFlash - dt * 0.8);
  seaFlash = Math.max(0, seaFlash - dt * 0.9);

  // redup pancaran laut
  for (let i = seaGlows.length - 1; i >= 0; i--) {
    const g = seaGlows[i];
    g.life -= g.decay * 60 * dt;
    if (g.life <= 0) seaGlows.splice(i, 1);
  }
}

// ---- render ----
function draw() {
  ctx.clearRect(0, 0, W, H);

  // langit: gradien biru tua ke ungu
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, '#0a0a2a');
  sky.addColorStop(0.5, '#14143a');
  sky.addColorStop(1, '#2a1a4a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizonY);

  // kilau langit dari ledakan
  if (skyFlash > 0 && skyFlashPal) {
    const c = skyFlashPal.inti;
    ctx.globalAlpha = skyFlash * 0.18;
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(W * 0.5, horizonY * 0.5, 0, W * 0.5, horizonY * 0.5, W * 0.8);
    g.addColorStop(0, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.5)');
    g.addColorStop(1, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, horizonY);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // bintang berkelap
  const nowT = performance.now() / 1000;
  ctx.globalCompositeOperation = 'source-over';
  for (let bi = 0; bi < stars.length; bi++) {
    const st = stars[bi];
    const tw = 0.5 + 0.5 * Math.sin(nowT * st.sp + st.tw);
    ctx.globalAlpha = st.a * tw;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // asap tipis
  ctx.globalCompositeOperation = 'source-over';
  for (const m of smokes) {
    ctx.globalAlpha = m.life * 0.05;
    const sg = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r);
    sg.addColorStop(0, 'rgba(210,210,225,0.35)');
    sg.addColorStop(1, 'rgba(210,210,225,0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // roket + ekor percikan emas
  ctx.globalCompositeOperation = 'lighter';
  for (const r of rockets) {
    for (let i = 0; i < r.trail.length; i++) {
      const tp = r.trail[i];
      ctx.globalAlpha = tp.a * 0.85;
      // lapisan luang (lebih lebar, samar)
      ctx.fillStyle = 'rgba(255,170,40,1)';
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, 3.4 * tp.a + 0.6, 0, Math.PI * 2);
      ctx.fill();
      // inti terang
      ctx.fillStyle = 'rgba(255,230,150,1)';
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, 1.6 * tp.a + 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // kepala roket menyala
    const hg = ctx.createRadialGradient(r.x, r.y, 0, r.x, r.y, 7);
    hg.addColorStop(0, 'rgba(255,245,200,1)');
    hg.addColorStop(1, 'rgba(255,180,60,0)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(r.x, r.y, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // percikan kembang api: titik kecil + jejak garis tipis memudar, putih ke warna
  for (const s of sparks) {
    const a = Math.max(0, s.life);
    if (a <= 0) continue;

    // jejak garis tipis yang memudar halus mengikuti lintasan
    if (s.trailArr && s.trailArr.length > 1) {
      for (let i = 0; i < s.trailArr.length - 1; i++) {
        const tp = s.trailArr[i];
        const age = i / Math.max(1, s.trailArr.length - 1);
        const trailFade = Math.max(0, 1 - age) * 0.45 * a;
        if (trailFade < 0.015) continue;
        ctx.globalAlpha = trailFade;
        ctx.strokeStyle = 'rgba(' + s.col[0] + ',' + s.col[1] + ',' + s.col[2] + ',1)';
        ctx.lineWidth = Math.max(0.45, s.r * 0.28);
        ctx.beginPath();
        ctx.moveTo(tp.x, tp.y);
        const next = s.trailArr[i + 1] || s;
        ctx.lineTo(next.x, next.y);
        ctx.stroke();
      }
    }

    // titik kecil bulat: warna jenuh sejak awal, sedikit memudar ke pucat di akhir
    const t = 1 - a;
    const rr = Math.round(s.col[0] + (255 - s.col[0]) * t * 0.35);
    const gg = Math.round(s.col[1] + (255 - s.col[1]) * t * 0.35);
    const bb = Math.round(s.col[2] + (255 - s.col[2]) * t * 0.35);
    const radius = s.r * (0.65 + a * 0.35);
    ctx.globalAlpha = a * s.alpha;
    ctx.fillStyle = 'rgba(' + rr + ',' + gg + ',' + bb + ',1)';
    ctx.beginPath();
    ctx.arc(s.x, s.y, Math.max(0.6, radius), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // kota + laut
  drawCityAndSea();
}

function drawCityAndSea() {
  // laut gelap
  const sea = ctx.createLinearGradient(0, horizonY, 0, H);
  sea.addColorStop(0, '#0a1024');
  sea.addColorStop(1, '#04060f');
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizonY, W, H - horizonY);

  // riak gelombang horizontal bergerak (agar air tampak bergoyang)
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const nowW = performance.now() / 1000;
  const lineGap = 14;
  for (let ly = horizonY + 6; ly < H; ly += lineGap) {
    const depth = (ly - horizonY) / Math.max(1, (H - horizonY));
    const amp = 2.2 + depth * 5.5;
    const speed = 0.8 + depth * 1.1;
    const base = 'rgba(110,140,190,' + (0.10 + (1 - depth) * 0.08) + ')';
    ctx.strokeStyle = base;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let sx = 0; sx <= W; sx += 10) {
      const yy = ly + Math.sin(nowW * speed + sx * 0.03 + ly * 0.2) * amp;
      if (sx === 0) ctx.moveTo(sx, yy);
      else ctx.lineTo(sx, yy);
    }
    ctx.stroke();
  }
  ctx.restore();

  // gedung siluet
  ctx.fillStyle = '#0c0c1e';
  for (const b of buildings) {
    ctx.fillRect(b.x, b.top, b.w, horizonY - b.top);
  }

  // jendela kota
  const nowT = performance.now() / 1000;
  for (const b of buildings) {
    const cw = b.w / b.cols;
    const ch = (horizonY - b.top) / b.rows;
    for (let wi = 0; wi < b.wins.length; wi++) {
      const win = b.wins[wi];
      const col = Math.floor(win.nx * b.cols);
      const row = Math.floor(win.ny * b.rows);
      const wx = b.x + col * cw + cw * 0.25;
      const wy = b.top + row * ch + ch * 0.25;
      if (win.lit) {
        const flick = 0.7 + 0.3 * Math.sin(nowT * win.sp + win.flick);
        ctx.globalAlpha = win.bright * flick;
        ctx.fillStyle = 'rgba(' + win.col + ',1)';
        ctx.fillRect(wx, wy, cw * 0.5, ch * 0.5);
      }
    }
  }
  ctx.globalAlpha = 1;

  // pantulan di laut: memantulkan kota & kembang api secara terbalik, bergoyang
  drawReflection();
}

function drawReflection() {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // ombak: bergoyang halus
  const nowT = performance.now() / 1000;
  const wavePhase = nowT * 0.8;

  // pantulan jendela kota
  for (const b of buildings) {
    const reflTop = horizonY;
    const reflH = Math.min(H - horizonY, (horizonY - b.top) * 0.55);
    for (const win of b.wins) {
      if (!win.lit) continue;
      const col = Math.floor(win.nx * b.cols);
      const row = Math.floor(win.ny * b.rows);
      const cw = b.w / b.cols;
      const ch = (horizonY - b.top) / b.rows;
      const wx = b.x + col * cw + cw * 0.25;
      // posisi pantul terbalik dari horizon
      const origY = b.top + row * ch;
      const dist = horizonY - origY;
      const ry = reflTop + dist * 0.5 + Math.sin(wavePhase + wx * 0.05 + row) * 2.5;
      if (ry > H) continue;
      const flick = 0.5 + 0.5 * Math.sin(nowT * win.sp + win.flick);
      ctx.globalAlpha = 0.22 * win.bright * flick;
      ctx.fillStyle = 'rgba(' + win.col + ',1)';
      ctx.fillRect(wx, ry, cw * 0.5, 2 + Math.random());
    }
  }

  // pantulan kembang api (percikan yang dekat laut) — warna sama seperti ledakan, lebih jelas
  const sparkCount = Math.min(sparks.length, 420);
  for (let i = 0; i < sparkCount; i++) {
    const s = sparks[i];
    if (s.y >= horizonY) continue;
    const a = Math.max(0, s.life);
    if (a < 0.08) continue;
    const dist = horizonY - s.y;
    // pantul lebih jauh ke bawah laut (factor 0.65) dengan riak horizontal
    const sway = Math.sin(wavePhase * 1.3 + s.x * 0.05) * 4;
    const ry = horizonY + dist * 0.65 + Math.sin(wavePhase + s.x * 0.04) * 3;
    if (ry > H) continue;
    const fade = Math.max(0, 1 - dist / (H * 0.95));
    const strength = 0.55 + (1 - a) * 0.45;
    ctx.globalAlpha = a * 0.55 * fade * strength;
    ctx.fillStyle = 'rgba(' + s.col[0] + ',' + s.col[1] + ',' + s.col[2] + ',1)';
    // garis pantul vertikal pendek (efek riak) bukannya titik
    const w = 2.2 + fade * 3.5;
    ctx.fillRect(s.x + sway - w / 2, ry, w, 6 + fade * 9);
  }

  // pancaran vertikal warna kembang api dari titik ledakan ke air
  for (const g of seaGlows) {
    const topY = horizonY;
    const botY = Math.min(H, horizonY + 120 * (g.big ? 1.5 : 1));
    const sway = Math.sin(performance.now() / 800 + g.x * 0.05) * 6;
    ctx.globalAlpha = g.life * (g.big ? 0.5 : 0.35);
    const gg = ctx.createLinearGradient(0, topY, 0, botY);
    gg.addColorStop(0, 'rgba(' + g.col[0] + ',' + g.col[1] + ',' + g.col[2] + ',0.6)');
    gg.addColorStop(1, 'rgba(' + g.col[0] + ',' + g.col[1] + ',' + g.col[2] + ',0)');
    ctx.fillStyle = gg;
    // kolom sempit bergoyang
    const cw = g.big ? 46 : 30;
    ctx.fillRect(g.x - cw / 2 + sway, topY, cw, botY - topY);
  }

  // kilau laut dari ledakan — gradasi warna kembang api menimpa laut dekat horizon
  if (seaFlash > 0.01 && skyFlashPal) {
    const c = skyFlashPal.inti;
    ctx.globalAlpha = seaFlash * 0.4;
    const g = ctx.createLinearGradient(0, horizonY, 0, H);
    g.addColorStop(0, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.55)');
    g.addColorStop(0.4, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0.2)');
    g.addColorStop(1, 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, horizonY, W, H - horizonY);
  }

  ctx.restore();
}

// ---- loop ----
function frame(now) {
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (dt > 0.05) dt = 0.05; // clamp agar tetap stabil
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

function activeExplosions() {
  let n = rockets.length;
  const now = performance.now();
  for (const s of sparks) {
    if (s.life > 0.35) n += 0; // hanya roket yang sudah meledak dianggap ledakan aktif
  }
  // hitung ledakan aktif: roket belum meledak + percikan yang masih cukup hidup
  let count = 0;
  for (const r of rockets) count++;
  // grup percikan per warna/palette berdasarkan umur untuk mendekati "ledakan"
  return count;
}

function ensureExplosions() {
  // pastikan minimal 3 ledakan terlihat: roket dalam udara atau percikan muda
  let active = 0;
  const now = performance.now();
  for (const r of rockets) {
    active++;
  }
  // perkirakan ledakan aktif dari percikan muda
  let youngSparks = 0;
  for (const s of sparks) {
    if (s.life > 0.45) youngSparks++;
  }
  if (youngSparks > 0) active += Math.ceil(youngSparks / 120);
  const target = 3 + Math.floor(Math.random() * 3); // 3..5
  if (active < target) {
    const need = target - active;
    for (let i = 0; i < need; i++) {
      launchRocket(
        60 + Math.random() * (W - 120),
        100 + Math.random() * (horizonY * 0.5)
      );
    }
  }
}

// ---- input ----
function pointerLaunch(e) {
  const x = e.clientX !== undefined ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
  const y = e.clientY !== undefined ? e.clientY : (e.touches ? e.touches[0].clientY : 0);
  // konversi ke koordinat CSS px
  const rect = canvas.getBoundingClientRect();
  launchRocket(x - rect.left, y - rect.top);
}
canvas.addEventListener('mousedown', pointerLaunch);
canvas.addEventListener('touchstart', (e) => {
  e.preventDefault();
  for (let i = 0; i < e.touches.length; i++) {
    const rect = canvas.getBoundingClientRect();
    launchRocket(e.touches[i].clientX - rect.left, e.touches[i].clientY - rect.top);
  }
}, { passive: false });

window.addEventListener('resize', resize);

// inisialisasi
resize();
requestAnimationFrame(frame);

// jaga selalu ada 3-5 ledakan di layar
setInterval(ensureExplosions, 900);

})();