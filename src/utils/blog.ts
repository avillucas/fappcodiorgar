import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { Post } from '../types';

/** JSON público que escribe la API /api/v1/blog en el servidor (sin autenticación). */
export const POSTS_URL = '/data/posts.json';

/** Posts sin `status` (anteriores al campo) se consideran publicados. */
export const isPublished = (post: Post): boolean => (post.status ?? 'publicado') === 'publicado';

const isPost = (value: unknown): value is Post => {
  if (!value || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return typeof p.id === 'string' && typeof p.title === 'string' && typeof p.markdown_content === 'string';
};

/** Descarga posts.json y devuelve sólo los publicados, del más reciente al más antiguo. */
export async function fetchPublishedPosts(signal?: AbortSignal): Promise<Post[]> {
  const res = await fetch(`${POSTS_URL}?_t=${Date.now()}`, { cache: 'no-store', signal });
  // Sin posts.json todavía (servidor recién desplegado o dev local): blog vacío.
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`No se pudo cargar el blog (HTTP ${res.status})`);
  // Un fallback del SPA (index.html con 200) también significa que no hay posts.
  if (!(res.headers.get('content-type') ?? '').includes('json')) return [];
  const data: unknown = await res.json();
  if (!Array.isArray(data)) return [];
  return data
    .filter(isPost)
    .filter(isPublished)
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
}

let hooksInstalled = false;

/** Convierte Markdown a HTML sanitizado (sin scripts, handlers ni URLs javascript:). */
export function renderMarkdown(markdown: string): string {
  if (!hooksInstalled) {
    // Los links externos abren en otra pestaña sin acceso a window.opener.
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A' && /^https?:\/\//i.test(node.getAttribute('href') ?? '')) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
      if (node.tagName === 'IMG') {
        node.setAttribute('loading', 'lazy');
        node.setAttribute('referrerpolicy', 'no-referrer');
      }
    });
    hooksInstalled = true;
  }
  const html = marked.parse(markdown ?? '', { async: false, gfm: true, breaks: false }) as string;
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, ADD_ATTR: ['target'] });
}

/** "2026-12-13" -> "13 de diciembre de 2026" (sin corrimiento por zona horaria). */
export function formatPostDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return date ?? '';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
}
