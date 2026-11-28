import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import {
  AdapterError,
  adminModerationApi,
  type AdminMetricsResponse,
} from '../services/providerAdapter';
import type {
  AdminAuditEntry,
  AdminModerationRecord,
  ModerationStatus,
  ProviderSummary,
} from '../types/valora';

interface AdminModerationPageProps {
  providers: ProviderSummary[];
  onBack: () => void;
  onNotify: (message: string) => void;
}

const STATUS_TABS: Array<{ value: ModerationStatus | 'all'; label: string }> = [
  { value: 'all', label: 'Semua' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'needs_recheck', label: 'Needs Recheck' },
  { value: 'restricted', label: 'Restricted' },
  { value: 'approved', label: 'Approved' },
];

function statusLabel(status: ModerationStatus): string {
  switch (status) {
    case 'approved':
      return 'Approved';
    case 'blocked':
      return 'Blocked';
    case 'pending_review':
      return 'Pending Review';
    case 'restricted':
      return 'Restricted';
    case 'needs_recheck':
      return 'Needs Recheck';
    default:
      return status;
  }
}

function statusClass(status: ModerationStatus): string {
  switch (status) {
    case 'approved':
      return 'bg-[#123823] text-[#81C995] border-[#81C995]/25';
    case 'blocked':
      return 'bg-[#3D1517] text-[#FFB4AB] border-[#FFB4AB]/25';
    case 'restricted':
      return 'bg-[#3D2E10] text-[#FDD663] border-[#FDD663]/25';
    case 'needs_recheck':
      return 'bg-[#2C2540] text-[#D0BCFF] border-[#D0BCFF]/25';
    case 'pending_review':
    default:
      return 'bg-[#1D283A] text-[#A8C7FA] border-[#A8C7FA]/25';
  }
}

function safeParseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function formatDateTime(ts: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  } catch {
    return String(ts);
  }
}

