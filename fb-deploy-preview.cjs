'use strict';
const fs = require('fs');
const path = require('path');
const BASE = 'https://forge.sbmedia.my.id';
const REF = 'cms-sbmedia-live';
const SRC = '/home/hatch/workspace/cms-sbmedia/forgebase-live';
const PREVIEW = '/tmp/fb-panel-preview';
(async () => {
  const pw = fs.readFileSync('/tmp/fb-pub-pw.txt', 'utf8').trim();
  // /auth/login (build baru) dulu, jatuh ke /auth/admin/login (build lama) bila 404.
  let lr = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'cms-public2@forgebase.local', password: pw }) });
  if (lr.status === 404) lr = await fetch(BASE + '/auth/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'cms-public2@forgebase.local', password: pw }) });
  const tok = (await lr.json()).token;
  const H = { Authorization: 'Bearer ' + tok };
  // 1. create public bucket "panel"
  let r = await fetch(`${BASE}/storage/v1/${REF}/buckets`, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ name: 'panel', public: true }) });
  console.log('create bucket panel:', r.status, (await r.text()).slice(0, 120));
  // 2. prepare flattened copy: storage upload keeps only the basename,
  //    so assets/name-covers/*.webp must be referenced by basename.
  fs.rmSync(PREVIEW, { recursive: true, force: true });
  fs.mkdirSync(PREVIEW, { recursive: true });
  for (const f of ['index.html', 'style.css']) fs.copyFileSync(path.join(SRC, f), path.join(PREVIEW, f));
  let appJs = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  const before = (appJs.match(/assets\/name-covers\//g) || []).length;
  appJs = appJs.replaceAll('assets/name-covers/', '');
  fs.writeFileSync(path.join(PREVIEW, 'app.js'), appJs);
  console.log('rewrote asset refs in app.js:', before);
  for (const f of fs.readdirSync(path.join(SRC, 'assets', 'name-covers'))) {
    fs.copyFileSync(path.join(SRC, 'assets', 'name-covers', f), path.join(PREVIEW, f));
  }
  const files = fs.readdirSync(PREVIEW);
  console.log('files to upload:', files.length, files.join(', '));
  // 3. upload each file (multipart field "file")
  for (const f of files) {
    const buf = fs.readFileSync(path.join(PREVIEW, f));
    const mime = f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.webp') ? 'image/webp' : 'application/octet-stream';
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: mime }), f);
    const up = await fetch(`${BASE}/storage/v1/${REF}/buckets/panel/upload`, { method: 'POST', headers: H, body: fd });
    const d = await up.json().catch(() => ({}));
    console.log('upload', f, '->', up.status, d.path || JSON.stringify(d).slice(0, 120));
    if (!up.ok) throw new Error('upload failed: ' + f);
  }
  // 4. verify
  const base = `${BASE}/storage/v1/${REF}/buckets/panel/`;
  for (const f of ['index.html', 'app.js', 'style.css', 'vip-1.webp']) {
    const g = await fetch(base + f);
    console.log('GET', f, '->', g.status, 'content-type:', g.headers.get('content-type'), 'len:', g.headers.get('content-length'));
  }
  const idx = await (await fetch(base + 'index.html')).text();
  console.log('index.html mentions SB Media CMS:', idx.includes('SB Media'));
  console.log('PREVIEW URL:', base + 'index.html');
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
