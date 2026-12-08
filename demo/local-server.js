// Demo server F-1 (Identitas, akun, dan hak akses) — Pertemuan 5
//
// Ini BUKAN pengganti backend produksi. Ini implementasi minimal yang
// benar-benar menyimpan data di memori (bukan Prism/mock statis), supaya
// siklus buat -> lihat -> ubah -> lihat ulang bisa dibuktikan sungguhan
// berjalan dan datanya benar-benar berubah, sesuai permintaan tugas
// pertemuan 5 ("Laporkan operasi buat, lihat, dan ubah yang benar-benar
// berjalan").
//
// Penyederhanaan yang disengaja untuk demo ini (dicatat juga di laporan):
//  - Password dicek polos (plaintext) lewat DEMO_PASSWORDS di bawah,
//    bukan bcrypt. Implementasi asli nanti wajib pakai hash asli.
//  - Data hilang saat proses dimatikan (in-memory, bukan database).
//
// Update v0.4.0 (2026-10-28): seluruh field dan path diseragamkan ke
// Bahasa Inggris (accountId, roleCode, status: active/inactive/locked,
// dst.) sesuai aturan dosen dan mengikuti openapi.yaml v0.4.0.
//
// Update v0.4.1 (2026-11-02, pertemuan 6): openapi.yaml sudah lama
// mendokumentasikan bahwa POST /accounts dan PUT /accounts/{accountId}
// menolak (403) pemanggil yang bukan COO/CTO/Admin -- tapi demo server
// ini sebelumnya TIDAK memeriksa itu sama sekali (bug, ketahuan saat
// menyiapkan bukti "Pemeriksaan identitas dan hak akses" pertemuan 6).
// Sudah diperbaiki: kedua endpoint itu sekarang benar-benar memverifikasi
// token dan menolak role selain COO/CTO/ADMIN dengan 403.
//
// Update v0.5.0 (2026-11-03): role CFO, TW, TL ditambahkan (TW/TL bisa login)
// dan ada akun seed contoh untuk AM, TW, TL.
//
// Update v0.6.0 (2026-11-04): GET /accounts diimplementasikan dan dibuka untuk semua
// role dengan token valid (non-admin hanya melihat akun active dengan field terbatas),
// atas permintaan kelompok lain untuk memilih peserta rapat dan PIC.
//
// Update v0.8.0 (2026-12-05, Minggu 10): POST /auth/verify-token membaca akun terkini (status, peran, employeeId);
//  akun nonaktif/terkunci -> 403, akun tidak ada -> 401. Semua endpoint kini memeriksa ulang akun dan memakai peran terkini.
// Update v0.7.0 (2026-11-30, Minggu 9): jejak audit dan validasi aturan bisnis.
//  - Setiap pembuatan akun dan perubahan status/peran dicatat ke berkas audit
//    (JSON Lines, hanya ditambah) yang TETAP ADA setelah server dijalankan ulang.
//    Lokasi: AUDIT_FILE (bawaan data/audit-log.jsonl).
//  - Catatan ditulis SEBELUM perubahan diterapkan; bila penulisan audit gagal,
//    perubahan dibatalkan (500 AUDIT_WRITE_FAILED), jadi tidak ada perubahan tanpa audit.
//  - GET /audit/events hanya untuk COO/CTO/ADMIN; ubah/hapus audit ditolak.
//  - Idempotency-Key pada POST /accounts mencegah akun ganda saat permintaan diulang.
//  - Validasi baru: roleCode harus salah satu dari 11 kode, status harus active/inactive/locked.
//  - X-Request-Id dikembalikan di setiap respons dan dicatat sebagai correlationId.
//
// Jalankan: node demo/local-server.js
// Server berjalan di http://127.0.0.1:4100

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

// Harus SAMA PERSIS dengan JWT_SECRET di .env setiap layanan konsumen (F-2, F-6, dst),
// supaya mereka bisa verifikasi token ini secara lokal tanpa memanggil balik ke F-1.
const JWT_SECRET = process.env.JWT_SECRET || 'ganti-dengan-rahasia-acak-minimal-32-karakter';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '3600';

const seed = JSON.parse(fs.readFileSync(path.join(__dirname, '../seed/seed-accounts.json'), 'utf8'));

