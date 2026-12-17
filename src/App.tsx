import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Download,
  Copy,
  Check,
  Repeat,
  Plus,
  Trash2,
  Search,
  Scissors,
  Merge,
  Loader2,
  AlertCircle,
  Volume2,
  VolumeX,
  ArrowLeft,
  Undo2,
  Redo2,
  Replace,
  ShieldCheck,
  AlertTriangle,
  Sparkles,
  Languages,
  Film,
  Upload,
} from "lucide-react";
import type {
  AudioProject,
  ExportFormat,
  PacingPreset,
  ScriptStyle,
  SubtitleCue,
} from "./types";
import { DEFAULT_PRESET_CUES } from "./data/presetSrt";
import {
  analyzeSubtitleQc,
  autoFixSubtitleQc,
  computeCps,
  cuesToAss,
  cuesToJson,
  cuesToSrt,
  cuesToTxt,
  cuesToVtt,
  downloadTextFile,
  formatSrtTime,
  parseRawSrt,
  reflowCues,
} from "./utils/srt";
import { loadSavedProjects, saveProjects } from "./utils/storage";
import { exportBurnedInVideo } from "./utils/videoBurn";
import { WaveformTimeline } from "./components/WaveformTimeline";
import { CueInspector } from "./components/CueInspector";
import { UploadWorkspace } from "./components/UploadWorkspace";

type AppView = "home" | "editor";
type EditorTab = "editor" | "raw";
type CaptionRenderStyle = "clean" | "outline" | "boxed";

