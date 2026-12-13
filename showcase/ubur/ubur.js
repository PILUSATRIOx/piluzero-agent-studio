/* ============================================================
   Laut Dalam - Ubur-ubur Bercahaya
   Canvas 2D, JavaScript murni, tanpa library, tanpa internet
   ============================================================ */

(function () {
  'use strict';

  const canvas = document.getElementById('laut');
  const ctx = canvas.getContext('2d');

  const DPR_MAX = 1.5;
  const JELLY_COUNT = 7;
  const PLANKTON_COUNT = 160;
  const RAY_COUNT = 5;
  const TAIL_POINTS = 16;
  const MOUTH_COUNT = 4;
  const TENTACLE_COUNT = 12;
  const HALO_SIZE = 256;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let time = 0;
  let lastFrame = 0;

  const mouse = {
    x: -10000,
    y: -10000,
    vx: 0,
    vy: 0,
    active: false
  };

  const TAU = Math.PI * 2;

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function randInt(min, max) {
    return Math.floor(rand(min, max + 1));
  }

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  // ---------- RESIZE ----------
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, DPR_MAX);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 100); });
  resize();

  // ---------- WARNA ----------
  const JELLY_PALETTES = [
    { hue: 35,  sat: 90, light: 58 },
    { hue: 330, sat: 75, light: 62 },
    { hue: 170, sat: 80, light: 55 },
    { hue: 265, sat: 70, light: 60 }
  ];

  function hsla(h, s, l, a) {
    return 'hsla(' + h + ',' + s + '%,' + l + '%,' + a + ')';
  }

  // ---------- SPRITE PREFAB (sekali saja, offscreen) ----------
  function makeHaloSprite(h, s, l) {
    const c = document.createElement('canvas');
    c.width = HALO_SIZE;
    c.height = HALO_SIZE;
    const oc = c.getContext('2d');
    const half = HALO_SIZE / 2;
    const g = oc.createRadialGradient(half, half, 0, half, half, half);
    g.addColorStop(0, hsla(h, s, l, 0.22));
    g.addColorStop(0.35, hsla(h, s, l, 0.10));
    g.addColorStop(1, hsla(h, s, l, 0));
    oc.fillStyle = g;
    oc.fillRect(0, 0, HALO_SIZE, HALO_SIZE);
    return c;
  }

  const HALO_SPRITES = JELLY_PALETTES.map(function (pal) {
    return makeHaloSprite(pal.hue, pal.sat, pal.light);
  });

  // ---------- LIGHT RAYS ----------
  const rays = [];
  for (let i = 0; i < RAY_COUNT; i++) {
    rays.push({
      x: Math.random(),
      w: rand(0.05, 0.12),
      angle: rand(-0.25, -0.05),
      speed: rand(0.00004, 0.00009),
      phase: rand(0, TAU),
      opacity: rand(0.04, 0.09)
    });
  }

  function updateRays(dt) {
    for (const r of rays) {
      r.phase += r.speed * dt;
    }
  }

  function drawBackground() {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0.00, '#06333a');
    g.addColorStop(0.25, '#042633');
    g.addColorStop(0.55, '#021825');
    g.addColorStop(0.85, '#010a12');
    g.addColorStop(1.00, '#000409');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }

  function drawRays() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const r of rays) {
      const baseX = (r.x * width + Math.sin(r.phase) * 60);
      const wpx = r.w * width;
      const alpha = r.opacity * (0.7 + 0.3 * Math.sin(r.phase * 2 + r.x * 10));

      const grad = ctx.createLinearGradient(baseX - wpx / 2, 0, baseX + wpx / 2, 0);
      grad.addColorStop(0, 'rgba(120, 200, 190, 0)');
      grad.addColorStop(0.5, 'rgba(140, 220, 200, ' + alpha + ')');
      grad.addColorStop(1, 'rgba(120, 200, 190, 0)');
      ctx.fillStyle = grad;

      ctx.beginPath();
      const skew = Math.tan(r.angle) * height;
      ctx.moveTo(baseX - wpx / 2 + skew, 0);
      ctx.lineTo(baseX + wpx / 2 + skew, 0);
      ctx.lineTo(baseX + wpx / 2 - skew, height);
      ctx.lineTo(baseX - wpx / 2 - skew, height);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- PLANKTON ----------
  const plankton = [];
  function seedPlankton() {
    plankton.length = 0;
    for (let i = 0; i < PLANKTON_COUNT; i++) {
      const depth = Math.random();
      plankton.push({
        x: Math.random() * width,
        y: Math.random() * height,
        depth: depth,
        size: lerp(1.6, 0.4, depth),
        speedY: lerp(8, 2, depth),
        drift: rand(-0.4, 0.4),
        phase: rand(0, TAU),
        hue: rand(160, 200)
      });
    }
  }
  seedPlankton();

  function updatePlankton(dt) {
    const dtm = dt / 60;
    for (const p of plankton) {
      p.y += p.speedY * dtm;
      p.x += p.drift * dtm + Math.sin(time * 0.4 + p.phase) * 0.15;

      if (mouse.active) {
        const dx = p.x - mouse.x;
        const dy = p.y - mouse.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < 220 * 220) {
          const d = Math.sqrt(d2) || 1;
          const f = (1 - d / 220) * 1.6;
          p.x += (dx / d) * f + mouse.vx * 0.2 * dtm;
          p.y += (dy / d) * f + mouse.vy * 0.2 * dtm;
        }
      }

      if (p.y > height + 6) {
        p.y = -6;
        p.x = Math.random() * width;
      }
      if (p.x < -6) p.x = width + 6;
      else if (p.x > width + 6) p.x = -6;
    }
  }

  function drawPlankton() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const p of plankton) {
      const twinkle = 0.55 + 0.45 * Math.sin(time * 2 + p.phase);
      const a = lerp(0.55, 0.18, p.depth) * twinkle;
      const r = p.size * (1 + 0.3 * Math.sin(time * 1.5 + p.phase));
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 4);
      grad.addColorStop(0, hsla(p.hue, 80, 70, a));
      grad.addColorStop(1, hsla(p.hue, 80, 70, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 4, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- JELLYFISH ----------
  // Ukuran referensi: lebar layar.
  // Ubur terbesar (depth=0) selebar ~0.22 * width saat mengembang penuh.
  // Setiap ubur diperbesar ~1.9x dari versi sebelumnya.
  // Rasio tinggi/lebar kubah ~0.75 (memakai lebar saat penuh = 1.0 r).
  const BELL_RATIO = 0.75;          // tinggi kubah relatif terhadap setengah-lebar
  const MAX_FULL_DIAM = 0.22;       // lebar layar, ubur terbesar saat penuh
  const GROWTH_MULTIPLIER = 1.9;    // semua ubur ~1.9x

  class Jellyfish {
    constructor(index) {
      this.depth = index / (JELLY_COUNT - 1);

      // Skala relatif terhadap ubur terbesar:
      // depth 0 => 1.0 (terbesar), depth 1 => 0.35 (sekecil versi lama)
      // Lalu perbesar semua 1.9x => ubur terbesar = 1.9 * 1.0
      this.sizeScale = lerp(1.0, 0.35, this.depth) * GROWTH_MULTIPLIER;
      this.alpha = lerp(1, 0.55, this.depth);

      this.x = rand(width * 0.1, width * 0.9);
      this.y = rand(height * 0.15, height * 0.85);
      this.vx = 0;
      this.vy = 0;

      this.phase = rand(0, TAU);
      this.pulseSpeed = rand(0.8, 1.3);

      // Setengah-lebar kubah saat penuh = 1.0 * (MAX_FULL_DIAM / 2) * width * skala-normalisasi
      // Skala-normalisasi: ubur terbesar (sizeScale terkecil dalam indeks? tidak - index 0 = depth 0 = terbesar)
      // index 0 -> depth 0 -> sizeScale = 1.0 * 1.9 = 1.9
      // Kita ingin ubur index 0 selebar 0.22 * width saat penuh.
      // lebar penuh = 2 * (halfWidthBase * (0.75 + 0.45)) saat pulse=1 -> 2 * halfWidthBase * 1.2
      // 2 * 1.2 * halfWidthBase = 0.22 * width  => halfWidthBase = 0.22 * width / 2.4
      this.baseRadius = (0.22 * width / 2.4) / this.sizeScale; // agar hasil * sizeScale konsisten

      this.palette = JELLY_PALETTES[index % JELLY_PALETTES.length];
      this.paletteIndex = index % JELLY_PALETTES.length;
      this.haloSprite = HALO_SPRITES[this.paletteIndex];

      // Tentakel: lebih panjang 2x
      this.tentacles = [];
      for (let i = 0; i < TENTACLE_COUNT; i++) {
        const t = TENTACLE_COUNT === 1 ? 0.5 : i / (TENTACLE_COUNT - 1);
        this.tentacles.push({
          offset: lerp(-0.85, 0.85, t),
          wobblePhase: rand(0, TAU),
          wobbleAmp: rand(0.6, 1.4),
          wobbleSpeed: rand(0.8, 1.6),
          points: []
        });
        for (let k = 0; k < TAIL_POINTS; k++) {
          this.tentacles[i].points.push({ x: this.x, y: this.y + this.baseRadius * 2 + k * 4 * GROWTH_MULTIPLIER });
        }
      }

      this.mouthArms = [];
      for (let i = 0; i < MOUTH_COUNT; i++) {
        const t = i / (MOUTH_COUNT - 1);
        this.mouthArms.push({
          offset: lerp(-0.55, 0.55, t),
          wobblePhase: rand(0, TAU),
          points: []
        });
        for (let k = 0; k < TAIL_POINTS; k++) {
          this.mouthArms[i].points.push({ x: this.x, y: this.y + this.baseRadius * 1.2 + k * 3 * GROWTH_MULTIPLIER });
        }
      }
    }

    update(dt) {
      const s = dt / 1000;
      this.phase += this.pulseSpeed * s;

      // Rentang denyut diperjelas: dari 0.60 sampai 1.30 (perubahan 22%)
      const pulse = 0.5 - 0.5 * Math.cos(this.phase);
      const radius = this.baseRadius * (0.60 + 0.70 * pulse);

      const contract = -Math.sin(this.phase) * this.pulseSpeed;
      this.vy -= contract * 6 * s;

      this.vy += 4 * s;

      this.vy *= Math.pow(0.985, s * 60);
      this.vx *= Math.pow(0.99, s * 60);

      if (mouse.active) {
        const dx = this.x - mouse.x;
        const dy = this.y - mouse.y;
        const d2 = dx * dx + dy * dy;
        const R = 280 * this.sizeScale + 100;
        if (d2 < R * R) {
          const d = Math.sqrt(d2) || 1;
          const f = (1 - d / R) * 0.9;
          this.vx += (dx / d) * f * 30 * s + mouse.vx * 0.08;
          this.vy += (dy / d) * f * 30 * s + mouse.vy * 0.08;
        }
      }

      this.vx += Math.sin(time * 0.3 + this.phase) * 0.15 * s;

      this.x += this.vx * s;
      this.y += this.vy * s;

      const m = 60 * this.sizeScale;
      if (this.x < m) this.vx += (m - this.x) * 0.02;
      if (this.x > width - m) this.vx -= (this.x - (width - m)) * 0.02;
      if (this.y < m) this.vy += (m - this.y) * 0.02;
      if (this.y > height - m) this.vy -= (this.y - (height - m)) * 0.02;

      this.updateTentacles(radius, s, pulse);
      this.updateMouthArms(radius, s, pulse);
    }

    // Titik awal tentakel: tepat di tepi bawah payung.
    // Tepi bawah payung mengikuti gelombang, jadi tentakel menempel.
    tentacleStart(t, radius, pulse) {
      const fx = t.offset; // -0.85 s.d 0.85 dari pusat
      const waveAmp = radius * 0.06 * (0.6 + 0.4 * pulse);
      const wave = Math.sin(fx * Math.PI * 3 + this.phase * 2) * waveAmp;
      const sag = Math.abs(fx) * -radius * 0.08;
      const bottomY = this.y + (radius * BELL_RATIO) * 0.5 + wave + sag;
      const bottomX = this.x + fx * radius * 0.98;
      return { x: bottomX, y: bottomY };
    }

    updateTentacles(radius, s, pulse) {
      for (const t of this.tentacles) {
        const start = this.tentacleStart(t, radius, pulse);
        t.points[0].x = start.x;
        t.points[0].y = start.y;

        // 2x lebih panjang: selarasan tiap segmen dinaikkan
        const segLen = 6 * this.sizeScale * 1.6; // total ~1.6x panjang per segmen -> 2x keseluruhan

        for (let k = 1; k < TAIL_POINTS; k++) {
          const prev = t.points[k - 1];
          const cur = t.points[k];
          const wave = Math.sin(time * t.wobbleSpeed + k * 0.35 + t.wobblePhase) *
                       t.wobbleAmp * (k / TAIL_POINTS) * 10 * this.sizeScale;
          const targetX = prev.x + wave + this.vx * s * 2;
          const targetY = prev.y + segLen + this.vy * s * 2;

          const dx = targetX - cur.x;
          const dy = targetY - cur.y;
          cur.x += dx * 0.55;
          cur.y += dy * 0.55;
        }
      }
    }

    updateMouthArms(radius, s, pulse) {
      for (const ma of this.mouthArms) {
        const start = this.tentacleStart(ma, radius, pulse);
        ma.points[0].x = start.x * 0.5 + this.x * 0.5;
        ma.points[0].y = start.y - radius * 0.15;

        for (let k = 1; k < TAIL_POINTS; k++) {
          const prev = ma.points[k - 1];
          const cur = ma.points[k];
          const wave = Math.sin(time * 1.1 + k * 0.3 + ma.wobblePhase) *
                       8 * this.sizeScale * (k / TAIL_POINTS);
          const targetX = prev.x + wave;
          const targetY = prev.y + 5 * this.sizeScale * 1.4;
          cur.x += (targetX - cur.x) * 0.5;
          cur.y += (targetY - cur.y) * 0.5;
        }
      }
    }

    keepInBounds() {
      const m = 150 * this.sizeScale;
      if (this.x < -m) this.x = -m;
      if (this.x > width + m) this.x = width + m;
      if (this.y < -m) this.y = -m;
      if (this.y > height + m) this.y = height + m;
    }

    glowIntensity() {
      let g = 0.85;
      if (mouse.active) {
        const dx = this.x - mouse.x;
        const dy = this.y - mouse.y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const R = 320 * this.sizeScale;
        if (d < R) {
          g += (1 - d / R) * 0.6;
        }
      }
      return clamp(g, 0, 1.8);
    }

    draw(cctx, glow) {
      const p = this.palette;
      const pulse = 0.5 - 0.5 * Math.cos(this.phase);
      const radius = this.baseRadius * (0.60 + 0.70 * pulse);
      const alpha = this.alpha;

      cctx.save();
      cctx.globalCompositeOperation = 'lighter';

      const haloR = radius * 2.6;
      cctx.globalAlpha = glow * alpha;
      cctx.drawImage(this.haloSprite, this.x - haloR, this.y - haloR, haloR * 2, haloR * 2);
      cctx.globalAlpha = 1;

      this.drawTentacles(cctx, glow, alpha, p, radius);
      this.drawMouthArms(cctx, glow, alpha, p, radius);
      this.drawBell(cctx, glow, alpha, p, radius, pulse);

      cctx.restore();
    }

    drawTentacles(cctx, glow, alpha, p, radius) {
      cctx.lineCap = 'round';
      cctx.lineJoin = 'round';

      for (const t of this.tentacles) {
        for (let k = 0; k < TAIL_POINTS - 1; k++) {
          const f = k / (TAIL_POINTS - 1);
          const a0 = t.points[k];
          const a1 = t.points[k + 1];
          const w = (1 - f) * 1.6 * this.sizeScale + 0.2;
          const bright = (1 - f) * glow * alpha;
          cctx.strokeStyle = hsla(p.hue, p.sat, Math.min(95, p.light + 10 * (1 - f)), 0.55 * bright);
          cctx.lineWidth = w;
          cctx.beginPath();
          cctx.moveTo(a0.x, a0.y);
          cctx.lineTo(a1.x, a1.y);
          cctx.stroke();
        }
      }
    }

    drawMouthArms(cctx, glow, alpha, p, radius) {
      for (const ma of this.mouthArms) {
        const pts = ma.points;

        cctx.strokeStyle = hsla(p.hue, p.sat, p.light + 15, 0.45 * glow * alpha);
        cctx.lineWidth = 2.4 * this.sizeScale;
        cctx.lineCap = 'round';
        cctx.beginPath();
        cctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < TAIL_POINTS; k++) {
          cctx.lineTo(pts[k].x, pts[k].y);
        }
        cctx.stroke();

        cctx.strokeStyle = hsla(p.hue, p.sat, p.light + 20, 0.25 * glow * alpha);
        cctx.lineWidth = 0.8 * this.sizeScale;
        for (let k = 2; k < TAIL_POINTS; k += 2) {
          const a = pts[k];
          const b = pts[Math.min(k + 1, TAIL_POINTS - 1)];
          const dx = b.x - a.x, dy = b.y - a.y;
          const len = Math.sqrt(dx * dx + dy * dy) || 1;
          const nx = -dy / len, ny = dx / len;
          const w = 5 * this.sizeScale * (1 - k / TAIL_POINTS);
          cctx.beginPath();
          cctx.moveTo(a.x - nx * w, a.y - ny * w);
          cctx.lineTo(a.x + nx * w, a.y + ny * w);
          cctx.stroke();
        }
      }
    }

    // Kubah: tinggi = 0.75 * lebar penuh (diameter = 2r), jadi tinggi = 1.5r.
    // Puncak di y - 1.5r/2, dasar di y + 1.5r/2, rasio tepat.
    drawBell(cctx, glow, alpha, p, radius, pulse) {
      const bellH = radius * BELL_RATIO * 2; // tinggi penuh = 1.5r (rasio 0.75)
      const topY = this.y - bellH / 2;
      const bottomY = this.y + bellH / 2;
      const waveAmp = radius * 0.06 * (0.6 + 0.4 * pulse);

      // Garis tepi bawah: gelombang halus busur kecil (bukan garis lurus / segitiga)
      const edgePoint = (fx, yBase) => {
        // fx: -1 (kiri) s.d +1 (kanan)
        const wave = Math.sin(fx * Math.PI * 3 + this.phase * 2) * waveAmp;
        // sedikit cekung ke tengah agar tampak seperti payung terbuka
        const sag = Math.abs(fx) * -radius * 0.08;
        return { x: this.x + fx * radius, y: yBase + wave + sag };
      };

      // Bangun path kubah:
      // Puncak kiri -> puncak kanan memakai dua kurva bezier sehingga kubah membulat seperti lonceng
      const c1x = this.x - radius * 0.98;
      const c1y = topY + radius * 0.18;
      const c2x = this.x + radius * 0.98;
      const c2y = topY + radius * 0.18;

      cctx.beginPath();
      cctx.moveTo(this.x - radius, this.y);
      // Kiri ke puncak (membulat, bukan pipih)
      cctx.bezierCurveTo(
        this.x - radius, topY + radius * 0.45,
        c1x, c1y,
        this.x, topY
      );
      // Puncak ke kanan
      cctx.bezierCurveTo(
        c2x, c2y,
        this.x + radius, topY + radius * 0.45,
        this.x + radius, this.y
      );

      // Tepi bawah bergelombang halus (kurva, bukan garis lurus)
      const steps = 20;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const fx = lerp(1, -1, t);
        const e = edgePoint(fx, bottomY);
        if (i === 0) cctx.lineTo(e.x, e.y);
        else cctx.lineTo(e.x, e.y);
      }
      cctx.closePath();

      // Gradasi: terang di puncak, tembus pandang di tepi
      const grad = cctx.createRadialGradient(
        this.x, topY + radius * 0.35, radius * 0.05,
        this.x, this.y + radius * 0.2, radius * 1.5
      );
      grad.addColorStop(0, hsla(p.hue, p.sat, Math.min(95, p.light + 18), 0.62 * glow * alpha));
      grad.addColorStop(0.45, hsla(p.hue, p.sat, p.light, 0.32 * glow * alpha));
      grad.addColorStop(0.85, hsla(p.hue, p.sat, Math.max(15, p.light - 12), 0.10 * glow * alpha));
      grad.addColorStop(1, hsla(p.hue, p.sat, Math.max(10, p.light - 18), 0.0 * glow * alpha));
      cctx.fillStyle = grad;
      cctx.fill();

      // 8 garis rusuk lengkung tipis
      cctx.strokeStyle = hsla(p.hue, p.sat, Math.min(95, p.light + 20), 0.22 * glow * alpha);
      cctx.lineWidth = 0.7 * this.sizeScale;
      cctx.lineCap = 'round';
      const RIBS = 8;
      for (let i = 0; i < RIBS; i++) {
        const t = RIBS === 1 ? 0.5 : i / (RIBS - 1);
        const fx = lerp(0.95, -0.95, t);
        const xTop = this.x + fx * radius * 0.92;
        const yTop = topY + radius * 0.35;
        const xMid = this.x + fx * radius * 0.62;
        const yMid = this.y + radius * 0.10;
        const xBot = this.x + fx * radius * 0.42;
        const yBot = this.y + radius * 0.55;
        cctx.beginPath();
        cctx.moveTo(xTop, yTop);
        cctx.quadraticCurveTo(xMid, yMid, xBot, yBot);
        cctx.stroke();
      }

      // Pinggiran atas kubah
      cctx.strokeStyle = hsla(p.hue, p.sat, Math.min(95, p.light + 25), 0.55 * glow * alpha);
      cctx.lineWidth = 1.5 * this.sizeScale;
      cctx.beginPath();
      cctx.moveTo(this.x - radius, this.y);
      cctx.bezierCurveTo(
        this.x - radius, topY + radius * 0.45,
        c1x, c1y,
        this.x, topY
      );
      cctx.bezierCurveTo(
        c2x, c2y,
        this.x + radius, topY + radius * 0.45,
        this.x + radius, this.y
      );
      cctx.stroke();

      // Inti bercahaya di dalam kubah
      const coreR = radius * 0.42;
      const core = cctx.createRadialGradient(
        this.x, topY + radius * 0.55, 0,
        this.x, topY + radius * 0.55, coreR
      );
      core.addColorStop(0, hsla(p.hue, Math.max(0, p.sat - 10), Math.min(95, p.light + 35), 0.85 * glow * alpha));
      core.addColorStop(0.6, hsla(p.hue, p.sat, Math.min(95, p.light + 10), 0.30 * glow * alpha));
      core.addColorStop(1, hsla(p.hue, p.sat, p.light, 0));
      cctx.fillStyle = core;
      cctx.beginPath();
      cctx.arc(this.x, topY + radius * 0.55, coreR, 0, TAU);
      cctx.fill();
    }
  }

  const jellies = [];
  for (let i = 0; i < JELLY_COUNT; i++) {
    jellies.push(new Jellyfish(i));
  }
  jellies.sort(function(a, b) { return b.depth - a.depth; });

  // ---------- INPUT ----------
  function setPointer(x, y) {
    if (!mouse.active) {
      mouse.x = x;
      mouse.y = y;
      mouse.active = true;
    }
    const nx = x, ny = y;
    mouse.vx = nx - mouse.x;
    mouse.vy = ny - mouse.y;
    mouse.x = nx;
    mouse.y = ny;
  }

  canvas.addEventListener('mousemove', function(e) {
    setPointer(e.clientX, e.clientY);
  });
  canvas.addEventListener('mouseleave', function() {
    mouse.active = false;
    mouse.vx = 0;
    mouse.vy = 0;
  });

  canvas.addEventListener('touchstart', function(e) {
    e.preventDefault();
    const t = e.touches[0];
    setPointer(t.clientX, t.clientY);
  }, { passive: false });
  canvas.addEventListener('touchmove', function(e) {
    e.preventDefault();
    const t = e.touches[0];
    setPointer(t.clientX, t.clientY);
  }, { passive: false });
  canvas.addEventListener('touchend', function() {
    mouse.active = false;
    mouse.vx = 0;
    mouse.vy = 0;
  });
  canvas.addEventListener('touchcancel', function() {
    mouse.active = false;
  });

  // ---------- LOOP ----------
  function frame(now) {
    const dt = Math.min(50, now - lastFrame);
    lastFrame = now;
    time += dt / 1000;

    updateRays(dt);
    updatePlankton(dt);
    for (const j of jellies) {
      j.update(dt);
      j.keepInBounds();
    }

    ctx.clearRect(0, 0, width, height);
    drawBackground();
    drawRays();
    drawPlankton();

    for (const j of jellies) {
      const glow = j.glowIntensity();
      j.draw(ctx, glow);
    }

    mouse.vx *= 0.85;
    mouse.vy *= 0.85;

    requestAnimationFrame(frame);
  }

  lastFrame = performance.now();
  requestAnimationFrame(frame);
})();