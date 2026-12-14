import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SettingsDialog } from './components/SettingsDialog';
import { createAudioContext, MicRecorder, PcmPlayer } from './audio/audio';
import { FunctionCall, FunctionResponse, GeminiLiveClient } from './lib/geminiLive';
import { executeTool, TOOL_PROGRESS } from './lib/blogApi';
import { buildSystemInstruction } from './lib/systemPrompt';
import { EditorSettings, loadSettings, saveSettings } from './lib/settings';
import { checkSession, EditorApiError, fetchGeminiAccess } from './lib/editorSession';

type Phase = 'idle' | 'connecting' | 'active';

interface TranscriptEntry {
  who: 'silvio' | 'editor';
  text: string;
}

export default function App() {
  const [settings, setSettings] = useState<EditorSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** null = consultando al servidor si este dispositivo está vinculado. */
  const [linked, setLinked] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [speaking, setSpeaking] = useState(false);
  const [status, setStatus] = useState('');
  const [alert, setAlert] = useState('');
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const session = useRef<{
    ctx: AudioContext;
    client: GeminiLiveClient;
    recorder: MicRecorder;
    player: PcmPlayer;
    cancelledCalls: Set<string>;
    wakeLock: WakeLockSentinel | null;
  } | null>(null);

  /** Re-anuncia aunque el texto se repita (los lectores ignoran cambios idénticos). */
  const announce = useCallback((message: string) => {
    setStatus('');
    window.setTimeout(() => setStatus(message), 60);
  }, []);

  const addTranscript = useCallback((who: TranscriptEntry['who'], text: string) => {
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.who === who) return [...prev.slice(0, -1), { who, text: last.text + text }];
      return [...prev.slice(-60), { who, text }];
    });
  }, []);

  const teardown = useCallback(() => {
    const s = session.current;
    session.current = null;
    if (!s) return;
    s.client.close();
    s.recorder.stop();
    s.player.close();
    void s.wakeLock?.release().catch(() => undefined);
    void s.ctx.close().catch(() => undefined);
    setSpeaking(false);
    setPhase('idle');
  }, []);

  const handleToolCalls = useCallback(
    async (calls: FunctionCall[]) => {
      const s = session.current;
      if (!s) return;
      const responses: FunctionResponse[] = [];
      for (const call of calls) {
        announce(TOOL_PROGRESS[call.name] ?? 'Trabajando...');
        const response = await executeTool(call.name, call.args, settingsRef.current);
        if (!session.current || s.cancelledCalls.has(call.id)) continue;
        responses.push({ id: call.id, name: call.name, response });

        const ok = response.ok === true;
        if (call.name === 'createBlogPost' || call.name === 'updateBlogPost') {
          announce(ok ? 'Nota guardada.' : 'No se pudo guardar la nota.');
        } else if (call.name === 'deleteBlogPost') {
          announce(ok ? 'Nota eliminada.' : 'No se pudo eliminar la nota.');
        } else if (!ok) {
          announce('No se pudo consultar el blog.');
        }
      }
      session.current?.client.sendToolResponse(responses);
    },
    [announce]
  );

  const start = useCallback(async () => {
    setAlert('');
    const current = settingsRef.current;
    if (!linked) {
      announce('Este dispositivo no está vinculado al editor.');
      setSettingsOpen(true);
      return;
    }

    setPhase('connecting');
    announce('Conectando...');

    // El AudioContext se crea dentro del gesto del usuario (requisito de los navegadores móviles).
    const ctx = createAudioContext();
    await ctx.resume().catch(() => undefined);
    const player = new PcmPlayer(ctx, setSpeaking);
    const cancelledCalls = new Set<string>();

    const client = new GeminiLiveClient(
      {
        getAccess: () =>
          fetchGeminiAccess().catch((err) => {
            // Sesión vencida o revocada: pedir de nuevo la vinculación.
            if (err instanceof EditorApiError && err.status === 401) {
              setLinked(false);
              setSettingsOpen(true);
            }
            throw err;
          }),
        voiceName: current.voiceName,
        languageCode: current.languageCode,
        systemInstruction: buildSystemInstruction(),
      },
      {
        onReady: (resumed) => {
          setPhase('active');
          announce(resumed ? 'Reconectado, podés seguir hablando' : 'Conectado, podés hablar');
          if (!resumed) client.sendGreeting();
        },
        onAudio: (chunk) => player.enqueue(chunk),
        onInterrupted: () => player.clear(),
        onTurnComplete: () => undefined,
        onToolCall: (calls) => void handleToolCalls(calls),
        onToolCallCancellation: (ids) => ids.forEach((id) => cancelledCalls.add(id)),
        onReconnecting: () => announce('Reconectando...'),
        onTranscript: addTranscript,
        onClosed: (reason) => {
          teardown();
          announce('Desconectado');
          setAlert(reason);
        },
      }
    );

    const recorder = new MicRecorder(ctx, (chunk) => client.sendAudio(chunk));
    session.current = { ctx, client, recorder, player, cancelledCalls, wakeLock: null };

    try {
      await recorder.start();
    } catch (err) {
      teardown();
      const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      announce('Desconectado');
      setAlert(denied ? 'No hay permiso para usar el micrófono. Habilitalo en la configuración del navegador.' : (err as Error).message);
      return;
    }

    client.connect();

    // Evita que la pantalla se apague (y corte el micrófono) durante la conversación.
    try {
      if (session.current && 'wakeLock' in navigator) session.current.wakeLock = await navigator.wakeLock.request('screen');
    } catch {
      /* opcional */
    }
  }, [addTranscript, announce, handleToolCalls, linked, teardown]);

  const stop = useCallback(() => {
    session.current?.client.sendAudioStreamEnd();
    teardown();
    announce('Desconectado');
  }, [announce, teardown]);

  useEffect(() => () => teardown(), [teardown]);

  // ¿Está vinculado este dispositivo? (la cookie HttpOnly no es legible desde JS)
  useEffect(() => {
    void checkSession().then((ok) => {
      setLinked(ok);
      if (!ok) setSettingsOpen(true);
    });
  }, []);

  const active = phase !== 'idle';
  const buttonLabel = active ? 'Detener conversación' : 'Hablar con el editor';

  return (
    <main className="app">
      <h1>Editor por voz del blog de FAPPCODI</h1>

      <button
        type="button"
        className={`talk ${active ? 'on' : ''} ${speaking ? 'speaking' : ''}`}
        aria-pressed={active}
        aria-label={buttonLabel}
        onClick={active ? stop : start}
      >
        <span aria-hidden="true" className="talk-icon">{active ? '■' : '🎙'}</span>
        <span>{buttonLabel}</span>
      </button>

      <p className="status" role="status" aria-live="polite" aria-atomic="true">
        {status}
      </p>
      <p className="alert" role="alert">
        {alert}
      </p>

      <details className="log">
        <summary>Registro de la conversación</summary>
        {transcript.length === 0 ? (
          <p>Todavía no hay conversación.</p>
        ) : (
          <ol>
            {transcript.map((entry, i) => (
              <li key={i}>
                <strong>{entry.who === 'silvio' ? 'Silvio' : 'Editor'}:</strong> {entry.text}
              </li>
            ))}
          </ol>
        )}
      </details>

      <button type="button" className="settings-button" onClick={() => setSettingsOpen(true)} disabled={active}>
        Configuración
      </button>

      <SettingsDialog
        open={settingsOpen}
        linked={linked === true}
        settings={settings}
        onLinkedChange={setLinked}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          saveSettings(next);
          setSettings(loadSettings());
          setSettingsOpen(false);
          announce('Preferencias guardadas.');
        }}
      />
    </main>
  );
}
