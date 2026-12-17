// Standalone export: bake a parsed run (topology + events with actions + the
// raw log lines) into a single self-contained HTML file. Opened from disk or
// served as a static artifact (e.g. straight off a Prow artifacts page), it
// runs the same UI with an embedded player -- no Node server needed.
//
// The bundle (ui/dist) must be built first: `npm run build` in ui/.

import fs from 'node:fs';
import path from 'node:path';

const MIME = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
};

export function buildStandalone({ topology, journal, logLines, logName, distDir }) {
  let html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');

  // Inline the JS bundle.
  html = html.replace(/<script[^>]*src="(\/?assets\/[^"]+)"[^>]*>\s*<\/script>/g, (_m, src) => {
    const js = fs.readFileSync(path.join(distDir, src.replace(/^\//, '')), 'utf8');
    return `<script type="module">\n${js.replace(/<\/script>/g, '<\\/script>')}\n</script>`;
  });

  // Inline the CSS, turning font/asset urls into data URIs so the file works
  // from file:// or any static host.
  html = html.replace(/<link[^>]*rel="stylesheet"[^>]*href="(\/?assets\/[^"]+)"[^>]*>/g, (_m, href) => {
    let css = fs.readFileSync(path.join(distDir, href.replace(/^\//, '')), 'utf8');
    css = css.replace(/url\((['"]?)(\/?assets\/[^)'"]+)\1\)/g, (__m, _q, p) => {
      const ext = path.extname(p).toLowerCase();
      const data = fs.readFileSync(path.join(distDir, p.replace(/^\//, '')));
      return `url(data:${MIME[ext] ?? 'application/octet-stream'};base64,${data.toString('base64')})`;
    });
    return `<style>\n${css}\n</style>`;
  });

  // Modulepreload hints are useless in a single file.
  html = html.replace(/<link[^>]*rel="modulepreload"[^>]*>/g, '');

  const embed = { topology, journal, logLines, logName, count: journal.length };
  const embedJson = JSON.stringify(embed).replace(/</g, '\\u003c');
  html = html.replace('<head>', `<head>\n<script>window.__EGA_EMBED__=${embedJson};</script>`);

  return html;
}
