import { KokoroTTS, env as kokoroEnv } from "kokoro-js";
import { KokoroVoiceId } from "../types";
import {
  ensureEdgeProxyAvailable,
  installGlobalFetchProxy,
} from "./remoteFetchProxy";

const MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const TRANSFORMERS_WASM_CDN =
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";

export interface WorkerStatusPayload {
  state: "idle" | "loading" | "ready" | "error";
  progress: number;
  message: string;
  synthesizing?: boolean;
}

type WorkerRequest =
  | { type: "load"; id: number }
  | {
      type: "synthesize";
      id: number;
      chunks: string[];
      voiceId: KokoroVoiceId;
      speed: number;
    };

let ttsInstance: KokoroTTS | null = null;
let loadPromise: Promise<KokoroTTS> | null = null;
let synthQueue: Promise<void> = Promise.resolve();

function postStatus(status: WorkerStatusPayload) {
  self.postMessage({ type: "status", status });
}

async function ensureWorkerTtsLoaded(): Promise<KokoroTTS> {
  if (ttsInstance) return ttsInstance;
  if (loadPromise) return loadPromise;

  postStatus({
    state: "loading",
    progress: 5,
    message: "Loading browser voice engine (cached once for unlimited offline use)...",
  });

  loadPromise = (async () => {
    try {
      installGlobalFetchProxy();
      const useProxy = await ensureEdgeProxyAvailable();
      const origin = self.location?.origin || "";
      kokoroEnv.wasmPaths =
        useProxy && origin
          ? `${origin}/px/cdn/npm/@huggingface/transformers@3.8.1/dist/`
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
            postStatus({
              state: "loading",
              progress: pct,
              message: `Downloading neural voice model (${pct}%) — cached once in browser`,
            });
          } else if (info.status === "ready") {
            postStatus({
              state: "loading",
              progress: 99,
              message: "Initializing neural voice synthesizer...",
            });
          }
        },
      });

      ttsInstance = instance;
      postStatus({
        state: "ready",
        progress: 100,
        message: "Browser voice engine ready",
        synthesizing: false,
      });
      return instance;
    } catch (err) {
      loadPromise = null;
      const rawMsg =
        err instanceof Error
          ? err.message
          : "Could not initialize browser neural voice engine.";
      const friendlyMsg = /failed to fetch|networkerror|load failed|aborted/i.test(rawMsg)
        ? "Could not download the neural voice model. Check your internet connection and tap Retry."
        : rawMsg;
      postStatus({
        state: "error",
        progress: 0,
        message: friendlyMsg,
        synthesizing: false,
      });
      throw new Error(friendlyMsg);
    }
  })();

  return loadPromise;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  if (msg.type === "load") {
    ensureWorkerTtsLoaded()
      .then(() => {
        self.postMessage({ type: "loaded", id: msg.id });
      })
      .catch((err) => {
        self.postMessage({
          type: "error",
          id: msg.id,
          message: err instanceof Error ? err.message : "Failed to load voice engine.",
        });
      });
    return;
  }

  if (msg.type === "synthesize") {
    synthQueue = synthQueue.then(async () => {
      try {
        const tts = await ensureWorkerTtsLoaded();
        postStatus({
          state: "ready",
          progress: 100,
          message: "Synthesizing natural voice audio...",
          synthesizing: true,
        });
        const buffers: ArrayBuffer[] = [];
        let sampleRate = 24000;

        for (const chunk of msg.chunks) {
          const raw = await tts.generate(chunk, {
            voice: msg.voiceId,
            speed: msg.speed,
          });
          sampleRate = raw.sampling_rate || 24000;
          const copy = new Float32Array(raw.audio.length);
          copy.set(raw.audio);
          buffers.push(copy.buffer);
        }

        postStatus({
          state: "ready",
          progress: 100,
          message: "Browser voice engine ready",
          synthesizing: false,
        });

        self.postMessage(
          {
            type: "synthesized",
            id: msg.id,
            buffers,
            sampleRate,
          },
          { transfer: buffers }
        );
      } catch (err) {
        postStatus({
          state: "ready",
          progress: 100,
          message: "Browser voice engine ready",
          synthesizing: false,
        });
        self.postMessage({
          type: "error",
          id: msg.id,
          message: err instanceof Error ? err.message : "Speech synthesis failed.",
        });
      }
    });
  }
};
