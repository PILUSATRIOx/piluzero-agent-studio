/** Web search without the internet: retry, second engine, and reading both result pages.   node tests/web-search.test.js */
'use strict';
const Module = require('module');
const load = Module._load;
Module._load = (name, ...a) => (name === 'electron' ? { net: {}, BrowserWindow: class {}, session: {} } : load(name, ...a));
const { searchWeb, parseDuckResults } = require('../src/web/pages');
let bad = 0;
const check = (name, ok, extra) => { if (!ok) bad++; console.log(`${ok ? 'OK   ' : 'GAGAL'} ${name}${extra ? '  ' + extra : ''}`); };
const bing = (t, u) => `<li class="b_algo"><h2><a href="${u}">${t}</a></h2><p>isi</p></li>`;
const duck = (t, u, ad) => `<div class="result results_links results_links_deep ${ad ? 'result--ad' : 'web-result'} "><h2><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(u)}&amp;rut=x">${t}</a></h2><a class="result__snippet" href="#">cuplikan <b>rendang</b></a></div>`;
(async () => {
  const run = async (pages, q) => { const asked = []; try { const r = await searchWeb(q || 'resep rendang', '', async (u) => { asked.push(/duckduckgo/.test(u) ? 'duck' : 'bing'); const p = pages[asked.length - 1]; if (p instanceof Error) throw p; return { html: p, url: 'https://www.bing.com/search' }; }); return { ...r, asked: asked.join() }; } catch (e) { return { err: e.message, asked: asked.join() }; } };
  const good = ['a', 'b', 'c'].map((x) => bing('Resep rendang ' + x, `https://${x}.id/`)).join('');
  let r = await run([good]);
  check('Bing menjawab benar: sekali saja', r.engine === 'bing' && r.asked === 'bing' && r.results[0].url === 'https://a.id/', r.asked);
  r = await run(['<html>kosong</html>', good]);
  check('halaman kosong: dicoba sekali lagi', r.engine === 'bing' && r.asked === 'bing,bing', r.asked);
  r = await run([bing('知乎', 'https://zhihu.com/'), bing('知乎', 'https://zhihu.com/'), duck('Iklan rendang', 'https://iklan.id/', true) + duck('Resep Rendang Padang', 'https://b.id/x?a=1&b=2')]);
  check('hasil acak dua kali: DuckDuckGo, tanpa iklan, alamat asli', r.engine === 'duckduckgo' && r.asked === 'bing,bing,duck' && r.results.length === 1 && r.results[0].url === 'https://b.id/x?a=1&b=2' && r.results[0].snippet === 'cuplikan rendang', JSON.stringify(r.results));
  r = await run([bing('Cara | Artist Social', 'https://cara.app/'), bing('Cara | Artist Social', 'https://cara.app/'), ['1', '2', '3'].map((n) => duck('Cara Kerja Transformator ' + n, `https://t${n}.id/`)).join('')], 'cara kerja transformator');
  check('hanya satu kata yang cocok: mesin berikutnya, yang terbaik dipakai', r.engine === 'duckduckgo' && r.results.length === 3, r.asked);
  r = await run([bing('Cara | Artist Social', 'https://cara.app/'), '<html></html>', new Error('Timeout')], 'cara kerja transformator');
  check('tidak ada yang lebih baik: hasil lemah tetap diberikan', r.engine === 'bing' && r.results.length === 1, r.asked);
  r = await run([new Error('Timeout'), new Error('Timeout'), '<html></html>']);
  check('semua gagal: alasan yang jujur', /^Timeout/.test(r.err) && r.asked === 'bing,bing,duck', r.err);
  check('halaman tanpa hasil', parseDuckResults('<html></html>').length === 0);
  console.log(bad ? `\n${bad} gagal` : '\nSemua lolos');
  process.exit(bad ? 1 : 0);
})();
