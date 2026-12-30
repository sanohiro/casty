import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';

export async function monacoServer(vs) {
  assert.ok(vs, 'Pass the local min/vs directory');
  await readFile(join(vs, 'loader.js'));
  return createServer(async ({ url }, res) => {
    if (url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end('<style>body{margin:0}</style><div id="root" style="width:780px;height:540px"></div><script src="/vs/loader.js"></script>');
    }
    if (!/^\/vs\/[a-z0-9_./-]+$/i.test(url) || url.includes('..')) return res.writeHead(404).end();
    try {
      const data = await readFile(join(vs, url.slice(4)));
      res.setHeader('Content-Type', url.endsWith('.css') ? 'text/css' : url.endsWith('.ttf') ? 'font/ttf' : 'text/javascript');
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
}

export async function openEditor(evaluate) {
  const source = 'const settings = { color: 1, width: 2, label: 3 };\nsettings';
  await evaluate(`new Promise(resolve => {
    require.config({ paths: { vs: location.origin + '/vs' } });
    require(['vs/editor/editor.main'], () => {
      window.ed = monaco.editor.create(document.getElementById('root'), {
        value: ${JSON.stringify(source)}, language: 'javascript', fontSize: 18,
        minimap: { enabled: false }
      });
      ed.setPosition({ lineNumber: 2, column: 9 });
      ed.focus();
      resolve(true);
    });
  })`);
  return source;
}
