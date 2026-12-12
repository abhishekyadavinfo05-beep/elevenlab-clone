import { KokoroTTS, env as kokoroEnv } from "kokoro-js";
import { KokoroVoiceId } from "../types";
import { applyVocalDsp, concatAudioSegments, encodeFloat32ToWavBase64 } from "./audioDsp";
import { prepareScriptForNeuralTTS } from "./hindiTranslit";
import {
  ensureEdgeProxyAvailable,
  installGlobalFetchProxy,
} from "./remoteFetchProxy";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const TRANSFORMERS_WASM_CDN =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";

export interface EngineLoadStatus {
  state: "idle" | "loading" | "ready" | "error";
  progress: number;
  message: string;
  synthesizing?: boolean;
}

type StatusListener = (status: EngineLoadStatus) => void;

let currentStatus: EngineLoadStatus = {
  state: "idle",
  progress: 0,
  message: "",
};

const listeners = new Set<StatusListener>();

function emitStatus(next: EngineLoadStatus) {
  currentStatus = next;
  listeners.forEach((cb) => cb(next));
}

export function subscribeEngineStatus(cb: StatusListener): () => void {
  listeners.add(cb);
  cb(currentStatus);
  return () => {
    listeners.delete(cb);
  };
}

export function getEngineStatus(): EngineLoadStatus {
  return currentStatus;
}

// --- Web Worker RPC driver (keeps mobile/desktop UI 100% responsive during WASM compile & inference) ---
let workerInstance: Worker | null = null;
let workerUnavailable = false;
let rpcSeq = 1;
const pendingRpc = new Map<
  number,
  {
    resolve: (val: unknown) => void;
    reject: (err: Error) => void;
  }
>();

function resetWorker(reason?: string) {
  if (workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // ignore
    }
    workerInstance = null;
  }
  const err = new Error(reason || "Voice engine worker reset.");
  pendingRpc.forEach((p) => p.reject(err));
  pendingRpc.clear();
}

function getOrCreateWorker(): Worker | null {
  if (workerUnavailable || typeof Worker === "undefined") return null;
  if (workerInstance) return workerInstance;

  try {
    const w = new Worker(new URL("./ttsWorker.ts", import.meta.url), {
      type: "module",
    });

    w.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type: "status"; status: EngineLoadStatus }
        | { type: "loaded"; id: number }
        | { type: "synthesized"; id: number; buffers: ArrayBuffer[]; sampleRate: number }
        | { type: "error"; id: number; message: string };

      if (msg.type === "status") {
        emitStatus(msg.status);
        return;
      }

      const pending = pendingRpc.get(msg.id);
      if (!pending) return;
      pendingRpc.delete(msg.id);

      if (msg.type === "error") {
        pending.reject(new Error(msg.message || "Neural voice synthesis failed."));
        return;
      }

      if (msg.type === "loaded") {
        pending.resolve(undefined);
        return;
      }

      if (msg.type === "synthesized") {
        pending.resolve({
          segments: msg.buffers.map((b) => new Float32Array(b)),
          sampleRate: msg.sampleRate,
        });
      }
    };

    w.onerror = () => {
      // Fall back transparently to main-thread synthesis if module worker fails to boot
      workerUnavailable = true;
      resetWorker("Worker unavailable");
    };

    workerInstance = w;
    return w;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

function callWorker<T>(payload: Record<string, unknown>): Promise<T> {
  const w = getOrCreateWorker();
  if (!w) {
    return Promise.reject(new Error("WORKER_UNAVAILABLE"));
  }
  const id = rpcSeq++;
  return new Promise<T>((resolve, reject) => {
    pendingRpc.set(id, {
      resolve: resolve as (val: unknown) => void,
      reject,
    });
    w.postMessage({ ...payload, id });
  });
}

// --- Main-thread fallback for restricted environments without module Workers ---
let mainThreadTts: KokoroTTS | null = null;
let mainThreadLoadPromise: Promise<KokoroTTS> | null = null;

