import { useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';

export function BillCamera({ onCapture, onClose }: { onCapture: (file: File) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    let stream: MediaStream | undefined;
    async function openCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost. You can still upload a bill photo.');
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
        });
        if (cancelled || !videoRef.current) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      } catch (failure) {
        stream?.getTracks().forEach(track => track.stop());
        if (!cancelled) setError(failure instanceof DOMException
          ? 'Camera could not open. Check browser camera permission, or upload a bill photo.'
          : failure instanceof Error ? failure.message : 'Camera could not open.');
      }
    }
    void openCamera();
    return () => {
      cancelled = true;
      active.current = false;
      stream?.getTracks().forEach(track => track.stop());
    };
  }, []);

  function capture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || capturing) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) { setError('Could not capture the frame. Upload a bill photo instead.'); return; }
    setCapturing(true);
    context.drawImage(video, 0, 0);
    canvas.toBlob(blob => {
      if (!active.current) return;
      if (blob) onCapture(new File([blob], 'scanned-bill.jpg', { type: 'image/jpeg' }));
      else { setCapturing(false); setError('Could not save the frame. Try again or upload a bill photo.'); }
    }, 'image/jpeg', .94);
  }

  return (
    <section className="space-y-3 rounded-xl border border-border p-3" aria-label="Bill camera">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Scan with camera</h3>
        <button type="button" className="min-h-11 px-2 text-sm underline" onClick={onClose}>Close camera</button>
      </div>
      {error ? <p role="alert" className="text-sm text-foreground">{error}</p> : <>
        <div className="relative flex justify-center overflow-hidden rounded-lg bg-black">
          <video ref={videoRef} muted playsInline autoPlay onCanPlay={() => setReady(true)}
            aria-label="Live bill view" className="max-h-[52dvh] w-full object-contain" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-[8%] rounded-lg border-2 border-white/85" />
        </div>
        <p className="text-xs text-muted-foreground">Fit all four corners in the frame. Hold steady and avoid shadows over the writing.</p>
        <button type="button" disabled={!ready || capturing} onClick={capture}
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          <Camera size={17} aria-hidden="true" /> {capturing ? 'Capturing…' : 'Capture and scan'}
        </button>
      </>}
    </section>
  );
}
