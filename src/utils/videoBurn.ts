import type { SubtitleCue } from "../types";

export interface BurnVideoOptions {
  videoUrl: string;
  cues: SubtitleCue[];
  captionStyle: "clean" | "outline" | "boxed";
  bilingualEnabled?: boolean;
  includeSpeakers?: boolean;
  fileName: string;
  onProgress: (percent: number) => void;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${current} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

export async function exportBurnedInVideo({
  videoUrl,
  cues,
  captionStyle,
  bilingualEnabled,
  includeSpeakers,
  fileName,
  onProgress,
}: BurnVideoOptions): Promise<void> {
  const video = document.createElement("video");
  video.src = videoUrl;
  video.crossOrigin = "anonymous";
  video.playsInline = true;

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not load video for export."));
  });

  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas rendering unavailable.");

  const canvasStream = canvas.captureStream(30);

  // Capture audio track if available
  const videoWithCapture = video as HTMLVideoElement & {
    captureStream?: () => MediaStream;
    mozCaptureStream?: () => MediaStream;
  };
  let audioCtx: AudioContext | null = null;
  let combinedStream = canvasStream;

  try {
    const mediaStream =
      videoWithCapture.captureStream?.() ??
      videoWithCapture.mozCaptureStream?.();
    if (mediaStream && mediaStream.getAudioTracks().length > 0) {
      combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...mediaStream.getAudioTracks(),
      ]);
    } else {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaElementSource(video);
      const dest = audioCtx.createMediaStreamDestination();
      source.connect(dest);
      source.connect(audioCtx.destination);
      combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);
    }
  } catch {
    combinedStream = canvasStream;
  }

  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
    ? "video/webm;codecs=vp9,opus"
    : MediaRecorder.isTypeSupported("video/webm")
    ? "video/webm"
    : "";

  const recorder = mimeType
    ? new MediaRecorder(combinedStream, { mimeType, videoBitsPerSecond: 4_000_000 })
    : new MediaRecorder(combinedStream);

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const recordingFinished = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || "video/webm" }));
    };
  });

  video.currentTime = 0;
  recorder.start(250);
  await video.play();

  const duration = Math.max(0.1, video.duration || 1);
  let rafId = 0;

  const drawFrame = () => {
    ctx.drawImage(video, 0, 0, width, height);

    const ms = video.currentTime * 1000;
    const activeCue = cues.find((c) => ms >= c.startMs && ms <= c.endMs);

    if (activeCue) {
      const prefix =
        includeSpeakers && activeCue.speaker ? `${activeCue.speaker}: ` : "";
      const primary = `${prefix}${activeCue.text.trim()}`;
      const fullText =
        bilingualEnabled && activeCue.secondaryText?.trim()
          ? `${primary}\n${activeCue.secondaryText.trim()}`
          : primary;

      const fontSize = Math.max(24, Math.round(height * 0.045));
      ctx.font = `600 ${fontSize}px "Hind Siliguri", "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const lines = wrapLines(ctx, fullText, width * 0.84);
      const lineHeight = fontSize * 1.32;
      const totalH = lines.length * lineHeight;
      const baseY = height - Math.max(40, height * 0.08) - totalH + lineHeight / 2;

      if (captionStyle === "boxed") {
        const maxLineW = Math.max(
          ...lines.map((l) => ctx.measureText(l).width),
          0
        );
        const padX = fontSize * 0.65;
        const padY = fontSize * 0.35;
        ctx.fillStyle = "rgba(0, 0, 0, 0.78)";
        ctx.beginPath();
        ctx.roundRect(
          width / 2 - maxLineW / 2 - padX,
          baseY - lineHeight / 2 - padY,
          maxLineW + padX * 2,
          totalH + padY * 2,
          10
        );
        ctx.fill();
      }

      lines.forEach((line, idx) => {
        const y = baseY + idx * lineHeight;
        if (captionStyle === "outline") {
          ctx.lineWidth = Math.max(3, fontSize * 0.14);
          ctx.strokeStyle = "rgba(0, 0, 0, 0.92)";
          ctx.strokeText(line, width / 2, y);
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(line, width / 2, y);
      });
    }

    onProgress(Math.min(99, Math.round((video.currentTime / duration) * 100)));

    if (!video.ended && !video.paused) {
      rafId = requestAnimationFrame(drawFrame);
    }
  };

  rafId = requestAnimationFrame(drawFrame);

  await new Promise<void>((resolve) => {
    video.onended = () => resolve();
  });

  cancelAnimationFrame(rafId);
  recorder.stop();
  const blob = await recordingFinished;

  if (audioCtx) {
    await audioCtx.close().catch(() => undefined);
  }

  onProgress(100);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${fileName.replace(/\.[^/.]+$/, "")}_subtitled.webm`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
