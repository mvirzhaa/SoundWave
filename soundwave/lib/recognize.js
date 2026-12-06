'use strict';
/**
 * Kenali lagu dari rekaman suara sekitar (seperti Shazam).
 *
 * Mengenali lagu secara umum butuh basis sidik jari audio jutaan lagu, jadi SoundWave memakai layanan pihak ketiga
 * lewat server (kunci API tidak pernah dikirim ke aplikasi/browser):
 *   - SongRec  : program open source (GPLv3, github.com/marin-m/SongRec) yang membuat sidik jari audio di server lalu
 *                menanyakannya ke basis data Shazam. Bawaan bila program `songrec` terpasang (SONGREC_PATH). Gratis, tanpa
 *                kunci, tetapi memakai akses Shazam yang TIDAK resmi (bisa berubah/diblokir sewaktu-waktu).
 *   - ACRCloud : ACRCLOUD_HOST, ACRCLOUD_ACCESS_KEY, ACRCLOUD_ACCESS_SECRET   (berbayar, resmi)
 *   - AudD     : AUDD_API_TOKEN                                               (berbayar, resmi)
 * Urutan otomatis: songrec → acrcloud → audd (atau paksa dengan RECOGNIZE_PROVIDER). Bila songrec gagal (layanan
 * tidak terjangkau/diblokir) dan kunci berbayar tersedia, server otomatis memakai yang berbayar sebagai cadangan.
 * Rekaman (±10 detik) hanya diproses di memori / file sementara yang langsung dihapus; SoundWave tidak menyimpannya.
 * Admin dapat mematikan fitur dari panel (pengaturan `recognize.enabled`) atau dengan RECOGNIZE=0.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const settings = require('./appsettings');

class RecognizeError extends Error {
  constructor(message, status = 400, code = 'RECOGNIZE') { super(message); this.status = status; this.code = code; }
}

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_SECONDS = 12;
const TIMEOUT = 25000;
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';

const SONGREC = process.env.SONGREC_PATH || 'songrec';
let songrecFound = null;
/** Program songrec terpasang? (dicek sekali) */
function hasSongrec() {
  if (songrecFound === null) {
    try { songrecFound = spawnSync(SONGREC, ['--version'], { timeout: 5000, stdio: 'ignore' }).status === 0; } catch { songrecFound = false; }
  }
  return songrecFound;
}
const hasAcr = () => Boolean(process.env.ACRCLOUD_HOST && process.env.ACRCLOUD_ACCESS_KEY && process.env.ACRCLOUD_ACCESS_SECRET);
const hasAudd = () => Boolean(process.env.AUDD_API_TOKEN);

/** Daftar penyedia yang siap dipakai, berurutan (yang pertama dicoba lebih dulu, sisanya cadangan). */
function providers() {
  const all = [];
  if (hasSongrec()) all.push('songrec');
  if (hasAcr()) all.push('acrcloud');
  if (hasAudd()) all.push('audd');
  const want = String(process.env.RECOGNIZE_PROVIDER || '').toLowerCase();
  return all.includes(want) ? [want, ...all.filter((p) => p !== want)] : all;
}
const provider = () => providers()[0] || null;
const enabled = () => String(process.env.RECOGNIZE ?? '1') !== '0' && settings.get('recognize.enabled', true) !== false;
const status = () => ({ aktif: enabled(), penyedia: provider(), cadangan: providers().slice(1), siap: enabled() && Boolean(provider()) });

/* ---------- Batas pemakaian (per akun + total harian) agar kuota layanan tidak habis ---------- */
const PER_USER = Number(process.env.RECOGNIZE_PER_USER || 8);       // per 5 menit
const DAILY_CAP = Number(process.env.RECOGNIZE_DAILY_CAP || 500);   // semua pengguna
const hits = new Map();
let day = { d: '', n: 0 };
function allow(userId) {
  const now = Date.now();
  const list = (hits.get(userId) || []).filter((t) => now - t < 5 * 60 * 1000);
  if (list.length >= PER_USER) throw new RecognizeError('Terlalu sering mengenali lagu. Coba lagi beberapa menit lagi.', 429, 'RECOGNIZE_RATE');
  const d = new Date().toISOString().slice(0, 10);
  if (day.d !== d) day = { d, n: 0 };
  if (day.n >= DAILY_CAP) throw new RecognizeError('Batas pengenalan lagu hari ini sudah tercapai. Coba lagi besok.', 429, 'RECOGNIZE_DAILY');
  list.push(now); hits.set(userId, list); day.n++;
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 5 * 60 * 1000)) hits.delete(k);
}

