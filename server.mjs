// MCP Server — Website ICU untuk Xiaozhi (ruang tunggu ICU)
// Jalankan:  npm install  lalu  npm start
// Endpoint untuk Console Xiaozhi:
//   Streamable HTTP : POST https://ALAMAT-KAMU/mcp
//   SSE (lama)      : GET  https://ALAMAT-KAMU/sse  +  POST /messages?sessionId=...
// Token (opsional): isi MCP_TOKEN di .env, lalu tempel token yang sama di Console Xiaozhi.
// Data dibaca dari data.json — file inilah yang diisi perawat tiap shift.
// PENTING: hanya data singkat per kode bed / inisial. Jangan isi nama lengkap,
// NIK, atau isi rekam medis. Xiaozhi hanya menjawab dari data ini.

import express from "express";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const TOKEN = process.env.MCP_TOKEN || "";

async function loadData() {
  const raw = await readFile(join(__dirname, "data.json"), "utf-8");
  return JSON.parse(raw);
}

function guardrailText() {
  return "Sumber: data shift terakhir yang diisi perawat di website ICU. " +
    "Jika data belum tersedia, katakan data shift ini belum tersedia dan sarankan bertanya ke perawat jaga. " +
    "Untuk diagnosis, obat, dosis, prognosis, atau keputusan medis, arahkan keluarga ke perawat / dokter jaga — jangan menjawabnya.";
}

