(() => {
  'use strict';

  const tracks = [
    { id: 'kick', name: 'KICK', color: '#ff7147', pattern: [1,0,0,0, 1,0,0,0, 1,0,1,0, 1,0,0,0] },
    { id: 'snare', name: 'SNARE', color: '#ffbb4a', pattern: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0] },
    { id: 'hat', name: 'HAT', color: '#b8ff64', pattern: [1,0,1,0, 1,0,1,1, 1,0,1,0, 1,1,1,0] },
    { id: 'clap', name: 'CLAP', color: '#ff9365', pattern: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0] },
    { id: 'bass', name: 'BASS', color: '#59ffd1', pattern: [1,0,0,0, 0,0,1,0, 1,0,0,0, 0,1,0,0] },
    { id: 'melody', name: 'MELODY', color: '#84b6ff', pattern: [0,0,1,0, 0,1,0,0, 1,0,0,1, 0,1,0,0] }
  ];

  const seq = document.getElementById('sequencer');
  const playBtn = document.getElementById('playButton');
  const tempo = document.getElementById('tempo');
  const readout = document.getElementById('tempoReadout');
  const randomBtn = document.getElementById('randomButton');
  let audio, noiseBuffer, playing = false, step = -1, nextNoteTime = 0, timer;
  let cells = [];
  const events = [];
  const canvas = document.getElementById('visualizer');
  const ctx = canvas.getContext('2d');
  let width, height, dpr, particles = [], rings = [], waves = [], lastFrame = performance.now();

  function buildGrid() {
    seq.innerHTML = '';
    cells = tracks.map((track, ti) => {
      const row = document.createElement('div');
      row.className = 'track';
      const label = document.createElement('span');
      label.className = 'track-name';
      label.textContent = track.name;
      row.append(label);
      const rowCells = track.pattern.map((on, si) => {
        const button = document.createElement('button');
        button.className = 'step' + (on ? ' active' : '');
        button.style.setProperty('--tone', track.color);
        button.setAttribute('aria-label', `${track.name}, langkah ${si + 1}`);
        button.setAttribute('aria-pressed', String(!!on));
        button.addEventListener('click', () => {
          track.pattern[si] = track.pattern[si] ? 0 : 1;
          button.classList.toggle('active', !!track.pattern[si]);
          button.setAttribute('aria-pressed', String(!!track.pattern[si]));
          if (track.pattern[si]) burst(track.color, ti, .7);
        });
        row.append(button);
        return button;
      });
      seq.append(row);
      return rowCells;
    });
  }

  function ensureAudio() {
    if (!audio) {
      audio = new (window.AudioContext || window.webkitAudioContext)();
      noiseBuffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (audio.state === 'suspended') audio.resume();
  }
  function gain(value, time) {
    const g = audio.createGain(); g.gain.setValueAtTime(value, time); g.connect(audio.destination); return g;
  }
  function kick(t) {
    const o = audio.createOscillator(), g = gain(.92, t);
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + .38);
    g.gain.exponentialRampToValueAtTime(.001, t + .42); o.connect(g); o.start(t); o.stop(t + .43);
  }
  function noise(t, duration, amount, filterFreq) {
    const s = audio.createBufferSource(), f = audio.createBiquadFilter(), g = gain(amount, t);
    s.buffer = noiseBuffer; f.type = 'highpass'; f.frequency.value = filterFreq;
    g.gain.exponentialRampToValueAtTime(.001, t + duration); s.connect(f); f.connect(g); s.start(t); s.stop(t + duration);
  }
  function snare(t) { noise(t, .17, .43, 1200); const o = audio.createOscillator(), g = gain(.24, t); o.frequency.value = 170; g.gain.exponentialRampToValueAtTime(.001, t+.12); o.connect(g); o.start(t); o.stop(t+.13); }
  function hat(t) { noise(t, .06, .13, 6200); }
  function clap(t) { [0,.025,.052].forEach(offset => noise(t + offset, .10, .19, 850)); }
  function bass(t, n) { const o = audio.createOscillator(), g = gain(.20, t), f = audio.createBiquadFilter(); o.type = 'sawtooth'; o.frequency.value = [55,55,65.41,49][Math.floor(n / 4) % 4]; f.type = 'lowpass'; f.frequency.value = 340; g.gain.exponentialRampToValueAtTime(.001,t+.31); o.connect(f); f.connect(g); o.start(t); o.stop(t+.34); }
  function melody(t, n) { const o = audio.createOscillator(), g = gain(.09,t); o.type = 'triangle'; o.frequency.value = [329.63,392,493.88,587.33,659.25,493.88,392,329.63][n % 8]; g.gain.exponentialRampToValueAtTime(.001,t+.22); o.connect(g); o.start(t); o.stop(t+.24); }

  function trigger(track, time, n, index) {
    [kick, snare, hat, clap, bass, melody][index](time, n);
    events.push({ time: performance.now() + Math.max(0, time - audio.currentTime) * 1000, color: track.color, index });
  }
  function schedule() {
    const lookAhead = .12;
    while (nextNoteTime < audio.currentTime + lookAhead) {
      step = (step + 1) % 16;
      tracks.forEach((track, index) => { if (track.pattern[step]) trigger(track, nextNoteTime, step, index); });
      const showStep = step;
      const delay = Math.max(0, (nextNoteTime - audio.currentTime) * 1000);
      setTimeout(() => highlight(showStep), delay);
      nextNoteTime += 60 / Number(tempo.value) / 4;
    }
  }
  function highlight(n) {
    cells.flat().forEach(c => c.classList.remove('current'));
    cells.forEach(row => row[n].classList.add('current'));
  }
  function togglePlay() {
    ensureAudio();
    playing = !playing;
    playBtn.classList.toggle('playing', playing);
    playBtn.setAttribute('aria-pressed', String(playing));
    playBtn.setAttribute('aria-label', playing ? 'Hentikan beat' : 'Putar beat');
    if (playing) { nextNoteTime = audio.currentTime + .05; timer = setInterval(schedule, 25); }
    else { clearInterval(timer); cells.flat().forEach(c => c.classList.remove('current')); }
  }
  function randomize() {
    tracks.forEach((track, ti) => track.pattern.forEach((_, i) => {
      const base = ti === 0 ? .30 : ti === 2 ? .52 : ti > 3 ? .22 : .16;
      track.pattern[i] = Math.random() < base ? 1 : 0;
    }));
    tracks[0].pattern[0] = tracks[0].pattern[4] = tracks[0].pattern[8] = tracks[0].pattern[12] = 1;
    tracks[1].pattern[4] = tracks[1].pattern[12] = 1;
    buildGrid(); burst('#b8ff64', 2, 1.4);
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth; height = window.innerHeight;
    canvas.width = width * dpr; canvas.height = height * dpr;
    canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function burst(color, lane, power) {
    const x = width * (.18 + lane * .13 + Math.random() * .1), y = height * (.20 + (lane % 3) * .25);
    rings.push({x, y, r: 12, alpha: .72 * power, color, speed: 2.3 + power});
    waves.push({y: y + (Math.random()-.5)*50, alpha: .34*power, color, phase: Math.random()*6.28});
    for (let i=0; i<Math.floor(9 + power*13); i++) {
      const a = Math.random() * Math.PI * 2, v = 1 + Math.random() * 4 * power;
      particles.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,r:1+Math.random()*2.6,life:1,decay:.012+Math.random()*.022,color});
    }
  }
  function processEvents(now) {
    while (events.length && events[0].time <= now + 15) {
      const ev = events.shift(); burst(ev.color, ev.index, ev.index === 0 ? 1.45 : .82);
    }
  }
  function draw(now) {
    const dt = Math.min(32, now - lastFrame) / 16.67; lastFrame = now; processEvents(now);
    ctx.fillStyle = 'rgba(4, 17, 15, .19)'; ctx.fillRect(0,0,width,height);
    const grad = ctx.createRadialGradient(width*.5,height*.48,0,width*.5,height*.48,Math.max(width,height)*.7);
    grad.addColorStop(0,'rgba(15,65,49,.12)'); grad.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle = grad; ctx.fillRect(0,0,width,height);
    rings = rings.filter(o => {
      o.r += o.speed * dt; o.alpha -= .012 * dt;
      if (o.alpha <= 0) return false;
      ctx.beginPath(); ctx.arc(o.x,o.y,o.r,0,Math.PI*2); ctx.strokeStyle = o.color; ctx.globalAlpha = o.alpha; ctx.lineWidth = 1.2; ctx.stroke(); return true;
    });
    waves = waves.filter(w => {
      w.alpha -= .006 * dt; w.phase += .05 * dt; if (w.alpha <= 0) return false;
      ctx.beginPath(); for(let x=0;x<=width;x+=14) { const y=w.y+Math.sin(x*.012+w.phase)*15+Math.sin(x*.028-w.phase)*6; x ? ctx.lineTo(x,y) : ctx.moveTo(x,y); }
      ctx.strokeStyle=w.color; ctx.globalAlpha=w.alpha; ctx.lineWidth=1; ctx.stroke(); return true;
    });
    particles = particles.filter(p => {
      p.x += p.vx*dt; p.y += p.vy*dt; p.vx *= .985; p.vy *= .985; p.life -= p.decay*dt;
      if(p.life<=0) return false;
      ctx.globalAlpha=p.life*.8; ctx.fillStyle=p.color; ctx.beginPath(); ctx.arc(p.x,p.y,p.r,0,Math.PI*2); ctx.fill(); return true;
    });
    ctx.globalAlpha = 1; requestAnimationFrame(draw);
  }

  playBtn.addEventListener('click', togglePlay);
  tempo.addEventListener('input', () => { readout.textContent = tempo.value; });
  randomBtn.addEventListener('click', randomize);
  window.addEventListener('resize', resize, { passive: true });
  buildGrid(); resize(); requestAnimationFrame(draw);
})();