'use strict';
/**
 * Relay siaran TV http:// untuk halaman https.
 *
 * Browser memblokir "mixed content": halaman https:// tidak boleh memuat video/HLS dari http://.
 * Server SoundWave (yang sudah https) mengambil siaran itu lalu meneruskannya ke browser lewat
 *   GET /api/tv/relay?u=<alamat siaran>
 * Untuk HLS (.m3u8) daftar putarnya ditulis ulang sehingga potongan video (segmen), kunci, dan sub-daftar
 * juga lewat relay yang sama.
 *
 * Pengaman:
 *  - hanya untuk pengguna yang sudah login (rute memakai requireAuth);
 *  - hanya http/https ke alamat PUBLIK (jaringan lokal/loopback/metadata cloud ditolak, termasuk setelah redirect);
 *  - hanya isi video/audio/HLS (HTML, JSON, skrip, dst ditolak) agar tidak dipakai sebagai proxy umum;
 *  - daftar putar maksimal 2 MB, jumlah koneksi bersamaan dibatasi (TV_RELAY_MAX, default 40);
 *  - dimatikan dengan TV_RELAY=0.
 * Ini hanya meneruskan siaran yang memang bisa dibuka siapa pun (tanpa DRM/berbayar); tidak membuka sumber baru.
 */
const dns = require('dns').promises;
const cfg = require('./config');
const net = require('net');
const { Readable } = require('stream');

const ENABLED = String(process.env.TV_RELAY ?? '1') !== '0';
const MAX_ACTIVE = Number(process.env.TV_RELAY_MAX || 40);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 SoundWave/1.0';
const MANIFEST_MAX = 2 * 1024 * 1024;
const HEADER_TIMEOUT = 15000;

class RelayError extends Error {
  constructor(message, status = 400, code = 'RELAY') { super(message); this.status = status; this.code = code; }
}

function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || (v.startsWith('::ffff:') && isPrivate(v.slice(7)));
}

async function guard(u) {
  let url;
  try { url = new URL(u); } catch { throw new RelayError('Alamat siaran tidak valid.', 400); }
  if (!/^https?:$/.test(url.protocol)) throw new RelayError('Alamat siaran harus http:// atau https://', 400);
  if (url.username || url.password) throw new RelayError('Alamat siaran tidak boleh memuat nama pengguna/kata sandi.', 400);
  if (process.env.TV_ALLOW_PRIVATE === '1') return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  try { addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address); } catch { throw new RelayError('Alamat siaran tidak ditemukan.', 502, 'RELAY_DNS'); }
  if (!addrs.length || addrs.some(isPrivate)) throw new RelayError('Alamat siaran ke jaringan lokal/privat tidak diizinkan.', 400, 'RELAY_BLOCKED');
  return url;
}

const relayPrefix = cfg.BASE_PATH ? `${cfg.BASE_PATH}/api/tv/relay` : '/api/tv/relay';
const relayUrl = (abs, token) => `${relayPrefix}?u=${encodeURIComponent(abs)}${token ? `&t=${encodeURIComponent(token)}` : ''}`;

/** Tulis ulang isi .m3u8: setiap alamat (baris biasa & atribut URI="...") dijadikan alamat relay. */
function rewriteManifest(text, base, token) {
  const abs = (ref) => { try { return new URL(ref, base).href; } catch { return null; } };
  return text.split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      return line.replace(/URI="([^"]*)"/gi, (m, ref) => { const a = ref && abs(ref); return a && /^https?:/i.test(a) ? `URI="${relayUrl(a, token)}"` : m; });
    }
    const a = abs(t);
    return a && /^https?:/i.test(a) ? relayUrl(a, token) : line;
  }).join('\n');
}

const MEDIA_TYPE = /^(video|audio)\/|^application\/(octet-stream|vnd\.apple\.mpegurl|x-mpegurl|mpegurl|mp2t|mp4|x-mpeg|ogg)|^binary\/octet-stream|^image\/(jpeg|png|gif|webp)|^$/i;
const MANIFEST_TYPE = /mpegurl|m3u8|^text\/plain/i;

