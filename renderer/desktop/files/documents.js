/**
 * Text of real documents: PDF (pdf.js), Word / PowerPoint / Excel (zip + XML), and plain text. Used by chat attachments,
 * the Knowledge Vault and pz_read. A file without readable text is an error, never a page of random characters.
 */
(function () {
  'use strict';
  const D = window.piluzeroDesktop;
  const ext = (n) => (/\.([a-z0-9]+)$/i.exec(String(n || '')) || ['', ''])[1].toLowerCase();
  const DOC = new Set(['pdf', 'docx', 'pptx', 'xlsx']);
  const isDocument = (name) => DOC.has(ext(name));

  // ---------------------------------------------------------------- PDF
  let lib = null;
  function pdfjs() {
    lib = lib || import(new URL('assets/vendor/pdf.min.mjs', document.baseURI).href).then((m) => { m.GlobalWorkerOptions.workerSrc = new URL('assets/vendor/pdf.worker.min.mjs', document.baseURI).href; return m; });
    return lib;
  }
  async function pdfText(bytes) {
    const task = (await pdfjs()).getDocument({ data: bytes, isEvalSupported: false });
    const pdf = await task.promise.catch((e) => {
      throw new Error(e && e.name === 'PasswordException' ? 'PDF ini dikunci kata sandi.' : 'PDF rusak atau tidak bisa dibuka: ' + ((e && e.message) || e));
    });
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      let s = '';
      let y = null;
      for (const it of items) {
        if (it.str === undefined) continue;
        if (y !== null && !s.endsWith('\n') && Math.abs(it.transform[5] - y) > Math.max(2, it.height * 0.5)) s += '\n';
        s += it.str + (it.hasEOL ? '\n' : '');
        if (it.str.trim()) y = it.transform[5];
      }
      pages.push(s.trim());
      page.cleanup();
    }
    const total = pdf.numPages;
    task.destroy().catch(() => {});
    if (!pages.join('').trim()) throw new Error(`PDF ini (${total} halaman) tidak berisi teks, kemungkinan hasil scan atau foto.`);
    return pages.map((p, i) => `--- Halaman ${i + 1} dari ${total} ---\n${p}`).join('\n\n');
  }

  // ---------------------------------------------------------------- Office (zip + XML)
  async function unzip(bytes, want) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let e = bytes.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Dokumen rusak (bukan arsip Office yang valid).');
    const out = new Map();
    let p = v.getUint32(e + 16, true);
    for (let i = v.getUint16(e + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
      const nameLen = v.getUint16(p + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
      if (want(name)) {
        const at = v.getUint32(p + 42, true);
        const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
        const raw = bytes.subarray(start, start + v.getUint32(p + 20, true));
        const data = v.getUint16(p + 10, true) === 0 ? raw : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
        out.set(name, new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml'));
      }
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return out;
  }
  const tags = (node, name) => [...node.getElementsByTagName('*')].filter((x) => x.localName === name);
  const num = (n) => Number((/(\d+)\.xml$/.exec(n) || [0, 0])[1]);
  function paragraphs(doc) {
    return tags(doc, 'p').map((p) => [...p.getElementsByTagName('*')].map((x) => (x.localName === 't' ? x.textContent : x.localName === 'tab' ? '\t' : x.localName === 'br' ? '\n' : '')).join('')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  async function officeText(bytes, kind) {
    if (kind === 'docx') { const f = await unzip(bytes, (n) => n === 'word/document.xml'); return f.size ? paragraphs(f.get('word/document.xml')) : ''; }
    if (kind === 'pptx') {
      const f = await unzip(bytes, (n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
      return [...f.keys()].sort((a, b) => num(a) - num(b)).map((n, i) => `--- Slide ${i + 1} ---\n${paragraphs(f.get(n))}`).join('\n\n');
    }
    const f = await unzip(bytes, (n) => /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/.test(n));
    const shared = f.get('xl/sharedStrings.xml') ? tags(f.get('xl/sharedStrings.xml'), 'si').map((s) => tags(s, 't').map((t) => t.textContent).join('')) : [];
    const names = f.get('xl/workbook.xml') ? tags(f.get('xl/workbook.xml'), 'sheet').map((s) => s.getAttribute('name')) : [];
    const col = (r) => { let n = 0; for (const ch of /^[A-Z]+/.exec(r || 'A')[0]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    return [...f.keys()].filter((n) => /worksheets/.test(n)).sort((a, b) => num(a) - num(b)).map((n, i) => `--- Sheet ${names[i] || i + 1} ---\n` + tags(f.get(n), 'row').map((row) => {
      const cells = [];
      for (const c of tags(row, 'c')) {
        const val = (tags(c, 'v')[0] || {}).textContent || '';
        cells[col(c.getAttribute('r'))] = c.getAttribute('t') === 's' ? shared[Number(val)] || '' : c.getAttribute('t') === 'inlineStr' ? tags(c, 't').map((t) => t.textContent).join('') : val;
      }
      return Array.from(cells, (x) => (x === undefined ? '' : x)).join('\t');
    }).join('\n')).join('\n\n');
  }

  // ---------------------------------------------------------------- entry points
  async function textOf(name, bytes) {
    const kind = ext(name);
    if (kind === 'pdf') return pdfText(bytes);
    if (DOC.has(kind)) { const t = await officeText(bytes, kind); if (!t.trim()) throw new Error(`${name} tidak berisi teks.`); return t; }
    if (bytes.subarray(0, 2) && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes.subarray(0, 8000).includes(0)) throw new Error(`${name} adalah file biner (${ext(name) || 'tanpa ekstensi'}), bukan teks.`);
    return new TextDecoder().decode(bytes);
  }
  const ofFile = async (file) => textOf(file.name, new Uint8Array(await file.arrayBuffer()));
  /** A file on this computer: documents are converted, everything else is the plain text reader. */
  const readPath = async (p) => {
    if (/\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i.test(p)) throw new Error('Ini file gambar, bukan teks. Lihat isinya dengan <pz_studio action="look" path="' + p + '">pertanyaan</pz_studio>.');
    return isDocument(p) ? textOf(String(p).split(/[\\/]/).pop(), await D.readBytes(p)) : D.readFile(p);
  };
  window.pzDocs = { isDocument, textOf, ofFile, readPath };
})();
