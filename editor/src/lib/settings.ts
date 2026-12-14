/**
 * Preferencias NO secretas del editor, guardadas en el navegador.
 *
 * Los secretos (GEMINI_API_KEY, BLOG_API_TOKEN) ya no pasan por el navegador:
 * viven sólo en el servidor (GitHub Secrets -> api/config.local.php en DonWeb).
 * El modelo de Gemini también lo fija el servidor (EDITOR_GEMINI_MODEL).
 */

export interface EditorSettings {
  apiBaseUrl: string;
  voiceName: string;
  /** Vacío = el modelo elige el idioma. */
  languageCode: string;
}

const STORAGE_KEY = 'fappcodi-editor-settings-v2';
const LEGACY_KEY = 'fappcodi-editor-settings-v1';

export const DEFAULT_SETTINGS: EditorSettings = {
  apiBaseUrl: import.meta.env.VITE_EDITOR_API_BASE_URL || '/api/v1/blog',
  voiceName: import.meta.env.VITE_EDITOR_VOICE_NAME || 'Kore',
  languageCode: import.meta.env.VITE_EDITOR_LANGUAGE_CODE || '',
};

export function loadSettings(): EditorSettings {
  // La versión anterior guardaba claves en localStorage: se eliminan al cargar.
  localStorage.removeItem(LEGACY_KEY);
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<EditorSettings>;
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
  const clean = Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v ?? '').trim()]));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
}

export function clearSettings(): void {
  localStorage.removeItem(STORAGE_KEY);
}
