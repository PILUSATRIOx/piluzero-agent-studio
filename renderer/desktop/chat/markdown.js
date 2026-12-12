/**
 * Markdown of replies: marked (CommonMark + GitHub tables, task lists, nested lists) cleaned by DOMPurify. The web
 * version's hand-written expressions lost nested lists, numbered lists with code in between, h4-h6, rules, and tables
 * with formatting. Raw HTML in a reply is shown as text; only a few harmless inline tags are kept.
 *
 * The frame around a code block (data-code-store / data-preview-code / data-copy-code / data-run-js-code) is the one the
 * page's click handlers use.
 */
(function () {
  'use strict';
  if (!window.marked || !window.DOMPurify || typeof renderMarkdown !== 'function') return;
  const KEEP = /^<\/?(?:br|sub|sup|kbd|mark|u|s|b|i|em|strong|small)\s*\/?>$/i;
  const PREVIEW = new Set(['html', 'htm', 'svg', 'xml', 'mermaid', 'mmd', 'jsx', 'tsx', 'react']);
  let key = 'm';
  let count = 0;

  function codeFrame(code, info) {
    const lang = (/^[A-Za-z0-9_+#.-]+/.exec(String(info || '').trim()) || ['text'])[0].toLowerCase();
    const id = `${escapeHtml(key)}_cb_${count++}`;
    const run = state.tools.codeRun && (lang === 'js' || lang === 'javascript');
    const preview = PREVIEW.has(lang) || (/^(?:js|javascript|ts|typescript)$/.test(lang) && window.pzArtifactParse && /^(?:jsx|tsx)$/.test(window.pzArtifactParse.guess(lang.slice(0, 1) + 's', '', code)));
    return `
      <div class="my-3 border border-ink bg-[#1B130C] text-[#F4ECE0] shadow-[3px_3px_0_#C4B296]">
        <div class="pz-code-head flex items-center justify-between px-3 py-1.5 bg-[#2A1F15] border-b border-[#463627] font-mono text-[10px] uppercase tracking-widest">
          <span class="pz-code-lang text-[#D49B2A]">${escapeHtml(lang)}</span>
          <div class="pz-code-actions flex items-center gap-1.5">
            ${run ? `<button data-run-js-code="${id}" class="px-2 py-0.5 bg-[#D49B2A] text-[#1B130C] font-semibold hover:opacity-90 transition-opacity">Run JS</button>` : ''}
            ${preview ? `<button data-preview-code="${id}" class="px-2 py-0.5 bg-[#B04125] text-[#FAF5EC] hover:bg-[#8C311A] transition-colors">Preview Artifact</button>` : ''}
            <button data-copy-code="${id}" class="px-2 py-0.5 border border-[#5E4E3E] text-[#F4ECE0] hover:border-[#F4ECE0] transition-colors">Copy</button>
          </div>
        </div>
        <pre class="p-3.5 overflow-x-auto font-mono text-xs leading-relaxed m-0"><code data-code-store="${id}">${escapeHtml(code)}</code></pre>
        <div data-run-out="${id}" class="hidden px-3.5 py-2 border-t border-[#463627] bg-[#140E09] font-mono text-[11px] text-[#39FF14] whitespace-pre-wrap"></div>
      </div>`;
  }

  const md = new window.marked.Marked({
    gfm: true,
    breaks: true,
    renderer: {
      code(t) { return codeFrame(t.text, t.lang); },
      html(t) { const s = t.raw != null ? t.raw : t.text; return KEEP.test(s.trim()) ? s : escapeHtml(s).replace(/\n/g, '<br/>'); },
      link(t) {
        const inner = this.parser.parseInline(t.tokens);
        return /^(?:https?:|mailto:)/i.test(t.href) ? `<a href="${escapeHtml(t.href)}" target="_blank" rel="noopener noreferrer"${t.title ? ` title="${escapeHtml(t.title)}"` : ''}>${inner}</a>` : `${inner} <code>${escapeHtml(t.href)}</code>`;
      },
      // Pictures from the internet are not loaded by themselves (a reply could report back who read it): a link.
      image(t) { return /^data:image\/(?:png|jpe?g|gif|webp);/i.test(t.href) ? `<img src="${escapeHtml(t.href)}" alt="${escapeHtml(t.text)}" style="max-width:100%"/>` : /^https?:/i.test(t.href) ? `<a href="${escapeHtml(t.href)}" target="_blank" rel="noopener noreferrer">[gambar] ${escapeHtml(t.text || t.href)}</a>` : escapeHtml(t.raw); },
      checkbox(t) { return `<span class="pz-check${t.checked ? ' is-on' : ''}" aria-label="${t.checked ? 'selesai' : 'belum'}"></span> `; },
      table(t) {
        const row = (cells, tag) => `<tr>${cells.map((c, i) => `<${tag}${t.align[i] ? ` style="text-align:${t.align[i]}"` : ''}>${this.parser.parseInline(c.tokens)}</${tag}>`).join('')}</tr>`;
        return `<div class="pz-table"><table><thead>${row(t.header, 'th')}</thead><tbody>${t.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>`;
      }
    }
  });
  window.renderMarkdown = function renderMarkdown(text, msgId) {
    if (!text) return '';
    key = msgId || 'm';
    count = 0;
    let html;
    try { html = md.parse(String(text)); } catch (_) { return `<p>${escapeHtml(text).replace(/\n/g, '<br/>')}</p>`; }
    return window.DOMPurify.sanitize(html, { ADD_ATTR: ['target', 'data-code-store', 'data-preview-code', 'data-copy-code', 'data-run-js-code', 'data-run-out'], FORBID_TAGS: ['form', 'input', 'style', 'iframe'] });
  };
})();
