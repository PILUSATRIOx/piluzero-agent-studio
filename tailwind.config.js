/** Mirrors the inline `tailwind.config` from the original single-file app (CDN 3.4.17). */
module.exports = {
  content: ['./renderer/index.html', './renderer/desktop/**/*.js'],
  theme: {
    extend: {
      colors: {
        paper: 'rgb(var(--paper-rgb) / <alpha-value>)',
        surface: 'rgb(var(--surface-rgb) / <alpha-value>)',
        surfaceAlt: 'rgb(var(--surface-alt-rgb) / <alpha-value>)',
        ink: 'rgb(var(--ink-rgb) / <alpha-value>)',
        inkMuted: 'rgb(var(--ink-muted-rgb) / <alpha-value>)',
        rust: 'rgb(var(--rust-rgb) / <alpha-value>)',
        rustDark: 'rgb(var(--rust-dark-rgb) / <alpha-value>)',
        gold: 'rgb(var(--gold-rgb) / <alpha-value>)',
        borderCol: 'rgb(var(--border-rgb) / <alpha-value>)',
        neonEye: '#39FF14'
      },
      fontFamily: {
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
        sans: ['"Jost"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace']
      }
    }
  }
};
