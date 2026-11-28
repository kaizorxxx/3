# PRD — VALORA FILM WEB
## Product Requirements Document & Master Implementation Prompt

**Versi dokumen:** 1.0  
**Tanggal:** 27 November 2026  
**Sumber utama:**
1. `ValoraFilm-arm64-v8a-v1.0.3.apk` — referensi aplikasi/frontend Valora Film.
2. `valorafilm-providers-main.zip` — referensi provider/backend yang wajib dipertahankan.

---

## 1. Ringkasan Produk

Valora Film Web adalah website streaming film dan serial yang mengadaptasi pengalaman aplikasi Valora Film Android menjadi pengalaman web yang responsif. APK digunakan sebagai acuan produk, identitas, fitur, dan arah visual. Repository `valorafilm-providers-main.zip` menjadi satu-satunya sumber implementasi provider.

**Prinsip utama proyek:**
- Jadikan APK Valora Film sebagai referensi utama untuk pengalaman pengguna dan desain.
- Jadikan ZIP `valorafilm-providers-main` sebagai sumber provider yang dipakai apa adanya.
- Jangan menulis ulang, mengganti, menyederhanakan, atau mengarang provider pengganti.
- Jangan mengubah kontrak fungsi, struktur folder provider, tipe data, manifest, atau hasil build provider tanpa persetujuan eksplisit.
- Bangun lapisan website/adaptor yang mengonsumsi provider yang sudah tersedia.
- Konten streaming hanya boleh ditampilkan atau diputar jika pengguna memiliki hak/izin yang sah untuk mengakses dan mendistribusikannya. Jangan menambahkan mekanisme untuk melewati proteksi akses, paywall, CAPTCHA, DRM, atau pembatasan teknis.

## 2. Hasil Audit Dua File

### 2.1 APK Valora Film

Informasi yang dapat diverifikasi dari APK:
- Nama aplikasi: **Valora Film**.
- Versi aplikasi: **1.0.3**.
- Package Android: `com.valorafilm`.
- Dibangun menggunakan React Native dan Expo, dengan JavaScript engine Hermes.
- Konfigurasi aplikasi menggunakan tema gelap (`userInterfaceStyle: dark`).
- Konfigurasi pemutar video mencakup dukungan HLS dan DASH.
- Integrasi native yang terdeteksi mencakup kontrol notifikasi pemutaran, Picture-in-Picture Android, dan Google Cast.
- Bundle aplikasi memuat komponen player, pengaturan subtitle, pilihan resolusi, dan integrasi provider.

**Batas audit APK:** file yang diberikan adalah APK rilis, bukan source code frontend. Bundle JavaScript di dalam APK dikompilasi menjadi bytecode Hermes. Karena itu, struktur komponen React Native, urutan layar, ukuran spacing, warna persis, dan seluruh detail layout tidak bisa dipastikan hanya dari inspeksi file ini. PRD ini tidak mengarang detail pixel-perfect yang tidak dapat diverifikasi. Untuk meniru tampilan secara akurat, sertakan screenshot aplikasi pada layar Home, Search, Detail, Player, Library/Watchlist, dan Settings.

### 2.2 Repository Provider

Repository yang diberikan merupakan **provider extension package**, bukan backend REST API konvensional.

Temuan yang dapat diverifikasi:
- Package: `valorafilm-providers`, versi `1.0.0`.
- Bahasa utama source provider: TypeScript.
- Build menggunakan `npm run build`.
- Source provider berada di `providers/`.
- Hasil bundle yang dikonsumsi aplikasi berada di `dist/`.
- Daftar provider dan status aktif/nonaktif didefinisikan pada `manifest.json`.
- Manifest berisi **47 entri provider**: **22 aktif** dan **25 dinonaktifkan** pada file yang diberikan.
- Provider ValoraFilm utama berada di `providers/valorafilm/`.
- Provider menggunakan kontrak tipe bersama dari `providers/types.ts`.
- `providerContext` menyediakan utilitas seperti `axios`, `cheerio`, `commonHeaders`, dan `openWebView`.

