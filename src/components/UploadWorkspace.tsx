import React, { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  Upload,
  Link2,
  Mic,
  Square,
  Languages,
  SlidersHorizontal,
  ArrowUp,
  Search,
  FileAudio,
  Film,
  Download,
  Loader2,
  AlertCircle,
  X,
  Archive,
  Trash2,
} from "lucide-react";
import type {
  AudioProject,
  PacingPreset,
  ScriptStyle,
  SubtitleCue,
} from "../types";
import { cuesToSrt, downloadTextFile, formatShortTime } from "../utils/srt";

interface QueuedMedia {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  mediaType: "audio" | "video";
  size: number;
}

interface UploadWorkspaceProps {
  projects: AudioProject[];
  onOpenProject: (project: AudioProject) => void;
  onCreateProjects: (projects: AudioProject[], openLast: boolean) => void;
  onDeleteProject: (id: string) => void;
}

function readMediaDuration(url: string, isVideo: boolean): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(isVideo ? "video" : "audio");
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      resolve(Number.isFinite(el.duration) ? el.duration : 0);
    };
    el.onerror = () => resolve(0);
    el.src = url;
  });
}

function fileToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read media file."));
    reader.readAsDataURL(blob);
  });
}

export const UploadWorkspace: React.FC<UploadWorkspaceProps> = ({
  projects,
  onOpenProject,
  onCreateProjects,
  onDeleteProject,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const [queuedFiles, setQueuedFiles] = useState<QueuedMedia[]>([]);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [isFetchingUrl, setIsFetchingUrl] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const [languageHint, setLanguageHint] = useState("");
  const [wordsPerLine, setWordsPerLine] = useState<number | null>(4);
  const [linesPerCue, setLinesPerCue] = useState<1 | 2>(1);
  const [pacing, setPacing] = useState<PacingPreset>("balanced");
  const [detectSpeakers, setDetectSpeakers] = useState(false);
  const [cleanFillers, setCleanFillers] = useState(false);
  const [customVocabulary, setCustomVocabulary] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  const [isDragOver, setIsDragOver] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [isZipping, setIsZipping] = useState(false);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
      }
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.fileName.toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  const handleFilesPick = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const valid: QueuedMedia[] = [];
    let skipped = false;

    for (const file of Array.from(files)) {
      if (file.size > 25 * 1024 * 1024) {
        skipped = true;
        continue;
      }
      const isVideo =
        file.type.startsWith("video/") ||
        /\.(mp4|mov|webm|mkv)$/i.test(file.name);
      valid.push({
        id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        blob: file,
        name: file.name,
        mimeType: file.type || (isVideo ? "video/mp4" : "audio/mpeg"),
        mediaType: isVideo ? "video" : "audio",
        size: file.size,
      });
    }

    if (skipped) {
      setError("Files over 25 MB were skipped.");
    } else {
      setError(null);
    }

    if (valid.length > 0) {
      setShowUrlInput(false);
      setQueuedFiles((prev) => [...prev, ...valid]);
    }
  };

  const handleLoadFromUrl = async () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setIsFetchingUrl(true);
    setError(null);
    try {
      const response = await fetch(trimmed);
      if (!response.ok) {
        throw new Error(`Could not fetch media (${response.status}).`);
      }
      const blob = await response.blob();
      if (blob.size > 25 * 1024 * 1024) {
        throw new Error("Remote file exceeds 25 MB limit.");
      }
      const cleanName =
        trimmed.split("/").pop()?.split("?")[0] || "remote_media.mp3";
      const isVideo =
        blob.type.startsWith("video/") ||
        /\.(mp4|mov|webm|mkv)$/i.test(cleanName);
      setQueuedFiles((prev) => [
        ...prev,
        {
          id: `q-${Date.now()}`,
          blob,
          name: cleanName,
          mimeType: blob.type || (isVideo ? "video/mp4" : "audio/mpeg"),
          mediaType: isVideo ? "video" : "audio",
          size: blob.size,
        },
      ]);
      setShowUrlInput(false);
      setUrlInput("");
    } catch {
      setError(
        "Unable to fetch that URL directly (CORS or invalid link). Upload the file instead."
      );
    } finally {
      setIsFetchingUrl(false);
    }
  };

  const startRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "audio/mp4";
      const recorder = new MediaRecorder(stream, { mimeType });
      recordChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          recordChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const blob = new Blob(recordChunksRef.current, { type: mimeType });
        const ext = mimeType.includes("mp4") ? "m4a" : "webm";
        const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "-");
        setQueuedFiles((prev) => [
          ...prev,
          {
            id: `rec-${Date.now()}`,
            blob,
            name: `Voice_Recording_${stamp}.${ext}`,
            mimeType,
            mediaType: "audio",
            size: blob.size,
          },
        ]);
        setIsRecording(false);
        setRecordSeconds(0);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setError("Microphone access was denied or unavailable.");
    }
  };

  const stopRecording = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    }
  };

  const inferScriptStyle = (hint: string): ScriptStyle => {
    if (hint.includes("Mixed")) return "mixed";
    if (hint === "English") return "english";
    if (hint.includes("Banglish")) return "banglish";
    return "bengali";
  };

  const handleGenerate = async () => {
    if (queuedFiles.length === 0) return;
    setIsGenerating(true);
    setError(null);

    const created: AudioProject[] = [];
    try {
      for (let i = 0; i < queuedFiles.length; i++) {
        const item = queuedFiles[i];
        setProgressText(
          queuedFiles.length > 1
            ? `Generating ${i + 1} / ${queuedFiles.length}...`
            : "Generating SRT..."
        );

        const objectUrl = URL.createObjectURL(item.blob);
        const durationSec = await readMediaDuration(
          objectUrl,
          item.mediaType === "video"
        );
        const base64 = await fileToBase64(item.blob);

        const response = await fetch("/api/generate-srt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audioBase64: base64,
            mimeType: item.mimeType,
            durationSec,
            pacing,
            languageHint,
            maxWordsPerLine: wordsPerLine,
            maxLinesPerCue: linesPerCue,
            detectSpeakers,
            customVocabulary,
            cleanFillers,
          }),
        });

        const payload = (await response.json()) as {
          cues?: Array<{
            startMs: number;
            endMs: number;
            text: string;
            speaker?: string;
          }>;
          error?: string;
        };

        if (!response.ok || !payload.cues) {
          URL.revokeObjectURL(objectUrl);
          throw new Error(
            payload.error || `Failed to transcribe ${item.name}.`
          );
        }

        const cues: SubtitleCue[] = payload.cues.map((c, idx) => ({
          id: `gen-${Date.now()}-${i}-${idx + 1}`,
          startMs: c.startMs,
          endMs: c.endMs,
          text: c.text,
          ...(c.speaker ? { speaker: c.speaker } : {}),
        }));

        const hasSpeakers = cues.some((c) => Boolean(c.speaker));
        created.push({
          id: `proj-${Date.now()}-${i}`,
          title: item.name.replace(/\.[^/.]+$/, ""),
          fileName: item.name,
          audioUrl: objectUrl,
          mediaType: item.mediaType,
          durationSec:
            durationSec ||
            Math.max(1, (cues[cues.length - 1]?.endMs ?? 1000) / 1000),
          isDefaultClip: false,
          createdAtLabel: "Just now",
          wordsPerLine,
          linesPerCue,
          cues,
          pacing,
          scriptStyle: inferScriptStyle(languageHint),
          includeSpeakers: hasSpeakers,
          fileSizeBytes: item.size,
        });
      }

      setQueuedFiles([]);
      onCreateProjects(created, created.length === 1);
    } catch (err: unknown) {
      if (created.length > 0) {
        onCreateProjects(created, false);
      }
      setError(
        err instanceof Error
          ? err.message
          : "Unable to generate SRT for one or more files."
      );
    } finally {
      setIsGenerating(false);
      setProgressText("");
    }
  };

  const handleQuickDownload = (
    e: React.MouseEvent,
    project: AudioProject
  ) => {
    e.stopPropagation();
    const safeName = project.title
      .replace(/\.[^/.]+$/, "")
      .replace(/\s+/g, "_");
    downloadTextFile(
      cuesToSrt(project.cues, {
        includeSpeakers: project.includeSpeakers,
        bilingualEnabled: project.bilingualEnabled,
      }),
      `${safeName}.srt`
    );
  };

  const handleDownloadAllZip = async () => {
    if (filteredProjects.length === 0) return;
    setIsZipping(true);
    try {
      const zip = new JSZip();
      filteredProjects.forEach((proj, idx) => {
        const base =
          proj.title.replace(/\.[^/.]+$/, "").replace(/[^\w\-. ]+/g, "_") ||
          `subtitle_${idx + 1}`;
        const srt = cuesToSrt(proj.cues, {
          includeSpeakers: proj.includeSpeakers,
          bilingualEnabled: proj.bilingualEnabled,
        });
        zip.file(`${base}.srt`, "\uFEFF" + srt);
      });
      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "subline_srt_batch.zip";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setIsZipping(false);
    }
  };

  return (
    <div className="mx-auto max-w-[920px] px-4 py-8 sm:px-6 sm:py-10">
      {/* Main Upload & Settings Container */}
      <section className="rounded-2xl border border-[#E5E7EB] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
        {/* Dropzone Box */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            handleFilesPick(e.dataTransfer.files);
          }}
          className={`m-2 rounded-xl border border-dashed px-6 py-9 text-center transition-colors ${
            isDragOver
              ? "border-[#111827] bg-[#F3F4F6]"
              : "border-[#E5E7EB] bg-[#FAFAFA]"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="audio/*,video/*,.mp3,.wav,.m4a,.ogg,.webm,.mp4,.mov"
            className="hidden"
            onChange={(e) => {
              handleFilesPick(e.target.files);
              e.target.value = "";
            }}
          />

          {isRecording ? (
            <div className="flex flex-col items-center justify-center py-2">
              <div className="flex items-center gap-2 text-sm font-medium text-[#111827]">
                <Mic className="w-4 h-4 text-[#DC2626]" />
                <span>Recording voice</span>
                <span className="font-mono-code text-slate-600">
                  {formatShortTime(recordSeconds).slice(0, 5)}
                </span>
              </div>
              <button
                type="button"
                onClick={stopRecording}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#111827] px-4 py-2 text-xs font-medium text-white hover:bg-[#1F2937] transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop recording
              </button>
            </div>
          ) : queuedFiles.length === 1 ? (
            <div className="mx-auto flex max-w-md flex-col items-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white text-[#111827]">
                {queuedFiles[0].mediaType === "video" ? (
                  <Film className="w-5 h-5" />
                ) : (
                  <FileAudio className="w-5 h-5" />
                )}
              </div>
              <p className="mt-3 text-sm font-medium text-[#111827] break-all">
                {queuedFiles[0].name}
              </p>
              <p className="mt-1 text-xs font-mono-code text-slate-500">
                {queuedFiles[0].mediaType === "video" ? "Video" : "Audio"} ·{" "}
                {(queuedFiles[0].size / 1024 / 1024).toFixed(2)} MB
              </p>
              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Add more
                </button>
                <button
                  type="button"
                  onClick={() => setQueuedFiles([])}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-[#111827] hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear
                </button>
              </div>
            </div>
          ) : queuedFiles.length > 1 ? (
            <div className="mx-auto max-w-lg text-left">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-[#111827]">
                  {queuedFiles.length} files queued
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs font-medium text-[#111827] hover:underline cursor-pointer"
                  >
                    + Add more
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueuedFiles([])}
                    className="text-xs text-slate-500 hover:text-[#111827] cursor-pointer"
                  >
                    Clear all
                  </button>
                </div>
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-[#EAECEF] rounded-xl border border-[#E5E7EB] bg-white">
                {queuedFiles.map((q) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {q.mediaType === "video" ? (
                        <Film className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <FileAudio className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate font-medium text-[#111827]">
                        {q.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-code text-slate-400">
                        {(q.size / 1024 / 1024).toFixed(1)} MB
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setQueuedFiles((prev) =>
                            prev.filter((item) => item.id !== q.id)
                          )
                        }
                        className="text-slate-400 hover:text-[#DC2626] cursor-pointer"
                        aria-label={`Remove ${q.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <h1 className="text-sm font-medium text-[#111827]">
                Add audio or video to generate SRT
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                Drop one or multiple files, or select an option below
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-slate-600" />
                  Upload
                </button>
                <button
                  type="button"
                  onClick={() => setShowUrlInput((v) => !v)}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors cursor-pointer ${
                    showUrlInput
                      ? "border-[#111827] bg-[#111827] text-white"
                      : "border-[#E5E7EB] bg-white text-[#111827] hover:bg-slate-50"
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  URL
                </button>
                <button
                  type="button"
                  onClick={startRecording}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111827] hover:bg-slate-50 transition-colors cursor-pointer"
                  aria-label="Record audio from microphone"
                  title="Record voice"
                >
                  <Mic className="w-3.5 h-3.5 text-slate-600" />
                </button>
              </div>

              {showUrlInput && (
                <div className="mt-4 flex w-full max-w-md items-center gap-2">
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleLoadFromUrl()}
                    placeholder="https://example.com/voiceover.mp3"
                    className="h-9 flex-1 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#111827] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleLoadFromUrl}
                    disabled={isFetchingUrl || !urlInput.trim()}
                    className="h-9 rounded-lg bg-[#111827] px-3.5 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                  >
                    {isFetchingUrl ? "Loading..." : "Load"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Toolbar Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <label className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors">
              <Languages className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <select
                value={languageHint}
                onChange={(e) => setLanguageHint(e.target.value)}
                aria-label="Language or script"
                className="bg-transparent text-xs font-medium text-[#111827] focus:outline-none cursor-pointer"
              >
                <option value="">Auto-detect language</option>
                <option value="Bengali script (বাংলা)">Bengali (বাংলা)</option>
                <option value="Bangladeshi Bengali mixed with English brand terms">
                  Mixed (BN + EN)
                </option>
                <option value="English">English</option>
                <option value="Romanized Bengali (Banglish)">Banglish</option>
              </select>
            </label>

            <span className="h-4 w-px bg-[#E5E7EB]" aria-hidden="true" />

            <label className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors">
              <span className="text-slate-500 whitespace-nowrap">
                Words / line:
              </span>
              <select
                value={wordsPerLine === null ? "auto" : String(wordsPerLine)}
                onChange={(e) =>
                  setWordsPerLine(
                    e.target.value === "auto" ? null : Number(e.target.value)
                  )
                }
                aria-label="Words per line"
                className="bg-transparent text-xs font-medium font-mono-code text-[#111827] focus:outline-none cursor-pointer"
              >
                <option value="auto">Auto</option>
                <option value="2">2 words</option>
                <option value="3">3 words</option>
                <option value="4">4 words</option>
                <option value="5">5 words</option>
                <option value="6">6 words</option>
                <option value="8">8 words</option>
                <option value="10">10 words</option>
              </select>
            </label>

            <span className="h-4 w-px bg-[#E5E7EB]" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                showSettings
                  ? "bg-slate-100 text-[#111827]"
                  : "text-slate-600 hover:bg-slate-50 hover:text-[#111827]"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Settings
            </button>
          </div>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={queuedFiles.length === 0 || isGenerating}
            className={`inline-flex h-9 items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              queuedFiles.length > 0 && !isGenerating
                ? "bg-[#111827] text-white hover:bg-[#1F2937] cursor-pointer"
                : "bg-[#E5E7EB] text-slate-400 cursor-not-allowed"
            }`}
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {progressText || "Generating SRT..."}
              </>
            ) : (
              <>
                {queuedFiles.length > 1
                  ? `Generate ${queuedFiles.length} SRTs`
                  : "Generate SRT"}
                <ArrowUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        {/* Clean Expandable Settings Panel */}
        {showSettings && (
          <div className="space-y-3 border-t border-[#F3F4F6] bg-[#FAFAFA] px-5 py-3.5 rounded-b-2xl">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-500">
                  Lines per cue
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-[#EAECEF] p-0.5">
                  {([1, 2] as const).map((lines) => (
                    <button
                      key={lines}
                      type="button"
                      onClick={() => setLinesPerCue(lines)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        linesPerCue === lines
                          ? "bg-white text-[#111827] shadow-xs"
                          : "text-slate-600 hover:text-[#111827]"
                      }`}
                    >
                      {lines} {lines === 1 ? "line" : "lines"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-500">
                  Pacing
                </span>
                <div className="flex items-center gap-1 rounded-lg bg-[#EAECEF] p-0.5">
                  {(
                    [
                      { id: "snappy", label: "Short (Reels)" },
                      { id: "balanced", label: "Balanced" },
                      { id: "standard", label: "Sentences" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPacing(opt.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        pacing === opt.id
                          ? "bg-white text-[#111827] shadow-xs"
                          : "text-slate-600 hover:text-[#111827]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 pt-2 border-t border-[#EAECEF]">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={detectSpeakers}
                  onChange={(e) => setDetectSpeakers(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 accent-[#111827]"
                />
                Detect speakers
              </label>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cleanFillers}
                  onChange={(e) => setCleanFillers(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 accent-[#111827]"
                />
                Clean filler words
              </label>

              <div className="flex flex-1 min-w-[220px] items-center gap-2">
                <label
                  htmlFor="custom-vocab-input"
                  className="text-xs font-medium text-slate-500 whitespace-nowrap"
                >
                  Dictionary:
                </label>
                <input
                  id="custom-vocab-input"
                  type="text"
                  value={customVocabulary}
                  onChange={(e) => setCustomVocabulary(e.target.value)}
                  placeholder="Exact names or terms (e.g. Apex Trading, CapCut)"
                  className="h-8 w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#111827] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#DC2626]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Search & Transcripts List */}
      <section className="mt-8">
        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search transcripts..."
              className="h-10 w-full rounded-xl border border-[#E5E7EB] bg-white pl-10 pr-4 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#111827] focus:outline-none"
            />
          </div>

          {filteredProjects.length > 1 && (
            <button
              type="button"
              onClick={handleDownloadAllZip}
              disabled={isZipping}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-slate-500" />
              {isZipping ? "Zipping..." : "Download all (.zip)"}
            </button>
          )}
        </div>

        <div className="mt-5 overflow-hidden">
          <div className="grid grid-cols-12 items-center border-b border-[#E5E7EB] px-2 py-2.5 text-xs font-medium text-slate-500">
            <div className="col-span-6 sm:col-span-7">Title</div>
            <div className="col-span-3 sm:col-span-2 text-right font-mono-code">
              Cues
            </div>
            <div className="hidden sm:block sm:col-span-2 text-right">
              Created
            </div>
            <div className="col-span-3 sm:col-span-1 text-right">SRT</div>
          </div>

          <div className="divide-y divide-[#F1F5F9]">
            {filteredProjects.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No matching files.
              </div>
            ) : (
              filteredProjects.map((item) => (
                <div
                  key={item.id}
                  onClick={() => onOpenProject(item)}
                  className="grid grid-cols-12 items-center px-2 py-3.5 text-xs hover:bg-[#FAFAFA] transition-colors cursor-pointer group"
                >
                  <div className="col-span-6 sm:col-span-7 flex items-center gap-2.5 min-w-0 pr-3">
                    {item.mediaType === "video" ? (
                      <Film className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <FileAudio className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="font-medium text-[#111827] truncate group-hover:underline">
                      {item.title}
                    </span>
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-right font-mono-code text-slate-500">
                    {item.cues.length} · {item.durationSec.toFixed(1)}s
                  </div>
                  <div className="hidden sm:block sm:col-span-2 text-right text-slate-500">
                    {item.createdAtLabel}
                  </div>
                  <div className="col-span-3 sm:col-span-1 flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={(e) => handleQuickDownload(e, item)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate-500 hover:border-[#E5E7EB] hover:bg-white hover:text-[#111827] transition-colors cursor-pointer"
                      aria-label={`Download SRT for ${item.title}`}
                      title="Download .srt"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    {!item.isDefaultClip && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteProject(item.id);
                        }}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate-400 hover:border-[#E5E7EB] hover:bg-white hover:text-[#DC2626] transition-colors cursor-pointer"
                        aria-label={`Remove ${item.title}`}
                        title="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
