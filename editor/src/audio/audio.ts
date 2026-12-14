/**
 * Audio del editor por voz:
 *  - MicRecorder: micrófono -> AudioWorklet -> PCM16 16 kHz -> Base64 (para Gemini Live).
 *  - PcmPlayer:   Base64 PCM16 24 kHz (voz de Gemini) -> cola de reproducción sin cortes,
 *                 que se vacía al instante ante una interrupción (barge-in).
 */

export const INPUT_MIME_TYPE = 'audio/pcm;rate=16000';
const OUTPUT_SAMPLE_RATE = 24000;

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000; // evita "Maximum call stack size" con String.fromCharCode
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function base64ToInt16(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // PCM little-endian: DataView para no depender del endianness de la plataforma.
  const view = new DataView(bytes.buffer);
  const samples = new Int16Array(Math.floor(bytes.length / 2));
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true);
  return samples;
}

/** Un único AudioContext por conversación; debe crearse dentro de un gesto del usuario. */
export function createAudioContext(): AudioContext {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Ctx({ latencyHint: 'interactive' });
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;

  constructor(private ctx: AudioContext, private onChunk: (base64Pcm16: string) => void) {}

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Este navegador no permite usar el micrófono (se necesita HTTPS).');
    }
    if (!this.ctx.audioWorklet) {
      throw new Error('Este navegador no soporta AudioWorklet. Usá Chrome o Firefox actualizados.');
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        // Cancelación de eco: el parlante del celular no debe "interrumpir" a Gemini.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // Ruta relativa a la página (/editor/), así funciona en cualquier subcarpeta.
    await this.ctx.audioWorklet.addModule(new URL('pcm-recorder-worklet.js', document.baseURI).href);

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'pcm-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    this.node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => this.onChunk(arrayBufferToBase64(event.data));

    // Algunos navegadores sólo ejecutan process() si el nodo llega al destino: salida silenciada.
    this.sink = this.ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node).connect(this.sink).connect(this.ctx.destination);
  }

  stop(): void {
    this.node?.port.postMessage('flush');
    this.source?.disconnect();
    this.node?.disconnect();
    this.sink?.disconnect();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = this.source = this.node = this.sink = null;
  }
}

export class PcmPlayer {
  private nextStartTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private gain: GainNode;

  constructor(private ctx: AudioContext, private onPlayingChange?: (playing: boolean) => void) {
    this.gain = ctx.createGain();
    this.gain.connect(ctx.destination);
  }

  get isPlaying(): boolean {
    return this.sources.size > 0;
  }

  /** Encola un fragmento PCM16 24 kHz (Base64) a continuación del anterior. */
  enqueue(base64: string): void {
    const pcm = base64ToInt16(base64);
    if (pcm.length === 0) return;

    // AudioBuffer a 24 kHz: el AudioContext remuestrea solo a su frecuencia nativa.
    const buffer = this.ctx.createBuffer(1, pcm.length, OUTPUT_SAMPLE_RATE);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) data[i] = pcm[i] / 0x8000;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);

    // Pequeño margen inicial para absorber el jitter de la red sin huecos.
    const now = this.ctx.currentTime;
    if (this.nextStartTime < now + 0.02) this.nextStartTime = now + 0.08;
    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;

    const wasPlaying = this.isPlaying;
    this.sources.add(source);
    if (!wasPlaying) this.onPlayingChange?.(true);
    source.onended = () => {
      this.sources.delete(source);
      if (!this.isPlaying) this.onPlayingChange?.(false);
    };
  }

  /** Barge-in: corta en seco todo lo que estaba sonando o encolado. */
  clear(): void {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        /* ya detenido */
      }
      source.disconnect();
    }
    const wasPlaying = this.isPlaying;
    this.sources.clear();
    this.nextStartTime = 0;
    if (wasPlaying) this.onPlayingChange?.(false);
  }

  close(): void {
    this.clear();
    this.gain.disconnect();
  }
}