/** Ubah rekaman apa pun (m4a/webm/ogg/wav…) menjadi WAV mono 16 kHz maks. 12 detik. File sementara dihapus segera. */
async function toWav(buf) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sw-rec-'));
  const src = path.join(dir, 'in.bin');
  const dst = path.join(dir, 'out.wav');
  try {
    await fs.promises.writeFile(src, buf, { mode: 0o600 });
    await new Promise((resolve, reject) => {
      const p = spawn(FFMPEG, ['-v', 'error', '-y', '-i', src, '-vn', '-t', String(MAX_SECONDS), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', dst], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      p.stderr.on('data', (d) => { err += d; });
      const timer = setTimeout(() => p.kill('SIGKILL'), 15000);
      p.on('error', (e) => { clearTimeout(timer); reject(e.code === 'ENOENT' ? Object.assign(new Error('ffmpeg tidak ada'), { noFfmpeg: true }) : e); });
      p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(err.slice(0, 200) || `ffmpeg ${code}`)); });
    });
    const out = await fs.promises.readFile(dst);
    if (out.length < 16000 * 2 * 4) throw new RecognizeError('Rekaman terlalu pendek. Dekatkan HP ke sumber musik dan rekam minimal 5 detik.', 422, 'RECOGNIZE_SHORT');
    return { data: out, type: 'audio/wav', name: 'sample.wav' };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 200);
function shape(title, artist, album, via) {
  title = clean(title); artist = clean(artist);
  if (!title) return { found: false };
  return {
    found: true, title, artist, album: clean(album) || null, provider: via,
    // Teks yang dimasukkan ke kolom pencarian YouTube
    query: clean(artist ? `${artist} - ${title}` : title),
  };
}

async function viaAudd(sample) {
  const form = new FormData();
  form.append('api_token', process.env.AUDD_API_TOKEN);
  form.append('file', new Blob([sample.data], { type: sample.type }), sample.name);
  let res;
  try {
    res = await fetch(process.env.AUDD_API_URL || 'https://api.audd.io/', { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT) });
  } catch { throw new RecognizeError('Layanan pengenal lagu tidak merespons. Coba lagi.', 502, 'RECOGNIZE_UNREACHABLE'); }
  const j = await res.json().catch(() => null);
  if (!j) throw new RecognizeError('Balasan layanan pengenal lagu tidak dikenali.', 502, 'RECOGNIZE_BAD');
  if (j.status === 'error') {
    const c = j.error?.error_code;
    console.error('[recognize] AudD:', c, j.error?.error_message);
    if (c === 901 || c === 900 || c === 902) throw new RecognizeError('Kuota/token layanan pengenal lagu bermasalah. Hubungi admin.', 503, 'RECOGNIZE_QUOTA');
    throw new RecognizeError('Layanan pengenal lagu menolak rekaman ini.', 502, 'RECOGNIZE_UPSTREAM');
  }
  if (!j.result) return { found: false };
  return shape(j.result.title, j.result.artist, j.result.album, 'audd');
}

async function viaAcr(sample) {
  const host = String(process.env.ACRCLOUD_HOST).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const key = process.env.ACRCLOUD_ACCESS_KEY;
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha1', process.env.ACRCLOUD_ACCESS_SECRET).update(['POST', '/v1/identify', key, 'audio', '1', ts].join('\n')).digest('base64');
  const form = new FormData();
  form.append('access_key', key);
  form.append('data_type', 'audio');
  form.append('signature_version', '1');
  form.append('signature', sig);
  form.append('timestamp', ts);
  form.append('sample_bytes', String(sample.data.length));
  form.append('sample', new Blob([sample.data], { type: sample.type }), sample.name);
  let res;
  try {
    res = await fetch(process.env.ACRCLOUD_URL || `https://${host}/v1/identify`, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT) });
  } catch { throw new RecognizeError('Layanan pengenal lagu tidak merespons. Coba lagi.', 502, 'RECOGNIZE_UNREACHABLE'); }
  const j = await res.json().catch(() => null);
  if (!j?.status) throw new RecognizeError('Balasan layanan pengenal lagu tidak dikenali.', 502, 'RECOGNIZE_BAD');
  const code = j.status.code;
  if (code === 1001) return { found: false };
  if (code === 2004 || code === 2005) return { found: false };   // sidik jari tak bisa dibuat / audio terlalu pendek-sepi
  if (code !== 0) {
    console.error('[recognize] ACRCloud:', code, j.status.msg);
    if (code === 3001 || code === 3002 || code === 3003 || code === 3014) throw new RecognizeError('Kuota/kunci layanan pengenal lagu bermasalah. Hubungi admin.', 503, 'RECOGNIZE_QUOTA');
    throw new RecognizeError('Layanan pengenal lagu menolak rekaman ini.', 502, 'RECOGNIZE_UPSTREAM');
  }
  const m = j.metadata?.music?.[0];
  if (!m) return { found: false };
  return shape(m.title, (m.artists || []).map((a) => a.name).filter(Boolean).join(', '), m.album?.name, 'acrcloud');
}

