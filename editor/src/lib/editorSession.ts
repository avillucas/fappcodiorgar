/**
 * Sesión del dispositivo con el servidor de FAPPCODI (DonWeb).
 *
 * El navegador NO guarda ningún secreto: la vinculación deja una cookie
 * HttpOnly (inaccesible para JavaScript) y el servidor, con esa cookie,
 * entrega tokens efímeros de Gemini y autoriza las escrituras del blog.
 * La GEMINI_API_KEY y el BLOG_API_TOKEN viven sólo en el servidor.
 */

const BASE = '/api/v1/editor';

/** Encabezado que exige el servidor en toda petición del editor (anti-CSRF). */
export const EDITOR_HEADERS = { 'X-Editor-Request': '1' } as const;

export interface GeminiAccess {
  token: string;
  model: string;
  expireTime: string;
  newSessionExpireTime: string;
}

export class EditorApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { ...EDITOR_HEADERS, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new EditorApiError(0, 'No se pudo conectar con el servidor de FAPPCODI. Revisá la conexión a internet.');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new EditorApiError(res.status, typeof data.message === 'string' ? data.message : `Error HTTP ${res.status}.`);
  }
  return data as T;
}

export async function checkSession(): Promise<boolean> {
  try {
    const r = await call<{ authenticated: boolean }>('session', 'GET');
    return r.authenticated === true;
  } catch {
    return false;
  }
}

export async function linkDevice(password: string): Promise<void> {
  await call('login', 'POST', { password });
}

export async function unlinkDevice(): Promise<void> {
  await call('logout', 'POST');
}

/** Token efímero de un solo uso para abrir UNA sesión de Gemini Live. */
export function fetchGeminiAccess(): Promise<GeminiAccess> {
  return call<GeminiAccess>('gemini-token', 'POST');
}
