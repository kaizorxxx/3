import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Airplay,
  Cast,
  Check,
  Copy,
  ExternalLink,
  Laptop,
  Link2,
  MonitorPlay,
  Radio,
  Tv,
  X,
} from 'lucide-react';
import {
  buildReceiverUrl,
  toAbsoluteMediaUrl,
  type NativeCastCapabilities,
} from '../../services/castClient';
import {
  formatCastCode,
  normalizeCastCode,
  type CastRoomSnapshot,
} from '../../types/cast';

interface CastModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  episodeTitle?: string;
  streamUrl: string;
  serverName: string;
  quality?: string;
  nativeCapabilities: NativeCastCapabilities;
  nativeRemoteState: 'disconnected' | 'connecting' | 'connected';
  activeRoom: CastRoomSnapshot | null;
  castError: string | null;
  connectingRoom: boolean;
  onPromptNativeRemote: () => Promise<void>;
  onPromptAirPlay: () => void;
  onCreateCastRoom: () => void;
  onJoinCastRoom: (code: string) => void;
  onDisconnectRoom: () => void;
}

export function CastModal({
  open,
  onClose,
  title,
  episodeTitle,
  streamUrl,
  serverName,
  quality,
  nativeCapabilities,
  nativeRemoteState,
  activeRoom,
  castError,
  connectingRoom,
  onPromptNativeRemote,
  onPromptAirPlay,
  onCreateCastRoom,
  onJoinCastRoom,
  onDisconnectRoom,
}: CastModalProps) {
  const [codeInput, setCodeInput] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'link' | 'code' | 'stream' | null>(null);
  const [nativeNotice, setNativeNotice] = useState<string | null>(null);

  const receiverUrl = activeRoom ? buildReceiverUrl(activeRoom.code) : '';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !receiverUrl) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(receiverUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: '#111318',
        light: '#E2E2E9',
      },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, receiverUrl]);

  if (!open) return null;

  const copyText = async (value: string, target: 'link' | 'code' | 'stream') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTarget(target);
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 2200);
    } catch {
      setNativeNotice('Gagal menyalin otomatis. Salin alamat secara manual dari kotak di bawah.');
    }
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeCastCode(codeInput);
    if (normalized.length < 4) return;
    setNativeNotice(null);
    onJoinCastRoom(normalized);
  };

  const handleTriggerNativeRemote = async () => {
    setNativeNotice(null);
    try {
      await onPromptNativeRemote();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Browser tidak menemukan perangkat Chromecast/TV di jaringan ini atau membatasi Remote Playback di dalam iframe. Gunakan metode Kode / Link Layar di atas agar bisa cast ke TV atau laptop apa saja.';
      setNativeNotice(msg);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cast-modal-title"
    >
      <button
        type="button"
        aria-label="Tutup panel transmisi"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-xs cursor-pointer"
      />

      <div className="relative z-10 w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#191C22] border border-white/[0.1] mui-elevation-3 p-5 sm:p-6 space-y-5">
        {/* Grab handle on mobile */}
        <div
          aria-hidden="true"
          className="sm:hidden w-10 h-1.5 rounded-full bg-[#44474F] mx-auto -mt-1 mb-1"
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h2
              id="cast-modal-title"
              className="font-display text-lg font-semibold text-[#E2E2E9] flex items-center gap-2"
            >
              <Cast className="w-5 h-5 text-[#A8C7FA] shrink-0" aria-hidden="true" />
              <span>Transmisikan ke Perangkat Lain</span>
            </h2>
            <p className="text-xs text-[#8E9099] truncate">
              {title}
              {episodeTitle ? ` · ${episodeTitle}` : ''}
              {quality ? ` · ${quality}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="w-10 h-10 rounded-full flex items-center justify-center text-[#C4C6D0] hover:text-[#E2E2E9] hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Active Multi-Device Cast Session Card */}
        {activeRoom ? (
          <section className="rounded-2xl bg-[#1D2026] border border-[#A8C7FA]/35 p-4 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-[#A8C7FA]">
                  {activeRoom.receiverConnected
                    ? 'Terhubung ke Layar Penerima'
                    : 'Sesi Transmisi Siap'}
                </p>
                <p className="text-sm font-semibold text-[#E2E2E9] truncate">
                  {activeRoom.receiverConnected
                    ? activeRoom.receiverName
                    : 'Buka link atau masukkan kode di TV / Laptop tujuan'}
                </p>
                <p className="text-xs text-[#8E9099] font-mono tabular-nums">
                  Kode Layar: <span className="text-[#E2E2E9] font-semibold">{formatCastCode(activeRoom.code)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={onDisconnectRoom}
                className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-full bg-[#4A191F] text-[#FFB4AB] hover:bg-[#5E2129] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Putuskan
              </button>
            </div>

            {!activeRoom.receiverConnected && (
              <div className="flex flex-col sm:flex-row items-center gap-4 pt-3 border-t border-white/[0.08]">
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt={`QR Code untuk menghubungkan layar ${activeRoom.code}`}
                    className="w-32 h-32 rounded-2xl bg-[#E2E2E9] p-1.5 shrink-0"
                  />
                )}
                <div className="flex-1 min-w-0 space-y-2.5 w-full">
                  <p className="text-xs text-[#C4C6D0] leading-relaxed">
                    Scan QR di atas dengan HP/tablet lain, atau buka link berikut di browser Smart TV, laptop, maupun PC untuk langsung memutar film dan mengontrolnya dari sini.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void copyText(receiverUrl, 'link')}
                      className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-full bg-[#A8C7FA] text-[#062E6F] hover:bg-[#D3E3FD] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedTarget === 'link' ? (
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedTarget === 'link' ? 'Link Disalin' : 'Salin Link Layar'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText(activeRoom.code, 'code')}
                      className="min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedTarget === 'code' ? (
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedTarget === 'code' ? 'Kode Disalin' : 'Salin Kode'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        ) : (
          /* Mode 1: Universal Cross-Device Cast (TV Browser, Laptop, Tablet, PC) */
          <section className="space-y-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-[#E2E2E9] flex items-center gap-2">
                <Tv className="w-4 h-4 text-[#A8C7FA]" aria-hidden="true" />
                <span>TV, Laptop, atau Layar Browser Apa Saja</span>
              </h3>
              <p className="text-xs text-[#8E9099] leading-relaxed">
                Transmisikan dan kontrol pemutaran secara real-time ke Smart TV, laptop, tablet, atau PC lain tanpa perlu aplikasi tambahan.
              </p>
            </div>

            {/* Option A: Pair with existing Receiver 6-char code */}
            <form onSubmit={handleJoinSubmit} className="flex items-stretch gap-2">
              <input
                type="text"
                value={codeInput}
                onChange={(e) => setCodeInput(formatCastCode(e.target.value))}
                placeholder="Masukkan kode 6 digit (mis. K7M 49P)"
                aria-label="Kode layar penerima"
                maxLength={7}
                className="flex-1 min-w-0 h-11 px-4 rounded-xl bg-[#1D2026] border border-[#44474F] text-sm font-mono tracking-wider uppercase text-[#E2E2E9] placeholder:text-[#8E9099] placeholder:font-sans placeholder:tracking-normal placeholder:normal-case focus:outline-none focus:border-[#A8C7FA]"
              />
              <button
                type="submit"
                disabled={normalizeCastCode(codeInput).length < 4 || connectingRoom}
                className="min-h-[44px] px-4 rounded-xl bg-[#A8C7FA] text-[#062E6F] text-xs font-semibold hover:bg-[#D3E3FD] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {connectingRoom ? 'Menghubungkan...' : 'Hubungkan'}
              </button>
            </form>

            {/* Option B: Generate instant Cast Link & QR */}
            <button
              type="button"
              disabled={connectingRoom}
              onClick={() => {
                setNativeNotice(null);
                onCreateCastRoom();
              }}
              className="w-full min-h-[56px] px-4 py-3 rounded-2xl bg-[#1D2026] border border-white/[0.08] hover:bg-[#272B33] text-left flex items-center gap-3.5 transition-colors cursor-pointer"
            >
              <span className="w-10 h-10 rounded-xl bg-[#004A77] text-[#C2E7FF] flex items-center justify-center shrink-0">
                <Laptop className="w-5 h-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-[#E2E2E9]">
                  Buat Link &amp; QR untuk Layar Lain
                </span>
                <span className="block text-xs text-[#8E9099] truncate mt-0.5">
                  Buka di browser Smart TV, laptop, atau tablet untuk langsung nonton
                </span>
              </span>
              <ExternalLink className="w-4 h-4 text-[#8E9099] shrink-0" aria-hidden="true" />
            </button>
          </section>
        )}

        {castError && (
          <p className="text-xs text-[#FFB4AB] bg-[#4A191F]/60 border border-[#FFB4AB]/25 rounded-xl px-3.5 py-2.5">
            {castError}
          </p>
        )}

        {/* Mode 2: Native Wireless Casting (Chromecast / Google TV / AirPlay) */}
        <section className="space-y-2.5 pt-4 border-t border-white/[0.08]">
          <h3 className="text-xs font-medium text-[#8E9099]">
            Transmisi Perangkat Lokal (Chromecast &amp; AirPlay)
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleTriggerNativeRemote()}
              className={`min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                nativeRemoteState === 'connected'
                  ? 'bg-[#004A77]/75 border-[#A8C7FA]/50 text-[#C2E7FF]'
                  : 'bg-[#1D2026] border-white/[0.08] text-[#E2E2E9] hover:bg-[#272B33]'
              }`}
            >
              <span className="w-9 h-9 rounded-xl bg-[#272B33] text-[#A8C7FA] flex items-center justify-center shrink-0">
                <Radio className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold truncate">
                  Chromecast / Google TV
                </span>
                <span className="block text-[11px] text-[#8E9099] truncate">
                  {nativeRemoteState === 'connected'
                    ? 'Terhubung ke perangkat'
                    : nativeCapabilities.remotePlayback
                      ? 'Pilih perangkat di Wi-Fi'
                      : 'Browser tidak mendukung'}
                </span>
              </span>
            </button>

            <button
              type="button"
              disabled={!nativeCapabilities.airPlay}
              onClick={() => {
                setNativeNotice(null);
                onPromptAirPlay();
              }}
              className="min-h-[54px] px-3.5 py-2.5 rounded-2xl bg-[#1D2026] border border-white/[0.08] text-[#E2E2E9] hover:bg-[#272B33] disabled:opacity-45 disabled:cursor-not-allowed text-left flex items-center gap-3 transition-colors cursor-pointer"
            >
              <span className="w-9 h-9 rounded-xl bg-[#272B33] text-[#A8C7FA] flex items-center justify-center shrink-0">
                <Airplay className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold truncate">Apple AirPlay</span>
                <span className="block text-[11px] text-[#8E9099] truncate">
                  {nativeCapabilities.airPlay
                    ? 'Apple TV & AirPlay 2 TV'
                    : 'Khusus Safari / iOS / macOS'}
                </span>
              </span>
            </button>
          </div>

          {nativeNotice && (
            <p className="text-xs text-[#C4C6D0] bg-[#1D2026] border border-white/[0.08] rounded-xl px-3.5 py-2.5 leading-relaxed">
              {nativeNotice}
            </p>
          )}
        </section>

        {/* Mode 3: External Players (VLC, Kodi, Smart TV Player) */}
        <section className="pt-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <MonitorPlay className="w-4 h-4 text-[#8E9099] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#E2E2E9]">
                Pemutar Eksternal (VLC / Kodi / Smart TV)
              </p>
              <p className="text-[11px] text-[#8E9099] truncate">
                Server {serverName}
                {quality ? ` · ${quality}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void copyText(toAbsoluteMediaUrl(streamUrl), 'stream')}
            className="min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-full bg-[#272B33] text-[#E2E2E9] hover:bg-[#32363F] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedTarget === 'stream' ? (
              <Check className="w-3.5 h-3.5 text-[#A8C7FA]" aria-hidden="true" />
            ) : (
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{copiedTarget === 'stream' ? 'Link Disalin' : 'Salin Link Stream'}</span>
          </button>
        </section>
      </div>
    </div>
  );
}
