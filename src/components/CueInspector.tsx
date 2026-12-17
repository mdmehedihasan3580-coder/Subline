import React, { useEffect, useState } from "react";
import {
  Play,
  Scissors,
  Merge,
  Minus,
  Plus,
  Crosshair,
} from "lucide-react";
import type { SubtitleCue } from "../types";
import { computeCps, formatSrtTime, parseSrtTime } from "../utils/srt";

interface CueInspectorProps {
  cue: SubtitleCue | null;
  cueIndex: number;
  totalCues: number;
  currentTimeSec: number;
  durationSec: number;
  onUpdateCue: (id: string, patch: Partial<SubtitleCue>) => void;
  onPlayCue: (cue: SubtitleCue) => void;
  onSplitCue: (id: string) => void;
  onMergeNext: (id: string) => void;
}

export const CueInspector: React.FC<CueInspectorProps> = ({
  cue,
  cueIndex,
  totalCues,
  currentTimeSec,
  durationSec,
  onUpdateCue,
  onPlayCue,
  onSplitCue,
  onMergeNext,
}) => {
  const [startDraft, setStartDraft] = useState("");
  const [endDraft, setEndDraft] = useState("");
  const [timeError, setTimeError] = useState<string | null>(null);

  useEffect(() => {
    if (cue) {
      setStartDraft(formatSrtTime(cue.startMs));
      setEndDraft(formatSrtTime(cue.endMs));
      setTimeError(null);
    }
  }, [cue?.id, cue?.startMs, cue?.endMs]);

  if (!cue) {
    return (
      <section className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
        <h2 className="text-sm font-semibold text-[#111827]">Cue Timing</h2>
        <p className="mt-1.5 text-xs text-slate-500">
          Select a cue to edit timestamps.
        </p>
      </section>
    );
  }

  const maxMs = Math.max(durationSec * 1000, cue.endMs);
  const durationDisplay = ((cue.endMs - cue.startMs) / 1000).toFixed(2);
  const charCount = cue.text.trim().length;
  const cps = computeCps(cue);

  const paceLabel =
    cps <= 17
      ? { text: "Optimal", color: "text-[#16A34A]" }
      : cps <= 22
      ? { text: "Moderate", color: "text-[#D97706]" }
      : { text: "Fast", color: "text-[#DC2626]" };

  const commitStart = () => {
    const parsed = parseSrtTime(startDraft);
    if (parsed === null) {
      setTimeError("Format: HH:MM:SS,mmm");
      setStartDraft(formatSrtTime(cue.startMs));
      return;
    }
    const clamped = Math.max(0, Math.min(parsed, cue.endMs - 150));
    setTimeError(null);
    onUpdateCue(cue.id, { startMs: clamped });
  };

  const commitEnd = () => {
    const parsed = parseSrtTime(endDraft);
    if (parsed === null) {
      setTimeError("Format: HH:MM:SS,mmm");
      setEndDraft(formatSrtTime(cue.endMs));
      return;
    }
    const clamped = Math.min(
      Math.max(parsed, cue.startMs + 150),
      Math.round(maxMs)
    );
    setTimeError(null);
    onUpdateCue(cue.id, { endMs: clamped });
  };

  const nudgeStart = (deltaMs: number) => {
    const next = Math.max(0, Math.min(cue.startMs + deltaMs, cue.endMs - 150));
    onUpdateCue(cue.id, { startMs: next });
  };

  const nudgeEnd = (deltaMs: number) => {
    const next = Math.min(
      Math.max(cue.endMs + deltaMs, cue.startMs + 150),
      Math.round(maxMs)
    );
    onUpdateCue(cue.id, { endMs: next });
  };

  const snapStartToPlayhead = () => {
    const ms = Math.round(currentTimeSec * 1000);
    if (ms < cue.endMs - 150) {
      onUpdateCue(cue.id, { startMs: ms });
    }
  };

  const snapEndToPlayhead = () => {
    const ms = Math.round(currentTimeSec * 1000);
    if (ms > cue.startMs + 150) {
      onUpdateCue(cue.id, { endMs: ms });
    }
  };

  return (
    <section className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827]">
            Cue {String(cueIndex + 1).padStart(2, "0")} Timing
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 font-mono-code">
            {durationDisplay}s · {charCount} chars · {cps} cps
          </p>
        </div>
        <button
          type="button"
          onClick={() => onPlayCue(cue)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          Preview cue
        </button>
      </div>

      <div className="mt-4 space-y-3">
        {/* Start timecode */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="cue-start-input"
              className="text-xs font-medium text-slate-600"
            >
              Start
            </label>
            <button
              type="button"
              onClick={snapStartToPlayhead}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:text-slate-600 transition-colors cursor-pointer"
              title="Set start time to current playhead"
            >
              <Crosshair className="w-3 h-3" />
              Set to playhead
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => nudgeStart(-100)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 hover:text-[#111827] transition-colors shrink-0 cursor-pointer"
              aria-label="Nudge start earlier by 100ms"
              title="-100ms"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              id="cue-start-input"
              type="text"
              value={startDraft}
              onChange={(e) => setStartDraft(e.target.value)}
              onBlur={commitStart}
              onKeyDown={(e) => e.key === "Enter" && commitStart()}
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs font-mono-code text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => nudgeStart(100)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 hover:text-[#111827] transition-colors shrink-0 cursor-pointer"
              aria-label="Nudge start later by 100ms"
              title="+100ms"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* End timecode */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="cue-end-input"
              className="text-xs font-medium text-slate-600"
            >
              End
            </label>
            <button
              type="button"
              onClick={snapEndToPlayhead}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:text-slate-600 transition-colors cursor-pointer"
              title="Set end time to current playhead"
            >
              <Crosshair className="w-3 h-3" />
              Set to playhead
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => nudgeEnd(-100)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 hover:text-[#111827] transition-colors shrink-0 cursor-pointer"
              aria-label="Nudge end earlier by 100ms"
              title="-100ms"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              id="cue-end-input"
              type="text"
              value={endDraft}
              onChange={(e) => setEndDraft(e.target.value)}
              onBlur={commitEnd}
              onKeyDown={(e) => e.key === "Enter" && commitEnd()}
              className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs font-mono-code text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => nudgeEnd(100)}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 hover:text-[#111827] transition-colors shrink-0 cursor-pointer"
              aria-label="Nudge end later by 100ms"
              title="+100ms"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {timeError && (
          <p className="text-xs text-[#DC2626] font-medium">{timeError}</p>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-[#F3F4F6] text-xs">
          <span className="text-slate-500">Reading speed</span>
          <span className={`font-medium ${paceLabel.color}`}>
            {paceLabel.text}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => onSplitCue(cue.id)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#111827] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Scissors className="w-3.5 h-3.5" />
            Split cue
          </button>
          <button
            type="button"
            onClick={() => onMergeNext(cue.id)}
            disabled={cueIndex >= totalCues - 1}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#111827] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap cursor-pointer"
          >
            <Merge className="w-3.5 h-3.5" />
            Merge next
          </button>
        </div>
      </div>
    </section>
  );
};