#### Struktur inti repository

```text
valorafilm-providers-main/
├── manifest.json
├── package.json
├── build-bundled.js
├── dev-server.js
├── providers/
│   ├── types.ts
│   ├── providerContext.ts
│   ├── providerErrors.ts
│   ├── getBaseUrl.ts
│   ├── getCinemetaMeta.ts
│   ├── extractors/
│   ├── valorafilm/
│   │   ├── catalog.ts
│   │   ├── posts.ts
│   │   ├── meta.ts
│   │   ├── stream.ts
│   │   ├── episodes.ts
│   │   └── cinemeta.ts
│   └── [provider lainnya]/
└── dist/
    └── [hasil build provider]
```

#### Kontrak data provider

Berdasarkan `providers/types.ts`, model data utama yang harus dipertahankan:

- `Post`: `title`, `link`, `image`, dan `provider` opsional.
- `Info`: `title`, `image`, `synopsis`, `imdbId`, `type`, `linkList`, serta metadata opsional seperti `poster`, `logo`, `tmdbId`, `tags`, `cast`, `rating`, dan `webUrl`.
- `Stream`: `server`, `link`, `type`, serta `quality`, `subtitles`, dan `headers` opsional.
- `EpisodeLink`: `title`, `link`, serta `description` dan `image` opsional.
- `Catalog`: `title` dan `filter`.

Fungsi provider yang menjadi kontrak integrasi:
- `getPosts(...)` — mengambil daftar konten berdasarkan filter dan halaman.
- `getSearchPosts(...)` — mengambil hasil pencarian.
- `getMeta(...)` — mengambil metadata detail film/serial.
- `getStream(...)` — mengembalikan daftar sumber stream.
- `getEpisodes(...)` — mengambil daftar episode ketika provider membutuhkannya.

#### Katalog ValoraFilm utama

`providers/valorafilm/catalog.ts` mendefinisikan katalog:
- New
- Netflix
- Amazon Prime
- Apple TV+

Genre yang tersedia:
- Action, Adventure, Animation, Biography, Comedy, Crime, Documentary, Drama, Family, Fantasy, History, Horror, Music, Mystery, Romance, Sci-Fi, Sport, Thriller, War, Western.

Nama katalog dan filter harus dibaca dari provider, bukan diketik ulang menjadi daftar statis di frontend.

#### Dev server yang tersedia di ZIP

`dev-server.js` menyediakan server development pada port `3001`, dengan route:
- `GET /manifest.json`
- `GET /dist/:provider/:file`
- `POST /build`
- `GET /status`
- `GET /providers`
- `GET /health`

Catatan: route tersebut merupakan fasilitas dev server untuk pengujian dan penyajian file provider. Jangan menganggapnya sebagai API bisnis lengkap untuk produksi. Integrasi production harus mengikuti mekanisme pemuatan provider yang memang didukung package dan target aplikasi. Jangan membuat endpoint runtime baru lalu mengklaim endpoint itu berasal dari ZIP.

## 3. Tujuan Produk

1. Menghadirkan versi website dari pengalaman Valora Film.
2. Mempertahankan karakter visual dark-first yang terdeteksi pada aplikasi referensi.
3. Menyediakan penemuan film dan serial melalui katalog, genre, dan pencarian.
4. Menampilkan halaman detail yang memanfaatkan metadata provider.
5. Menyediakan pengalaman pemutar video web yang responsif.
6. Mendukung serial, season, dan episode berdasarkan data provider.
7. Menjaga provider package tetap utuh dan dapat diperbarui secara terpisah.
8. Menghindari data demo/fiktif pada alur produksi.

## 4. Target Pengguna