// Nama tampilan untuk demo (seed asli tidak menyimpan field nama/jabatan secara lengkap untuk semua akun)
const DEMO_NAMES = {
  'super.admin': 'Super Admin',
  'yuril.salsabila': 'Yuril Salsabila',
  'dwi.saputra': 'Dwi Saputra',
  'amaliyah': 'Amaliyah',
  'icha.aprilia': 'Icha Aprilia',
  'maelani.tw': 'Maelani (TW)',
  'amaliyah.tl': 'Amaliyah (TL)',
  'account.manager': 'Account Manager (Demo)',
  'pm.uji': 'PM Uji (Demo)',
  'ceo.uji': 'CEO Uji (Demo)',
  'cto.uji': 'CTO Uji (Demo)',
  'cfo.uji': 'CFO Uji (Demo)',
  'svc.f4': 'Akun Layanan F-4 (Demo)',
};

// Password polos KHUSUS demo lokal ini (lihat catatan di atas) — bukan representasi keamanan asli.
const DEMO_PASSWORDS = {
  'dwi.saputra': 'Password123!',
  'yuril.salsabila': 'Password123!',
  'super.admin': 'Password123!',
  'amaliyah': 'Password123!',
  'icha.aprilia': 'Password123!',
  'maelani.tw': 'Password123!',
  'amaliyah.tl': 'Password123!',
  'account.manager': 'Password123!',
  'pm.uji': 'Password123!',
  'ceo.uji': 'Password123!',
  'cto.uji': 'Password123!',
  'cfo.uji': 'Password123!',
  'svc.f4': 'Password123!',
};

// Penyimpanan di memori — hidup selama proses ini jalan
const accountStore = seed.accounts.map(a => ({ ...a, name: DEMO_NAMES[a.username] || a.username }));

function uuidv7() {
  const now = BigInt(Date.now());
  const rand = crypto.randomBytes(10);
  const bytes = Buffer.alloc(16);
  bytes.writeUIntBE(Number(now & 0xffffffffffffn), 0, 6);
  rand.copy(bytes, 6);
  bytes[6] = 0x70 | (bytes[6] & 0x0f); // versi 7
  bytes[8] = 0x80 | (bytes[8] & 0x3f); // varian
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body, null, 2);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(data);
}

// Role yang boleh membuat/mengubah akun, sesuai openapi.yaml ("Pemanggil bukan COO/CTO/Admin").
const ACCOUNT_MANAGER_ROLES = ['COO', 'CTO', 'ADMIN'];
const ROLE_CODES = ['CEO', 'COO', 'CTO', 'CFO', 'ADMIN', 'AM', 'PM', 'EMPLOYEE', 'SPECIALIST', 'TW', 'TL'];
const ACCOUNT_STATUSES = ['active', 'inactive', 'locked'];

// ---------- Jejak audit (Minggu 9) ----------
const SERVICE_NAME = 'f1-identitas';
const SERVICE_VERSION = require('../package.json').version;
let AUDIT_FILE = process.env.AUDIT_FILE || path.join(__dirname, '../data/audit-log.jsonl');
// Hanya untuk pengujian terkendali: header X-Simulate-Audit-Failure aktif jika variabel ini 1.
const FAULT_INJECTION = process.env.ENABLE_FAULT_INJECTION === '1';

