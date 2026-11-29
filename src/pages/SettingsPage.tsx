import React, { useMemo, useState } from 'react';
import { CheckCircle2, Globe, RefreshCw, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import { detectBrowserPlaybackCapabilities } from '../services/playback';
import { providerAdapter } from '../services/providerAdapter';
import type {
  DohProvider,
  DohTestResult,
  PlayerPreferences,
  ProviderSummary,
  RuntimeStatus,
} from '../types/valora';

const DOH_OPTIONS: Array<{
  id: DohProvider;
  label: string;
  subtitle: string;
  endpoint?: string;
}> = [
  {
    id: 'off',
    label: 'Nonaktif (Off)',
    subtitle: 'Gunakan DNS bawaan sistem / server',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare (1.1.1.1)',
    subtitle: 'Cepat & fokus privasi',
    endpoint: 'https://cloudflare-dns.com/dns-query',
  },
  {
    id: 'google',
    label: 'Google (8.8.8.8)',
    subtitle: 'Resolusi global yang stabil',
    endpoint: 'https://dns.google/resolve',
  },
  {
    id: 'adguard',
    label: 'AdGuard DNS',
    subtitle: 'DNS terenkripsi dengan proteksi iklan/tracker',
    endpoint: 'https://dns.adguard-dns.com/resolve',
  },
  {
    id: 'custom',
    label: 'Custom DoH',
    subtitle: 'Masukkan URL endpoint DNS-over-HTTPS (JSON) sendiri',
  },
];

function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

interface SettingsPageProps {
  runtimeStatus: RuntimeStatus | null;
  providers: ProviderSummary[];
  activeProviderId: string;
  onSelectProvider: (providerId: string) => void;
  onRefreshRuntime: () => void;
  refreshingRuntime: boolean;
  preferences: PlayerPreferences;
  onUpdatePreferences: (patch: Partial<PlayerPreferences>) => void;
  watchlistCount: number;
  continueCount: number;
  onClearWatchlist: () => void;
  onClearContinue: () => void;
  onOpenAdminModeration: () => void;
}

export function SettingsPage({
  runtimeStatus,
  providers,
  activeProviderId,
  onSelectProvider,
  onRefreshRuntime,
  refreshingRuntime,
  preferences,
  onUpdatePreferences,
  watchlistCount,
  continueCount,
  onClearWatchlist,
  onClearContinue,
  onOpenAdminModeration,
}: SettingsPageProps) {
  const caps = useMemo(() => detectBrowserPlaybackCapabilities(), []);
  const [testingDoh, setTestingDoh] = useState(false);
  const [dohTestResult, setDohTestResult] = useState<DohTestResult | null>(null);
  const [dohTestError, setDohTestError] = useState<string | null>(null);

  const activeDohProvider: DohProvider = preferences.dohProvider ?? 'off';
  const customDohUrl = preferences.customDohUrl ?? '';
  const customUrlInvalid =
    activeDohProvider === 'custom' && customDohUrl.trim().length > 0 && !isValidHttpsUrl(customDohUrl);

  const handleTestDoh = async () => {
    setTestingDoh(true);
    setDohTestError(null);
    setDohTestResult(null);
    try {
      const res = await providerAdapter.testDoh({
        provider: activeDohProvider,
        customUrl: customDohUrl,
      });
      setDohTestResult(res.result);
    } catch (err) {
      setDohTestError(
        err instanceof Error ? err.message : 'Gagal menghubungi endpoint uji DNS di server.'
      );
    } finally {
      setTestingDoh(false);
    }
  };

  const capabilityRows = [
    { label: 'HLS via hls.js (MediaSource Extensions)', supported: caps.hlsViaHlsJs },
    { label: 'HLS Native (Safari / iOS)', supported: caps.hlsNative },
    { label: 'MP4 (H.264 / AAC)', supported: caps.mp4H264 },
    { label: 'WebM (VP9 / Opus)', supported: caps.webmVp9 },
    { label: 'Kontainer MKV (Matroska)', supported: caps.mkvContainer },
    { label: 'Picture-in-Picture Browser', supported: caps.pictureInPicture },
    { label: 'Fullscreen API', supported: caps.fullscreen },
  ];

  return (
    <div className="space-y-10 max-w-4xl">
      <div className="pb-6 border-b border-white/[0.08] space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#E2E2E9]">
          Pengaturan
        </h1>
        <p className="text-sm text-[#8E9099]">
          Konfigurasi provider aktif, preferensi pemutar video, kompatibilitas browser, dan data lokal.
        </p>
      </div>

      {/* Provider Runtime & Manifest Section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
            Runtime Provider
          </h2>
          <button
            type="button"
            onClick={onRefreshRuntime}
            disabled={refreshingRuntime}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingRuntime ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{refreshingRuntime ? 'Memeriksa...' : 'Periksa Ulang Manifest'}</span>
          </button>
        </div>

        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-5 space-y-5">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div>
              <dt className="text-xs text-[#8E9099]">Status Manifest</dt>
              <dd className="mt-1 font-medium text-[#E2E2E9]">
                {runtimeStatus?.manifestFound ? 'Terbaca' : 'Belum ditemukan'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#8E9099]">Provider Aktif</dt>
              <dd className="mt-1 font-mono tabular-nums text-[#E2E2E9]">
                {runtimeStatus?.enabledCount ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#8E9099]">Nonaktif (Manifest)</dt>
              <dd className="mt-1 font-mono tabular-nums text-[#C4C6D0]">
                {runtimeStatus?.disabledCount ?? 0}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#8E9099]">Versi Paket</dt>
              <dd className="mt-1 font-mono tabular-nums text-[#C4C6D0]">
                {runtimeStatus?.manifestVersion || '—'}
              </dd>
            </div>
          </dl>

          {runtimeStatus?.message && (
            <p className="text-xs text-[#C4C6D0] leading-relaxed border-t border-white/[0.08] pt-4">
              {runtimeStatus.message}
            </p>
          )}

          {providers.length > 0 && (
            <div className="pt-4 border-t border-white/[0.08] space-y-2">
              <label htmlFor="settings-provider-select" className="block text-xs font-medium text-[#C4C6D0]">
                Provider Default (Hanya provider enabled dari manifest.json)
              </label>
              <select
                id="settings-provider-select"
                value={activeProviderId}
                onChange={(e) => onSelectProvider(e.target.value)}
                className="w-full sm:w-80 bg-[#1D2026] border border-[#44474F] text-sm text-[#E2E2E9] rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-[#A8C7FA] cursor-pointer"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#1D2026]">
                    {p.name} ({p.id})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {/* Networks — DNS over HTTPS (DoH) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-[#A8C7FA]" aria-hidden="true" />
            <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
              Networks
            </h2>
          </div>
          <button
            type="button"
            onClick={handleTestDoh}
            disabled={
              testingDoh ||
              (activeDohProvider === 'custom' && !isValidHttpsUrl(customDohUrl))
            }
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testingDoh ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{testingDoh ? 'Menguji DNS...' : 'Uji Koneksi DNS'}</span>
          </button>
        </div>

        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-5 space-y-5">
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#E2E2E9]">DNS over HTTPS (DoH)</p>
            <p className="text-xs text-[#8E9099] leading-relaxed">
              Mengenkripsi lookup DNS pada sisi server saat menghubungi domain provider film agar tidak terhambat pemblokiran DNS ISP. Permintaan lintas-origin (CORS) tetap ditangani oleh backend API adapter.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Pilih provider DNS over HTTPS"
            className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
          >
            {DOH_OPTIONS.map((option) => {
              const selected = activeDohProvider === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    onUpdatePreferences({ dohProvider: option.id });
                    setDohTestResult(null);
                    setDohTestError(null);
                  }}
                  className={`text-left rounded-2xl border px-4 py-3 transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#A8C7FA] bg-[#004A77]/35 text-[#E2E2E9]'
                      : 'border-white/[0.08] bg-[#1D2026] text-[#C4C6D0] hover:bg-[#272B33]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[#E2E2E9]">{option.label}</span>
                    <span
                      aria-hidden="true"
                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected ? 'border-[#A8C7FA]' : 'border-[#8E9099]'
                      }`}
                    >
                      {selected && <span className="w-2 h-2 rounded-full bg-[#A8C7FA]" />}
                    </span>
                  </div>
                  <p className="text-xs text-[#8E9099] mt-1">{option.subtitle}</p>
                  {option.endpoint && (
                    <p className="text-[11px] font-mono text-[#8E9099]/90 mt-1 truncate">
                      {option.endpoint}
                    </p>
                  )}
                </button>
              );
            })}
          </div>

          {activeDohProvider === 'custom' && (
            <div className="pt-2 space-y-2">
              <label htmlFor="custom-doh-url" className="block text-xs font-medium text-[#C4C6D0]">
                Custom DoH Endpoint URL (HTTPS JSON API)
              </label>
              <input
                id="custom-doh-url"
                type="url"
                value={customDohUrl}
                onChange={(e) => {
                  onUpdatePreferences({ customDohUrl: e.target.value });
                  setDohTestResult(null);
                  setDohTestError(null);
                }}
                placeholder="https://dns.quad9.net:5053/dns-query"
                className="w-full bg-[#1D2026] border border-[#44474F] text-sm font-mono text-[#E2E2E9] placeholder:text-[#8E9099]/60 rounded-xl px-3.5 py-2.5 focus:outline-none focus:border-[#A8C7FA]"
              />
              {customUrlInvalid ? (
                <p className="text-xs text-[#FFB4AB]">
                  URL harus menggunakan protokol https:// dan domain publik yang valid.
                </p>
              ) : (
                <p className="text-xs text-[#8E9099]">
                  Harus mendukung parameter DoH JSON (<code className="text-[#C4C6D0]">?name=...&amp;type=A</code> dengan header <code className="text-[#C4C6D0]">Accept: application/dns-json</code>).
                </p>
              )}
            </div>
          )}

          {(dohTestResult || dohTestError) && (
            <div
              className={`rounded-2xl border px-4 py-3 text-xs leading-relaxed flex items-start gap-2.5 ${
                dohTestResult?.ok
                  ? 'border-[#81C995]/30 bg-[#81C995]/10 text-[#C4EED0]'
                  : 'border-[#FFB4AB]/30 bg-[#4A191F]/60 text-[#FFB4AB]'
              }`}
            >
              {dohTestResult?.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#81C995]" aria-hidden="true" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#FFB4AB]" aria-hidden="true" />
              )}
              <div className="space-y-1 min-w-0">
                <p className="font-medium">
                  {dohTestError || dohTestResult?.message}
                </p>
                {dohTestResult && dohTestResult.addresses.length > 0 && (
                  <p className="font-mono text-[11px] opacity-90 break-all">
                    IP: {dohTestResult.addresses.join(', ')}
                    {dohTestResult.endpoint ? ` · ${dohTestResult.endpoint}` : ''}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Player Preferences */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Preferensi Pemutar
        </h2>

        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 divide-y divide-white/[0.08]">
          <label className="flex items-center justify-between gap-4 p-5 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#E2E2E9]">Putar otomatis saat stream siap</p>
              <p className="text-xs text-[#8E9099] mt-0.5">
                Beberapa browser tetap memerlukan interaksi klik pengguna jika suara tidak dibisukan.
              </p>
            </div>
            <input
              type="checkbox"
              checked={preferences.autoplay}
              onChange={(e) => onUpdatePreferences({ autoplay: e.target.checked })}
              className="w-4 h-4 accent-[#A8C7FA] cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-4 p-5 cursor-pointer">
            <div>
              <p className="text-sm font-medium text-[#E2E2E9]">Mulai dalam mode senyap (mute)</p>
              <p className="text-xs text-[#8E9099] mt-0.5">
                Membantu kelancaran autoplay pada browser desktop dan mobile.
              </p>
            </div>
            <input
              type="checkbox"
              checked={preferences.defaultMuted}
              onChange={(e) => onUpdatePreferences({ defaultMuted: e.target.checked })}
              className="w-4 h-4 accent-[#A8C7FA] cursor-pointer"
            />
          </label>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5">
            <div>
              <label htmlFor="pref-sub-lang" className="text-sm font-medium text-[#E2E2E9]">
                Bahasa subtitle prioritas
              </label>
              <p className="text-xs text-[#8E9099] mt-0.5">
                Dipilih otomatis hanya jika provider menyertakan track subtitle yang cocok.
              </p>
            </div>
            <select
              id="pref-sub-lang"
              value={preferences.preferredSubtitleLang}
              onChange={(e) => onUpdatePreferences({ preferredSubtitleLang: e.target.value })}
              className="bg-[#1D2026] border border-[#44474F] text-sm text-[#E2E2E9] rounded-xl px-3.5 py-2 focus:outline-none focus:border-[#A8C7FA] cursor-pointer"
            >
              <option value="id" className="bg-[#1D2026]">Indonesia (id)</option>
              <option value="en" className="bg-[#1D2026]">English (en)</option>
              <option value="ms" className="bg-[#1D2026]">Melayu (ms)</option>
              <option value="off" className="bg-[#1D2026]">Jangan aktifkan otomatis</option>
            </select>
          </div>
        </div>
      </section>

      {/* Browser Media Compatibility */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Kompatibilitas Pemutar Browser
        </h2>
        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 divide-y divide-white/[0.08]">
          {capabilityRows.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 px-5 py-3.5 text-sm">
              <span className="text-[#C4C6D0]">{row.label}</span>
              <span className={row.supported ? 'text-[#81C995] text-xs font-medium' : 'text-[#8E9099] text-xs'}>
                {row.supported ? 'Didukung' : 'Tidak didukung'}
              </span>
            </div>
          ))}
        </div>
        <p className="text-xs text-[#8E9099] leading-relaxed">
          Catatan: Fitur native Android seperti Google Cast, Media Notification Controls, dan pemutaran MPEG-DASH/header khusus tidak otomatis tersedia di seluruh browser web.
        </p>
      </section>

      {/* Local Data Controls */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Data Lokal Browser
        </h2>
        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-5 space-y-4">
          <p className="text-xs text-[#C4C6D0] leading-relaxed">
            Daftar Saya dan Lanjutkan Menonton disimpan hanya di penyimpanan lokal (localStorage) pada perangkat ini dan tidak dikirim ke server eksternal.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={continueCount === 0}
              onClick={onClearContinue}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hapus Riwayat Tontonan ({continueCount})</span>
            </button>

            <button
              type="button"
              disabled={watchlistCount === 0}
              onClick={onClearWatchlist}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hapus Daftar Saya ({watchlistCount})</span>
            </button>
          </div>
        </div>
      </section>

      {/* Admin Content Moderation Dashboard */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-[#E2E2E9]">
          Moderasi Konten (Admin)
        </h2>
        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#E2E2E9]">
              Dashboard Moderasi Global
            </p>
            <p className="text-xs text-[#8E9099] leading-relaxed">
              Kelola antrean konten pending, tinjau konten yang diblokir, lakukan emergency block berdasarkan Content ID, dan bersihkan cache moderasi. Memerlukan autentikasi admin.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAdminModeration}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] transition-colors shrink-0 self-start sm:self-auto cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Buka Dashboard Moderasi</span>
          </button>
        </div>
      </section>

      {/* Application Information */}
      <section className="space-y-3 pt-4 border-t border-white/[0.08] text-xs text-[#8E9099] leading-relaxed">
        <h2 className="font-display text-sm font-semibold text-[#E2E2E9]">Tentang Simply</h2>
        <p>
          Simply menghadirkan pengalaman streaming dan penjelajahan katalog film/serial berbasis web dengan antarmuka Material UI gelap yang terhubung langsung ke provider aktif di server.
        </p>
      </section>
    </div>
  );
}