- Pengguna yang ingin menjelajahi katalog film dan serial melalui browser.
- Pengguna desktop, tablet, dan mobile.
- Pengguna yang ingin mencari konten berdasarkan judul, kategori, genre, atau layanan katalog.
- Pengguna yang ingin melanjutkan tontonan dan mengelola daftar tontonan, jika fitur tersebut diimplementasikan pada website.

## 5. Prinsip Desain dan UI/UX

### 5.1 Arah visual

- Dark-first interface, mengikuti konfigurasi tema gelap pada APK.
- Tampilan sinematik, modern, rapi, dan tidak terlalu ramai.
- Poster dan artwork menjadi elemen visual utama.
- Kontras teks harus nyaman dibaca.
- Gunakan hierarchy yang jelas antara judul halaman, judul section, metadata, dan deskripsi.
- Hindari dekorasi berlebihan, gradient yang tidak diperlukan, serta card dengan terlalu banyak border.
- Gunakan animasi singkat dan halus; jangan mengorbankan performa.
- Sediakan light theme hanya jika memang dibutuhkan sebagai pengembangan tambahan; dark theme tetap menjadi default.

### 5.2 Layout responsif

**Desktop**
- Navigasi utama di bagian atas atau sisi kiri sesuai hasil pencocokan screenshot APK.
- Konten utama menggunakan lebar terkontrol dan grid poster multi-kolom.
- Hero/banner dapat digunakan pada halaman Home jika memang terlihat pada screenshot referensi.
- Detail konten menggunakan komposisi artwork dan informasi yang mudah dipindai.

**Tablet**
- Grid poster menyesuaikan lebar layar.
- Navigasi tidak boleh menutupi konten.
- Detail konten berubah menjadi susunan yang lebih ringkas.

**Mobile**
- Prioritaskan satu kolom untuk area informasi dan grid poster yang tetap nyaman disentuh.
- Kontrol player harus mudah dijangkau.
- Navigasi menggunakan pola yang paling sesuai dengan screenshot APK; jangan menyalin bottom navigation jika belum terbukti ada di referensi.
- Hindari horizontal overflow.

### 5.3 Komponen visual

Buat komponen reusable:
- `AppShell`
- `TopNavigation` atau `SideNavigation` (pilih berdasarkan screenshot referensi)
- `SearchBar`
- `CatalogSection`
- `GenreFilter`
- `MoviePosterCard`
- `ContentGrid`
- `ContentHero`
- `ContentMetadata`
- `SeasonSelector`
- `EpisodeList`
- `VideoPlayer`
- `PlayerControls`
- `SubtitleSelector`
- `QualitySelector`
- `EmptyState`
- `LoadingSkeleton`
- `ErrorState`
- `Toast/Notification`

### 5.4 Status antarmuka wajib

Setiap halaman yang memuat data provider harus memiliki:
- Loading state.
- Skeleton state.
- Empty state.
- Error state.
- Retry action.
- State ketika gambar poster gagal dimuat.
- State ketika provider tidak mengembalikan hasil.
- State ketika stream tidak tersedia atau tidak kompatibel dengan browser.

## 6. Struktur Navigasi Website

Struktur berikut adalah usulan informasi website yang harus disesuaikan lagi dengan screenshot APK agar tidak mengklaim sebagai salinan persis layout yang belum terverifikasi.

1. **Home**
   - Konten terbaru dari katalog provider.
   - Section katalog berdasarkan `catalog.ts`.
   - Section genre berdasarkan `genres`.
   - Pagination atau infinite scroll.
2. **Search**
   - Pencarian berdasarkan judul.
   - Hasil pencarian dari `getSearchPosts`.
   - Pagination hasil.
   - Empty state jika tidak ada hasil.
3. **Genre / Category**
   - Daftar genre.
   - Daftar konten sesuai filter provider.
4. **Content Detail**
   - Poster/artwork.
   - Judul.
   - Sinopsis.
   - Tipe: movie atau series.
   - Rating, cast, tags, dan metadata jika tersedia.
   - Daftar season/episode atau pilihan media dari `linkList`.
