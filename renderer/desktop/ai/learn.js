/**
 * /learn and "Suling skill": the model reads the conversation and writes one reusable working rule (Hermes skill).
 */
(function () {
  'use strict';
  const A = window.pzAI;
  if (!A) return;

  /** @returns {Promise<{action: 'created'|'updated', skill: object}>} */
  async function distill(focus) {
    const hint = String(focus || '').trim();
    const talk = getActiveThread().messages.filter((m) => m.content && !m.pzLocal && !/^\/learn\b/.test(m.content) && !m.streaming).slice(-16);
    if (!talk.length && !hint) throw new Error('Belum ada percakapan yang bisa dipelajari. Kirim minimal satu pesan dulu.');
    if (!A.isConnected()) { A.showSetup(); throw new Error(A.notConnectedReason()); }
    const text = talk.map((m) => `${m.role === 'user' ? 'PENGGUNA' : 'ASISTEN'}: ${String(m.content).slice(0, 2500)}`).join('\n\n').slice(-24000);
    const r = await A.complete([
      { role: 'system', content: 'Kamu menyuling percakapan menjadi satu skill kerja yang bisa dipakai ulang. Skill berisi aturan, langkah, atau preferensi yang benar-benar terlihat di percakapan atau diminta pengguna; jangan menambah hal yang tidak ada. Balas HANYA satu objek JSON: {"name": "nama singkat maksimal 5 kata", "rule": "aturan jelas dalam kalimat perintah, maksimal 600 karakter"}. Jika tidak ada yang layak disimpan, balas {"name": "", "rule": "alasan singkat"}.' },
      { role: 'user', content: `Percakapan:\n${text || '(kosong)'}${hint ? `\n\nFokus skill yang diminta pengguna: ${hint}` : ''}` } // the request last: that is what a model weighs most
    ], { minTokens: 2048, mustAnswer: true });
    const raw = String(r.content || '');
    let out = null;
    try { out = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch (_) { throw new Error(`Model ${r.usedModel || ''} tidak mengirim skill dalam format yang diminta. Coba lagi atau pilih model lain.`); }
    const name = String(out.name || '').trim();
    const rule = String(out.rule || '').trim();
    if (!name || !rule) throw new Error('Tidak ada aturan kerja yang layak disimpan' + (rule ? ': ' + rule : '.'));
    return upsertLearnedSkill(name, rule, 'auto');
  }
  Object.assign(A, { distill });
})();
