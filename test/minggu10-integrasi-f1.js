// Uji integrasi F-1 Identitas sebagai PRODUSEN identitas/hak akses (Tugas Minggu 10).
//
// F-1 menyediakan POST /auth/verify-token dan GET /identity/accounts/{id} untuk layanan lain.
// Skrip ini menjalankan server F-1 sendiri (proses anak, berkas audit sementara) dan memakai
// SIMULASI KONSUMEN (fungsi consumerCheck di bawah) yang meniru middleware 401/403 layanan lain.
// Konsumen di sini adalah simulasi, bukan layanan kelompok lain; hasilnya diberi label demikian.
//
// Pemakaian:
//   node test/minggu10-integrasi-f1.js
//   SERVER_FILE=demo/local-server.v0.7.0.baseline.js OUT=bukti/minggu10/sebelum-perbaikan.txt node test/minggu10-integrasi-f1.js
//   (jangan jalankan polos bila tidak ingin menimpa bukti; gunakan OUT=... ke folder lain)
//
// Semua data fiktif. Token disamarkan pada keluaran.

const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const jwt = require("jsonwebtoken");

const ROOT = path.join(__dirname, "..");
const SERVER_FILE = process.env.SERVER_FILE || path.join(ROOT, "demo/local-server.js");
const LABEL = process.env.LABEL || "versi tugas (server saat ini)";
const PORT = Number(process.env.TEST_PORT) || 4112;
const OUT = process.env.OUT || path.join(ROOT, "bukti/minggu10/hasil-uji.txt");
const PASS = "Password123!";
const SECRET = "uji-minggu10-bukan-rahasia-asli-0123456789";
const CONSUMER_TIMEOUT_MS = 3000;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "f1-int-"));
const AUDIT_FILE = path.join(tmpDir, "audit-log.jsonl");

let child = null;
const lines = [];
const results = [];
const log = (s = "") => {
  lines.push(s);
  console.log(s);
};
const mask = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === "accessToken" && typeof v === "string" ? v.slice(0, 14) + "...[disamarkan]" : v)));