5. **Watch / Player**
   - Pemutar video.
   - Pilihan sumber stream jika lebih dari satu.
   - Pilihan subtitle jika tersedia.
   - Pilihan kualitas jika tersedia.
   - Loading, buffering, playback error, dan retry state.
6. **My List / Watchlist**
   - Daftar konten yang disimpan pengguna.
   - Simpan/hapus item.
   - Persistensi lokal atau akun jika autentikasi memang ditambahkan.
7. **Continue Watching**
   - Riwayat posisi tontonan.
   - Lanjutkan dari posisi terakhir jika metadata dan stream masih tersedia.
8. **Settings**
   - Tema jika tersedia.
   - Preferensi player.
   - Preferensi subtitle.
   - Pengaturan data lokal.
   - Informasi aplikasi.

**Penting:** My List, Continue Watching, autentikasi, sinkronisasi lintas perangkat, dan penyimpanan akun bukan fitur yang dapat dipastikan dari inspeksi provider ZIP. Implementasikan sebagai fitur website terpisah hanya jika memang dibutuhkan; jangan mengubah provider untuk menambahkannya.

## 7. Functional Requirements

### FR-01 — Provider bootstrap
- Website harus dapat membaca manifest provider.
- Provider yang `disabled: true` tidak boleh ditampilkan sebagai provider aktif.
- Jangan mengubah status provider dari manifest secara otomatis.
- Tampilkan error yang jelas jika manifest gagal dimuat.
- Simpan versi manifest/provider untuk keperluan debugging.

### FR-02 — Home catalog
- Baca daftar katalog dan genre dari provider.
- Panggil fungsi daftar konten sesuai kontrak provider.
- Dukung pagination.
- Jangan menampilkan konten dummy saat request gagal.
- Jangan mengasumsikan seluruh provider mempunyai katalog atau kemampuan yang sama.

### FR-03 — Search
- Gunakan fungsi pencarian provider yang tersedia.
- Debounce input.
- Batalkan request sebelumnya ketika query berubah.
- Tampilkan loading, empty, dan error state.
- Jangan melakukan pencarian hanya di data halaman pertama jika provider mendukung pencarian server-side.

### FR-04 — Detail konten
- Gunakan `getMeta`.
- Tampilkan data sesuai field yang benar-benar tersedia.
- Field opsional yang kosong tidak boleh menghasilkan teks `undefined`, `null`, atau placeholder palsu.
- Gunakan `type` untuk membedakan movie dan series.
- Pertahankan `linkList` beserta `episodesLink`, `directLinks`, dan `quality`.

### FR-05 — Season dan episode
- Untuk season yang memiliki `episodesLink`, panggil `getEpisodes` sesuai kontrak.
- Untuk season yang memiliki `directLinks`, gunakan daftar yang sudah dikembalikan metadata.
- Jangan memanggil endpoint episode jika provider tidak menyediakannya.
- Tampilkan status loading dan error per season.

### FR-06 — Playback
- Gunakan stream yang dikembalikan `getStream`.
- Jangan membuat URL stream sendiri.
- Jangan menganggap setiap `Stream.type` kompatibel dengan setiap browser.
- Deteksi format yang didukung browser dan tampilkan pesan yang sesuai jika tidak didukung.
- Hentikan request dan playback lama saat pengguna berpindah konten.
- Jangan mencatat tontonan sebagai berhasil sebelum player benar-benar mulai memutar.
- Hormati `headers` jika kontrak dan lingkungan player mendukungnya.
- Jangan mencoba melewati DRM, autentikasi, CAPTCHA, paywall, atau proteksi akses.

### FR-07 — Subtitle dan kualitas
- Tampilkan pilihan subtitle hanya jika `subtitles` tersedia.
- Tampilkan pilihan kualitas hanya jika data kualitas tersedia.
- Jangan membuat pilihan kualitas fiktif.
- Jika subtitle tidak tersedia, tampilkan status yang informatif.

