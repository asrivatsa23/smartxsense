"""OpenAPI 3.0.3 JSON schema and interactive Swagger-style HTML explorer routes."""

from __future__ import annotations

from flask import Response, jsonify, request

from ...services.openapi_spec import build_openapi_spec
from . import docs_bp


@docs_bp.get("/api/openapi.json")
@docs_bp.get("/api/v1/openapi.json")
def openapi_schema():
    """Return the OpenAPI 3.0.3 specification JSON."""
    base_url = request.host_url.rstrip("/")
    return jsonify(build_openapi_spec(server_url=base_url)), 200


_DOCS_HTML = """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SmartXSense API Docs (OpenAPI 3.0.3)</title>
  <style>
    :root { --bg: #0f172a; --card: #1e293b; --border: #334155; --text: #f1f5f9; --muted: #94a3b8; --accent: #0ea5e9; --ok: #10b981; --warn: #f59e0b; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    header { padding: 24px 28px; border-bottom: 1px solid var(--border); background: #0b1120; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    h1 { margin: 0; font-size: 22px; }
    .sub { color: var(--muted); font-size: 13px; margin-top: 4px; }
    .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; border: 1px solid var(--border); color: var(--accent); text-decoration: none; }
    main { max-width: 1100px; margin: 24px auto; padding: 0 20px 48px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; margin-bottom: 12px; overflow: hidden; }
    .ep-head { padding: 12px 16px; display: flex; align-items: center; gap: 12px; cursor: pointer; flex-wrap: wrap; }
    .method { font-weight: 800; font-size: 11px; padding: 3px 8px; border-radius: 6px; min-width: 62px; text-align: center; text-transform: uppercase; }
    .GET { background: rgba(14,165,233,.18); color: #38bdf8; }
    .POST { background: rgba(16,185,129,.18); color: #34d399; }
    .DELETE { background: rgba(239,68,68,.18); color: #f87171; }
    .path { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; font-weight: 700; }
    .summary { color: var(--muted); font-size: 13px; flex: 1; }
    .tag { font-size: 11px; color: var(--warn); background: rgba(245,158,11,.12); padding: 2px 8px; border-radius: 999px; }
    .ep-body { padding: 12px 16px; border-top: 1px solid var(--border); display: none; background: #0f172a; font-size: 13px; }
    .ep-body.open { display: block; }
    button { background: var(--accent); color: #fff; border: none; border-radius: 6px; padding: 6px 12px; font-weight: 700; cursor: pointer; font-size: 12px; }
    pre { background: #020617; border: 1px solid var(--border); padding: 10px; border-radius: 8px; overflow: auto; max-height: 260px; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1 id="api-title">SmartXSense API Reference</h1>
      <div class="sub" id="api-desc">Loading OpenAPI 3.0.3 schema...</div>
    </div>
    <div style="display:flex;gap:8px;align-items:center;">
      <a class="pill" href="/api/openapi.json" target="_blank" rel="noopener">OpenAPI JSON</a>
      <span class="pill" id="api-ver">OpenAPI 3.0.3</span>
    </div>
  </header>
  <main id="endpoints">Loading endpoints...</main>
  <script>
    fetch('/api/openapi.json').then(r => r.json()).then(spec => {
      document.getElementById('api-title').textContent = spec.info.title + ' v' + spec.info.version;
      document.getElementById('api-desc').textContent = spec.info.description;
      const root = document.getElementById('endpoints');
      root.innerHTML = '';
      Object.entries(spec.paths || {}).forEach(([path, methods]) => {
        Object.entries(methods).forEach(([method, op]) => {
          const card = document.createElement('div');
          card.className = 'card';
          const up = method.toUpperCase();
          card.innerHTML = `
            <div class="ep-head">
              <span class="method ${up}">${up}</span>
              <span class="path">${path}</span>
              <span class="summary">${op.summary || ''}</span>
              <span class="tag">${(op.tags || ['API'])[0]}</span>
            </div>
            <div class="ep-body">
              <div style="margin-bottom:8px;color:#94a3b8;">Operation details &amp; live test:</div>
              <pre>${JSON.stringify(op, null, 2)}</pre>
              ${up === 'GET' && !path.includes('{') ? `<button type="button" data-path="${path}">Try GET ${path}</button><pre class="live-out" style="display:none;margin-top:8px;"></pre>` : ''}
            </div>
          `;
          card.querySelector('.ep-head').addEventListener('click', () => {
            card.querySelector('.ep-body').classList.toggle('open');
          });
          const tryBtn = card.querySelector('button[data-path]');
          if (tryBtn) {
            tryBtn.addEventListener('click', async () => {
              const out = card.querySelector('.live-out');
              out.style.display = 'block';
              out.textContent = 'Requesting...';
              try {
                const res = await fetch(path);
                const text = await res.text();
                out.textContent = res.status + ' ' + res.statusText + '\\n' + text.slice(0, 4000);
              } catch (err) {
                out.textContent = 'Error: ' + err.message;
              }
            });
          }
          root.appendChild(card);
        });
      });
    });
  </script>
</body>
</html>"""


@docs_bp.get("/api/docs")
@docs_bp.get("/api/docs/")
def swagger_ui_docs():
    """Serve interactive OpenAPI/Swagger explorer UI."""
    return Response(_DOCS_HTML, mimetype="text/html", status=200)
