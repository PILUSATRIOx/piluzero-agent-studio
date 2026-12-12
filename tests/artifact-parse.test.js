/** Replies as models really write them -> the right artifacts.   node tests/artifact-parse.test.js */
'use strict';
const assert = require('assert');
const P = require('../renderer/desktop/artifact/parse.js');
const { compose, preparePage, rewriteImports, reactEntry, inlineFiles } = require('../src/artifacts/compose.js');
const F = '```';
let n = 0; let bad = 0;
const t = (name, fn) => { n++; try { fn(); console.log('OK    ' + name); } catch (e) { bad++; console.log('GAGAL ' + name + '\n      ' + String(e.message).split('\n').slice(0, 12).join('\n      ')); } };
const one = (text) => { const a = P.artifactsFrom(text, 'Sesi'); assert.strictEqual(a.length, 1, `jumlah artifact ${a.length}`); return a[0]; };
const page = '<!DOCTYPE html>\n<html><head><title>Jam &amp; Alarm</title></head><body><h1>Jam</h1></body></html>';

t('blok html biasa', () => { const a = one(`Ini:\n${F}html\n${page}\n${F}\nSelesai`); assert.strictEqual(a.lang, 'html'); assert.strictEqual(a.code, page); assert.strictEqual(a.title, 'Jam & Alarm'); assert.strictEqual(a.truncated, false); });
t('nama file di baris pembuka', () => assert.strictEqual(one(`${F}html filename="index.html"\n${page}\n${F}`).name, 'index.html'));
t('html:index.html', () => assert.strictEqual(one(`${F}html:index.html\n${page}\n${F}`).name, 'index.html'));
t('nama file sebagai bahasa', () => assert.strictEqual(one(`${F}index.html\n${page}\n${F}`).lang, 'html'));
t('spasi setelah bahasa, huruf besar, baris Windows', () => assert.strictEqual(one(`${F}HTML  \r\n${page.replace(/\n/g, '\r\n')}\r\n${F}\r\n`).code, page));
t('blok menjorok di dalam daftar', () => assert.ok(one(`1. Buat:\n   ${F}html\n   <h1>a</h1>\n   <p>b</p>\n   ${F}`).code.startsWith('<h1>a</h1>\n<p>b</p>')));
t('balasan terpotong: tetap jadi artifact dan ditandai', () => { const a = one(`${F}html\n<!DOCTYPE html><html><body><h1>Se`); assert.strictEqual(a.truncated, true); });
t('svg ditulis sebagai xml', () => assert.strictEqual(one(`${F}xml\n<?xml version="1.0"?>\n<svg viewBox="0 0 1 1"></svg>\n${F}`).lang, 'svg'));
t('xml biasa bukan artifact', () => assert.strictEqual(P.artifactsFrom(`${F}xml\n<note><to>a</to></note>\n${F}`).length, 0));
t('mermaid, dan "mmd"', () => { assert.strictEqual(one(`${F}mermaid\ngraph TD\nA-->B\n${F}`).lang, 'mermaid'); assert.strictEqual(one(`${F}mmd\ngraph TD\nA-->B\n${F}`).lang, 'mermaid'); });
t('React berlabel javascript', () => assert.strictEqual(one(`${F}javascript\nexport default function Kalkulator() {\n  return <div>1</div>;\n}\n${F}`).lang, 'jsx'));
t('js, python, css tanpa halaman: bukan artifact', () => assert.strictEqual(P.artifactsFrom(`${F}js\nconsole.log(1)\n${F}\n${F}python\nprint(1)\n${F}\n${F}css\na{}\n${F}`).length, 0));
t('html + css + js terpisah jadi satu artifact', () => {
  const a = one(`**index.html**\n${F}html\n<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body><div id=x></div><script src="app.js"></script></body></html>\n${F}\n**style.css**\n${F}css\n#x{width:9px}\n${F}\n${F}js\ndocument.title='a';\n${F}`);
  assert.deepStrictEqual(a.files.map((f) => [f.name, f.lang]), [['style.css', 'css'], ['', 'js']]);
  const { files } = compose(a);
  assert.strictEqual(files['style.css'].trim(), '#x{width:9px}');
  assert.ok(/document\.title/.test(files['app.js']), 'blok js tanpa nama memakai nama yang diminta halaman');
});
t('css + js yang tidak disebut halaman ikut ditautkan', () => {
  const a = one(`${F}html\n<html><head></head><body><p>a</p></body></html>\n${F}\n${F}css\np{color:red}\n${F}\n${F}js\nlet a=1;\n${F}`);
  const { files } = compose(a); const h = files['index.html'];
  const css = /<link rel="stylesheet" href="([^"]+)"><\/head>/.exec(h); const js = /<script src="([^"]+)"><\/script><\/body>/.exec(h);
  assert.ok(css && js, h); assert.ok(files[css[1]].includes('red') && files[js[1]].includes('let a'));
});
t('beberapa halaman bernama = satu situs', () => { const a = one(`${F}html about.html\n<a href="index.html">x</a>\n${F}\n${F}html index.html\n<a href="about.html">y</a>\n${F}`); assert.strictEqual(a.name, 'index.html'); assert.ok(compose(a).files['about.html'].includes('index.html')); });
t('dua halaman tanpa nama = dua artifact', () => assert.strictEqual(P.artifactsFrom(`${F}html\n<p>a</p>\n${F}\n${F}html\n<p>b</p>\n${F}`).length, 2));
t('komponen dengan file pendukung', () => {
  const a = one(`${F}jsx src/App.jsx\nimport Tombol from './Tombol';\nexport default () => <Tombol/>;\n${F}\n${F}jsx src/Tombol.jsx\nexport default () => <button>a</button>;\n${F}`);
  assert.strictEqual(a.name, 'src/App.jsx'); assert.strictEqual(a.files[0].name, 'src/Tombol.jsx');
  const { files } = compose(a); assert.ok(files['src/Tombol.jsx'] && Object.keys(files).some((f) => /pz-artifact\.jsx$/.test(f)));
  assert.ok(files['src/pz-artifact.jsx'], 'komponen utama di folder yang sama, supaya import relatifnya ketemu');
});
t('blok dalam pagar lebih panjang tetap teks', () => assert.strictEqual(P.artifactsFrom(`${F}${'`'}markdown\n${F}html\n<p>a</p>\n${F}\n${F}${'`'}`).length, 0));
t('runtime masuk paling awal di head', () => { assert.ok(/<head><script src="\/__pz\/runtime\.js">/.test(preparePage('<html><head><script>x</script></head></html>'))); assert.ok(preparePage('<p>a</p>').startsWith('<!DOCTYPE html><script src="/__pz/runtime.js">')); assert.ok(!/<header><script src="\/__pz/.test(preparePage('<header>a</header>'))); });
t('import paket dan css', () => { const s = rewriteImports('import {a} from "lucide-react";\nimport "./x.css";\nimport b from "./b.js";\nimport c from "https://x.y/z.js"'); assert.ok(s.includes('https://esm.sh/lucide-react?external=react,react-dom') && s.includes('./x.css?pz-module') && s.includes('"./b.js"') && s.includes('"https://x.y/z.js"')); });
t('komponen yang dipasang', () => { assert.strictEqual(reactEntry('export default function A(){}').append, ''); assert.strictEqual(reactEntry('function Kartu(){}\nfunction App(){}').name, 'App'); assert.strictEqual(reactEntry('ReactDOM.createRoot(x).render(<A/>)').mount, false); });
t('</script> di dalam kode mermaid / markdown tidak memotong halaman', () => { for (const lang of ['mermaid', 'markdown']) { const h = compose({ lang, code: 'a </script><script>alert(1)</script>' }).files['index.html']; assert.ok(!h.includes('</script><script>alert(1)')); } });
t('simpan jadi satu file html', () => { const a = one(`${F}html\n<html><head><link rel="stylesheet" href="s.css"></head><body><script src="a.js"></script></body></html>\n${F}\n${F}css s.css\np{color:red}\n${F}\n${F}js a.js\nlet a='$&';\n${F}`); const h = inlineFiles(a); assert.ok(/<style>\s*p\{color:red\}/.test(h) && h.includes("let a='$&';") && !/href="s\.css"/.test(h)); });
console.log(bad ? `\n${bad} dari ${n} GAGAL` : `\nSemua ${n} lolos`);
process.exit(bad ? 1 : 0);