export default function App() {
  const mediaRef = useRef<HTMLAudioElement & HTMLVideoElement>(null);
  const reattachInputRef = useRef<HTMLInputElement>(null);

  const [view, setView] = useState<AppView>("home");
  const [projects, setProjects] = useState<AudioProject[]>(() =>
    loadSavedProjects()
  );
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => projects[0]?.id ?? "apex-shirin-promo"
  );

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  // Persist projects to localStorage automatically
  useEffect(() => {
    saveProjects(projects);
  }, [projects]);

  // Undo/Redo stacks per project
  const [historyByProject, setHistoryByProject] = useState<
    Record<string, { past: SubtitleCue[][]; future: SubtitleCue[][] }>
  >({});

  // Lossless base cues for words-per-line reflow
  const [baseCuesByProject, setBaseCuesByProject] = useState<
    Record<string, SubtitleCue[]>
  >(() => {
    const map: Record<string, SubtitleCue[]> = {};
    for (const p of projects) map[p.id] = p.cues;
    return map;
  });

  const [hasManualEdits, setHasManualEdits] = useState(false);
  const [editorTab, setEditorTab] = useState<EditorTab>("editor");
  const [rawFormat, setRawFormat] = useState<ExportFormat>("srt");
  const [rawDraft, setRawDraft] = useState<string>("");
  const [rawDirty, setRawDirty] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(
    activeProject?.durationSec ?? 26.514
  );
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isMuted, setIsMuted] = useState(false);
  const [loopActiveCue, setLoopActiveCue] = useState(false);

  const [selectedCueId, setSelectedCueId] = useState<string | null>(
    activeProject?.cues[0]?.id ?? null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [findTerm, setFindTerm] = useState("");
  const [replaceTerm, setReplaceTerm] = useState("");
  const [showQcPanel, setShowQcPanel] = useState(false);

  const [captionStyle, setCaptionStyle] =
    useState<CaptionRenderStyle>("boxed");

  const [exportFilename, setExportFilename] = useState(
    activeProject?.title.replace(/\.[^/.]+$/, "").replace(/\s+/g, "_") ||
      "subtitles"
  );
  const [exportFormat, setExportFormat] = useState<ExportFormat>("srt");
  const [copiedState, setCopiedState] = useState<"idle" | "copied">("idle");

  const [isTransforming, setIsTransforming] = useState(false);
  const [isCleaningFillers, setIsCleaningFillers] = useState(false);
  const [isBilingualLoading, setIsBilingualLoading] = useState(false);
  const [bilingualLangDraft, setBilingualLangDraft] = useState("English");
  const [transformError, setTransformError] = useState<string | null>(null);

  const [isBurningVideo, setIsBurningVideo] = useState(false);
  const [burnProgress, setBurnProgress] = useState(0);

  const cues = activeProject.cues;
  const pacing = activeProject.pacing;
  const scriptStyle = activeProject.scriptStyle;
  const bilingualEnabled = Boolean(activeProject.bilingualEnabled);
  const includeSpeakers = Boolean(activeProject.includeSpeakers);

  const hasAnySpeakers = useMemo(
    () => cues.some((c) => Boolean(c.speaker?.trim())),
    [cues]
  );

  const projectHistory = historyByProject[activeProject.id] ?? {
    past: [],
    future: [],
  };
  const canUndo = projectHistory.past.length > 0;
  const canRedo = projectHistory.future.length > 0;

  const qcIssues = useMemo(() => analyzeSubtitleQc(cues), [cues]);
  const qcCueIds = useMemo(
    () => new Set(qcIssues.map((i) => i.cueId)),
    [qcIssues]
  );

  const patchActiveProject = (updater: (proj: AudioProject) => AudioProject) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? updater(p) : p))
    );
  };

  const commitCues = (
    nextCues: SubtitleCue[],
    opts?: { pushHistory?: boolean; updateBase?: boolean }
  ) => {
    const pushHistory = opts?.pushHistory ?? true;
    const updateBase = opts?.updateBase ?? true;

    if (pushHistory) {
      setHistoryByProject((prev) => {
        const curr = prev[activeProject.id] ?? { past: [], future: [] };
        return {
          ...prev,
          [activeProject.id]: {
            past: [...curr.past.slice(-29), cues],
            future: [],
          },
        };
      });
    }

    patchActiveProject((p) => ({ ...p, cues: nextCues }));

    if (updateBase) {
      setBaseCuesByProject((prev) => ({
        ...prev,
        [activeProject.id]: nextCues,
      }));
    }
  };

  const handleUndo = () => {
    if (!canUndo) return;
    const prevSnapshot = projectHistory.past[projectHistory.past.length - 1];
    setHistoryByProject((prev) => {
      const curr = prev[activeProject.id] ?? { past: [], future: [] };
      return {
        ...prev,
        [activeProject.id]: {
          past: curr.past.slice(0, -1),
          future: [cues, ...curr.future.slice(0, 29)],
        },
      };
    });
    patchActiveProject((p) => ({ ...p, cues: prevSnapshot }));
    setRawDirty(false);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    const nextSnapshot = projectHistory.future[0];
    setHistoryByProject((prev) => {
      const curr = prev[activeProject.id] ?? { past: [], future: [] };
      return {
        ...prev,
        [activeProject.id]: {
          past: [...curr.past.slice(-29), cues],
          future: curr.future.slice(1),
        },
      };
    });
    patchActiveProject((p) => ({ ...p, cues: nextSnapshot }));
    setRawDirty(false);
  };

  // Sync media element listeners
  useEffect(() => {
    if (view !== "editor") return;
    const media = mediaRef.current;
    if (!media) return;

    const onTimeUpdate = () => setCurrentTimeSec(media.currentTime);
    const onLoadedMetadata = () => {
      if (Number.isFinite(media.duration) && media.duration > 0) {
        setDurationSec(media.duration);
      }
    };
    const onEnded = () => setIsPlaying(false);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);

    media.addEventListener("timeupdate", onTimeUpdate);
    media.addEventListener("loadedmetadata", onLoadedMetadata);
    media.addEventListener("ended", onEnded);
    media.addEventListener("play", onPlay);
    media.addEventListener("pause", onPause);

    return () => {
      media.removeEventListener("timeupdate", onTimeUpdate);
      media.removeEventListener("loadedmetadata", onLoadedMetadata);
      media.removeEventListener("ended", onEnded);
      media.removeEventListener("play", onPlay);
      media.removeEventListener("pause", onPause);
    };
  }, [view, activeProject.audioUrl, activeProject.mediaType]);

  // Smooth 60fps playhead tracking + loop active cue
  useEffect(() => {
    if (!isPlaying || view !== "editor") return;
    let rafId = 0;

    const tick = () => {
      const media = mediaRef.current;
      if (media) {
        const t = media.currentTime;
        setCurrentTimeSec(t);

        if (loopActiveCue && selectedCueId) {
          const targetCue = cues.find((c) => c.id === selectedCueId);
          if (targetCue && t * 1000 >= targetCue.endMs) {
            media.currentTime = targetCue.startMs / 1000;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, view, loopActiveCue, selectedCueId, cues]);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;
    media.playbackRate = playbackRate;
    media.muted = isMuted;
  }, [playbackRate, isMuted, view]);

  // Keyboard shortcuts: Space (play/pause), Ctrl/Cmd+Z (undo), Ctrl/Cmd+Shift+Z or Ctrl+Y (redo)
  useEffect(() => {
    if (view !== "editor") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
        handleRedo();
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const activeCue = useMemo(() => {
    const ms = currentTimeSec * 1000;
    return cues.find((c) => ms >= c.startMs && ms <= c.endMs) ?? null;
  }, [cues, currentTimeSec]);

  const selectedCueIndex = useMemo(
    () => cues.findIndex((c) => c.id === selectedCueId),
    [cues, selectedCueId]
  );

  const selectedCue =
    selectedCueIndex >= 0 ? cues[selectedCueIndex] : cues[0] ?? null;

  const filteredCues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter(
      (c) =>
        c.text.toLowerCase().includes(q) ||
        (c.secondaryText ?? "").toLowerCase().includes(q) ||
        (c.speaker ?? "").toLowerCase().includes(q)
    );
  }, [cues, searchQuery]);

  const exportOpts = useMemo(
    () => ({
      includeSpeakers,
      bilingualEnabled,
    }),
    [includeSpeakers, bilingualEnabled]
  );

  const getFormattedOutput = (fmt: ExportFormat): string => {
    switch (fmt) {
      case "vtt":
        return cuesToVtt(cues, exportOpts);
      case "ass":
        return cuesToAss(cues, activeProject.title, exportOpts);
      case "txt":
        return cuesToTxt(cues, exportOpts);
      case "json":
        return cuesToJson(cues, exportOpts);
      default:
        return cuesToSrt(cues, exportOpts);
    }
  };

  useEffect(() => {
    if (!rawDirty) {
      setRawDraft(getFormattedOutput(rawFormat));
    }
  }, [cues, rawFormat, rawDirty, exportOpts]);

  const togglePlay = () => {
    const media = mediaRef.current;
    if (!media || !activeProject.audioUrl) return;
    if (media.paused) {
      void media.play();
    } else {
      media.pause();
    }
  };

  const seekTo = (timeSec: number) => {
    const media = mediaRef.current;
    const clamped = Math.max(0, Math.min(durationSec, timeSec));
    setCurrentTimeSec(clamped);
    if (media) {
      media.currentTime = clamped;
    }
  };

  const playCue = (cue: SubtitleCue) => {
    setSelectedCueId(cue.id);
    seekTo(cue.startMs / 1000);
    const media = mediaRef.current;
    if (media && activeProject.audioUrl && media.paused) {
      void media.play();
    }
  };

  const updateCue = (id: string, patch: Partial<SubtitleCue>) => {
    setHasManualEdits(true);
    setRawDirty(false);
    const next = cues
      .map((c) => (c.id === id ? { ...c, ...patch } : c))
      .sort((a, b) => a.startMs - b.startMs);
    commitCues(next);
  };

  // High-frequency waveform edge drag updates without flooding undo stack on every pixel
  const handleWaveformResizeCue = (
    cueId: string,
    startMs: number,
    endMs: number
  ) => {
    setHasManualEdits(true);
    setRawDirty(false);
    const next = cues.map((c) =>
      c.id === cueId ? { ...c, startMs, endMs } : c
    );
    commitCues(next, { pushHistory: false, updateBase: true });
  };

  const addCueAfter = (afterId?: string) => {
    setHasManualEdits(true);
    setRawDirty(false);
    const idx = afterId
      ? cues.findIndex((c) => c.id === afterId)
      : cues.length - 1;
    const refCue = idx >= 0 ? cues[idx] : null;
    const startMs = refCue
      ? Math.min(refCue.endMs + 100, Math.round(durationSec * 1000) - 500)
      : 0;
    const endMs = Math.min(startMs + 1800, Math.round(durationSec * 1000));
    const newCue: SubtitleCue = {
      id: `cue-${Date.now()}`,
      startMs: Math.max(0, startMs),
      endMs: Math.max(startMs + 400, endMs),
      text: "",
    };
    const next = [...cues, newCue].sort((a, b) => a.startMs - b.startMs);
    setSelectedCueId(newCue.id);
    commitCues(next);
  };

  const deleteCue = (id: string) => {
    if (cues.length <= 1) return;
    setHasManualEdits(true);
    setRawDirty(false);
    const next = cues.filter((c) => c.id !== id);
    if (selectedCueId === id) {
      setSelectedCueId(next[0]?.id ?? null);
    }
    commitCues(next);
  };

  const splitCue = (id: string) => {
    setHasManualEdits(true);
    setRawDirty(false);
    const idx = cues.findIndex((c) => c.id === id);
    if (idx === -1) return;
    const target = cues[idx];
    const midMs = Math.round((target.startMs + target.endMs) / 2);
    const words = target.text.trim().split(/\s+/);
    const midWord = Math.max(1, Math.floor(words.length / 2));
    const firstText =
      words.length > 1 ? words.slice(0, midWord).join(" ") : target.text;
    const secondText =
      words.length > 1 ? words.slice(midWord).join(" ") : target.text;

    const first: SubtitleCue = {
      ...target,
      endMs: Math.max(target.startMs + 200, midMs - 20),
      text: firstText,
    };
    const second: SubtitleCue = {
      id: `split-${Date.now()}`,
      startMs: Math.min(target.endMs - 200, midMs + 20),
      endMs: target.endMs,
      text: secondText,
      ...(target.speaker ? { speaker: target.speaker } : {}),
    };

    const next = [...cues];
    next.splice(idx, 1, first, second);
    setSelectedCueId(second.id);
    commitCues(next);
  };

  const mergeWithNext = (id: string) => {
    setHasManualEdits(true);
    setRawDirty(false);
    const idx = cues.findIndex((c) => c.id === id);
    if (idx === -1 || idx >= cues.length - 1) return;
    const current = cues[idx];
    const nextCue = cues[idx + 1];
    const merged: SubtitleCue = {
      ...current,
      endMs: nextCue.endMs,
      text: `${current.text.trim()} ${nextCue.text.trim()}`,
      ...(current.secondaryText && nextCue.secondaryText
        ? {
            secondaryText: `${current.secondaryText.trim()} ${nextCue.secondaryText.trim()}`,
          }
        : {}),
    };
    const next = [...cues];
    next.splice(idx, 2, merged);
    setSelectedCueId(merged.id);
    commitCues(next);
  };

  const shiftAllTiming = (deltaMs: number) => {
    setHasManualEdits(true);
    setRawDirty(false);
    const maxMs = Math.round(durationSec * 1000);
    const next = cues.map((c) => {
      const startMs = Math.max(0, Math.min(maxMs - 250, c.startMs + deltaMs));
      const endMs = Math.max(startMs + 250, Math.min(maxMs, c.endMs + deltaMs));
      return { ...c, startMs, endMs };
    });
    commitCues(next);
  };

  const handleReplaceAll = () => {
    if (!findTerm) return;
    const escaped = findTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    const next = cues.map((c) => ({
      ...c,
      text: c.text.replace(regex, replaceTerm),
      ...(c.secondaryText
        ? { secondaryText: c.secondaryText.replace(regex, replaceTerm) }
        : {}),
    }));
    setHasManualEdits(true);
    setRawDirty(false);
    commitCues(next);
  };

  const handleAutoFixQc = () => {
    const fixed = autoFixSubtitleQc(cues, durationSec);
    setHasManualEdits(true);
    setRawDirty(false);
    commitCues(fixed);
  };

  const handleWordsPerLineChange = (
    nextWordsPerLine: number | null,
    nextLinesPerCue: 1 | 2 = activeProject.linesPerCue
  ) => {
    const sourceCues = baseCuesByProject[activeProject.id] ?? cues;
    const reflowed = reflowCues(
      sourceCues,
      nextWordsPerLine,
      nextLinesPerCue
    );
    patchActiveProject((p) => ({
      ...p,
      wordsPerLine: nextWordsPerLine,
      linesPerCue: nextLinesPerCue,
      cues: reflowed,
    }));
    setSelectedCueId(reflowed[0]?.id ?? null);
    setRawDirty(false);
  };

  const handlePacingSwitch = (nextPacing: PacingPreset) => {
    if (!activeProject.isDefaultClip) return;
    const basePreset = DEFAULT_PRESET_CUES[nextPacing][scriptStyle];
    const reflowed = reflowCues(
      basePreset,
      activeProject.wordsPerLine,
      activeProject.linesPerCue
    );
    setBaseCuesByProject((prev) => ({
      ...prev,
      [activeProject.id]: basePreset,
    }));
    patchActiveProject((p) => ({
      ...p,
      pacing: nextPacing,
      cues: reflowed,
    }));
    setSelectedCueId(reflowed[0]?.id ?? null);
    setHasManualEdits(false);
    setRawDirty(false);
    setTransformError(null);
  };

  const handleScriptStyleSwitch = async (nextStyle: ScriptStyle) => {
    setTransformError(null);

    if (activeProject.isDefaultClip && !hasManualEdits) {
      const basePreset = DEFAULT_PRESET_CUES[pacing][nextStyle];
      const reflowed = reflowCues(
        basePreset,
        activeProject.wordsPerLine,
        activeProject.linesPerCue
      );
      setBaseCuesByProject((prev) => ({
        ...prev,
        [activeProject.id]: basePreset,
      }));
      patchActiveProject((p) => ({
        ...p,
        scriptStyle: nextStyle,
        cues: reflowed,
      }));
      setSelectedCueId(reflowed[0]?.id ?? null);
      setRawDirty(false);
      return;
    }

    setIsTransforming(true);
    try {
      const response = await fetch("/api/transform-cues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cues, targetStyle: nextStyle }),
      });
      const data = (await response.json()) as {
        cues?: SubtitleCue[];
        error?: string;
      };
      if (!response.ok || !data.cues) {
        throw new Error(data.error || "Could not adapt script style.");
      }
      commitCues(data.cues);
      patchActiveProject((p) => ({ ...p, scriptStyle: nextStyle }));
      setRawDirty(false);
    } catch (err: unknown) {
      setTransformError(
        err instanceof Error ? err.message : "Failed to adapt script style."
      );
    } finally {
      setIsTransforming(false);
    }
  };

  const handleCleanFillers = async () => {
    setIsCleaningFillers(true);
    setTransformError(null);
    try {
      const response = await fetch("/api/clean-fillers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cues }),
      });
      const data = (await response.json()) as {
        cues?: SubtitleCue[];
        error?: string;
      };
      if (!response.ok || !data.cues) {
        throw new Error(data.error || "Could not clean fillers.");
      }
      setHasManualEdits(true);
      commitCues(data.cues);
      setRawDirty(false);
    } catch (err: unknown) {
      setTransformError(
        err instanceof Error ? err.message : "Failed to clean filler words."
      );
    } finally {
      setIsCleaningFillers(false);
    }
  };

  const handleToggleBilingual = async () => {
    if (bilingualEnabled) {
      patchActiveProject((p) => ({ ...p, bilingualEnabled: false }));
      return;
    }

    const alreadyTranslated = cues.every((c) => Boolean(c.secondaryText?.trim()));
    if (alreadyTranslated && activeProject.bilingualLang === bilingualLangDraft) {
      patchActiveProject((p) => ({ ...p, bilingualEnabled: true }));
      return;
    }

    setIsBilingualLoading(true);
    setTransformError(null);
    try {
      const response = await fetch("/api/bilingual-cues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cues, secondaryLang: bilingualLangDraft }),
      });
      const data = (await response.json()) as {
        cues?: SubtitleCue[];
        error?: string;
      };
      if (!response.ok || !data.cues) {
        throw new Error(data.error || "Could not translate second line.");
      }
      commitCues(data.cues);
      patchActiveProject((p) => ({
        ...p,
        bilingualEnabled: true,
        bilingualLang: bilingualLangDraft,
      }));
    } catch (err: unknown) {
      setTransformError(
        err instanceof Error
          ? err.message
          : "Failed to add secondary language."
      );
    } finally {
      setIsBilingualLoading(false);
    }
  };

  const handleApplyRawEdits = () => {
    const parsed = parseRawSrt(rawDraft);
    if (parsed.length === 0) return;
    commitCues(parsed);
    setSelectedCueId(parsed[0]?.id ?? null);
    setHasManualEdits(true);
    setRawDirty(false);
  };

  const handleDownloadFormat = (fmt: ExportFormat) => {
    const safeName =
      exportFilename
        .trim()
        .replace(/\.(srt|vtt|ass|txt|json)$/i, "") || "subtitles";
    const mimeMap: Record<ExportFormat, string> = {
      srt: "text/plain;charset=utf-8",
      vtt: "text/vtt;charset=utf-8",
      ass: "text/plain;charset=utf-8",
      txt: "text/plain;charset=utf-8",
      json: "application/json;charset=utf-8",
    };
    downloadTextFile(getFormattedOutput(fmt), `${safeName}.${fmt}`, mimeMap[fmt]);
  };

  const handleCopy = async (fmt: ExportFormat) => {
    const content = getFormattedOutput(fmt);
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = content;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    setCopiedState("copied");
    setTimeout(() => setCopiedState("idle"), 1800);
  };

  const handleBurnVideo = async () => {
    if (activeProject.mediaType !== "video" || !activeProject.audioUrl) return;
    setIsBurningVideo(true);
    setBurnProgress(0);
    setTransformError(null);
    try {
      await exportBurnedInVideo({
        videoUrl: activeProject.audioUrl,
        cues,
        captionStyle,
        bilingualEnabled,
        includeSpeakers,
        fileName: exportFilename || activeProject.title,
        onProgress: setBurnProgress,
      });
    } catch (err: unknown) {
      setTransformError(
        err instanceof Error ? err.message : "Video export failed."
      );
    } finally {
      setIsBurningVideo(false);
      setBurnProgress(0);
    }
  };

  const handleReattachMedia = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const isVideo =
      file.type.startsWith("video/") || /\.(mp4|mov|webm|mkv)$/i.test(file.name);
    patchActiveProject((p) => ({
      ...p,
      audioUrl: url,
      mediaType: isVideo ? "video" : "audio",
    }));
  };

  const handleOpenProject = (proj: AudioProject) => {
    if (mediaRef.current) {
      mediaRef.current.pause();
    }
    setActiveProjectId(proj.id);
    setDurationSec(proj.durationSec);
    setCurrentTimeSec(0);
    setIsPlaying(false);
    setSelectedCueId(proj.cues[0]?.id ?? null);
    setHasManualEdits(false);
    setRawDirty(false);
    setEditorTab("editor");
    setShowQcPanel(false);
    setShowReplace(false);
    setExportFilename(
      proj.title.replace(/\.[^/.]+$/, "").replace(/\s+/g, "_")
    );
    setView("editor");
  };

  const handleCreateProjects = (
    created: AudioProject[],
    openLast: boolean
  ) => {
    setProjects((prev) => [...created, ...prev]);
    setBaseCuesByProject((prev) => {
      const next = { ...prev };
      for (const proj of created) next[proj.id] = proj.cues;
      return next;
    });
    if (openLast && created.length > 0) {
      handleOpenProject(created[0]);
    }
  };

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => {
      const filtered = prev.filter((p) => p.id !== id);
      if (activeProjectId === id && filtered[0]) {
        setActiveProjectId(filtered[0].id);
      }
      return filtered;
    });
  };

  return (
    <div className="min-h-screen bg-white text-[#111827]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#EAECEF] bg-white">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              if (mediaRef.current) mediaRef.current.pause();
              setView("home");
            }}
            className="inline-flex items-center gap-2 text-base font-semibold tracking-tight text-[#111827] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="2"
                y="4"
                width="16"
                height="12"
                rx="3"
                stroke="#111827"
                strokeWidth="1.6"
              />
              <path
                d="M5.5 11.5H10.5M12.5 11.5H14.5M5.5 8.5H8.5M10.5 8.5H14.5"
                stroke="#111827"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            Subline
          </button>

          <nav
            aria-label="Primary navigation"
            className="flex items-center gap-6 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => {
                if (mediaRef.current) mediaRef.current.pause();
                setView("home");
              }}
              className={`relative py-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === "home"
                  ? "text-[#111827] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#111827]"
                  : "text-slate-500 hover:text-[#111827]"
              }`}
            >
              New
            </button>
            <button
              type="button"
              onClick={() => setView("editor")}
              className={`relative py-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === "editor"
                  ? "text-[#111827] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#111827]"
                  : "text-slate-500 hover:text-[#111827]"
              }`}
            >
              Editor
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            {view === "editor" ? (
              <button
                type="button"
                onClick={() => {
                  if (mediaRef.current) mediaRef.current.pause();
                  setView("home");
                }}
                className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                New upload
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setView("editor")}
                className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open editor
              </button>
            )}
          </div>
        </div>
      </header>

      {view === "home" ? (
        <UploadWorkspace
          projects={projects}
          onOpenProject={handleOpenProject}
          onCreateProjects={handleCreateProjects}
          onDeleteProject={handleDeleteProject}
        />
      ) : (
        <main className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:py-7">
          {/* Workspace Header */}
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (mediaRef.current) mediaRef.current.pause();
                    setView("home");
                  }}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-slate-600 hover:bg-slate-50 hover:text-[#111827] transition-colors shrink-0 cursor-pointer"
                  aria-label="Back to files"
                  title="Back to upload & files"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[#111827] truncate">
                  {activeProject.title}
                </h1>
              </div>
              <div className="mt-1 pl-[42px] flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 font-mono-code">
                <span>{durationSec.toFixed(2)}s</span>
                <span aria-hidden="true">·</span>
                <span>{cues.length} cues</span>
                <span aria-hidden="true">·</span>
                <span>
                  {activeProject.wordsPerLine
                    ? `${activeProject.wordsPerLine} words/line`
                    : "Auto words/line"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1">
                <button
                  type="button"
                  onClick={() => setEditorTab("editor")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    editorTab === "editor"
                      ? "bg-white text-[#111827] shadow-xs"
                      : "text-slate-600 hover:text-[#111827]"
                  }`}
                >
                  Cue Editor
                </button>
                <button
                  type="button"
                  onClick={() => setEditorTab("raw")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    editorTab === "raw"
                      ? "bg-white text-[#111827] shadow-xs"
                      : "text-slate-600 hover:text-[#111827]"
                  }`}
                >
                  Raw Output
                </button>
              </div>

              <button
                type="button"
                onClick={() => handleCopy("srt")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedState === "copied" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    Copy SRT
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleDownloadFormat("srt")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#111827] px-4 text-xs font-medium text-white hover:bg-[#1F2937] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download .srt
              </button>
            </div>
          </div>

          {/* 2-Column Studio Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            {/* Primary Left Stage (8 cols) */}
            <div className="lg:col-span-8 space-y-5 min-w-0">
              {/* Monitor + Waveform + Transport */}
              <section className="overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white">
                <input
                  ref={reattachInputRef}
                  type="file"
                  accept="audio/*,video/*,.mp3,.wav,.m4a,.ogg,.webm,.mp4,.mov"
                  className="hidden"
                  onChange={(e) => {
                    handleReattachMedia(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />

                {!activeProject.audioUrl ? (
                  <div className="flex min-h-[152px] flex-col items-center justify-center bg-[#111827] px-6 py-7 text-center">
                    <p className="text-xs text-slate-300">
                      Subtitles restored from auto-save. Re-attach media file to
                      enable playback.
                    </p>
                    <button
                      type="button"
                      onClick={() => reattachInputRef.current?.click()}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-slate-100 transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Re-attach file
                    </button>
                  </div>
                ) : activeProject.mediaType === "video" ? (
                  <div className="relative flex min-h-[260px] items-center justify-center bg-[#0F172A]">
                    <video
                      ref={mediaRef}
                      src={activeProject.audioUrl}
                      preload="metadata"
                      playsInline
                      className="max-h-[340px] w-full object-contain"
                    />
                    {activeCue && (
                      <div className="pointer-events-none absolute inset-x-4 bottom-8 text-center">
                        <div
                          className={`font-bengali text-base sm:text-xl font-medium leading-snug whitespace-pre-line ${
                            captionStyle === "boxed"
                              ? "inline-block rounded-lg bg-black/80 px-3.5 py-1.5 text-white"
                              : captionStyle === "outline"
                              ? "caption-outline text-white"
                              : "text-white"
                          }`}
                        >
                          {includeSpeakers && activeCue.speaker
                            ? `${activeCue.speaker}: `
                            : ""}
                          {activeCue.text}
                          {bilingualEnabled && activeCue.secondaryText ? (
                            <span className="mt-1 block text-xs sm:text-sm font-normal text-slate-200">
                              {activeCue.secondaryText}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    )}
                    <div className="absolute top-2.5 right-3 flex items-center gap-1 rounded-lg bg-black/60 p-0.5">
                      {(
                        [
                          { id: "boxed", label: "Boxed" },
                          { id: "outline", label: "Outline" },
                          { id: "clean", label: "Clean" },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setCaptionStyle(mode.id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            captionStyle === mode.id
                              ? "bg-white text-[#111827]"
                              : "text-slate-300 hover:text-white"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="relative flex min-h-[152px] flex-col items-center justify-center bg-[#111827] px-6 py-7 text-center">
                    <audio
                      ref={mediaRef}
                      src={activeProject.audioUrl}
                      preload="metadata"
                    />
                    <div className="absolute top-3 left-4 text-[11px] font-mono-code text-slate-400">
                      {activeCue
                        ? `Cue ${String(
                            cues.findIndex((c) => c.id === activeCue.id) + 1
                          ).padStart(2, "0")} / ${String(cues.length).padStart(
                            2,
                            "0"
                          )}`
                        : "—"}
                    </div>

                    <div className="absolute top-2.5 right-3 flex items-center gap-1 rounded-lg bg-white/10 p-0.5">
                      {(
                        [
                          { id: "boxed", label: "Boxed" },
                          { id: "outline", label: "Outline" },
                          { id: "clean", label: "Clean" },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setCaptionStyle(mode.id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                            captionStyle === mode.id
                              ? "bg-white/20 text-white"
                              : "text-slate-400 hover:text-slate-200"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>

                    <div className="max-w-2xl px-2 pt-3">
                      {activeCue ? (
                        <div
                          className={`font-bengali text-lg sm:text-xl font-medium leading-snug tracking-[0.01em] whitespace-pre-line ${
                            captionStyle === "boxed"
                              ? "inline-block rounded-lg bg-black/75 px-4 py-2 text-white"
                              : captionStyle === "outline"
                              ? "caption-outline text-white"
                              : "text-slate-100"
                          }`}
                        >
                          {includeSpeakers && activeCue.speaker
                            ? `${activeCue.speaker}: `
                            : ""}
                          {activeCue.text || "—"}
                          {bilingualEnabled && activeCue.secondaryText ? (
                            <span className="mt-1 block text-xs sm:text-sm font-normal text-slate-300">
                              {activeCue.secondaryText}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">
                          No active subtitle
                        </p>
                      )}
                    </div>

                    <div className="absolute bottom-2.5 right-4 text-[11px] font-mono-code text-slate-400">
                      {activeCue
                        ? `${formatSrtTime(activeCue.startMs)} → ${formatSrtTime(
                            activeCue.endMs
                          )}`
                        : formatSrtTime(currentTimeSec * 1000)}
                    </div>
                  </div>
                )}

                <WaveformTimeline
                  audioUrl={activeProject.audioUrl}
                  durationSec={durationSec}
                  currentTimeSec={currentTimeSec}
                  cues={cues}
                  activeCueId={activeCue?.id ?? null}
                  selectedCueId={selectedCue?.id ?? null}
                  onSeek={seekTo}
                  onSelectCue={(id) => setSelectedCueId(id)}
                  onResizeCue={handleWaveformResizeCue}
                />

                {/* Transport Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePlay}
                      disabled={!activeProject.audioUrl}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-40 transition-colors shrink-0 cursor-pointer"
                      aria-label={isPlaying ? "Pause" : "Play"}
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4 ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => seekTo(currentTimeSec - 2)}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                      title="Back 2 seconds"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      2s
                    </button>

                    <button
                      type="button"
                      onClick={() => seekTo(currentTimeSec + 2)}
                      className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#E5E7EB] px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                      title="Forward 2 seconds"
                    >
                      2s
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setLoopActiveCue((v) => !v)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        loopActiveCue
                          ? "border-[#111827] bg-[#111827] text-white"
                          : "border-[#E5E7EB] text-slate-700 hover:bg-slate-50"
                      }`}
                      title="Loop selected cue"
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      Loop cue
                    </button>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs font-mono-code text-slate-700">
                      {formatSrtTime(currentTimeSec * 1000)}{" "}
                      <span className="text-slate-400">
                        / {formatSrtTime(durationSec * 1000)}
                      </span>
                    </span>

                    <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-0.5">
                      {[0.75, 1, 1.25].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setPlaybackRate(rate)}
                          className={`rounded-md px-2 py-1 text-[11px] font-mono-code font-medium transition-colors cursor-pointer ${
                            playbackRate === rate
                              ? "bg-white text-[#111827] shadow-xs"
                              : "text-slate-500 hover:text-[#111827]"
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsMuted((m) => !m)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] text-slate-600 hover:bg-slate-50 hover:text-[#111827] transition-colors cursor-pointer"
                      aria-label={isMuted ? "Unmute" : "Mute"}
                    >
                      {isMuted ? (
                        <VolumeX className="w-4 h-4" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </section>

              {/* Cue Editor or Raw Output */}
              {editorTab === "editor" ? (
                <section className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden">
                  {/* Main Editor Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#EAECEF] px-4 py-3">
                    <div className="flex items-center gap-1.5 flex-1 min-w-[190px] max-w-xs">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Filter cues..."
                          className="h-9 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] pl-9 pr-3 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#111827] focus:bg-white focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowReplace((v) => !v)}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors shrink-0 cursor-pointer ${
                          showReplace
                            ? "border-[#111827] bg-[#111827] text-white"
                            : "border-[#E5E7EB] bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                        title="Find and replace"
                        aria-label="Toggle find and replace"
                      >
                        <Replace className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {/* Undo / Redo */}
                      <div className="flex items-center gap-1 mr-1">
                        <button
                          type="button"
                          onClick={handleUndo}
                          disabled={!canUndo}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-slate-600 hover:bg-slate-50 hover:text-[#111827] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          title="Undo (Ctrl+Z)"
                          aria-label="Undo"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={handleRedo}
                          disabled={!canRedo}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-slate-600 hover:bg-slate-50 hover:text-[#111827] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          title="Redo (Ctrl+Shift+Z)"
                          aria-label="Redo"
                        >
                          <Redo2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* QC Check Button */}
                      <button
                        type="button"
                        onClick={() => setShowQcPanel((v) => !v)}
                        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          qcIssues.length === 0
                            ? "border-[#E5E7EB] bg-white text-slate-600 hover:bg-slate-50"
                            : showQcPanel
                            ? "border-[#D97706] bg-amber-50 text-[#B45309]"
                            : "border-amber-200 bg-amber-50/70 text-[#B45309] hover:bg-amber-50"
                        }`}
                      >
                        {qcIssues.length === 0 ? (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A]" />
                            QC
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            QC · {qcIssues.length}
                          </>
                        )}
                      </button>

                      {/* Words per line quick reflow */}
                      <label className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-slate-600">
                        <span className="whitespace-nowrap">Words/line:</span>
                        <select
                          value={
                            activeProject.wordsPerLine === null
                              ? "auto"
                              : String(activeProject.wordsPerLine)
                          }
                          onChange={(e) =>
                            handleWordsPerLineChange(
                              e.target.value === "auto"
                                ? null
                                : Number(e.target.value)
                            )
                          }
                          aria-label="Words per line"
                          className="bg-transparent font-medium font-mono-code text-[#111827] focus:outline-none cursor-pointer"
                        >
                          <option value="auto">Auto</option>
                          <option value="2">2</option>
                          <option value="3">3</option>
                          <option value="4">4</option>
                          <option value="5">5</option>
                          <option value="6">6</option>
                          <option value="8">8</option>
                          <option value="10">10</option>
                        </select>
                      </label>

                      {activeProject.isDefaultClip && (
                        <div
                          className="hidden xl:flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1"
                          role="group"
                          aria-label="Subtitle pacing presets"
                        >
                          {(
                            [
                              { id: "balanced", label: "Balanced" },
                              { id: "snappy", label: "Reels" },
                              { id: "standard", label: "Sentences" },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handlePacingSwitch(opt.id)}
                              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                                pacing === opt.id
                                  ? "bg-white text-[#111827] shadow-xs"
                                  : "text-slate-600 hover:text-[#111827]"
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => addCueAfter(selectedCue?.id)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add cue
                      </button>
                    </div>
                  </div>

                  {/* Collapsible Find & Replace Strip */}
                  {showReplace && (
                    <div className="flex flex-wrap items-center gap-2 border-b border-[#EAECEF] bg-[#FAFAFA] px-4 py-2.5">
                      <input
                        type="text"
                        value={findTerm}
                        onChange={(e) => setFindTerm(e.target.value)}
                        placeholder="Find word..."
                        className="h-8 flex-1 min-w-[140px] rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#111827] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={replaceTerm}
                        onChange={(e) => setReplaceTerm(e.target.value)}
                        placeholder="Replace with..."
                        className="h-8 flex-1 min-w-[140px] rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827] placeholder:text-slate-400 focus:border-[#111827] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleReplaceAll}
                        disabled={!findTerm}
                        className="h-8 rounded-lg bg-[#111827] px-3 text-xs font-medium text-white hover:bg-[#1F2937] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        Replace all
                      </button>
                    </div>
                  )}

                  {/* Collapsible QC Strip */}
                  {showQcPanel && (
                    <div className="border-b border-[#EAECEF] bg-[#FAFAFA] px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#111827]">
                          {qcIssues.length === 0
                            ? "All cues pass timing and readability checks."
                            : `${qcIssues.length} readability or timing issue(s) found`}
                        </span>
                        {qcIssues.length > 0 && (
                          <button
                            type="button"
                            onClick={handleAutoFixQc}
                            className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1F2937] transition-colors cursor-pointer"
                          >
                            Auto-fix timing
                          </button>
                        )}
                      </div>
                      {qcIssues.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                          {qcIssues.slice(0, 6).map((issue, i) => (
                            <button
                              key={`${issue.cueId}-${i}`}
                              type="button"
                              onClick={() => setSelectedCueId(issue.cueId)}
                              className="hover:text-[#111827] underline decoration-slate-300 cursor-pointer"
                            >
                              {issue.message}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cue List */}
                  <div className="divide-y divide-[#F3F4F6]">
                    {filteredCues.length === 0 ? (
                      <div className="px-6 py-10 text-center text-xs text-slate-500">
                        No cues match &ldquo;{searchQuery}&rdquo;.
                      </div>
                    ) : (
                      filteredCues.map((cue) => {
                        const realIndex = cues.findIndex(
                          (c) => c.id === cue.id
                        );
                        const isActive = activeCue?.id === cue.id;
                        const isSelected = selectedCue?.id === cue.id;
                        const hasQc = qcCueIds.has(cue.id);
                        const dur = ((cue.endMs - cue.startMs) / 1000).toFixed(
                          1
                        );
                        const cps = computeCps(cue);

                        return (
                          <div
                            key={cue.id}
                            onClick={() => setSelectedCueId(cue.id)}
                            className={`group flex flex-col gap-2.5 px-4 py-3.5 transition-colors sm:flex-row sm:items-start sm:gap-4 ${
                              isActive
                                ? "bg-[#F3F4F6]"
                                : isSelected
                                ? "bg-[#FAFAFA]"
                                : "bg-white hover:bg-[#FAFAFA]"
                            }`}
                          >
                            <div className="flex items-center justify-between sm:w-44 sm:flex-col sm:items-start sm:gap-1 shrink-0">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    playCue(cue);
                                  }}
                                  className={`flex h-7 w-7 items-center justify-center rounded-md border text-xs font-mono-code transition-colors cursor-pointer ${
                                    isActive
                                      ? "border-[#111827] bg-[#111827] text-white"
                                      : "border-[#E5E7EB] bg-white text-slate-600 hover:border-slate-300 hover:text-[#111827]"
                                  }`}
                                  title={`Play cue ${realIndex + 1}`}
                                  aria-label={`Play cue ${realIndex + 1}`}
                                >
                                  <Play className="w-3 h-3 ml-0.5" />
                                </button>
                                <span className="text-xs font-medium font-mono-code text-slate-700">
                                  {String(realIndex + 1).padStart(2, "0")}
                                </span>
                                <span className="text-xs font-mono-code text-slate-400">
                                  {dur}s
                                </span>
                              </div>

                              <div className="text-[11px] font-mono-code text-slate-500">
                                {formatSrtTime(cue.startMs)} →{" "}
                                {formatSrtTime(cue.endMs)}
                              </div>

                              {(cue.speaker !== undefined || includeSpeakers) && (
                                <input
                                  type="text"
                                  value={cue.speaker ?? ""}
                                  placeholder="Speaker"
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    updateCue(cue.id, {
                                      speaker: e.target.value,
                                    })
                                  }
                                  className="mt-0.5 h-6 w-28 rounded border border-transparent bg-transparent px-1 text-[11px] font-medium text-slate-600 placeholder:text-slate-300 hover:border-[#E5E7EB] focus:border-[#111827] focus:bg-white focus:outline-none"
                                />
                              )}
                            </div>

                            <div className="flex-1 min-w-0">
                              <textarea
                                rows={cue.text.includes("\n") ? 2 : 1}
                                value={cue.text}
                                placeholder="Subtitle text"
                                onFocus={() => setSelectedCueId(cue.id)}
                                onChange={(e) =>
                                  updateCue(cue.id, { text: e.target.value })
                                }
                                className="font-bengali w-full resize-none rounded-lg border border-transparent bg-transparent px-2.5 py-1.5 text-sm leading-relaxed text-[#111827] placeholder:text-slate-400 hover:border-[#E5E7EB] focus:border-[#111827] focus:bg-white focus:outline-none transition-colors"
                                aria-label={`Subtitle text for cue ${
                                  realIndex + 1
                                }`}
                              />

                              {bilingualEnabled && (
                                <input
                                  type="text"
                                  value={cue.secondaryText ?? ""}
                                  placeholder="Secondary language line"
                                  onFocus={() => setSelectedCueId(cue.id)}
                                  onChange={(e) =>
                                    updateCue(cue.id, {
                                      secondaryText: e.target.value,
                                    })
                                  }
                                  className="mt-1 w-full rounded-lg border border-transparent bg-transparent px-2.5 py-1 text-xs text-slate-600 placeholder:text-slate-400 hover:border-[#E5E7EB] focus:border-[#111827] focus:bg-white focus:outline-none transition-colors"
                                  aria-label={`Secondary subtitle text for cue ${
                                    realIndex + 1
                                  }`}
                                />
                              )}

                              <div className="mt-1 flex items-center justify-between px-2.5 text-[11px] text-slate-400">
                                <span className="font-mono-code">
                                  {cue.text.trim().length} chars · {cps} cps
                                  {hasQc && (
                                    <span className="ml-2 text-[#D97706]">
                                      · Check timing
                                    </span>
                                  )}
                                </span>

                                <div className="flex items-center gap-1 opacity-100 sm:opacity-60 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      splitCue(cue.id);
                                    }}
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-[#111827] cursor-pointer"
                                    title="Split cue"
                                  >
                                    <Scissors className="w-3 h-3" />
                                    Split
                                  </button>
                                  {realIndex < cues.length - 1 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        mergeWithNext(cue.id);
                                      }}
                                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-200/70 hover:text-[#111827] cursor-pointer"
                                      title="Merge with next cue"
                                    >
                                      <Merge className="w-3 h-3" />
                                      Merge
                                    </button>
                                  )}
                                  {cues.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        deleteCue(cue.id);
                                      }}
                                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-500 hover:bg-red-50 hover:text-[#DC2626] cursor-pointer"
                                      title="Delete cue"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>
              ) : (
                <section className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAECEF] px-4 py-3">
                    <div className="flex items-center gap-1 rounded-lg bg-[#F3F4F6] p-1">
                      {(["srt", "vtt", "ass", "txt", "json"] as const).map(
                        (fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => {
                              setRawFormat(fmt);
                              setRawDirty(false);
                            }}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium uppercase transition-colors cursor-pointer ${
                              rawFormat === fmt
                                ? "bg-white text-[#111827] shadow-xs"
                                : "text-slate-600 hover:text-[#111827]"
                            }`}
                          >
                            .{fmt}
                          </button>
                        )
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {rawDirty && rawFormat === "srt" && (
                        <button
                          type="button"
                          onClick={handleApplyRawEdits}
                          className="rounded-lg bg-[#111827] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1F2937] transition-colors cursor-pointer"
                        >
                          Apply raw edits
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopy(rawFormat)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-medium text-[#111827] hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        {copiedState === "copied" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-slate-500" />
                            Copy {rawFormat.toUpperCase()}
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <textarea
                    value={rawDraft}
                    onChange={(e) => {
                      setRawDraft(e.target.value);
                      setRawDirty(true);
                    }}
                    readOnly={rawFormat !== "srt"}
                    spellCheck={false}
                    rows={22}
                    className="font-mono-code w-full resize-y bg-[#FAFAFA] p-5 text-[13px] leading-relaxed text-[#111827] focus:bg-white focus:outline-none"
                    aria-label="Raw subtitle file output"
                  />
                </section>
              )}
            </div>

            {/* Right Inspector & Export Rail (4 cols) */}
            <aside className="lg:col-span-4 space-y-5">
              <CueInspector
                cue={selectedCue}
                cueIndex={selectedCueIndex >= 0 ? selectedCueIndex : 0}
                totalCues={cues.length}
                currentTimeSec={currentTimeSec}
                durationSec={durationSec}
                onUpdateCue={updateCue}
                onPlayCue={playCue}
                onSplitCue={splitCue}
                onMergeNext={mergeWithNext}
              />

              {/* Script, Filler Cleanup & Bilingual */}
              <section className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#111827]">
                    Script & Language
                  </h2>
                  {(isTransforming || isCleaningFillers || isBilingualLoading) && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 font-medium">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Updating...
                    </span>
                  )}
                </div>

                <div className="mt-3.5 grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "bengali", label: "বাংলা", sub: "Native script" },
                      { id: "mixed", label: "Mixed", sub: "BN + EN terms" },
                      { id: "english", label: "English", sub: "Translated" },
                      { id: "banglish", label: "Banglish", sub: "Romanized" },
                    ] as const
                  ).map((item) => {
                    const selected = scriptStyle === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled={isTransforming}
                        onClick={() => handleScriptStyleSwitch(item.id)}
                        className={`flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer disabled:opacity-50 ${
                          selected
                            ? "border-[#111827] bg-[#F3F4F6]"
                            : "border-[#E5E7EB] bg-white hover:bg-[#FAFAFA]"
                        }`}
                      >
                        <span className="text-xs font-semibold text-[#111827]">
                          {item.label}
                        </span>
                        <span className="mt-0.5 text-[11px] text-slate-500">
                          {item.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Clean Fillers + Bilingual Row */}
                <div className="mt-3.5 pt-3.5 border-t border-[#F3F4F6] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Languages className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-xs font-medium text-slate-700">
                        Bilingual line
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={bilingualLangDraft}
                        onChange={(e) => setBilingualLangDraft(e.target.value)}
                        aria-label="Secondary language"
                        className="h-7 rounded-md border border-[#E5E7EB] bg-[#FAFAFA] px-2 text-[11px] font-medium text-[#111827] focus:outline-none"
                      >
                        <option value="English">English</option>
                        <option value="Bengali">বাংলা</option>
                        <option value="Romanized Bengali (Banglish)">
                          Banglish
                        </option>
                        <option value="Hindi">Hindi</option>
                        <option value="Arabic">Arabic</option>
                      </select>
                      <button
                        type="button"
                        disabled={isBilingualLoading}
                        onClick={handleToggleBilingual}
                        className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          bilingualEnabled
                            ? "bg-[#111827] text-white"
                            : "border border-[#E5E7EB] bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {bilingualEnabled ? "On" : "Add"}
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isCleaningFillers}
                    onClick={handleCleanFillers}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-[#111827] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-slate-500" />
                    Clean filler words
                  </button>
                </div>

                {transformError && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626]">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{transformError}</span>
                  </div>
                )}
              </section>

              {/* Global Sync & Multi-Format Export */}
              <section className="rounded-2xl border border-[#E5E7EB] bg-white p-5">
                <h2 className="text-sm font-semibold text-[#111827]">
                  Sync & Export
                </h2>

                <div className="mt-3.5">
                  <span className="block text-xs font-medium text-slate-600 mb-1.5">
                    Shift all timestamps
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[-250, -50, 50, 250].map((delta) => (
                      <button
                        key={delta}
                        type="button"
                        onClick={() => shiftAllTiming(delta)}
                        className="rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] py-1.5 text-xs font-mono-code font-medium text-slate-700 hover:bg-slate-100 hover:text-[#111827] transition-colors cursor-pointer"
                      >
                        {delta > 0 ? `+${delta}` : delta}ms
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-4 pt-4 border-t border-[#F3F4F6]">
                  <label
                    htmlFor="export-filename-input"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    File & format
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="export-filename-input"
                      type="text"
                      value={exportFilename}
                      onChange={(e) => setExportFilename(e.target.value)}
                      className="h-9 flex-1 min-w-0 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs font-mono-code text-[#111827] focus:border-[#111827] focus:bg-white focus:outline-none"
                    />
                    <select
                      value={exportFormat}
                      onChange={(e) =>
                        setExportFormat(e.target.value as ExportFormat)
                      }
                      aria-label="Export format"
                      className="h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-mono-code font-medium text-[#111827] focus:border-[#111827] focus:outline-none cursor-pointer"
                    >
                      <option value="srt">.srt</option>
                      <option value="vtt">.vtt</option>
                      <option value="ass">.ass</option>
                      <option value="txt">.txt</option>
                      <option value="json">.json</option>
                    </select>
                  </div>

                  {hasAnySpeakers && (
                    <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeSpeakers}
                        onChange={(e) =>
                          patchActiveProject((p) => ({
                            ...p,
                            includeSpeakers: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#111827]"
                      />
                      Include speaker labels
                    </label>
                  )}

                  <div className="mt-3 space-y-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadFormat(exportFormat)}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#111827] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#1F2937] transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download .{exportFormat}
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadFormat("txt")}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Script (.txt)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(exportFormat)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                      >
                        {copiedState === "copied" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy {exportFormat.toUpperCase()}
                          </>
                        )}
                      </button>
                    </div>

                    {activeProject.mediaType === "video" &&
                      activeProject.audioUrl && (
                        <button
                          type="button"
                          disabled={isBurningVideo}
                          onClick={handleBurnVideo}
                          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-4 py-2 text-xs font-medium text-[#111827] hover:bg-slate-100 disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          {isBurningVideo ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Rendering video ({burnProgress}%)
                            </>
                          ) : (
                            <>
                              <Film className="w-3.5 h-3.5" />
                              Export video with captions
                            </>
                          )}
                        </button>
                      )}
                  </div>
                </div>
              </section>
            </aside>
          </div>
        </main>
      )}
    </div>
  );
}
