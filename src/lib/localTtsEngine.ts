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
}

type StatusListener = (status: EngineLoadStatus) => void;

let ttsInstance: KokoroTTS | null = null;
let loadPromise: Promise<KokoroTTS> | null = null;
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

export async function ensureLocalTtsLoaded(): Promise<KokoroTTS> {
  if (ttsInstance) return ttsInstance;
  if (loadPromise) return loadPromise;

  emitStatus({
    state: "loading",
    progress: 5,
    message: "Loading browser voice engine (cached once for unlimited offline use)...",
  });

  loadPromise = (async () => {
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

      ttsInstance = instance;
      emitStatus({
        state: "ready",
        progress: 100,
        message: "Browser voice engine ready",
      });
      return instance;
    } catch (err) {
      loadPromise = null;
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

  return loadPromise;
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
  const tts = await ensureLocalTtsLoaded();
  const prepared = prepareScriptForNeuralTTS(params.text);
  const chunks = splitIntoSpeakableChunks(prepared);
  if (chunks.length === 0) {
    throw new Error("Please enter readable text to synthesize.");
  }

  const speed = Math.max(0.7, Math.min(1.4, params.speed ?? 1.0));
  const rawSegments: Float32Array[] = [];
  let sampleRate = 24000;

  for (const chunk of chunks) {
    const raw = await tts.generate(chunk, {
      voice: params.voiceId,
      speed,
    });
    sampleRate = raw.sampling_rate || 24000;
    rawSegments.push(raw.audio);
  }

  const merged =
    rawSegments.length === 1
      ? rawSegments[0]
      : concatAudioSegments(rawSegments, sampleRate, 150);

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