### FR-08 — Watchlist dan riwayat (fitur website)
- Simpan item berdasarkan identitas konten yang stabil.
- Simpan posisi playback secara berkala dengan interval yang wajar.
- Jangan menyimpan URL stream sensitif sebagai identitas permanen konten.
- Tangani konten yang sudah tidak tersedia.
- Jika tanpa backend akun, jelaskan bahwa data tersimpan pada browser/perangkat tersebut.

### FR-09 — Error handling
- Bedakan network error, provider error, metadata error, stream error, dan unsupported media.
- Berikan retry yang tidak menyebabkan request berulang tanpa batas.
- Catat detail teknis untuk debugging tanpa mengekspos informasi sensitif ke pengguna.

## 8. Integrasi Provider — ATURAN WAJIB

Bagian ini adalah bagian paling penting dari PRD.

### 8.1 Source of truth

Folder `valorafilm-providers-main` yang diberikan pengguna adalah source of truth provider. AI implementer wajib membaca ZIP tersebut langsung sebelum membuat integrasi.

**Dilarang:**
- Mengganti provider dengan TMDB, OMDb, API film lain, mock API, atau layanan scraping lain.
- Menulis ulang `providers/valorafilm/*`.
- Mengubah nama fungsi atau parameter.
- Mengubah `providers/types.ts`.
- Menghapus provider yang sudah ada.
- Mengubah `manifest.json` tanpa instruksi.
- Mengarang endpoint seperti `/api/movies` seolah-olah endpoint tersebut sudah tersedia di ZIP.
- Mengisi UI dengan data film statis/dummy ketika provider gagal.
- Menambahkan fallback ke sumber lain secara diam-diam.

### 8.2 Cara integrasi

Bangun **adapter layer** pada sisi website untuk mengonsumsi provider package. Adapter hanya bertugas:
- Memuat manifest dan modul provider sesuai mekanisme package.
- Memanggil fungsi yang sudah ada dengan parameter sesuai kontrak.
- Mengubah bentuk data hanya pada batas UI jika diperlukan, tanpa mengubah data sumber atau kontrak provider.
- Menangani loading, error, cancellation, caching, dan pagination pada sisi aplikasi.
- Menyediakan interface frontend yang konsisten.

Jika target web tidak dapat menjalankan provider package secara langsung karena ketergantungan Node.js/native atau karena provider membutuhkan lingkungan tertentu, buat lapisan runtime/server-side yang memuat package asli **tanpa mengubah source provider**. Dokumentasikan batas kompatibilitasnya. Jangan memindahkan kode scraping ke browser jika hal tersebut mengekspos detail internal, kredensial, atau menimbulkan masalah CORS/security.

### 8.3 Kontrak pemanggilan

Gunakan tipe dan fungsi dari repository:
- `getPosts({ filter, page, providerValue, signal, providerContext })`
- `getSearchPosts({ searchQuery, page, providerValue, signal, providerContext })`
- `getMeta({ link, providerContext })`
- `getStream({ link, type, signal, providerContext })`
- `getEpisodes({ url, providerContext })` bila provider terkait mengekspornya.

`providerContext` harus disediakan sesuai implementasi package. Jangan membuat implementasi tiruan `providerContext` yang mengubah perilaku provider. Jika environment browser tidak menyediakan dependency yang dibutuhkan, jalankan provider dalam runtime server yang sesuai.

### 8.4 Dev server vs production

Dev server di ZIP memakai port `3001` dan menyediakan `/manifest.json`, `/dist/:provider/:file`, `/build`, `/status`, `/providers`, serta `/health`. Gunakan hanya untuk workflow development/testing sesuai tujuan aslinya.

