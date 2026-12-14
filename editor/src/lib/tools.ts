/**
 * functionDeclarations para Gemini Live, alineadas con el contrato OpenAPI de
 * /api/v1/blog (operationId = name). Los tipos usan el enum Schema de Gemini.
 *
 * Las operaciones de escritura agregan `confirmed` (no se envía a la API):
 * el cliente rechaza la llamada si Silvio no confirmó explícitamente.
 */

const STATUS_SCHEMA = {
  type: 'STRING',
  enum: ['borrador', 'publicado', 'oculto'],
  description:
    'Estado de la nota. "publicado": visible en la web. "borrador": guardada sin publicar, en preparación. "oculto": retirada de la web sin borrarla.',
};

const CONFIRMED_SCHEMA = {
  type: 'BOOLEAN',
  description:
    'true SÓLO si, en este mismo turno de la conversación, leíste el resumen del cambio a Silvio y él respondió explícitamente que sí. Nunca lo supongas.',
};

const POST_FIELDS = {
  title: { type: 'STRING', description: 'Título de la nota, breve y claro.' },
  date: { type: 'STRING', description: 'Fecha de publicación en formato YYYY-MM-DD. Si Silvio no indica otra, la fecha de hoy.' },
  header: { type: 'STRING', description: 'Copete: una o dos oraciones que resumen la nota.' },
  featured_image: { type: 'STRING', description: 'URL absoluta de la imagen destacada. Cadena vacía "" si no hay.' },
  status: STATUS_SCHEMA,
  markdown_content: {
    type: 'STRING',
    description: 'Cuerpo completo de la nota en Markdown estándar (párrafos, ## subtítulos, listas, **negrita**, [enlaces](url)).',
  },
};

export const FUNCTION_DECLARATIONS = [
  {
    name: 'listBlogPosts',
    description:
      'GET /api/v1/blog. Lista las notas del blog (id, título, fecha, copete y estado; sin el cuerpo). Usala para buscar una nota por su título antes de abrirla, editarla o borrarla.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: { ...STATUS_SCHEMA, description: 'Opcional: filtrar por estado.' },
      },
    },
  },
  {
    name: 'getBlogPostById',
    description: 'GET /api/v1/blog/{id}. Obtiene una nota completa, incluido el cuerpo en Markdown.',
    parameters: {
      type: 'OBJECT',
      properties: { id: { type: 'STRING', description: 'id de la nota (obtenido con listBlogPosts).' } },
      required: ['id'],
    },
  },
  {
    name: 'createBlogPost',
    description:
      'POST /api/v1/blog. Crea una nota nueva. Requiere title, date, header y markdown_content, y confirmación explícita previa de Silvio.',
    parameters: {
      type: 'OBJECT',
      properties: { ...POST_FIELDS, confirmed: CONFIRMED_SCHEMA },
      required: ['title', 'date', 'header', 'markdown_content', 'confirmed'],
    },
  },
  {
    name: 'updateBlogPost',
    description:
      'PUT /api/v1/blog/{id}. Modifica una nota existente. Enviá sólo los campos que cambian (por ejemplo sólo status para ocultarla, publicarla o pasarla a borrador). Requiere confirmación explícita previa.',
    parameters: {
      type: 'OBJECT',
      properties: { id: { type: 'STRING', description: 'id de la nota a modificar.' }, ...POST_FIELDS, confirmed: CONFIRMED_SCHEMA },
      required: ['id', 'confirmed'],
    },
  },
  {
    name: 'deleteBlogPost',
    description:
      'DELETE /api/v1/blog/{id}. Borra una nota DEFINITIVAMENTE (no se puede deshacer). Antes, ofrecé ocultarla como alternativa y pedí confirmación explícita.',
    parameters: {
      type: 'OBJECT',
      properties: { id: { type: 'STRING', description: 'id de la nota a borrar.' }, confirmed: CONFIRMED_SCHEMA },
      required: ['id', 'confirmed'],
    },
  },
];
