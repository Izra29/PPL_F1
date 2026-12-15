// ANUERP - Frontend login (Node.js + Express + EJS)
// Memanggil API backend F-1 (demo/local-server.js) dari sisi server.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');

const PORT = Number(process.env.PORT) || 8000;
const API_URL = (process.env.API_URL || 'http://127.0.0.1:4100').replace(/\/+$/, '');
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-ganti-di-produksi';

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.urlencoded({ extended: false }));
app.use('/css', express.static(path.join(__dirname, 'public/css')));
app.use('/js', express.static(path.join(__dirname, 'public/js')));
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: true,
  cookie: { httpOnly: true, sameSite: 'lax' },
}));

// Token CSRF sederhana + pesan sekali tampil (flash)
app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  res.locals.flash = req.session.flash || {};
  delete req.session.flash;
  res.locals.old = req.session.old || {};
  delete req.session.old;
  next();
});
function checkCsrf(req, res, next) {
  if (req.body._csrf !== req.session.csrf) return res.status(419).send('Sesi kedaluwarsa. Muat ulang halaman lalu coba lagi.');
  next();
}
function requireAuth(req, res, next) {
  if (!req.session.token) return res.redirect('/login');
  next();
}
function guestOnly(req, res, next) {
  if (req.session.token) return res.redirect('/dashboard');
  next();
}
// Panggil API; kembalikan { status, data } atau { error } bila server tidak terjangkau
async function callApi(pathname, body) {
  try {
    const r = await fetch(API_URL + pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    let data = null;
    try { data = await r.json(); } catch (e) { /* bukan JSON */ }
    return { status: r.status, data };
  } catch (e) {
    return { error: true };
  }
}

app.get('/', (req, res) => res.redirect('/login'));

// ---------- Login (UI-F1-01) ----------
app.get('/login', guestOnly, (req, res) => res.render('login', { errors: {} }));

app.post('/login', guestOnly, checkCsrf, async (req, res) => {
  const login = (req.body.login || '').trim();
  const password = req.body.password || '';
  const errors = {};
  if (!login) errors.login = 'Email atau username wajib diisi.';
  if (!password) errors.password = 'Password wajib diisi.';
  if (Object.keys(errors).length) {
    return res.status(422).render('login', { errors, old: { login }, flash: {} });
  }

  const r = await callApi('/auth/login', {
    emailOrUsername: login,
    password,
    rememberMe: req.body.remember === '1',
  });

  if (r.error) {
    req.session.flash = { locked: 'Tidak dapat terhubung ke server. Coba lagi sebentar.' };
    req.session.old = { login };
    return res.redirect('/login');
  }
  if (r.status === 200) {
    return req.session.regenerate(() => {
      req.session.token = r.data.accessToken;
      req.session.account = r.data.account;
      res.redirect('/dashboard');
    });
  }
  req.session.old = { login };
  if (r.status === 401) {
    const m = /Sisa percobaan:\s*(\d+)/.exec((r.data && r.data.message) || '');
    req.session.flash = { failed: true, remaining: m ? m[1] : null };
  } else {
    req.session.flash = { locked: (r.data && r.data.message) || 'Login gagal. Coba lagi.' };
  }
  res.redirect('/login');
});

// ---------- Lupa password (UI-F1-02) ----------
app.get('/lupa-password', guestOnly, (req, res) => res.render('forgot-password', { errors: {} }));

app.post('/lupa-password', guestOnly, checkCsrf, async (req, res) => {
  const email = (req.body.email || '').trim();
  const fail = (msg) => res.status(422).render('forgot-password', { errors: { email: msg }, old: { email }, flash: {} });
  if (!email) return fail('Email wajib diisi.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Format email tidak valid.');

  const r = await callApi('/auth/forgot-password', { email });
  if (r.error) return fail('Tidak dapat terhubung ke server. Coba lagi sebentar.');
  if (r.status >= 200 && r.status < 300) {
    req.session.flash = { status: (r.data && r.data.message) || 'Jika email terdaftar, tautan reset telah dikirim.' };
    return res.redirect('/lupa-password');
  }
  if (r.status === 404) return fail('Layanan pemulihan kata sandi belum tersedia di server.');
  return fail((r.data && r.data.message) || 'Permintaan gagal. Coba lagi.');
});

// ---------- Placeholder untuk digabung modul lain ----------
app.get('/dashboard', requireAuth, (req, res) => res.render('dashboard', { account: req.session.account || {} }));

app.post('/logout', requireAuth, checkCsrf, (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

app.listen(PORT, () => console.log(`Frontend ANUERP berjalan di http://127.0.0.1:${PORT} (API: ${API_URL})`));