Untuk production:
- Jangan expose route `POST /build` ke publik.
- Jangan gunakan CORS `*` tanpa kebutuhan dan kontrol yang jelas.
- Jangan menganggap `/dist` sebagai API film.
- Tentukan mekanisme deployment provider yang sesuai dengan dokumentasi package dan target aplikasi.
- Jangan mengubah file provider hanya demi menyesuaikan frontend.

### 8.5 Legalitas dan keamanan sumber konten

Provider package berisi integrasi ke sejumlah situs pihak ketiga. Sebelum mengaktifkan sumber pada website publik, pastikan sumber tersebut memberikan izin/hak distribusi dan pemutaran yang diperlukan. Jangan menggunakan implementasi untuk menghindari DRM, paywall, CAPTCHA, autentikasi, atau kontrol akses. Jika hak akses tidak dapat diverifikasi, jangan tampilkan sumber tersebut sebagai opsi streaming publik.

## 9. Rekomendasi Arsitektur Website

Gunakan stack yang sudah ada pada project pengguna. Jika project masih kosong, rekomendasi awal:
- React + TypeScript.
- Vite sebagai build tool.
- Router untuk navigasi halaman.
- Styling dengan sistem CSS/Tailwind yang konsisten dengan project.
- Adapter/provider runtime dipisahkan dari komponen UI.
- Player web dipilih berdasarkan dukungan format aktual, bukan asumsi.

Struktur direktori usulan (sesuaikan dengan repository yang benar-benar diberikan):

```text
src/
├── app/
│   ├── App.tsx
│   └── router.tsx
├── components/
│   ├── layout/
│   ├── catalog/
│   ├── content/
│   ├── player/
│   └── states/
├── pages/
│   ├── HomePage.tsx
│   ├── SearchPage.tsx
│   ├── GenrePage.tsx
│   ├── DetailPage.tsx
│   ├── WatchPage.tsx
│   ├── MyListPage.tsx
│   └── SettingsPage.tsx
├── services/
│   ├── providerAdapter/
│   ├── providerRuntime/
│   └── playback/
├── hooks/
├── stores/
├── types/
└── styles/
```

Struktur di atas adalah rekomendasi frontend, bukan struktur yang diklaim berasal dari ZIP provider.

## 10. Non-Functional Requirements

- **Performance:** lazy-load halaman detail dan player; optimalkan poster; gunakan pagination; hindari memuat seluruh katalog sekaligus.
- **Responsive:** berfungsi pada mobile, tablet, dan desktop.
- **Accessibility:** keyboard navigation, label tombol, focus state, kontras, dan caption/subtitle bila tersedia.
- **Reliability:** cancellation request, retry terbatas, error boundary, dan fallback UI yang jelas.
- **Security:** jangan mengekspos secret atau konfigurasi internal provider ke client; validasi URL dan input; batasi CORS; jangan expose dev build endpoint.
- **Maintainability:** provider adapter terpisah dari UI; jangan menggabungkan logika provider ke komponen React.
- **Compatibility:** uji format stream sesuai browser dan perangkat yang didukung.
- **Data integrity:** jangan membuat data palsu untuk menutupi kegagalan provider.

## 11. Acceptance Criteria

Project dianggap memenuhi PRD jika:

1. Tampilan web konsisten dengan identitas dan referensi Valora Film, dan detail visual yang belum terverifikasi sudah dicocokkan dengan screenshot APK.
2. Layout berfungsi di mobile, tablet, dan desktop.
3. Manifest provider berhasil dibaca.
4. Status aktif/nonaktif provider mengikuti manifest asli.
5. Katalog dan genre berasal dari provider, bukan array dummy di UI.
6. Search memanggil fungsi provider yang benar.
7. Detail konten menggunakan `getMeta`.
8. Serial dapat menampilkan season/episode sesuai `linkList` dan `getEpisodes`.
9. Player hanya menggunakan stream yang benar-benar dikembalikan provider.
10. Subtitle dan kualitas hanya muncul jika tersedia.
11. Loading, empty, error, dan retry state tersedia.
12. Tidak ada mock film yang tampil sebagai data asli.
13. Source provider tidak diubah.
14. Tidak ada provider/API pengganti yang ditambahkan.
15. Tidak ada endpoint dev yang terbuka ke publik.
16. Fitur streaming publik hanya menggunakan sumber yang memiliki izin yang sesuai.

