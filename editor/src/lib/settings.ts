/**
 * Configuración del editor, guardada sólo en el navegador del dispositivo de Silvio.
 *
 * Los SECRETOS (GEMINI_API_KEY de Silvio y BLOG_API_TOKEN) los carga el equipo
 * técnico una vez desde el panel de configuración: nunca vienen de variables
 * VITE_* porque todo lo VITE_* queda publicado dentro del bundle.
 * Sólo los valores no secretos admiten un default en tiempo de build.
 */

export interface EditorSettings {
  geminiApiKey: string;
  blogApiToken: string;
  apiBaseUrl: string;
  model: string;
  voiceName: string;
  /** Vacío = el modelo elige el idioma (los modelos 2.5 no aceptan languageCode). */
  languageCode: string;
}

const STORAGE_KEY = 'fappcodi-editor-settings-v1';

export const DEFAULT_SETTINGS: EditorSettings = {
  geminiApiKey: '',
  blogApiToken: '',
  apiBaseUrl: import.meta.env.VITE_EDITOR_API_BASE_URL || '/api/v1/blog',
  model: import.meta.env.VITE_EDITOR_GEMINI_MODEL || 'gemini-4-live',
  voiceName: import.meta.env.VITE_EDITOR_VOICE_NAME || 'Kore',
  languageCode: import.meta.env.VITE_EDITOR_LANGUAGE_CODE || '',
};

export function loadSettings(): EditorSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const stored = JSON.parse(raw) as Partial<EditorSettings>;
    const merged = { ...DEFAULT_SETTINGS };
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof EditorSettings)[]) {
      if (typeof stored[key] === 'string') merged[key] = stored[key] as string;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: EditorSettings): void {
  const clean = Object.fromEntries(
    Object.entries(settings).map(([k, v]) => [k, String(v ?? '').trim()])
  ) as unknown as EditorSettings;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
}

export function clearSettings(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function isConfigured(s: EditorSettings): boolean {
  return Boolean(s.geminiApiKey && s.blogApiToken && s.apiBaseUrl && s.model);
}
