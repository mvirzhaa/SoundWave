'use strict';
const q = new URLSearchParams(location.search);
document.getElementById('srv').textContent = q.get('server') || '';
const why = document.getElementById('why');
why.textContent = q.get('why') || '';
const st = document.getElementById('st');
const btn = document.getElementById('retry');
let busy = false;

async function retry(auto) {
  if (busy) return;
  busy = true; btn.disabled = true;
  st.innerHTML = '<span class="spin"></span>Menghubungkan…';
  const r = await window.soundwaveDesktop.retry();
  busy = false; btn.disabled = false;
  if (!r.ok) {
    st.textContent = auto ? 'Belum terhubung. Mencoba lagi otomatis…' : 'Masih belum terhubung.';
    if (r.error) why.textContent = r.error;
  }
}
btn.addEventListener('click', () => retry(false));
document.getElementById('change').addEventListener('click', () => window.soundwaveDesktop.changeServer());
setInterval(() => retry(true), 8000);
retry(true);
