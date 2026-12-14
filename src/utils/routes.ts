import { SectionId } from '../types';

/**
 * URL de cada sección del portal (enlaces directos, p. ej. https://fappcodi.org.ar/blog).
 * Apache (public/.htaccess) y nginx devuelven index.html para estas rutas;
 * la app elige la sección a partir de la URL.
 */
export const SECTION_PATHS: Record<SectionId, string> = {
  inicio: '/',
  institucional: '/institucional',
  programas: '/servicios',
  laboral: '/insercion-laboral',
  normativas: '/normativa-cud',
  prensa: '/prensa',
  blog: '/blog',
  contacto: '/contacto',
};

const SECTION_TITLES: Record<SectionId, string> = {
  inicio: 'Portal Institucional y Accesible',
  institucional: 'Institucional',
  programas: 'Servicios y Programas',
  laboral: 'Inserción Laboral',
  normativas: 'Normativa y CUD',
  prensa: 'Prensa',
  blog: 'Blog',
  contacto: 'Contacto',
};

/** "/blog", "/blog/", "/Blog" o "/blog/una-nota" -> 'blog'. Rutas desconocidas -> 'inicio'. */
export function sectionFromPath(pathname: string): SectionId {
  const first = '/' + (pathname.toLowerCase().split('/').filter(Boolean)[0] ?? '');
  for (const [section, path] of Object.entries(SECTION_PATHS) as [SectionId, string][]) {
    // También se acepta el id interno como alias (/programas, /laboral, /normativas).
    if (path === first || `/${section}` === first) return section;
  }
  return 'inicio';
}

/** El lector de pantalla anuncia el título al cambiar de sección. */
export function documentTitle(section: SectionId): string {
  return `FAPPCODI - ${SECTION_TITLES[section]}`;
}