/** SongRec (CLI): `songrec recognize --json file.wav` → JSON respons Shazam di stdout; galat/ tidak cocok → kode keluar ≠ 0 + pesan di stderr. */
async function viaSongrec(sample) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'sw-sr-'));
  const file = path.join(dir, 'sample.wav');
  try {
    await fs.promises.writeFile(file, sample.data, { mode: 0o600 });
    const { code, out, err } = await new Promise((resolve) => {
      const p = spawn(SONGREC, ['recognize', '--json', file], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: 'error' } });
      let o = ''; let e = '';
      p.stdout.on('data', (d) => { if (o.length < 2e6) o += d; });
      p.stderr.on('data', (d) => { if (e.length < 5e4) e += d; });
      const timer = setTimeout(() => p.kill('SIGKILL'), 30000);
      p.on('error', (x) => { clearTimeout(timer); resolve({ code: -1, out: '', err: String(x.message) }); });
      p.on('close', (c) => { clearTimeout(timer); resolve({ code: c, out: o, err: e }); });
    });
    if (code === 0 && out.trim()) {
      let j = null;
      try { j = JSON.parse(out.trim().split(/\r?\n/).pop()); } catch { /* bukan JSON */ }
      const t = j?.track;
      if (!t) return { found: false };
      const album = (t.sections || []).flatMap((x) => x.metadata || []).find((m) => /album/i.test(m.title || ''))?.text;
      return shape(t.title, t.subtitle, album, 'songrec');
    }
    if (/No match/i.test(err)) return { found: false };
    console.error('[recognize] songrec:', code, err.replace(/\s+/g, ' ').slice(0, 300));
    if (/rate-limited/i.test(err)) throw new RecognizeError('Layanan pengenal lagu sedang membatasi permintaan. Coba lagi nanti.', 503, 'RECOGNIZE_QUOTA');
    if (/unreachable/i.test(err)) throw new RecognizeError('Layanan pengenal lagu tidak terjangkau dari server (mungkin diblokir). Coba lagi.', 502, 'RECOGNIZE_UNREACHABLE');
    throw new RecognizeError('Layanan pengenal lagu menolak rekaman ini.', 502, 'RECOGNIZE_UPSTREAM');
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

const RUNNERS = { songrec: viaSongrec, acrcloud: viaAcr, audd: viaAudd };
const FALLBACK_ON = new Set(['RECOGNIZE_UNREACHABLE', 'RECOGNIZE_UPSTREAM', 'RECOGNIZE_QUOTA', 'RECOGNIZE_BAD']);

async function recognize(buf, userId) {
  if (!enabled()) throw new RecognizeError('Fitur kenali lagu dimatikan oleh admin.', 503, 'RECOGNIZE_OFF');
  const list = providers();
  if (!list.length) throw new RecognizeError('Fitur kenali lagu belum diaktifkan di server (pasang SongRec, atau isi AUDD_API_TOKEN / kunci ACRCloud).', 503, 'RECOGNIZE_NOT_CONFIGURED');
  if (!buf?.length || buf.length < 2000) throw new RecognizeError('Rekaman kosong.', 400, 'RECOGNIZE_EMPTY');
  if (buf.length > MAX_BYTES) throw new RecognizeError('Rekaman terlalu besar.', 413, 'RECOGNIZE_BIG');
  allow(userId);
  let sample;
  try { sample = await toWav(buf); } catch (e) {
    if (e instanceof RecognizeError) throw e;
    if (e.noFfmpeg) sample = { data: buf, type: 'application/octet-stream', name: 'sample.m4a' }; // tanpa ffmpeg: kirim apa adanya
    else throw new RecognizeError('Rekaman tidak bisa dibaca. Coba rekam ulang.', 422, 'RECOGNIZE_FORMAT');
  }
  // Coba penyedia pertama; bila layanannya bermasalah (bukan sekadar "tidak dikenali") pakai cadangan berikutnya
  for (let i = 0; i < list.length; i++) {
    try { return await RUNNERS[list[i]](sample); } catch (e) {
      if (e instanceof RecognizeError && FALLBACK_ON.has(e.code) && i < list.length - 1) { console.warn(`[recognize] ${list[i]} gagal (${e.code}) → memakai ${list[i + 1]}`); continue; }
      throw e;
    }
  }
}

module.exports = { recognize, status, enabled, provider, providers, RecognizeError };
