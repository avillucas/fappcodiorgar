# FAPPCODI — Portal institucional, blog y editor por voz

Sitio web de la **Fundación Argentina para las Personas con Discapacidad
(FAPPCODI)**, publicado en [fappcodi.org.ar](https://fappcodi.org.ar).

El proyecto reúne tres piezas:

| Pieza | Para quién | Dónde |
| --- | --- | --- |
| **Portal institucional accesible** | Público general | `/` |
| **Blog** con API REST | Lectores del sitio y agentes de IA autorizados | `/` (sección Blog) y `/api/v1/blog` |
| **Editor por voz** (PWA con Gemini Live) | Silvio Cataña, que es ciego, para gestionar el blog hablando | `/editor/` |

---

## Índice

1. [Arquitectura](#arquitectura)
2. [Estructura del repositorio](#estructura-del-repositorio)
3. [Portal institucional](#portal-institucional)
4. [Blog y API REST](#blog-y-api-rest)
5. [Editor por voz](#editor-por-voz)
6. [Desarrollo local](#desarrollo-local)
7. [Despliegue](#despliegue)
8. [Secretos y seguridad](#secretos-y-seguridad)
9. [Operación y mantenimiento](#operación-y-mantenimiento)
10. [Documentación relacionada](#documentación-relacionada)

---

## Arquitectura

```
                         fappcodi.org.ar  (DonWeb / Ferozo: Apache + PHP)
 ┌─────────────────────────────────────────────────────────────────────────┐
 │  /                 Portal React (estático, compilado con Vite)          │
 │  /editor/          Editor por voz (PWA, mismo build)                    │
 │  /data/posts.json  Posts del blog (lo escribe la API, vive en el server)│
 │  /api/v1/blog      API REST del blog (PHP)                              │
 │  /api/v1/editor    Sesión del editor + tokens efímeros de Gemini (PHP)  │
 └─────────────────────────────────────────────────────────────────────────┘
        ▲                         ▲                          │
        │ push a main             │ HTTPS                    │ token efímero
 GitHub Actions             Navegador / agente IA            ▼
 (build + FTP)                                        Gemini Live API (Google)
```

- **Frontend:** React 19, TypeScript, Vite 8 y Tailwind CSS 4. Vite compila dos páginas
  en un solo build: `index.html` (portal) y `editor/index.html` (editor por voz).
- **Backend:** PHP 8 sin dependencias, en el hosting compartido de DonWeb.
  No hay base de datos: los posts se guardan en `data/posts.json` con escritura
  atómica y bloqueo de archivo.
- **Despliegue:** GitHub Actions compila y sube `dist/` por FTP en cada push a `main`.

---

## Estructura del repositorio

```
├── index.html                  Entrada del portal
├── src/                        Portal React
│   ├── App.tsx                 Navegación por secciones y accesibilidad global
│   ├── components/             Secciones (Inicio, Institucional, Prensa, Blog, …)
│   ├── data/                   Contenido estático (datos institucionales, prensa)
│   └── utils/                  Analytics (GTM) y utilidades del blog
├── editor/                     Editor por voz (ver editor/README.md)
│   ├── index.html
│   └── src/                    App, audio (PCM), cliente Gemini Live, herramientas
├── public/                     Se copia tal cual a dist/
│   ├── .htaccess               Ruteo de Apache (SPA + API) y caché
│   ├── api/                    Backend PHP
│   │   ├── lib/bootstrap.php   Configuración, autenticación, sesión, límites
│   │   └── v1/
│   │       ├── blog/index.php  API REST del blog
│   │       └── editor/index.php  Vinculación del dispositivo y tokens de Gemini
│   ├── data/prensa.json        Notas de prensa
│   └── editor/                 Manifest PWA, íconos y AudioWorklet
├── docker/nginx/default.conf   nginx del entorno local (sirve dist/ y deriva la API a php-fpm)
├── docker-compose.yml          Entorno local: web (nginx) + php-fpm 8.4
├── ssh/                        Scripts de despliegue local/producción y guía de secretos
└── .github/workflows/deploy.yml  Build + despliegue a DonWeb
```

---

## Portal institucional

Sitio de una sola página con estas secciones: **Inicio, Institucional, Servicios y
Programas, Inserción Laboral, Normativa y CUD, Prensa, Blog y Contacto**.

Cada sección tiene un **enlace directo**: `/blog`, `/prensa`, `/institucional`,
`/servicios`, `/insercion-laboral`, `/normativa-cud` y `/contacto`. Las rutas están
definidas en [src/utils/routes.ts](src/utils/routes.ts). El `.htaccess` sirve
`index.html` para esas rutas y la app abre la sección según la URL. Además, la
dirección se actualiza al navegar, funcionan los botones atrás/adelante y el
título de la pestaña cambia con cada sección.

La accesibilidad es un requisito central. La barra superior permite:

- cambiar el tamaño de texto y el contraste (alto contraste claro u oscuro, monocromo);
- usar una tipografía para dislexia, aumentar el espaciado y resaltar los enlaces;
- activar una máscara de lectura y leer en voz alta la sección actual (síntesis de voz `es-AR`).

Además incluye un salto al contenido principal, navegación completa por teclado
y etiquetas ARIA.

**Blog en el portal:** la sección Blog lee `/data/posts.json`, muestra solo las notas
con estado `"publicado"` (las notas sin estado cuentan como publicadas) y
convierte el Markdown a HTML seguro con `marked` y `DOMPurify`.

---

## Blog y API REST

### Modelo `Post`

| Campo | Tipo | Requerido | Descripción |
| --- | --- | --- | --- |
| `id` | string | Lo genera el servidor | Slug semántico a partir del título |
| `title` | string | Sí | Título |
| `date` | string `YYYY-MM-DD` | Sí (por defecto, hoy) | Fecha de publicación |
| `header` | string | Sí | Copete o bajada |
| `featured_image` | string | No (`""`) | URL absoluta de la imagen destacada |
| `status` | `"borrador"` \| `"publicado"` \| `"oculto"` | No (`"publicado"`) | Visibilidad en el sitio |
| `markdown_content` | string | Sí | Cuerpo en Markdown estándar |

Estados:
- **publicado:** visible en el sitio.
- **borrador:** guardado, sin publicar.
- **oculto:** retirado del sitio sin borrarlo.

### Endpoints (`/api/v1/blog`)

| Método | Ruta | Operación | Autenticación | Respuestas |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/blog` | `listBlogPosts` | Pública | 200 |
| GET | `/api/v1/blog/{id}` | `getBlogPostById` | Pública | 200, 404 |
| POST | `/api/v1/blog` | `createBlogPost` | Requerida | 201, 400, 401 |
| PUT | `/api/v1/blog/{id}` | `updateBlogPost` (acepta cambios parciales, p. ej. solo `status`) | Requerida | 200, 400, 401, 404 |
| DELETE | `/api/v1/blog/{id}` | `deleteBlogPost` | Requerida | 200, 401, 404 |

Los errores siempre tienen la forma `{ "error": "...", "message": "..." }`.

**Autenticación de escrituras.** Se acepta una de estas dos opciones:
- `Authorization: Bearer <BLOG_API_TOKEN>`, para agentes o integraciones. Se compara en
  tiempo constante y admite también `BLOG_API_TOKEN_PREVIOUS` durante una rotación.
- La cookie de sesión del editor por voz, más el encabezado `X-Editor-Request: 1`.

### Ejemplos con `curl`

```sh
B=https://fappcodi.org.ar/api/v1/blog
TOKEN='<BLOG_API_TOKEN>'

# Listar y leer
curl -s $B
curl -s $B/jornada-de-inclusion

# Crear (201)
curl -s -X POST $B -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Jornada de Inclusión","date":"2026-12-14","header":"Copete","markdown_content":"## Detalle\n\nTexto..."}'

# Ocultar sin borrar (200)
curl -s -X PUT $B/jornada-de-inclusion -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"status":"oculto"}'

# Borrar (200)
curl -s -X DELETE $B/jornada-de-inclusion -H "Authorization: Bearer $TOKEN"

# Token inválido (401)
curl -s -X POST $B -H 'Authorization: Bearer invalido' -H 'Content-Type: application/json' -d '{}'
```

### Persistencia

Los posts viven **solo en el servidor**, en `data/posts.json`. No están en git:
el archivo figura en `.gitignore` y el despliegue lo excluye para no pisarlo ni
borrarlo. Cada cambio se ve en el sitio al instante.

---

## Editor por voz

PWA en **`/editor/`** pensada para que Silvio Cataña, que usa lector de pantalla
(TalkBack o NVDA) y dictado, gestione el blog **hablando con naturalidad**.

### Cómo se usa (Silvio)

1. Abrir el ícono **"Editor FAPPCODI"** en la pantalla de inicio del celular.
2. Tocar el botón grande **"Hablar con el editor"**. Se anuncia *"Conectando..."*
   y después *"Conectado, podés hablar"*. El asistente lo saluda.
3. Pedir lo que necesite, por ejemplo:
   - *"¿Qué notas hay publicadas?"*
   - *"Leeme la nota de la jornada de inclusión."*
   - *"Quiero escribir una nota nueva…"* y dictar el texto.
   - *"Ocultá la nota del kiosco."* / *"Borrá la nota de ayer."*
4. Antes de crear, editar o borrar, el asistente **resume el cambio y pide
   confirmación**. Recién con un "sí" claro ejecuta la acción. Para borrar
   pide una confirmación específica y ofrece ocultar la nota como alternativa.
5. Silvio puede **interrumpir** al asistente hablando encima.
6. Para terminar, tocar **"Detener conversación"**.

Los estados (*"Guardando nota..."*, *"Nota guardada."*, *"Desconectado"*) se
anuncian por una región `aria-live`, y los errores se explican en lenguaje
cotidiano.

### Cómo funciona

- Se conecta por **WebSocket a Gemini Live** con respuesta en audio, el prompt del
  sistema (los 4 bloques del documento PUDS 02 más un complemento para la voz) y las 5
  herramientas del contrato OpenAPI.
- **Audio de entrada:** un `AudioWorklet` convierte el micrófono a PCM de 16 bits,
  16 kHz y mono, y lo envía en `realtimeInput.audio`.
- **Audio de salida:** el PCM de 24 kHz se reproduce en cola. Si llega `interrupted`,
  la cola se vacía al instante.
- **Herramientas:** cuando Gemini pide una (`toolCall`), el editor llama a
  `/api/v1/blog` y devuelve el resultado en `toolResponse`. El cliente rechaza
  cualquier escritura que no traiga `confirmed: true`.
- **Sesiones largas:** usa compresión de contexto y reanudación automática de la sesión.

Los detalles técnicos están en [editor/README.md](editor/README.md).

### Puesta en marcha (equipo técnico, una sola vez)

1. Cargar los secretos en GitHub (ver [Secretos y seguridad](#secretos-y-seguridad)) y desplegar.
2. En el celular de Silvio, abrir `https://fappcodi.org.ar/editor/`, ir a
   **Configuración**, escribir la contraseña de vinculación y tocar
   **"Vincular dispositivo"**. El dispositivo queda vinculado 180 días y la
   contraseña no se guarda.
3. Permitir el micrófono y, en Chrome, abrir el menú ⋮ y elegir
   **"Agregar a la pantalla principal"**.

---

## Desarrollo local

Requisitos: Node.js 24 y Docker (para la API PHP).

```sh
npm ci
npm run dev        # Vite en http://localhost:3000 (portal y /editor/; sin API PHP)
npm run lint       # chequeo de tipos (tsc)
npm run build      # genera dist/
```

**Entorno completo con API (nginx + php-fpm 8.4):**

```sh
cp .env.example .env     # completar variables locales (ver comentarios)
./ssh/deploy-local.sh    # http://localhost:8080
./ssh/stop-local.sh
```

- La API local escribe en `public/data/posts.json`, que está ignorado por git.
- El token local por defecto es `dev-local-token`.
- Para probar el editor por voz en local, cargá en `.env` las variables `GEMINI_API_KEY`,
  `EDITOR_PASSWORD_HASH` y `EDITOR_SESSION_SECRET`. Para el hash, usá comillas simples
  porque contiene `$`.

---

## Despliegue

Es automático: cada **push a `main`** ejecuta
[.github/workflows/deploy.yml](.github/workflows/deploy.yml), que hace lo siguiente:

1. `npm ci && npm run build`.
2. Verifica el bundle: aborta si `dist/` contiene algún secreto o un `data/posts.json`.
3. Genera `api/config.local.php` con los GitHub Secrets. Ese archivo solo existe en el
   servidor y Apache bloquea el acceso directo.
4. Sube `dist/` a DonWeb por FTP con `lftp mirror`, excluyendo `data/posts.json`.

Despliegue manual sobre `main`: `./ssh/deploy-production.sh`.

> Subí siempre el `dist/` completo a `public_html/`. El mirror borra del
> servidor todo lo que no esté en `dist/`, así que no conviene subir carpetas sueltas a mano.

---

## Secretos y seguridad

Ningún secreto se declara como `VITE_*`, porque todo lo `VITE_*` queda en el bundle
público. Los secretos viven solo en **GitHub Secrets** (producción) o en
**`.env`** (local) y se usan exclusivamente en el servidor PHP.

| Secreto | Uso |
| --- | --- |
| `BLOG_API_TOKEN` | Bearer de la API del blog para agentes e integraciones (`openssl rand -hex 32`) |
| `BLOG_API_TOKEN_PREVIOUS` | Opcional: token anterior, aceptado durante una rotación |
| `GEMINI_API_KEY` | Clave de Google AI Studio de la cuenta de Silvio. Nunca llega al navegador |
| `EDITOR_SESSION_SECRET` | Firma de la cookie de sesión del editor (`openssl rand -hex 32`) |
| `EDITOR_PASSWORD_HASH` | Hash bcrypt de la contraseña de vinculación del editor |
| `FTP_SERVER`, `FTP_USERNAME`, `FTP_PASSWORD` | Acceso FTP a DonWeb |
| `EDITOR_GEMINI_MODEL` (variable, no secreto) | Modelo de Gemini Live (por defecto `gemini-4-live`) |

Los comandos para cargarlos (`gh secret set …`) están en [ssh/README.md](ssh/README.md).

**Medidas principales**

- **Clave de Gemini:** el servidor entrega **tokens efímeros** de Gemini (un uso,
  30 minutos de vida), así que la `GEMINI_API_KEY` no sale de DonWeb.
- **Sesión del editor:** cookie `HttpOnly; SameSite=Strict` firmada, más el encabezado
  anti-CSRF y la verificación de `Origin`.
- **Bearer:** comparación en tiempo constante (`hash_equals`).
- **Contraseña de vinculación:** 5 intentos fallidos bloquean el login durante 15 minutos.
- **Contenido del blog:** el Markdown se sanitiza con DOMPurify antes de mostrarse.
- **Archivos privados:** `api/config.local.php`, `api/lib/` y los archivos ocultos no
  son accesibles por HTTP.

---

## Operación y mantenimiento

| Tarea | Cómo |
| --- | --- |
| **Backup de las notas** | Descargar `data/posts.json` por FTP o usar los backups del hosting (no hay copia en git) |
| **Rotar `BLOG_API_TOKEN`** | 1) Copiar el token actual a `BLOG_API_TOKEN_PREVIOUS`. 2) Cargar uno nuevo en `BLOG_API_TOKEN` y desplegar. 3) Actualizar los agentes. 4) Vaciar `BLOG_API_TOKEN_PREVIOUS` y desplegar |
| **Desvincular el celular de Silvio** | Editor → Configuración → "Desvincular este dispositivo" |
| **Revocar todos los dispositivos** | Cambiar `EDITOR_SESSION_SECRET` y desplegar |
| **Cambiar la contraseña de vinculación** | Generar un hash nuevo, cargarlo en `EDITOR_PASSWORD_HASH` y desplegar |
| **Cambiar el modelo de Gemini** | Variable `EDITOR_GEMINI_MODEL` y desplegar |
| **Error "revisá permisos de escritura en data/"** | La carpeta `data/` del servidor tiene que tener permiso de escritura para PHP |

---

## Documentación relacionada

- [editor/README.md](editor/README.md): detalles técnicos del editor por voz.
- [ssh/README.md](ssh/README.md): despliegue local y de producción, y carga de secretos.
- *02 – Autenticación Bearer y Procedimiento de Creación del Agente (PUDS)*:
  contrato OpenAPI, modelo `Post` y prompt del agente (documento interno).