let active = 0;

/** Ambil `target` dengan redirect manual (setiap lompatan dicek ulang), batas waktu menunggu header. */
async function open(target, req, ac) {
  let url = target;
  for (let hop = 0; hop < 5; hop++) {
    const u = await guard(url);
    const headers = { 'User-Agent': UA, Accept: '*/*' };
    if (req.headers.range) headers.Range = String(req.headers.range).slice(0, 80);
    const timer = setTimeout(() => ac.abort(), HEADER_TIMEOUT);
    let up;
    try {
      up = await fetch(u, { headers, redirect: 'manual', signal: ac.signal });
    } catch {
      throw new RelayError('Server siaran tidak merespons.', 502, 'RELAY_UNREACHABLE');
    } finally { clearTimeout(timer); }
    if (up.status >= 300 && up.status < 400 && up.headers.get('location')) {
      try { up.body?.cancel(); } catch { /* abaikan */ }
      url = new URL(up.headers.get('location'), u).href;
      continue;
    }
    return { up, url: u.href };
  }
  throw new RelayError('Terlalu banyak pengalihan.', 502, 'RELAY_REDIRECT');
}

async function readLimited(up, max) {
  const reader = up.body.getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { reader.cancel().catch(() => {}); throw new RelayError('Daftar putar terlalu besar.', 502, 'RELAY_BIG'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function relay(req, res) {
  if (!ENABLED) throw new RelayError('Relay TV dimatikan oleh admin server.', 404, 'RELAY_OFF');
  const target = String(req.query.u || '');
  if (!target || target.length > 2000) throw new RelayError('Alamat siaran kosong.', 400);
  if (active >= MAX_ACTIVE) throw new RelayError('Server sedang sibuk meneruskan siaran. Coba lagi sebentar.', 503, 'RELAY_BUSY');
  const token = typeof req.query.t === 'string' ? req.query.t : '';

  const ac = new AbortController();
  active++;
  let released = false;
  const release = () => { if (!released) { released = true; active = Math.max(0, active - 1); } };
  res.on('close', () => { release(); ac.abort(); });
  try {
    const { up, url } = await open(target, req, ac);
    if (!up.ok && up.status !== 206) {
      try { up.body?.cancel(); } catch { /* abaikan */ }
      throw new RelayError(`Server siaran membalas ${up.status}.`, 502, 'RELAY_UPSTREAM');
    }
    const type = (up.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const looksManifest = MANIFEST_TYPE.test(type) || /\.m3u8(\?|$)/i.test(new URL(url).pathname + new URL(url).search);
    if (looksManifest && !/^(video|audio)\//.test(type)) {
      const text = await readLimited(up, MANIFEST_MAX);
      if (/^\s*#EXTM3U/.test(text)) {
        res.status(200);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return void res.end(rewriteManifest(text, url, token));
      }
      throw new RelayError('Isi siaran bukan daftar putar HLS.', 415, 'RELAY_TYPE');
    }
    if (!MEDIA_TYPE.test(type)) {
      try { up.body?.cancel(); } catch { /* abaikan */ }
      throw new RelayError('Jenis isi tidak didukung relay (hanya video/audio).', 415, 'RELAY_TYPE');
    }
    if (!up.body) throw new RelayError('Siaran kosong.', 502, 'RELAY_EMPTY');
    res.status(up.status);
    res.setHeader('Content-Type', type || 'video/mp2t');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    for (const h of ['content-length', 'content-range', 'accept-ranges']) { const v = up.headers.get(h); if (v) res.setHeader(h, v); }
    const body = Readable.fromWeb(up.body);
    body.on('error', () => res.destroy());
    body.pipe(res);
  } catch (e) {
    release();
    throw e;
  }
}

module.exports = { relay, rewriteManifest, isPrivate, guard, RelayError, ENABLED };
