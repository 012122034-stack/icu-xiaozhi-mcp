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
import { readFile, writeFile, stat } from "node:fs/promises";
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
// v1.5.6: tombol ketiga di tiap bed, "Telepon keluarga" - sekali ketuk HP
// perawat langsung menelepon nomor keluarga bed itu (tel:+62...), karena
// pesan teks WA tidak selalu langsung dibuka keluarga.
// v1.6.0: GABUNGAN - berisi semua v1.5.6 (tombol Telepon keluarga) DITAMBAH
// tombol keempat "Panggil via Alat" + penyimpanan panggilan (panggilan.json)
// + 4 jalur data untuk alat pemanggil ruang tunggu (ESP-01): dashboard
// mengirim panggilan, alat mengambilnya lewat WiFi, membunyikan suara bed,
// lalu melapor selesai. Hanya nomor bed + waktu yang disimpan/dikirim;
// nomor WA keluarga dan kondisi pasien TIDAK ikut ke alat. 7 tool MCP
// tidak berubah, bridge tidak perlu di-restart. Upload file ini SATU KALI
// saja (menggantikan v1.5.6 yang belum di-upload) supaya hanya satu kali
// redeploy + satu kali isi ulang data shift.
// v1.6.0 (revisi 10 Des): + tombol umum "📢 Umumkan Jam Besuk" (SATU tombol
// untuk semua keluarga di ruang tunggu, bukan per bed) + endpoint
// /dashboard/panggil-umum; panggilan umum disimpan dengan jenis "umum".
// + GET /alat/panggilan ikut mengembalikan inisial pasien bed itu (dari
// data.json) untuk ditampilkan di LCD alat; suara tetap HANYA nomor bed.
// File suara TTS disiapkan di folder suara/ (0000.mp3-0012.mp3) untuk microSD.
// v1.6.0 (revisi 14 Des): dashboard perawat dibuat per topik ("room"):
// navigasi Beranda (Kamar Pasien) / Tata Tertib / Lokasi / Berita /
// Infografis / Hasil Kepuasan; kamar pasien jadi kartu per bed dengan
// lencana status berwarna + avatar huruf inisial. + kata sandi keluarga
// per pasien: perawat mengisi nama keluarga di dashboard, keluarga
// membuka kondisi pasiennya di /keluarga dengan kata sandi itu
// (pemeriksaan di server, POST /keluarga/buka, ada batas percobaan).
// Kondisi pasien tidak lagi tampil terbuka di /keluarga; info lain
// tetap publik. Kata sandi kosong = kondisi tidak tampil. Label versi
// tetap 1.6.0; upload tetap SEKALI lalu isi ulang data + kata sandi
// tiap bed sebelum jam besuk 17.00 di hari upload.
// v1.6.1 (masukan Eywa setelah v1.6.0 live 14 Des): (1) kartu bed tetap
// berurutan Bed 1-12, kolom "Kode bed" dihapus (kode otomatis dari nomor
// kartu), hanya kartu berinisial yang disimpan — memperbaiki dua kartu
// bernama "Bed 3" dan pasien bayangan; (2) Kepuasan Keluarga jadi 5
// pertanyaan; (3) /keluarga: SATU kotak kata sandi saja di bawah judul
// "KONDISI PASIEN SAAT INI" (tanpa daftar bed), kondisi yang tampil sesuai
// kata sandi yang dimasukkan + peringatan kata sandi duplikat di dashboard;
// (4) tab "Beranda" menjadi "Kondisi Pasien"; (5) Status 3 pilihan
// (Kritis/Stabil/Membaik) dan Ringkasan jadi dropdown 4 pilihan;
// (6) Lokasi Ruangan 20 baris; (7) tombol "Telepon keluarga" dihapus.
// Upload pagi hari (jangan saat jam besuk), nama file harus persis
// server.mjs, lalu isi ulang data + kata sandi sebelum 17.00.
// v1.6.2 (masukan Eywa malam 14 Des, setelah v1.6.1 live): (1) teks WA
// otomatis tombol "Info jam kunjung" dibersihkan dari pengulangan
// masker/cuci tangan — kalimat "Mohon gunakan masker dan cuci tangan
// sebelum masuk," dihapus dan pengingatnya menjadi "cuci tangan sebelum
// dan sesudah besuk"; teks WA ini sekarang tetap (tidak dirangkai dari
// isi tata tertib) agar tidak dobel lagi. Teks tombol "Panggil keluarga
// masuk" tidak berubah (tidak ada pengulangan). (2) Pilihan dropdown
// Ringkasan diganti wording baru Eywa dan pilihan tambahan teks lama di
// paling bawah dihapus; nilai ringkasan tersimpan lama dipetakan otomatis
// ke pilihan terdekat saat dashboard dimuat dan ternormalisasi saat
// simpan (juga saat ditampilkan ke keluarga/Xiaozhi), teks tak dikenal
// menjadi kosong agar perawat memilih ulang. Perilaku suara Xiaozhi
// tidak berubah di versi ini. Upload pagi hari, nama file persis
// server.mjs, lalu isi ulang data + kata sandi sebelum 17.00.
const TOKEN = (process.env.MCP_TOKEN || "").trim();

