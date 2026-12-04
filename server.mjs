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
import { readFile } from "node:fs/promises";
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
  const server = new McpServer({ name: "icu-waiting-room", version: "1.0.0" });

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

  return server;
}

const app = express();
app.use(express.json());

// Cek kesehatan — buka di browser untuk memastikan server hidup
app.get("/health", (_req, res) => res.json({ ok: true, server: "icu-waiting-room" }));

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
  console.log(`  Health         : GET  http://localhost:${PORT}/health`);
  console.log(TOKEN ? "  Auth: token aktif" : "  Auth: tanpa token (isi MCP_TOKEN di .env untuk mengaktifkan)");
});