// Pastikan folder audit bisa ditulis. Di hosting (mis. SnapDeploy) folder aplikasi /app sering read-only
// (EACCES), jadi bila lokasi bawaan gagal dan AUDIT_FILE tidak diatur eksplisit, pakai folder sementara OS.
// Bila AUDIT_FILE diatur eksplisit lalu gagal, server berhenti (konfigurasi salah harus terlihat).
try {
  fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
  fs.accessSync(path.dirname(AUDIT_FILE), fs.constants.W_OK);
} catch (e) {
  if (process.env.AUDIT_FILE) throw e;
  AUDIT_FILE = path.join(require('os').tmpdir(), 'f1-identitas-audit-log.jsonl');
  console.warn(`[audit] Folder bawaan tidak bisa ditulis (${e.code}); audit disimpan di ${AUDIT_FILE} (sementara).`);
  fs.mkdirSync(path.dirname(AUDIT_FILE), { recursive: true });
}
const auditEvents = fs.existsSync(AUDIT_FILE)
  ? fs.readFileSync(AUDIT_FILE, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  : [];

// Menulis satu peristiwa audit ke berkas (sinkron). Melempar galat bila gagal.
function writeAudit(ctx, e) {
  if (ctx.simulateAuditFailure) throw new Error('Simulasi kegagalan penulisan audit');
  const event = {
    eventId: uuidv7(),
    sequence: auditEvents.length + 1,
    timestamp: new Date().toISOString(), // waktu server, UTC
    actor: ctx.actor ? { accountId: ctx.actor.accountId, roleCode: ctx.actor.roleCode } : null,
    action: e.action,
    entityType: 'Account',
    objectId: e.objectId || null,
    before: e.before === undefined ? null : e.before,
    after: e.after === undefined ? null : e.after,
    outcome: e.outcome, // SUCCESS | DENIED | REPLAYED
    reason: e.reason || null,
    correlationId: ctx.requestId,
    idempotencyKey: ctx.idempotencyKey || null,
    service: SERVICE_NAME,
    serviceVersion: SERVICE_VERSION,
  };
  fs.appendFileSync(AUDIT_FILE, JSON.stringify(event) + '\n');
  auditEvents.push(event);
  return event;
}

// Pencatatan penolakan: tidak boleh menggagalkan respons penolakan itu sendiri.
function auditDenied(ctx, action, objectId, reason) {
  try { writeAudit(ctx, { action, objectId, outcome: 'DENIED', reason }); } catch (e) { /* log keamanan terpisah di produksi */ }
}

// Kunci idempotensi: "actorId:key" -> respons pertama (hidup selama proses berjalan).
const idempotencyStore = new Map();

function snapshot(a) {
  return { employeeId: a.employeeId, username: a.username, roleCode: a.roleCode, status: a.status };
}

function verifyToken(req) {
  const header = req.headers['authorization'] || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) return { ok: false, reason: 'Token tidak ada.' };
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return { ok: false, reason: `Token tidak valid: ${e.message}` };
  }
  // v0.8.0: akun dicek ulang pada setiap permintaan. Token milik akun yang sudah tidak ada atau tidak active
  // ditolak, dan roleCode memakai peran TERKINI akun (bukan peran saat token diterbitkan).
  const acc = accountStore.find(a => a.accountId === payload.accountId);
  if (!acc) return { ok: false, reason: 'Akun untuk token ini tidak ditemukan.' };
  if (acc.status !== 'active') return { ok: false, reason: `Akun ${acc.status}; token tidak berlaku.` };
  return { ok: true, payload: { ...payload, roleCode: acc.roleCode } };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const segments = url.pathname.split('/').filter(Boolean);
  const requestId = (req.headers['x-request-id'] || '').toString().slice(0, 100) || uuidv7();
  res.setHeader('X-Request-Id', requestId);
  const ctx = {
    requestId,
    actor: null,
    idempotencyKey: (req.headers['idempotency-key'] || '').toString().slice(0, 100) || null,
    simulateAuditFailure: FAULT_INJECTION && req.headers['x-simulate-audit-failure'] === '1',
  };

  try {
    // POST /auth/verify-token (alias /api/v1/auth/verify-token)
    // Dipanggil layanan konsumen (middleware 401/403 mereka) untuk memeriksa Bearer JWT yang diterbitkan F-1.
    if (req.method === 'POST' && (url.pathname === '/auth/verify-token' || url.pathname === '/api/v1/auth/verify-token')) {
      const header = req.headers['authorization'] || '';
      const [scheme, tok] = header.split(' ');
      if (scheme !== 'Bearer' || !tok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: 'Token tidak ada.' });
      let p;
      try { p = jwt.verify(tok, JWT_SECRET); } catch (e) { return sendJson(res, 401, { code: 'INVALID_TOKEN', message: `Token tidak valid: ${e.message}` }); }
      // v0.8.0 (Minggu 10): data diambil dari akun TERKINI, bukan dari isi token. Token yang masih berlaku
      // tetapi akunnya sudah dinonaktifkan/dikunci/dihapus atau perannya berubah tidak boleh dianggap benar.
      const acc = accountStore.find(a => a.accountId === p.accountId);
      if (!acc) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: 'Akun untuk token ini tidak ditemukan.' });
      if (acc.status === 'locked') return sendJson(res, 403, { code: 'ACCOUNT_LOCKED', message: 'Akun terkunci.' });
      if (acc.status !== 'active') return sendJson(res, 403, { code: 'ACCOUNT_INACTIVE', message: 'Akun nonaktif.' });
      return sendJson(res, 200, {
        valid: true,
        accountId: acc.accountId,
        employeeId: acc.employeeId,
        roleCode: acc.roleCode,
        status: acc.status,
        issuedAt: new Date(p.iat * 1000).toISOString(),
        expiresAt: new Date(p.exp * 1000).toISOString(),
      });
    }

    // POST /auth/login
    if (req.method === 'POST' && url.pathname === '/auth/login') {
      const body = await readBody(req);
      const account = accountStore.find(a => a.username === body.emailOrUsername || a.email === body.emailOrUsername);
      if (!account || DEMO_PASSWORDS[account.username] !== body.password) {
        return sendJson(res, 401, { code: 'INVALID_CREDENTIALS', message: 'Email/username atau password salah.' });
      }
      if (account.status === 'locked') {
        return sendJson(res, 403, { code: 'ACCOUNT_LOCKED', message: 'Akun terkunci, coba lagi nanti.' });
      }
      if (account.status === 'inactive') {
        return sendJson(res, 403, { code: 'ACCOUNT_INACTIVE', message: 'Akun nonaktif, hubungi admin.' });
      }
      const accessToken = jwt.sign(
        { accountId: account.accountId, roleCode: account.roleCode },
        JWT_SECRET,
        { algorithm: 'HS256', expiresIn: Number(JWT_EXPIRES_IN) }
      );
      return sendJson(res, 200, {
        accessToken,
        tokenType: 'Bearer',
        expiresIn: Number(JWT_EXPIRES_IN),
        // Objek `account` sesuai kontrak (LoginResponse.account).
        account: { accountId: account.accountId, name: account.name, roleCode: account.roleCode },
        // Field datar di bawah dipertahankan demi kompatibilitas dengan konsumen yang sudah memakainya.
        accountId: account.accountId,
        roleCode: account.roleCode,
      });
    }

    // GET /accounts  (Daftar) -- v0.6.0: boleh dibuka SEMUA role dengan token valid.
    //  - COO/CTO/ADMIN: melihat semua akun dengan field lengkap (Account), bisa filter ?status=
    //  - role lain (anggota proyek, mis. untuk memilih peserta rapat/PIC): hanya akun
    //    berstatus active, dengan field terbatas (UserIdentity: tanpa username/email).
    //  Query: ?search= (cocok ke nama, username, email -- tidak peka huruf besar/kecil)
    if (req.method === 'GET' && url.pathname === '/accounts') {
      const check = verifyToken(req);
      if (!check.ok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: check.reason });
      const isManager = ACCOUNT_MANAGER_ROLES.includes(check.payload.roleCode);
      const statusFilter = url.searchParams.get('status');
      const search = (url.searchParams.get('search') || '').toLowerCase();
      let list = accountStore;
      if (!isManager) list = list.filter(a => a.status === 'active');
      else if (statusFilter) list = list.filter(a => a.status === statusFilter);
      if (search) {
        list = list.filter(a => [a.name, a.username, a.email].some(v => (v || '').toLowerCase().includes(search)));
      }
      const items = list.map(a => isManager
        ? { accountId: a.accountId, employeeId: a.employeeId, name: a.name, username: a.username, email: a.email, roleCode: a.roleCode, status: a.status, createdAt: a.createdAt || null }
        : { accountId: a.accountId, employeeId: a.employeeId, name: a.name, roleCode: a.roleCode, position: a.position || null, status: a.status });
      return sendJson(res, 200, items);
    }

    // POST /accounts  (Buat) — perlu token valid DAN role COO/CTO/ADMIN
    if (req.method === 'POST' && url.pathname === '/accounts') {
      const check = verifyToken(req);
      if (!check.ok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: check.reason });
      ctx.actor = check.payload;
      if (!ACCOUNT_MANAGER_ROLES.includes(check.payload.roleCode)) {
        auditDenied(ctx, 'ACCOUNT_CREATE', null, 'INSUFFICIENT_PERMISSION');
        return sendJson(res, 403, { code: 'INSUFFICIENT_PERMISSION', message: 'Pemanggil bukan COO/CTO/Admin.' });
      }
      // Permintaan ulang dengan Idempotency-Key yang sama: kembalikan hasil pertama, tanpa akun baru.
      const idemId = ctx.idempotencyKey ? `${check.payload.accountId}:${ctx.idempotencyKey}` : null;
      if (idemId && idempotencyStore.has(idemId)) {
        const first = idempotencyStore.get(idemId);
        try {
          writeAudit(ctx, { action: 'ACCOUNT_CREATE', objectId: first.body.accountId, outcome: 'REPLAYED', reason: 'IDEMPOTENT_REPLAY' });
        } catch (e) { /* replay tidak mengubah data */ }
        res.setHeader('Idempotent-Replay', 'true');
        return sendJson(res, first.status, first.body);
      }
      const body = await readBody(req);
      if (!body.employeeId || !body.roleCode) {
        auditDenied(ctx, 'ACCOUNT_CREATE', null, 'REQUIRED_FIELD_MISSING');
        return sendJson(res, 400, { code: 'REQUIRED_FIELD_MISSING', message: 'employeeId dan roleCode wajib diisi.' });
      }
      if (!ROLE_CODES.includes(body.roleCode)) {
        auditDenied(ctx, 'ACCOUNT_CREATE', null, 'INVALID_ROLE_CODE');
        return sendJson(res, 400, { code: 'INVALID_ROLE_CODE', message: `roleCode harus salah satu dari: ${ROLE_CODES.join(', ')}.` });
      }
      const username = body.username || `pegawai.${accountStore.length + 1}`;
      if (accountStore.some(a => a.username === username)) {
        auditDenied(ctx, 'ACCOUNT_CREATE', null, 'USERNAME_TAKEN');
        return sendJson(res, 409, { code: 'USERNAME_TAKEN', message: 'Username atau email sudah terdaftar.' });
      }
      const created = {
        accountId: uuidv7(),
        employeeId: body.employeeId,
        username,
        email: `${username}@anaheimnimbus.co.id`,
        name: body.name || 'Pegawai Baru (Demo)',
        roleCode: body.roleCode,
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      // Audit ditulis lebih dulu. Bila gagal, akun tidak dibuat (rollback).
      try {
        writeAudit(ctx, { action: 'ACCOUNT_CREATED', objectId: created.accountId, before: null, after: snapshot(created), outcome: 'SUCCESS' });
      } catch (e) {
        return sendJson(res, 500, { code: 'AUDIT_WRITE_FAILED', message: 'Perubahan dibatalkan karena catatan audit gagal ditulis.' });
      }
      accountStore.push(created);
      if (idemId) idempotencyStore.set(idemId, { status: 201, body: created });
      return sendJson(res, 201, created);
    }

    // GET /identity/accounts/{accountId}  (Lihat) — perlu token valid (bearerAuth)
    if (req.method === 'GET' && segments[0] === 'identity' && segments[1] === 'accounts' && segments[2]) {
      const check = verifyToken(req);
      if (!check.ok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: check.reason });
      const account = accountStore.find(a => a.accountId === segments[2]);
      if (!account) return sendJson(res, 404, { code: 'ACCOUNT_NOT_FOUND', message: 'accountId tidak ditemukan.' });
      return sendJson(res, 200, {
        accountId: account.accountId,
        employeeId: account.employeeId,
        name: account.name,
        roleCode: account.roleCode,
        position: account.position || null,
        status: account.status,
      });
    }

    // PUT /accounts/{accountId}  (Ubah) — perlu token valid DAN role COO/CTO/ADMIN
    if (req.method === 'PUT' && segments[0] === 'accounts' && segments[1] && !segments[2]) {
      const check = verifyToken(req);
      if (!check.ok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: check.reason });
      ctx.actor = check.payload;
      if (!ACCOUNT_MANAGER_ROLES.includes(check.payload.roleCode)) {
        auditDenied(ctx, 'ACCOUNT_UPDATE', segments[1], 'INSUFFICIENT_PERMISSION');
        return sendJson(res, 403, { code: 'INSUFFICIENT_PERMISSION', message: 'Pemanggil bukan COO/CTO/Admin.' });
      }
      const account = accountStore.find(a => a.accountId === segments[1]);
      if (!account) return sendJson(res, 404, { code: 'ACCOUNT_NOT_FOUND', message: 'accountId tidak ditemukan.' });
      const body = await readBody(req);
      if (body.status !== undefined && !ACCOUNT_STATUSES.includes(body.status)) {
        auditDenied(ctx, 'ACCOUNT_UPDATE', account.accountId, 'INVALID_STATUS');
        return sendJson(res, 400, { code: 'INVALID_STATUS', message: `status harus salah satu dari: ${ACCOUNT_STATUSES.join(', ')}.` });
      }
      if (body.roleCode !== undefined && !ROLE_CODES.includes(body.roleCode)) {
        auditDenied(ctx, 'ACCOUNT_UPDATE', account.accountId, 'INVALID_ROLE_CODE');
        return sendJson(res, 400, { code: 'INVALID_ROLE_CODE', message: `roleCode harus salah satu dari: ${ROLE_CODES.join(', ')}.` });
      }
      const before = {};
      const after = {};
      if (body.status !== undefined && body.status !== account.status) { before.status = account.status; after.status = body.status; }
      if (body.roleCode !== undefined && body.roleCode !== account.roleCode) { before.roleCode = account.roleCode; after.roleCode = body.roleCode; }
      if (Object.keys(after).length === 0) {
        // Tidak ada perubahan nyata: permintaan ulang aman, tidak ada catatan perubahan.
        return sendJson(res, 200, account);
      }
      const action = after.status && after.roleCode ? 'ACCOUNT_UPDATED' : after.status ? 'ACCOUNT_STATUS_CHANGED' : 'ACCOUNT_ROLE_CHANGED';
      try {
        writeAudit(ctx, { action, objectId: account.accountId, before, after, outcome: 'SUCCESS' });
      } catch (e) {
        return sendJson(res, 500, { code: 'AUDIT_WRITE_FAILED', message: 'Perubahan dibatalkan karena catatan audit gagal ditulis.' });
      }
      Object.assign(account, after);
      return sendJson(res, 200, account);
    }

    // GET /audit/events — hanya COO/CTO/ADMIN. Ubah/hapus audit tidak didukung.
    if (segments[0] === 'audit' && segments[1] === 'events') {
      const check = verifyToken(req);
      if (!check.ok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: check.reason });
      if (!ACCOUNT_MANAGER_ROLES.includes(check.payload.roleCode)) {
        return sendJson(res, 403, { code: 'INSUFFICIENT_PERMISSION', message: 'Hanya COO/CTO/Admin yang boleh membaca atau mengakses jejak audit.' });
      }
      if (req.method !== 'GET' || segments.length > 2) {
        res.setHeader('Allow', 'GET');
        return sendJson(res, 405, { code: 'AUDIT_IMMUTABLE', message: 'Jejak audit hanya bisa dibaca; tidak boleh diubah atau dihapus.' });
      }
      const q = url.searchParams;
      let list = auditEvents;
      if (q.get('objectId')) list = list.filter(e => e.objectId === q.get('objectId'));
      if (q.get('action')) list = list.filter(e => e.action === q.get('action'));
      if (q.get('outcome')) list = list.filter(e => e.outcome === q.get('outcome'));
      if (q.get('actorId')) list = list.filter(e => e.actor && e.actor.accountId === q.get('actorId'));
      if (q.get('correlationId')) list = list.filter(e => e.correlationId === q.get('correlationId'));
      const total = list.length;
      const limit = Math.min(Math.max(Number(q.get('limit')) || 100, 1), 500);
      const ordered = q.get('order') === 'desc' ? [...list].reverse() : list; // bawaan: terlama ke terbaru
      return sendJson(res, 200, { total, items: ordered.slice(0, limit) });
    }

    // GET /accounts/{accountId}/role — perlu token valid (bearerAuth)
    if (req.method === 'GET' && segments[0] === 'accounts' && segments[1] && segments[2] === 'role') {
      const check = verifyToken(req);
      if (!check.ok) return sendJson(res, 401, { code: 'INVALID_TOKEN', message: check.reason });
      const account = accountStore.find(a => a.accountId === segments[1]);
      if (!account) return sendJson(res, 404, { code: 'ACCOUNT_NOT_FOUND', message: 'accountId tidak ditemukan.' });
      return sendJson(res, 200, { accountId: account.accountId, roleCode: account.roleCode, status: account.status });
    }

    return sendJson(res, 404, { code: 'UNKNOWN_ROUTE', message: 'Path tidak dikenal pada demo server ini.' });
  } catch (e) {
    return sendJson(res, 400, { code: 'INVALID_BODY', message: 'Body request bukan JSON yang valid.' });
  }
});

// PORT dibaca dari environment (dipakai layanan hosting seperti Render); bawaan 4100 untuk lokal.
const PORT = Number(process.env.PORT) || 4100;
server.listen(PORT, '0.0.0.0', () => console.log(`Demo server (in-memory) F-1 berjalan di port ${PORT} (lokal: http://127.0.0.1:${PORT})`));
