import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const app = express();
app.use(express.json({ limit: "30mb" }));

interface RawCue {
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string;
}

function sanitizeCues(rawCues: RawCue[], maxDurationMs?: number): RawCue[] {
  const cleaned = rawCues
    .filter(
      (c) =>
        typeof c.startMs === "number" &&
        typeof c.endMs === "number" &&
        typeof c.text === "string" &&
        c.text.trim().length > 0
    )
    .map((c) => {
      const startMs = Math.max(0, Math.round(c.startMs));
      let endMs = Math.max(startMs + 250, Math.round(c.endMs));
      if (maxDurationMs && maxDurationMs > 0) {
        endMs = Math.min(endMs, Math.round(maxDurationMs));
      }
      const speaker =
        typeof c.speaker === "string" && c.speaker.trim().length > 0
          ? c.speaker.trim()
          : undefined;
      return {
        startMs,
        endMs: Math.max(startMs + 200, endMs),
        text: c.text.trim(),
        ...(speaker ? { speaker } : {}),
      };
    })
    .sort((a, b) => a.startMs - b.startMs);

  // Prevent overlaps cleanly
  for (let i = 0; i < cleaned.length - 1; i++) {
    if (cleaned[i].endMs > cleaned[i + 1].startMs) {
      cleaned[i].endMs = Math.max(
        cleaned[i].startMs + 200,
        cleaned[i + 1].startMs - 20
      );
    }
  }
  return cleaned;
}

function reflowServerCues(
  cues: RawCue[],
  maxWordsPerLine: number | null,
  maxLinesPerCue: 1 | 2
): RawCue[] {
  if (!maxWordsPerLine || maxWordsPerLine <= 0) return cues;
  const maxWordsPerCue = maxWordsPerLine * maxLinesPerCue;
  const result: RawCue[] = [];

  for (const cue of cues) {
    const words = cue.text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    if (words.length === 0) continue;

    if (words.length <= maxWordsPerCue) {
      const lines: string[] = [];
      for (let i = 0; i < words.length; i += maxWordsPerLine) {
        lines.push(words.slice(i, i + maxWordsPerLine).join(" "));
      }
      result.push({
        startMs: cue.startMs,
        endMs: cue.endMs,
        text: lines.slice(0, maxLinesPerCue).join("\n"),
        ...(cue.speaker ? { speaker: cue.speaker } : {}),
      });
      continue;
    }

    const chunks: string[][] = [];
    for (let i = 0; i < words.length; i += maxWordsPerCue) {
      chunks.push(words.slice(i, i + maxWordsPerCue));
    }
    const totalChars = chunks.reduce((sum, ch) => sum + ch.join(" ").length, 0);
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
        startMs: cursorMs,
        endMs: Math.max(cursorMs + 200, chunkEnd),
        text: lines.slice(0, maxLinesPerCue).join("\n"),
        ...(cue.speaker ? { speaker: cue.speaker } : {}),
      });
      cursorMs = Math.min(cue.endMs - 200, chunkEnd + 10);
    });
  }

  return result;
}

