# Valora Film Web

Aplikasi website streaming dan katalog film/serial **Valora Film** berbasis React + TypeScript + Vite dengan lapisan **Express Backend API Adapter** yang dirancang untuk memuat repository asli `valorafilm-providers` secara utuh tanpa mengubah source provider dan tanpa data demo palsu.

## Arsitektur Sistem

```text
Frontend Website (React + Vite + Tailwind CSS + hls.js)
       |
       v  (/api/*)
Backend API Adapter (Express: server.ts + server/providerAdapter.ts)
       |
       v
Provider Runtime Loader (server/providerRuntime.ts)
       |
       v
Original valorafilm-providers (manifest.json + dist/ atau providers/)
```

### Endpoint Adapter Website
- `GET /api/health` — Status server dan ringkasan mount manifest provider.
- `GET /api/providers` — Daftar provider aktif (hanya entri dengan `disabled !== true` dari `manifest.json`).
- `GET /api/catalog?provider=&filter=&page=` — Mengambil definisi katalog/genre (`catalog.ts`) dan daftar konten (`getPosts`).
- `GET /api/search?provider=&q=&page=` — Pencarian konten (`getSearchPosts`).
- `GET /api/meta?provider=&link=` — Detail film/serial (`getMeta`).
- `GET /api/episodes?provider=&url=` — Daftar episode per season (`getEpisodes`, jika tersedia pada provider).
- `GET /api/streams?provider=&link=&type=` — Daftar sumber stream (`getStream`) yang telah disanitasi.

Endpoint development/build seperti `POST /build` **tidak diekspos** oleh server ini.

## Memasang Repository Provider Asli

1. Ekstrak arsip `valorafilm-providers-main.zip` ke direktori proyek sebagai `./valorafilm-providers` (atau `./valorafilm-providers-main`).
2. Pastikan file `manifest.json` dan folder hasil build `dist/` (atau `providers/`) ada di dalam direktori tersebut.
3. Jika perlu mengatur lokasi lain, salin `.env.example` menjadi `.env` dan isi variabel `PROVIDERS_DIR`.
4. Jangan ubah file di dalam folder provider atau mengaktifkan provider berstatus `disabled: true` tanpa persetujuan.

## Environment Variables

Lihat `.env.example`:
- `PORT`: Port server (default `3000`).
- `PROVIDERS_DIR`: Lokasi direktori repository asli `valorafilm-providers`.
- `PROVIDER_TIMEOUT_MS`: Batas timeout pemanggilan provider dalam milidetik (default `15000`).
- `CACHE_TTL_MS`: Durasi cache katalog dan metadata dalam milidetik (default `180000`).

Jangan pernah menyimpan secret pada variabel berawalan `VITE_*`.

## Menjalankan Aplikasi

```bash
# Development (Express + Vite middleware pada port 3000)
npm run dev

# Type-check
npm run lint

# Build frontend production
npm run build

# Jalankan mode production
NODE_ENV=production npm start
```

## Batasan Pemutar Web & Provider Native

- Pemutar web mendukung **HLS (`.m3u8`)** via `hls.js` / native Safari serta **MP4/WebM** HTML5.
- Format **MPEG-DASH (`.mpd`)**, **Torrent/Magnet**, serta kontainer **MKV** (audio AC3/DTS) dapat tidak didukung di sebagian besar browser; UI akan menampilkan status tidak didukung secara transparan.
- Stream yang mensyaratkan **header HTTP khusus** (`Cookie`/`Referer` lintas domain) tidak dapat dikirim langsung oleh elemen `<video>` browser; adapter menandai `requiresCustomHeaders: true` tanpa membocorkan header/cookie ke browser.
- Provider yang bergantung pada `openWebView` native Android tidak didukung pada runtime server web.
- Fitur **Daftar Saya** dan **Lanjutkan Menonton** disimpan secara lokal pada `localStorage` browser perangkat pengguna.
