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
// v1.5.2: token di-trim — spasi tak terlihat di awal/akhir nilai MCP_TOKEN
// di Railway (mudah terjadi saat mengetik di HP) sebelumnya membuat login
// selalu ditolak, karena dashboard mengirim token tanpa spasi itu.
// v1.5.3: tombol Lihat token + hitungan karakter di kartu masuk, dan pesan
// error 401 menyebut panjang token yang dimasukkan — supaya bisa dicek
// apakah yang diketik/tempel sudah sama dengan yang dimaksud (mis. token
// lama yang terisi otomatis, atau tempelan yang gagal).
// v1.5.4: PERBAIKAN PENTING — dua baris di loadKepuasan memakai "<p class=\"hint\">"
// di dalam template literal, sehingga saat disajikan ke browser tanda kutipnya
// menjadi "<p class="hint">" dan SELURUH script dashboard gagal dibaca
// (tombol Masuk dan Lihat token mati total). Sejak v1.5.0 login mustahil
// apa pun tokennya. Sekarang memakai tanda kutip tunggal '...'.
// v1.5.5: (1) tombol Lihat token jadi ikon mata saja di dalam kotak token
// (kanan dalam); (2) Infografis Kesehatan ganti dari kolom link gambar
// menjadi upload gambar — gambar disimpan sebagai data URL di data.json
// (maks 2 MB per gambar), langsung tampil di halaman keluarga; link http(s)
// lama tetap didukung. express.json dinaikkan ke 10mb agar upload muat.
const TOKEN = (process.env.MCP_TOKEN || "").trim();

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
  const server = new McpServer({ name: "icu-waiting-room", version: "1.5.5" });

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
    "get_lokasi_ruangan",
    "Ambil lokasi ruangan di sekitar ICU: mushola, toilet, kantin, tempat istirahat, parkir, dan air minum. " + guardrailText(),
    {},
    async () => {
      const d = await loadData();
      const rows = (d.lokasi_ruangan || []).filter((r) => (r.text || "").trim());
      const text = rows.map((r) => `- ${r.title}: ${r.text}`).join("\n")
        || "Lokasi ruangan belum diisi. Silakan tanya ke perawat jaga.";
      return { content: [{ type: "text", text }] };
    }
  );

  server.tool(
    "get_infografis_kesehatan",
    "Ambil daftar infografis kesehatan: judul dan keterangan singkatnya. " + guardrailText(),
    {},
    async () => {
      const d = await loadData();
      const items = (d.infografis_kesehatan || []).filter((it) => (it.judul || "").trim());
      const text = items.map((it) => `- ${it.judul}: ${it.keterangan || ""}`).join("\n")
        || "Belum ada infografis kesehatan.";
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
<title>ICU — RSUD Koja</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: linear-gradient(180deg, #e0f2f7 0%, #f2f7f9 220px, #f2f5f7 220px); color: #1c2b33; min-height: 100vh; }
  header { background: linear-gradient(135deg, #0e7490 0%, #0891b2 55%, #2563eb 100%); color: #fff; padding: 22px 16px 20px; box-shadow: 0 2px 12px rgba(14,116,144,.35); }
  header h1 { margin: 0; font-size: 22px; letter-spacing: .2px; }
  header p { margin: 6px 0 0; font-size: 13px; opacity: .92; }
  main { max-width: 720px; margin: 0 auto; padding: 16px 12px 40px; }
  .card { background: #fff; border: 1px solid #dbeafe; border-radius: 16px; padding: 16px; margin-bottom: 14px; box-shadow: 0 2px 10px rgba(14,116,144,.10); }
  .card h2 { margin: 0 0 12px; font-size: 17px; color: #0e7490; }
  label { display: block; font-size: 13px; font-weight: 600; margin: 10px 0 4px; }
  input, select, textarea { width: 100%; padding: 10px; font-size: 15px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; }
  input:focus, select:focus, textarea:focus { outline: none; border-color: #0891b2; box-shadow: 0 0 0 3px rgba(8,145,178,.15); }
  textarea { min-height: 64px; resize: vertical; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .bed { border: 1px solid #bae6fd; border-radius: 12px; padding: 12px; margin-bottom: 10px; background: linear-gradient(180deg, #f0f9ff, #f8fafc); }
  .bed h3 { margin: 0 0 6px; font-size: 15px; color: #0369a1; }
  button { width: 100%; padding: 14px; font-size: 16px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0e7490, #2563eb); border: 0; border-radius: 12px; cursor: pointer; box-shadow: 0 2px 8px rgba(37,99,235,.30); }
  button.secondary { background: #64748b; margin-top: 8px; }
  button:disabled { opacity: .6; }
  #msg { display: none; padding: 12px; border-radius: 10px; margin-bottom: 14px; font-size: 14px; }
  #msg.ok { display: block; background: #dcfce7; color: #166534; }
  #msg.err { display: block; background: #fee2e2; color: #991b1b; }
  .hint { font-size: 13px; color: #64748b; line-height: 1.5; }
  .wa-btns { display: flex; gap: 8px; margin-top: 10px; }
  .wa-btns button { flex: 1; width: auto; padding: 10px 8px; font-size: 14px; }
  .wa-btns button.visit { background: #475569; }
  footer { text-align: center; font-size: 12px; color: #64748b; line-height: 1.6; padding: 8px 0 4px; }
  #form { display: none; }
</style>
</head>
<body>
<header>
  <h1>ICU — RSUD Koja</h1>
</header>
<main>
  <div id="msg"></div>
  <div class="card" id="login">
    <h2>🔐 Masuk</h2>
    <label for="token">Token</label>
    <div style="position:relative">
      <input type="password" id="token" placeholder="Token MCP_TOKEN" autocomplete="off" style="padding-right:44px">
      <button id="btnShowToken" type="button" aria-label="Lihat token" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);width:auto;min-width:0;margin:0;padding:6px 10px;font-size:18px;line-height:1;background:transparent;border:none;box-shadow:none;color:#475569">👁</button>
    </div>
    <span id="tokenLen" class="hint"></span>
    <div style="height:10px"></div>
    <button id="btnLogin" type="button">Masuk</button>
  </div>
  <form id="form">
    <div class="card">
      <h2>🕐 Shift</h2>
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
      <h2>🛏️ Kondisi Pasien per Bed</h2>
      <p class="hint">Isi singkat saja. Jangan isi nama lengkap, NIK, atau isi rekam medis. Baris yang kode bed-nya kosong akan diabaikan.</p>
      <div id="beds"></div>
    </div>
    <div class="card">
      <h2>📋 Tata Tertib ICU</h2>
      <div id="rules"></div>
    </div>
    <div class="card">
      <h2>📍 Lokasi Ruangan</h2>
      <p class="hint">Lokasi ruangan di sekitar ICU (mushola, toilet, kantin, parkir, dll). Baris yang isinya kosong tidak ditampilkan ke keluarga.</p>
      <div id="lokasi"></div>
    </div>
    <div class="card">
      <h2>📰 Berita RS</h2>
      <label for="newsTitle">Judul</label>
      <input type="text" id="newsTitle">
      <label for="newsDate">Tanggal</label>
      <input type="date" id="newsDate">
      <label for="newsText">Isi berita</label>
      <textarea id="newsText"></textarea>
    </div>
    <div class="card">
      <h2>🖼️ Infografis Kesehatan</h2>
      <p class="hint">Upload gambar infografis yang sudah dibuat (misalnya dari Canva atau PowerPoint). Gambar langsung tampil di halaman keluarga. Maksimal 2 MB per gambar.</p>
      <div id="infografis"></div>
    </div>
    <button id="btnSave" type="submit">Simpan Data Shift</button>
  </form>
  <div class="card" id="kepuasanCard" style="display:none">
    <h2>😊 Hasil Kepuasan Keluarga</h2>
    <div id="kepuasanSummary"><p class="hint">Memuat...</p></div>
    <button class="secondary" id="btnKepuasanCsv" type="button">Unduh Hasil (CSV untuk Spreadsheet)</button>
  </div>
  <footer>ICU — RSUD Koja<br>Rumah Sehat Untuk Jakarta</footer>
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
function waNumber(raw) {
  let n = String(raw || "").replace(/[^0-9]/g, "");
  if (n.startsWith("0")) n = "62" + n.slice(1);
  return n;
}
function jamBesukText() {
  let text = "Jam besuk pukul 17.00-19.00 WIB.";
  document.querySelectorAll("#rules > div").forEach((row) => {
    const t = row.querySelector('[data-f="title"]').value || "";
    if (t.toLowerCase().includes("besuk")) text = row.querySelector('[data-f="text"]').value.trim() || text;
  });
  return text;
}
function openWa(kind, row) {
  const bed = row.querySelector('[data-f="bed_code"]').value.trim();
  const inisial = row.querySelector('[data-f="inisial"]').value.trim();
  const num = waNumber(row.querySelector('[data-f="wa_keluarga"]').value);
  if (!num) { showMsg("Isi nomor WA keluarga dulu pada bed ini.", false); return; }
  const siapa = bed + (inisial ? " (" + inisial + ")" : "");
  let msg;
  if (kind === "call") {
    msg = "Yth. Bapak/Ibu keluarga pasien " + siapa + ", mohon segera masuk ke ruang ICU untuk menerima penjelasan dari dokter/perawat jaga. Terima kasih.";
  } else {
    msg = "Yth. Bapak/Ibu keluarga pasien " + siapa + ", " + jamBesukText() + " Mohon gunakan masker dan cuci tangan sebelum masuk, maksimal 1 orang pengunjung bergantian per pasien, dan dilarang foto/video. Terima kasih.";
  }
  window.open("https://wa.me/" + num + "?text=" + encodeURIComponent(msg), "_blank");
}
function bedRow(i, p) {
  p = p || {};
  const div = document.createElement("div");
  div.className = "bed";
  div.innerHTML =
    "<h3>Bed " + (i + 1) + "</h3>" +
    '<div class="row"><div><label>Kode bed</label><input data-f="bed_code" placeholder="Bed 3"></div>' +
    '<div><label>Inisial pasien</label><input data-f="inisial" placeholder="Tn. Y"></div></div>' +
    '<label>Status</label><select data-f="status"><option>Stabil</option><option>Membaik</option><option>Dalam pemantauan</option><option>Kritis</option></select>' +
    '<label>Ringkasan singkat</label><textarea data-f="ringkasan" placeholder="Kondisi stabil, tanda vital dalam batas normal."></textarea>' +
    '<label>No. WA keluarga</label><input data-f="wa_keluarga" inputmode="tel" placeholder="08xxxxxxxxxx">' +
    '<div class="wa-btns"><button type="button" data-wa="call">Panggil keluarga masuk</button>' +
    '<button type="button" class="visit" data-wa="visit">Info jam kunjung</button></div>';
  div.querySelector('[data-f="bed_code"]').value = esc(p.bed_code);
  div.querySelector('[data-f="inisial"]').value = esc(p.inisial);
  div.querySelector('[data-f="status"]').value = esc(p.status) || "Stabil";
  div.querySelector('[data-f="ringkasan"]').value = esc(p.ringkasan);
  div.querySelector('[data-f="wa_keluarga"]').value = esc(p.wa_keluarga);
  div.querySelector('[data-wa="call"]').addEventListener("click", () => openWa("call", div));
  div.querySelector('[data-wa="visit"]').addEventListener("click", () => openWa("visit", div));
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
const LOKASI_DEFAULT = ["Mushola", "Toilet", "Kantin", "Tempat istirahat", "Parkir", "Air minum"];
function lokasiRow(i, r) {
  r = r || {};
  const div = document.createElement("div");
  div.innerHTML =
    '<label>Lokasi ' + (i + 1) + ' — nama ruangan</label><input data-f="title" placeholder="Mushola">' +
    '<label>Lokasi / keterangan</label><input data-f="text" placeholder="Contoh: Lantai 6, di samping ruang tunggu.">';
  div.querySelector('[data-f="title"]').value = esc(r.title) || LOKASI_DEFAULT[i] || "";
  div.querySelector('[data-f="text"]').value = esc(r.text);
  return div;
}
function infoRow(i, it) {
  it = it || {};
  const div = document.createElement("div");
  div.style.cssText = "border:1px solid #e2e8f0;border-radius:10px;padding:10px;margin-bottom:10px;background:#f8fafc";
  div.innerHTML =
    '<label>Infografis ' + (i + 1) + ' — judul</label><input data-f="judul" placeholder="Contoh: 6 Langkah Cuci Tangan">' +
    '<label>Upload gambar</label><input type="file" accept="image/*" data-f="file">' +
    '<img data-f="prev" style="max-width:100%;max-height:160px;border-radius:8px;display:none;margin-top:6px" alt="Pratinjau infografis">' +
    '<input type="hidden" data-f="link">' +
    '<label>Keterangan singkat</label><textarea data-f="keterangan" placeholder="Penjelasan singkat infografis ini."></textarea>';
  div.querySelector('[data-f="judul"]').value = esc(it.judul);
  div.querySelector('[data-f="link"]').value = esc(it.link);
  div.querySelector('[data-f="keterangan"]').value = esc(it.keterangan);
  const prev = div.querySelector('[data-f="prev"]');
  const showPrev = (src) => { if (src) { prev.src = src; prev.style.display = "block"; } else { prev.style.display = "none"; } };
  showPrev(it.link);
  div.querySelector('[data-f="file"]').addEventListener("change", (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { showMsg("File harus berupa gambar.", false); return; }
    if (file.size > 2 * 1024 * 1024) { showMsg("Ukuran gambar maksimal 2 MB.", false); return; }
    const rd = new FileReader();
    rd.onload = () => {
      div.querySelector('[data-f="link"]').value = rd.result;
      showPrev(rd.result);
    };
    rd.readAsDataURL(file);
  });
  return div;
}
async function loadData() {
  const res = await fetch("/dashboard/data?token=" + encodeURIComponent(token));
  if (!res.ok) throw new Error(res.status === 401 ? "Token salah (401). Token yang dimasukkan: " + token.trim().length + " karakter." : "Gagal memuat data: " + res.status);
  const d = await res.json();
  const s = d.shift_terakhir || {};
  $("date").value = esc(s.date);
  $("shift").value = esc(s.shift) || "Pagi";
  $("perawat").value = esc(s.perawat_jaga);
  const beds = $("beds"); beds.innerHTML = "";
  for (let i = 0; i < 12; i++) beds.appendChild(bedRow(i, (s.pasien || [])[i]));
  const rules = $("rules"); rules.innerHTML = "";
  for (let i = 0; i < 6; i++) rules.appendChild(ruleRow(i, (d.tata_tertib_icu || [])[i]));
  const lok = $("lokasi"); lok.innerHTML = "";
  for (let i = 0; i < 6; i++) lok.appendChild(lokasiRow(i, (d.lokasi_ruangan || [])[i]));
  const inf = $("infografis"); inf.innerHTML = "";
  for (let i = 0; i < 4; i++) inf.appendChild(infoRow(i, (d.infografis_kesehatan || [])[i]));
  const news = (d.berita_rs || [])[0] || {};
  $("newsTitle").value = esc(news.title);
  $("newsDate").value = esc(news.date);
  $("newsText").value = esc(news.text);
  window._oldData = d;
  loadKepuasan();
}
async function loadKepuasan() {
  const box = $("kepuasanSummary");
  try {
    const res = await fetch("/dashboard/kepuasan?token=" + encodeURIComponent(token));
    if (!res.ok) throw new Error();
    const k = await res.json();
    let html = "<p><b>Total jawaban: " + k.total + "</b></p>";
    html += "<p>Puas dengan pelayanan — 😊 Puas: " + (k.q1.puas || 0) + " &nbsp; 😐 Cukup: " + (k.q1.cukup || 0) + " &nbsp; 😞 Kurang: " + (k.q1.kurang || 0) + "</p>";
    html += "<p>Terbantu alat TKI — 😊 Sangat terbantu: " + (k.q2.terbantu || 0) + " &nbsp; 😐 Cukup: " + (k.q2.cukup || 0) + " &nbsp; 😞 Kurang: " + (k.q2.kurang || 0) + "</p>";
    if ((k.latest || []).length) {
      html += '<p class="hint">Terbaru:</p>' + k.latest.map((e) => '<p class="hint">' + esc(e.waktu) + ' — pelayanan: ' + esc(e.q1) + ', TKI: ' + esc(e.q2) + '</p>').join('');
    }
    box.innerHTML = html;
    $("kepuasanCard").style.display = "block";
  } catch (e) {
    box.innerHTML = '<p class="hint">Belum ada jawaban kepuasan.</p>';
    $("kepuasanCard").style.display = "block";
  }
}
$("btnKepuasanCsv").addEventListener("click", () => {
  window.location.href = "/dashboard/kepuasan.csv?token=" + encodeURIComponent(token);
});
$("btnShowToken").addEventListener("click", () => {
  const f = $("token");
  const show = f.type === "password";
  f.type = show ? "text" : "password";
  $("btnShowToken").textContent = show ? "🙈" : "👁";
});
$("token").addEventListener("input", () => {
  const n = $("token").value.trim().length;
  $("tokenLen").textContent = n ? n + " karakter" : "";
});
$("btnLogin").addEventListener("click", async () => {
  token = $("token").value.trim();
  if (!token) { showMsg("Masukkan token dulu.", false); return; }
  try {
    await loadData();
    $("login").style.display = "none";
    $("form").style.display = "block";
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
        ringkasan: row.querySelector('[data-f="ringkasan"]').value.trim(),
        wa_keluarga: row.querySelector('[data-f="wa_keluarga"]').value.trim()
      });
    });
    const rules = [];
    document.querySelectorAll("#rules > div").forEach((row) => {
      const title = row.querySelector('[data-f="title"]').value.trim();
      const text = row.querySelector('[data-f="text"]').value.trim();
      if (title || text) rules.push({ title, text });
    });
    const lokasi = [];
    document.querySelectorAll("#lokasi > div").forEach((row) => {
      const title = row.querySelector('[data-f="title"]').value.trim();
      const text = row.querySelector('[data-f="text"]').value.trim();
      if (title || text) lokasi.push({ title, text });
    });
    const infografis = [];
    document.querySelectorAll("#infografis > div").forEach((row) => {
      const judul = row.querySelector('[data-f="judul"]').value.trim();
      const link = row.querySelector('[data-f="link"]').value.trim();
      const keterangan = row.querySelector('[data-f="keterangan"]').value.trim();
      if (judul || link || keterangan) infografis.push({ judul, link, keterangan });
    });
    const steps = (old.cuci_tangan_6_langkah || []);
    const moments = (old.momen_cuci_tangan || []);
    const news = [];
    if ($("newsTitle").value.trim() || $("newsText").value.trim()) {
      news.push({ title: $("newsTitle").value.trim(), date: $("newsDate").value, text: $("newsText").value.trim() });
    }
    (old.berita_rs || []).slice(1).forEach(n => news.push(n));
    const data = {
      shift_terakhir: { date: $("date").value, shift: $("shift").value, perawat_jaga: $("perawat").value.trim(), pasien },
      tata_tertib_icu: rules,
      lokasi_ruangan: lokasi,
      cuci_tangan_6_langkah: steps,
      momen_cuci_tangan: moments,
      berita_rs: news,
      infografis_kesehatan: infografis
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
</script>
</body>
</html>`;

// --- Halaman keluarga (publik, tanpa token): info ICU + kepuasan ---
// Menampilkan data singkat pasien (kode bed / inisial saja), tata tertib,
// lokasi ruangan, berita RS, infografis, dan penilaian kepuasan keluarga.
function escHtml(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function keluargaPage(d) {
  const s = d.shift_terakhir || {};
  const pasien = (s.pasien || []).map((p) => `
    <div class="bed"><b>${escHtml(p.bed_code)} (${escHtml(p.inisial)})</b>
    <span class="status">${escHtml(p.status)}</span>
    <p>${escHtml(p.ringkasan)}</p></div>`).join("") || "<p>Data pasien shift ini belum tersedia.</p>";
  const rules = (d.tata_tertib_icu || []).map((r) => `<li><b>${escHtml(r.title)}:</b> ${escHtml(r.text)}</li>`).join("") || "<li>Belum ada tata tertib.</li>";
  const lokasi = (d.lokasi_ruangan || []).filter((r) => (r.text || "").trim()).map((r) => `<li><b>${escHtml(r.title)}:</b> ${escHtml(r.text)}</li>`).join("") || "<li>Lokasi ruangan belum diisi. Silakan tanya ke perawat jaga.</li>";
  const berita = (d.berita_rs || []).map((n) => `<div class="news"><b>${escHtml(n.title)}</b> (${escHtml(n.date)})<p>${escHtml(n.text)}</p></div>`).join("") || "<p>Belum ada berita RS.</p>";
  const info = (d.infografis_kesehatan || []).filter((it) => (it.judul || "").trim()).map((it) => `
    <div class="info">${it.link && (/^https?:\/\//.test(it.link) || it.link.startsWith("data:image/")) ? `<img src="${escHtml(it.link)}" alt="${escHtml(it.judul)}">` : ""}
    <b>${escHtml(it.judul)}</b><p>${escHtml(it.keterangan)}</p></div>`).join("") || "<p>Belum ada infografis kesehatan.</p>";
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Informasi ICU — RSUD Koja</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: linear-gradient(180deg, #e0f2f7 0%, #f2f7f9 220px, #f2f5f7 220px); color: #1c2b33; min-height: 100vh; }
  header { background: linear-gradient(135deg, #0e7490 0%, #0891b2 55%, #2563eb 100%); color: #fff; padding: 22px 16px 20px; }
  header h1 { margin: 0; font-size: 22px; }
  header p { margin: 6px 0 0; font-size: 13px; opacity: .92; }
  main { max-width: 720px; margin: 0 auto; padding: 16px 12px 40px; }
  .card { background: #fff; border: 1px solid #dbeafe; border-radius: 16px; padding: 16px; margin-bottom: 14px; box-shadow: 0 2px 10px rgba(14,116,144,.10); }
  .card h2 { margin: 0 0 12px; font-size: 17px; color: #0e7490; }
  .bed { border: 1px solid #bae6fd; border-radius: 12px; padding: 12px; margin-bottom: 10px; background: linear-gradient(180deg, #f0f9ff, #f8fafc); }
  .bed p { margin: 6px 0 0; font-size: 14px; line-height: 1.5; }
  .status { float: right; background: #dcfce7; color: #166534; border-radius: 20px; padding: 2px 10px; font-size: 13px; }
  ul { margin: 0; padding-left: 18px; line-height: 1.7; font-size: 14px; }
  .news p, .info p { margin: 4px 0 12px; font-size: 14px; line-height: 1.5; }
  .info img { width: 100%; border-radius: 10px; margin-bottom: 6px; }
  .faces { display: flex; gap: 10px; }
  .faces button { flex: 1; padding: 12px 4px; font-size: 15px; background: #f0f9ff; border: 2px solid #bae6fd; border-radius: 12px; cursor: pointer; color: #1c2b33; }
  .faces button .emo { font-size: 34px; display: block; }
  .faces button.picked { border-color: #0891b2; background: #cffafe; }
  #btnKirim { width: 100%; padding: 14px; margin-top: 14px; font-size: 16px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0e7490, #2563eb); border: 0; border-radius: 12px; cursor: pointer; }
  #btnKirim:disabled { opacity: .5; }
  #thanks { display: none; padding: 12px; border-radius: 10px; background: #dcfce7; color: #166534; font-size: 14px; margin-top: 12px; }
  .q { font-weight: 600; font-size: 14px; margin: 14px 0 8px; }
  footer { text-align: center; font-size: 12px; color: #64748b; line-height: 1.6; }
</style>
</head>
<body>
<header>
  <h1>Informasi ICU — RSUD Koja</h1>
  <p>Data shift terakhir: ${escHtml(s.shift || "-")}, ${escHtml(s.date || "-")} • Perawat jaga: ${escHtml(s.perawat_jaga || "-")}</p>
</header>
<main>
  <div class="card"><h2>🛏️ Kondisi Pasien</h2>${pasien}</div>
  <div class="card"><h2>📋 Tata Tertib ICU</h2><ul>${rules}</ul></div>
  <div class="card"><h2>📍 Lokasi Ruangan</h2><ul>${lokasi}</ul></div>
  <div class="card"><h2>📰 Berita RS</h2>${berita}</div>
  <div class="card"><h2>🖼️ Infografis Kesehatan</h2>${info}</div>
  <div class="card"><h2>😊 Kepuasan Keluarga</h2>
    <p class="q">1. Apakah Anda puas dengan pelayanan kami?</p>
    <div class="faces" id="faces1">
      <button type="button" data-v="puas"><span class="emo">😊</span>Puas</button>
      <button type="button" data-v="cukup"><span class="emo">😐</span>Cukup</button>
      <button type="button" data-v="kurang"><span class="emo">😞</span>Kurang</button>
    </div>
    <p class="q">2. Apakah Anda terbantu dengan adanya alat TKI (Teman Keluarga ICU)?</p>
    <div class="faces" id="faces2">
      <button type="button" data-v="terbantu"><span class="emo">😊</span>Sangat terbantu</button>
      <button type="button" data-v="cukup"><span class="emo">😐</span>Cukup terbantu</button>
      <button type="button" data-v="kurang"><span class="emo">😞</span>Kurang terbantu</button>
    </div>
    <button id="btnKirim" disabled>Kirim Penilaian</button>
    <div id="thanks">Terima kasih atas penilaian Anda. 🙏</div>
  </div>
  <footer>RSUD Koja — Rumah Sehat Untuk Jakarta<br>Halaman ini hanya menampilkan data singkat. Untuk obat, diagnosis, atau keputusan medis, silakan tanya langsung ke perawat / dokter jaga.</footer>
</main>
<script>
const pick = { q1: "", q2: "" };
function bindFaces(id, key) {
  document.querySelectorAll("#" + id + " button").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll("#" + id + " button").forEach((x) => x.classList.remove("picked"));
      b.classList.add("picked");
      pick[key] = b.dataset.v;
      document.getElementById("btnKirim").disabled = !(pick.q1 && pick.q2);
    });
  });
}
bindFaces("faces1", "q1");
bindFaces("faces2", "q2");
document.getElementById("btnKirim").addEventListener("click", async () => {
  const btn = document.getElementById("btnKirim");
  btn.disabled = true; btn.textContent = "Mengirim...";
  try {
    const res = await fetch("/keluarga/kepuasan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pick) });
    if (!res.ok) throw new Error();
    document.getElementById("thanks").style.display = "block";
    btn.style.display = "none";
    document.querySelectorAll(".faces button").forEach((b) => b.disabled = true);
  } catch (e) {
    btn.disabled = false; btn.textContent = "Kirim Penilaian";
    alert("Gagal mengirim. Coba lagi.");
  }
});
</script>
</body>
</html>`;
}

const app = express();
app.use(express.json({ limit: "10mb" }));

// Cek kesehatan — buka di browser untuk memastikan server hidup
app.get("/health", (_req, res) => res.json({ ok: true, server: "icu-waiting-room" }));

// Halaman utama: arahkan ke dashboard
app.get("/", (_req, res) => res.redirect("/dashboard"));

// --- Dashboard perawat: kotak isian di HP, simpan ke data.json ---
function checkDashboardToken(req, res) {
  if (!TOKEN) return true;
  const t = String(req.query.token || req.body?.token || "").trim();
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

// --- Halaman keluarga (publik) + kepuasan keluarga ---
const KEPUASAN_FILE = join(__dirname, "kepuasan.json");
async function loadKepuasan() {
  try {
    const list = JSON.parse(await readFile(KEPUASAN_FILE, "utf-8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
app.get("/keluarga", async (_req, res) => {
  try {
    res.type("html").send(keluargaPage(await loadData()));
  } catch {
    res.status(500).send("Data tidak bisa dibaca.");
  }
});
app.post("/keluarga/kepuasan", async (req, res) => {
  const q1 = req.body?.q1, q2 = req.body?.q2;
  if (!["puas", "cukup", "kurang"].includes(q1) || !["terbantu", "cukup", "kurang"].includes(q2)) {
    return res.status(400).json({ error: "Jawaban tidak valid." });
  }
  try {
    const list = await loadKepuasan();
    list.push({ waktu: new Date().toISOString(), q1, q2 });
    await writeFile(KEPUASAN_FILE, JSON.stringify(list.slice(-1000), null, 2), "utf-8");
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "Gagal menyimpan jawaban." });
  }
});
app.get("/dashboard/kepuasan", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const list = await loadKepuasan();
  const q1 = { puas: 0, cukup: 0, kurang: 0 };
  const q2 = { terbantu: 0, cukup: 0, kurang: 0 };
  list.forEach((e) => { if (e.q1 in q1) q1[e.q1]++; if (e.q2 in q2) q2[e.q2]++; });
  res.json({ total: list.length, q1, q2, latest: list.slice(-10).reverse() });
});
app.get("/dashboard/kepuasan.csv", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const list = await loadKepuasan();
  const csv = "waktu,kepuasan_pelayanan,terbantu_tki\n" + list.map((e) => `${e.waktu},${e.q1},${e.q2}`).join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="kepuasan-keluarga.csv"');
  res.send(csv);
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
        wa_keluarga: String(p.wa_keluarga || "").replace(/[^0-9+]/g, "").slice(0, 20),
      })),
    },
    tata_tertib_icu: (data.tata_tertib_icu || []).slice(0, 10).map((r) => ({
      title: String(r.title || "").slice(0, 80),
      text: String(r.text || "").slice(0, 500),
    })),
    lokasi_ruangan: (data.lokasi_ruangan || []).slice(0, 10).map((r) => ({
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
    berita_rs: (data.berita_rs || []).slice(0, 5).map((n) => ({
      title: String(n.title || "").slice(0, 120),
      date: String(n.date || "").slice(0, 10),
      text: String(n.text || "").slice(0, 1000),
    })),
    infografis_kesehatan: (data.infografis_kesehatan || []).slice(0, 10).map((it) => ({
      judul: String(it.judul || "").slice(0, 120),
      link: (() => { const l = String(it.link || ""); if (l.startsWith("data:image/")) return l.slice(0, 3000000); if (/^https?:\/\//.test(l)) return l.slice(0, 500); return ""; })(),
      keterangan: String(it.keterangan || "").slice(0, 500),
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
  const h = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (h === TOKEN) return true;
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
  console.log(`  Keluarga       : GET  http://localhost:${PORT}/keluarga`);
  console.log(`  Health         : GET  http://localhost:${PORT}/health`);
  console.log(TOKEN ? "  Auth: token aktif" : "  Auth: tanpa token (isi MCP_TOKEN di .env untuk mengaktifkan)");
});
