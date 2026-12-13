/**
 * The twelve forms of the companion pet. Used by the studio window and by the pet on the desktop (pet.html), so both draw
 * exactly the same animal.   draw(ctx, now, pet, dark)   pet: { form, dir, vx, vy, happyUntil, excitedUntil, particles }
 */
(function () {
  'use strict';
  const CATALOG = {
    drone: { name: 'Micro-Drone', quips: ['Rotor stabil di 1200 RPM.', 'Memindai area workspace...', 'Siap mengawal sesi coding!'] },
    robodog: { name: 'Robo-Dog', quips: ['Woof! Telemetry nominal.', 'Ekor berayun, siap patroli.', 'Menjaga arsip PILUSZERO!'] },
    robocat: { name: 'Robo-Cat', quips: ['Purr... frekuensi 42Hz nyaman.', 'Telinga radar mendeteksi ide bagus.', 'Santai di atas kertas arsip.'] },
    scopebot: { name: 'Scope-Bot', quips: ['Sinyal sinus 60Hz bersih!', 'Osiloskop mini siap ukur.', 'Fase terkunci, bro!'] },
    ornithopter: { name: 'Ornithopter', quips: ['Sayap kuningan terkalibrasi.', 'Terbang rendah melintasi grid.', 'Angin digital terasa sejuk!'] },
    aquarov: { name: 'Aqua-ROV', quips: ['Sonar ping: kedalaman optimal.', 'Baling-baling arkaik berputar.', 'Menyelami lautan data...'] },
    bionicdeer: { name: 'Bionic Deer', quips: ['Tanduk antena tembaga menangkap sinyal bersih.', 'Langkah bionik siap menjelajah arsip.', 'Tenang, fokus, dan presisi!'] },
    clockowl: { name: 'Clockwork Owl', quips: ['Hoo! Monokel roda gigi mendeteksi solusi.', 'Pengawas malam arsip PILUSZERO aktif.', 'Riset rapi, logika tajam!'] },
    gearturtle: { name: 'Radar Tortoise', quips: ['Cangkang baja heksagonal siaga penuh.', 'Antena radar punggung berputar stabil.', 'Pelan tapi nol bug, bro!'] },
    astrofox: { name: 'Astro-Fox', quips: ['Ekor kuningan berayun mendeteksi ide segar!', 'Cepat melacak referensi & kode.', 'Siap menemani sprint coding!'] },
    minimech: { name: 'Pocket Mech', quips: ['Hidrolik kaki kalibrasi 100%!', 'Unit bipedal mini siap eksekusi tugas.', 'Suar antena aktif, lanjutkan!'] },
    chronojelly: { name: 'Chrono-Jelly', quips: ['Melayang halus di atas grid kertas arsip.', 'Tentakel tembaga memancarkan ritme tenang.', 'Mode deep focus aktif...'] }
  };

  function draw(ctx, now, petState, isDark) {
    const w = 192, h = 192;
    ctx.clearRect(0, 0, w, h);
    const t = now * 0.001;
    const ink = isDark ? '#F2E8D8' : '#1B130C';
    const bodyDark = isDark ? '#282019' : '#1B130C';
    const paper = isDark ? '#1D1712' : '#FAF5EC';
    const rust = isDark ? '#D25A38' : '#B04125';
    const gold = isDark ? '#E2AC3B' : '#D49B2A';
    const eyeCol = now < petState.happyUntil ? '#FFB454' : (now < petState.excitedUntil ? '#38BDF8' : '#39FF14');
    const isHappy = now < petState.happyUntil;
    const isMoving = Math.abs(petState.vx) > 0.25 || Math.abs(petState.vy) > 0.25;
    const speedMult = (now < petState.excitedUntil || isHappy) ? 2.1 : 1.0;

    ctx.save();
    ctx.translate(w * 0.5, h * 0.56);

    ctx.fillStyle = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(27,19,12,0.16)';
    ctx.beginPath();
    ctx.ellipse(0, 44, 34, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    const bob = Math.sin(t * 3.4 * speedMult) * (petState.form === 'robodog' || petState.form === 'robocat' ? (isMoving ? 3.5 : 1.5) : 5.5);
    ctx.translate(0, bob);
    ctx.scale(petState.dir, 1);

    const form = petState.form;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (form === 'drone') {
      const rotSpin = Math.sin(t * 32 * speedMult) * 16;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-36, -20); ctx.lineTo(-18, -6);
      ctx.moveTo(36, -20); ctx.lineTo(18, -6);
      ctx.stroke();
      ctx.strokeStyle = gold;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-36 - Math.abs(rotSpin) - 6, -24); ctx.lineTo(-36 + Math.abs(rotSpin) + 6, -24);
      ctx.moveTo(36 - Math.abs(rotSpin) - 6, -24); ctx.lineTo(36 + Math.abs(rotSpin) + 6, -24);
      ctx.stroke();
      ctx.fillStyle = gold;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-28, -14, 56, 34, 12);
      else ctx.rect(-28, -14, 56, 34);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust;
      ctx.fillRect(-26, 8, 52, 7);
      ctx.fillStyle = '#0B100E';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-18, -8, 36, 16, 6);
      else ctx.rect(-18, -8, 36, 16);
      ctx.fill();
      if (isHappy) {
        ctx.strokeStyle = eyeCol; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(0, 2, 7, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      } else {
        ctx.fillStyle = eyeCol;
        ctx.beginPath(); ctx.arc(4, 0, 5.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#FAF5EC';
        ctx.beginPath(); ctx.arc(2, -2, 1.8, 0, Math.PI * 2); ctx.fill();
      }
    } else if (form === 'robodog') {
      const legSwing = isMoving ? Math.sin(t * 14) * 10 : 0;
      ctx.strokeStyle = ink; ctx.lineWidth = 4.5;
      [[-18, legSwing], [-8, -legSwing], [12, -legSwing], [22, legSwing]].forEach(([lx, sw]) => {
        ctx.beginPath(); ctx.moveTo(lx, 12); ctx.lineTo(lx + sw * 0.5, 34); ctx.stroke();
        ctx.fillStyle = rust; ctx.beginPath(); ctx.arc(lx + sw * 0.5, 35, 3.8, 0, Math.PI * 2); ctx.fill();
      });
      const wag = Math.sin(t * (isHappy ? 18 : 6)) * 12;
      ctx.strokeStyle = rust; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(-26, -2); ctx.lineTo(-40, -16 + wag * 0.5); ctx.stroke();
      ctx.fillStyle = gold; ctx.beginPath(); ctx.arc(-41, -17 + wag * 0.5, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3.2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-28, -10, 54, 26, 9);
      else ctx.rect(-28, -10, 54, 26);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust; ctx.fillRect(-14, -10, 14, 26);
      ctx.fillStyle = paper; ctx.strokeStyle = ink; ctx.lineWidth = 3.2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(14, -28, 30, 24, 7);
      else ctx.rect(14, -28, 30, 24);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust; ctx.beginPath(); ctx.moveTo(18, -28); ctx.lineTo(24, -40); ctx.lineTo(30, -28); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#0B100E'; ctx.fillRect(24, -22, 16, 10);
      ctx.fillStyle = eyeCol;
      if (isHappy) {
        ctx.strokeStyle = eyeCol; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(32, -16, 4.5, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(33, -17, 3.5, 0, Math.PI * 2); ctx.fill();
      }
    } else if (form === 'robocat') {
      const tailWave = Math.sin(t * (isHappy ? 12 : 4)) * 10;
      ctx.strokeStyle = ink; ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-22, 12);
      ctx.quadraticCurveTo(-44, 4 + tailWave, -36, -18 + tailWave * 0.5);
      ctx.stroke();
      ctx.fillStyle = bodyDark; ctx.strokeStyle = gold; ctx.lineWidth = 2.8;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-22, -2, 44, 34, 14);
      else ctx.rect(-22, -2, 44, 34);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust; ctx.fillRect(-16, -2, 32, 6);
      ctx.fillStyle = gold; ctx.beginPath(); ctx.arc(0, 4, 4.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = bodyDark; ctx.strokeStyle = gold; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.arc(4, -18, 20, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust;
      ctx.beginPath(); ctx.moveTo(-12, -30); ctx.lineTo(-14, -46); ctx.lineTo(0, -35); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(8, -35); ctx.lineTo(22, -46); ctx.lineTo(20, -30); ctx.closePath(); ctx.fill(); ctx.stroke();
      if (isHappy) {
        ctx.strokeStyle = eyeCol; ctx.lineWidth = 2.6;
        [-2, 12].forEach(ex => { ctx.beginPath(); ctx.arc(ex, -17, 4.5, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); });
      } else {
        ctx.fillStyle = eyeCol;
        [-2, 12].forEach(ex => { ctx.beginPath(); ctx.ellipse(ex, -18, 3.6, 4.8, 0, 0, Math.PI * 2); ctx.fill(); });
      }
    } else if (form === 'scopebot') {
      ctx.save();
      ctx.rotate(t * 1.8 * speedMult);
      ctx.strokeStyle = gold; ctx.lineWidth = 2.4; ctx.setLineDash([7, 5]);
      ctx.beginPath(); ctx.ellipse(0, 0, 42, 18, 0.3, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      ctx.fillStyle = '#070B09'; ctx.strokeStyle = gold; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = eyeCol; ctx.lineWidth = 2.5;
      [-10, 10].forEach(ex => {
        ctx.beginPath();
        if (isHappy) ctx.arc(ex, -6, 4.5, Math.PI * 1.15, Math.PI * 1.85);
        else ctx.arc(ex, -7, 4.5, 0, Math.PI * 2);
        ctx.stroke();
      });
      ctx.beginPath();
      for (let sx = -16; sx <= 16; sx += 2) {
        const sy = 9 + Math.sin(sx * 0.35 + t * 14) * (isHappy ? 5 : 3);
        if (sx === -16) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    } else if (form === 'ornithopter') {
      const flap = Math.sin(t * 11 * speedMult) * 24;
      ctx.fillStyle = rust; ctx.strokeStyle = ink; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(-4, -2); ctx.lineTo(-24, -24 + flap); ctx.lineTo(10, -10 + flap * 0.5); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(0, 4, 24, 14, -0.1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust;
      ctx.beginPath(); ctx.moveTo(-22, 4); ctx.lineTo(-42, -4); ctx.lineTo(-38, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = paper;
      ctx.beginPath(); ctx.moveTo(22, -2); ctx.lineTo(38, 3); ctx.lineTo(22, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = eyeCol; ctx.beginPath(); ctx.arc(14, -1, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(-14, -26 - flap * 0.8); ctx.lineTo(14, -8 - flap * 0.4); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (form === 'bionicdeer') {
      const legS = isMoving ? Math.sin(t * 12) * 10 : 0;
      ctx.strokeStyle = ink; ctx.lineWidth = 3.8;
      [[-16, legS], [-7, -legS], [10, -legS], [19, legS]].forEach(([lx, sw]) => {
        ctx.beginPath(); ctx.moveTo(lx, 10); ctx.lineTo(lx + sw * 0.45, 36); ctx.stroke();
      });
      // Body
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-24, -10, 48, 22, 10); else ctx.rect(-24, -10, 48, 22);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust; ctx.fillRect(-10, -10, 12, 22);
      // Neck & Head
      ctx.fillStyle = paper; ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(14, -6); ctx.lineTo(20, -28); ctx.lineTo(36, -24); ctx.lineTo(34, -14); ctx.lineTo(22, -10); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Copper Antlers
      ctx.strokeStyle = rust; ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(22, -28); ctx.lineTo(18, -46); ctx.moveTo(19, -38); ctx.lineTo(10, -44); ctx.moveTo(19, -40); ctx.lineTo(26, -48);
      ctx.stroke();
      ctx.fillStyle = eyeCol; ctx.beginPath(); ctx.arc(28, -21, 3.4, 0, Math.PI * 2); ctx.fill();
    } else if (form === 'clockowl') {
      const wingFlap = Math.sin(t * 8 * speedMult) * 7;
      // Wings
      ctx.fillStyle = rust; ctx.strokeStyle = ink; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.ellipse(-24, 6 + wingFlap * 0.4, 10, 20, 0.25, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(24, 6 - wingFlap * 0.4, 10, 20, -0.25, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // Owl torso
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.ellipse(0, 2, 24, 30, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // Ear tufts
      ctx.fillStyle = rust;
      ctx.beginPath(); ctx.moveTo(-18, -22); ctx.lineTo(-22, -36); ctx.lineTo(-8, -26); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(18, -22); ctx.lineTo(22, -36); ctx.lineTo(8, -26); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Monocle & Eyes
      ctx.fillStyle = '#0B100E'; ctx.strokeStyle = ink; ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.arc(-9, -8, 8.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(9, -8, 8.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = gold; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(9, -8, 11, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = eyeCol;
      [-9, 9].forEach(ex => { ctx.beginPath(); ctx.arc(ex, -8, isHappy ? 4.5 : 3.8, 0, Math.PI * 2); ctx.fill(); });
      // Beak
      ctx.fillStyle = paper; ctx.beginPath(); ctx.moveTo(-4, 2); ctx.lineTo(4, 2); ctx.lineTo(0, 10); ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (form === 'gearturtle') {
      // Rotating radar dish on back
      const dishW = Math.cos(t * 4 * speedMult) * 10;
      ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(0, -30); ctx.stroke();
      ctx.strokeStyle = rust; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-dishW, -32); ctx.lineTo(dishW, -32); ctx.stroke();
      ctx.fillStyle = eyeCol; ctx.beginPath(); ctx.arc(0, -32, 3, 0, Math.PI * 2); ctx.fill();
      // Feet
      const step = isMoving ? Math.sin(t * 10) * 5 : 0;
      ctx.fillStyle = bodyDark; ctx.strokeStyle = ink; ctx.lineWidth = 2.5;
      ctx.fillRect(-24 + step, 14, 14, 14); ctx.strokeRect(-24 + step, 14, 14, 14);
      ctx.fillRect(10 - step, 14, 14, 14); ctx.strokeRect(10 - step, 14, 14, 14);
      // Armored hex shell
      ctx.fillStyle = rust; ctx.strokeStyle = ink; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(0, 14, 30, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = gold; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(-16, 14); ctx.lineTo(-10, -8); ctx.lineTo(10, -8); ctx.lineTo(16, 14); ctx.stroke();
      // Head
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(32, 6, 12, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = eyeCol; ctx.beginPath(); ctx.arc(36, 4, 3.5, 0, Math.PI * 2); ctx.fill();
    } else if (form === 'astrofox') {
      const swish = Math.sin(t * (isHappy ? 12 : 5)) * 9;
      // Bushy brass tail
      ctx.fillStyle = rust; ctx.strokeStyle = ink; ctx.lineWidth = 2.8;
      ctx.beginPath(); ctx.moveTo(-22, 10); ctx.quadraticCurveTo(-46, -4 + swish, -38, -22 + swish * 0.4); ctx.quadraticCurveTo(-24, -14 + swish * 0.3, -18, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Body
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-22, -2, 42, 28, 11); else ctx.rect(-22, -2, 42, 28);
      ctx.fill(); ctx.stroke();
      // Head (pointed fox silhouette)
      ctx.fillStyle = rust; ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-6, -24); ctx.lineTo(24, -24); ctx.lineTo(34, -10); ctx.lineTo(10, 0); ctx.lineTo(-10, -10); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Tall fox ears
      ctx.fillStyle = gold;
      ctx.beginPath(); ctx.moveTo(-4, -24); ctx.lineTo(-10, -44); ctx.lineTo(6, -24); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(10, -24); ctx.lineTo(20, -44); ctx.lineTo(22, -24); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Eyes
      ctx.fillStyle = eyeCol;
      ctx.beginPath(); ctx.arc(12, -14, 3.6, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(23, -14, 3.6, 0, Math.PI * 2); ctx.fill();
    } else if (form === 'minimech') {
      const stomp = isMoving ? Math.sin(t * 12) * 8 : 0;
      // Hydraulic legs
      ctx.strokeStyle = ink; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(-12, 14); ctx.lineTo(-14, 32 + stomp * 0.4); ctx.moveTo(12, 14); ctx.lineTo(14, 32 - stomp * 0.4); ctx.stroke();
      ctx.fillStyle = rust; ctx.fillRect(-22, 30 + stomp * 0.4, 16, 7); ctx.fillRect(6, 30 - stomp * 0.4, 16, 7);
      // Antenna
      ctx.strokeStyle = ink; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(0, -40); ctx.stroke();
      ctx.fillStyle = eyeCol; ctx.beginPath(); ctx.arc(0, -42, 4, 0, Math.PI * 2); ctx.fill();
      // Armored Pod
      ctx.fillStyle = paper; ctx.strokeStyle = ink; ctx.lineWidth = 3.2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-26, -26, 52, 42, 8); else ctx.rect(-26, -26, 52, 42);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust; ctx.fillRect(-26, 4, 52, 10);
      // Visor
      ctx.fillStyle = '#080C0A'; ctx.fillRect(-18, -18, 36, 16);
      ctx.fillStyle = eyeCol;
      const scanX = Math.sin(t * 5 * speedMult) * 9;
      ctx.fillRect(scanX - 5, -13, 10, 6);
    } else if (form === 'chronojelly') {
      // Copper wire tentacles
      ctx.strokeStyle = gold; ctx.lineWidth = 2.6;
      [-16, -6, 6, 16].forEach((tx, idx) => {
        ctx.beginPath();
        ctx.moveTo(tx, 6);
        ctx.quadraticCurveTo(tx + Math.sin(t * 5 + idx) * 9, 22, tx - Math.sin(t * 4 + idx) * 7, 36);
        ctx.stroke();
      });
      // Translucent brass dome
      ctx.fillStyle = isDark ? 'rgba(226,172,59,0.28)' : 'rgba(212,155,42,0.34)';
      ctx.strokeStyle = ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 6, 28, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      // Glowing core
      ctx.fillStyle = rust; ctx.beginPath(); ctx.arc(0, -6, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = eyeCol; ctx.beginPath(); ctx.arc(0, -6, 5.2 + Math.sin(t * 6) * 1.2, 0, Math.PI * 2); ctx.fill();
    } else {
      const propSpin = Math.sin(t * 28 * speedMult) * 10;
      const sr = 24 + ((t * 1.4) % 1) * 24;
      ctx.strokeStyle = eyeCol; ctx.globalAlpha = Math.max(0, 0.6 - ((t * 1.4) % 1) * 0.6); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(16, 0, sr, -0.7, 0.7); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = rust; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(-36, -propSpin - 4); ctx.lineTo(-36, propSpin + 4); ctx.stroke();
      ctx.fillStyle = gold; ctx.strokeStyle = ink; ctx.lineWidth = 3.2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-28, -16, 54, 32, 16);
      else ctx.rect(-28, -16, 54, 32);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = rust; ctx.fillRect(-8, -26, 16, 12); ctx.strokeRect(-8, -26, 16, 12);
      ctx.fillStyle = '#08110E'; ctx.strokeStyle = ink; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(12, 0, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = eyeCol;
      ctx.beginPath(); ctx.arc(14, 0, 4.2, 0, Math.PI * 2); ctx.fill();
    }

    ctx.restore();

    ctx.save();
    ctx.translate(w * 0.5, h * 0.46);
    for (let i = petState.particles.length - 1; i >= 0; i--) {
      const p = petState.particles[i];
      p.x += p.vx; p.y += p.vy; p.life -= 0.032;
      if (p.life <= 0) petState.particles.splice(i, 1);
      else {
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.life;
        ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
      }
    }
    ctx.restore();
  }

  window.pzPetArt = { CATALOG, draw };
})();
