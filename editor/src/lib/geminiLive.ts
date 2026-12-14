/**
 * Cliente mínimo de Gemini Live API (BidiGenerateContent) sobre WebSocket nativo.
 *
 * Protocolo (v1beta):
 *  -> setup                         (primer mensaje: modelo, voz, prompt, tools)
 *  <- setupComplete
 *  -> realtimeInput.audio           (PCM16 16 kHz en Base64)
 *  <- serverContent.modelTurn.parts[].inlineData  (PCM16 24 kHz en Base64)
 *  <- serverContent.interrupted     (barge-in: vaciar la cola de audio)
 *  <- toolCall.functionCalls[]      -> toolResponse.functionResponses[]
 *  <- goAway / sessionResumptionUpdate (reconexión transparente)
 *
 * `realtimeInput.mediaChunks` está deprecado en la API actual: se usa `audio`.
 *
 * Seguridad: el navegador nunca ve la GEMINI_API_KEY. Antes de cada conexión
 * pide al servidor de FAPPCODI un token efímero (un uso, minutos de vida) y se
 * conecta al endpoint "Constrained" con ?access_token=.
 */

import { FUNCTION_DECLARATIONS } from './tools';
import type { GeminiAccess } from './editorSession';

const LIVE_URL =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

export interface FunctionCall {
  id: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface FunctionResponse {
  id: string;
  name: string;
  response: Record<string, unknown>;
}

export interface LiveOptions {
  /** Pide al servidor un token efímero nuevo (para cada conexión o reconexión). */
  getAccess: () => Promise<GeminiAccess>;
  voiceName: string;
  languageCode?: string;
  systemInstruction: string;
}

export interface LiveHandlers {
  onReady: (resumed: boolean) => void;
  onAudio: (base64Pcm24k: string) => void;
  onInterrupted: () => void;
  onTurnComplete: () => void;
  onToolCall: (calls: FunctionCall[]) => void;
  onToolCallCancellation: (ids: string[]) => void;
  onReconnecting: () => void;
  onTranscript?: (who: 'silvio' | 'editor', text: string) => void;
  /** Cierre definitivo (no se pudo reanudar o error de configuración). */
  onClosed: (reason: string) => void;
}

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private ready = false;
  private closedByUser = false;
  private resumeHandle: string | null = null;
  private reconnectAttempts = 0;
  private model = '';

  constructor(private options: LiveOptions, private handlers: LiveHandlers) {}

  get isReady(): boolean {
    return this.ready;
  }

  connect(): void {
    this.closedByUser = false;
    void this.open();
  }

  private async open(): Promise<void> {
    let access: GeminiAccess;
    try {
      access = await this.options.getAccess();
    } catch (err) {
      if (!this.closedByUser) this.handlers.onClosed((err as Error).message || 'No se pudo obtener acceso a Gemini.');
      return;
    }
    if (this.closedByUser) return;
    this.model = access.model;

    const ws = new WebSocket(`${LIVE_URL}?access_token=${encodeURIComponent(access.token)}`);
    this.ws = ws;
    this.ready = false;

    ws.onopen = () => this.send(this.buildSetup());
    ws.onmessage = (event) => void this.handleMessage(event.data);
    ws.onerror = () => {
      /* el detalle llega en onclose */
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return; // socket viejo reemplazado por una reconexión
      this.ready = false;
      this.ws = null;
      if (this.closedByUser) return;

      // Reanudar la sesión (mismo contexto de conversación) si hay handle válido.
      if (this.resumeHandle && this.reconnectAttempts < 3 && event.code !== 1007 && event.code !== 1008) {
        this.reconnectAttempts++;
        this.handlers.onReconnecting();
        setTimeout(() => !this.closedByUser && void this.open(), 300 * this.reconnectAttempts);
        return;
      }
      this.handlers.onClosed(describeClose(event));
    };
  }