async function ensureMainThreadTtsLoaded(): Promise<KokoroTTS> {
  if (mainThreadTts) return mainThreadTts;
  if (mainThreadLoadPromise) return mainThreadLoadPromise;

  emitStatus({
    state: "loading",
    progress: 5,
    message: "Loading browser voice engine (cached once for unlimited offline use)...",
  });

  mainThreadLoadPromise = (async () => {
    try {
      installGlobalFetchProxy();
      const useProxy = await ensureEdgeProxyAvailable();
      kokoroEnv.wasmPaths = useProxy
        ? `${window.location.origin}/px/cdn/npm/@huggingface/transformers@3.8.1/dist/`
        : TRANSFORMERS_WASM_CDN;

      const fileProgress = new Map<string, number>();

      const instance = await KokoroTTS.from_pretrained(MODEL_ID, {
        dtype: "q8",
        device: "wasm",
        progress_callback: (info: { status?: string; file?: string; progress?: number }) => {
          if (info.status === "progress" && typeof info.progress === "number") {
            const key = info.file || "model";
            fileProgress.set(key, info.progress);
            const values = Array.from(fileProgress.values());
            const avg = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
            const pct = Math.min(99, Math.max(5, Math.round(avg)));
            emitStatus({
              state: "loading",
              progress: pct,
              message: `Downloading neural voice model (${pct}%) — cached once in browser`,
            });
          } else if (info.status === "ready") {
            emitStatus({
              state: "loading",
              progress: 99,
              message: "Initializing neural voice synthesizer...",
            });
          }
        },
      });

      mainThreadTts = instance;
      emitStatus({
        state: "ready",
        progress: 100,
        message: "Browser voice engine ready",
      });
      return instance;
    } catch (err) {
      mainThreadLoadPromise = null;
      const rawMsg =
        err instanceof Error
          ? err.message
          : "Could not initialize browser neural voice engine.";
      const friendlyMsg = /failed to fetch|networkerror|load failed|aborted/i.test(rawMsg)
        ? "Could not download the neural voice model. Check your internet connection and click Generate speech to retry."
        : rawMsg;
      emitStatus({
        state: "error",
        progress: 0,
        message: friendlyMsg,
      });
      throw new Error(friendlyMsg);
    }
  })();

  return mainThreadLoadPromise;
}

export async function ensureLocalTtsLoaded(): Promise<void> {
  if (currentStatus.state === "ready") return;
  try {
    await callWorker<void>({ type: "load" });
  } catch (err) {
    if (err instanceof Error && err.message === "WORKER_UNAVAILABLE") {
      await ensureMainThreadTtsLoaded();
      return;
    }
    throw err;
  }
}

/**
 * Splits long scripts into sentence-safe chunks under ~260 chars so Kokoro
 * produces clean, stable prosody even for 5,000-character scripts.
 */
function splitIntoSpeakableChunks(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  if (cleaned.length <= 260) return [cleaned];

  const sentences = cleaned.split(/(?<=[.!?।])\s+/);
  const chunks: string[] = [];
  let buffer = "";

  for (const sentence of sentences) {
    if (sentence.length > 260) {
      if (buffer) {
        chunks.push(buffer.trim());
        buffer = "";
      }
      const words = sentence.split(/\s+/);
      let sub = "";
      for (const word of words) {
        if ((sub + " " + word).trim().length > 240) {
          if (sub) chunks.push(sub.trim());
          sub = word;
        } else {
          sub = (sub + " " + word).trim();
        }
      }
      if (sub) chunks.push(sub.trim());
    } else if ((buffer + " " + sentence).trim().length > 260) {
      if (buffer) chunks.push(buffer.trim());
      buffer = sentence;
    } else {
      buffer = (buffer + " " + sentence).trim();
    }
  }
  if (buffer) chunks.push(buffer.trim());
  return chunks;
}

function decodeWavBase64ToFloat32(
  audioBase64: string,
  fallbackSampleRate = 24000
): { samples: Float32Array; sampleRate: number } {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.length < 44) {
    throw new Error("Invalid WAV response from server.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleRate = view.getUint32(24, true) || fallbackSampleRate;
  const dataLen = bytes.length - 44;
  const numSamples = Math.floor(dataLen / 2);
  const samples = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i++) {
    samples[i] = view.getInt16(44 + i * 2, true) / 0x8000;
  }
  return { samples, sampleRate };
}

