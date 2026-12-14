import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PenLine, Clock, ArrowRight, RefreshCw, X, ImageOff, AlertCircle } from 'lucide-react';
import { Post } from '../types';
import { fetchPublishedPosts, formatPostDate, renderMarkdown } from '../utils/blog';

export const BlogSection: React.FC = () => {
  const [posts, setPosts] = useState<Post[]>([]);
  const [selected, setSelected] = useState<Post | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const loadPosts = async (signal?: AbortSignal) => {
    setIsLoading(true);
    setError(null);
    try {
      setPosts(await fetchPublishedPosts(signal));
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        console.warn('Error cargando el blog:', err);
        setError('No pudimos cargar las publicaciones. Intentá nuevamente en unos minutos.');
      }
    } finally {
      if (!signal?.aborted) setIsLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    loadPosts(controller.signal);
    return () => controller.abort();
  }, []);

  // Cerrar con Escape y mover el foco al diálogo al abrirlo.
  useEffect(() => {
    if (!selected) return;
    closeButtonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const selectedHtml = useMemo(
    () => (selected ? renderMarkdown(selected.markdown_content) : ''),
    [selected]
  );

  return (
    <div className="space-y-10 pb-16">
      <div className="border-b border-slate-200 pb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-sky-100 text-sky-800 text-xs font-bold rounded-full mb-3">
            <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Blog institucional</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight">
            Novedades de FAPPCODI
          </h1>
          <p className="text-slate-600 text-base sm:text-lg mt-2 max-w-3xl">
            Artículos, actividades y novedades sobre inclusión de personas con discapacidad.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadPosts()}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>{isLoading ? 'Actualizando...' : 'Actualizar'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {!isLoading && !error && posts.length === 0 && (
        <p className="text-slate-600 text-sm">Todavía no hay publicaciones en el blog.</p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" aria-busy={isLoading}>
        {posts.map(post => (
          <article
            key={post.id}
            className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col justify-between"
          >
            <div>
              <div className="w-full h-44 overflow-hidden bg-slate-100 border-b border-slate-100">
                {post.featured_image ? (
                  <img
                    src={post.featured_image}
                    alt=""
                    loading="lazy"
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400" aria-hidden="true">
                    <ImageOff className="w-8 h-8" />
                  </div>
                )}
              </div>
              <div className="p-6 space-y-3">
                <span className="text-[11px] text-slate-500 font-mono flex items-center gap-1">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <time dateTime={post.date}>{formatPostDate(post.date)}</time>
                </span>
                <h2 className="text-base font-bold text-slate-900 leading-snug">{post.title}</h2>
                <p className="text-slate-600 text-sm leading-relaxed">{post.header}</p>
              </div>
            </div>
            <div className="p-6 pt-0">
              <button
                type="button"
                onClick={() => setSelected(post)}
                className="text-xs font-bold text-sky-700 hover:text-sky-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Leer artículo<span className="sr-only">: {post.title}</span></span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </article>
        ))}
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="blog-post-title"
          onClick={e => e.target === e.currentTarget && setSelected(null)}
        >
          <article className="bg-white rounded-2xl max-w-3xl w-full p-6 sm:p-8 space-y-4 shadow-2xl border border-slate-200 max-h-[85vh] overflow-y-auto relative">
            <button
              ref={closeButtonRef}
              type="button"
              onClick={() => setSelected(null)}
              className="absolute top-4 right-4 text-slate-500 hover:text-slate-900 bg-slate-100 p-2 rounded-lg cursor-pointer"
              aria-label="Cerrar artículo"
            >
              <X className="w-4 h-4" />
            </button>

            <time dateTime={selected.date} className="text-xs text-slate-500 font-mono block">
              {formatPostDate(selected.date)}
            </time>
            <h2 id="blog-post-title" className="text-2xl sm:text-3xl font-bold text-slate-900 leading-snug pr-10">
              {selected.title}
            </h2>
            <p className="text-slate-700 text-base font-medium leading-relaxed">{selected.header}</p>

            {selected.featured_image && (
              <img
                src={selected.featured_image}
                alt=""
                className="w-full max-h-80 object-cover rounded-xl border border-slate-200"
                referrerPolicy="no-referrer"
              />
            )}

            {/* HTML generado desde Markdown y sanitizado con DOMPurify en renderMarkdown() */}
            <div className="blog-content pt-2" dangerouslySetInnerHTML={{ __html: selectedHtml }} />
          </article>
        </div>
      )}
    </div>
  );
};
