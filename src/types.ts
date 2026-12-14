export type SectionId = 
  | 'inicio' 
  | 'institucional' 
  | 'programas' 
  | 'laboral' 
  | 'normativas' 
  | 'prensa' 
  | 'blog'
  | 'contacto';

export interface AccessibilitySettings {
  fontSize: 'normal' | 'large' | 'xlarge';
  contrast: 'default' | 'high-contrast-dark' | 'high-contrast-light' | 'monochrome';
  dyslexiaFont: boolean;
  textSpacing: boolean;
  highlightLinks: boolean;
  readingMask: boolean;
  speechRate: number;
}

export interface JobPosting {
  id: string;
  title: string;
  company: string;
  location: string;
  workMode: 'Presencial' | 'Híbrido' | 'Remoto';
  area: string;
  description: string;
  adaptations: string[];
  publishedDate: string;
}

export interface ProvinceCUDInfo {
  id: string;
  name: string;
  region: 'Centro' | 'NOA' | 'NEA' | 'Cuyo' | 'Patagonia';
  organism: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  instructions: string;
}

export interface PressItem {
  id: string;
  title: string;
  media: string;
  date: string;
  excerpt: string;
  fullText: string;
  category: 'Entrevista' | 'Inclukiosco' | 'Institucional' | 'Inclusión Laboral';
  highlightQuote?: string;
  linkText?: string;
  url?: string;
  imageUrl?: string;
  author?: string;
}

export type PostStatus = 'borrador' | 'publicado' | 'oculto';

/** Entidad Post del blog (contrato /api/v1/blog y public/data/posts.json). */
export interface Post {
  id: string;
  title: string;
  /** ISO 8601 YYYY-MM-DD */
  date: string;
  /** Copete / sinopsis */
  header: string;
  featured_image?: string;
  /** Posts previos sin status se consideran publicados. */
  status?: PostStatus;
  markdown_content: string;
}
