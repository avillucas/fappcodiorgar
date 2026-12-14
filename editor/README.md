# Editor por voz del blog (Gemini Live)

PWA en `/editor/` para que Silvio gestione el blog de FAPPCODI hablando.
Se compila junto con el sitio (Vite multipágina) y consume `/api/v1/blog`
en el mismo dominio (sin CORS).

```
editor/
├── index.html                 # entrada /editor/ (manifest, íconos, noindex)
└── src/
    ├── App.tsx                # botón único, región aria-live, orquestación
    ├── components/SettingsDialog.tsx  # vinculación y preferencias (<dialog> accesible)
    ├── audio/audio.ts         # MicRecorder (16 kHz) y PcmPlayer (24 kHz, barge-in)
    └── lib/
        ├── geminiLive.ts      # WebSocket BidiGenerateContent (setup, audio, tools, reanudación)
        ├── tools.ts           # functionDeclarations (contrato OpenAPI del blog)
        ├── systemPrompt.ts    # 4 bloques oficiales (doc 02 PUDS) + complemento de voz
        ├── blogApi.ts         # cliente REST + ejecución de herramientas
        ├── editorSession.ts   # vinculación del dispositivo y tokens efímeros
        └── settings.ts        # preferencias no secretas (voz, idioma)
public/editor/
├── pcm-recorder-worklet.js    # AudioWorklet: Float32 nativo -> PCM16 16 kHz
├── manifest.webmanifest
└── icons/                     # 192, 512, maskable, apple-touch, svg
```

## Compilar y publicar en DonWeb

El deploy es automático: cada push a `main` corre `npm ci && npm run build` y
sube `dist/` a `public_html` por FTP (`.github/workflows/deploy.yml`). El
editor queda en `https://fappcodi.org.ar/editor/`.

Manual (equivalente):

```sh
npm ci
npm run build          # genera dist/ (sitio) y dist/editor/ (editor)
```

Subí **todo el contenido de `dist/`** a `public_html/` (no sólo `dist/editor/`:
el editor usa los archivos compartidos de `dist/assets/`). No subas
`data/posts.json` si existiera: los posts viven en el servidor.

> No subas el editor a mano a una carpeta aparte: el deploy automático usa
> `mirror -e`, que borra del servidor todo lo que no esté en `dist/`.

## Seguridad: ninguna clave en el navegador

| Secreto | Dónde vive | Cómo lo usa el editor |
| --- | --- | --- |
| `GEMINI_API_KEY` (cuenta de Silvio) | GitHub Secret → `api/config.local.php` en DonWeb | El servidor emite un token efímero de Gemini (1 uso, 30 min) por conexión |
| `BLOG_API_TOKEN` | GitHub Secret → servidor | No lo usa: guarda notas con la cookie de sesión |
| Sesión del dispositivo | Cookie `HttpOnly`, `SameSite=Strict`, firmada con `EDITOR_SESSION_SECRET` | La envía el navegador; JavaScript no puede leerla |

Endpoints del servidor (`public/api/v1/editor/index.php`): `POST login`,
`GET session`, `POST logout`, `POST gemini-token`. Todos exigen el encabezado
`X-Editor-Request: 1` (anti-CSRF) y rechazan otros orígenes.

## Primera configuración (equipo técnico, una sola vez)

1. Cargar los GitHub Secrets (`GEMINI_API_KEY`, `EDITOR_PASSWORD_HASH`,
   `EDITOR_SESSION_SECRET`, `BLOG_API_TOKEN`; ver `ssh/README.md`) y desplegar.
2. Abrir `https://fappcodi.org.ar/editor/` en el celular de Silvio (HTTPS es
   obligatorio para el micrófono).
3. En "Configuración", escribir la contraseña de vinculación y tocar
   "Vincular dispositivo". Queda vinculado 180 días; la contraseña no se guarda.
4. Permitir el micrófono y, en Chrome, menú ⋮ → "Agregar a la pantalla
   principal" (o "Instalar app").

Para desvincular un dispositivo: "Desvincular este dispositivo". Para revocar
todos: cambiar `EDITOR_SESSION_SECRET` y volver a desplegar.

## Uso

Un solo botón: "Hablar con el editor" / "Detener conversación". Los estados
("Conectando...", "Conectado, podés hablar", "Guardando nota...",
"Desconectado") se anuncian por la región `aria-live`. Silvio puede
interrumpir al asistente hablando encima (barge-in). Toda creación, edición o
borrado requiere su confirmación explícita (en el prompt y validado en el
cliente con `confirmed: true`).

## Notas técnicas

- Entrada: `realtimeInput.audio` (`audio/pcm;rate=16000`). `mediaChunks`
  está deprecado en la API actual de Gemini Live.
- Salida: PCM16 24 kHz encolado en un `AudioContext`; `serverContent.interrupted`
  vacía la cola.
- Sesiones largas: `contextWindowCompression.slidingWindow` y
  `sessionResumption` (reconexión automática ante `goAway`, ~cada 10 min).
- `listBlogPosts` devuelve a Gemini las notas sin el cuerpo para ahorrar tokens.
