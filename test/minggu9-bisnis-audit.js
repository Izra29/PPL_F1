// Uji aturan bisnis dan jejak audit F-1 (Tugas Minggu 9).
//
// Skrip ini menjalankan server demo SENDIRI (proses anak) pada port uji dengan
// berkas audit sementara, lalu menjalankan 9 kasus uji aturan bisnis (TC-01..TC-09)
// dan 6 pemeriksaan audit (AU-01..AU-06). Hasil dicetak dan disimpan ke folder bukti.
//
// Pemakaian:
//   node test/minggu9-bisnis-audit.js                      -> server saat ini (demo/local-server.js)
//   SERVER_FILE=/path/server-lama.js ONLY_TC=1 node test/minggu9-bisnis-audit.js
//                                                           -> hanya TC, untuk bukti "sebelum perbaikan"
//   OUT=bukti/minggu9/hasil.txt node test/minggu9-bisnis-audit.js   -> lokasi keluaran
//
// Semua data fiktif. Token dan password disamarkan pada keluaran.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const SERVER_FILE = process.env.SERVER_FILE || path.join(ROOT, "demo/local-server.js");
const ONLY_TC = process.env.ONLY_TC === "1";
const LABEL = process.env.LABEL || "versi tugas (server saat ini)";
const PORT = Number(process.env.TEST_PORT) || 4110;
const OUT = process.env.OUT || path.join(ROOT, "bukti/minggu9/hasil-uji.txt");
const PASS = "Password123!";
const EMP_ID = "01929b4a-5f10-7a22-9d44-3c8f1b2e7aa0";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "f1-audit-"));
const AUDIT_FILE = path.join(tmpDir, "audit-log.jsonl");

let child = null;
const lines = [];
const results = [];

function log(s = "") {
  lines.push(s);
  console.log(s);
}
function mask(o) {
  return JSON.parse(JSON.stringify(o, (k, v) => (k === "accessToken" && typeof v === "string" ? v.slice(0, 14) + "...[disamarkan]" : v)));
}

function startServer() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [SERVER_FILE], {
      env: { ...process.env, PORT: String(PORT), AUDIT_FILE, ENABLE_FAULT_INJECTION: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let started = false;
    child.stdout.on("data", (d) => {
      if (!started && String(d).includes("berjalan")) {
        started = true;
        resolve();
      }
    });
    child.stderr.on("data", (d) => {
      if (!started) reject(new Error(String(d)));
    });
    child.on("exit", () => {
      child = null;
    });
    setTimeout(() => {
      if (!started) reject(new Error("Server tidak menyala dalam 8 detik"));
    }, 8000);
  });
}
function stopServer() {
  return new Promise((resolve) => {
    if (!child) return resolve();
    child.on("exit", () => resolve());
    child.kill();
  });
}

