import type { AudioProject } from "../types";
import { DEFAULT_AUDIO_PROJECT } from "../data/presetSrt";

const STORAGE_KEY = "subline_projects_v1";

export function loadSavedProjects(): AudioProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [DEFAULT_AUDIO_PROJECT];
    const parsed = JSON.parse(raw) as AudioProject[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [DEFAULT_AUDIO_PROJECT];
    }

    // Rehydrate safely: blob: URLs from previous browser sessions expire,
    // so mark expired non-default media URLs as empty while preserving all cues & exports.
    const hydrated = parsed.map((proj) => {
      if (proj.isDefaultClip) {
        return {
          ...DEFAULT_AUDIO_PROJECT,
          ...proj,
          audioUrl: DEFAULT_AUDIO_PROJECT.audioUrl,
        };
      }
      if (proj.audioUrl.startsWith("blob:")) {
        return { ...proj, audioUrl: "" };
      }
      return proj;
    });

    const hasDefault = hydrated.some((p) => p.id === DEFAULT_AUDIO_PROJECT.id);
    return hasDefault ? hydrated : [...hydrated, DEFAULT_AUDIO_PROJECT];
  } catch {
    return [DEFAULT_AUDIO_PROJECT];
  }
}

export function saveProjects(projects: AudioProject[]): void {
  try {
    const serializable = projects.slice(0, 25);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota issues quietly
  }
}
