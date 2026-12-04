# MCP Server — Website ICU untuk Xiaozhi

Server ini yang ditempel ke Console Xiaozhi. Prototipe website di Muse
hanya menjalankan logika tool yang sama di dalam Muse — server inilah
yang bisa dijangkau Xiaozhi dari internet.

## 1. Isi datanya — lewat Dashboard (paling mudah)

Buka di HP: `https://ALAMAT-KAMU/dashboard`, masukkan token (`MCP_TOKEN`),
isi kotak-kotaknya (tanggal, shift, perawat jaga, kondisi pasien per bed,
tata tertib, cuci tangan, berita RS), lalu klik **Simpan Data Shift**.
Xiaozhi langsung menjawab dari data baru itu.

Catatan: dashboard menyimpan ke `data.json` di server. Supaya data tidak
kembali ke versi lama saat Railway deploy ulang, klik **Unduh data.json**
di dashboard lalu upload file itu ke GitHub repo ini (ganti file lama).

Bisa juga edit `data.json` langsung tiap shift (cara lama):
- `shift_terakhir`: tanggal, shift (Pagi/Sore/Malam), perawat jaga, dan
  `pasien` per bed: `bed_code` (contoh "Bed 3"), `inisial` (contoh "Tn. Y"),
  `status` (Stabil / Membaik / Dalam pemantauan / Kritis), `ringkasan` singkat.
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

**B. Permanen — Railway (gratis, tanpa kartu)**
1. Upload folder ini ke GitHub.
2. Di Railway: New Project → Deploy from GitHub repo → pilih repo ini.
3. Tambah Environment Variable: `MCP_TOKEN` (isi kata sandi acak).
4. Setelah deploy, buat domain di Settings → Networking → Generate Domain.
   Alamatnya contoh: `https://icu-xiaozhi-mcp-production.up.railway.app`

Catatan: Render dulu sempat dicoba, tapi sekarang minta kartu kredit
bahkan untuk Free tier, jadi tidak dipakai lagi.

## 4. Sambungkan ke Xiaozhi — lewat Bridge (wajib)

Console Xiaozhi **tidak punya kolom** untuk menempel alamat MCP server
eksternal. Yang ada di Console (Configure → Extensions → MCP Endpoint)
adalah alamat Xiaozhi sendiri (`wss://api.xiaozhi.me/mcp/?token=...`).
Alamat itu harus diberikan ke program perantara (bridge) yang jalan
terus-menerus dan menghubungkan Xiaozhi ke server ini.

Bridge-nya ada di repo terpisah: `icu-xiaozhi-bridge`
(lihat panduannya di sana). Singkatnya: deploy bridge sebagai service
kedua di Railway, isi Variables `MCP_ENDPOINT` (alamat `wss://...` dari
Console Xiaozhi) dan `MCP_TOKEN` yang sama, lalu cek log bridge sampai
muncul `Successfully connected` dan status di Console menjadi `Connected`.

Setelah bridge tersambung, tes dari perangkat Xiaozhi: "Jam besuk ICU jam berapa?",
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