function startServer() {
  return new Promise((resolve, reject) => {
    child = spawn(process.execPath, [SERVER_FILE], {
      env: { ...process.env, PORT: String(PORT), AUDIT_FILE, JWT_SECRET: SECRET },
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

function call(method, urlPath, { token, body, headers = {}, timeout } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        host: "127.0.0.1",
        port: PORT,
        path: urlPath,
        method,
        agent: false,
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
    if (timeout) req.setTimeout(timeout, () => req.destroy(new Error("TIMEOUT")));
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

async function tokenOf(username) {
  const r = await call("POST", "/auth/login", { body: { emailOrUsername: username, password: PASS } });
  if (r.status !== 200) throw new Error(`login ${username} gagal: ${r.status}`);
  return r.body.accessToken;
}

// ---- SIMULASI KONSUMEN: meniru middleware layanan lain yang memanggil F-1 --------------------
// Aturan: 200 -> izinkan; 401 -> tolak 401; 403 -> tolak 403; F-1 tidak terjangkau/timeout -> tolak 503
// (gagal-tertutup, tidak pernah mengizinkan tanpa jawaban F-1).
async function consumerCheck(token, requestId) {
  const t0 = Date.now();
  try {
    const r = await call("POST", "/api/v1/auth/verify-token", { token, headers: requestId ? { "X-Request-Id": requestId } : {}, timeout: CONSUMER_TIMEOUT_MS });
    const ms = Date.now() - t0;
    if (r.status === 200) return { allow: true, http: 200, pelaku: r.body.accountId, employeeId: r.body.employeeId, roleCode: r.body.roleCode, ms, raw: r };
    return { allow: false, http: r.status, code: r.body && r.body.code, ms, raw: r };
  } catch (e) {
    return { allow: false, http: 503, code: "IDENTITY_SERVICE_UNAVAILABLE", ms: Date.now() - t0, error: e.message };
  }
}

function record(id, kind, title, steps, expected, checks, extra = []) {
  const ok = checks.every((c) => c[1]);
  results.push({ id, kind, ok });
  log(`[${ok ? "LULUS" : "GAGAL"}] ${id} (${kind}) ${title}`);
  steps.forEach((s) => log(`        langkah : ${s}`));
  log(`        harapan : ${expected}`);
  checks.forEach((c) => log(`        ${c[1] ? "ok   " : "SALAH"}   : ${c[0]}`));
  extra.forEach((e) => log(`        catatan : ${e}`));
  log("");
}

const ids = (r) => (r.body && r.body.items ? r.body.items : []);

async function main() {
  const started = new Date();
  const wib = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "full", timeStyle: "long" }).format(started);
  const pkgVersion = require("../package.json").version;
  log("Uji integrasi F-1 Identitas sebagai produsen -- Minggu 10");
  log(`Label    : ${LABEL}`);
  log(`Server   : ${path.relative(ROOT, SERVER_FILE) || SERVER_FILE} (port ${PORT}); versi package.json ${pkgVersion}; berkas audit sementara`);
  log(`Waktu uji: ${wib} (UTC ${started.toISOString()})`);
  log("Mode     : produsen F-1 = server demo NYATA; konsumen = SIMULASI (consumerCheck), bukan layanan kelompok lain; data fiktif");
  log("");

  await startServer();
  const admin = await tokenOf("super.admin");
  const emp = await tokenOf("dwi.saputra");
  const am = await tokenOf("account.manager");
  const coo = await tokenOf("yuril.salsabila");
  const COO_ID = "01929b4a-71f0-7c10-9a3d-5e2b8f1c4d60";
  const AM_ID = "01929b4a-d456-72aa-8c67-5f6a708192a3";
  const DWI_ID = "01929b4a-83a1-7d55-8b12-9f7c2e4a6b10";
  const DWI_EMP = "01929b4a-5f10-7a22-9d44-3c8f1b2e7a92";
  const tag = Date.now().toString(36);

  // INT-01: alur berhasil
  const rid1 = `int01-${tag}`;
  const c1 = await consumerCheck(emp, rid1);
  const idn = await call("GET", `/identity/accounts/${DWI_ID}`, { token: emp });
  record(
    "INT-01",
    "Alur berhasil",
    "Token pegawai diverifikasi F-1; konsumen mendapat pelaku, employeeId, dan peran yang cocok dengan data identitas",
    ["login dwi.saputra (EMPLOYEE)", `konsumen: POST /api/v1/auth/verify-token (X-Request-Id ${rid1})`, `konsumen: GET /identity/accounts/${DWI_ID}`],
    "200 {valid, accountId, employeeId, roleCode EMPLOYEE, status active}; accountId dan employeeId sama dengan data identitas; X-Request-Id dikembalikan",
    [
      [`verify-token ${c1.http}`, c1.http === 200],
      [`accountId ${c1.pelaku}`, c1.pelaku === DWI_ID],
      [`employeeId ${c1.employeeId}`, c1.employeeId === DWI_EMP],
      [`roleCode ${c1.roleCode}`, c1.roleCode === "EMPLOYEE"],
      ["status active pada respons verify-token", !!c1.raw && c1.raw.body.status === "active"],
      ["employeeId sama dengan GET /identity", idn.status === 200 && idn.body.employeeId === c1.employeeId && idn.body.accountId === c1.pelaku],
      ["X-Request-Id dikembalikan", !!c1.raw && c1.raw.headers["x-request-id"] === rid1],
      [`keputusan konsumen: izinkan, pelaku ${c1.pelaku}`, c1.allow === true],
    ],
    ["Konsumen adalah simulasi. Titik terakhir: F-1 menjawab; pencocokan dengan master SDM F-2 belum diuji (F-2 belum terhubung)."],
  );

  // INT-02: ditolak / ID tidak dikenal
  const rid2 = `int02-${tag}`;
  const none = await consumerCheck(undefined, rid2);
  const bad = await consumerCheck("token.acak.rusak");
  const expired = await consumerCheck(jwt.sign({ accountId: DWI_ID, roleCode: "EMPLOYEE" }, SECRET, { expiresIn: -10 }));
  const ghostId = "01929b4a-0000-7000-8000-000000000000";
  const ghost = await consumerCheck(jwt.sign({ accountId: ghostId, roleCode: "ADMIN" }, SECRET, { expiresIn: 600 }));
  const cntBefore = (await call("GET", "/accounts", { token: admin })).body.length;
  const forbid = await call("GET", "/audit/events", { token: emp });
  const forbidCreate = await call("POST", "/accounts", { token: emp, body: { employeeId: DWI_EMP, roleCode: "ADMIN", username: "int02.liar" } });
  const cntAfter = (await call("GET", "/accounts", { token: admin })).body.length;
  const unknown = await call("GET", `/identity/accounts/${ghostId}`, { token: emp });
  record(
    "INT-02",
    "Gagal atau ditolak",
    "Token tidak sah, akun tidak dikenal, dan peran tidak berhak ditolak tanpa mengubah data",
    [
      "verify-token tanpa token, token rusak, token kedaluwarsa",
      "verify-token untuk token bertanda tangan sah tetapi accountId yang tidak ada",
      "EMPLOYEE membaca /audit/events dan membuat akun ADMIN",
      "GET /identity/accounts/{id tidak dikenal}",
    ],
    "401 INVALID_TOKEN untuk tiga token tidak sah dan akun yang tidak ada; 403 untuk peran tidak berhak; 404 ACCOUNT_NOT_FOUND untuk ID tidak dikenal; jumlah akun tetap",
    [
      [`tanpa token ${none.http} ${none.code}`, none.http === 401 && none.code === "INVALID_TOKEN"],
      [`token rusak ${bad.http}`, bad.http === 401],
      [`kedaluwarsa ${expired.http}`, expired.http === 401],
      [`akun tidak ada (token sah) ${ghost.http}; keputusan konsumen izinkan=${ghost.allow}`, ghost.http === 401 && ghost.allow === false],
      [`EMPLOYEE baca audit ${forbid.status}`, forbid.status === 403],
      [`EMPLOYEE buat akun ${forbidCreate.status} ${forbidCreate.body && forbidCreate.body.code}`, forbidCreate.status === 403 && forbidCreate.body.code === "INSUFFICIENT_PERMISSION"],
      [`jumlah akun ${cntBefore} -> ${cntAfter}`, cntAfter === cntBefore],
      [`ID tidak dikenal ${unknown.status} ${unknown.body && unknown.body.code}`, unknown.status === 404 && unknown.body.code === "ACCOUNT_NOT_FOUND"],
    ],
    ["Konsumen adalah simulasi: referensi pelaku tidak dibentuk bila F-1 menolak atau tidak mengenal ID."],
  );

  // INT-03: perubahan status sumber -> token lama
  const adminCall = (method, p, body, rid) => call(method, p, { token: admin, body, headers: rid ? { "X-Request-Id": rid } : {} });
  const before3 = await consumerCheck(am);
  const ridOff = `int03a-${tag}`;
  const ridOn = `int03b-${tag}`;
  const off = await adminCall("PUT", `/accounts/${AM_ID}`, { status: "inactive" }, ridOff);
  const during = await consumerCheck(am);
  const idnOff = await call("GET", `/identity/accounts/${AM_ID}`, { token: emp });
  const on = await adminCall("PUT", `/accounts/${AM_ID}`, { status: "active" }, ridOn);
  const after3 = await consumerCheck(am);
  // token COO yang masih berlaku, tetapi akun COO dinonaktifkan: tidak boleh bisa membuat akun lagi
  const cooCnt0 = (await call("GET", "/accounts", { token: admin })).body.length;
  await adminCall("PUT", `/accounts/${COO_ID}`, { status: "inactive" });
  const cooBlocked = await call("POST", "/accounts", { token: coo, body: { employeeId: DWI_EMP, roleCode: "EMPLOYEE", username: `int03.coo-${tag}` } });
  const cooCnt1 = (await call("GET", "/accounts", { token: admin })).body.length;
  await adminCall("PUT", `/accounts/${COO_ID}`, { status: "active" });
  const ev3 = ids(await call("GET", `/audit/events?objectId=${AM_ID}&action=ACCOUNT_STATUS_CHANGED&order=asc`, { token: admin }));
  record(
    "INT-03",
    "Perubahan sumber (status)",
    "Akun dinonaktifkan oleh admin: token lama yang belum kedaluwarsa tidak lagi diterima konsumen",
    [
      "konsumen verifikasi token account.manager (active)",
      `admin PUT /accounts/${AM_ID} {status inactive} (X-Request-Id ${ridOff})`,
      "konsumen verifikasi token yang SAMA",
      "GET /identity/accounts/{id}",
      `admin PUT {status active} (X-Request-Id ${ridOn})`,
      "konsumen verifikasi token yang sama lagi",
      "baca audit objek tersebut",
      "akun COO dinonaktifkan; token COO lama mencoba POST /accounts",
    ],
    "sebelum 200; saat inactive 403 ACCOUNT_INACTIVE dan keputusan tolak; identitas menampilkan inactive; sesudah diaktifkan 200; audit memuat dua perubahan dengan correlationId sesuai X-Request-Id",
    [
      [`sebelum ${before3.http}`, before3.http === 200],
      [`PUT inactive ${off.status}`, off.status === 200],
      [`saat inactive ${during.http} ${during.code || ""}; keputusan konsumen izinkan=${during.allow}`, during.http === 403 && during.code === "ACCOUNT_INACTIVE" && during.allow === false],
      [`GET /identity menampilkan status ${idnOff.body && idnOff.body.status}`, idnOff.status === 200 && idnOff.body.status === "inactive"],
      [`PUT active ${on.status}`, on.status === 200],
      [`sesudah diaktifkan ${after3.http}`, after3.http === 200],
      ["audit: 2 peristiwa ACCOUNT_STATUS_CHANGED (active->inactive->active)", ev3.length === 2 && ev3[0].after.status === "inactive" && ev3[1].after.status === "active"],
      ["audit: correlationId sama dengan X-Request-Id", ev3.length === 2 && ev3[0].correlationId === ridOff && ev3[1].correlationId === ridOn],
      [`token COO dari akun inactive mencoba membuat akun: ${cooBlocked.status}; jumlah akun ${cooCnt0} -> ${cooCnt1}`, cooBlocked.status === 401 && cooCnt1 === cooCnt0],
    ],
    [
      "Sebelum perbaikan (v0.7.0) verify-token dan endpoint F-1 lain hanya memeriksa tanda tangan dan masa berlaku token, sehingga akun nonaktif tetap dijawab 200 dan token COO nonaktif masih bisa membuat akun (lihat sebelum-perbaikan.txt).",
    ],
  );

  // INT-04: perubahan peran sumber -> peran pada verify-token
  const ridRole = `int04-${tag}`;
  const roleChg = await adminCall("PUT", `/accounts/${AM_ID}`, { roleCode: "PM" }, ridRole);
  const roleSeen = await consumerCheck(am);
  const roleBack = await adminCall("PUT", `/accounts/${AM_ID}`, { roleCode: "AM" });
  const roleSeen2 = await consumerCheck(am);
  // COO diturunkan menjadi EMPLOYEE: token COO lama tidak boleh lagi bisa membuat akun
  await adminCall("PUT", `/accounts/${COO_ID}`, { roleCode: "EMPLOYEE" });
  const cooDemoted = await call("POST", "/accounts", { token: coo, body: { employeeId: DWI_EMP, roleCode: "EMPLOYEE", username: `int04.coo-${tag}` } });
  await adminCall("PUT", `/accounts/${COO_ID}`, { roleCode: "COO" });
  const ev4 = ids(await call("GET", `/audit/events?objectId=${AM_ID}&action=ACCOUNT_ROLE_CHANGED&order=asc`, { token: admin }));
  record(
    "INT-04",
    "Perubahan sumber (peran)",
    "Peran akun diubah admin: konsumen menerima peran terkini, bukan peran saat token diterbitkan",
    [
      `admin PUT /accounts/${AM_ID} {roleCode PM} (X-Request-Id ${ridRole})`,
      "konsumen verifikasi token lama (diterbitkan saat AM)",
      "admin mengembalikan ke AM; konsumen verifikasi lagi",
      "baca audit",
      "admin menurunkan COO ke EMPLOYEE; token COO lama mencoba POST /accounts; peran dikembalikan",
    ],
    "verify-token menjawab 200 dengan roleCode PM setelah perubahan, lalu AM setelah dikembalikan; audit ACCOUNT_ROLE_CHANGED tercatat",
    [
      [`PUT PM ${roleChg.status}`, roleChg.status === 200],
      [`peran yang dilihat konsumen setelah perubahan: ${roleSeen.roleCode}`, roleSeen.http === 200 && roleSeen.roleCode === "PM"],
      [`dikembalikan ${roleBack.status}; peran terlihat ${roleSeen2.roleCode}`, roleBack.status === 200 && roleSeen2.roleCode === "AM"],
      ["audit: 2 peristiwa ACCOUNT_ROLE_CHANGED (AM->PM->AM)", ev4.length === 2 && ev4[0].after.roleCode === "PM" && ev4[1].after.roleCode === "AM"],
      ["audit: correlationId peristiwa pertama sama dengan X-Request-Id", ev4.length === 2 && ev4[0].correlationId === ridRole],
      [`token COO lama setelah COO diturunkan ke EMPLOYEE mencoba POST /accounts: ${cooDemoted.status}`, cooDemoted.status === 403],
    ],
    ["Sebelum perbaikan (v0.7.0) endpoint F-1 lain memakai peran dari isi token sehingga token COO lama tetap bisa membuat akun (lihat sebelum-perbaikan.txt)."],
  );

  // INT-05: F-1 tidak dapat dihubungi (dijalankan terakhir; server dimatikan)
  await stopServer();
  const down = await consumerCheck(emp);
  record(
    "INT-05",
    "Layanan mati / timeout",
    "F-1 tidak dapat dihubungi: konsumen membatasi waktu tunggu dan menolak, tidak mengizinkan akses",
    ["server F-1 dimatikan", `konsumen memanggil verify-token dengan batas waktu ${CONSUMER_TIMEOUT_MS} ms`],
    `konsumen menolak dengan 503 IDENTITY_SERVICE_UNAVAILABLE dalam ${CONSUMER_TIMEOUT_MS} ms; tidak pernah memberi izin`,
    [
      [`keputusan konsumen ${down.http} ${down.code}`, down.http === 503 && down.code === "IDENTITY_SERVICE_UNAVAILABLE"],
      [`durasi ${down.ms} ms`, down.ms <= CONSUMER_TIMEOUT_MS + 500],
      ["akses tidak diizinkan", down.allow === false],
    ],
    [`Penyebab teknis pada simulasi: ${down.error}. Perilaku 503 adalah aturan simulasi konsumen, bukan respons F-1.`],
  );

  const total = results.length;
  const passed = results.filter((r) => r.ok).length;
  log(`Ringkasan: total ${total}; lulus ${passed}; gagal ${total - passed}; skenario dengan produsen F-1 nyata ${total}; konsumen simulasi ${total}`);
  results.filter((r) => !r.ok).forEach((r) => log(`  GAGAL: ${r.id}`));

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join("\n") + "\n");
  fs.writeFileSync(OUT.replace(/\.txt$/, ".json"), JSON.stringify({ label: LABEL, startedAt: started.toISOString(), total, passed, results }, null, 2));
  if (/hasil-uji\.txt$/.test(OUT)) fs.copyFileSync(AUDIT_FILE, OUT.replace(/hasil-uji\.txt$/, "audit-log-contoh.jsonl"));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  http.globalAgent.destroy();
  process.exitCode = total === passed ? 0 : 1;
}

main().catch(async (e) => {
  console.error("Uji berhenti:", e.message);
  await stopServer();
  http.globalAgent.destroy();
  process.exitCode = 2;
});