  private buildSetup() {
    const speechConfig: Record<string, unknown> = {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: this.options.voiceName } },
    };
    if (this.options.languageCode) speechConfig.languageCode = this.options.languageCode;

    return {
      setup: {
        model: this.model.startsWith('models/') ? this.model : `models/${this.model}`,
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig,
        },
        systemInstruction: { parts: [{ text: this.options.systemInstruction }] },
        tools: [{ functionDeclarations: FUNCTION_DECLARATIONS }],
        // Transcripciones: sólo para el registro visual del equipo técnico.
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        // Sin compresión las sesiones de audio duran ~15 min; con ventana deslizante no tienen tope.
        contextWindowCompression: { slidingWindow: {} },
        // La conexión WebSocket dura ~10 min: el handle permite continuar la misma conversación.
        sessionResumption: this.resumeHandle ? { handle: this.resumeHandle } : {},
      },
    };
  }

  private async handleMessage(raw: unknown): Promise<void> {
    // Los navegadores entregan los frames binarios del servidor como Blob.
    const text = typeof raw === 'string' ? raw : raw instanceof Blob ? await raw.text() : new TextDecoder().decode(raw as ArrayBuffer);
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (msg.setupComplete) {
      const resumed = this.reconnectAttempts > 0;
      this.ready = true;
      this.reconnectAttempts = 0;
      this.handlers.onReady(resumed);
    }

    if (msg.sessionResumptionUpdate?.resumable && msg.sessionResumptionUpdate.newHandle) {
      this.resumeHandle = msg.sessionResumptionUpdate.newHandle;
    }

    const content = msg.serverContent;
    if (content) {
      if (content.interrupted) this.handlers.onInterrupted();
      for (const part of content.modelTurn?.parts ?? []) {
        const inline = part.inlineData;
        if (inline?.data && String(inline.mimeType ?? '').startsWith('audio/')) this.handlers.onAudio(inline.data);
      }
      if (content.inputTranscription?.text) this.handlers.onTranscript?.('silvio', content.inputTranscription.text);
      if (content.outputTranscription?.text) this.handlers.onTranscript?.('editor', content.outputTranscription.text);
      if (content.turnComplete) this.handlers.onTurnComplete();
    }

    if (msg.toolCall?.functionCalls?.length) this.handlers.onToolCall(msg.toolCall.functionCalls as FunctionCall[]);
    if (msg.toolCallCancellation?.ids?.length) this.handlers.onToolCallCancellation(msg.toolCallCancellation.ids);

    // El servidor avisa que cerrará pronto: reconectamos ya con el último handle.
    if (msg.goAway && this.resumeHandle) {
      const old = this.ws;
      this.reconnectAttempts++;
      this.handlers.onReconnecting();
      this.ws = null; // el onclose del socket viejo no debe disparar otra reconexión
      old?.close(1000, 'goAway');
      void this.open();
    }
  }

  private send(payload: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  /** Pide el saludo inicial (el modelo no habla hasta recibir una entrada). */
  sendGreeting(): void {
    this.send({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: 'Silvio acaba de abrir el editor por voz.' }] }],
        turnComplete: true,
      },
    });
  }

  sendAudio(base64Pcm16k: string): void {
    if (!this.ready) return;
    this.send({ realtimeInput: { audio: { data: base64Pcm16k, mimeType: 'audio/pcm;rate=16000' } } });
  }

  sendAudioStreamEnd(): void {
    if (this.ready) this.send({ realtimeInput: { audioStreamEnd: true } });
  }

  sendToolResponse(functionResponses: FunctionResponse[]): void {
    if (functionResponses.length) this.send({ toolResponse: { functionResponses } });
  }

  close(): void {
    this.closedByUser = true;
    this.ready = false;
    this.resumeHandle = null;
    this.ws?.close(1000, 'Conversación finalizada');
    this.ws = null;
  }
}

function describeClose(event: CloseEvent): string {
  const reason = (event.reason || '').toLowerCase();
  if (reason.includes('token') || reason.includes('api key') || reason.includes('permission')) {
    return 'Gemini rechazó el acceso. Si se repite, avisale al equipo técnico.';
  }
  if (reason.includes('model')) return 'El modelo de Gemini configurado no está disponible. Revisá la configuración.';
  if (reason.includes('quota') || reason.includes('exhausted')) return 'Se agotó la cuota de Gemini de la cuenta.';
  if (event.code === 1006) return 'Se perdió la conexión con Gemini. Revisá internet.';
  return event.reason ? `Gemini cerró la conexión: ${event.reason}` : 'Se cerró la conexión con Gemini.';
}
