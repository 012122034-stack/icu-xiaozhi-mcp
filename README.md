# MCP Server — Website ICU untuk Xiaozhi

Server ini yang ditempel ke Console Xiaozhi. Prototipe website di Muse
hanya menjalankan logika tool yang sama di dalam Muse — server inilah
yang bisa dijangkau Xiaozhi dari internet.

## 1. Isi datanya dulu

Edit `data.json` tiap shift:
- `shift_terakhir`: tanggal, shift (Pagi/Siang/Malam), perawat jaga, dan
  `pasien` per bed: `bed_code` (contoh "Bed 3"), `inisial` (contoh "Tn. U"),
  `status` (Stabil / Membaik / Perlu pemantauan ketat), `ringkasan` singkat.
- `tata_tertib_icu`: jam besuk, jumlah pengunjung, larangan, dll.
- `cuci_tangan_6_langkah` dan `momen_cuci_tangan`: sudah berisi standar
  Kemenkes/WHO, ubah sesuai SOP RS kamu.
- `berita_rs`: berita terbaru RS.

**Jangan isi nama lengkap pasien, NIK, atau isi rekam medis.**
Hanya kode bed / inisial dan ringkasan singkat.

## 2. Jalankan di laptop (tes lokal)

```bash
cd icu-xiaozhi-mcp
npm install
npm start
```

Cek di browser: `http://localhost:3000/health`
Harus muncul `{"ok":true,"server":"icu-waiting-room"}`.

Tes MCP-nya (di terminal lain):
```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```
Harus muncul 5 tool: `get_kondisi_pasien`, `get_tata_tertib_icu`,
`get_cuci_tangan_6_langkah`, `get_momen_cuci_tangan`, `get_berita_rs`.

## 3. Deploy ke alamat publik HTTPS (wajib untuk Xiaozhi)

Xiaozhi tidak bisa membuka `localhost`. Pilih salah satu:

**A. Tes cepat — ngrok (sementara)**
```bash
ngrok http 3000
```
Pakai alamat `https://....ngrok-free.app` yang muncul. Tutup ngrok,
alamatnya hilang — jadi ini hanya untuk tes.

**B. Permanen — Render (gratis)**
1. Upload folder ini ke GitHub.
2. Di Render: New → Web Service → pilih repo ini.
3. Build Command: `npm install` — Start Command: `npm start`.
4. Tambah Environment Variable: `MCP_TOKEN` (isi kata sandi acak).
5. Setelah deploy, alamatnya contoh: `https://icu-xiaozhi-mcp.onrender.com`

## 4. Tempel ke Console Xiaozhi

1. Buka Console Xiaozhi (xiaozhi.me), masuk ke perangkat / agen ruang tunggu.
2. Di bagian MCP / konfigurasi server, tambahkan server baru:
   - Nama: `icu-waiting-room`
   - URL: `https://ALAMAT-KAMU/mcp` (ganti ALAMAT-KAMU dengan alamat deploy kamu)
   - Kalau versi Xiaozhi kamu hanya menerima SSE, pakai `https://ALAMAT-KAMU/sse`
   - Token: isi `MCP_TOKEN` yang sama, bila kamu mengaktifkannya.
3. Simpan, lalu cek daftar tool di console — harus muncul 5 tool di atas.
4. Tes dari perangkat Xiaozhi: "Jam besuk ICU jam berapa?",
   "Bagaimana kondisi pasien Bed 3?", "Cuci tangan yang benar bagaimana?"

## 5. Kalau gagal tersambung, cek ini dulu

- `/health` bisa dibuka dari browser? Kalau tidak, server belum jalan / deploy gagal.
- Alamatnya `https://` (bukan `http://` dan bukan `localhost`)?
- Token di console sama persis dengan `MCP_TOKEN` di server?
- Di console, tipe transportnya Streamable HTTP (`/mcp`) atau SSE (`/sse`)?
  Coba ganti ke yang satunya bila yang pertama gagal.
- `data.json` sudah diisi? Kalau kosong, Xiaozhi akan menjawab
  "data shift ini belum tersedia" — itu normal, bukan error sambungan.

## Keamanan

- Xiaozhi hanya menjawab dari `data.json`. Untuk diagnosis, obat, dosis,
  prognosis, atau keputusan medis, tool mengarahkan keluarga ke
  perawat / dokter jaga.
- Jangan bagikan `MCP_TOKEN` ke keluarga pasien — token hanya untuk
  Console Xiaozhi.