// Pilihan ringkasan v1.6.2 (wording Eywa). Nilai tersimpan lama
// dipetakan ke pilihan terdekat; teks lain yang tidak dikenal menjadi
// kosong (perawat memilih ulang) dan tidak ditampilkan sebagai pilihan.
const RINGKASAN_BARU = [
  "Dalam Perawatan Intensif & Pemantauan Ketat",
  "Dalam Pemantauan, Masih Menggunakan Alat Bantu Napas",
  "Dalam Pemantauan, Tanpa Alat Bantu Napas",
  "Persiapan Pindah Ruangan",
];
function normalisasiRingkasan(v) {
  const s = String(v || "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  if (RINGKASAN_BARU.includes(s)) return s;
  const low = s.toLowerCase();
  if (low === "dalam pemantauan ketat dan intensif") return RINGKASAN_BARU[0];
  if (low === "dalam pemantauan kondisi stabil menggunakan alat bantu nafas") return RINGKASAN_BARU[1];
  if (low === "dalam pemantauan kondisi stabil tanpa alat bantu nafas") return RINGKASAN_BARU[2];
  if (low === "persiapan pindah ruangan") return RINGKASAN_BARU[3];
  // Teks template lama.
  if (low.includes("obat-obatan") && low.includes("alat bantu nafas")) return RINGKASAN_BARU[1];
  if (low === "kondisi stabil, tanda vital dalam batas normal.") return RINGKASAN_BARU[2];
  return "";
}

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
  const server = new McpServer({ name: "icu-waiting-room", version: "1.6.2" });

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
      const text = list.map((p) => {
        const ringkasan = normalisasiRingkasan(p.ringkasan);
        return `${p.bed_code} (${p.inisial}): status ${p.status}.` + (ringkasan ? " " + ringkasan : "");
      }).join("\n") + `\n\nShift: ${s.shift}, ${s.date}. Perawat jaga: ${s.perawat_jaga}.`;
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
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: linear-gradient(180deg, #e0f2f7 0%, #f2f7f9 240px, #f2f5f7 240px); color: #1c2b33; min-height: 100vh; }
  header { background: linear-gradient(135deg, #0e7490 0%, #0891b2 55%, #2563eb 100%); color: #fff; padding: 20px 16px 18px; box-shadow: 0 2px 12px rgba(14,116,144,.35); }
  header h1 { margin: 0; font-size: 23px; letter-spacing: .2px; }
  header .sub { margin: 6px 0 0; font-size: 13.5px; opacity: .95; }
  header .pill { display: inline-block; margin-top: 10px; background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.45); border-radius: 999px; padding: 5px 14px; font-size: 13px; font-weight: 600; }
  main { max-width: 1180px; margin: 0 auto; padding: 16px 12px 32px; }
  .card { background: #fff; border: 1px solid #dbeafe; border-radius: 16px; padding: 16px; margin-bottom: 14px; box-shadow: 0 2px 10px rgba(14,116,144,.10); }
  .card h2 { margin: 0 0 12px; font-size: 17px; color: #0e7490; }
  #login { max-width: 480px; margin: 0 auto 14px; }
  label { display: block; font-size: 13.5px; font-weight: 600; margin: 12px 0 5px; }
  input, select, textarea { width: 100%; padding: 12px; font-size: 16px; border: 1px solid #cbd5e1; border-radius: 10px; background: #fff; min-height: 48px; }
  input:focus, select:focus, textarea:focus { outline: none; border-color: #0891b2; box-shadow: 0 0 0 3px rgba(8,145,178,.15); }
  textarea { min-height: 68px; resize: vertical; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  button { width: 100%; padding: 14px; font-size: 16px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0e7490, #2563eb); border: 0; border-radius: 12px; cursor: pointer; box-shadow: 0 2px 8px rgba(37,99,235,.30); min-height: 52px; }
  button.secondary { background: #64748b; margin-top: 8px; }
  button:disabled { opacity: .6; }
  #msg { display: none; padding: 12px; border-radius: 10px; margin-bottom: 14px; font-size: 14.5px; line-height: 1.5; }
  #msg.ok { display: block; background: #dcfce7; color: #166534; }
  #msg.err { display: block; background: #fee2e2; color: #991b1b; }
  .hint { font-size: 13.5px; color: #64748b; line-height: 1.55; }
  /* Navigasi topik ("room" per topik): tab atas di HP, sidebar di layar lebar */
  .layout { display: block; }
  nav.topics { display: flex; gap: 8px; overflow-x: auto; padding: 2px 2px 12px; -webkit-overflow-scrolling: touch; scrollbar-width: none; }
  nav.topics::-webkit-scrollbar { display: none; }
  nav.topics button { flex: 0 0 auto; width: auto; min-height: 50px; padding: 12px 18px; font-size: 15px; background: #fff; color: #0e7490; border: 2px solid #bae6fd; border-radius: 999px; box-shadow: none; white-space: nowrap; }
  nav.topics button.active { background: linear-gradient(135deg, #0e7490, #2563eb); color: #fff; border-color: transparent; box-shadow: 0 2px 8px rgba(37,99,235,.30); }
  .content { min-width: 0; }
  .panel[hidden] { display: none; }
  @media (min-width: 980px) {
    .layout { display: grid; grid-template-columns: 232px minmax(0, 1fr); gap: 18px; align-items: start; }
    nav.topics { flex-direction: column; overflow: visible; padding: 0; position: sticky; top: 16px; }
    nav.topics button { width: 100%; text-align: left; border-radius: 14px; padding: 14px 16px; }
  }
  /* Kartu kamar pasien per bed */
  #beds { display: grid; grid-template-columns: 1fr; gap: 12px; }
  @media (min-width: 780px) { #beds { grid-template-columns: 1fr 1fr; } }
  .bed { border: 1px solid #bae6fd; border-radius: 16px; padding: 14px; background: linear-gradient(180deg, #f0f9ff, #ffffff); }
  .bed-head { display: flex; align-items: center; gap: 12px; margin-bottom: 2px; }
  .avatar { flex: 0 0 auto; width: 54px; height: 54px; border-radius: 50%; background: linear-gradient(135deg, #0e7490, #2563eb); color: #fff; font-size: 20px; font-weight: 800; display: flex; align-items: center; justify-content: center; }
  .bed-title { min-width: 0; }
  .bed-title h3 { margin: 0; font-size: 18px; color: #0c4a6e; }
  .bed-sub { font-size: 13px; color: #64748b; min-height: 17px; }
  .badge { margin-left: auto; flex: 0 0 auto; padding: 6px 13px; border-radius: 999px; font-size: 13px; font-weight: 700; white-space: nowrap; }
  .st-hijau { background: #dcfce7; color: #166534; }
  .st-biru { background: #dbeafe; color: #1d4ed8; }
  .st-kuning { background: #fef3c7; color: #92400e; }
  .st-abu { background: #e2e8f0; color: #475569; }
  .st-merah { background: #fee2e2; color: #b91c1c; }
  .legend { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 12.5px; color: #475569; margin: 0 0 14px; }
  .legend .dot { display: inline-block; width: 11px; height: 11px; border-radius: 50%; margin-right: 5px; vertical-align: -1px; }
  .warn { display: none; background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; border-radius: 10px; padding: 10px 12px; font-size: 13.5px; line-height: 1.55; margin-top: 12px; }
  .wa-btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .wa-btns button { flex: 1 1 46%; width: auto; min-height: 52px; padding: 10px 6px; font-size: 14.5px; }
  .wa-btns button.visit { background: #475569; }
  .wa-btns button.alat { background: #b45309; }
  button.umum { background: linear-gradient(135deg, #b45309, #dc2626); font-size: 17px; padding: 16px; }
  .panggil-status { font-size: 13.5px; color: #475569; margin-top: 8px; min-height: 18px; line-height: 1.5; }
  .savebar { position: sticky; bottom: 0; padding: 14px 0 calc(12px + env(safe-area-inset-bottom)); background: linear-gradient(180deg, rgba(242,245,247,0), #f2f5f7 35%); }
  #btnSave { font-size: 17px; padding: 16px; }
  footer { text-align: center; font-size: 12px; color: #64748b; line-height: 1.6; padding: 8px 0 4px; }
</style>
</head>
<body>
<header>
  <h1>ICU — RSUD Koja</h1>
  <p class="sub">Data shift terakhir • <span id="clock"></span></p>
  <span class="pill" id="pillSaved" style="display:none"></span>
</header>
<main>
  <div id="msg"></div>
  <div class="card" id="login">
    <h2>🔐 Masuk</h2>
    <label for="token">Token</label>
    <div style="position:relative">
      <input type="password" id="token" placeholder="Token MCP_TOKEN" autocomplete="off" style="padding-right:48px">
      <button id="btnShowToken" type="button" aria-label="Lihat token" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);width:auto;min-width:0;min-height:0;margin:0;padding:8px 10px;font-size:18px;line-height:1;background:transparent;border:none;box-shadow:none;color:#475569">👁</button>
    </div>
    <span id="tokenLen" class="hint"></span>
    <div style="height:12px"></div>
    <button id="btnLogin" type="button">Masuk</button>
  </div>
  <div id="appWrap" style="display:none">
    <div class="layout">
      <nav class="topics" id="navTopics">
        <button type="button" data-topic="beranda" class="active">🛏️ Kondisi Pasien</button>
        <button type="button" data-topic="tata">📋 Tata Tertib ICU</button>
        <button type="button" data-topic="lokasi">📍 Lokasi Ruangan</button>
        <button type="button" data-topic="berita">📰 Berita RS</button>
        <button type="button" data-topic="info">🖼️ Infografis Kesehatan</button>
        <button type="button" data-topic="kepuasan">😊 Hasil Kepuasan</button>
      </nav>
      <div class="content">
        <form id="form">
          <section class="panel" id="panel-beranda">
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
              <h2>📢 Pengumuman Umum</h2>
              <p class="hint">Satu tombol untuk memanggil SEMUA keluarga di ruang tunggu lewat suara alat ESP — pengumuman jam besuk, bukan per bed. Tombol "Info jam kunjung" per bed tetap ada seperti biasa.</p>
              <button id="btnUmum" type="button" class="umum">📢 Umumkan Jam Besuk</button>
              <div class="panggil-status" id="umumStatus"></div>
            </div>
            <div class="card">
              <h2>🛏️ Kamar Pasien</h2>
              <p class="hint">Isi singkat saja. Jangan isi nama lengkap, NIK, atau isi rekam medis. <b>Kata sandi keluarga</b> (nama keluarga) dipakai keluarga untuk membuka kondisi pasiennya di halaman keluarga — beritahu kata sandinya ke keluarga pasien itu saja, dan pastikan kata sandi tiap bed <b>berbeda</b>. Kartu yang inisialnya kosong tidak disimpan.</p>
              <div class="legend">
                <span><span class="dot" style="background:#ef4444"></span>Kritis</span>
                <span><span class="dot" style="background:#22c55e"></span>Stabil</span>
                <span><span class="dot" style="background:#3b82f6"></span>Membaik</span>
              </div>
              <div id="beds"></div>
            </div>
          </section>
          <section class="panel" id="panel-tata" hidden>
            <div class="card">
              <h2>📋 Tata Tertib ICU</h2>
              <div id="rules"></div>
            </div>
          </section>
          <section class="panel" id="panel-lokasi" hidden>
            <div class="card">
              <h2>📍 Lokasi Ruangan</h2>
              <p class="hint">Lokasi ruangan di sekitar ICU (mushola, toilet, kantin, parkir, dll). Baris yang isinya kosong tidak ditampilkan ke keluarga.</p>
              <div id="lokasi"></div>
            </div>
          </section>
          <section class="panel" id="panel-berita" hidden>
            <div class="card">
              <h2>📰 Berita RS</h2>
              <label for="newsTitle">Judul</label>
              <input type="text" id="newsTitle">
              <label for="newsDate">Tanggal</label>
              <input type="date" id="newsDate">
              <label for="newsText">Isi berita</label>
              <textarea id="newsText"></textarea>
            </div>
          </section>
          <section class="panel" id="panel-info" hidden>
            <div class="card">
              <h2>🖼️ Infografis Kesehatan</h2>
              <p class="hint">Upload gambar infografis yang sudah dibuat (misalnya dari Canva atau PowerPoint). Gambar langsung tampil di halaman keluarga. Maksimal 2 MB per gambar.</p>
              <div id="infografis"></div>
            </div>
          </section>
        </form>
        <section class="panel" id="panel-kepuasan" hidden>
          <div class="card" id="kepuasanCard">
            <h2>😊 Hasil Kepuasan Keluarga</h2>
            <div id="kepuasanSummary"><p class="hint">Memuat...</p></div>
            <button class="secondary" id="btnKepuasanCsv" type="button">Unduh Hasil (CSV untuk Spreadsheet)</button>
          </div>
        </section>
        <div class="savebar"><button id="btnSave" type="button">💾 Simpan Data Shift</button></div>
      </div>
    </div>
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
// Jam di header (zona Asia/Jakarta). Data ini data per shift, bukan
// data yang berubah tiap detik — karena itu tulisannya "Data shift terakhir".
function tickClock() {
  const now = new Date();
  const tgl = now.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const jam = now.toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });
  $("clock").textContent = tgl + " • " + jam + " WIB";
}
tickClock();
setInterval(tickClock, 20000);
function tampilPill(iso) {
  const el = $("pillSaved");
  if (!iso) { el.style.display = "none"; return; }
  const d = new Date(iso);
  el.textContent = "🟢 Data terakhir disimpan: " + d.toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " WIB";
  el.style.display = "inline-block";
}
// Navigasi topik: satu "room" per topik.
const PANELS = ["beranda", "tata", "lokasi", "berita", "info", "kepuasan"];
function showPanel(name) {
  PANELS.forEach((p) => { $("panel-" + p).hidden = (p !== name); });
  document.querySelectorAll("#navTopics button").forEach((b) => {
    b.classList.toggle("active", b.dataset.topic === name);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll("#navTopics button").forEach((b) => {
  b.addEventListener("click", () => showPanel(b.dataset.topic));
});
// Teks WA "Info jam kunjung" sengaja tetap (v1.6.2), tidak dirangkai
// dari isi tata tertib, agar pengingat masker/cuci tangan tidak dobel.
function openWa(kind, row, bedNo) {
  const bed = "Bed " + bedNo;
  const inisial = row.querySelector('[data-f="inisial"]').value.trim();
  const num = waNumber(row.querySelector('[data-f="wa_keluarga"]').value);
  if (!num) { showMsg("Isi nomor WA keluarga dulu pada bed ini.", false); return; }
  const siapa = bed + (inisial ? " (" + inisial + ")" : "");
  let pesan;
  if (kind === "call") {
    pesan = "Yth. Bapak/Ibu keluarga pasien " + siapa + ", mohon segera masuk ke ruang ICU untuk menerima penjelasan dari dokter/perawat jaga. Terima kasih.";
  } else {
    pesan = "Yth. Bapak/Ibu keluarga pasien " + siapa + ", Jam besuk pukul 17.00-19.00 WIB. Jangan lupa menggunakan masker dan cuci tangan sebelum dan sesudah besuk. Jaga kesopanan saat bertanya kepada staf kami. Maksimal 1 orang pengunjung bergantian per pasien, dan dilarang foto/video. Terima kasih.";
  }
  window.open("https://wa.me/" + num + "?text=" + encodeURIComponent(pesan), "_blank");
}
// --- Panggil via alat ruang tunggu (v1.6.0) ---
// Tombol per bed. Mengirim nomor bed ke server; alat di ruang
// tunggu mengambilnya lewat WiFi dan membunyikan suara bed itu.
// Jeda wajar 3-10 detik karena alat memeriksa server tiap beberapa detik.
async function panggilViaAlat(row, bedNo) {
  const bedCode = "Bed " + bedNo;
  const btn = row.querySelector('[data-alat="alat"]');
  btn.disabled = true;
  try {
    const res = await fetch("/dashboard/panggil", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token, bed: bedNo, bed_code: bedCode }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || ("Gagal: " + res.status));
    showMsg("Panggilan " + bedCode + " dikirim ke alat ruang tunggu. Suara berbunyi 3-10 detik lagi.", true);
    loadPanggilanStatus();
  } catch (e) {
    showMsg("Panggilan gagal dikirim. " + e.message, false);
  }
  btn.disabled = false;
}
function jamWIB(iso) { try { return new Date(iso).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } }
// --- Pengumuman umum jam besuk (v1.6.0 revisi) ---
// Satu tombol untuk SEMUA keluarga di ruang tunggu. Server menyimpan
// panggilan jenis "umum"; alat memutar file suara umum (0000.mp3) dan
// menampilkan "JAM BESUK" di LCD. Bukan per bed.
async function umumkanJamBesuk() {
  const btn = $("btnUmum");
  btn.disabled = true;
  try {
    const res = await fetch("/dashboard/panggil-umum", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: token }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || ("Gagal: " + res.status));
    showMsg("Pengumuman jam besuk dikirim ke alat ruang tunggu. Suara berbunyi 3-10 detik lagi.", true);
    loadPanggilanStatus();
  } catch (e) {
    showMsg("Pengumuman gagal dikirim. " + e.message, false);
  }
  btn.disabled = false;
}
async function loadPanggilanStatus() {
  try {
    const res = await fetch("/dashboard/panggilan?token=" + encodeURIComponent(token));
    if (!res.ok) return;
    const k = await res.json();
    const last = {};
    (k.panggilan || []).forEach((p) => { if (!last[p.bed]) last[p.bed] = p; });
    document.querySelectorAll("#beds > .bed").forEach((row, idx) => {
      const el = row.querySelector('[data-panggil-status]');
      if (!el) return;
      const p = last[idx + 1];
      if (!p) { el.textContent = ""; return; }
      el.textContent = p.status === "menunggu"
        ? "🔊 Panggilan " + (p.bed_code || ("Bed " + p.bed)) + " terkirim " + jamWIB(p.waktu) + " — menunggu alat berbunyi…"
        : "✅ " + (p.bed_code || ("Bed " + p.bed)) + " sudah dipanggil " + jamWIB(p.dibunyikan_pada || p.waktu) + ".";
    });
    const umumEl = $("umumStatus");
    if (umumEl) {
      const u = (k.panggilan || []).find((p) => p.jenis === "umum");
      umumEl.textContent = !u ? "" : (u.status === "menunggu"
        ? "📢 Jam besuk diumumkan " + jamWIB(u.waktu) + " — menunggu alat berbunyi…"
        : "✅ Jam besuk sudah diumumkan " + jamWIB(u.dibunyikan_pada || u.waktu) + ".");
    }
  } catch (e) {}
}
// --- Kartu kamar pasien (v1.6.1) ---
// Kartu tetap berurutan Bed 1 s.d. Bed 12; kode bed otomatis dari nomor
// kartu (kolom "Kode bed" dihapus agar tidak dobel). Hanya kartu yang
// inisialnya terisi yang disimpan, jadi kartu kosong tidak menjadi
// pasien bayangan. Lencana status berwarna + avatar huruf inisial.
// Status lama di luar daftar pilihan tetap tampil apa adanya.
// Ringkasan lama dipetakan ke wording v1.6.2; teks tak dikenal kosong.
const STATUS_LIST = ["Kritis", "Stabil", "Membaik"];
const STATUS_WARNA = { "Kritis": "merah", "Stabil": "hijau", "Membaik": "biru", "Dalam Perawatan": "biru", "Perlu Perhatian": "kuning", "Observasi": "abu", "Dalam pemantauan": "abu" };
const RINGKASAN_LIST = [
  "Dalam Perawatan Intensif & Pemantauan Ketat",
  "Dalam Pemantauan, Masih Menggunakan Alat Bantu Napas",
  "Dalam Pemantauan, Tanpa Alat Bantu Napas",
  "Persiapan Pindah Ruangan"
];
// Petakan nilai ringkasan tersimpan lama ke pilihan v1.6.2 terdekat.
// Teks lain yang tidak dikenal menjadi kosong (perawat memilih ulang)
// dan TIDAK ditampilkan sebagai pilihan tambahan di paling bawah.
function petaRingkasan(v) {
  const s = String(v || "").trim();
  if (!s) return "";
  if (RINGKASAN_LIST.indexOf(s) >= 0) return s;
  const low = s.toLowerCase();
  if (low === "dalam pemantauan ketat dan intensif") return RINGKASAN_LIST[0];
  if (low === "dalam pemantauan kondisi stabil menggunakan alat bantu nafas") return RINGKASAN_LIST[1];
  if (low === "dalam pemantauan kondisi stabil tanpa alat bantu nafas") return RINGKASAN_LIST[2];
  if (low === "persiapan pindah ruangan") return RINGKASAN_LIST[3];
  if (low.indexOf("obat-obatan") >= 0 && low.indexOf("alat bantu nafas") >= 0) return RINGKASAN_LIST[1];
  if (low === "kondisi stabil, tanda vital dalam batas normal.") return RINGKASAN_LIST[2];
  return "";
}
function hurufAvatar(inisial) {
  let s = String(inisial || "").trim();
  if (!s) return "🛏️";
  s = s.replace(/^(tn|ny|nn|an|by|sdr|sdri)\\.?\\s*/i, "");
  const h = s.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase();
  return h || "🛏️";
}
function updateBedCard(div, i) {
  const inisial = div.querySelector('[data-f="inisial"]').value.trim();
  const status = div.querySelector('[data-f="status"]').value;
  div.querySelector('[data-bed-title]').textContent = "Bed " + (i + 1);
  div.querySelector('[data-bed-sub]').textContent = inisial || "Belum ada pasien";
  div.querySelector('[data-avatar]').textContent = hurufAvatar(inisial);
  const badge = div.querySelector('[data-badge]');
  badge.textContent = status;
  badge.className = "badge st-" + (STATUS_WARNA[status] || "abu");
}
// Peringatan kata sandi di semua kartu: (1) ada pasien tapi kata sandi
// kosong = kondisi tidak tampil di halaman keluarga; (2) kata sandi sama
// dengan bed lain = keluarga bisa membuka kondisi pasien lain, karena di
// halaman keluarga hanya ada SATU kotak kata sandi untuk semua bed.
function cekPeringatanSandi() {
  const cards = Array.from(document.querySelectorAll("#beds > .bed"));
  const norm = (v) => String(v || "").trim().toLowerCase().replace(/\\s+/g, " ");
  const terpakai = {};
  cards.forEach((div) => {
    const inisial = div.querySelector('[data-f="inisial"]').value.trim();
    const sandi = norm(div.querySelector('[data-f="kata_sandi_keluarga"]').value);
    if (inisial && sandi) terpakai[sandi] = (terpakai[sandi] || 0) + 1;
  });
  cards.forEach((div) => {
    const inisial = div.querySelector('[data-f="inisial"]').value.trim();
    const sandi = norm(div.querySelector('[data-f="kata_sandi_keluarga"]').value);
    const warn = div.querySelector('[data-warn]');
    if (inisial && !sandi) {
      warn.textContent = "⚠ Kata sandi keluarga belum diisi — kondisi tidak tampil di halaman keluarga.";
      warn.style.display = "block";
    } else if (inisial && sandi && terpakai[sandi] > 1) {
      warn.textContent = "⚠ Kata sandi ini sama dengan bed lain — ganti agar tiap keluarga hanya membuka kondisi pasiennya sendiri.";
      warn.style.display = "block";
    } else {
      warn.style.display = "none";
    }
  });
}
function bedRow(i, p) {
  p = p || {};
  const div = document.createElement("div");
  div.className = "bed";
  div.innerHTML =
    '<div class="bed-head"><div class="avatar" data-avatar>🛏️</div>' +
    '<div class="bed-title"><h3 data-bed-title>Bed ' + (i + 1) + '</h3><div class="bed-sub" data-bed-sub></div></div>' +
    '<span class="badge st-abu" data-badge>Stabil</span></div>' +
    '<label>Inisial pasien</label><input data-f="inisial" placeholder="Tn. Y">' +
    '<label>Status</label><select data-f="status"></select>' +
    '<label>Ringkasan singkat</label><select data-f="ringkasan"></select>' +
    '<label>No. WA keluarga</label><input data-f="wa_keluarga" inputmode="tel" placeholder="08xxxxxxxxxx">' +
    '<label>🔑 Kata sandi keluarga (nama keluarga)</label><input data-f="kata_sandi_keluarga" placeholder="Contoh: Keluarga Hartono" autocomplete="off">' +
    '<div class="warn" data-warn></div>' +
    '<div class="wa-btns"><button type="button" data-wa="call">Panggil keluarga masuk</button>' +
    '<button type="button" class="visit" data-wa="visit">Info jam kunjung</button>' +
    '<button type="button" class="alat" data-alat="alat">🔊 Panggil via Alat</button></div>' +
    '<div class="panggil-status" data-panggil-status></div>';
  div.querySelector('[data-f="inisial"]').value = esc(p.inisial);
  const sel = div.querySelector('[data-f="status"]');
  const pilihan = STATUS_LIST.slice();
  if (p.status && pilihan.indexOf(p.status) < 0) pilihan.push(p.status);
  pilihan.forEach((st) => {
    const opt = document.createElement("option");
    opt.value = st;
    opt.textContent = st;
    sel.appendChild(opt);
  });
  sel.value = esc(p.status) || "Stabil";
  const selR = div.querySelector('[data-f="ringkasan"]');
  const optKosong = document.createElement("option");
  optKosong.value = "";
  optKosong.textContent = "— Pilih ringkasan —";
  selR.appendChild(optKosong);
  RINGKASAN_LIST.forEach((r) => {
    const opt = document.createElement("option");
    opt.value = r;
    opt.textContent = r;
    selR.appendChild(opt);
  });
  selR.value = petaRingkasan(p.ringkasan);
  div.querySelector('[data-f="wa_keluarga"]').value = esc(p.wa_keluarga);
  div.querySelector('[data-f="kata_sandi_keluarga"]').value = esc(p.kata_sandi_keluarga);
  ["inisial", "kata_sandi_keluarga"].forEach((f) => {
    div.querySelector('[data-f="' + f + '"]').addEventListener("input", () => { updateBedCard(div, i); cekPeringatanSandi(); });
  });
  sel.addEventListener("change", () => updateBedCard(div, i));
  div.querySelector('[data-wa="call"]').addEventListener("click", () => openWa("call", div, i + 1));
  div.querySelector('[data-wa="visit"]').addEventListener("click", () => openWa("visit", div, i + 1));
  div.querySelector('[data-alat="alat"]').addEventListener("click", () => panggilViaAlat(div, i + 1));
  updateBedCard(div, i);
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
  // Data pasien lama dimuat ke kartu sesuai nomor pada bed_code-nya
  // (misal "Bed 3" masuk kartu Bed 3), kartu lain benar-benar kosong.
  const perBed = {};
  (s.pasien || []).forEach((p) => {
    const m = String(p.bed_code || "").match(/(\\d+)/);
    const n = m ? Number(m[1]) : 0;
    if (n >= 1 && n <= 12 && !perBed[n]) perBed[n] = p;
  });
  for (let i = 0; i < 12; i++) beds.appendChild(bedRow(i, perBed[i + 1]));
  cekPeringatanSandi();
  const rules = $("rules"); rules.innerHTML = "";
  for (let i = 0; i < 6; i++) rules.appendChild(ruleRow(i, (d.tata_tertib_icu || [])[i]));
  const lok = $("lokasi"); lok.innerHTML = "";
  for (let i = 0; i < 20; i++) lok.appendChild(lokasiRow(i, (d.lokasi_ruangan || [])[i]));
  const inf = $("infografis"); inf.innerHTML = "";
  for (let i = 0; i < 4; i++) inf.appendChild(infoRow(i, (d.infografis_kesehatan || [])[i]));
  const news = (d.berita_rs || [])[0] || {};
  $("newsTitle").value = esc(news.title);
  $("newsDate").value = esc(news.date);
  $("newsText").value = esc(news.text);
  window._oldData = d;
  tampilPill(d._file_diubah_pada);
  loadKepuasan();
  loadPanggilanStatus();
  if (!window._panggilTimer) window._panggilTimer = setInterval(loadPanggilanStatus, 15000);
}
async function loadKepuasan() {
  const box = $("kepuasanSummary");
  try {
    const res = await fetch("/dashboard/kepuasan?token=" + encodeURIComponent(token));
    if (!res.ok) throw new Error();
    const k = await res.json();
    let html = "<p><b>Total jawaban: " + k.total + "</b></p>";
    html += "<p>1. Puas dengan pelayanan petugas ICU — 😊 Puas: " + (k.q1.puas || 0) + " &nbsp; 😐 Cukup: " + (k.q1.cukup || 0) + " &nbsp; 😞 Kurang: " + (k.q1.kurang || 0) + "</p>";
    html += "<p>2. Terbantu mendapatkan informasi dengan alat — 😊 Sangat terbantu: " + (k.q2.terbantu || 0) + " &nbsp; 😐 Cukup terbantu: " + (k.q2.cukup || 0) + " &nbsp; 😞 Kurang terbantu: " + (k.q2.kurang || 0) + "</p>";
    html += "<p>3. Informasi mudah dipahami — 😊 Mudah dipahami: " + (k.q3.mudah || 0) + " &nbsp; 😐 Cukup: " + (k.q3.cukup || 0) + " &nbsp; 😞 Sulit dipahami: " + (k.q3.sulit || 0) + "</p>";
    html += "<p>4. Informasi sesuai kebutuhan — 😊 Sesuai: " + (k.q4.sesuai || 0) + " &nbsp; 😐 Cukup sesuai: " + (k.q4.cukup || 0) + " &nbsp; 😞 Kurang sesuai: " + (k.q4.kurang || 0) + "</p>";
    html += "<p>5. Setuju alat tetap digunakan — 😊 Setuju: " + (k.q5.setuju || 0) + " &nbsp; 😐 Ragu-ragu: " + (k.q5.ragu || 0) + " &nbsp; 😞 Tidak setuju: " + (k.q5.tidak || 0) + "</p>";
    if ((k.latest || []).length) {
      html += '<p class="hint">Terbaru:</p>' + k.latest.map((e) => '<p class="hint">' + esc(e.waktu) + ' — 1: ' + esc(e.q1 || "-") + ', 2: ' + esc(e.q2 || "-") + ', 3: ' + esc(e.q3 || "-") + ', 4: ' + esc(e.q4 || "-") + ', 5: ' + esc(e.q5 || "-") + '</p>').join('');
    }
    box.innerHTML = html;
  } catch (e) {
    box.innerHTML = '<p class="hint">Belum ada jawaban kepuasan.</p>';
  }
}
$("btnKepuasanCsv").addEventListener("click", () => {
  window.location.href = "/dashboard/kepuasan.csv?token=" + encodeURIComponent(token);
});
$("btnUmum").addEventListener("click", umumkanJamBesuk);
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
    $("appWrap").style.display = "block";
  } catch (e) { showMsg(e.message, false); }
});
async function doSave() {
  const btn = $("btnSave"); btn.disabled = true; btn.textContent = "Menyimpan...";
  try {
    const old = window._oldData || {};
    const pasien = [];
    document.querySelectorAll("#beds .bed").forEach((row, idx) => {
      const inisial = row.querySelector('[data-f="inisial"]').value.trim();
      if (!inisial) return; // kartu kosong tidak disimpan sebagai pasien
      pasien.push({
        bed_code: "Bed " + (idx + 1),
        inisial,
        status: row.querySelector('[data-f="status"]').value,
        ringkasan: row.querySelector('[data-f="ringkasan"]').value.trim(),
        wa_keluarga: row.querySelector('[data-f="wa_keluarga"]').value.trim(),
        kata_sandi_keluarga: row.querySelector('[data-f="kata_sandi_keluarga"]').value.trim()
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
    tampilPill(new Date().toISOString());
    showMsg("Tersimpan. Xiaozhi dan halaman keluarga sekarang memakai data shift ini.", true);
  } catch (err) { showMsg(err.message, false); }
  btn.disabled = false; btn.textContent = "💾 Simpan Data Shift";
}
$("btnSave").addEventListener("click", doSave);
$("form").addEventListener("submit", (e) => { e.preventDefault(); doSave(); });
</script>
</body>
</html>`;

// --- Halaman keluarga (publik, tanpa token): info ICU + kepuasan ---
// Kondisi pasien TIDAK tampil terbuka dan tidak ada daftar bed: hanya
// SATU kotak kata sandi di bawah judul "KONDISI PASIEN SAAT INI".
// Keluarga memasukkan kata sandi keluarga (nama keluarga) dan kondisi
// bed yang kata sandinya cocok dibuka lewat POST /keluarga/buka;
// pemeriksaan kata sandi dilakukan di server. Kondisi pasien (inisial/
// status/ringkasan) TIDAK ada di HTML ini. Informasi lain (tata tertib,
// lokasi, berita, infografis, kepuasan) tetap terbuka tanpa kata sandi.
// Nomor WA keluarga dan kata sandi tidak pernah tampil di halaman ini.
function escHtml(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// Warna lencana status, dihitung di server. Halaman keluarga hanya
// menerima nama warnanya, jadi kata status tidak ada di HTML publik.
function warnaStatus(status) {
  switch (String(status || "")) {
    case "Stabil": return "hijau";
    case "Membaik": case "Dalam Perawatan": return "biru";
    case "Perlu Perhatian": return "kuning";
    case "Kritis": return "merah";
    default: return "abu"; // Observasi, Dalam pemantauan, dan lainnya
  }
}
function keluargaPage(d) {
  const s = d.shift_terakhir || {};
  const adaPasien = (s.pasien || []).some((p) => String(p.inisial || "").trim());
  const kotakSandi = adaPasien ? `
    <div class="kamar">
      <p class="kamar-hint">Demi privasi, kondisi tiap pasien hanya bisa dibuka oleh keluarganya sendiri. Masukkan kata sandi keluarga (nama keluarga) yang diberikan perawat jaga — kondisi pasien Anda akan tampil di sini.</p>
      <div class="buka-row">
        <input type="text" id="sandiKeluarga" placeholder="Kata sandi keluarga (nama keluarga)" autocomplete="off" enterkeyhint="go">
        <button type="button" id="btnBuka">Buka Kondisi</button>
      </div>
      <p class="kamar-msg" id="bukaMsg"></p>
      <div id="hasilBuka"></div>
    </div>` : "<p>Data pasien shift ini belum tersedia. Silakan tanya ke perawat jaga.</p>";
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
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: linear-gradient(180deg, #e0f2f7 0%, #f2f7f9 240px, #f2f5f7 240px); color: #1c2b33; min-height: 100vh; }
  header { background: linear-gradient(135deg, #0e7490 0%, #0891b2 55%, #2563eb 100%); color: #fff; padding: 22px 16px 20px; }
  header h1 { margin: 0; font-size: 22px; }
  header p { margin: 6px 0 0; font-size: 13.5px; opacity: .95; }
  main { max-width: 720px; margin: 0 auto; padding: 16px 12px 40px; }
  .card { background: #fff; border: 1px solid #dbeafe; border-radius: 16px; padding: 16px; margin-bottom: 14px; box-shadow: 0 2px 10px rgba(14,116,144,.10); }
  .card h2 { margin: 0 0 12px; font-size: 17px; color: #0e7490; }
  .hint { font-size: 13.5px; color: #64748b; line-height: 1.55; margin: 0 0 14px; }
  .kamar { border: 1px solid #bae6fd; border-radius: 16px; padding: 14px; margin-bottom: 12px; background: linear-gradient(180deg, #f0f9ff, #ffffff); }
  .kamar-head { display: flex; align-items: center; justify-content: space-between; }
  .kamar-nama { font-size: 18px; font-weight: 800; color: #0c4a6e; }
  .gembok { font-size: 22px; }
  .kamar-hint { font-size: 13.5px; color: #64748b; line-height: 1.55; margin: 8px 0 10px; }
  .buka-row { display: flex; gap: 8px; }
  .buka-row input { flex: 1; min-width: 0; padding: 12px; font-size: 16px; border: 1px solid #cbd5e1; border-radius: 10px; min-height: 52px; }
  .buka-row input:focus { outline: none; border-color: #0891b2; box-shadow: 0 0 0 3px rgba(8,145,178,.15); }
  .buka-row button { flex: 0 0 auto; padding: 12px 18px; font-size: 15.5px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0e7490, #2563eb); border: 0; border-radius: 10px; cursor: pointer; min-height: 52px; }
  .buka-row button:disabled { opacity: .6; }
  .kamar-msg { color: #b91c1c; font-size: 14px; line-height: 1.5; margin: 8px 0 0; min-height: 0; }
  .kamar-msg:empty { margin: 0; }
  .isi-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
  .isi-head b { font-size: 16.5px; color: #0c4a6e; }
  .badge { flex: 0 0 auto; padding: 6px 13px; border-radius: 999px; font-size: 13px; font-weight: 700; white-space: nowrap; }
  .w-hijau { background: #dcfce7; color: #166534; }
  .w-biru { background: #dbeafe; color: #1d4ed8; }
  .w-kuning { background: #fef3c7; color: #92400e; }
  .w-abu { background: #e2e8f0; color: #475569; }
  .w-merah { background: #fee2e2; color: #b91c1c; }
  .kamar-isi p { margin: 8px 0 0; font-size: 14.5px; line-height: 1.6; }
  ul { margin: 0; padding-left: 18px; line-height: 1.7; font-size: 14.5px; }
  .news p, .info p { margin: 4px 0 12px; font-size: 14.5px; line-height: 1.55; }
  .info img { width: 100%; border-radius: 10px; margin-bottom: 6px; }
  .faces { display: flex; gap: 10px; }
  .faces button { flex: 1; padding: 12px 4px; font-size: 15px; background: #f0f9ff; border: 2px solid #bae6fd; border-radius: 12px; cursor: pointer; color: #1c2b33; min-height: 76px; }
  .faces button .emo { font-size: 34px; display: block; }
  .faces button.picked { border-color: #0891b2; background: #cffafe; }
  #btnKirim { width: 100%; padding: 14px; margin-top: 14px; font-size: 16px; font-weight: 700; color: #fff; background: linear-gradient(135deg, #0e7490, #2563eb); border: 0; border-radius: 12px; cursor: pointer; min-height: 52px; }
  #btnKirim:disabled { opacity: .5; }
  #thanks { display: none; padding: 12px; border-radius: 10px; background: #dcfce7; color: #166534; font-size: 14.5px; margin-top: 12px; }
  .q { font-weight: 600; font-size: 14.5px; margin: 14px 0 8px; }
  footer { text-align: center; font-size: 12px; color: #64748b; line-height: 1.6; }
</style>
</head>
<body>
<header>
  <h1>Informasi ICU — RSUD Koja</h1>
  <p>Data shift terakhir: ${escHtml(s.shift || "-")}, ${escHtml(s.date || "-")} • Perawat jaga: ${escHtml(s.perawat_jaga || "-")}</p>
</header>
<main>
  <div class="card"><h2>🛏️ KONDISI PASIEN SAAT INI</h2>
    ${kotakSandi}
  </div>
  <div class="card"><h2>📋 Tata Tertib ICU</h2><ul>${rules}</ul></div>
  <div class="card"><h2>📍 Lokasi Ruangan</h2><ul>${lokasi}</ul></div>
  <div class="card"><h2>📰 Berita RS</h2>${berita}</div>
  <div class="card"><h2>🖼️ Infografis Kesehatan</h2>${info}</div>
  <div class="card"><h2>😊 Kepuasan Keluarga</h2>
    <p class="q">1. Apakah Anda puas dengan pelayanan petugas kami di ICU?</p>
    <div class="faces" id="faces1">
      <button type="button" data-v="puas"><span class="emo">😊</span>Puas</button>
      <button type="button" data-v="cukup"><span class="emo">😐</span>Cukup</button>
      <button type="button" data-v="kurang"><span class="emo">😞</span>Kurang</button>
    </div>
    <p class="q">2. Apakah Anda terbantu mendapatkan informasi dengan alat yang kami sediakan?</p>
    <div class="faces" id="faces2">
      <button type="button" data-v="terbantu"><span class="emo">😊</span>Sangat terbantu</button>
      <button type="button" data-v="cukup"><span class="emo">😐</span>Cukup terbantu</button>
      <button type="button" data-v="kurang"><span class="emo">😞</span>Kurang terbantu</button>
    </div>
    <p class="q">3. Apakah informasi yang diberikan mudah dipahami?</p>
    <div class="faces" id="faces3">
      <button type="button" data-v="mudah"><span class="emo">😊</span>Mudah dipahami</button>
      <button type="button" data-v="cukup"><span class="emo">😐</span>Cukup</button>
      <button type="button" data-v="sulit"><span class="emo">😞</span>Sulit dipahami</button>
    </div>
    <p class="q">4. Apakah informasi yang disampaikan sesuai dengan kebutuhan Anda?</p>
    <div class="faces" id="faces4">
      <button type="button" data-v="sesuai"><span class="emo">😊</span>Sesuai</button>
      <button type="button" data-v="cukup"><span class="emo">😐</span>Cukup sesuai</button>
      <button type="button" data-v="kurang"><span class="emo">😞</span>Kurang sesuai</button>
    </div>
    <p class="q">5. Apakah Anda setuju alat ini tetap digunakan sebagai sistem informasi di ruang tunggu?</p>
    <div class="faces" id="faces5">
      <button type="button" data-v="setuju"><span class="emo">😊</span>Setuju</button>
      <button type="button" data-v="ragu"><span class="emo">😐</span>Ragu-ragu</button>
      <button type="button" data-v="tidak"><span class="emo">😞</span>Tidak setuju</button>
    </div>
    <button id="btnKirim" disabled>Kirim Penilaian</button>
    <div id="thanks">Terima kasih atas penilaian Anda. 🙏</div>
  </div>
  <footer>RSUD Koja — Rumah Sehat Untuk Jakarta<br>Kondisi pasien hanya tampil setelah kata sandi keluarga dimasukkan. Untuk obat, diagnosis, atau keputusan medis, silakan tanya langsung ke perawat / dokter jaga.</footer>
</main>
<script>
// Membuka kondisi pasien dengan kata sandi keluarga. Hanya ada SATU
// kotak kata sandi; server mencari bed yang kata sandinya cocok dan
// mengembalikan kondisinya. Pemeriksaan kata sandi dilakukan di server;
// kondisi tidak ada di halaman ini sebelum kata sandi benar. Isi
// ditampilkan memakai textContent (aman dari sisipan HTML).
async function bukaKondisi() {
  const input = document.getElementById("sandiKeluarga");
  const btn = document.getElementById("btnBuka");
  const msgEl = document.getElementById("bukaMsg");
  const sandi = input.value.trim();
  if (!sandi) { msgEl.textContent = "Isi kata sandi keluarga dulu ya."; input.focus(); return; }
  btn.disabled = true; btn.textContent = "Membuka..."; msgEl.textContent = "";
  try {
    const res = await fetch("/keluarga/buka", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kata_sandi: sandi }) });
    const out = await res.json();
    if (!res.ok) { msgEl.textContent = (out && out.error) || "Kata sandi salah. Coba lagi atau tanyakan ke perawat jaga."; return; }
    const hasil = document.getElementById("hasilBuka");
    hasil.innerHTML = "";
    (out.hasil || []).forEach((h) => {
      const blok = document.createElement("div"); blok.className = "kamar-isi";
      const head = document.createElement("div"); head.className = "isi-head";
      const nama = document.createElement("b"); nama.textContent = h.bed_code + " (" + h.inisial + ")";
      const badge = document.createElement("span"); badge.className = "badge w-" + (h.warna || "abu"); badge.textContent = h.status;
      head.appendChild(nama); head.appendChild(badge);
      const p = document.createElement("p"); p.textContent = h.ringkasan;
      blok.appendChild(head); blok.appendChild(p);
      hasil.appendChild(blok);
    });
    document.querySelector(".buka-row").style.display = "none";
    document.querySelector(".kamar-hint").style.display = "none";
  } catch (e) {
    msgEl.textContent = "Gagal menghubungi server. Coba lagi.";
  } finally {
    btn.disabled = false; btn.textContent = "Buka Kondisi";
  }
}
const btnBuka = document.getElementById("btnBuka");
if (btnBuka) {
  btnBuka.addEventListener("click", bukaKondisi);
  document.getElementById("sandiKeluarga").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); bukaKondisi(); }
  });
}
const pick = { q1: "", q2: "", q3: "", q4: "", q5: "" };
function bindFaces(id, key) {
  document.querySelectorAll("#" + id + " button").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll("#" + id + " button").forEach((x) => x.classList.remove("picked"));
      b.classList.add("picked");
      pick[key] = b.dataset.v;
      document.getElementById("btnKirim").disabled = !(pick.q1 && pick.q2 && pick.q3 && pick.q4 && pick.q5);
    });
  });
}
bindFaces("faces1", "q1");
bindFaces("faces2", "q2");
bindFaces("faces3", "q3");
bindFaces("faces4", "q4");
bindFaces("faces5", "q5");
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
// IP asli pengunjung di balik proxy Railway (untuk batas percobaan kata sandi).
app.set("trust proxy", 1);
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
    const d = await loadData();
    // Waktu data.json terakhir diubah, untuk indikator "Data terakhir
    // disimpan" di dashboard. Hanya untuk dashboard bertoken.
    try { d._file_diubah_pada = (await stat(join(__dirname, "data.json"))).mtime.toISOString(); } catch {}
    res.json(d);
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
    res.set("Cache-Control", "no-store");
    res.type("html").send(keluargaPage(await loadData()));
  } catch {
    res.status(500).send("Data tidak bisa dibaca.");
  }
});
app.post("/keluarga/kepuasan", async (req, res) => {
  const q1 = req.body?.q1, q2 = req.body?.q2, q3 = req.body?.q3, q4 = req.body?.q4, q5 = req.body?.q5;
  if (!["puas", "cukup", "kurang"].includes(q1) ||
      !["terbantu", "cukup", "kurang"].includes(q2) ||
      !["mudah", "cukup", "sulit"].includes(q3) ||
      !["sesuai", "cukup", "kurang"].includes(q4) ||
      !["setuju", "ragu", "tidak"].includes(q5)) {
    return res.status(400).json({ error: "Jawaban tidak valid." });
  }
  try {
    const list = await loadKepuasan();
    list.push({ waktu: new Date().toISOString(), q1, q2, q3, q4, q5 });
    await writeFile(KEPUASAN_FILE, JSON.stringify(list.slice(-1000), null, 2), "utf-8");
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: "Gagal menyimpan jawaban." });
  }
});
// Keluarga membuka kondisi pasiennya dengan kata sandi keluarga (nama
// keluarga yang diisi perawat di dashboard). Di halaman keluarga hanya
// ada SATU kotak kata sandi (tanpa daftar bed): server mencari bed yang
// kata sandinya cocok dan mengembalikan kondisi bed itu. Pemeriksaan
// kata sandi di server: kondisi tidak ada di HTML /keluarga sebelum kata
// sandi benar. Pencocokan mengabaikan huruf besar/kecil dan spasi
// berlebih. Percobaan salah dibatasi (maks 10x per 10 menit per IP) agar
// kata sandi tidak mudah ditebak berulang. Kata sandi tidak pernah
// dikembalikan, dan respons hanya berisi kode bed/inisial/status/
// ringkasan bed yang cocok. Bila kata sandi yang sama dipakai lebih dari
// satu bed, semua yang cocok dikembalikan (dashboard memperingatkan
// duplikat agar perawat menggantinya).
const percobaanBuka = new Map(); // kunci: ip -> { gagal, sejak }
function normalisasiSandi(v) { return String(v || "").trim().toLowerCase().replace(/\s+/g, " "); }
app.post("/keluarga/buka", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const sandi = normalisasiSandi(req.body?.kata_sandi);
  if (!sandi) return res.status(400).json({ ok: false, error: "Isi kata sandi keluarga dulu ya." });
  const kunci = (req.ip || "?");
  const now = Date.now();
  let rec = percobaanBuka.get(kunci);
  if (rec && now - rec.sejak > 10 * 60 * 1000) { percobaanBuka.delete(kunci); rec = undefined; }
  if (rec && rec.gagal >= 10) {
    return res.status(429).json({ ok: false, error: "Terlalu banyak percobaan salah. Tunggu 10 menit, atau tanyakan kata sandinya ke perawat jaga." });
  }
  try {
    const d = await loadData();
    const pasien = (d.shift_terakhir && d.shift_terakhir.pasien) || [];
    const cocok = pasien.filter((p) => {
      const sandiBenar = normalisasiSandi(p.kata_sandi_keluarga);
      return sandiBenar && sandi === sandiBenar;
    });
    if (!cocok.length) {
      if (!rec) { rec = { gagal: 0, sejak: now }; percobaanBuka.set(kunci, rec); }
      rec.gagal += 1;
      if (percobaanBuka.size > 500) {
        for (const [k, v] of percobaanBuka) { if (now - v.sejak > 10 * 60 * 1000) percobaanBuka.delete(k); }
      }
      return res.status(401).json({ ok: false, error: "Kata sandi salah. Periksa kembali nama keluarga yang diberikan perawat jaga." });
    }
    percobaanBuka.delete(kunci);
    res.json({
      ok: true,
      hasil: cocok.map((p) => ({ bed_code: p.bed_code, inisial: p.inisial, status: p.status, ringkasan: normalisasiRingkasan(p.ringkasan), warna: warnaStatus(p.status) }))
    });
  } catch {
    res.status(500).json({ ok: false, error: "Data tidak bisa dibaca. Coba lagi." });
  }
});
app.get("/dashboard/kepuasan", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const list = await loadKepuasan();
  // Jawaban lama (2 pertanyaan) tetap terhitung di q1/q2; q3-q5 kosong
  // untuk entri lama. Field yang tidak ada tidak merusak ringkasan.
  const q1 = { puas: 0, cukup: 0, kurang: 0 };
  const q2 = { terbantu: 0, cukup: 0, kurang: 0 };
  const q3 = { mudah: 0, cukup: 0, sulit: 0 };
  const q4 = { sesuai: 0, cukup: 0, kurang: 0 };
  const q5 = { setuju: 0, ragu: 0, tidak: 0 };
  list.forEach((e) => {
    if (e.q1 in q1) q1[e.q1]++;
    if (e.q2 in q2) q2[e.q2]++;
    if (e.q3 in q3) q3[e.q3]++;
    if (e.q4 in q4) q4[e.q4]++;
    if (e.q5 in q5) q5[e.q5]++;
  });
  res.json({ total: list.length, q1, q2, q3, q4, q5, latest: list.slice(-10).reverse() });
});
app.get("/dashboard/kepuasan.csv", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const list = await loadKepuasan();
  const csv = "waktu,kepuasan_pelayanan_petugas,terbantu_informasi_alat,informasi_mudah_dipahami,informasi_sesuai_kebutuhan,setuju_alat_tetap_digunakan\n" +
    list.map((e) => [e.waktu, e.q1, e.q2, e.q3, e.q4, e.q5].map((v) => (v == null ? "" : v)).join(",")).join("\n");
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
      // Hanya kartu yang inisialnya terisi yang disimpan (kartu kosong
      // tidak menjadi pasien bayangan). Kode bed otomatis "Bed N" dari
      // dashboard; di sini dibatasi panjangnya saja.
      pasien: data.shift_terakhir.pasien
        .filter((p) => String(p.inisial || "").trim())
        .slice(0, 12).map((p) => ({
        bed_code: String(p.bed_code || "").slice(0, 20),
        inisial: String(p.inisial || "").slice(0, 20),
        status: String(p.status || "Stabil").slice(0, 30),
        ringkasan: normalisasiRingkasan(p.ringkasan),
        wa_keluarga: String(p.wa_keluarga || "").replace(/[^0-9+]/g, "").slice(0, 20),
        // Kata sandi keluarga (nama keluarga) untuk membuka kondisi di
        // halaman /keluarga. Hanya tersimpan di data.json + dashboard
        // bertoken; tidak dikembalikan tool MCP / alat / halaman publik.
        kata_sandi_keluarga: String(p.kata_sandi_keluarga || "").trim().slice(0, 60),
      })),
    },
    tata_tertib_icu: (data.tata_tertib_icu || []).slice(0, 10).map((r) => ({
      title: String(r.title || "").slice(0, 80),
      text: String(r.text || "").slice(0, 500),
    })),
    lokasi_ruangan: (data.lokasi_ruangan || []).slice(0, 20).map((r) => ({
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

// --- Panggilan keluarga via alat ruang tunggu (v1.6.0) ---
// Hanya nomor bed + waktu yang disimpan (panggilan.json). Tidak ada nama,
// nomor WA keluarga, atau kondisi pasien di sini maupun di alat.
// Panggilan per bed: jenis "per-bed". Pengumuman jam besuk: jenis "umum".
// GET /alat/panggilan ikut mengembalikan inisial pasien bed itu (dari
// data.json) untuk ditampilkan di LCD — suara tetap hanya nomor bed.
const PANGGILAN_FILE = join(__dirname, "panggilan.json");
async function loadPanggilan() {
  try {
    const list = JSON.parse(await readFile(PANGGILAN_FILE, "utf-8"));
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
async function savePanggilan(list) {
  await writeFile(PANGGILAN_FILE, JSON.stringify(list.slice(-50), null, 2), "utf-8");
}
// Dashboard: perawat menekan tombol "Panggil via Alat" pada satu bed.
app.post("/dashboard/panggil", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const bed = Number(req.body?.bed);
  if (!Number.isInteger(bed) || bed < 1 || bed > 12) return res.status(400).json({ error: "Nomor bed harus 1-12." });
  try {
    let list = await loadPanggilan();
    list = list.filter((p) => !(p.status === "menunggu" && p.bed === bed));
    const call = { id: Date.now(), jenis: "per-bed", bed, bed_code: String(req.body?.bed_code || ("Bed " + bed)).slice(0, 20), waktu: new Date().toISOString(), status: "menunggu" };
    list.push(call);
    await savePanggilan(list);
    res.json({ ok: true, panggilan: call });
  } catch { res.status(500).json({ error: "Gagal menyimpan panggilan." }); }
});
// Dashboard: perawat menekan SATU tombol "📢 Umumkan Jam Besuk" untuk
// SEMUA keluarga di ruang tunggu (bukan per bed). Disimpan dengan jenis
// "umum" agar alat membedakannya dari panggilan per bed.
app.post("/dashboard/panggil-umum", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  try {
    let list = await loadPanggilan();
    list = list.filter((p) => !(p.status === "menunggu" && p.jenis === "umum"));
    const call = { id: Date.now(), jenis: "umum", bed: 0, bed_code: "Umum", waktu: new Date().toISOString(), status: "menunggu" };
    list.push(call);
    await savePanggilan(list);
    res.json({ ok: true, panggilan: call });
  } catch { res.status(500).json({ error: "Gagal menyimpan pengumuman." }); }
});
// Dashboard: status panggilan terakhir per bed + pengumuman umum terakhir.
app.get("/dashboard/panggilan", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const list = await loadPanggilan();
  res.json({ panggilan: list.slice(-20).reverse() });
});
// Alat (ESP-01): mengambil panggilan tertua yang masih menunggu.
// Ikut mengembalikan jenis ("per-bed" / "umum") dan inisial pasien bed itu
// (dari data.json) untuk ditampilkan di LCD. Suara tetap hanya nomor bed;
// inisial hanya tampil di LCD, sama seperti yang tampil publik di /keluarga.
app.get("/alat/panggilan", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const list = await loadPanggilan();
  const next = list.find((p) => p.status === "menunggu");
  if (!next) return res.json({ ada: false });
  let inisial = "";
  if (next.jenis !== "umum" && next.bed >= 1 && next.bed <= 12) {
    try {
      const d = await loadData();
      const pasien = (d.shift_terakhir && d.shift_terakhir.pasien) || [];
      const cocok = pasien.find((p) => p.bed_code === next.bed_code) || pasien[next.bed - 1] || {};
      inisial = String(cocok.inisial || "").slice(0, 20);
    } catch { inisial = ""; }
  }
  res.json({ ada: true, id: next.id, jenis: next.jenis || "per-bed", bed: next.bed, bed_code: next.bed_code, waktu: next.waktu, inisial });
});
// Alat (ESP-01): melapor bahwa panggilan sudah dibunyikan.
app.post("/alat/selesai", async (req, res) => {
  if (!checkDashboardToken(req, res)) return;
  const id = Number(req.body?.id);
  if (!id) return res.status(400).json({ error: "id panggilan tidak ada." });
  try {
    const list = await loadPanggilan();
    const p = list.find((x) => x.id === id);
    if (!p) return res.status(404).json({ error: "Panggilan tidak ditemukan." });
    p.status = "dibunyikan";
    p.dibunyikan_pada = new Date().toISOString();
    await savePanggilan(list);
    res.json({ ok: true });
  } catch { res.status(500).json({ error: "Gagal menyimpan status panggilan." }); }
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
