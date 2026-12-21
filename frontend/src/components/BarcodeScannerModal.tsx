import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Barcode,
  Camera,
  X,
  ScanLine,
  Flashlight,
  FlashlightOff,
  Volume2,
  VolumeX,
  ZoomIn,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { isValidProductGtin, normalizeProductGtin } from '../services/productCatalogCache';

export interface BarcodeScanFeedback {
  ok: boolean;
  label?: string;
}

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (ean: string) => void | BarcodeScanFeedback | Promise<void | BarcodeScanFeedback>;
  defaultContinuous?: boolean;
  title?: string;
  scannedCount?: number;
}

interface ScannerPrefs {
  beepEnabled: boolean;
  continuousScanning: boolean;
}

const PREFS_KEY = 'merchpro_scanner_prefs_v1';
const SAME_CODE_COOLDOWN_MS = 1800;

function readScannerPrefs(): ScannerPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { beepEnabled: true, continuousScanning: false };
    const parsed = JSON.parse(raw) as Partial<ScannerPrefs>;
    return {
      beepEnabled: parsed.beepEnabled !== false,
      continuousScanning: Boolean(parsed.continuousScanning),
    };
  } catch {
    return { beepEnabled: true, continuousScanning: false };
  }
}

function saveScannerPrefs(prefs: ScannerPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

type ExtendedTrackCapabilities = MediaTrackCapabilities & {
  torch?: boolean;
  zoom?: { min: number; max: number; step?: number };
  focusMode?: string[];
  exposureMode?: string[];
};

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  open,
  onClose,
  onDetected,
  defaultContinuous,
  title = 'Leitor de Código de Barras (EAN / GTIN)',
  scannedCount,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);

  const [manualEan, setManualEan] = useState('');
  const [beepEnabled, setBeepEnabled] = useState(() => readScannerPrefs().beepEnabled);
  const beepEnabledRef = useRef(beepEnabled);
  const [continuousScanning, setContinuousScanning] = useState(
    () => defaultContinuous ?? readScannerPrefs().continuousScanning
  );
  const continuousScanningRef = useRef(continuousScanning);

  const [cameraError, setCameraError] = useState('');
  const [manualError, setManualError] = useState('');
  const [useFallbackLib, setUseFallbackLib] = useState(false);

  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomLevels, setZoomLevels] = useState<number[]>([]);
  const [currentZoom, setCurrentZoom] = useState<number>(1);

  const [scanFlash, setScanFlash] = useState<'none' | 'ok' | 'err'>('none');
  const [lastScan, setLastScan] = useState<{ code: string; ok: boolean; label?: string } | null>(null);
  const [sessionCount, setSessionCount] = useState(0);

  const readerDomId = useId().replace(/:/g, '_');

  const getOrCreateAudioContext = (): AudioContext | null => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
        audioContextRef.current = new AudioCtx();
      }
      if (audioContextRef.current.state === 'suspended') {
        void audioContextRef.current.resume().catch(() => {});
      }
      return audioContextRef.current;
    } catch {
      return null;
    }
  };

  const playScannerTone = (ok: boolean) => {
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate(ok ? 60 : [40, 40, 40]);
      }
    } catch {
      // ignore vibration errors
    }

    if (!beepEnabledRef.current) return;
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = ok ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(ok ? 2450 : 420, now);
      if (ok) {
        osc.frequency.setValueAtTime(2850, now + 0.045);
      }
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(ok ? 0.22 : 0.16, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (ok ? 0.11 : 0.18));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + (ok ? 0.12 : 0.19));
    } catch {
      // Audio playback failures must never interrupt barcode scanning
    }
  };

  const toggleBeep = () => {
    const next = !beepEnabledRef.current;
    beepEnabledRef.current = next;
    setBeepEnabled(next);
    saveScannerPrefs({ beepEnabled: next, continuousScanning: continuousScanningRef.current });
    if (next) {
      playScannerTone(true);
    }
  };

  const toggleContinuous = (next: boolean) => {
    continuousScanningRef.current = next;
    setContinuousScanning(next);
    saveScannerPrefs({ beepEnabled: beepEnabledRef.current, continuousScanning: next });
  };

  const configureTrackCapabilities = (track: MediaStreamTrack | null) => {
    videoTrackRef.current = track;
    setTorchSupported(false);
    setTorchOn(false);
    setZoomLevels([]);
    setCurrentZoom(1);

    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities() as ExtendedTrackCapabilities;
      const advanced: Record<string, unknown>[] = [];
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
        advanced.push({ focusMode: 'continuous' });
      }
      if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes('continuous')) {
        advanced.push({ exposureMode: 'continuous' });
      }
      if (advanced.length > 0) {
        void track.applyConstraints({ advanced: advanced as MediaTrackConstraintSet[] }).catch(() => {});
      }

      if (caps.torch) {
        setTorchSupported(true);
      }

      if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
        const candidates = [1, 1.5, 2, 3].filter((z) => z >= caps.zoom!.min && z <= caps.zoom!.max);
        if (candidates.length === 0) {
          candidates.push(Number(caps.zoom.min.toFixed(1)), Number(caps.zoom.max.toFixed(1)));
        }
        if (candidates.length > 1) {
          setZoomLevels(candidates);
          setCurrentZoom(candidates[0]);
        }
      }
    } catch {
      // ignore unsupported camera capabilities
    }
  };

  const toggleTorch = async () => {
    const track = videoTrackRef.current;
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const applyZoom = async (zoom: number) => {
    const track = videoTrackRef.current;
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ zoom } as unknown as MediaTrackConstraintSet],
      });
      setCurrentZoom(zoom);
    } catch {
      // ignore unsupported zoom
    }
  };

  useEffect(() => {
    onCloseRef.current = onClose;
    onDetectedRef.current = onDetected;
  }, [onClose, onDetected]);

  useEffect(() => {
    if (!open) return;

    const prefs = readScannerPrefs();
    const initialContinuous = defaultContinuous ?? prefs.continuousScanning;
    beepEnabledRef.current = prefs.beepEnabled;
    setBeepEnabled(prefs.beepEnabled);
    continuousScanningRef.current = initialContinuous;
    setContinuousScanning(initialContinuous);

    setCameraError('');
    setManualError('');
    setLastScan(null);
    setScanFlash('none');
    setSessionCount(0);

    const hasNativeDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;
    setUseFallbackLib(!hasNativeDetector);

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let flashTimer = 0;
    let html5Scanner: { stop: () => Promise<void>; clear: () => void } | null = null;
    let lastEmittedCode = '';
    let lastEmittedAt = 0;
    let missedFrames = 0;

    const triggerFlash = (status: 'ok' | 'err') => {
      setScanFlash(status);
      if (flashTimer) window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => {
        if (active) setScanFlash('none');
      }, 360);
    };

    const registerMiss = () => {
      missedFrames += 1;
      if (missedFrames >= 8) {
        lastEmittedCode = '';
      }
    };

    const emitDetected = async (code: string) => {
      const now = Date.now();
      if (code === lastEmittedCode && now - lastEmittedAt < SAME_CODE_COOLDOWN_MS) {
        return;
      }
      lastEmittedCode = code;
      lastEmittedAt = now;

      let result: BarcodeScanFeedback | void;
      try {
        result = await onDetectedRef.current(code);
      } catch {
        result = { ok: false, label: 'Erro ao processar código' };
      }

      if (!active) return;
      const isOk = result ? result.ok !== false : true;
      playScannerTone(isOk);
      triggerFlash(isOk ? 'ok' : 'err');
      setLastScan({ code, ok: isOk, label: result?.label });
      if (isOk) {
        setSessionCount((c) => c + 1);
      }

      if (!continuousScanningRef.current) {
        onCloseRef.current();
      }
    };

    async function startNative() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30, max: 30 },
          },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const track = stream.getVideoTracks()[0] || null;
        configureTrackCapabilities(track);

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        // @ts-ignore - BarcodeDetector API disponível em Chromium
        const supported: string[] = await window.BarcodeDetector.getSupportedFormats();
        const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf'].filter((format) =>
          supported.includes(format)
        );
        if (!formats.length) throw new Error('Formatos EAN/GTIN não suportados');

        // @ts-ignore - BarcodeDetector API disponível em Chromium
        const detector = new window.BarcodeDetector({ formats });
        let lastFrameCode = '';
        let stableFrames = 0;

        // Recorta exatamente a moldura visível, considerando object-fit: cover.
        const scanCanvas = document.createElement('canvas');
        const scanContext = scanCanvas.getContext('2d');

        const scanLoop = async () => {
          if (!active || !videoRef.current) return;
          try {
            const video = videoRef.current;
            if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
              const bounds = video.getBoundingClientRect();
              const scale = Math.max(bounds.width / video.videoWidth, bounds.height / video.videoHeight);
              const renderedWidth = video.videoWidth * scale;
              const renderedHeight = video.videoHeight * scale;
              const offsetX = (bounds.width - renderedWidth) / 2;
              const offsetY = (bounds.height - renderedHeight) / 2;
              const focusWidth = bounds.width * 0.86;
              const focusHeight = Math.min(130, bounds.height * 0.52);
              const focusLeft = (bounds.width - focusWidth) / 2;
              const focusTop = (bounds.height - focusHeight) / 2;
              const sx = Math.max(0, (focusLeft - offsetX) / scale);
              const sy = Math.max(0, (focusTop - offsetY) / scale);
              const sw = Math.min(video.videoWidth - sx, focusWidth / scale);
              const sh = Math.min(video.videoHeight - sy, focusHeight / scale);
              if (scanContext && sw > 0 && sh > 0) {
                scanCanvas.width = Math.round(sw);
                scanCanvas.height = Math.round(sh);
                scanContext.drawImage(video, sx, sy, sw, sh, 0, 0, scanCanvas.width, scanCanvas.height);
                const codes = await detector.detect(scanCanvas);
                const validCode = codes
                  .map((c: { rawValue?: string }) => normalizeProductGtin(c?.rawValue || ''))
                  .find((code: string) => isValidProductGtin(code));

                if (validCode) {
                  missedFrames = 0;
                  stableFrames = validCode === lastFrameCode ? stableFrames + 1 : 1;
                  lastFrameCode = validCode;
                  if (stableFrames >= 2) {
                    stableFrames = 0;
                    void emitDetected(validCode);
                  }
                } else {
                  registerMiss();
                  lastFrameCode = '';
                  stableFrames = 0;
                }
              }
            }
          } catch {
            // ignore single-frame detection errors
          }
          if (active) rafId = requestAnimationFrame(scanLoop);
        };
        rafId = requestAnimationFrame(scanLoop);
      } catch {
        if (active) {
          setUseFallbackLib(true);
          void startFallback();
        }
      }
    }

    async function startFallback() {
      // Carrega html5-qrcode sob demanda apenas em navegadores sem BarcodeDetector nativo
      await new Promise((r) => setTimeout(r, 80));
      if (!active) return;
      const el = document.getElementById(`barcode-reader-${readerDomId}`);
      if (!el) return;

      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
        if (!active) return;

        const scanner = new Html5Qrcode(`barcode-reader-${readerDomId}`, {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.ITF,
          ],
        });
        html5Scanner = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 15,
            aspectRatio: 1.7777778,
            disableFlip: true,
            videoConstraints: {
              facingMode: 'environment',
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            qrbox: (viewfinderWidth, viewfinderHeight) => ({
              width: Math.floor(viewfinderWidth * 0.86),
              height: Math.min(130, Math.floor(viewfinderHeight * 0.52)),
            }),
          },
          (decodedText) => {
            if (!active || !decodedText) return;
            const code = normalizeProductGtin(decodedText);
            if (!isValidProductGtin(code)) {
              registerMiss();
              return;
            }
            missedFrames = 0;
            void emitDetected(code);
          },
          () => {
            registerMiss();
          }
        );

        // Expõe lanterna/zoom também no fallback extraindo o track do elemento <video>
        const fallbackVideo = el.querySelector('video');
        const fallbackStream = fallbackVideo?.srcObject as MediaStream | null;
        if (fallbackStream) {
          configureTrackCapabilities(fallbackStream.getVideoTracks()[0] || null);
        }
      } catch {
        if (active) setCameraError('Câmera indisponível neste navegador. Digite o código EAN/GTIN abaixo.');
      }
    }

    if (hasNativeDetector) {
      void startNative();
    } else {
      void startFallback();
    }

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (flashTimer) window.clearTimeout(flashTimer);
      videoTrackRef.current = null;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        const contextToClose = audioContextRef.current;
        audioContextRef.current = null;
        window.setTimeout(() => {
          if (contextToClose.state !== 'closed') void contextToClose.close().catch(() => {});
        }, 250);
      }
      if (html5Scanner) {
        const scannerToStop = html5Scanner;
        html5Scanner = null;
        scannerToStop
          .stop()
          .catch(() => {})
          .finally(() => {
            try {
              scannerToStop.clear();
            } catch {
              // ignore cleanup errors
            }
          });
      }
    };
  }, [open, readerDomId, defaultContinuous]);

  if (!open) return null;

  const displayedCount = scannedCount ?? sessionCount;
  const reticleColor =
    scanFlash === 'ok'
      ? 'border-emerald-400 shadow-[0_0_0_999px_rgba(16,185,129,0.22)]'
      : scanFlash === 'err'
      ? 'border-rose-400 shadow-[0_0_0_999px_rgba(244,63,94,0.22)]'
      : 'border-emerald-400/90 shadow-[0_0_0_999px_rgba(0,0,0,0.28)]';

  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-slate-950/90 flex items-center justify-center overflow-hidden"
      style={{
        paddingTop: 'max(0.5rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))',
        paddingLeft: '0.75rem',
        paddingRight: '0.75rem',
      }}
      onPointerDown={() => {
        // Garante desbloqueio do AudioContext no primeiro toque (iOS/Android Safari/Chrome)
        if (beepEnabledRef.current) getOrCreateAudioContext();
      }}
    >
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[calc(100dvh-1rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto p-3 sm:p-5 space-y-2.5 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-slate-800 min-w-0">
            <Barcode className="w-5 h-5 text-blue-600 shrink-0" />
            <span className="truncate text-sm sm:text-base">{title}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {continuousScanning && displayedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-extrabold">
                {displayedCount} bipado{displayedCount > 1 ? 's' : ''}
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
              aria-label="Fechar leitor"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {cameraError ? (
          <div className="p-4 bg-amber-50 text-amber-800 rounded-xl text-sm flex items-center gap-2">
            <Camera className="w-4 h-4 shrink-0" />
            <span>{cameraError}</span>
          </div>
        ) : (
          <div className="relative rounded-xl overflow-hidden bg-black h-[min(40dvh,320px)] min-h-[190px] flex items-center justify-center">
            {useFallbackLib ? (
              <div id={`barcode-reader-${readerDomId}`} className="w-full max-h-full" />
            ) : (
              <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            )}

            {/* Moldura de foco ampliada + linha laser */}
            <div
              className={`pointer-events-none absolute inset-x-[7%] top-1/2 -translate-y-1/2 h-[min(126px,52%)] border-2 rounded-xl transition-colors duration-150 ${reticleColor}`}
            >
              <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-emerald-400/80 shadow-[0_0_8px_rgba(52,211,153,0.9)] animate-pulse" />
            </div>

            {/* Controles rápidos sobre a câmera (Lanterna + Zoom) */}
            <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
              {zoomLevels.length > 1 && (
                <div className="flex items-center gap-0.5 bg-slate-950/70 backdrop-blur-xs rounded-lg p-1 border border-white/15">
                  <ZoomIn className="w-3.5 h-3.5 text-slate-300 mx-1" />
                  {zoomLevels.map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => {
                        void applyZoom(z);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[11px] font-bold transition ${
                        currentZoom === z
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-white/90 hover:bg-white/15'
                      }`}
                    >
                      {z}x
                    </button>
                  ))}
                </div>
              )}
              {torchSupported && (
                <button
                  type="button"
                  onClick={() => {
                    void toggleTorch();
                  }}
                  className={`p-2 rounded-lg backdrop-blur-xs border transition ${
                    torchOn
                      ? 'bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-950/70 text-white border-white/15 hover:bg-slate-900'
                  }`}
                  title={torchOn ? 'Desligar lanterna' : 'Ligar lanterna'}
                  aria-label={torchOn ? 'Desligar lanterna' : 'Ligar lanterna'}
                >
                  {torchOn ? <Flashlight className="w-4 h-4" /> : <FlashlightOff className="w-4 h-4" />}
                </button>
              )}
            </div>

            <div className="pointer-events-none absolute bottom-2 left-0 right-0 text-center text-[11px] text-white/95 drop-shadow px-3">
              Centralize EAN-8, EAN-13, UPC ou GTIN-14 (caixa) dentro da moldura
            </div>
          </div>
        )}

        {/* Banner de feedback da última leitura (ideal no modo contínuo) */}
        {lastScan && (
          <div
            className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border ${
              lastScan.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {lastScan.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <div className="min-w-0 flex-1 truncate">
              {lastScan.label ? `${lastScan.label} (${lastScan.code})` : `Código lido: ${lastScan.code}`}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs sm:text-sm text-slate-700 font-medium select-none cursor-pointer">
            <input
              type="checkbox"
              checked={continuousScanning}
              onChange={(e) => toggleContinuous(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 accent-blue-600"
            />
            <span>Leitura contínua</span>
          </label>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleBeep}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                beepEnabled
                  ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {beepEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {beepEnabled ? 'Bip ativo' : 'Bip mudo'}
            </button>
            {continuousScanning && (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                Concluir{displayedCount > 0 ? ` (${displayedCount})` : ''}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <ScanLine className="w-3.5 h-3.5 shrink-0" />
          <span>Dica: em prateleiras escuras ative a lanterna; para códigos pequenos use o zoom 1.5x ou 2x.</span>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const code = normalizeProductGtin(manualEan);
            if (isValidProductGtin(code)) {
              setManualError('');
              let result: BarcodeScanFeedback | void;
              try {
                result = await onDetected(code);
              } catch {
                result = { ok: false, label: 'Erro ao buscar código' };
              }
              const isOk = result ? result.ok !== false : true;
              playScannerTone(isOk);
              setLastScan({ code, ok: isOk, label: result?.label });
              if (isOk) {
                setSessionCount((c) => c + 1);
                setManualEan('');
                if (!continuousScanning) onClose();
              }
            } else {
              setManualError('EAN/GTIN inválido (use 8, 12, 13 ou 14 dígitos válidos).');
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            inputMode="numeric"
            value={manualEan}
            onChange={(e) => {
              setManualEan(e.target.value);
              setManualError('');
            }}
            placeholder="Ou digite o EAN/GTIN (ex: 7892840819590)"
            className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            className="px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700"
          >
            Buscar
          </button>
        </form>
        {manualError && (
          <p className="text-xs text-red-600 font-medium" role="alert">
            {manualError}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
};