async function tryServerNeuralTts(
  chunks: string[],
  voiceId: KokoroVoiceId,
  speed: number
): Promise<{ samples: Float32Array; sampleRate: number } | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const res = await fetch("/api/tts/synthesize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chunks, voiceId, speed }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      audioBase64?: string;
      sampleRate?: number;
      fallback?: boolean;
    };
    if (data.fallback || !data.audioBase64) return null;
    return decodeWavBase64ToFloat32(data.audioBase64, data.sampleRate || 24000);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeRawFloat32(params: {
  text: string;
  voiceId: KokoroVoiceId;
  speed?: number;
  pitchSemitones?: number;
  warmthDb?: number;
  speakerBoost?: boolean;
  stability?: number;
  styleExaggeration?: number;
}): Promise<{ samples: Float32Array; sampleRate: number; durationSec: number }> {
  const prepared = prepareScriptForNeuralTTS(params.text);
  const chunks = splitIntoSpeakableChunks(prepared);
  if (chunks.length === 0) {
    throw new Error("Please enter readable text to synthesize.");
  }

  const speed = Math.max(0.7, Math.min(1.4, params.speed ?? 1.0));
  let merged: Float32Array | null = null;
  let sampleRate = 24000;

  // Fast path: native server neural synthesis (~1-3s, zero browser model download on mobile/new tab)
  const prevStatus = currentStatus;
  emitStatus({
    state: prevStatus.state === "ready" ? "ready" : "loading",
    progress: prevStatus.state === "ready" ? 100 : 35,
    message: "Generating studio voice...",
    synthesizing: true,
  });

  const serverOut = await tryServerNeuralTts(chunks, params.voiceId, speed);
  if (serverOut) {
    merged = serverOut.samples;
    sampleRate = serverOut.sampleRate;
    emitStatus({
      state: "ready",
      progress: 100,
      message: "Voice engine ready",
      synthesizing: false,
    });
  } else {
    let rawSegments: Float32Array[];
    try {
      const workerOut = await callWorker<{ segments: Float32Array[]; sampleRate: number }>({
        type: "synthesize",
        chunks,
        voiceId: params.voiceId,
        speed,
      });
      rawSegments = workerOut.segments;
      sampleRate = workerOut.sampleRate;
    } catch (err) {
      if (err instanceof Error && err.message === "WORKER_UNAVAILABLE") {
        const tts = await ensureMainThreadTtsLoaded();
        rawSegments = [];
        for (const chunk of chunks) {
          const raw = await tts.generate(chunk, {
            voice: params.voiceId,
            speed,
          });
          sampleRate = raw.sampling_rate || 24000;
          rawSegments.push(raw.audio);
        }
      } else {
        throw err;
      }
    }
    merged =
      rawSegments.length === 1
        ? rawSegments[0]
        : concatAudioSegments(rawSegments, sampleRate, 150);
  }

  const shaped = await applyVocalDsp(merged, sampleRate, {
    pitchSemitones: params.pitchSemitones,
    warmthDb: params.warmthDb,
    speakerBoost: params.speakerBoost,
    stability: params.stability,
    styleExaggeration: params.styleExaggeration,
  });

  const durationSec = Number((shaped.length / sampleRate).toFixed(2));
  return { samples: shaped, sampleRate, durationSec };
}

export async function synthesizeWavBase64(params: {
  text: string;
  voiceId: KokoroVoiceId;
  speed?: number;
  pitchSemitones?: number;
  warmthDb?: number;
  speakerBoost?: boolean;
  stability?: number;
  styleExaggeration?: number;
}): Promise<{ audioBase64: string; mimeType: string; durationSec: number }> {
  const { samples, sampleRate, durationSec } = await synthesizeRawFloat32(params);
  const audioBase64 = encodeFloat32ToWavBase64(samples, sampleRate);
  return { audioBase64, mimeType: "audio/wav", durationSec };
}
