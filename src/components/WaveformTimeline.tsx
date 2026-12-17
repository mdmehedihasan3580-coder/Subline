import React, { useEffect, useRef, useState } from "react";
import type { SubtitleCue } from "../types";
import { formatShortTime } from "../utils/srt";

interface WaveformTimelineProps {
  audioUrl: string;
  durationSec: number;
  currentTimeSec: number;
  cues: SubtitleCue[];
  activeCueId: string | null;
  selectedCueId: string | null;
  onSeek: (timeSec: number) => void;
  onSelectCue: (cueId: string) => void;
  onResizeCue?: (cueId: string, startMs: number, endMs: number) => void;
}

type DragMode =
  | { type: "seek" }
  | {
      type: "edge-start" | "edge-end";
      cueId: string;
      minMs: number;
      maxMs: number;
      origStartMs: number;
      origEndMs: number;
    };

export const WaveformTimeline: React.FC<WaveformTimelineProps> = ({
  audioUrl,
  durationSec,
  currentTimeSec,
  cues,
  activeCueId,
  selectedCueId,
  onSeek,
  onSelectCue,
  onResizeCue,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isDecoding, setIsDecoding] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);
  const [cursorMode, setCursorMode] = useState<"ew-resize" | "col-resize">(
    "ew-resize"
  );
  const [hoveredEdgeCueId, setHoveredEdgeCueId] = useState<string | null>(null);
  const dragModeRef = useRef<DragMode | null>(null);

  // Decode actual audio buffer to compute real RMS amplitude bars
  useEffect(() => {
    if (!audioUrl) {
      setPeaks([]);
      setIsDecoding(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    async function decodeWaveform() {
      setIsDecoding(true);
      try {
        const res = await fetch(audioUrl, { signal: controller.signal });
        const arrayBuffer = await res.arrayBuffer();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const audioCtx = new AudioCtx();
        const decoded = await audioCtx.decodeAudioData(arrayBuffer);
        const channelData = decoded.getChannelData(0);

        const barCount = 180;
        const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
        const computed: number[] = [];
        let maxPeak = 0.01;

        for (let i = 0; i < barCount; i++) {
          const start = i * blockSize;
          const end = Math.min(channelData.length, start + blockSize);
          let sumSq = 0;
          for (let j = start; j < end; j++) {
            sumSq += channelData[j] * channelData[j];
          }
          const rms = Math.sqrt(sumSq / Math.max(1, end - start));
          computed.push(rms);
          if (rms > maxPeak) maxPeak = rms;
        }

        const normalized = computed.map((v) => Math.max(0.04, v / maxPeak));
        await audioCtx.close();

        if (!cancelled) {
          setPeaks(normalized);
        }
      } catch {
        if (!cancelled) {
          setPeaks([]);
        }
      } finally {
        if (!cancelled) {
          setIsDecoding(false);
        }
      }
    }

    decodeWaveform();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [audioUrl]);

  // Draw waveform + cue regions + edge handles + playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth;
    const height = 104;

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const safeDuration = Math.max(durationSec, 0.1);
    const rulerHeight = 20;
    const waveTop = rulerHeight + 6;
    const waveHeight = height - waveTop - 10;
    const waveCenterY = waveTop + waveHeight / 2;

    // 1. Time ruler ticks
    ctx.fillStyle = "#FAFAFA";
    ctx.fillRect(0, 0, width, rulerHeight);
    ctx.strokeStyle = "#E5E7EB";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerHeight);
    ctx.lineTo(width, rulerHeight);
    ctx.stroke();

    const stepSec = safeDuration <= 35 ? 5 : safeDuration <= 90 ? 10 : 15;
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.fillStyle = "#64748B";
    for (let s = 0; s <= safeDuration; s += stepSec) {
      const x = (s / safeDuration) * width;
      ctx.beginPath();
      ctx.moveTo(x, rulerHeight - 5);
      ctx.lineTo(x, rulerHeight);
      ctx.strokeStyle = "#CBD5E1";
      ctx.stroke();
      if (x < width - 28) {
        ctx.fillText(formatShortTime(s).slice(0, 5), x + 4, 13);
      }
    }

    // 2. Subtitle cue regions + interactive edge handles
    cues.forEach((cue, idx) => {
      const x1 = (cue.startMs / 1000 / safeDuration) * width;
      const x2 = (cue.endMs / 1000 / safeDuration) * width;
      const segW = Math.max(2, x2 - x1);
      const isSelected = cue.id === selectedCueId;
      const isActive = cue.id === activeCueId;
      const isEdgeHover = cue.id === hoveredEdgeCueId;

      ctx.fillStyle = isActive
        ? "rgba(37, 99, 235, 0.14)"
        : isSelected
        ? "rgba(17, 24, 39, 0.07)"
        : "rgba(15, 23, 42, 0.03)";
      ctx.fillRect(x1, rulerHeight + 1, segW, height - rulerHeight - 1);

      ctx.fillStyle = isActive
        ? "#2563EB"
        : isSelected
        ? "#111827"
        : "#CBD5E1";
      ctx.fillRect(x1, rulerHeight + 1, segW, 2.5);

      // Subtle vertical edge handles when selected or edge-hovered
      if (isSelected || isEdgeHover) {
        ctx.fillStyle = isActive ? "#2563EB" : "#111827";
        ctx.fillRect(x1, rulerHeight + 1, 2, height - rulerHeight - 1);
        ctx.fillRect(x2 - 2, rulerHeight + 1, 2, height - rulerHeight - 1);
      }

      if (segW >= 22) {
        ctx.fillStyle = isActive ? "#1D4ED8" : isSelected ? "#111827" : "#64748B";
        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        ctx.fillText(String(idx + 1).padStart(2, "0"), x1 + 5, rulerHeight + 14);
      }
    });

    // 3. Amplitude waveform bars
    const progressRatio = Math.min(1, Math.max(0, currentTimeSec / safeDuration));
    if (peaks.length > 0) {
      const barGap = 1.5;
      const barWidth = Math.max(1.5, (width - barGap * peaks.length) / peaks.length);
      peaks.forEach((amp, i) => {
        const x = i * (barWidth + barGap);
        const barRatio = x / width;
        const barH = Math.max(3, amp * (waveHeight - 8));
        ctx.fillStyle = barRatio <= progressRatio ? "#2563EB" : "#94A3B8";
        ctx.beginPath();
        ctx.roundRect(x, waveCenterY - barH / 2, barWidth, barH, 1);
        ctx.fill();
      });
    } else {
      ctx.strokeStyle = "#CBD5E1";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, waveCenterY);
      ctx.lineTo(width, waveCenterY);
      ctx.stroke();
    }

    // 4. Hover guide line
    if (hoverTime !== null) {
      const hx = (hoverTime / safeDuration) * width;
      ctx.strokeStyle = "rgba(17, 24, 39, 0.25)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, rulerHeight);
      ctx.lineTo(hx, height);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 5. Active Playhead
    const playheadX = progressRatio * width;
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playheadX, 0);
    ctx.lineTo(playheadX, height);
    ctx.stroke();

    ctx.fillStyle = "#111827";
    ctx.beginPath();
    ctx.moveTo(playheadX - 5, 0);
    ctx.lineTo(playheadX + 5, 0);
    ctx.lineTo(playheadX, 7);
    ctx.closePath();
    ctx.fill();
  }, [
    peaks,
    durationSec,
    currentTimeSec,
    cues,
    activeCueId,
    selectedCueId,
    hoverTime,
    hoveredEdgeCueId,
  ]);

  useEffect(() => {
    const handleResize = () => {
      setPeaks((prev) => [...prev]);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const getClientGeometry = (clientX: number, clientY: number) => {
    const container = containerRef.current;
    if (!container || durationSec <= 0) {
      return { timeSec: 0, x: 0, y: 0, width: 1 };
    }
    const rect = container.getBoundingClientRect();
    const x = Math.min(rect.width, Math.max(0, clientX - rect.left));
    const y = clientY - rect.top;
    return {
      timeSec: (x / rect.width) * durationSec,
      x,
      y,
      width: rect.width,
    };
  };

  const findEdgeTarget = (x: number, y: number, width: number) => {
    if (!onResizeCue || y < 20 || durationSec <= 0) return null;
    const thresholdPx = 7;

    for (let i = 0; i < cues.length; i++) {
      const cue = cues[i];
      const x1 = (cue.startMs / 1000 / durationSec) * width;
      const x2 = (cue.endMs / 1000 / durationSec) * width;
      const prevEnd = i > 0 ? cues[i - 1].endMs : 0;
      const nextStart =
        i < cues.length - 1
          ? cues[i + 1].startMs
          : Math.round(durationSec * 1000);

      if (Math.abs(x - x1) <= thresholdPx) {
        return {
          type: "edge-start" as const,
          cueId: cue.id,
          minMs: prevEnd + 20,
          maxMs: cue.endMs - 200,
          origStartMs: cue.startMs,
          origEndMs: cue.endMs,
        };
      }
      if (Math.abs(x - x2) <= thresholdPx) {
        return {
          type: "edge-end" as const,
          cueId: cue.id,
          minMs: cue.startMs + 200,
          maxMs: nextStart - 20,
          origStartMs: cue.startMs,
          origEndMs: cue.endMs,
        };
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { timeSec, x, y, width } = getClientGeometry(e.clientX, e.clientY);

    const edge = findEdgeTarget(x, y, width);
    if (edge && onResizeCue) {
      dragModeRef.current = edge;
      onSelectCue(edge.cueId);
      return;
    }

    dragModeRef.current = { type: "seek" };
    onSeek(timeSec);

    const ms = timeSec * 1000;
    const hitCue = cues.find((c) => ms >= c.startMs && ms <= c.endMs);
    if (hitCue) {
      onSelectCue(hitCue.id);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const { timeSec, x, y, width } = getClientGeometry(e.clientX, e.clientY);
    setHoverTime(timeSec);
    setHoverX(Math.min(width - 54, Math.max(8, x - 24)));

    const drag = dragModeRef.current;
    if (!drag) {
      const edge = findEdgeTarget(x, y, width);
      if (edge) {
        setCursorMode("col-resize");
        setHoveredEdgeCueId(edge.cueId);
      } else {
        setCursorMode("ew-resize");
        setHoveredEdgeCueId(null);
      }
      return;
    }

    if (drag.type === "seek") {
      onSeek(timeSec);
      return;
    }

    if (onResizeCue) {
      const ms = Math.round(timeSec * 1000);
      if (drag.type === "edge-start") {
        const clamped = Math.max(drag.minMs, Math.min(drag.maxMs, ms));
        onResizeCue(drag.cueId, clamped, drag.origEndMs);
      } else {
        const clamped = Math.max(drag.minMs, Math.min(drag.maxMs, ms));
        onResizeCue(drag.cueId, drag.origStartMs, clamped);
      }
    }
  };

  const handlePointerUp = () => {
    dragModeRef.current = null;
  };

  return (
    <div className="relative select-none border-t border-b border-[#EAECEF] bg-white">
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragModeRef.current = null;
          setHoverTime(null);
          setHoveredEdgeCueId(null);
        }}
        style={{ cursor: cursorMode }}
        className="relative h-[104px] w-full"
        role="slider"
        aria-label="Audio waveform timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(durationSec * 10) / 10}
        aria-valuenow={Math.round(currentTimeSec * 10) / 10}
        tabIndex={0}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />

        {isDecoding && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-xs text-slate-500 font-medium">
            Loading waveform...
          </div>
        )}

        {hoverTime !== null && !isDecoding && (
          <div
            style={{ transform: `translateX(${hoverX}px)` }}
            className="pointer-events-none absolute top-1 left-0 rounded bg-[#111827] px-1.5 py-0.5 text-[10px] font-mono-code text-white shadow-sm"
          >
            {formatShortTime(hoverTime)}
          </div>
        )}
      </div>
    </div>
  );
};
