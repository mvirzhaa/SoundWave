/**
 * Kenali lagu dari suara sekitar (tombol mikrofon di kolom Cari, seperti Shazam).
 * Merekam ±10 detik lewat mikrofon, mengirimnya ke server (/api/recognize) dan mengembalikan teks pencarian
 * ("Artis - Judul") untuk dimasukkan ke kolom cari YouTube. Rekaman tidak disimpan.
 */
import { h, icon, openOverlay, closeOverlay } from './ui.js';
import { api } from './api.js';
import { isPlaying, pause, resume } from './player.js';

const SECONDS = 10;
const CONSENT = 'sw-recognize-ok';
export const recognizeSupported = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

const MIC = 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3';
const consented = () => { try { return localStorage.getItem(CONSENT) === '1'; } catch { return false; } };
const rememberConsent = () => { try { localStorage.setItem(CONSENT, '1'); } catch { /* abaikan */ } };

function pickType() {
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* lanjut */ }
  }
  return '';
}

/** Tampilkan panel "Mendengarkan…". Mengembalikan Promise<{query,title,artist}|null> (null = batal / tidak dikenali). */
export function listenForSong() {
  return new Promise((resolve) => {
    let done = false;
    let stream = null; let rec = null; let timer = null; let tick = null;
    let wasPlaying = false;
    const chunks = [];

    const title = h('h3', { text: 'Kenali lagu' });
    const orb = h('button.voice-orb', { type: 'button', 'aria-label': 'Mulai mendengarkan' }, icon(MIC));
    const status = h('p.voice-status', { text: '' });
    const bar = h('div.listen-bar', {}, h('i'));
    const note = h('p.listen-note', { text: 'Dekatkan perangkat ke sumber musik. Rekaman ±10 detik diproses server untuk mengenali lagu (hanya sidik jari audio yang dikirim ke layanan pengenal lagu) dan tidak disimpan.' });
    const cancel = h('button.btn', { type: 'button', text: 'Batal' });
    const retry = h('button.btn-primary', { type: 'button', text: 'Coba lagi', hidden: true });

    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer); clearInterval(tick);
      try { if (rec && rec.state !== 'inactive') { rec.onstop = null; rec.stop(); } } catch { /* abaikan */ }
      stream?.getTracks().forEach((t) => t.stop());
      if (wasPlaying) resume();
      closeOverlay();
      resolve(val);
    };

    const fail = (msg, canRetry = true) => {
      clearTimeout(timer); clearInterval(tick);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null; rec = null;
      orb.classList.remove('listening');
      bar.firstChild.style.width = '0';
      status.textContent = msg;
      retry.hidden = !canRetry;
    };

    async function send(blob) {
      status.textContent = 'Mengenali lagu…';
      orb.classList.remove('listening');
      try {
        const r = await api('/api/recognize', { method: 'POST', raw: blob, timeout: 45000 });
        if (r.found) return finish(r);
        fail('Lagu belum dikenali. Dekatkan ke sumber musik lalu coba lagi.');
      } catch (e) { fail(e.message, !['RECOGNIZE_NOT_CONFIGURED', 'RECOGNIZE_OFF'].includes(e.code)); }
    }

    async function start() {
      if (done) return;
      retry.hidden = true; chunks.length = 0;
      status.textContent = 'Meminta izin mikrofon…';
      try {
        // Tanpa peredam gema/derau/AGC: itu dirancang untuk suara bicara dan merusak sidik jari musik
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      } catch (e) {
        return fail(e?.name === 'NotAllowedError' ? 'Izin mikrofon ditolak. Izinkan mikrofon untuk situs ini di pengaturan browser.'
          : e?.name === 'NotFoundError' ? 'Mikrofon tidak ditemukan.' : 'Mikrofon tidak bisa dipakai.');
      }
      if (done) return stream.getTracks().forEach((t) => t.stop());
      wasPlaying = wasPlaying || isPlaying();
      if (isPlaying()) pause(); // agar musik SoundWave sendiri tidak ikut terekam
      const type = pickType();
      try { rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { return fail('Browser ini tidak bisa merekam suara.', false); }
      rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      rec.onstop = () => { stream?.getTracks().forEach((t) => t.stop()); if (!done && chunks.length) send(new Blob(chunks, { type: rec?.mimeType || type || 'audio/webm' })); };
      rec.start(1000);
      orb.classList.add('listening');
      const t0 = Date.now();
      status.textContent = 'Mendengarkan…';
      tick = setInterval(() => {
        const p = Math.min(1, (Date.now() - t0) / (SECONDS * 1000));
        bar.firstChild.style.width = `${p * 100}%`;
        status.textContent = `Mendengarkan… ${Math.max(0, Math.ceil(SECONDS - p * SECONDS))} dtk`;
      }, 200);
      timer = setTimeout(() => { clearInterval(tick); status.textContent = 'Mengenali lagu…'; try { rec.stop(); } catch { /* abaikan */ } }, SECONDS * 1000);
    }

    const begin = () => { orb.onclick = null; start(); };
    retry.addEventListener('click', start);
    cancel.addEventListener('click', () => finish(null));

    openOverlay(h('div.voice.listen', {}, title, orb, bar, status, note, h('div.btn-row', {}, retry, cancel)), { onClose: () => { if (!done) { done = true; clearTimeout(timer); clearInterval(tick); try { rec && (rec.onstop = null, rec.stop()); } catch { /* abaikan */ } stream?.getTracks().forEach((t) => t.stop()); if (wasPlaying) resume(); resolve(null); } } });

    if (consented()) begin();
    else {
      status.textContent = 'Ketuk mikrofon untuk mulai. Dengan melanjutkan, Anda setuju rekaman ±10 detik diproses untuk dikenali oleh layanan pengenal lagu (Shazam/AudD/ACRCloud).';
      orb.onclick = () => { rememberConsent(); begin(); };
    }
  });
}

/** Tombol mikrofon untuk kolom cari: `onFound(query)` dipanggil bila lagu dikenali. */
export function listenButton(onFound, { toast } = {}) {
  const btn = h('button.listen-btn', { type: 'button', 'aria-label': 'Kenali lagu dari suara sekitar', title: 'Kenali lagu dari suara sekitar' }, icon(MIC));
  btn.addEventListener('click', async () => {
    if (!recognizeSupported) { toast?.('Browser ini belum bisa merekam suara untuk mengenali lagu.', { type: 'error' }); return; }
    const r = await listenForSong();
    if (r?.query) { toast?.(`Terdeteksi: ${r.artist ? `${r.title} — ${r.artist}` : r.title}`); onFound(r.query); }
  });
  return btn;
}