app.post("/api/generate-srt", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const {
      audioBase64,
      mimeType,
      durationSec,
      pacing = "balanced",
      languageHint = "",
      maxWordsPerLine = null,
      maxLinesPerCue = 1,
      detectSpeakers = false,
      customVocabulary = "",
      cleanFillers = false,
    } = req.body as {
      audioBase64?: string;
      mimeType?: string;
      durationSec?: number;
      pacing?: "snappy" | "balanced" | "standard";
      languageHint?: string;
      maxWordsPerLine?: number | null;
      maxLinesPerCue?: 1 | 2;
      detectSpeakers?: boolean;
      customVocabulary?: string;
      cleanFillers?: boolean;
    };

    if (!audioBase64 || !mimeType) {
      res.status(400).json({ error: "Missing media data or MIME type." });
      return;
    }

    const mediaPart = {
      inlineData: {
        mimeType,
        data: audioBase64,
      },
    };

    // Step 1: High-accuracy verbatim transcription via gemini-3.5-transcribe for audio inputs
    let verbatimTranscript = "";
    if (!mimeType.startsWith("video/")) {
      try {
        const transcribeResp = await ai.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
            parts: [
              mediaPart,
              {
                text: "Transcribe this audio accurately in its original spoken language with proper punctuation.",
              },
            ],
          },
        });
        verbatimTranscript = (transcribeResp.text ?? "").trim();
      } catch {
        verbatimTranscript = "";
      }
    }

    const pacingGuide =
      pacing === "snappy"
        ? "Short, punchy cues ideal for Reels/TikTok/Shorts (1.0s to 2.5s per cue)."
        : pacing === "standard"
        ? "Complete natural sentences (2.5s to 6.0s per cue)."
        : "Balanced phrases broken at natural breaths and pauses (1.2s to 3.8s per cue).";

    const wordGuide =
      typeof maxWordsPerLine === "number" && maxWordsPerLine > 0
        ? `Strict formatting rule: Use at most ${maxWordsPerLine} words per line and at most ${maxLinesPerCue === 2 ? 2 : 1} line(s) per cue.`
        : `Keep lines concise (max ${maxLinesPerCue === 2 ? 2 : 1} line(s) per cue).`;

    const durationNote =
      typeof durationSec === "number" && durationSec > 0
        ? `Exact duration is ${durationSec.toFixed(3)} seconds (${Math.round(durationSec * 1000)} ms). Every timestamp MUST fall strictly between 0 and ${Math.round(durationSec * 1000)} ms.`
        : "Ensure timestamps match the real spoken onset and offset in milliseconds.";

    const vocabNote = customVocabulary.trim()
      ? `Custom dictionary / exact spelling lock — whenever these terms or names are spoken, spell them EXACTLY as written: ${customVocabulary.trim()}.`
      : "";

    const speakerNote = detectSpeakers
      ? `Identify distinct speakers and set "speaker" on each cue (e.g. "Speaker 1", "Speaker 2").`
      : `Omit speaker labels or leave "speaker" empty.`;

    const fillerNote = cleanFillers
      ? "Clean spoken filler sounds and verbal hesitations (e.g., uh, um, ah, উম্ম, আহ্) while keeping exact meaning intact."
      : "";

    const alignmentPrompt = [
      "Listen carefully to the spoken audio track and produce millisecond-accurate SRT subtitle segments.",
      durationNote,
      `Subtitle pacing style: ${pacingGuide}`,
      wordGuide,
      vocabNote,
      speakerNote,
      fillerNote,
      languageHint
        ? `Preferred output script/language: ${languageHint}`
        : "Keep the exact spoken language and script used in the audio.",
      verbatimTranscript
        ? `Reference verbatim transcript:\n"""\n${verbatimTranscript}\n"""`
        : "",
      "Return ONLY a JSON array of cue objects with startMs (integer milliseconds), endMs (integer milliseconds), text (clean subtitle text), and optional speaker. Do not overlap timestamps.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: {
        parts: [mediaPart, { text: alignmentPrompt }],
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              startMs: {
                type: Type.INTEGER,
                description: "Start time in milliseconds",
              },
              endMs: {
                type: Type.INTEGER,
                description: "End time in milliseconds",
              },
              text: {
                type: Type.STRING,
                description: "Subtitle text for this cue",
              },
              speaker: {
                type: Type.STRING,
                description: "Optional speaker label such as Speaker 1",
              },
            },
            required: ["startMs", "endMs", "text"],
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? "[]").trim()) as RawCue[];
    const sanitized = sanitizeCues(
      parsed,
      typeof durationSec === "number" ? durationSec * 1000 : undefined
    );
    const cues = reflowServerCues(
      sanitized,
      typeof maxWordsPerLine === "number" ? maxWordsPerLine : null,
      maxLinesPerCue === 2 ? 2 : 1
    );

    if (cues.length === 0) {
      res.status(422).json({
        error: "Could not detect speech segments in this media file.",
      });
      return;
    }

    res.json({ cues, transcript: verbatimTranscript });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to generate SRT subtitles.";
    console.error("Error in /api/generate-srt:", err);
    res.status(500).json({ error: message });
  }
});

