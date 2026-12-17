export interface SubtitleCue {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  secondaryText?: string;
  speaker?: string;
}

export type PacingPreset = "balanced" | "snappy" | "standard";
export type ScriptStyle = "bengali" | "mixed" | "english" | "banglish";
export type ExportFormat = "srt" | "vtt" | "ass" | "txt" | "json";

export interface AudioProject {
  id: string;
  title: string;
  fileName: string;
  audioUrl: string;
  mediaType: "audio" | "video";
  durationSec: number;
  isDefaultClip: boolean;
  createdAtLabel: string;
  wordsPerLine: number | null;
  linesPerCue: 1 | 2;
  cues: SubtitleCue[];
  pacing: PacingPreset;
  scriptStyle: ScriptStyle;
  bilingualEnabled?: boolean;
  bilingualLang?: string;
  includeSpeakers?: boolean;
  sampleRate?: number;
  fileSizeBytes?: number;
}

export interface QcIssue {
  cueId: string;
  cueIndex: number;
  kind: "overlap" | "fast_cps" | "short_duration" | "long_duration" | "long_line";
  message: string;
}
