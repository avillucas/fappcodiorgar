/**
 * Cliente REST de /api/v1/blog (API PHP en DonWeb) y ejecutor de las
 * herramientas que invoca Gemini Live.
 *
 * Cada herramienta devuelve SIEMPRE un objeto JSON (requisito de
 * toolResponse.functionResponses[].response):
 *   éxito -> { ok: true, ...datos }
 *   error -> { ok: false, error: { status, error, message } }
 * El prompt del sistema (bloque 4) le indica a Gemini cómo explicar cada error.
 *
 * El navegador no conoce el BLOG_API_TOKEN: el servidor autoriza las escrituras
 * con la cookie HttpOnly de sesión del dispositivo vinculado.
 */

import type { EditorSettings } from './settings';
import { EDITOR_HEADERS } from './editorSession';

export type PostStatus = 'borrador' | 'publicado' | 'oculto';

export interface Post {
  id: string;
  title: string;
  date: string;
  header: string;
  featured_image?: string;
  status?: PostStatus;
  markdown_content: string;
}

export interface ApiError {
  status: number;
  error: string;
  message: string;
}

type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; error: ApiError };

const WRITE_FIELDS = ['title', 'date', 'header', 'featured_image', 'status', 'markdown_content'] as const;

async function request<T>(
  settings: EditorSettings,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  id?: string,
  body?: Record<string, unknown>
): Promise<ApiResult<T>> {
  const base = settings.apiBaseUrl.replace(/\/+$/, '');
  const url = id ? `${base}/${encodeURIComponent(id)}` : base;
  // Sin Authorization: el BLOG_API_TOKEN vive sólo en el servidor. Las escrituras
  // se autorizan con la cookie HttpOnly del dispositivo vinculado.
  const headers: Record<string, string> = { ...EDITOR_HEADERS, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    return {
      ok: false,
      error: { status: 0, error: 'Network Error', message: 'No se pudo conectar con el servidor del blog (sin internet o servidor caído).' },
    };
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* respuesta no JSON */
  }

  if (res.ok) return { ok: true, status: res.status, data: data as T };

  const err = (data ?? {}) as Partial<ApiError>;
  return {
    ok: false,
    error: {
      status: res.status,
      error: typeof err.error === 'string' ? err.error : res.statusText || 'Error',
      message: typeof err.message === 'string' ? err.message : `El servidor respondió HTTP ${res.status}.`,
    },
  };
}

function pickWritable(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of WRITE_FIELDS) {
    if (args[field] !== undefined && args[field] !== null) out[field] = args[field];
  }
  return out;
}

const fail = (status: number, error: string, message: string) => ({ ok: false, error: { status, error, message } });

const requireId = (args: Record<string, unknown>) =>
  typeof args.id === 'string' && args.id.trim() !== '' ? args.id.trim() : null;

/** Mensaje corto para la región aria-live mientras corre cada herramienta. */
export const TOOL_PROGRESS: Record<string, string> = {
  listBlogPosts: 'Consultando las notas del blog...',
  getBlogPostById: 'Abriendo la nota...',
  createBlogPost: 'Guardando nota...',
  updateBlogPost: 'Guardando cambios de la nota...',
  deleteBlogPost: 'Eliminando nota...',
};

export async function executeTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  settings: EditorSettings
): Promise<Record<string, unknown>> {
  const args = rawArgs ?? {};

  // Defensa en profundidad: además del prompt, ninguna escritura sale sin
  // que Gemini declare que Silvio la confirmó explícitamente.
  const isWrite = name === 'createBlogPost' || name === 'updateBlogPost' || name === 'deleteBlogPost';
  if (isWrite && args.confirmed !== true) {
    return fail(
      428,
      'Confirmation Required',
      'Antes de guardar o borrar, leé el resumen del cambio y pedile a Silvio una confirmación explícita. Volvé a llamar con confirmed: true sólo después de que diga que sí.'
    );
  }

  switch (name) {
    case 'listBlogPosts': {
      const r = await request<Post[]>(settings, 'GET');
      if (!r.ok) return { ok: false, error: r.error };
      const status = typeof args.status === 'string' ? args.status : '';
      const posts = (Array.isArray(r.data) ? r.data : [])
        .map((p) => ({ ...p, status: p.status ?? 'publicado' }))
        .filter((p) => !status || p.status === status)
        // Sin markdown_content: ahorra tokens; para el texto completo está getBlogPostById.
        .map(({ id, title, date, header, status: st }) => ({ id, title, date, header, status: st }));
      return { ok: true, total: posts.length, posts };
    }

    case 'getBlogPostById': {
      const id = requireId(args);
      if (!id) return fail(400, 'Bad Request', 'Falta el id de la nota.');
      const r = await request<Post>(settings, 'GET', id);
      return r.ok ? { ok: true, post: { ...r.data, status: r.data.status ?? 'publicado' } } : { ok: false, error: r.error };
    }

    case 'createBlogPost': {
      const r = await request<Post>(settings, 'POST', undefined, pickWritable(args));
      return r.ok ? { ok: true, message: 'Nota creada.', post: r.data } : { ok: false, error: r.error };
    }

    case 'updateBlogPost': {
      const id = requireId(args);
      if (!id) return fail(400, 'Bad Request', 'Falta el id de la nota a modificar.');
      const changes = pickWritable(args);
      if (Object.keys(changes).length === 0) return fail(400, 'Bad Request', 'No se indicó ningún cambio.');
      const r = await request<Post>(settings, 'PUT', id, changes);
      return r.ok ? { ok: true, message: 'Nota actualizada.', post: r.data } : { ok: false, error: r.error };
    }

    case 'deleteBlogPost': {
      const id = requireId(args);
      if (!id) return fail(400, 'Bad Request', 'Falta el id de la nota a eliminar.');
      const r = await request<{ success: boolean; message: string }>(settings, 'DELETE', id);
      return r.ok ? { ok: true, ...r.data } : { ok: false, error: r.error };
    }

    default:
      return fail(400, 'Unknown Tool', `La herramienta ${name} no existe.`);
  }
}
