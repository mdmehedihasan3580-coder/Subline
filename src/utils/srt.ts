import type { QcIssue, SubtitleCue } from "../types";

export function formatSrtTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const millis = clamped % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")},${String(millis).padStart(3, "0")}`;
}

export function formatVttTime(ms: number): string {
  return formatSrtTime(ms).replace(",", ".");
}

function formatAssTime(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const hours = Math.floor(clamped / 3600000);
  const minutes = Math.floor((clamped % 3600000) / 60000);
  const seconds = Math.floor((clamped % 60000) / 1000);
  const centis = Math.floor((clamped % 1000) / 10);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
}

export function formatShortTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped % 1) * 10);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function parseSrtTime(input: string): number | null {
  const trimmed = input.trim().replace(".", ",");
  const match = trimmed.match(/^(\d{1,2}):(\d{2}):(\d{2}),(\d{1,3})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const millis = Number(match[4].padEnd(3, "0"));
  if (minutes >= 60 || seconds >= 60) return null;
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;
}

export interface ExportOptions {
  includeSpeakers?: boolean;
  bilingualEnabled?: boolean;
}

function buildCueDisplayText(cue: SubtitleCue, opts?: ExportOptions): string {
  const speakerPrefix =
    opts?.includeSpeakers && cue.speaker ? `${cue.speaker}: ` : "";
  const primary = `${speakerPrefix}${cue.text.trim()}`;
  if (opts?.bilingualEnabled && cue.secondaryText?.trim()) {
    return `${primary}\n${cue.secondaryText.trim()}`;
  }
  return primary;
}

export function cuesToSrt(cues: SubtitleCue[], opts?: ExportOptions): string {
  return (
    cues
      .map((cue, index) => {
        return `${index + 1}\n${formatSrtTime(cue.startMs)} --> ${formatSrtTime(cue.endMs)}\n${buildCueDisplayText(cue, opts)}`;
      })
      .join("\n\n") + "\n"
  );
}

export function cuesToVtt(cues: SubtitleCue[], opts?: ExportOptions): string {
  const body = cues
    .map((cue, index) => {
      return `${index + 1}\n${formatVttTime(cue.startMs)} --> ${formatVttTime(cue.endMs)}\n${buildCueDisplayText(cue, opts)}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export function cuesToAss(
  cues: SubtitleCue[],
  title = "Subline Subtitles",
  opts?: ExportOptions
): string {
  const header = `[Script Info]
Title: ${title}
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: None
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Hind Siliguri,54,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2.5,0.8,2,40,40,48,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const events = cues.map((cue) => {
    const start = formatAssTime(cue.startMs);
    const end = formatAssTime(cue.endMs);
    const speakerName = cue.speaker ? cue.speaker.replace(/,/g, "") : "";
    const text = buildCueDisplayText(cue, opts).replace(/\n/g, "\\N");
    return `Dialogue: 0,${start},${end},Default,${speakerName},0,0,0,,${text}`;
  });

  return `${header}\n${events.join("\n")}\n`;
}

export function cuesToTxt(cues: SubtitleCue[], opts?: ExportOptions): string {
  return (
    cues
      .map((cue) => buildCueDisplayText(cue, opts))
      .filter(Boolean)
      .join("\n") + "\n"
  );
}

export function cuesToJson(cues: SubtitleCue[], opts?: ExportOptions): string {
  return JSON.stringify(
    cues.map((cue, index) => ({
      index: index + 1,
      startTime: formatSrtTime(cue.startMs),
      endTime: formatSrtTime(cue.endMs),
      startMs: cue.startMs,
      endMs: cue.endMs,
      ...(cue.speaker ? { speaker: cue.speaker } : {}),
      text: cue.text.trim(),
      ...(opts?.bilingualEnabled && cue.secondaryText
        ? { secondaryText: cue.secondaryText.trim() }
        : {}),
    })),
    null,
    2
  );
}

export function parseRawSrt(raw: string): SubtitleCue[] {
  const blocks = raw
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n\s*\n/);

  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;

    const [startStr, endStr] = lines[timeLineIdx].split("-->").map((s) => s.trim());
    const startMs = parseSrtTime(startStr);
    const endMs = parseSrtTime(endStr);
    if (startMs === null || endMs === null) continue;

    const text = lines
      .slice(timeLineIdx + 1)
      .join("\n")
      .trim();
    if (!text) continue;

    cues.push({
      id: `cue-${Date.now()}-${cues.length + 1}`,
      startMs,
      endMs: Math.max(startMs + 200, endMs),
      text,
    });
  }
  return cues.sort((a, b) => a.startMs - b.startMs);
}

export function reflowCues(
  cues: SubtitleCue[],
  maxWordsPerLine: number | null,
  maxLinesPerCue: 1 | 2
): SubtitleCue[] {
  if (!maxWordsPerLine || maxWordsPerLine <= 0) {
    return cues;
  }

  const maxWordsPerCue = maxWordsPerLine * maxLinesPerCue;
  const result: SubtitleCue[] = [];

  for (const cue of cues) {
    const words = cue.text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    if (words.length === 0) continue;

    if (words.length <= maxWordsPerCue) {
      const lines: string[] = [];
      for (let i = 0; i < words.length; i += maxWordsPerLine) {
        lines.push(words.slice(i, i + maxWordsPerLine).join(" "));
      }
      result.push({
        ...cue,
        text: lines.slice(0, maxLinesPerCue).join("\n"),
      });
      continue;
    }

    const chunks: string[][] = [];
    for (let i = 0; i < words.length; i += maxWordsPerCue) {
      chunks.push(words.slice(i, i + maxWordsPerCue));
    }

    const totalChars = chunks.reduce(
      (sum, ch) => sum + ch.join(" ").length,
      0
    );
    const spanMs = Math.max(300, cue.endMs - cue.startMs);
    let cursorMs = cue.startMs;

    chunks.forEach((chunkWords, idx) => {
      const isLast = idx === chunks.length - 1;
      const weight =
        totalChars > 0 ? chunkWords.join(" ").length / totalChars : 1 / chunks.length;
      const chunkDuration = isLast
        ? cue.endMs - cursorMs
        : Math.max(250, Math.round(spanMs * weight));
      const chunkEnd = isLast
        ? cue.endMs
        : Math.min(cue.endMs - 20, cursorMs + chunkDuration);

      const lines: string[] = [];
      for (let i = 0; i < chunkWords.length; i += maxWordsPerLine) {
        lines.push(chunkWords.slice(i, i + maxWordsPerLine).join(" "));
      }

      result.push({
        ...cue,
        id: `${cue.id}-p${idx + 1}`,
        startMs: cursorMs,
        endMs: Math.max(cursorMs + 200, chunkEnd),
        text: lines.slice(0, maxLinesPerCue).join("\n"),
      });

      cursorMs = Math.min(cue.endMs - 200, chunkEnd + 10);
    });
  }

  return result;
}

export function computeCps(cue: SubtitleCue): number {
  const durationSec = Math.max(0.2, (cue.endMs - cue.startMs) / 1000);
  const chars = cue.text.replace(/\s+/g, "").length;
  return Number((chars / durationSec).toFixed(1));
}

export function analyzeSubtitleQc(cues: SubtitleCue[]): QcIssue[] {
  const issues: QcIssue[] = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const durMs = cue.endMs - cue.startMs;
    const cps = computeCps(cue);

    if (i < cues.length - 1 && cue.endMs > cues[i + 1].startMs) {
      issues.push({
        cueId: cue.id,
        cueIndex: i,
        kind: "overlap",
        message: `Cue ${i + 1} overlaps cue ${i + 2}`,
      });
    }
    if (durMs < 550) {
      issues.push({
        cueId: cue.id,
        cueIndex: i,
        kind: "short_duration",
        message: `Cue ${i + 1} too short (${(durMs / 1000).toFixed(2)}s)`,
      });
    } else if (durMs > 7000) {
      issues.push({
        cueId: cue.id,
        cueIndex: i,
        kind: "long_duration",
        message: `Cue ${i + 1} too long (${(durMs / 1000).toFixed(1)}s)`,
      });
    }
    if (cps > 22) {
      issues.push({
        cueId: cue.id,
        cueIndex: i,
        kind: "fast_cps",
        message: `Cue ${i + 1} fast reading speed (${cps} cps)`,
      });
    }
    const maxLineLen = Math.max(
      ...cue.text.split("\n").map((line) => line.trim().length),
      0
    );
    if (maxLineLen > 48) {
      issues.push({
        cueId: cue.id,
        cueIndex: i,
        kind: "long_line",
        message: `Cue ${i + 1} line exceeds 48 chars (${maxLineLen})`,
      });
    }
  }
  return issues;
}

export function autoFixSubtitleQc(
  cues: SubtitleCue[],
  durationSec: number
): SubtitleCue[] {
  const maxMs = Math.max(1000, Math.round(durationSec * 1000));
  const sorted = [...cues]
    .sort((a, b) => a.startMs - b.startMs)
    .map((c) => ({ ...c }));

  for (let i = 0; i < sorted.length; i++) {
    const cue = sorted[i];
    if (cue.endMs - cue.startMs < 600) {
      const nextLimit = i < sorted.length - 1 ? sorted[i + 1].startMs - 20 : maxMs;
      cue.endMs = Math.min(nextLimit, cue.startMs + 700);
      if (cue.endMs <= cue.startMs + 200) {
        cue.endMs = cue.startMs + 250;
      }
    }
    if (i < sorted.length - 1 && cue.endMs > sorted[i + 1].startMs) {
      cue.endMs = Math.max(cue.startMs + 200, sorted[i + 1].startMs - 20);
    }
  }

  return sorted;
}

export function downloadTextFile(
  content: string,
  filename: string,
  mime = "text/plain;charset=utf-8"
) {
  const blob = new Blob(["\uFEFF" + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