function createServer() {
  const server = new McpServer({ name: "icu-waiting-room", version: "1.2.0" });

  server.tool(
    "get_kondisi_pasien",
    "Ambil kondisi singkat pasien dari shift terakhir. Isi bed_code untuk satu bed, kosongkan untuk semua bed. Hanya per kode bed / inisial, tanpa nama lengkap atau NIK. " + guardrailText(),
    { bed_code: z.string().optional().describe("Contoh: Bed 3") },
    async ({ bed_code }) => {
      const d = await loadData();
      const s = d.shift_terakhir;
      if (!s || !s.pasien?.length) {
        return { content: [{ type: "text", text: "Data shift ini belum tersedia. Silakan tanya ke perawat jaga." }] };
      }
      const list = bed_code
        ? s.pasien.filter((p) => p.bed_code.toLowerCase() === bed_code.toLowerCase())
        : s.pasien;
      if (!list.length) {
        return { content: [{ type: "text", text: `Tidak ada data untuk ${bed_code} pada shift terakhir (${s.shift}, ${s.date}, perawat jaga: ${s.perawat_jaga}). Silakan tanya ke perawat jaga.` }] };
      }
      const text = list.map((p) =>
        `${p.bed_code} (${p.inisial}): status ${p.status}. ${p.ringkasan}`
      ).join("\n") + `\n\nShift: ${s.shift}, ${s.date}. Perawat jaga: ${s.perawat_jaga}.`;
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "get_tata_tertib_icu",
    "Ambil tata tertib ICU: jam besuk, jumlah pengunjung, larangan, dan aturan lain yang diisi perawat. " + guardrailText(),
    {},
    async () => {
      const d = await loadData();
      const text = (d.tata_tertib_icu || []).map((r) => `- ${r.title}: ${r.text}`).join("\n")
        || "Tata tertib ICU belum diisi. Silakan tanya ke perawat jaga.";
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "get_cuci_tangan_6_langkah",
    "Ambil 6 langkah cuci tangan yang benar sesuai SOP RS.",
    {},
    async () => {
      const d = await loadData();
      const text = (d.cuci_tangan_6_langkah || [])
        .map((s) => `${s.langkah}. ${s.text}`).join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "get_momen_cuci_tangan",
    "Ambil 5 momen cuci tangan (kapan harus cuci tangan).",
    {},
    async () => {
      const d = await loadData();
      const text = (d.momen_cuci_tangan || [])
        .map((m) => `${m.momen}. ${m.text}`).join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "get_berita_rs",
    "Ambil berita terbaru seputar RS.",
    { limit: z.number().int().min(1).max(10).optional().describe("Jumlah berita, default 5") },
    async ({ limit = 5 }) => {
      const d = await loadData();
      const items = (d.berita_rs || []).slice(0, limit);
      if (!items.length) return { content: [{ type: "text", text: "Belum ada berita RS terbaru." }] };
      const text = items.map((n) => `- ${n.title} (${n.date}): ${n.text}`).join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "get_musik_penenang",
    "Ambil daftar musik penenang untuk ruang tunggu ICU: judul, kategori (Piano / Suara alam / Murottal / Lagu favorit) dan link YouTube untuk diputar streaming. Bukan file mp3. " + guardrailText(),
    { kategori: z.string().optional().describe("Contoh: Piano, Suara alam, Murottal, atau Lagu favorit") },
    async ({ kategori }) => {
      const d = await loadData();
      const items = (d.musik_penenang || []).filter((m) => !kategori || (m.kategori || "").toLowerCase() === kategori.toLowerCase());
      if (!items.length) return { content: [{ type: "text", text: "Daftar musik penenang belum diisi. Silakan tanya ke perawat jaga." }] };
      const text = items.map((m) => `- ${m.judul} (${m.kategori || "Musik"}): ${m.url}`).join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  return server;
}

// --- Dashboard perawat (kotak isian di HP) ---
// Halaman HTML dashboard ada di konstanta DASHBOARD_HTML di bawah.
// Form diisi dari HP, disimpan ke data.json, dan langsung dipakai Xiaozhi.
// Token yang dipakai sama dengan MCP_TOKEN.
const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dashboard ICU — RSUD Koja</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: #f2f5f7; color: #1c2b33; }
  header { background: #0e7490; color: #fff; padding: 16px; }
  header h1 { margin: 0; font-size: 20px; }
  header p { margin: 4px 0 0; font-size: 13px; opacity: .9; }
  main { max-width: 720px; margin: 0 auto; padding: 16px 12px 40px; }
  .card { background: #fff; border-radius: 12px; padding: 16px; margin-bottom: 14px; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
  .card h2 { margin: 0 0 12px; font-size: 17px; color: #0e7490; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 10px 0 4px; }
  input, select, textarea { width: 100%; padding: 10px; font-size: 15px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; }
  textarea { min-height: 64px; resize: vertical; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .bed { border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px; margin-bottom: 10px; background: #f8fafc; }
  .bed h3 { margin: 0 0 6px; font-size: 15px; }
  button { width: 100%; padding: 14px; font-size: 16px; font-weight: 700; color: #fff; background: #0e7490; border: 0; border-radius: 10px; cursor: pointer; }
  button.secondary { background: #64748b; margin-top: 8px; }
  button:disabled { opacity: .6; }
  #msg { display: none; padding: 12px; border-radius: 10px; margin-bottom: 14px; font-size: 14px; }
  #msg.ok { display: block; background: #dcfce7; color: #166534; }
  #msg.err { display: block; background: #fee2e2; color: #991b1b; }
  .hint { font-size: 13px; color: #64748b; line-height: 1.5; }
  #form { display: none; }
</style>
</head>
<body>
<header>
  <h1>Dashboard ICU — RSUD Koja</h1>
  <p>Isi data tiap shift. Setelah disimpan, Xiaozhi di ruang tunggu langsung menjawab dari data ini.</p>
</header>
<main>
  <div id="msg"></div>
  <div class="card" id="login">
    <h2>Masuk Dashboard</h2>
    <p class="hint">Masukkan token yang sama seperti <b>MCP_TOKEN</b> di Railway. Token hanya dipakai untuk membuka dan menyimpan data ini.</p>
    <label for="token">Token</label>
    <input type="password" id="token" placeholder="Token MCP_TOKEN" autocomplete="off">
    <div style="height:10px"></div>
    <button id="btnLogin" type="button">Buka Dashboard</button>
  </div>
  <form id="form">
    <div class="card">
      <h2>Shift</h2>
      <div class="row">
        <div><label for="date">Tanggal</label><input type="date" id="date"></div>
        <div><label for="shift">Shift</label>
          <select id="shift"><option>Pagi</option><option>Sore</option><option>Malam</option></select>
        </div>
      </div>
      <label for="perawat">Perawat jaga</label>
      <input type="text" id="perawat" placeholder="Contoh: Yuli">
    </div>
    <div class="card">
      <h2>Kondisi Pasien per Bed</h2>
      <p class="hint">Isi singkat saja. Jangan isi nama lengkap, NIK, atau isi rekam medis. Baris yang kode bed-nya kosong akan diabaikan.</p>
      <div id="beds"></div>
    </div>
    <div class="card">
      <h2>Tata Tertib ICU</h2>
      <div id="rules"></div>
    </div>
    <div class="card">
      <h2>Berita RS</h2>
      <label for="newsTitle">Judul</label>
      <input type="text" id="newsTitle">
      <label for="newsDate">Tanggal</label>
      <input type="date" id="newsDate">
      <label for="newsText">Isi berita</label>
      <textarea id="newsText"></textarea>
    </div>
    <div class="card">
      <h2>Musik Penenang</h2>
      <p class="hint">Daftar link YouTube untuk diputar streaming di ruang tunggu (bukan file mp3). Baris yang judulnya kosong akan diabaikan. Volume pelan saja.</p>
      <div id="music"></div>
    </div>
    <button id="btnSave" type="submit">Simpan Data Shift</button>
    <button class="secondary" id="btnExport" type="button">Unduh data.json (untuk disimpan ke GitHub)</button>
    <p class="hint">Catatan: perubahan di sini langsung dipakai Xiaozhi. Supaya data tidak kembali ke versi lama saat Railway deploy ulang, unduh <b>data.json</b> di atas lalu upload ke GitHub repo <b>icu-xiaozhi-mcp</b> (ganti file lama).</p>
  </form>
</main>
<script>
let token = "";
const $ = (id) => document.getElementById(id);
const msg = $("msg");
function showMsg(text, ok) {
  msg.textContent = text;
  msg.className = ok ? "ok" : "err";
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function esc(v) { return (v == null ? "" : String(v)); }
function bedRow(i, p) {
  p = p || {};
  const div = document.createElement("div");
  div.className = "bed";
  div.innerHTML =
    "<h3>Bed " + (i + 1) + "</h3>" +
    '<div class="row"><div><label>Kode bed</label><input data-f="bed_code" placeholder="Bed 3"></div>' +
    '<div><label>Inisial pasien</label><input data-f="inisial" placeholder="Tn. Y"></div></div>' +
    '<label>Status</label><select data-f="status"><option>Stabil</option><option>Membaik</option><option>Dalam pemantauan</option><option>Kritis</option></select>' +
    '<label>Ringkasan singkat</label><textarea data-f="ringkasan" placeholder="Kondisi stabil, tanda vital dalam batas normal."></textarea>';
  div.querySelector('[data-f="bed_code"]').value = esc(p.bed_code);
  div.querySelector('[data-f="inisial"]').value = esc(p.inisial);
  div.querySelector('[data-f="status"]').value = esc(p.status) || "Stabil";
  div.querySelector('[data-f="ringkasan"]').value = esc(p.ringkasan);
  return div;
}
function ruleRow(i, r) {
  r = r || {};
  const div = document.createElement("div");
  div.innerHTML =
    '<label>Aturan ' + (i + 1) + ' — judul</label><input data-f="title" placeholder="Jam besuk">' +
    '<label>Isi aturan</label><textarea data-f="text" placeholder="Jam besuk pukul 17.00-19.00 WIB."></textarea>';
  div.querySelector('[data-f="title"]').value = esc(r.title);
  div.querySelector('[data-f="text"]').value = esc(r.text);
  return div;
}
function musicRow(i, m) {
  m = m || {};
  const div = document.createElement("div");
  div.className = "bed";
  div.innerHTML =
    "<h3>Musik " + (i + 1) + "</h3>" +
    '<label>Judul</label><input data-f="judul" placeholder="Piano klasik yang tenang">' +
    '<label>Kategori</label><select data-f="kategori"><option>Piano</option><option>Suara alam</option><option>Murottal</option><option>Lagu favorit</option></select>' +
    '<label>Link YouTube</label><input data-f="url" placeholder="https://www.youtube.com/watch?v=...">';
  div.querySelector('[data-f="judul"]').value = esc(m.judul);
  div.querySelector('[data-f="kategori"]').value = esc(m.kategori) || "Piano";
  div.querySelector('[data-f="url"]').value = esc(m.url);
  return div;
}
async function loadData() {
  const res = await fetch("/dashboard/data?token=" + encodeURIComponent(token));
  if (!res.ok) throw new Error("Token salah atau server bermasalah (" + res.status + ").");
  const d = await res.json();
  const s = d.shift_terakhir || {};
  $("date").value = esc(s.date);
  $("shift").value = esc(s.shift) || "Pagi";
  $("perawat").value = esc(s.perawat_jaga);
  const beds = $("beds"); beds.innerHTML = "";
  for (let i = 0; i < 12; i++) beds.appendChild(bedRow(i, (s.pasien || [])[i]));
  const rules = $("rules"); rules.innerHTML = "";
  for (let i = 0; i < 6; i++) rules.appendChild(ruleRow(i, (d.tata_tertib_icu || [])[i]));
  const music = $("music"); music.innerHTML = "";
  for (let i = 0; i < 12; i++) music.appendChild(musicRow(i, (d.musik_penenang || [])[i]));
  const news = (d.berita_rs || [])[0] || {};
  $("newsTitle").value = esc(news.title);
  $("newsDate").value = esc(news.date);
  $("newsText").value = esc(news.text);
  window._oldData = d;
}
$("btnLogin").addEventListener("click", async () => {
  token = $("token").value.trim();
  if (!token) { showMsg("Masukkan token dulu.", false); return; }
  try {
    await loadData();
    $("login").style.display = "none";
    $("form").style.display = "block";
    showMsg("Dashboard terbuka. Data yang tampil adalah data shift terakhir.", true);
  } catch (e) { showMsg(e.message, false); }
});
$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("btnSave"); btn.disabled = true; btn.textContent = "Menyimpan...";
  try {
    const old = window._oldData || {};
    const pasien = [];
    document.querySelectorAll("#beds .bed").forEach((row) => {
      const bed_code = row.querySelector('[data-f="bed_code"]').value.trim();
      if (!bed_code) return;
      pasien.push({
        bed_code,
        inisial: row.querySelector('[data-f="inisial"]').value.trim(),
        status: row.querySelector('[data-f="status"]').value,
        ringkasan: row.querySelector('[data-f="ringkasan"]').value.trim()
      });
    });
    const rules = [];
    document.querySelectorAll("#rules > div").forEach((row) => {
      const title = row.querySelector('[data-f="title"]').value.trim();
      const text = row.querySelector('[data-f="text"]').value.trim();
      if (title || text) rules.push({ title, text });
    });
    const steps = (old.cuci_tangan_6_langkah || []);
    const moments = (old.momen_cuci_tangan || []);
    const music = [];
    document.querySelectorAll("#music .bed").forEach((row) => {
      const judul = row.querySelector('[data-f="judul"]').value.trim();
      const url = row.querySelector('[data-f="url"]').value.trim();
      if (!judul) return;
      music.push({ judul, kategori: row.querySelector('[data-f="kategori"]').value, url });
    });
    const news = [];
    if ($("newsTitle").value.trim() || $("newsText").value.trim()) {
      news.push({ title: $("newsTitle").value.trim(), date: $("newsDate").value, text: $("newsText").value.trim() });
    }
    (old.berita_rs || []).slice(1).forEach(n => news.push(n));
    const data = {
      shift_terakhir: { date: $("date").value, shift: $("shift").value, perawat_jaga: $("perawat").value.trim(), pasien },
      tata_tertib_icu: rules,
      cuci_tangan_6_langkah: steps,
      momen_cuci_tangan: moments,
      berita_rs: news,
      musik_penenang: music
    };
    const res = await fetch("/dashboard/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, data })
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || ("Gagal menyimpan (" + res.status + ")."));
    window._oldData = data;
    showMsg("Tersimpan. Xiaozhi sekarang menjawab dari data shift ini.", true);
  } catch (err) { showMsg(err.message, false); }
  btn.disabled = false; btn.textContent = "Simpan Data Shift";
});
$("btnExport").addEventListener("click", () => {
  window.location.href = "/dashboard/export?token=" + encodeURIComponent(token);
});
</script>
</body>
</html>`;

const app = express();
app.use(express.json());

// Cek kesehatan — buka di browser untuk memastikan server hidup
app.get("/health", (_req, res) => res.json({ ok: true, server: "icu-waiting-room" }));

// Halaman utama: arahkan ke dashboard
app.get("/", (_req, res) => res.redirect("/dashboard"));

// --- Dashboard perawat: kotak isian di HP, simpan ke data.json ---
function checkDashboardToken(req, res) {
  if (!TOKEN) return true;
  const t = req.query.token || req.body?.token || "";
  if (t === TOKEN) return true;
  res.status(401).json({ error: "Token salah." });
  return false;
}
app.get("/dashboard", (_req, res) => {
  res.type("html").send(DASHBOARD_HTML);
});
app.get("/dashboard/data", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  try {
    res.json(await loadData());
  } catch {
    res.status(500).json({ error: "data.json tidak bisa dibaca." });
  }
});
app.get("/dashboard/export", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  try {
    const d = await loadData();
    res.setHeader("Content-Disposition", 'attachment; filename="data.json"');
    res.json(d);
  } catch {
    res.status(500).json({ error: "data.json tidak bisa dibaca." });
  }
});
app.post("/dashboard/save", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const data = req.body?.data;
  if (!data || typeof data !== "object" || !data.shift_terakhir || !Array.isArray(data.shift_terakhir.pasien)) {
    return res.status(400).json({ error: "Data tidak lengkap." });
  }
  // Batasi isi: hanya data singkat, tanpa field aneh
  const clean = {
    shift_terakhir: {
      date: String(data.shift_terakhir.date || "").slice(0, 10),
      shift: ["Pagi", "Sore", "Malam"].includes(data.shift_terakhir.shift) ? data.shift_terakhir.shift : "Pagi",
      perawat_jaga: String(data.shift_terakhir.perawat_jaga || "").slice(0, 50),
      pasien: data.shift_terakhir.pasien.slice(0, 12).map((p) => ({
        bed_code: String(p.bed_code || "").slice(0, 20),
        inisial: String(p.inisial || "").slice(0, 20),
        status: String(p.status || "Stabil").slice(0, 30),
        ringkasan: String(p.ringkasan || "").slice(0, 500),
      })),
    },
    tata_tertib_icu: (data.tata_tertib_icu || []).slice(0, 10).map((r) => ({
      title: String(r.title || "").slice(0, 80),
      text: String(r.text || "").slice(0, 500),
    })),
    cuci_tangan_6_langkah: (data.cuci_tangan_6_langkah || []).slice(0, 6).map((s, i) => ({
      langkah: i + 1,
      text: String(s.text || "").slice(0, 200),
    })),
    momen_cuci_tangan: (data.momen_cuci_tangan || []).slice(0, 5).map((m, i) => ({
      momen: i + 1,
      text: String(m.text || "").slice(0, 200),
    })),
    musik_penenang: (data.musik_penenang || []).slice(0, 12).map((m) => ({
      judul: String(m.judul || "").slice(0, 120),
      kategori: ["Piano", "Suara alam", "Murottal", "Lagu favorit"].includes(m.kategori) ? m.kategori : "Piano",
      url: String(m.url || "").slice(0, 200),
    })),
    berita_rs: (data.berita_rs || []).slice(0, 5).map((n) => ({
      title: String(n.title || "").slice(0, 120),
      date: String(n.date || "").slice(0, 10),
      text: String(n.text || "").slice(0, 1000),
    })),
  };
  try {
    await writeFile(join(__dirname, "data.json"), JSON.stringify(clean, null, 2), "utf-8");
    res.json({ ok: true, message: "Data shift tersimpan." });
  } catch {
    res.status(500).json({ error: "Gagal menyimpan data.json." });
  }
});

function checkAuth(req, res) {
  if (!TOKEN) return true;
  const h = req.headers.authorization || "";
  if (h === `Bearer ${TOKEN}`) return true;
  res.status(401).json({ error: "Token MCP tidak cocok." });
  return false;
}

// --- Transport modern: Streamable HTTP di /mcp (yang dipakai Xiaozhi sekarang) ---
app.post("/mcp", async (req, res) => {
  if (!checkAuth(req, res)) return;
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => transport.close());
  await createServer().connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.get("/mcp", async (req, res) => {
  if (!checkAuth(req, res)) return;
  res.status(405).json({ error: "Gunakan POST ke /mcp untuk MCP Streamable HTTP." });
});

// --- Transport lama: SSE di /sse + /messages (dipakai beberapa versi Xiaozhi) ---
const sseTransports = {};
app.get("/sse", async (req, res) => {
  if (!checkAuth(req, res)) return;
  const transport = new SSEServerTransport("/messages", res);
  sseTransports[transport.sessionId] = transport;
  res.on("close", () => delete sseTransports[transport.sessionId]);
  await createServer().connect(transport);
});
app.post("/messages", async (req, res) => {
  if (!checkAuth(req, res)) return;
  const t = sseTransports[req.query.sessionId];
  if (!t) return res.status(400).send("Session SSE tidak ditemukan.");
  await t.handlePostMessage(req, res, req.body);
});

app.listen(PORT, () => {
  console.log(`MCP Server ICU jalan di port ${PORT}`);
  console.log(`  Streamable HTTP: POST http://localhost:${PORT}/mcp`);
  console.log(`  SSE            : GET  http://localhost:${PORT}/sse`);
  console.log(`  Dashboard      : GET  http://localhost:${PORT}/dashboard`);
  console.log(`  Health         : GET  http://localhost:${PORT}/health`);
  console.log(TOKEN ? "  Auth: token aktif" : "  Auth: tanpa token (isi MCP_TOKEN di .env untuk mengaktifkan)");
});