app.post("/api/transform-cues", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const { cues, targetStyle } = req.body as {
      cues?: Array<{ id: string; startMs: number; endMs: number; text: string }>;
      targetStyle?: "bengali" | "mixed" | "english" | "banglish";
    };

    if (!Array.isArray(cues) || cues.length === 0 || !targetStyle) {
      res.status(400).json({ error: "Missing cues or targetStyle." });
      return;
    }

    const styleInstructions: Record<string, string> = {
      bengali:
        "Rewrite every cue in crisp, natural Bengali script (বাংলা). Keep exact meaning and concise subtitle length.",
      mixed:
        "Rewrite every cue in natural Bangladeshi social-media Bengali mixed with clean English brand/technical terms (e.g., Signal, Account, Market Breakdown, Smart Trade, Telegram channel).",
      english:
        "Translate every cue into crisp, natural, punchy English subtitles.",
      banglish:
        "Transliterate/write every cue in clean, easy-to-read Romanized Bengali (Banglish) suitable for social media captions.",
    };

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `${styleInstructions[targetStyle] ?? styleInstructions.bengali}\n\nPreserve the exact number of cues (${cues.length}) and each cue's id.\n\nInput cues JSON:\n${JSON.stringify(
        cues.map((c) => ({ id: c.id, text: c.text }))
      )}`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              text: { type: Type.STRING },
            },
            required: ["id", "text"],
          },
        },
      },
    });

    const transformed = JSON.parse((response.text ?? "[]").trim()) as Array<{
      id: string;
      text: string;
    }>;

    const textById = new Map(transformed.map((item) => [item.id, item.text]));
    const updatedCues = cues.map((cue, idx) => ({
      ...cue,
      text: (textById.get(cue.id) ?? transformed[idx]?.text ?? cue.text).trim(),
    }));

    res.json({ cues: updatedCues });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to adapt subtitle script.";
    console.error("Error in /api/transform-cues:", err);
    res.status(500).json({ error: message });
  }
});

app.post("/api/clean-fillers", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const { cues } = req.body as {
      cues?: Array<{ id: string; text: string }>;
    };

    if (!Array.isArray(cues) || cues.length === 0) {
      res.status(400).json({ error: "Missing cues." });
      return;
    }

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Remove spoken filler words, false starts, and verbal stumbles (such as "uh", "um", "ah", "you know", "উম্ম", "আহ্", "ইয়ে") from each subtitle cue while keeping the exact core meaning, language, and punctuation crisp. Preserve every cue id.\n\nInput:\n${JSON.stringify(
        cues.map((c) => ({ id: c.id, text: c.text }))
      )}`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              text: { type: Type.STRING },
            },
            required: ["id", "text"],
          },
        },
      },
    });

    const cleaned = JSON.parse((response.text ?? "[]").trim()) as Array<{
      id: string;
      text: string;
    }>;
    const byId = new Map(cleaned.map((c) => [c.id, c.text]));
    res.json({
      cues: cues.map((c, idx) => ({
        ...c,
        text: (byId.get(c.id) ?? cleaned[idx]?.text ?? c.text).trim(),
      })),
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to clean filler words.";
    console.error("Error in /api/clean-fillers:", err);
    res.status(500).json({ error: message });
  }
});

app.post("/api/bilingual-cues", async (req, res) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          "GEMINI_API_KEY is not configured. Please add it in Settings > Secrets.",
      });
      return;
    }

    const { cues, secondaryLang = "English" } = req.body as {
      cues?: Array<{ id: string; text: string }>;
      secondaryLang?: string;
    };

    if (!Array.isArray(cues) || cues.length === 0) {
      res.status(400).json({ error: "Missing cues." });
      return;
    }

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `Translate each subtitle cue concisely into ${secondaryLang} as a companion second subtitle line. Keep translations brief and natural so both lines fit cleanly on screen. Preserve every cue id.\n\nInput:\n${JSON.stringify(
        cues.map((c) => ({ id: c.id, text: c.text }))
      )}`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              secondaryText: { type: Type.STRING },
            },
            required: ["id", "secondaryText"],
          },
        },
      },
    });

    const translated = JSON.parse((response.text ?? "[]").trim()) as Array<{
      id: string;
      secondaryText: string;
    }>;
    const byId = new Map(translated.map((c) => [c.id, c.secondaryText]));
    res.json({
      cues: cues.map((c, idx) => ({
        ...c,
        secondaryText: (
          byId.get(c.id) ??
          translated[idx]?.secondaryText ??
          ""
        ).trim(),
      })),
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to generate bilingual lines.";
    console.error("Error in /api/bilingual-cues:", err);
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`SubCraft server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
