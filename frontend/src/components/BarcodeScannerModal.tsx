import React, { useEffect, useId, useRef, useState } from 'react';
import { Barcode, Camera, X } from 'lucide-react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (ean: string) => void;
}

const SCAN_WIDTH_RATIO = 0.84;
const SCAN_HEIGHT_RATIO = 0.30;

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({ open, onClose, onDetected }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const nativeFrameRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);
  const [manualEan, setManualEan] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [useFallbackLib, setUseFallbackLib] = useState(false);
  const [continuousMode, setContinuousMode] = useState(false);
  const continuousModeRef = useRef(false);
  const readerDomId = useId().replace(/:/g, '_');

  useEffect(() => {
    onCloseRef.current = onClose;
    onDetectedRef.current = onDetected;
  }, [onClose, onDetected]);

  useEffect(() => {
    continuousModeRef.current = continuousMode;
  }, [continuousMode]);

  useEffect(() => {
    if (!open) return;

    setCameraError('');
    const hasNativeDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;
    setUseFallbackLib(!hasNativeDetector);

    let active = true;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let html5Scanner: Html5Qrcode | null = null;
    let scanning = false;
    let lastDetectedValue = '';
    let lastDetectedAt = 0;
    const handleDetection = (value: string) => {
      if (!active || !value) return;
      const now = Date.now();
      // Evita cadastrar repetidamente o mesmo produto enquanto ele permanece na câmera.
      if (value === lastDetectedValue && now - lastDetectedAt < 1400) return;
      lastDetectedValue = value;
      lastDetectedAt = now;
      onDetectedRef.current(value);
      if (!continuousModeRef.current) {
        active = false;
        onCloseRef.current();
      }
    };

    async function startNative() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        const video = videoRef.current;
        if (!video) throw new Error('Área de vídeo não encontrada.');

        video.srcObject = stream;
        await video.play();

        // @ts-ignore - BarcodeDetector é suportado em navegadores Chromium compatíveis.
        const detector = new window.BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e'],
        });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Não foi possível preparar a área de leitura.');

        const scanLoop = async () => {
          if (!active || !videoRef.current || !nativeFrameRef.current) return;

          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && !scanning) {
            scanning = true;
            try {
              const frame = nativeFrameRef.current.getBoundingClientRect();
              const videoWidth = video.videoWidth;
              const videoHeight = video.videoHeight;

              if (frame.width > 0 && frame.height > 0 && videoWidth > 0 && videoHeight > 0) {
                // Converte a área visível do retângulo para coordenadas reais do vídeo
                // considerando o object-fit: cover. Assim o detector nunca analisa as bordas.
                const scale = Math.max(frame.width / videoWidth, frame.height / videoHeight);
                const renderedWidth = videoWidth * scale;
                const renderedHeight = videoHeight * scale;
                const offsetX = (renderedWidth - frame.width) / 2;
                const offsetY = (renderedHeight - frame.height) / 2;

                const scanWidth = frame.width * SCAN_WIDTH_RATIO;
                const scanHeight = frame.height * SCAN_HEIGHT_RATIO;
                const displayX = (frame.width - scanWidth) / 2;
                const displayY = (frame.height - scanHeight) / 2;

                const sx = Math.max(0, (displayX + offsetX) / scale);
                const sy = Math.max(0, (displayY + offsetY) / scale);
                const sw = Math.min(videoWidth - sx, scanWidth / scale);
                const sh = Math.min(videoHeight - sy, scanHeight / scale);

                if (sw > 0 && sh > 0) {
                  canvas.width = Math.max(1, Math.round(sw));
                  canvas.height = Math.max(1, Math.round(sh));
                  context.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
                  const codes = await detector.detect(canvas);
                  const match = codes.find((code: { rawValue?: string }) => code.rawValue);
                  if (match?.rawValue && active) handleDetection(match.rawValue);
                }
              }
            } catch {
              // Ignora frames sem leitura e tenta novamente no próximo quadro.
            } finally {
              scanning = false;
            }
          }

          if (active) rafId = requestAnimationFrame(scanLoop);
        };

        rafId = requestAnimationFrame(scanLoop);
      } catch {
        if (active) setCameraError('Câmera indisponível neste dispositivo. Digite o código EAN abaixo.');
      }
    }

    async function startFallback() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Este navegador não permite acesso à câmera. Digite o código EAN abaixo.');
        return;
      }

      // Aguarda o elemento de vídeo do leitor existir no DOM.
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      if (!active) return;

      try {
        html5Scanner = new Html5Qrcode(`barcode-reader-${readerDomId}`, {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
          ],
        });

        await html5Scanner.start(
          { facingMode: 'environment' },
          {
            fps: 12,
            qrbox: (viewfinderWidth, viewfinderHeight) => ({
              width: Math.round(viewfinderWidth * SCAN_WIDTH_RATIO),
              height: Math.round(viewfinderHeight * SCAN_HEIGHT_RATIO),
            }),
            aspectRatio: 16 / 9,
            disableFlip: true,
          },
          (decodedText) => {
            if (!active || !decodedText) return;
            handleDetection(decodedText);
          },
          () => {
            // Falha de leitura em um frame é normal; continua tentando.
          }
        );
      } catch {
        if (active) setCameraError('Não foi possível iniciar a câmera. Verifique a permissão e tente novamente.');
      }
    }

    if (hasNativeDetector) void startNative();
    else void startFallback();

    return () => {
      active = false;
      if (rafId) cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((track) => track.stop());
      if (html5Scanner) {
        void html5Scanner.stop().catch(() => {}).finally(() => {
          try {
            html5Scanner?.clear();
          } catch {
            // Ignora limpeza após desmontagem.
          }
        });
      }
    };
  }, [open, readerDomId]);

  if (!open) return null;

  const scanGuide = (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" aria-hidden="true">
      <div
        className="relative rounded-lg border-2 border-white/90"
        style={{ width: `${SCAN_WIDTH_RATIO * 100}%`, height: `${SCAN_HEIGHT_RATIO * 100}%`, boxShadow: '0 0 0 999px rgba(0,0,0,.22)' }}
      >
        <div className="absolute inset-x-0 top-0 h-[3px] bg-green-400 shadow-[0_0_10px_2px_rgba(74,222,128,.85)]" style={{ animation: 'merch-scan-sweep 1.8s ease-in-out infinite alternate' }} />
        <span className="absolute -top-6 left-0 rounded bg-black/65 px-2 py-1 text-[10px] font-bold tracking-wide text-green-300">
          ÁREA DE LEITURA
        </span>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-4">
      <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-4 shadow-2xl sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            <Barcode className="h-5 w-5 text-blue-600" />
            <span>Leitor de Código de Barras (EAN)</span>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar leitor" className="rounded-lg p-1.5 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {cameraError ? (
          <div className="flex items-center gap-2 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
            <Camera className="h-4 w-4 shrink-0" />
            <span>{cameraError}</span>
          </div>
        ) : useFallbackLib ? (
          <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
            <div id={`barcode-reader-${readerDomId}`} className="h-full w-full" />
            {scanGuide}
          </div>
        ) : (
          <div ref={nativeFrameRef} className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
            <video
              ref={videoRef}
              className="absolute inset-0 h-full w-full object-cover"
              muted
              playsInline
              autoPlay
            />
            {scanGuide}
          </div>
        )}

        <style>{`@keyframes merch-scan-sweep { from { transform: translateY(0); } to { transform: translateY(calc(var(--scan-box-height, 100px) - 3px)); } }`}</style>
        <p className="text-center text-xs text-slate-500">
          Centralize o código dentro do retângulo. A linha verde percorre a área de leitura de cima para baixo e retorna.
        </p>
        <button
          type="button"
          aria-pressed={continuousMode}
          onClick={() => setContinuousMode((enabled) => !enabled)}
          className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-colors ${continuousMode ? 'bg-green-600 text-white hover:bg-green-700' : 'border border-green-600 bg-green-50 text-green-700 hover:bg-green-100'}`}
        >
          <span className={`h-2 w-2 rounded-full ${continuousMode ? 'animate-pulse bg-white' : 'bg-green-600'}`} />
          {continuousMode ? 'Leitura contínua ativada — tocar para parar' : 'Ativar leitura contínua'}
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const value = manualEan.trim();
            if (value) {
              onDetected(value);
              setManualEan('');
              onClose();
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            inputMode="numeric"
            value={manualEan}
            onChange={(e) => setManualEan(e.target.value.replace(/\D/g, ''))}
            placeholder="Ou digite o EAN"
            className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button type="submit" className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
            Buscar
          </button>
        </form>
      </div>
    </div>
  );
};
