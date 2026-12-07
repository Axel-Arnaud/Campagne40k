#!/usr/bin/env node
/**
 * build.mjs — deterministic assembly of the FLAME BEARERS — HIVE MIND PWA.
 * No network, no clock, no dependencies. Two consecutive builds are byte-identical.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function cspHash(text) {
  return createHash('sha256').update(text, 'utf8').digest('base64');
}

function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/* ---------- minimal PNG encoder (solid background + deterministic glyph) ---------- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

// 16x16 bitmap for a blocky "F" (no font assets, no external logo).
const GLYPH = [
  '0000001110000000',
  '0000001110000000',
  '0000001110000000',
  '0000011110000000',
  '0000010110000000',
  '0000010110000000',
  '0000100110000000',
  '0000100010000000',
  '0010000010000000',
  '0010000010000000',
  '0100000010000000',
  '0100000010000000',
  '1000000010000000',
  '1000000010000000',
  '0000000000000000',
  '0000000000000000'
];

function png(size) {
  const scale = Math.floor(size / 16);
  const raw = Buffer.alloc(size * (1 + size * 4));
  let offset = 0;
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0;
    offset += 1;
    const gy = Math.floor(y / scale);
    for (let x = 0; x < size; x += 1) {
      const gx = Math.floor(x / scale);
      const on = gy < GLYPH.length && GLYPH[gy][gx] === '1';
      raw[offset] = on ? 0xf0 : 0x0b;
      raw[offset + 1] = on ? 0xb4 : 0x0f;
      raw[offset + 2] = on ? 0x29 : 0x14;
      raw[offset + 3] = 0xff;
      offset += 4;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ---------- files ---------- */

async function main() {
  const read = (p) => readFile(path.join(ROOT, p), 'utf8').then((s) => s.replace(/\r\n/g, '\n').replace(/\uFEFF/g, ''));

  const [template, styles, engine, terrain, ai, campaign, app, rulesRaw, overridesRaw] = await Promise.all([
    read('src/template.html'),
    read('src/styles.css'),
    read('src/engine.js'),
    read('src/terrain.js'),
    read('src/ai.js'),
    read('src/campaign.js'),
    read('src/app.js'),
    read('data/rules.json'),
    read('data/overrides.json')
  ]);

  const rules = JSON.parse(rulesRaw);
  const overrides = JSON.parse(overridesRaw);
  const appCode = `${engine}\n${terrain}\n${ai}\n${campaign}\n${app}`;

  if (overrides.sourceHash !== rules.meta.hashSha256) {
    throw new Error(`overrides.sourceHash (${overrides.sourceHash}) != rules.meta.hashSha256 (${rules.meta.hashSha256})`);
  }
  if (overrides.sourceVersion !== rules.meta.sourceVersion) {
    throw new Error('overrides.sourceVersion != rules.meta.sourceVersion');
  }
  if (!/^[0-9a-f]{64}$/.test(rules.meta.hashSha256)) throw new Error('hashSha256 invalide');

  ['__STYLES__', '__BOOT__', '__APP__', '__CSP__'].forEach((token) => {
    if (!template.includes(token)) throw new Error(`Jeton absent du template: ${token}`);
  });

  const boot = `window.__BOOT__ = ${safeJson({ rules, overrides })};`;
  let html = template
    .replace('__STYLES__', styles)
    .replace('__BOOT__', boot)
    .replace('__APP__', appCode);

  const hashes = [cspHash(styles), cspHash(boot), cspHash(appCode)];
  const csp = [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "img-src 'self' data:",
    `style-src 'sha256-${hashes[0]}'`,
    `script-src 'self' ${hashes.slice(1).map((h) => `'sha256-${h}'`).join(' ')}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "connect-src 'self'"
  ].join('; ');
  html = html.replace('__CSP__', csp);

  const version = rules.meta.hashSha256.slice(0, 12);
  const manifest = {
    name: 'FLAME BEARERS — HIVE MIND',
    short_name: 'FFHM',
    description: 'Compagnon de campagne solo Warhammer 40K : Flame Bearers contre la Hive Mind tyranide.',
    start_url: './',
    scope: './',
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#0b0f14',
    theme_color: '#0b0f14',
    lang: 'fr',
    categories: ['games', 'utilities'],
    icons: [
      { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ]
  };

  const sw = `/* Generated by tools/build.mjs — do not edit by hand. */
const CACHE = 'ffh-mind-${version}';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './data/rules.json',
  './data/overrides.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('ffh-mind-') && key !== CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

function refreshCache(request, response) {
  if (response && response.ok) {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then((response) => refreshCache(request, response))
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  if (url.pathname.endsWith('/data/rules.json') || url.pathname.endsWith('/data/overrides.json')) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => refreshCache(request, response))
        .catch(() => caches.match(request))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((hit) => hit || fetch(request).then((response) => refreshCache(request, response)))
  );
});
`;

  await Promise.all([
    writeFile(path.join(ROOT, 'index.html'), html, 'utf8'),
    writeFile(path.join(ROOT, 'manifest.webmanifest'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8'),
    writeFile(path.join(ROOT, 'sw.js'), sw, 'utf8')
  ]);
  await Promise.all([
    mkdir(path.join(ROOT, 'icons'), { recursive: true }),
    writeFile(path.join(ROOT, 'icons/icon-192.png'), png(192), 'binary'),
    writeFile(path.join(ROOT, 'icons/icon-512.png'), png(512), 'binary')
  ]);

  console.log(`build OK — snapshot ${rules.meta.sourceVersion}, version ${version}`);
  console.log(`index.html: ${Buffer.byteLength(html)} octets, CSP: ${hashes.length} hashes`);
}

main().catch((err) => {
  console.error(`build: ${err.stack || err}`);
  process.exitCode = 1;
});
