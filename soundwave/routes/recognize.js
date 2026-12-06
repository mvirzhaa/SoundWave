'use strict';
/**
 * Kenali lagu dari suara sekitar.
 *   GET  /api/recognize/status          → { aktif, penyedia, siap }
 *   POST /api/recognize                 → body = isi rekaman (audio/*), maks. 3 MB → { found, title, artist, album, query }
 */
const express = require('express');
const A = require('../lib/auth');
const R = require('../lib/recognize');

const r = express.Router();
const auth = A.requireAuth();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

r.get('/status', auth, (req, res) => { const s = R.status(); res.json({ aktif: s.aktif, siap: s.siap }); });

r.post('/', auth, express.raw({ type: () => true, limit: '3mb' }), wrap(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const out = await R.recognize(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), req.user.id);
  res.json(out);
}));

// Galat khusus (RecognizeError) dipetakan ke JSON berbahasa Indonesia; selebihnya ke penanganan umum server
// eslint-disable-next-line no-unused-vars
r.use((err, req, res, next) => {
  if (err instanceof R.RecognizeError) return res.status(err.status).json({ error: err.message, code: err.code });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Rekaman terlalu besar.', code: 'RECOGNIZE_BIG' });
  next(err);
});

module.exports = r;