function call(method, urlPath, { token, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port: PORT,
        path: urlPath,
        method,
        headers: {
          ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch (e) {
            /* bukan JSON */
          }
          resolve({ status: res.statusCode, headers: res.headers, body: json });
        });
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function login(username) {
  const r = await call("POST", "/auth/login", { body: { emailOrUsername: username, password: PASS } });
  return r;
}
async function tokenOf(username) {
  const r = await login(username);
  if (r.status !== 200) throw new Error(`login ${username} gagal: ${r.status}`);
  return r.body.accessToken;
}
async function listAccounts(token) {
  const r = await call("GET", "/accounts", { token });
  return r.body;
}
async function audit(token, query = "") {
  return call("GET", `/audit/events${query}`, { token });
}

function describe(r) {
  return `HTTP ${r.status} ${JSON.stringify(mask(r.body))}`;
}

// Mencatat satu kasus: checks = daftar [deskripsi, boolean].
function record(id, rule, kind, title, steps, expected, checks, extra = []) {
  const ok = checks.every((c) => c[1]);
  results.push({ id, rule, kind, ok });
  log(`[${ok ? "LULUS" : "GAGAL"}] ${id} (${rule}, ${kind}) ${title}`);
  steps.forEach((s) => log(`        langkah : ${s}`));
  log(`        harapan : ${expected}`);
  checks.forEach((c) => log(`        ${c[1] ? "ok   " : "SALAH"}   : ${c[0]}`));
  extra.forEach((e) => log(`        catatan : ${e}`));
  log("");
}

async function main() {
  const started = new Date();
  const wib = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "full", timeStyle: "long" }).format(started);
  log(`Uji aturan bisnis dan jejak audit -- F-1 Identitas -- Minggu 9`);
  log(`Label    : ${LABEL}`);
  log(`Server   : ${path.relative(ROOT, SERVER_FILE) || SERVER_FILE} (port ${PORT}), berkas audit sementara`);
  log(`Waktu uji: ${wib} (UTC ${started.toISOString()})`);
  log(`Mode     : server demo nyata, bukan mock; data fiktif; tanpa layanan pasangan`);
  log("");

  await startServer();
  const admin = await tokenOf("super.admin");
  const emp = await tokenOf("dwi.saputra");
  const coo = await tokenOf("yuril.salsabila");
  const am = await tokenOf("account.manager");
  const adminId = (await login("super.admin")).body.accountId;
  const empId = (await login("dwi.saputra")).body.accountId;
  const seedCount = (await listAccounts(admin)).length;
  log(`Data awal: ${seedCount} akun seed; admin=${adminId}`);
  log("");

  // ---------------- BR-01: hak akses kelola akun ----------------
  log("=== BR-01 Hanya COO, CTO, dan ADMIN yang boleh membuat atau mengubah akun ===");
  // TC-01 berhasil
  let before = (await listAccounts(admin)).length;
  const r1 = await call("POST", "/accounts", { token: admin, body: { employeeId: EMP_ID, roleCode: "EMPLOYEE", username: "tc01.pegawai" } });
  let after = (await listAccounts(admin)).length;
  record("TC-01", "BR-01", "Berhasil", "ADMIN membuat akun", ["login super.admin", "POST /accounts {EMPLOYEE, tc01.pegawai}"], "201 dan akun bertambah 1", [
    [`status ${r1.status}`, r1.status === 201],
    [`jumlah akun ${before} -> ${after}`, after === before + 1],
  ]);

  // TC-02 ditolak
  before = (await listAccounts(admin)).length;
  const r2 = await call("POST", "/accounts", { token: emp, body: { employeeId: EMP_ID, roleCode: "EMPLOYEE", username: "tc02.ditolak" } });
  after = (await listAccounts(admin)).length;
  record("TC-02", "BR-01", "Ditolak", "EMPLOYEE membuat akun", ["login dwi.saputra (EMPLOYEE)", "POST /accounts {EMPLOYEE, tc02.ditolak}"], "403 INSUFFICIENT_PERMISSION dan jumlah akun tetap", [
    [`status ${r2.status} ${r2.body && r2.body.code}`, r2.status === 403 && r2.body.code === "INSUFFICIENT_PERMISSION"],
    [`jumlah akun ${before} -> ${after}`, after === before],
  ]);

  // TC-03 batas: COO (non-admin, masih di dalam daftar izin) diizinkan; AM (tepat di luar daftar) ditolak
  before = (await listAccounts(admin)).length;
  const r3a = await call("POST", "/accounts", { token: coo, body: { employeeId: EMP_ID, roleCode: "EMPLOYEE", username: "tc03.coo" } });
  const r3b = await call("POST", "/accounts", { token: am, body: { employeeId: EMP_ID, roleCode: "EMPLOYEE", username: "tc03.am" } });
  after = (await listAccounts(admin)).length;
  record(
    "TC-03",
    "BR-01",
    "Batas",
    "Peran di batas daftar izin: COO diterima, AM ditolak",
    ["login yuril.salsabila (COO), POST /accounts {tc03.coo}", "login account.manager (AM), POST /accounts {tc03.am}"],
    "COO 201; AM 403; akun bertambah tepat 1",
    [
      [`COO status ${r3a.status}`, r3a.status === 201],
      [`AM status ${r3b.status}`, r3b.status === 403],
      [`jumlah akun ${before} -> ${after}`, after === before + 1],
    ],
  );

  // ---------------- BR-02: status akun menentukan login ----------------
  log("=== BR-02 Hanya akun berstatus active yang boleh login ===");
  const r4 = await login("dwi.saputra");
  record("TC-04", "BR-02", "Berhasil", "Akun active (dwi.saputra) login", ["POST /auth/login dwi.saputra"], "200 dengan accessToken", [
    [`status ${r4.status}`, r4.status === 200],
    ["accessToken ada", !!(r4.body && r4.body.accessToken)],
  ]);

  const r5 = await login("amaliyah");
  record("TC-05", "BR-02", "Ditolak", "Akun locked (amaliyah) login", ["POST /auth/login amaliyah (status locked di seed)"], "403 ACCOUNT_LOCKED tanpa token", [
    [`status ${r5.status} ${r5.body && r5.body.code}`, r5.status === 403 && r5.body.code === "ACCOUNT_LOCKED"],
    ["tidak ada accessToken", !(r5.body && r5.body.accessToken)],
  ]);

  // TC-06 batas transisi status: active -> inactive -> active
  const amId = (await login("account.manager")).body.accountId;
  const t6a = await call("PUT", `/accounts/${amId}`, { token: admin, body: { status: "inactive" } });
  const t6b = await login("account.manager");
  const t6c = await call("PUT", `/accounts/${amId}`, { token: admin, body: { status: "active" } });
  const t6d = await login("account.manager");
  record(
    "TC-06",
    "BR-02",
    "Batas",
    "Transisi status: akun yang baru dinonaktifkan langsung ditolak, setelah diaktifkan kembali berhasil",
    ["ADMIN PUT status inactive pada account.manager", "login account.manager", "ADMIN PUT status active", "login account.manager lagi"],
    "PUT 200; login saat inactive 403 ACCOUNT_INACTIVE; PUT 200; login setelah active 200",
    [
      [`PUT inactive ${t6a.status}`, t6a.status === 200],
      [`login inactive ${t6b.status} ${t6b.body && t6b.body.code}`, t6b.status === 403 && t6b.body.code === "ACCOUNT_INACTIVE"],
      [`PUT active ${t6c.status}`, t6c.status === 200],
      [`login active ${t6d.status}`, t6d.status === 200],
    ],
  );

  // ---------------- BR-03: validasi pembuatan akun ----------------
  log("=== BR-03 Akun baru wajib berperan salah satu dari 11 RoleCode dan berusername unik ===");
  before = (await listAccounts(admin)).length;
  const r7 = await call("POST", "/accounts", { token: admin, body: { employeeId: EMP_ID, roleCode: "CFO", username: "demo.cfo" } });
  after = (await listAccounts(admin)).length;
  const cfoId = r7.body && r7.body.accountId;
  record("TC-07", "BR-03", "Berhasil", "Buat akun CFO dengan username baru", ["POST /accounts {CFO, demo.cfo}"], "201, status active, akun bertambah 1", [
    [`status ${r7.status}`, r7.status === 201],
    [`status akun ${r7.body && r7.body.status}`, r7.body && r7.body.status === "active"],
    [`jumlah akun ${before} -> ${after}`, after === before + 1],
  ]);

  before = (await listAccounts(admin)).length;
  const r8 = await call("POST", "/accounts", { token: admin, body: { employeeId: EMP_ID, roleCode: "CFO", username: "demo.cfo" } });
  after = (await listAccounts(admin)).length;
  record("TC-08", "BR-03", "Ditolak", "Username sudah dipakai", ["POST /accounts {CFO, demo.cfo} untuk kedua kali"], "409 USERNAME_TAKEN dan jumlah akun tetap", [
    [`status ${r8.status} ${r8.body && r8.body.code}`, r8.status === 409 && r8.body.code === "USERNAME_TAKEN"],
    [`jumlah akun ${before} -> ${after}`, after === before],
  ]);

  before = (await listAccounts(admin)).length;
  const r9 = await call("POST", "/accounts", { token: admin, body: { employeeId: EMP_ID, roleCode: "SUPERUSER", username: "tc09.batas" } });
  after = (await listAccounts(admin)).length;
  record(
    "TC-09",
    "BR-03",
    "Batas",
    "roleCode di luar daftar 11 kode (nilai SUPERUSER)",
    ["POST /accounts {roleCode SUPERUSER, tc09.batas}"],
    "400 INVALID_ROLE_CODE dan jumlah akun tetap",
    [
      [`status ${r9.status} ${r9.body && (r9.body.code || r9.body.roleCode)}`, r9.status === 400 && r9.body.code === "INVALID_ROLE_CODE"],
      [`jumlah akun ${before} -> ${after}`, after === before],
    ],
    r9.status === 201 ? ["Server MENERIMA roleCode tidak sah (perilaku sebelum perbaikan)."] : [],
  );

  if (!ONLY_TC) {
    // ---------------- Jejak audit ----------------
    log("=== Pembuktian jejak audit ===");
    // AU-01: pembuatan akun (TC-07)
    const a1 = await audit(admin, `?objectId=${cfoId}`);
    const e1 = a1.body && a1.body.items && a1.body.items.find((e) => e.action === "ACCOUNT_CREATED");
    const iso = e1 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(e1.timestamp);
    record(
      "AU-01",
      "BR-03",
      "Audit pembuatan",
      "Pembuatan akun demo.cfo tercatat (TC-07)",
      [`GET /audit/events?objectId=${cfoId} sebagai ADMIN`],
      "Ada 1 peristiwa ACCOUNT_CREATED: aktor admin, objek akun, before kosong, after memuat role CFO, correlationId = X-Request-Id respons POST",
      [
        [`status ${a1.status}`, a1.status === 200],
        ["peristiwa ACCOUNT_CREATED ada", !!e1],
        ["aktor = admin", e1 && e1.actor.accountId === adminId && e1.actor.roleCode === "ADMIN"],
        ["objectId = akun baru", e1 && e1.objectId === cfoId],
        ["before null, after.roleCode CFO", e1 && e1.before === null && e1.after.roleCode === "CFO"],
        ["outcome SUCCESS", e1 && e1.outcome === "SUCCESS"],
        ["correlationId = X-Request-Id respons", e1 && e1.correlationId === r7.headers["x-request-id"]],
        ["waktu ISO 8601 UTC", !!iso],
      ],
      e1 ? [`eventId ${e1.eventId}; waktu ${e1.timestamp}; correlationId ${e1.correlationId}`] : [],
    );

    // AU-02: perubahan status (TC-06)
    const a2 = await audit(admin, `?objectId=${amId}&action=ACCOUNT_STATUS_CHANGED`);
    const ev2 = (a2.body && a2.body.items) || [];
    record(
      "AU-02",
      "BR-02",
      "Audit perubahan status",
      "Perubahan status account.manager tercatat dua kali (TC-06)",
      [`GET /audit/events?objectId=${amId}&action=ACCOUNT_STATUS_CHANGED`],
      "Dua peristiwa berurutan: active->inactive lalu inactive->active, aktor admin",
      [
        [`jumlah peristiwa ${ev2.length}`, ev2.length === 2],
        ["peristiwa 1 active->inactive", ev2[0] && ev2[0].before.status === "active" && ev2[0].after.status === "inactive"],
        ["peristiwa 2 inactive->active", ev2[1] && ev2[1].before.status === "inactive" && ev2[1].after.status === "active"],
        ["aktor admin", ev2.every((e) => e.actor.accountId === adminId)],
        ["urut waktu naik", ev2.length === 2 && ev2[0].timestamp <= ev2[1].timestamp],
        ["correlationId peristiwa 1 = X-Request-Id PUT", ev2[0] && ev2[0].correlationId === t6a.headers["x-request-id"]],
      ],
      ev2.map((e) => `eventId ${e.eventId}; ${e.before.status} -> ${e.after.status}; ${e.timestamp}`),
    );

    // AU-03: penolakan tidak mengubah data dan tidak menghasilkan audit sukses
    const succBefore = (await audit(admin, "?outcome=SUCCESS")).body.total;
    const cntBefore = (await listAccounts(admin)).length;
    const rd = await call("POST", "/accounts", { token: emp, body: { employeeId: EMP_ID, roleCode: "EMPLOYEE", username: "au03.ditolak" } });
    const cntAfter = (await listAccounts(admin)).length;
    const succAfter = (await audit(admin, "?outcome=SUCCESS")).body.total;
    const denied = (await audit(admin, `?outcome=DENIED&correlationId=${rd.headers["x-request-id"]}`)).body.items;
    record(
      "AU-03",
      "BR-01",
      "Audit penolakan",
      "EMPLOYEE ditolak: data tetap, tidak ada audit sukses palsu",
      ["POST /accounts sebagai dwi.saputra", "bandingkan jumlah akun dan jumlah peristiwa SUCCESS"],
      "403; jumlah akun tetap; peristiwa SUCCESS tidak bertambah; ada peristiwa DENIED dengan aktor dwi.saputra",
      [
        [`status ${rd.status}`, rd.status === 403],
        [`akun ${cntBefore} -> ${cntAfter}`, cntAfter === cntBefore],
        [`SUCCESS ${succBefore} -> ${succAfter}`, succAfter === succBefore],
        ["peristiwa DENIED ada, aktor EMPLOYEE", denied.length === 1 && denied[0].outcome === "DENIED" && denied[0].actor.accountId === empId && denied[0].reason === "INSUFFICIENT_PERMISSION"],
      ],
      denied.length ? [`eventId ${denied[0].eventId}; reason ${denied[0].reason}`] : [],
    );

    // AU-04: baca audit setelah restart + hak akses + tidak bisa diubah
    const idsBefore = (await audit(admin)).body.items.map((e) => e.eventId);
    await stopServer();
    await startServer();
    const admin2 = await tokenOf("super.admin"); // login ulang karena data akun di memori kembali ke seed
    const listAfterRestart = await listAccounts(admin2);
    const aR = await audit(admin2);
    const idsAfter = aR.body.items.map((e) => e.eventId);
    const sameEvents = idsBefore.length > 0 && idsBefore.every((id, i) => idsAfter[i] === id);
    const empRead = await call("GET", "/audit/events", { token: emp });
    const noTok = await call("GET", "/audit/events");
    const delByAdmin = await call("DELETE", `/audit/events/${idsAfter[0]}`, { token: admin2 });
    const putByAdmin = await call("PUT", `/audit/events/${idsAfter[0]}`, { token: admin2, body: { outcome: "SUCCESS" } });
    const delByEmp = await call("DELETE", `/audit/events/${idsAfter[0]}`, { token: emp });
    const stillThere = (await audit(admin2)).body.total;
    record(
      "AU-04",
      "Semua",
      "Ketahanan dan akses audit",
      "Audit dibaca setelah server dijalankan ulang; akses baca dan larangan ubah/hapus",
      ["catat eventId, restart server (berkas audit sama)", "GET /audit/events sebagai ADMIN", "GET sebagai EMPLOYEE dan tanpa token", "PUT/DELETE /audit/events/{id}"],
      "Semua peristiwa lama masih ada dengan urutan sama (padahal akun kembali ke seed); EMPLOYEE 403; tanpa token 401; ubah/hapus oleh ADMIN 405; oleh EMPLOYEE 403",
      [
        [`peristiwa sebelum ${idsBefore.length}, sesudah restart ${idsAfter.length}`, sameEvents && idsAfter.length >= idsBefore.length],
        [`akun kembali ke seed (${listAfterRestart.length} akun)`, listAfterRestart.length === seedCount],
        [`EMPLOYEE baca ${empRead.status}`, empRead.status === 403],
        [`tanpa token ${noTok.status}`, noTok.status === 401],
        [`DELETE oleh ADMIN ${delByAdmin.status} ${delByAdmin.body && delByAdmin.body.code}`, delByAdmin.status === 405 && delByAdmin.body.code === "AUDIT_IMMUTABLE"],
        [`PUT oleh ADMIN ${putByAdmin.status}`, putByAdmin.status === 405],
        [`DELETE oleh EMPLOYEE ${delByEmp.status}`, delByEmp.status === 403],
        [`total peristiwa tetap ${stillThere}`, stillThere === idsAfter.length],
      ],
      ["Keterbatasan: data akun tidak ikut tahan restart (masih in-memory); hanya audit yang tersimpan di berkas."],
    );

    // AU-05: kegagalan penulisan audit -> rollback
    const cnt5 = (await listAccounts(admin2)).length;
    const total5 = (await audit(admin2)).body.total;
    const f = await call("POST", "/accounts", { token: admin2, body: { employeeId: EMP_ID, roleCode: "PM", username: "au05.gagal" }, headers: { "X-Simulate-Audit-Failure": "1" } });
    const cnt5b = (await listAccounts(admin2)).length;
    const total5b = (await audit(admin2)).body.total;
    const exists = (await listAccounts(admin2)).some((a) => a.username === "au05.gagal");
    const retry = await call("POST", "/accounts", { token: admin2, body: { employeeId: EMP_ID, roleCode: "PM", username: "au05.gagal" } });
    const lastSucc = (await audit(admin2, `?objectId=${retry.body && retry.body.accountId}`)).body.items;
    record(
      "AU-05",
      "BR-03",
      "Kegagalan pencatatan",
      "Penulisan audit digagalkan secara terkendali: perubahan dibatalkan, pemulihan lewat percobaan ulang",
      ["POST /accounts dengan header X-Simulate-Audit-Failure: 1 (hanya aktif bila ENABLE_FAULT_INJECTION=1)", "periksa akun dan audit", "kirim ulang tanpa header"],
      "500 AUDIT_WRITE_FAILED; akun tidak dibuat; audit tidak bertambah; percobaan ulang normal 201 dengan audit SUCCESS",
      [
        [`status ${f.status} ${f.body && f.body.code}`, f.status === 500 && f.body.code === "AUDIT_WRITE_FAILED"],
        [`akun ${cnt5} -> ${cnt5b}`, cnt5b === cnt5 && !exists],
        [`audit ${total5} -> ${total5b}`, total5b === total5],
        [`ulang normal ${retry.status}`, retry.status === 201],
        ["audit SUCCESS untuk akun hasil ulang", lastSucc.length === 1 && lastSucc[0].outcome === "SUCCESS"],
      ],
      ["Kebijakan: audit ditulis lebih dulu; bila gagal, perubahan tidak diterapkan (rollback). Keterbatasan: simulasi lewat header uji, bukan kegagalan disk sungguhan."],
    );

    // AU-06: retry dengan Idempotency-Key
    const key = "uji-minggu9-" + Date.now();
    const cnt6 = (await listAccounts(admin2)).length;
    const p1 = await call("POST", "/accounts", { token: admin2, body: { employeeId: EMP_ID, roleCode: "TW", username: "au06.retry" }, headers: { "Idempotency-Key": key } });
    const p2 = await call("POST", "/accounts", { token: admin2, body: { employeeId: EMP_ID, roleCode: "TW", username: "au06.retry" }, headers: { "Idempotency-Key": key } });
    const cnt6b = (await listAccounts(admin2)).length;
    const ev6 = (await audit(admin2, `?objectId=${p1.body && p1.body.accountId}`)).body.items;
    record(
      "AU-06",
      "BR-03",
      "Permintaan diulang",
      "Permintaan yang sama dikirim dua kali dengan Idempotency-Key: tidak ada akun ganda",
      ["POST /accounts {TW, au06.retry} + Idempotency-Key", "kirim ulang persis sama"],
      "Keduanya 201 dengan accountId sama; respons kedua berheader Idempotent-Replay; akun bertambah 1; audit: 1 SUCCESS dan 1 REPLAYED",
      [
        [`status ${p1.status} / ${p2.status}`, p1.status === 201 && p2.status === 201],
        ["accountId sama", p1.body.accountId === p2.body.accountId],
        ["header Idempotent-Replay pada ulangan", p2.headers["idempotent-replay"] === "true"],
        [`akun ${cnt6} -> ${cnt6b}`, cnt6b === cnt6 + 1],
        ["audit 1 SUCCESS + 1 REPLAYED", ev6.filter((e) => e.outcome === "SUCCESS").length === 1 && ev6.filter((e) => e.outcome === "REPLAYED").length === 1],
      ],
      ["Keterbatasan: kunci idempotensi disimpan di memori, hilang saat server restart."],
    );
  }

  const total = results.length;
  const passed = results.filter((r) => r.ok).length;
  log(`Ringkasan: total ${total}; lulus ${passed}; gagal ${total - passed}${ONLY_TC ? " (hanya TC-01..TC-09)" : ""}`);
  results.filter((r) => !r.ok).forEach((r) => log(`  GAGAL: ${r.id}`));

  await stopServer();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join("\n") + "\n");
  fs.writeFileSync(OUT.replace(/\.txt$/, ".json"), JSON.stringify({ label: LABEL, startedAt: started.toISOString(), total, passed, results }, null, 2));
  if (!ONLY_TC) {
    // Salinan berkas audit yang dihasilkan uji, sebagai bukti penyimpanan (tanpa data rahasia).
    fs.copyFileSync(AUDIT_FILE, OUT.replace(/hasil-uji\.txt$/, "audit-log-contoh.jsonl").replace(/\.txt$/, ".jsonl"));
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  HEAD;
  process.exit(total === passed ? 0 : 1);
}

main().catch(async (e) => {
  console.error("Uji berhenti:", e.message);
  await stopServer();
  process.exit(2);
});

http.globalAgent.destroy(); // tutup koneksi keep-alive agar proses berhenti bersih di Windows
process.exitCode = total === passed ? 0 : 1;

main().catch(async (e) => {
  console.error("Uji berhenti:", e.message);
  await stopServer();
  http.globalAgent.destroy();
  process.exitCode = 2;
});
