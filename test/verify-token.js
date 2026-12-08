// Uji singkat POST /auth/verify-token (dan alias /api/v1/auth/verify-token).
// Jalankan: npm start (terminal lain), lalu node test/verify-token.js
const jwt = require('jsonwebtoken');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:4100';
const SECRET = process.env.JWT_SECRET || 'ganti-dengan-rahasia-acak-minimal-32-karakter';
async function call(path, token) {
  const res = await fetch(BASE + path, { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {} });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
(async () => {
  let failed = 0;
  const check = (name, ok, extra = '') => { console.log(`[${ok ? 'LULUS' : 'GAGAL'}] ${name} ${extra}`); if (!ok) failed++; };
  const login = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emailOrUsername: 'dwi.saputra', password: process.env.DEMO_PASSWORD || 'Password123!' }) }).then(r => r.json());
  const token = login.accessToken;
  const a = await call('/auth/verify-token', token);
  check('token valid -> 200', a.status === 200 && a.json.valid === true && a.json.roleCode === 'EMPLOYEE', `(${a.status} ${a.json.roleCode})`);
  const b = await call('/api/v1/auth/verify-token', token);
  check('alias /api/v1 -> 200', b.status === 200 && b.json.accountId === a.json.accountId);
  const c = await call('/auth/verify-token');
  check('tanpa token -> 401', c.status === 401 && c.json.code === 'INVALID_TOKEN');
  const d = await call('/auth/verify-token', 'token.acak.rusak');
  check('token rusak -> 401', d.status === 401);
  const exp = jwt.sign({ accountId: a.json.accountId, roleCode: 'EMPLOYEE' }, SECRET, { expiresIn: -10 });
  const e = await call('/auth/verify-token', exp);
  check('token kedaluwarsa -> 401', e.status === 401 && /expired/.test(e.json.message));
  console.log(`\nRingkasan: ${failed === 0 ? 'SEMUA LULUS' : failed + ' GAGAL'}`);
  process.exitCode = failed ? 1 : 0;
})();
