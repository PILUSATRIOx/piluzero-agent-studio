/**
 * Runs in the two small pet windows (pet.html): the animal on the desktop and, with #chat, its mini chat. Both only show
 * what the studio window sends (desktop/pet/studio.js) and send back what the user does.
 */
(function () {
  'use strict';
  const P = window.pzDesktopPet;
  const $ = (id) => document.getElementById(id);
  const isChat = location.hash === '#chat';
  let view = null;
  let en = false;
  const t = (id, eng) => (en ? eng : id);
  const common = (v) => { view = v; en = v.lang !== 'id' && v.lang !== 'ms'; document.documentElement.classList.toggle('dark', !!v.dark); document.documentElement.lang = en ? 'en' : 'id'; };
  const dots = { ask: 'ask', busy: 'busy', done: 'done', bad: 'bad' };

  // ---------------------------------------------------------------- the animal
  function animal() {
    $('stage').hidden = false;
    const ctx = $('canvas').getContext('2d');
    const pet = { form: 'drone', dir: -1, vx: 0, vy: 0, happyUntil: 0, excitedUntil: 0, particles: [] };
    const bubble = $('bubble');
    let chatOpen = false;
    let said = '';        // a short remark, shown before the status
    let saidTimer = 0;
    let drawn = 0;

    function words() {
      const s = view && view.status;
      const text = chatOpen ? '' : said || (s && s.kind !== 'idle' ? s.text : '');
      if (text) bubble.textContent = text; // an empty bubble fades out with its last words
      bubble.classList.toggle('on', !!text);
      const dot = dots[s && s.kind];
      $('dot').hidden = !dot;
      $('dot').className = dot || '';
    }
    function say(text, ms) { said = String(text || ''); clearTimeout(saidTimer); saidTimer = setTimeout(() => { said = ''; words(); }, ms || 2600); words(); }
    // 24 drawings per second for a resting pet, 60 for a lively one, whatever the screen can do (144 Hz costs six times as
    // much for the same animal).
    function loop(now) {
      const lively = pet.vx || pet.vy || pet.particles.length || now < pet.happyUntil;
      const gap = lively ? 15 : 40;
      if (now - drawn >= gap) { drawn = now; window.pzPetArt.draw(ctx, now, pet, view && view.dark); }
      setTimeout(() => requestAnimationFrame(loop), Math.max(0, gap - 8));
    }
    function puff(n, color) {
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + Math.random() * 0.5, s = 0.9 + Math.random() * 1.8;
        pet.particles.push({ x: 0, y: 0, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.6, life: 1, color });
      }
    }
    const move = (m) => { pet.dir = m.dir; pet.vx = m.moving ? m.dir : 0; $('stage').className = m.side; };
    P.onEvent((e) => {
      if (e.type === 'view') {
        common(e.view); chatOpen = e.chatOpen; pet.form = window.pzPetArt.CATALOG[view.form] ? view.form : 'drone'; move(e.motion); words();
        if (view.status.kind === 'busy') pet.excitedUntil = performance.now() + 1500;
        $('actor').title = t('Klik: mini chat. Seret: pindahkan.', 'Click: mini chat. Drag: move.');
      } else if (e.type === 'motion') move(e.motion);
      else if (e.type === 'chat') { chatOpen = e.open; words(); } else if (e.type === 'fx') {
        if (e.fx.say) say(e.fx.say, e.fx.ms);
        if (e.fx.puff) puff(Math.min(30, e.fx.puff), e.fx.color || '#D49B2A');
        if (e.fx.happy) pet.happyUntil = performance.now() + e.fx.happy;
      }
    });
    // The window follows the pointer itself (src/pet-window.js reads its place on the screen); here only down and up.
    const actor = $('actor');
    let held = false;
    const up = () => { if (!held) return; held = false; actor.classList.remove('drag'); P.act('drop'); };
    actor.addEventListener('pointerdown', (e) => { if (e.button !== 0) { e.preventDefault(); return; } held = true; actor.setPointerCapture(e.pointerId); actor.classList.add('drag'); P.act('grab'); });
    actor.addEventListener('pointermove', (e) => { if (held && !(e.buttons & 1)) up(); }); // the button was let go somewhere else
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => actor.addEventListener(n, up));
    actor.addEventListener('contextmenu', (e) => { e.preventDefault(); P.act('grab'); P.act('drop'); });
    requestAnimationFrame(loop);
  }

  // ---------------------------------------------------------------- the mini chat
  function chat() {
    $('chat').hidden = false;
    const box = $('messages');
    const input = $('input');
    let shown = '';
    let asked = '';
    let atEnd = true;     // stays at the newest message until the user scrolls up, also when the box gets smaller
    const toEnd = () => { if (atEnd) box.scrollTop = box.scrollHeight; };
    box.addEventListener('scroll', () => { atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40; });
    new ResizeObserver(toEnd).observe(box);
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(96, input.scrollHeight + 2) + 'px'; };

    function labels() {
      $('open-app').textContent = t('Buka Aplikasi', 'Open app');
      $('send').textContent = t('Kirim', 'Send');
      $('stop').textContent = 'Stop';
      input.placeholder = t('Suruh PILUSZERO dari sini…', 'Ask PILUSZERO from here…');
      document.querySelector('[data-mode=follow]').textContent = t('Ikuti', 'Follow');
      document.querySelector('[data-act=elus]').textContent = t('Elus', 'Stroke');
      document.querySelector('[data-act=off]').textContent = t('Matikan pet', 'Turn off');
    }
    function messages() {
      const key = JSON.stringify(view.messages);
      if (key === shown) return;
      const end = atEnd; // replacing the messages moves the scroll position
      shown = key;
      box.replaceChildren(...(view.messages.length ? view.messages.map((m) => {
        const d = document.createElement('div');
        d.className = 'msg ' + m.role + (m.streaming ? ' caret' : '');
        const who = document.createElement('small');
        who.textContent = m.role === 'user' ? t('Anda', 'You') : 'Sang Penjaga' + (m.tools ? ` · ${m.tools} ${t('alat', 'tools')}` : '');
        const text = document.createElement('div');
        // The HTML of a reply was made by the studio's renderMarkdown (cleaned by DOMPurify); scripts are off in this page anyway.
        if (m.html) text.innerHTML = m.html; else text.textContent = m.text;
        d.append(who, text);
        return d;
      }) : [Object.assign(document.createElement('div'), { className: 'empty', textContent: t('Belum ada pesan. Tulis di bawah: AI bekerja dengan semua alatnya walau aplikasinya disembunyikan.', 'No messages yet. Write below: the AI works with all its tools even while the app is hidden.') })]));
      atEnd = end; toEnd();
    }
    function ask() {
      const a = view.ask;
      $('ask').hidden = !a;
      const key = a ? a.id + '|' + a.more : '';
      if (key === asked) return;
      asked = key;
      if (!a) { $('ask').replaceChildren(); return; }
      const title = document.createElement('b');
      title.textContent = a.label + (a.more ? ` · +${a.more}` : '');
      const detail = document.createElement('div');
      detail.className = 'detail';
      detail.innerHTML = a.html; // escaped by the approval card of the studio (agent/approval.js)
      const row = document.createElement('div');
      row.className = 'row';
      [['always', a.always, ''], ['deny', t('Tolak', 'Deny'), ''], ['allow', a.allow, a.danger ? 'danger' : 'primary']].forEach(([what, label, cls]) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label; b.className = cls; b.dataset.decide = what;
        b.addEventListener('click', () => { row.querySelectorAll('button').forEach((x) => { x.disabled = true; }); P.act('decide', { id: a.id, decision: what }); });
        row.append(b);
      });
      $('ask').replaceChildren(title, detail, row);
    }
    P.onEvent((e) => {
      if (e.type === 'chat' && e.open) { atEnd = true; toEnd(); input.focus(); }
      if (e.type !== 'view') return;
      const first = !view;
      common(e.view);
      labels();
      $('title').textContent = window.pzPetArt.CATALOG[view.form].name + ' // mini chat';
      $('model').textContent = view.model;
      const s = view.status;
      $('status').hidden = s.kind !== 'busy';
      $('status').lastElementChild.textContent = s.kind === 'busy' ? s.text : '';
      messages();
      ask();
      $('send').hidden = view.streaming; $('stop').hidden = !view.streaming;
      document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === view.mode));
      if (first) input.focus();
    });
    $('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text || !view || view.streaming) return;
      input.value = ''; grow();
      atEnd = true;
      P.act('send', text);
    });
    input.addEventListener('input', grow);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') P.act('close-chat'); });
    $('stop').addEventListener('click', () => P.act('stop'));
    $('close').addEventListener('click', () => P.act('close-chat'));
    $('open-app').addEventListener('click', () => P.act('open-app'));
    document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => P.act('mode', b.dataset.mode)));
    document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => P.act(b.dataset.act)));
  }

  if (isChat) chat(); else animal();
})();
