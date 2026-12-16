import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Barcode, Camera, X, ScanLine } from 'lucide-react';
import { isValidProductGtin } from '../services/productCatalogCache';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (ean: string) => void;
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({ open, onClose, onDetected }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);
  const [manualEan, setManualEan] = useState('');
  const [beepEnabled, setBeepEnabled] = useState(false);
  const [continuousScanning, setContinuousScanning] = useState(false);
  const continuousScanningRef = useRef(false);
  const [cameraError, setCameraError] = useState('');
  const [manualError, setManualError] = useState('');
  const [useFallbackLib, setUseFallbackLib] = useState(false);
  const readerDomId = useId().replace(/:/g, '_');

  const playBeep = () => {
    const context = audioContextRef.current;
    if (!context || context.state !== 'running') return;
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const startAt = context.currentTime;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(880, startAt);
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.2, startAt + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.2);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + 0.21);
    } catch {
      // O som não pode interromper a leitura do código.
    }
  };

  const activateBeep = async () => {
    try {
      let context = audioContextRef.current;
      if (!context || context.state === 'closed') {
        context = new window.AudioContext();
        audioContextRef.current = context;
      }
      await context.resume();
      if (context.state === 'running') {
        setBeepEnabled(true);
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        const startAt = context.currentTime;
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.2, startAt + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.2);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(startAt);
        oscillator.stop(startAt + 0.21);
      }
    } catch {
      setBeepEnabled(false);
    }
  };

  useEffect(() => {
    onCloseRef.current = onClose;
    onDetectedRef.current = onDetected;
  }, [onClose, onDetected]);

  useEffect(() => {
    if (!open) return;

    setCameraError('');
    setBeepEnabled(false);
    setContinuousScanning(false);
    continuousScanningRef.current = false;
    const hasNativeDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;
    setUseFallbackLib(!hasNativeDetector);

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let html5Scanner: Html5Qrcode | null = null;
    let lastEmittedCode = '';
    let missedFrames = 0;
    const registerMiss = () => {
      missedFrames += 1;
      if (missedFrames >= 6) lastEmittedCode = '';
    };
    const emitDetected = (code: string) => {
      playBeep();
      onDetectedRef.current(code);
      if (!continuousScanningRef.current) onCloseRef.current();
    };

    async function startNative() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30, max: 30 } } });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        // Usa apenas formatos de produto com GTIN e valida o dígito verificador.
        // @ts-ignore - BarcodeDetector API disponível em Chromium
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const formats = ['ean_13', 'ean_8', 'upc_a'].filter((format) => supported.includes(format));
        if (!formats.length) throw new Error('Formatos EAN não suportados');
        // @ts-ignore - BarcodeDetector API disponível em Chromium
        const detector = new window.BarcodeDetector({ formats });
        let lastCode = '';
        let stableFrames = 0;
        // Recorta exatamente a moldura visível, considerando o object-fit: cover.
        const scanCanvas = document.createElement('canvas');
        const scanContext = scanCanvas.getContext('2d');
        const scanLoop = async () => {
          if (!active || !videoRef.current) return;
          try {
            const video = videoRef.current;
            const bounds = video.getBoundingClientRect();
            const scale = Math.max(bounds.width / video.videoWidth, bounds.height / video.videoHeight);
            const renderedWidth = video.videoWidth * scale;
            const renderedHeight = video.videoHeight * scale;
            const offsetX = (bounds.width - renderedWidth) / 2;
            const offsetY = (bounds.height - renderedHeight) / 2;
            const focusWidth = bounds.width * 0.84;
            const focusHeight = 80;
            const focusLeft = (bounds.width - focusWidth) / 2;
            const focusTop = (bounds.height - focusHeight) / 2;
            const sx = Math.max(0, (focusLeft - offsetX) / scale);
            const sy = Math.max(0, (focusTop - offsetY) / scale);
            const sw = Math.min(video.videoWidth - sx, focusWidth / scale);
            const sh = Math.min(video.videoHeight - sy, focusHeight / scale);
            if (!scanContext || sw <= 0 || sh <= 0) throw new Error('Área de foco indisponível');
            scanCanvas.width = Math.round(sw);
            scanCanvas.height = Math.round(sh);
            scanContext.drawImage(video, sx, sy, sw, sh, 0, 0, scanCanvas.width, scanCanvas.height);
            const codes = await detector.detect(scanCanvas);
            const raw = codes[0]?.rawValue || '';
            const code = raw.replace(/\D/g, '');
            if (isValidProductGtin(code)) {
              missedFrames = 0;
              stableFrames = code === lastCode ? stableFrames + 1 : 1;
              lastCode = code;
              if (stableFrames >= 2 && code !== lastEmittedCode) {
                lastEmittedCode = code;
                emitDetected(code);
                stableFrames = 0;
              }
            } else {
              registerMiss();
              lastCode = '';
              stableFrames = 0;
            }
          } catch {
            // ignore frame errors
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
      // Aguarda o div do leitor montar no DOM
      await new Promise((r) => setTimeout(r, 80));
      if (!active) return;
      const el = document.getElementById(`barcode-reader-${readerDomId}`);
      if (!el) return;

      try {
        html5Scanner = new Html5Qrcode(`barcode-reader-${readerDomId}`, {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
          ],
        });
        await html5Scanner.start(
          { facingMode: 'environment' },
          { fps: 15, aspectRatio: 1.7777778, disableFlip: true, videoConstraints: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, qrbox: (viewfinderWidth) => ({ width: Math.floor(viewfinderWidth * 0.84), height: 80 }) },
          (decodedText) => {
            if (!active || !decodedText) return;
            const code = decodedText.replace(/\D/g, '');
            if (!isValidProductGtin(code)) {
              registerMiss();
              return;
            }
            missedFrames = 0;
            if (code !== lastEmittedCode) {
              lastEmittedCode = code;
              emitDetected(code);
            }
          },
          () => {
            registerMiss();
          }
        );
      } catch {
        if (active) setCameraError('Câmera indisponível neste navegador. Digite o código EAN abaixo.');
      }
    }

    if (hasNativeDetector) {
      void startNative().catch(() => {
        if (active) {
          setUseFallbackLib(true);
          void startFallback();
        }
      });
    } else void startFallback();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        const contextToClose = audioContextRef.current;
        audioContextRef.current = null;
        // Dá tempo para o último bip terminar antes de encerrar o contexto.
        window.setTimeout(() => {
          if (contextToClose.state !== 'closed') {
            void contextToClose.close().catch(() => {});
          }
        }, 300);
      }
      if (html5Scanner) {
        html5Scanner
          .stop()
          .catch(() => {})
          .finally(() => {
            try {
              html5Scanner?.clear();
            } catch {
              // ignore
            }
          });
      }
    };
  }, [open, readerDomId]);

  if (!open) return null;

  return createPortal((
    <div className="fixed inset-0 z-[100] bg-slate-950/90 flex items-center justify-center overflow-hidden" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))', paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom))', paddingLeft: '0.75rem', paddingRight: '0.75rem' }}>
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[calc(100dvh-1rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-hidden p-3 sm:p-5 space-y-2 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            <Barcode className="w-5 h-5 text-blue-600" />
            <span>Leitor de Código de Barras (EAN)</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        {cameraError ? (
          <div className="p-4 bg-amber-50 text-amber-800 rounded-xl text-sm flex items-center gap-2">
            <Camera className="w-4 h-4 shrink-0" />
            <span>{cameraError}</span>
          </div>
        ) : useFallbackLib ? (
          <div className="rounded-xl overflow-hidden bg-black h-[min(34dvh,280px)] min-h-[160px] aspect-video flex items-center justify-center relative">
            <div id={`barcode-reader-${readerDomId}`} className="w-full max-h-full" />
            <div className="pointer-events-none absolute inset-x-[8%] top-1/2 -translate-y-1/2 h-20 border-2 border-emerald-400/90 rounded-lg shadow-[0_0_0_999px_rgba(0,0,0,0.18)]" />
          </div>
        ) : (
          <div className="relative rounded-xl overflow-hidden bg-black h-[min(38dvh,320px)] min-h-[180px]">
            <video ref={videoRef} className="w-full h-full object-cover" muted playsInline />
            <div className="absolute inset-x-[8%] top-1/2 -translate-y-1/2 h-20 border-2 border-emerald-400/90 rounded-lg shadow-[0_0_0_999px_rgba(0,0,0,0.18)]" />
            <div className="absolute bottom-2 left-0 right-0 text-center text-xs text-white drop-shadow">Centralize o código dentro da moldura</div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-500"><ScanLine className="w-4 h-4 shrink-0" /> Leia o código de barras inteiro, com boa iluminação e sem inclinar a embalagem.</div>
          <button
            type="button"
            onClick={() => { void activateBeep(); }}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold ${beepEnabled ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}
          >
            {beepEnabled ? 'Bip ativado' : 'Ativar / testar bip'}
          </button>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-700 select-none">
          <input
            type="checkbox"
            checked={continuousScanning}
            onChange={(e) => {
              continuousScanningRef.current = e.target.checked;
              setContinuousScanning(e.target.checked);
            }}
            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>Manter câmera aberta para leitura contínua</span>
        </label>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const code = manualEan.replace(/\D/g, '');
            if (isValidProductGtin(code)) {
              onDetected(code);
              setManualEan('');
              onClose();
            } else {
              setManualError('EAN inválido. Confira os dígitos e tente novamente.');
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={manualEan}
            onChange={(e) => { setManualEan(e.target.value); setManualError(''); }}
            placeholder="Ou digite o EAN (ex: 7891000100101)"
            className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-semibold hover:bg-blue-700">
            Buscar
          </button>
        </form>
        {manualError && <p className="text-xs text-red-600" role="alert">{manualError}</p>}
      </div>
    </div>
  ), document.body);
};
