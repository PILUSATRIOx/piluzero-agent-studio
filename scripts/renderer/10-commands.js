/**
 * The "/" commands (renderer/desktop/chat/commands.js) and the address bar of the built-in browser.
 */
module.exports = ({ patch }) => {
patch('commands: /help and /browse in the menu',
"    const SLASH_COMMANDS = [\n",
"    const SLASH_COMMANDS = [\n      { cmd: '/help ', usage: '/help', desc: 'Daftar semua perintah.' },\n      { cmd: '/browse ', usage: '/browse https://...', desc: 'Buka halaman di Browser Bawaan dan baca isinya.' },\n");
patch('commands: capital letters and line breaks',
"      const txt = userMsg.content;\n      const modeNow = state.execMode || 'auto';\n",
"      const txt = window.pzCommands.normalize(userMsg.content);\n      const modeNow = state.execMode || 'auto';\n");
patch('commands: missing input is explained',
"      if (txt.startsWith('/browse ') || txt.startsWith('/open ')) {\n",
"      const pzAsked = window.pzCommands.check(txt);\n      if (pzAsked) toolResults.push(pzAsked);\n      if (txt.startsWith('/browse ') || txt.startsWith('/open ')) {\n");
patch('commands: local results are the answer',
"'approval_gate', 'slash_error'].includes(t.tool));\n",
"'approval_gate', 'slash_error'].includes(t.tool)) || window.pzCommands.isAnswer(toolResults, txt);\n");
patch('commands: how a result is shown',
"      // Direct Computer Workspace FS + Antigravity Approval Gate\n      const brHit = toolResults.find(t => t.tool === 'builtin_browser_navigate');\n",
"      const pzShown = window.pzCommands.reply(toolResults);\n      if (pzShown) return { reasoning, content: pzShown };\n      // Direct Computer Workspace FS + Antigravity Approval Gate\n      const brHit = toolResults.find(t => t.tool === 'builtin_browser_navigate');\n");
// A local tool loads no memory, skill or context: the trace may only say what happened.
patch('commands: honest trace of a local tool',
"        'Alat lokal dijalankan langsung di perangkat ini (tanpa model AI).',\n        state.tools.memory ? `Memuat ${state.memories.length} memori persisten ke context window.` : 'Persistent Memory nonaktif.',\n        state.tools.skills && activeSkills.length ? `Skill aktif: ${activeSkills.join(', ')}.` : 'Tidak ada skill tambahan yang diaktifkan.',\n        state.tools.rtk ? 'RTK Token Saver aktif: kompresi keluaran & penghematan token konteks.' : 'Mode respons penuh.'\n      ];\n      if (toolResults.length) steps.push(`Menjalankan ${toolResults.length} local tool sebelum sintesis.`);\n",
"        'Alat lokal dijalankan langsung di perangkat ini (tanpa model AI).'\n      ];\n");

patch('commands: a complete command without input is sent on Enter',
"          if ((e.key === 'Tab' || e.key === 'Enter') && items[slashSelectedIdx]) {\n",
"          if (e.key === 'Enter' && /^\\/(help|ls|learn)$/i.test(promptInput.value.trim())) { /* complete: sent below */ } else if ((e.key === 'Tab' || e.key === 'Enter') && items[slashSelectedIdx]) {\n");
patch('commands: the chosen line stays in view',
"          <span class=\"text-[11px] truncate\">${escapeHtml(c.desc)}</span>\n        </button>\n      `).join('');\n      pop.classList.remove('hidden');\n",
"          <span class=\"text-[11px] truncate\">${escapeHtml(c.desc)}</span>\n        </button>\n      `).join('');\n      pop.classList.remove('hidden');\n      const pzSel = list.children[slashSelectedIdx];\n      if (pzSel) list.scrollTop = pzSel.offsetTop - list.offsetTop - (list.clientHeight - pzSel.offsetHeight) / 2;\n");

// Buttons that did nothing (found by tests/ui/click-all.test.js).
patch('buttons: copy the ollama command', "      copyTextSafe(`ollama run ${ollamaTag}`);\n      showToast(`Ollama diset ke \"${ollamaTag}\" · Perintah \"ollama run ${ollamaTag}\" disalin!`);\n",
"      copyText(`ollama run ${ollamaTag}`, `Ollama diset ke ${ollamaTag} · perintah disalin: ollama run ${ollamaTag}`);\n");
patch('buttons: empty memory', "        const txt = inp.value.trim();\n        if (!txt) return;\n        inp.value = '';\n", "        const txt = inp.value.trim();\n        if (!txt) { inp.focus(); showToast('Tulis dulu fakta yang mau diingat', 'error'); return; }\n        inp.value = '';\n");
patch('buttons: empty vault question', "          if (!q || !out) return;\n", "          if (!q) { document.getElementById('vault-test-query').focus(); showToast('Tulis dulu pertanyaan untuk diuji ke Vault', 'error'); }\n          if (!q || !out) return;\n");
patch('buttons: empty model name', "        const id = document.getElementById('cfg-model-id').value.trim();\n        if (!id) return;\n        const hasVoice", "        const id = document.getElementById('cfg-model-id').value.trim();\n        if (!id) { document.getElementById('cfg-model-id').focus(); showToast('Tulis dulu ID model', 'error'); return; }\n        const hasVoice");

patch('write: report what really happened', "          await window.piluzeroDesktop.writeFile(targetPath, content);\n          return { ok: true, path: targetPath, method: 'Native OS Disk' };\n",
"          const res = (await window.piluzeroDesktop.writeFile(targetPath, content)) || {};\n          if (res.ok === false) return { ok: false, error: res.denied ? 'Ditolak pengguna.' : (res.error || 'File tidak tertulis.') };\n          return { ok: true, path: res.path || targetPath, method: 'Native OS Disk' };\n");
patch('write: no browser fallback', "      downloadTextFile(String(targetPath || 'output.txt').split('/').pop(), content, 'text/plain');\n      return { ok: true, path: targetPath, method: 'Unduh ke Komputer' };\n",
"      return { ok: false, error: 'Menulis file hanya tersedia di aplikasi desktop PILUSZERO.' };\n");

// The address bar: "kopi gayo" is a search, "localhost:3000" is http, and an impossible address is refused with a reason
// (the <webview> throws on it).
patch('browser: address or search',
"    function pzWebviewNavigate(vp, url) {\n",
"    function pzAddress(raw) {\n      const s = String(raw || '').trim();\n      if (!s) return '';\n      if (/^https?:\\/\\//i.test(s)) { try { return new URL(s).href; } catch (_) { return ''; } }\n      if (!/\\s/.test(s) && /^(localhost|\\d{1,3}(\\.\\d{1,3}){3})(:\\d+)?([/?#]|$)/i.test(s)) return pzAddress('http://' + s);\n      if (!/\\s/.test(s) && /^[^/?#@]+\\.[^/?#.@\\s]{2,}(:\\d+)?([/?#]|$)/.test(s)) return pzAddress('https://' + s);\n      return 'https://www.bing.com/search?q=' + encodeURIComponent(s);\n    }\n    function pzWebviewNavigate(vp, url) {\n");
patch('browser: navigate only to a valid address',
"        let u = String(rawUrl || '').trim();\n        if (!u) return;\n        if (!/^https?:\\/\\//i.test(u)) u = 'https://' + u;\n        const inEl = document.getElementById('hdr-br-url');\n",
"        if (!String(rawUrl || '').trim()) return;\n        const u = pzAddress(rawUrl);\n        if (!u) { showToast(`Alamat tidak valid: ${String(rawUrl).slice(0, 80)}`, 'error'); return; }\n        const inEl = document.getElementById('hdr-br-url');\n");
patch('browser: read only a valid address',
"          const target = /^https?:\\/\\//i.test(url) ? url : ('https://' + url);\n          const live = await pzWebviewRead(target);\n",
"          const target = pzAddress(url);\n          if (!target) return { url: String(url), title: '', text: '', error: 'Alamat tidak valid.' };\n          const live = await pzWebviewRead(target);\n");
};
