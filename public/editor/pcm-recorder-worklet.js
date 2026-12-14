/**
 * AudioWorkletProcessor: micrófono (Float32 a la frecuencia nativa del
 * AudioContext, normalmente 44.1/48 kHz) -> PCM 16-bit, 16 kHz, mono.
 *
 * - Filtro pasa-bajos de un polo (~7 kHz) antes de diezmar, para reducir aliasing.
 * - Remuestreo por interpolación lineal con posición fraccionaria continua
 *   entre bloques (sin "clics" en los bordes de cada render quantum de 128 muestras).
 * - Envía bloques de 40 ms (640 muestras) al hilo principal como ArrayBuffer
 *   transferible con Int16 little-endian (el endianness nativo de todas las
 *   plataformas donde corre un navegador moderno).
 */
const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 640; // 40 ms a 16 kHz

class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE; // muestras de entrada por muestra de salida
    this.alpha = this.ratio > 1 ? 1 - Math.exp((-2 * Math.PI * 7000) / sampleRate) : 1;
    this.filtered = 0; // estado del pasa-bajos
    this.prev = 0; // última muestra (filtrada) del bloque anterior
    this.t = 0; // posición de lectura (en muestras de entrada) relativa al bloque actual
    this.chunk = new Int16Array(CHUNK_SAMPLES);
    this.length = 0;
    this.port.onmessage = (event) => {
      if (event.data === 'flush') this.flush();
    };
  }

  push(sample) {
    const s = Math.max(-1, Math.min(1, sample));
    this.chunk[this.length++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    if (this.length === CHUNK_SAMPLES) this.flush();
  }

  flush() {
    if (this.length === 0) return;
    const out = this.chunk.slice(0, this.length);
    this.port.postMessage(out.buffer, [out.buffer]);
    this.length = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;

    // Pasa-bajos en el lugar (copiamos: el buffer de entrada es de sólo lectura).
    const n = channel.length;
    const x = new Float32Array(n);
    let y = this.filtered;
    for (let i = 0; i < n; i++) {
      y += this.alpha * (channel[i] - y);
      x[i] = y;
    }
    this.filtered = y;

    // Interpolación lineal; t puede valer [-1, 0) usando la última muestra previa.
    for (;;) {
      const i = Math.floor(this.t);
      if (i + 1 >= n) break;
      const a = i < 0 ? this.prev : x[i];
      const b = x[i + 1];
      this.push(a + (b - a) * (this.t - i));
      this.t += this.ratio;
    }
    this.t -= n;
    this.prev = x[n - 1];
    return true;
  }
}

registerProcessor('pcm-recorder', PcmRecorderProcessor);