## 12. Testing Plan

### Unit tests
- Parsing manifest.
- Filter provider aktif/nonaktif.
- Mapping `Post`, `Info`, `Stream`, dan `EpisodeLink`.
- Adapter memanggil fungsi dengan parameter benar.
- Error dan cancellation request.

### Integration tests
- Home catalog → detail.
- Search → detail.
- Series detail → season → episode.
- Detail → stream list → player.
- Provider gagal → error state → retry.

### Responsive/UI tests
- Mobile portrait.
- Tablet.
- Desktop.
- Navigasi keyboard.
- Poster gagal dimuat.
- Judul panjang dan metadata kosong.
- Player dalam viewport kecil.

### Regression tests
- Pastikan tidak ada perubahan pada file ZIP provider.
- Bandingkan checksum atau diff folder provider sebelum dan sesudah implementasi.
- Pastikan build provider tetap dapat dijalankan dengan script aslinya jika dependency tersedia.

## 13. Deliverables

AI implementer harus menghasilkan:
1. Website frontend yang berfungsi.
2. Adapter integrasi provider.
3. Player web yang sesuai kemampuan browser.
4. Dokumentasi cara menjalankan project.
5. Dokumentasi cara menghubungkan provider ZIP.
6. Daftar batasan format stream/browser.
7. Laporan file provider yang dipakai dan bukti bahwa source provider tidak diubah.
8. Daftar fitur yang belum dapat disamakan karena keterbatasan bukti APK atau provider.

---

# 14. MASTER PROMPT UNTUK AI CODING AGENT

Salin prompt berikut bersama dua file referensi yang sama.

