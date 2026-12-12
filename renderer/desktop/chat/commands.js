/**
 * The "/" commands of the chat: what is checked before one runs, and how its result is shown.
 *
 * A command that needs no model shows its own result, with or without a connected model. (Up to v1.1.4 /convert, /cmd,
 * /launch, /browse and /fetch waited for a model: the starter card "15 kW ke HP" answered "Belum ada model AI".)
 */
(function () {
  'use strict';
  const NO_ARGUMENT = new Set(['help', 'ls', 'learn']);
  const ALWAYS = new Set(['slash_help', 'device_run_command', 'device_launch_app']); // these only come from a typed command
  const WITHOUT_MODEL = new Set(['unit_converter', 'sandbox_calc', 'builtin_browser_navigate', 'web_reader_bridge']);
  const block = (text) => { const f = /```/.test(text) ? '~~~~' : '```'; return `${f}text\n${text}\n${f}`; };
  const cut = (s, n) => { const t = String(s || '').replace(/\s+$/, ''); return t.length > n ? t.slice(0, n) + `\n… (${t.length - n} karakter lagi)` : t; };
  const list = () => SLASH_COMMANDS.map((c) => `- \`${c.usage}\`: ${c.desc}`).join('\n');

  /** "/RUN\n1+1" -> "/run 1+1": the command itself in small letters and one space behind it. */
  const normalize = (text) => String(text || '').replace(/^(\/[a-z0-9]+)(\s+|$)/i, (_, cmd, gap) => cmd.toLowerCase() + (gap ? ' ' : ''));

  /** Throws how a command is used when its input is missing; /help and an unknown single word give the list. */
  function check(text) {
    const m = /^\/([a-z0-9]+)(?:\s+([\s\S]*))?$/.exec(text);
    if (!m) return null;
    const [, cmd, rest] = m;
    const arg = (rest || '').trim();
    if (cmd === 'help') return { tool: 'slash_help', input: {}, output: { ok: true, unknown: '' } };
    const known = SLASH_COMMANDS.find((c) => c.cmd.trim() === '/' + cmd) || (cmd === 'open' && { usage: '/open https://...' });
    if (!known) return arg ? null : { tool: 'slash_help', input: {}, output: { ok: false, unknown: '/' + cmd } }; // with more words it is a message for the model
    const wrong = (!arg && !NO_ARGUMENT.has(cmd)) || (cmd === 'write' && arg.indexOf('|') < 1) || (cmd === 'convert' && !tryAutoConvertFromText(arg));
    if (wrong) throw new Error(`Cara pakai: ${known.usage}${cmd === 'convert' ? ' (satuan daya, energi, data, panjang, suhu)' : ''}`);
    return null;
  }

  /** True when the result itself is the answer. */
  function isAnswer(results, text) {
    if (results.some((t) => ALWAYS.has(t.tool)) || (/^\/convert /.test(text) && results.some((t) => t.tool === 'unit_converter'))) return true;
    return !!window.pzAI && !window.pzAI.isConnected() && state.config.provider !== 'webgpu' && results.some((t) => WITHOUT_MODEL.has(t.tool));
  }

  function reply(results) {
    const hit = results.find((t) => ALWAYS.has(t.tool) || t.tool === 'web_reader_bridge' || t.tool === 'sandbox_calc' || t.tool === 'builtin_browser_navigate');
    if (!hit) return '';
    const o = hit.output || {};
    const target = (hit.input && (hit.input.target || hit.input.url)) || '';
    if (hit.tool === 'slash_help') return `${o.unknown ? `Perintah \`${o.unknown}\` tidak ada. ` : ''}Perintah yang tersedia:\n\n${list()}`;
    if (hit.tool === 'sandbox_calc') return `### Hasil hitungan\n\n${Object.entries(o).map(([k, v]) => `- ${k.replace(/_/g, ' ')}: **${v}**`).join('\n')}`;
    if (hit.tool === 'device_launch_app') return o.ok ? `Dibuka: \`${o.target || target}\`` : `**Tidak dibuka:** \`${target}\`\n\n> ${o.error || 'tidak diketahui'}`;
    if (hit.tool === 'device_run_command') {
      if (o.denied) return `**Perintah ditolak**, jadi tidak dijalankan: \`${target}\``;
      const out = cut(o.stdout, 12000); const err = cut(o.stderr, 4000);
      const head = o.error && !out && !err ? `**Perintah gagal:** \`${target}\`\n\n> ${o.error}` : `### \`${target.replace(/`/g, "'")}\` (exit ${o.exitCode})`;
      return [head, out && block(out), err && '**stderr**\n\n' + block(err), !out && !err && !o.error && '(tidak ada output)'].filter(Boolean).join('\n\n');
    }
    if (o.error) return `**Halaman tidak terbaca:** ${o.url || target}\n\n> ${o.error}`;
    return `### ${o.title || o.url || target}\n\n${o.url || target}\n\n${block(cut(o.fullText || o.excerpt, 4000) || '(halaman tidak berisi teks)')}`;
  }

  window.pzCommands = { normalize, check, isAnswer, reply };
})();
