import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { Button, ErrorText } from '../ui';

/**
 * Captures a candidate photo from the desk camera. The image is downscaled to 640px and
 * re-encoded as JPEG in the browser (canvas output carries no EXIF/GPS), then uploaded.
 */
export function CameraCapture({ onUploaded }: { onUploaded: (mediaId: string | null) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [state, setState] = useState<'idle' | 'live' | 'uploading' | 'done'>('idle');
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => stop, []);

  const start = async () => {
    setError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera is not available in this browser (HTTPS is required).');
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, facingMode: 'user' }, audio: false });
      setState('live');
      requestAnimationFrame(() => {
        if (video.current) {
          video.current.srcObject = stream.current;
          void video.current.play();
        }
      });
    } catch (e) {
      setError(e instanceof DOMException && e.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in the browser, or skip the photo with a reason.' : errorMessage(e));
    }
  };

  const capture = async () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, 640 / v.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob) return;
    stop();
    setPreview(URL.createObjectURL(blob));
    setState('uploading');
    try {
      const res = await api.upload<{ id: string }>('/media/photos', blob);
      onUploaded(res.id);
      setState('done');
    } catch (e) {
      setError(errorMessage(e));
      setState('idle');
      setPreview(null);
    }
  };

  const retake = () => {
    onUploaded(null);
    setPreview(null);
    void start();
  };

  return (
    <div className="space-y-2">
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-slate-900">
        {state === 'live' && <video ref={video} playsInline muted className="h-full w-full scale-x-[-1] object-cover" />}
        {preview && <img src={preview} alt="Captured" className="h-full w-full object-cover" />}
        {state === 'idle' && !preview && <div className="grid h-full place-items-center text-sm text-slate-300">Camera off</div>}
        {state === 'uploading' && <div className="absolute inset-x-0 bottom-0 bg-black/50 p-2 text-center text-xs text-white">Uploading…</div>}
      </div>
      <div className="flex gap-2">
        {state === 'idle' && <Button type="button" onClick={start}>📷 Start camera</Button>}
        {state === 'live' && <Button type="button" onClick={capture}>Capture</Button>}
        {state === 'done' && (
          <Button type="button" variant="secondary" onClick={retake}>
            Retake
          </Button>
        )}
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export const Photo = ({ mediaId, name, size = 48 }: { mediaId: string | null | undefined; name: string; size?: number }) =>
  mediaId ? (
    <img src={api.url(`/media/photos/${mediaId}`)} alt={name} width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} loading="lazy" />
  ) : (
    <div className="grid shrink-0 place-items-center rounded-full bg-slate-200 font-semibold text-slate-600" style={{ width: size, height: size, fontSize: size / 2.6 }}>
      {name
        .split(' ')
        .map((p) => p[0])
        .slice(0, 2)
        .join('')
        .toUpperCase()}
    </div>
  );