> Kamu bertugas membangun website streaming bernama **Valora Film Web**.
>
> Saya memberikan dua file:
> - `ValoraFilm-arm64-v8a-v1.0.3.apk` sebagai referensi aplikasi/frontend.
> - `valorafilm-providers-main.zip` sebagai satu-satunya source provider/backend.
>
> ## Prioritas mutlak
>
> **A. Analisis frontend**
> 1. Periksa APK dan semua aset yang dapat dibaca.
> 2. Identifikasi nama aplikasi, tema, fitur, navigasi, komponen, player, dan pola UI yang benar-benar bisa dibuktikan.
> 3. Jangan mengarang layout yang tidak bisa dibuktikan dari APK.
> 4. Jika tersedia screenshot tambahan, jadikan screenshot tersebut acuan visual paling kuat untuk ukuran, jarak, warna, susunan section, dan navigasi.
> 5. Buat website dengan pengalaman dan identitas Valora Film, bukan membuat desain streaming generik.
>
> **B. Integrasi provider**
> 1. Ekstrak dan baca seluruh `valorafilm-providers-main.zip`.
> 2. Baca `README.md`, `AGENTS.md`, `manifest.json`, `package.json`, `providers/types.ts`, `providers/providerContext.ts`, `providers/valorafilm/`, `build-bundled.js`, dan `dev-server.js`.
> 3. Repository provider tersebut adalah source of truth. Gunakan implementasinya apa adanya.
> 4. Jangan mengganti provider, jangan menulis provider alternatif, jangan mengubah kontrak, jangan menghapus provider, dan jangan mengubah manifest tanpa instruksi.
> 5. Jangan memakai TMDB, OMDb, API film lain, mock API, atau layanan eksternal sebagai pengganti provider.
> 6. Buat adapter di luar source provider untuk menghubungkan provider dengan website.
> 7. Panggil fungsi sesuai tipe asli: `getPosts`, `getSearchPosts`, `getMeta`, `getStream`, dan `getEpisodes` bila tersedia.
> 8. Jangan mengarang endpoint. Dev server port 3001 adalah fasilitas development, bukan otomatis API produksi.
> 9. Jika package tidak dapat dijalankan di browser, gunakan runtime server-side yang sesuai tanpa memodifikasi source provider.
> 10. Jangan mengimplementasikan bypass DRM, CAPTCHA, paywall, autentikasi, atau proteksi akses. Sumber streaming publik wajib memiliki izin yang sesuai.
>
> **C. Implementasi website**
> 1. Pertahankan stack project yang sudah ada. Jangan mengganti framework tanpa alasan dan persetujuan.
> 2. Jika repository frontend masih kosong, gunakan React + TypeScript + Vite sebagai baseline.
> 3. Buat Home, Search, Genre/Category, Detail, Watch/Player, My List, Continue Watching, dan Settings sesuai kebutuhan produk serta bukti dari APK.
> 4. Buat komponen reusable dan pisahkan UI, provider adapter, dan playback service.
> 5. Gunakan dark theme sebagai default sesuai konfigurasi APK.
> 6. Pastikan responsive pada mobile, tablet, dan desktop.
> 7. Gunakan data provider asli. Jangan menampilkan data demo/fiktif ketika request gagal.
> 8. Gunakan metadata opsional hanya jika tersedia. Jangan menampilkan `undefined`, `null`, atau informasi buatan.
> 9. Player harus memeriksa format yang didukung browser. Jangan menganggap semua stream dapat diputar.
> 10. Tampilkan loading, empty, error, retry, buffering, unsupported format, dan poster fallback.
>
> **D. Aturan pengerjaan**
> 1. Audit repository terlebih dahulu sebelum mengubah file.
> 2. Buat rencana implementasi singkat berdasarkan struktur project yang benar-benar ada.
> 3. Implementasikan secara bertahap dan jangan menghapus fitur existing.
> 4. Jangan merombak UI di luar kebutuhan PRD.
> 5. Jangan mengubah file provider asli. Jika perlu file tambahan, letakkan di luar folder provider.
> 6. Jangan menyelesaikan pekerjaan dengan sekadar membuat mockup. Semua interaksi inti harus terhubung ke data dan fungsi yang nyata.
> 7. Jalankan lint, typecheck, build, dan test yang tersedia.
> 8. Perbaiki error yang muncul akibat implementasi.
> 9. Buat dokumentasi setup dan konfigurasi.
> 10. Di akhir, berikan laporan: fitur selesai, file yang dibuat/diubah, cara menjalankan, hasil test, batasan browser/player, serta konfirmasi bahwa provider asli tidak diubah.
>
> **E. Definisi selesai**
>
> Website harus memiliki UI Valora Film yang responsif, data katalog dan metadata yang berasal dari provider ZIP, alur detail dan episode yang mengikuti kontrak provider, serta player yang hanya menggunakan sumber yang benar-benar dikembalikan provider dan didukung browser. Tidak boleh ada provider pengganti atau data palsu.

---

## 15. Catatan yang Masih Membutuhkan Referensi Visual

Agar hasil website bisa benar-benar menyerupai APK, berikan screenshot aktual dari:
- Home screen.
- Search screen.
- Detail film.
- Detail serial/season.
- Video player saat kontrol terlihat.
- Halaman provider/extension jika ingin direplikasi.
- Settings/profile/library jika tersedia.

APK yang diberikan berhasil diidentifikasi sebagai aplikasi React Native/Expo bertema gelap, tetapi bundle frontend-nya berupa bytecode Hermes. Karena itu, screenshot diperlukan untuk mengunci layout secara akurat. Tanpa screenshot, AI harus menandai keputusan visual sebagai interpretasi, bukan mengklaimnya identik dengan aplikasi asli.
