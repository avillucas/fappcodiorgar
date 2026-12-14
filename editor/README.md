# Editor por voz del blog (Gemini Live)

PWA en `/editor/` para que Silvio gestione el blog de FAPPCODI hablando.
Se compila junto con el sitio (Vite multipágina) y consume `/api/v1/blog`
en el mismo dominio (sin CORS).

```
editor/
├── index.html                 # entrada /editor/ (manifest, íconos, noindex)
└── src/
    ├── App.tsx                # botón único, región aria-live, orquestación
    ├── components/SettingsDialog.tsx  # configuración inicial (<dialog> accesible)
    ├── audio/audio.ts         # MicRecorder (16 kHz) y PcmPlayer (24 kHz, barge-in)
    └── lib/
        ├── geminiLive.ts      # WebSocket BidiGenerateContent (setup, audio, tools, reanudación)
        ├── tools.ts           # functionDeclarations (contrato OpenAPI del blog)
        ├── systemPrompt.ts    # prompt del sistema en 4 bloques
        ├── blogApi.ts         # cliente REST + ejecución de herramientas
        └── settings.ts        # localStorage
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

## Primera configuración (equipo técnico, una sola vez)

1. Abrir `https://fappcodi.org.ar/editor/` en el celular de Silvio (HTTPS es
   obligatorio para el micrófono).
2. En "Configuración" cargar:
   - **Clave de Gemini**: API key de Google AI Studio de la cuenta de Silvio
     (el consumo corre por su cuenta). Recomendado: restringirla a la
     "Generative Language API" en Google Cloud Console.
   - **Token del blog**: el `BLOG_API_TOKEN` del servidor. Usar "Probar token del blog".
   - URL base, modelo y voz: dejar los valores por defecto.
3. Guardar, permitir el micrófono y, en Chrome, menú ⋮ → "Agregar a la
   pantalla principal" (o "Instalar app").

Las claves quedan sólo en el `localStorage` de ese dispositivo. Nunca se
definen como `VITE_*` ni quedan en el bundle. "Borrar configuración de este
dispositivo" las elimina.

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
