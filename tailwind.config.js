/**
 * Конфиг для расширения «Tailwind CSS IntelliSense» в VS Code (автодополнение классов).
 * В рантайме приложение использует Tailwind Play CDN, а тот же конфиг задан inline в index.html.
 * Если захотите собрать production-CSS: npx tailwindcss -i ./css/input.css -o ./css/tailwind.css --minify
 */
module.exports = {
  content: ['./index.html', './js/**/*.js'],
  theme: {
    extend: {
      colors: {
        accent: 'rgb(var(--nf-accent) / <alpha-value>)',
        accent2: 'rgb(var(--nf-accent2) / <alpha-value>)',
        ink: 'rgb(var(--nf-ink) / <alpha-value>)',
        muted: 'rgb(var(--nf-muted) / <alpha-value>)',
        base: 'rgb(var(--nf-bg0) / <alpha-value>)',
        surface: 'rgb(var(--nf-bg1) / <alpha-value>)',
        raised: 'rgb(var(--nf-bg2) / <alpha-value>)',
        good: 'rgb(var(--nf-good) / <alpha-value>)',
        warn: 'rgb(var(--nf-warn) / <alpha-value>)',
        bad: 'rgb(var(--nf-bad) / <alpha-value>)'
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['Unbounded', 'Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace']
      }
    }
  }
};
