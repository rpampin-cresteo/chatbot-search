import type { FastifyPluginAsync } from 'fastify';
import type { AppConfig } from '../lib/config';

interface LocalTestRouteOptions {
  config: AppConfig;
}

const isLoopbackIp = (ip: string): boolean => {
  if (!ip) {
    return false;
  }

  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
};

const buildHtml = (config: AppConfig): string => {
  const defaultLang = config.defaults.lang;
  const defaultTopK = config.defaults.topK;
  const maxTopK = config.defaults.maxTopK;

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '  <title>Local Search Test</title>',
    '  <style>',
    '    body { font-family: system-ui, sans-serif; margin: 2rem; background: #f5f5f5; }',
    '    main { max-width: 960px; margin: 0 auto; background: #fff; padding: 2rem; border-radius: 12px; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08); }',
    '    form { display: grid; gap: 1rem; margin-bottom: 2rem; }',
    '    label { font-weight: 600; color: #1f2937; }',
    '    input, select, button, textarea { font: inherit; padding: 0.6rem 0.75rem; border-radius: 8px; border: 1px solid #cbd5f5; box-sizing: border-box; }',
    '    button { background: #2563eb; color: #fff; border: none; cursor: pointer; transition: background 0.2s ease; }',
    '    button:hover { background: #1d4ed8; }',
    '    textarea { min-height: 360px; resize: vertical; background: #0f172a; color: #f8fafc; border: none; font-family: "SFMono-Regular", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace; width: 100%; display: block; }',
    '    .meta { display: flex; gap: 1rem; flex-wrap: wrap; font-size: 0.9rem; color: #4b5563; margin-top: -0.5rem; }',
    '  </style>',
    '</head>',
    '<body>',
    '  <main>',
    '    <h1>Local Search Test Page</h1>',
    '    <p>This page is served only on loopback addresses. Use it to experiment with the <code>/search</code> endpoint without crafting requests manually.</p>',
    '    <form id="search-form">',
    '      <div>',
    '        <label for="query">Query</label>',
    '        <input type="text" id="query" name="q" placeholder="Enter your search query" required />',
    '      </div>',
    '      <div class="meta">',
    `        <label for="lang">Language</label>`,
    '        <select id="lang" name="lang">',
    `          <option value="all"${defaultLang === 'all' ? ' selected' : ''}>All</option>`,
    `          <option value="en"${defaultLang === 'en' ? ' selected' : ''}>English</option>`,
    `          <option value="es"${defaultLang === 'es' ? ' selected' : ''}>Spanish</option>`,
    '        </select>',
    '        <label for="topK">Top K</label>',
    `        <input type="number" id="topK" name="topK" min="1" max="${maxTopK}" value="${defaultTopK}" />`,
    '        <label for="filter">Filter</label>',
    '        <input type="text" id="filter" name="filter" placeholder="Optional OData filter" />',
    '      </div>',
    '      <button type="submit">Search</button>',
    '    </form>',
    '    <textarea id="output" readonly placeholder="Results will appear here..."></textarea>',
    '  </main>',
    '  <script>',
    '    const form = document.getElementById("search-form");',
    '    const output = document.getElementById("output");',
    '    form.addEventListener("submit", async (event) => {',
    '      event.preventDefault();',
    '      const formData = new FormData(form);',
    '      const params = new URLSearchParams();',
    '      for (const [key, value] of formData.entries()) {',
    '        if (value) {',
    '          params.append(key, value.toString());',
    '        }',
    '      }',
    '      output.value = "Loading...";',
    '      try {',
    '        const response = await fetch("/search?" + params.toString(), { headers: { Accept: "application/json" } });',
    '        const text = await response.text();',
    '        let formatted = text;',
    '        try {',
    '          formatted = JSON.stringify(JSON.parse(text), null, 2);',
    '        } catch (err) {',
    '          // keep plain text',
    '        }',
    '        output.value = formatted;',
    '      } catch (error) {',
    '        const message = error && error.message ? error.message : String(error);',
    '        output.value = "Request failed: " + message;',
    '      }',
    '    });',
    '  </script>',
    '</body>',
    '</html>'
  ].join('\n');
};

const localTestRoutes: FastifyPluginAsync<LocalTestRouteOptions> = async (fastify, options) => {
  const { config } = options;

  fastify.get('/local-test', async (request, reply) => {
    if (!isLoopbackIp(request.ip)) {
      return reply.status(403).send({ error: 'Local test page is only available on loopback addresses.' });
    }

    return reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .send(buildHtml(config));
  });
};

export default localTestRoutes;