export function AdminModerationPage({
  providers,
  onBack,
  onNotify,
}: AdminModerationPageProps) {
  // Security: Admin Bearer token is kept strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [authStatusLoading, setAuthStatusLoading] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [configuredViaEnv, setConfiguredViaEnv] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Queue & filtering state
  const [statusFilter, setStatusFilter] = useState<ModerationStatus | 'all'>('pending_review');
  const [providerFilter, setProviderFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);

  const [records, setRecords] = useState<AdminModerationRecord[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<AdminMetricsResponse['metrics'] | null>(null);

  // Selected record inspection
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<{
    record: AdminModerationRecord;
    history: AdminAuditEntry[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [revealArtwork, setRevealArtwork] = useState(false);
  const [actionNote, setActionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Emergency block form
  const [showEmergencyPanel, setShowEmergencyPanel] = useState(false);
  const [emergencyContentId, setEmergencyContentId] = useState('');
  const [emergencyProviderId, setEmergencyProviderId] = useState('');
  const [emergencyLink, setEmergencyLink] = useState('');
  const [emergencyReason, setEmergencyReason] = useState('');
  const [cleanupBusy, setCleanupBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setAuthStatusLoading(true);
    adminModerationApi
      .getAuthStatus(controller.signal)
      .then((res) => {
        setSetupRequired(res.setupRequired);
        setConfiguredViaEnv(res.configuredViaEnv);
      })
      .catch(() => {
        setAuthError('Gagal memeriksa status autentikasi admin dari server.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAuthStatusLoading(false);
        }
      });
    return () => controller.abort();
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (setupRequired) {
      if (password.trim().length < 10) {
        setAuthError('Password admin minimal 10 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setAuthError('Konfirmasi password tidak cocok.');
        return;
      }
    } else if (!password) {
      setAuthError('Masukkan password admin.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = setupRequired
        ? await adminModerationApi.setupPassword(password)
        : await adminModerationApi.login(password);
      setToken(res.token);
      setSetupRequired(false);
      setPassword('');
      setConfirmPassword('');
      onNotify(res.message || 'Berhasil masuk ke Dashboard Moderasi Admin.');
    } catch (err) {
      setAuthError(
        err instanceof AdapterError ? err.message : 'Autentikasi admin gagal.'
      );
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      try {
        await adminModerationApi.logout(token);
      } catch {
        // Best-effort server revoke
      }
    }
    setToken(null);
    setRecords([]);
    setSelectedId(null);
    setSelectedDetail(null);
    setMetrics(null);
    onNotify('Sesi admin diakhiri.');
  };

  const loadDashboardData = useCallback(async () => {
    if (!token) return;
    setLoadingList(true);
    setListError(null);
    try {
      const [listRes, metricsRes] = await Promise.all([
        adminModerationApi.listRecords(token, {
          status: statusFilter,
          provider: providerFilter || undefined,
          q: appliedSearch || undefined,
          page,
          limit: 20,
        }),
        adminModerationApi.getMetrics(token),
      ]);
      setRecords(listRes.items);
      setTotalRecords(listRes.total);
      setMetrics(metricsRes.metrics);
    } catch (err) {
      if (err instanceof AdapterError && err.status === 401) {
        setToken(null);
        setAuthError('Sesi admin kedaluwarsa. Silakan masuk kembali.');
        return;
      }
      setListError(
        err instanceof AdapterError ? err.message : 'Gagal memuat daftar moderasi.'
      );
    } finally {
      setLoadingList(false);
    }
  }, [token, statusFilter, providerFilter, appliedSearch, page]);

  useEffect(() => {
    void loadDashboardData();
  }, [loadDashboardData]);

  const loadRecordDetail = useCallback(
    async (contentId: string) => {
      if (!token) return;
      setSelectedId(contentId);
      setRevealArtwork(false);
      setLoadingDetail(true);
      try {
        const res = await adminModerationApi.getRecordDetail(token, contentId);
        setSelectedDetail({ record: res.record, history: res.history });
      } catch (err) {
        onNotify(
          err instanceof AdapterError ? err.message : 'Gagal memuat detail rekaman.'
        );
      } finally {
        setLoadingDetail(false);
      }
    },
    [token, onNotify]
  );

  const runModerationAction = async (action: 'approve' | 'block' | 'recheck') => {
    if (!token || !selectedId) return;
    setActionBusy(true);
    try {
      let res: { ok: true; message: string; record?: AdminModerationRecord };
      if (action === 'approve') {
        res = await adminModerationApi.approve(token, selectedId, actionNote || undefined);
      } else if (action === 'block') {
        res = await adminModerationApi.block(token, selectedId, actionNote || undefined);
      } else {
        res = await adminModerationApi.recheck(token, selectedId, actionNote || undefined);
      }
      onNotify(res.message);
      setActionNote('');
      await Promise.all([loadDashboardData(), loadRecordDetail(selectedId)]);
    } catch (err) {
      onNotify(
        err instanceof AdapterError ? err.message : 'Aksi moderasi gagal dijalankan.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleEmergencyBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (!emergencyContentId.trim() && !(emergencyProviderId.trim() && emergencyLink.trim())) {
      onNotify('Isi Content ID atau pasangan Provider + Link untuk Emergency Block.');
      return;
    }
    setActionBusy(true);
    try {
      const res = await adminModerationApi.emergencyBlock(token, {
        contentId: emergencyContentId.trim() || undefined,
        providerId: emergencyProviderId.trim() || undefined,
        link: emergencyLink.trim() || undefined,
        reason: emergencyReason.trim() || undefined,
      });
      onNotify(res.message);
      setEmergencyContentId('');
      setEmergencyProviderId('');
      setEmergencyLink('');
      setEmergencyReason('');
      setShowEmergencyPanel(false);
      await loadDashboardData();
      if (res.contentId) {
        await loadRecordDetail(res.contentId);
      }
    } catch (err) {
      onNotify(err instanceof AdapterError ? err.message : 'Emergency block gagal.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCleanupCache = async () => {
    if (!token) return;
    setCleanupBusy(true);
    try {
      const res = await adminModerationApi.cleanupCache(token);
      onNotify(res.message);
      await loadDashboardData();
    } catch (err) {
      onNotify(err instanceof AdapterError ? err.message : 'Pembersihan cache gagal.');
    } finally {
      setCleanupBusy(false);
    }
  };

  // Unauthenticated gate (Setup / Login)
  if (!token) {
    return (
      <div className="max-w-lg mx-auto space-y-6 py-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#C4C6D0] hover:text-[#E2E2E9] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Kembali ke Pengaturan</span>
        </button>

        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-[#1D283A] text-[#A8C7FA]">
              <Lock className="w-5 h-5" aria-hidden="true" />
            </div>
            <h1 className="font-display text-2xl font-bold text-[#E2E2E9]">
              {setupRequired ? 'Setup Password Admin Moderasi' : 'Masuk Admin Moderasi'}
            </h1>
            <p className="text-sm text-[#8E9099] leading-relaxed">
              {authStatusLoading
                ? 'Memeriksa status autentikasi server...'
                : setupRequired
                  ? 'Buat password admin pertama kali (minimal 10 karakter) untuk mengamankan dashboard moderasi. Anda juga bisa mengaturnya lewat variabel ADMIN_MODERATION_PASSWORD di server.'
                  : configuredViaEnv
                    ? 'Masukkan password admin yang dikonfigurasi melalui environment server.'
                    : 'Masukkan password admin moderasi Anda. Token sesi disimpan hanya di memori tab ini.'}
            </p>
          </div>

          {!authStatusLoading && (
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-mod-password"
                  className="block text-xs font-medium text-[#C4C6D0]"
                >
                  {setupRequired ? 'Password Admin Baru (min. 10 karakter)' : 'Password Admin'}
                </label>
                <input
                  id="admin-mod-password"
                  type="password"
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl bg-[#1D2026] border border-[#44474F] px-3.5 py-2.5 text-sm text-[#E2E2E9] focus:outline-none focus:border-[#A8C7FA]"
                  placeholder="••••••••••"
                  required
                />
              </div>

              {setupRequired && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="admin-mod-confirm"
                    className="block text-xs font-medium text-[#C4C6D0]"
                  >
                    Konfirmasi Password Admin
                  </label>
                  <input
                    id="admin-mod-confirm"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-xl bg-[#1D2026] border border-[#44474F] px-3.5 py-2.5 text-sm text-[#E2E2E9] focus:outline-none focus:border-[#A8C7FA]"
                    placeholder="Ulangi password"
                    required
                  />
                </div>
              )}

              {authError && (
                <p className="text-xs text-[#FFB4AB] bg-[#3D1517]/60 border border-[#FFB4AB]/25 rounded-xl px-3.5 py-2.5">
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>
                  {authSubmitting
                    ? 'Memverifikasi...'
                    : setupRequired
                      ? 'Simpan Password & Masuk'
                      : 'Masuk Dashboard'}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(totalRecords / 20));
  const detailRecord = selectedDetail?.record ?? null;
  const detailFlags = detailRecord ? safeParseStringArray(detailRecord.content_flags) : [];
  const detailArtworks = detailRecord ? safeParseStringArray(detailRecord.artwork_urls_json) : [];
  const detailGenres = detailRecord ? safeParseStringArray(detailRecord.genres_json) : [];

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C4C6D0] hover:text-[#E2E2E9] mb-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Pengaturan</span>
          </button>
          <h1 className="font-display text-2xl font-bold text-[#E2E2E9]">
            Dashboard Moderasi Konten
          </h1>
          <p className="text-xs text-[#8E9099]">
            Kebijakan fail-closed aktif · Policy {metrics?.policyVersion || 'strict-v2'} · Audiens{' '}
            {metrics?.audiencePolicy || 'general_safe'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEmergencyPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-full bg-[#3D1517] text-[#FFB4AB] border border-[#FFB4AB]/30 hover:bg-[#521D20] transition-colors cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Emergency Block</span>
          </button>

          <button
            type="button"
            disabled={cleanupBusy}
            onClick={() => void handleCleanupCache()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{cleanupBusy ? 'Membersihkan...' : 'Bersihkan Cache & Evaluasi Ulang'}</span>
          </button>

          <button
            type="button"
            onClick={() => void loadDashboardData()}
            disabled={loadingList}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Segarkan</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full bg-[#1D2026] text-[#C4C6D0] border border-white/[0.08] hover:text-[#E2E2E9] transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Keluar</span>
          </button>
        </div>
      </div>

      {/* Metrics Summary Strip */}
      {metrics && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Rekaman', value: metrics.database.totalRecords, tone: 'text-[#E2E2E9]' },
            { label: 'Approved', value: metrics.database.approvedRecords, tone: 'text-[#81C995]' },
            { label: 'Pending Review', value: metrics.database.pendingReviewRecords, tone: 'text-[#A8C7FA]' },
            { label: 'Blocked', value: metrics.database.blockedRecords, tone: 'text-[#FFB4AB]' },
            { label: 'Needs Recheck', value: metrics.database.needsRecheckRecords, tone: 'text-[#D0BCFF]' },
            {
              label: 'Cache Hit Ratio',
              value: `${Math.round((metrics.cache.hitRatio || 0) * 100)}%`,
              tone: 'text-[#E2E2E9]',
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-2xl bg-[#191C22] border border-white/[0.08] px-4 py-3"
            >
              <p className="text-[11px] text-[#8E9099]">{stat.label}</p>
              <p className={`mt-1 text-lg font-mono font-semibold tabular-nums ${stat.tone}`}>
                {stat.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Emergency Block Panel */}
      {showEmergencyPanel && (
        <form
          onSubmit={handleEmergencyBlock}
          className="rounded-3xl border border-[#FFB4AB]/30 bg-[#231417] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[#FFB4AB]">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              <h2 className="text-sm font-semibold">Emergency Global Block</h2>
            </div>
            <button
              type="button"
              onClick={() => setShowEmergencyPanel(false)}
              className="text-xs text-[#C4C6D0] hover:text-[#E2E2E9] cursor-pointer"
            >
              Tutup
            </button>
          </div>
          <p className="text-xs text-[#E2C2C0]">
            Blokir konten secara instan menggunakan Content ID (atau kombinasi Provider + Link). Cache publik dan token stream aktif akan langsung dicabut.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={emergencyContentId}
              onChange={(e) => setEmergencyContentId(e.target.value)}
              placeholder="Content ID (contoh: valorafilm:a1b2c3...)"
              className="rounded-xl bg-[#191C22] border border-white/[0.12] px-3.5 py-2 text-xs text-[#E2E2E9] focus:outline-none focus:border-[#FFB4AB]"
            />
            <input
              type="text"
              value={emergencyReason}
              onChange={(e) => setEmergencyReason(e.target.value)}
              placeholder="Alasan blokir (opsional)"
              className="rounded-xl bg-[#191C22] border border-white/[0.12] px-3.5 py-2 text-xs text-[#E2E2E9] focus:outline-none focus:border-[#FFB4AB]"
            />
            <input
              type="text"
              value={emergencyProviderId}
              onChange={(e) => setEmergencyProviderId(e.target.value)}
              placeholder="Atau Provider ID (opsional)"
              className="rounded-xl bg-[#191C22] border border-white/[0.12] px-3.5 py-2 text-xs text-[#E2E2E9] focus:outline-none focus:border-[#FFB4AB]"
            />
            <input
              type="text"
              value={emergencyLink}
              onChange={(e) => setEmergencyLink(e.target.value)}
              placeholder="Link konten provider (opsional)"
              className="rounded-xl bg-[#191C22] border border-white/[0.12] px-3.5 py-2 text-xs text-[#E2E2E9] focus:outline-none focus:border-[#FFB4AB]"
            />
          </div>
          <button
            type="submit"
            disabled={actionBusy}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-full bg-[#FFB4AB] text-[#690005] hover:bg-[#FFDAD6] disabled:opacity-60 cursor-pointer"
          >
            <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{actionBusy ? 'Memproses...' : 'Terapkan Emergency Block'}</span>
          </button>
        </form>
      )}

      {/* Filters & Search */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.value);
                  setPage(1);
                }}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#004A77] text-[#C2E7FF]'
                    : 'bg-[#191C22] text-[#C4C6D0] border border-[#44474F]/70 hover:bg-[#272B33]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedSearch(searchInput.trim());
            setPage(1);
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-[#8E9099] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari berdasarkan judul, Content ID, atau alasan moderasi..."
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#191C22] border border-[#44474F] text-sm text-[#E2E2E9] focus:outline-none focus:border-[#A8C7FA]"
            />
          </div>

          <select
            value={providerFilter}
            onChange={(e) => {
              setProviderFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter provider"
            className="rounded-xl bg-[#191C22] border border-[#44474F] px-3.5 py-2.5 text-sm text-[#E2E2E9] focus:outline-none focus:border-[#A8C7FA] cursor-pointer"
          >
            <option value="">Semua Provider</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.id})
              </option>
            ))}
          </select>

          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[#A8C7FA] text-[#062E6F] text-sm font-semibold hover:bg-[#D3E3FD] transition-colors cursor-pointer"
          >
            Cari
          </button>
        </form>
      </div>

      {/* Main Split View: Records List + Detail Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-6 items-start">
        {/* Records List */}
        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between text-xs text-[#8E9099]">
            <span>Menampilkan {records.length} dari {totalRecords} rekaman</span>
            <span className="tabular-nums">Halaman {page} / {totalPages}</span>
          </div>

          {listError ? (
            <div className="p-6 text-sm text-[#FFB4AB]">{listError}</div>
          ) : loadingList ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#C4C6D0]">
              <RefreshCw className="w-4 h-4 animate-spin text-[#A8C7FA]" aria-hidden="true" />
              <span>Memuat rekaman moderasi...</span>
            </div>
          ) : records.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#8E9099]">
              Tidak ada konten yang cocok dengan filter ini.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {records.map((rec) => {
                const flags = safeParseStringArray(rec.content_flags);
                const isSelected = selectedId === rec.content_id;
                return (
                  <button
                    key={rec.content_id}
                    type="button"
                    onClick={() => void loadRecordDetail(rec.content_id)}
                    className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#272B33]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-medium text-[#E2E2E9] truncate">
                          {rec.title || '(Tanpa Judul)'}
                        </p>
                        <p className="text-[11px] font-mono text-[#8E9099] truncate">
                          {rec.provider_id} · {rec.content_id}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2.5 py-0.5 text-[11px] font-medium rounded-full border ${statusClass(
                          rec.moderation_status
                        )}`}
                      >
                        {statusLabel(rec.moderation_status)}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[#8E9099]">
                      <span>Skor: {(rec.moderation_score * 100).toFixed(0)}%</span>
                      <span>·</span>
                      <span>Keyakinan: {(rec.confidence * 100).toFixed(0)}%</span>
                      <span>·</span>
                      <span>Rating: {rec.age_rating || 'UNRATED'}</span>
                      {flags.length > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-[#FFB4AB] truncate max-w-[260px]">
                            Flags: {flags.join(', ')}
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-between">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3.5 py-1.5 text-xs rounded-full bg-[#272B33] text-[#E2E2E9] disabled:opacity-40 cursor-pointer"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-3.5 py-1.5 text-xs rounded-full bg-[#272B33] text-[#E2E2E9] disabled:opacity-40 cursor-pointer"
              >
                Berikutnya
              </button>
            </div>
          )}
        </div>

        {/* Detail Inspector Panel */}
        <div className="rounded-3xl border border-white/[0.08] bg-[#191C22] mui-elevation-1 p-5 space-y-5">
          {!selectedId ? (
            <div className="py-12 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-[#8E9099] mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-[#E2E2E9]">Pilih konten untuk inspeksi</p>
              <p className="text-xs text-[#8E9099]">
                Klik salah satu item di daftar kiri untuk melihat alasan moderasi, flag, skor, preview artwork, dan riwayat audit.
              </p>
            </div>
          ) : loadingDetail || !detailRecord ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#C4C6D0]">
              <RefreshCw className="w-4 h-4 animate-spin text-[#A8C7FA]" aria-hidden="true" />
              <span>Memuat detail...</span>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="font-display text-lg font-bold text-[#E2E2E9] break-words">
                    {detailRecord.title || '(Tanpa Judul)'}
                  </h2>
                  <span
                    className={`shrink-0 px-2.5 py-1 text-xs font-medium rounded-full border ${statusClass(
                      detailRecord.moderation_status
                    )}`}
                  >
                    {statusLabel(detailRecord.moderation_status)}
                  </span>
                </div>
                <p className="text-xs font-mono text-[#8E9099] break-all">
                  ID: {detailRecord.content_id}
                </p>
                <p className="text-xs text-[#8E9099] break-all">
                  Link: {detailRecord.canonical_link}
                </p>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs bg-[#1D2026] rounded-2xl p-4">
                <div>
                  <dt className="text-[#8E9099]">Provider / Tipe</dt>
                  <dd className="text-[#E2E2E9] mt-0.5 font-medium">
                    {detailRecord.provider_id} · {detailRecord.content_type}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#8E9099]">Rating Usia</dt>
                  <dd className="text-[#E2E2E9] mt-0.5 font-medium">{detailRecord.age_rating}</dd>
                </div>
                <div>
                  <dt className="text-[#8E9099]">Skor Risiko / Keyakinan</dt>
                  <dd className="text-[#E2E2E9] mt-0.5 font-mono">
                    {(detailRecord.moderation_score * 100).toFixed(0)}% /{' '}
                    {(detailRecord.confidence * 100).toFixed(0)}%
                  </dd>
                </div>
                <div>
                  <dt className="text-[#8E9099]">Peninjau Terakhir</dt>
                  <dd className="text-[#E2E2E9] mt-0.5 truncate">
                    {detailRecord.reviewed_by || 'Belum ditinjau'}
                  </dd>
                </div>
              </dl>

              <div className="space-y-1.5 text-xs">
                <p className="text-[#8E9099] font-medium">Alasan Moderasi</p>
                <p className="text-[#E2E2E9] bg-[#1D2026] rounded-xl px-3.5 py-2.5 break-words">
                  {detailRecord.moderation_reason || 'Tidak ada catatan khusus.'}
                </p>
              </div>

              <div className="space-y-1.5 text-xs">
                <p className="text-[#8E9099] font-medium">Classification Flags</p>
                {detailFlags.length === 0 ? (
                  <p className="text-[#81C995]">Tidak ada flag pelanggaran.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {detailFlags.map((flag) => (
                      <span
                        key={flag}
                        className="px-2.5 py-1 rounded-full bg-[#3D1517] text-[#FFB4AB] border border-[#FFB4AB]/25 font-mono text-[11px]"
                      >
                        {flag}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {detailGenres.length > 0 && (
                <p className="text-xs text-[#C4C6D0]">
                  <span className="text-[#8E9099]">Genre: </span>
                  {detailGenres.join(', ')}
                </p>
              )}

              {detailRecord.synopsis && (
                <p className="text-xs text-[#C4C6D0] leading-relaxed line-clamp-4">
                  {detailRecord.synopsis}
                </p>
              )}

              {/* Artwork Preview with Safety Blur Guard */}
              {detailArtworks.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-[#8E9099]">
                      Preview Artwork ({detailArtworks.length})
                    </p>
                    <button
                      type="button"
                      onClick={() => setRevealArtwork((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs text-[#A8C7FA] hover:underline cursor-pointer"
                    >
                      {revealArtwork ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Sembunyikan</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Tampilkan Preview</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {detailArtworks.slice(0, 3).map((url) => (
                      <div
                        key={url}
                        className="w-24 h-36 rounded-xl overflow-hidden bg-[#272B33] shrink-0 border border-white/[0.08]"
                      >
                        <img
                          src={url}
                          alt="Preview artwork moderasi"
                          referrerPolicy="no-referrer"
                          className={`w-full h-full object-cover transition-all ${
                            revealArtwork ? '' : 'blur-xl scale-110 opacity-40'
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Admin Decision Controls */}
              <div className="space-y-3 pt-3 border-t border-white/[0.08]">
                <input
                  type="text"
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="Catatan / alasan audit (opsional)..."
                  className="w-full rounded-xl bg-[#1D2026] border border-[#44474F] px-3.5 py-2 text-xs text-[#E2E2E9] focus:outline-none focus:border-[#A8C7FA]"
                />

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void runModerationAction('approve')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-[#123823] text-[#81C995] border border-[#81C995]/30 hover:bg-[#194D30] disabled:opacity-50 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Approve</span>
                  </button>

                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void runModerationAction('block')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-full bg-[#3D1517] text-[#FFB4AB] border border-[#FFB4AB]/30 hover:bg-[#521D20] disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Block</span>
                  </button>

                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void runModerationAction('recheck')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Recheck</span>
                  </button>
                </div>

                <p className="text-[11px] text-[#8E9099]">
                  Catatan kebijakan permanen: konten dengan flag dewasa/seksual/ketelanjangan eksplisit tidak dapat di-approve melalui override manual.
                </p>
              </div>

              {/* Audit History */}
              <div className="space-y-2 pt-3 border-t border-white/[0.08]">
                <p className="text-xs font-semibold text-[#E2E2E9]">
                  Riwayat Audit ({selectedDetail?.history.length ?? 0})
                </p>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {(selectedDetail?.history || []).map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl bg-[#1D2026] px-3 py-2 text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#E2E2E9]">{entry.action}</span>
                        <span className="text-[#8E9099]">{formatDateTime(entry.created_at)}</span>
                      </div>
                      <p className="text-[#C4C6D0]">
                        {entry.previous_status || 'new'} → <strong>{entry.new_status}</strong> ·{' '}
                        {entry.actor}
                      </p>
                      {entry.reason && (
                        <p className="text-[#8E9099] break-words">{entry.reason}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
