import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import { withFilteredMediaPipeLogs } from "./mediapipeVision";
import { installGlobalFetchProxy, resolveAssetUrl } from "./remoteFetchProxy";
import { VideoAspectRatio } from "../types";

const FPS = 25;
const SR = 16000;
const HF_MODELS =
  "https://huggingface.co/ampixa/talkinghead/resolve/4e02c982dae1924c907ea22ecd2d7fe7f1b79e3a/";
const CACHE_NAME = "ampixa-talkinghead-4e02c98";
const ORT_WEBGPU_MJS =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs";
const ORT_WASM_BASE =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
const PYODIDE_MJS =
  "https://cdn.jsdelivr.net/pyodide/v0.29.0/full/pyodide.mjs";
const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.29.0/full/";
const MEDIAPIPE_WASM =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";

const NCHW = new Set(["warp", "appearance"]);
const GPU_OUT: Record<string, string[]> = {
  appearance: ["f_s"],
  warp: ["feat"],
};

export type AmpixaEmotion =
  | "neutral"
  | "happy"
  | "surprise"
  | "sad"
  | "angry"
  | "contempt"
  | "disgust"
  | "fear";

export type AvatarPerformanceStyle =
  | "conversational"
  | "presenter"
  | "podcast"
  | "calm";

export type StudioVisualGrade = "natural" | "warm" | "cinema";

interface GestureCue {
  t: number;
  type: "nod" | "double_nod" | "tilt" | "look_left" | "look_right" | "look_up";
  dur: number;
  amp: number;
}

export interface AmpixaProgress {
  stage: "checking" | "downloading" | "initializing" | "analyzing" | "planning" | "rendering";
  statusText: string;
  progressRatio: number;
  downloadedBytes?: number;
  totalBytes?: number;
  cached?: boolean;
  frameIndex?: number;
  totalFrames?: number;
}

export interface CaptionChunk {
  start: number;
  end: number;
  text: string;
}

const AMPIXA_DIMENSIONS: Record<VideoAspectRatio, { width: number; height: number }> = {
  "1:1": { width: 720, height: 720 },
  "9:16": { width: 540, height: 960 },
  "16:9": { width: 960, height: 540 },
};

export function getAmpixaDimensions(aspect: VideoAspectRatio): { width: number; height: number } {
  return AMPIXA_DIMENSIONS[aspect];
}

export function getAmpixaMissingFeatures(): string[] {
  const missing: string[] = [];
  if (typeof navigator === "undefined" || !("gpu" in navigator)) {
    missing.push("WebGPU");
  }
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") {
    missing.push("WebCodecs");
  }
  const wasmAny = typeof WebAssembly !== "undefined" ? (WebAssembly as unknown as { Suspending?: unknown }) : null;
  if (!wasmAny || typeof wasmAny.Suspending === "undefined") {
    missing.push("WebAssembly JSPI");
  }
  return missing;
}

export async function isAmpixaSupportedOnDevice(): Promise<{
  supported: boolean;
  reason?: string;
}> {
  const missing = getAmpixaMissingFeatures();
  if (missing.length > 0) {
    return {
      supported: false,
      reason: `Requires ${missing.join(", ")} (supported in recent Chrome or Edge on desktop/Android).`,
    };
  }
  try {
    const adapter = await (
      navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown> } }
    ).gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        reason: "No WebGPU graphics adapter is available on this device.",
      };
    }
    return { supported: true };
  } catch {
    return {
      supported: false,
      reason: "WebGPU adapter initialization failed.",
    };
  }
}

interface OrtTensorLike {
  data: Float32Array | BigInt64Array | Uint8Array;
  dims: number[];
  location?: string;
  getData: (release?: boolean) => Promise<Float32Array>;
  dispose: () => void;
}

interface OrtSessionLike {
  run: (feeds: Record<string, unknown>) => Promise<Record<string, OrtTensorLike>>;
}

interface OrtModuleLike {
  env: {
    wasm: {
      wasmPaths: string;
    };
    logLevel?: string;
  };
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: number[]) => OrtTensorLike;
  InferenceSession: {
    create: (bytes: Uint8Array, options: Record<string, unknown>) => Promise<OrtSessionLike>;
  };
}

interface PyProxyLike {
  toJs: () => unknown;
  destroy: () => void;
  [key: string]: unknown;
}

interface PyodideInstance {
  loadPackage: (pkgs: string[]) => Promise<void>;
  FS: {
    mkdirTree: (dir: string) => void;
    writeFile: (path: string, data: Uint8Array) => void;
  };
  pyimport: (name: string) => {
    load_defaults: (meta: string, npz: Uint8Array) => unknown;
    WebAvatar: {
      callPromising: (img: PyProxyLike, kw: unknown) => Promise<{
        image: () => { toJs: () => [Uint8Array, number, number] };
        putback_maps: () => {
          roi: [number, number, number, number];
          mask: Float32Array;
          map1: Int16Array;
          map2: Uint16Array;
        };
        plan: {
          callPromisingKwargs: (kwargs: Record<string, unknown>) => Promise<{
            n: number;
            kp_s: Float32Array;
            kp_d: Float32Array;
          }>;
        };
        destroy: () => void;
      }>;
    };
    array: (buf: ArrayBufferView, dtype: string, shape: number[]) => PyProxyLike;
  };
}

function pasteBack(
  frame: Uint8ClampedArray,
  base: Uint8Array,
  width: number,
  img: Float32Array,
  maps: {
    roi: [number, number, number, number];
    mask: Float32Array;
    map1: Int16Array;
    map2: Uint16Array;
  }
) {
  const S = 512;
  const P = S * S;
  const [x0, x1, y0, y1] = maps.roi;
  const { mask, map1, map2 } = maps;

  const px = (c: number, x: number, y: number) =>
    x < 0 || y < 0 || x >= S || y >= S
      ? 0
      : Math.min(Math.max(img[c * P + y * S + x], 0), 1) * 255;

  for (let y = y0, k = 0; y < y1; y++) {
    for (let x = x0; x < x1; x++, k++) {
      const m = mask[k];
      if (m === 0) continue;
      const sx = map1[2 * k];
      const sy = map1[2 * k + 1];
      const f = map2[k];
      const ax = (f & 31) / 32;
      const ay = (f >> 5) / 32;
      const o = 4 * (y * width + x);
      const bOff = 3 * (y * width + x);
      for (let c = 0; c < 3; c++) {
        const v =
          (1 - ay) * ((1 - ax) * px(c, sx, sy) + ax * px(c, sx + 1, sy)) +
          ay * ((1 - ax) * px(c, sx, sy + 1) + ax * px(c, sx + 1, sy + 1));
        frame[o + c] = Math.trunc(
          Math.min(Math.max(m * v + (1 - m) * base[bOff + c], 0), 255)
        );
      }
    }
  }
}

/**
 * Computes speech-prosody dB RMS envelope at 25 fps plus automatic conversational head gestures
 * (nods on stressed syllables, subtle tilts & glances at phrase endings) for gestures.py.
 */
function analyzeProsodyAndGestures(
  mono16k: Float32Array,
  style: AvatarPerformanceStyle,
  enabled: boolean
): { energyEnv: Float32Array; gestures: GestureCue[] } {
  const hop = Math.floor(SR / FPS); // 640 samples per frame at 16kHz
  const win = 2 * hop;
  const totalFrames = Math.max(1, Math.ceil(mono16k.length / hop));
  const db = new Float32Array(totalFrames);
  const rmsArr = new Float32Array(totalFrames);

  let maxRms = 1e-6;
  for (let i = 0; i < totalFrames; i++) {
    const start = i * hop;
    const end = Math.min(mono16k.length, start + win);
    let sumSq = 0;
    for (let s = start; s < end; s++) {
      const v = mono16k[s];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    rmsArr[i] = rms;
    if (rms > maxRms) maxRms = rms;
  }

  // Smooth RMS energy into [0, 1] for organic breathing/shoulder micro-lift
  const energyEnv = new Float32Array(totalFrames);
  let ema = 0;
  for (let i = 0; i < totalFrames; i++) {
    const norm = Math.min(1, rmsArr[i] / Math.max(0.02, maxRms * 0.72));
    ema = ema * 0.78 + norm * 0.22;
    energyEnv[i] = ema;
    db[i] = 20 * Math.log10(Math.max(rmsArr[i], 1e-6) / maxRms);
  }

  if (!enabled || totalFrames < 15) {
    return { energyEnv, gestures: [] };
  }

  const sortedDb = Array.from(db).sort((a, b) => a - b);
  const medianDb = sortedDb[Math.floor(sortedDb.length * 0.5)] ?? -24;

  const styleConfig: Record<
    AvatarPerformanceStyle,
    { strength: number; minPeakDbOffset: number; spacingSec: number; phraseEnable: boolean }
  > = {
    conversational: { strength: 1.0, minPeakDbOffset: 5.5, spacingSec: 1.25, phraseEnable: true },
    presenter: { strength: 1.25, minPeakDbOffset: 4.8, spacingSec: 1.05, phraseEnable: true },
    podcast: { strength: 1.1, minPeakDbOffset: 5.2, spacingSec: 1.15, phraseEnable: true },
    calm: { strength: 0.55, minPeakDbOffset: 7.0, spacingSec: 1.85, phraseEnable: false },
  };
  const cfg = styleConfig[style];

  // Pseudo-random deterministic helper
  let seed = 1337;
  const nextRand = (min: number, max: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return min + (seed / 0xffffffff) * (max - min);
  };

  const peaks: number[] = [];
  for (let i = 2; i < totalFrames - 2; i++) {
    const v = db[i];
    if (
      v >= db[i - 2] &&
      v >= db[i - 1] &&
      v >= db[i + 1] &&
      v >= db[i + 2] &&
      v > medianDb + cfg.minPeakDbOffset
    ) {
      peaks.push(i);
    }
  }
  peaks.sort((a, b) => db[b] - db[a]);

  const gestures: GestureCue[] = [];
  peaks.forEach((idx, rank) => {
    if (rank % 2 !== 0) return;
    const t = idx / FPS;
    if (gestures.every((g) => Math.abs(t - g.t - 0.14) >= cfg.spacingSec)) {
      const useDouble = style === "presenter" && rank % 6 === 0;
      gestures.push({
        t: Math.max(0, t - 0.14),
        type: useDouble ? "double_nod" : "nod",
        dur: useDouble ? nextRand(0.68, 0.85) : nextRand(0.45, 0.62),
        amp: cfg.strength * nextRand(2.6, 4.4),
      });
    }
  });

  if (cfg.phraseEnable) {
    let silentRun = 0;
    let lastPhraseT = -10;
    const phraseChoices: Array<GestureCue["type"]> =
      style === "podcast"
        ? ["tilt", "look_right", "look_left", "nod"]
        : ["tilt", "nod", "look_up", "look_right"];

    for (let i = 0; i < totalFrames; i++) {
      const speaking = db[i] > medianDb - 3;
      silentRun = speaking ? 0 : silentRun + 1;
      if (silentRun === 8 && i > 25 && i / FPS - lastPhraseT > 2.4) {
        let recentSpeech = 0;
        const winStart = Math.max(0, i - 20);
        const winEnd = Math.max(winStart + 1, i - 7);
        for (let k = winStart; k < winEnd; k++) {
          if (db[k] > medianDb - 3) recentSpeech++;
        }
        if (recentSpeech / (winEnd - winStart) > 0.58) {
          lastPhraseT = i / FPS;
          const choice = phraseChoices[Math.floor(nextRand(0, phraseChoices.length))];
          gestures.push({
            t: Math.max(0, lastPhraseT - 0.45),
            type: choice,
            dur: nextRand(0.75, 1.05),
            amp: cfg.strength * nextRand(2.0, 3.8),
          });
        }
      }
    }
  }

  gestures.sort((a, b) => a.t - b.t);
  return { energyEnv, gestures };
}

function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  captionLine?: string
) {
  if (!captionLine || !captionLine.trim()) return;
  const grad = ctx.createLinearGradient(0, height * 0.75, 0, height);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(0,0,0,0.72)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, height * 0.75, width, height * 0.25);

  const fontSize = Math.max(17, Math.round(width * 0.036));
  ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";

  const maxTextW = width * 0.84;
  const words = captionLine.trim().split(/\s+/);
  const wrapped: string[] = [];
  let current = "";
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxTextW && current) {
      wrapped.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) wrapped.push(current);

  const linesToShow = wrapped.slice(-2);
  const lineHeight = fontSize * 1.28;
  const startY =
    height - Math.round(height * 0.05) - (linesToShow.length - 1) * lineHeight;

  ctx.shadowColor = "rgba(0,0,0,0.85)";
  ctx.shadowBlur = 8;
  ctx.fillStyle = "#ffffff";
  linesToShow.forEach((line, i) => {
    ctx.fillText(line, width / 2, startY + i * lineHeight);
  });
  ctx.shadowBlur = 0;
}

function applyStudioColorAndVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  grade: StudioVisualGrade
) {
  if (grade === "warm") {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = "rgba(255, 198, 138, 0.14)";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (grade === "cinema") {
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = "rgba(32, 46, 72, 0.16)";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Subtle studio rim vignette keeps eyes focused on the speaker
  const rad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.42,
    Math.min(width, height) * 0.34,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  rad.addColorStop(0, "rgba(0,0,0,0)");
  rad.addColorStop(1, grade === "cinema" ? "rgba(0,0,0,0.24)" : "rgba(0,0,0,0.11)");
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, width, height);
}

async function encodeAudioTracks(enc: AudioEncoder, buf: AudioBuffer) {
  const ch = buf.numberOfChannels;
  const step = 4096;
  for (let s = 0; s < buf.length; s += step) {
    const n = Math.min(step, buf.length - s);
    const data = new Float32Array(n * ch);
    for (let c = 0; c < ch; c++) {
      data.set(buf.getChannelData(c).subarray(s, s + n), c * n);
    }
    const ad = new AudioData({
      format: "f32-planar",
      sampleRate: buf.sampleRate,
      numberOfFrames: n,
      numberOfChannels: ch,
      timestamp: Math.round((s * 1e6) / buf.sampleRate),
      data,
    });
    enc.encode(ad);
    ad.close();
  }
}

export class AmpixaTalkingHeadEngine {
  private ort: OrtModuleLike | null = null;
  private py: PyodideInstance | null = null;
  private wa: ReturnType<PyodideInstance["pyimport"]> | null = null;
  private kw: unknown = null;
  private landmarker: FaceLandmarker | null = null;
  private sessions = new Map<string, OrtSessionLike>();
  private fS: OrtTensorLike | null = null;
  private avatar: Awaited<
    ReturnType<ReturnType<PyodideInstance["pyimport"]>["WebAvatar"]["callPromising"]>
  > | null = null;
  private photo: { rgb: Uint8Array; width: number; height: number } | null = null;
  private maps: {
    roi: [number, number, number, number];
    mask: Float32Array;
    map1: Int16Array;
    map2: Uint16Array;
  } | null = null;
  private registeredKey: string | null = null;
  private initPromise: Promise<void> | null = null;
  private progressMap: Record<string, { done: number; total: number; cached: boolean }> = {};

  private onProgress: (p: AmpixaProgress) => void;

  constructor(onProgress: (p: AmpixaProgress) => void = () => {}) {
    this.onProgress = onProgress;
  }

  setProgressCallback(cb: (p: AmpixaProgress) => void) {
    this.onProgress = cb;
  }

  private async fetchAsset(rel: string): Promise<Response> {
    const base = new URL("/talkinghead/", window.location.origin).href;
    const url = new URL(rel, base).href;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Could not fetch ${rel}: HTTP ${r.status}`);
    const ct = r.headers.get("content-type") || "";
    if (ct.includes("text/html")) {
      throw new Error(`Neural runtime asset ${rel} is missing from deployment.`);
    }
    return r;
  }

  private async downloadModel(rel: string): Promise<ArrayBuffer> {
    const canonicalUrl = new URL(rel, HF_MODELS).href;
    let cache: Cache | null = null;
    try {
      cache = await caches.open(CACHE_NAME);
    } catch {
      // Cache Storage unavailable in private mode
    }
    const hit = cache ? await cache.match(canonicalUrl) : null;
    if (hit) {
      this.reportDownload(rel, 0, 0, true);
      return hit.arrayBuffer();
    }

    const fetchUrl = await resolveAssetUrl(canonicalUrl);
    let res: Response;
    try {
      res = await fetch(fetchUrl);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : "";
      if (/failed to fetch|networkerror|load failed|aborted/i.test(rawMsg)) {
        throw new Error(
          `Could not download neural avatar weights (${rel}). Check your connection or switch to Instant WebGL mode.`
        );
      }
      throw err;
    }
    if (!res.ok) throw new Error(`Could not download neural model ${rel}: HTTP ${res.status}`);
    const total = +(res.headers.get("content-length") || 0);
    const reader = res.body?.getReader();
    if (!reader) {
      const buf = await res.arrayBuffer();
      this.reportDownload(rel, buf.byteLength, buf.byteLength, false);
      return buf;
    }

    const parts: Uint8Array[] = [];
    let done = 0;
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      if (value) {
        parts.push(value);
        done += value.length;
        this.reportDownload(rel, done, total, false);
      }
    }
    const buf = await new Blob(parts as BlobPart[]).arrayBuffer();
    if (cache) {
      try {
        await cache.put(
          canonicalUrl,
          new Response(buf.slice(0), {
            headers: { "content-type": "application/octet-stream" },
          })
        );
      } catch {
        // Ignore storage quota warning
      }
    }
    return buf;
  }

  private reportDownload(rel: string, done: number, total: number, cached: boolean) {
    this.progressMap[rel] = { done, total, cached };
    const all = Object.values(this.progressMap);
    const sumDone = all.reduce((a, p) => a + p.done, 0);
    const sumTotal = all.reduce((a, p) => a + p.total, 0);
    const allCached = all.every((p) => p.cached);
    const mbDone = (sumDone / 1048576).toFixed(0);
    const mbTotal = sumTotal > 0 ? (sumTotal / 1048576).toFixed(0) : "172";
    this.onProgress({
      stage: "downloading",
      statusText: allCached
        ? "Loading cached neural models..."
        : `Downloading Ditto AI avatar models (${mbDone} / ${mbTotal} MB)...`,
      progressRatio: sumTotal > 0 ? Math.min(0.45, (sumDone / sumTotal) * 0.45) : 0.1,
      downloadedBytes: sumDone,
      totalBytes: sumTotal,
      cached: allCached,
    });
  }

  async init() {
    if (this.py && this.wa && this.sessions.size >= 8) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      installGlobalFetchProxy();
      const support = await isAmpixaSupportedOnDevice();
      if (!support.supported) {
        throw new Error(support.reason || "Neural avatar engine is unsupported in this browser.");
      }

      this.onProgress({
        stage: "initializing",
        statusText: "Loading WebGPU neural runtime...",
        progressRatio: 0.05,
      });

      const [ortWebgpuUrl, ortWasmBaseUrl] = await Promise.all([
        resolveAssetUrl(ORT_WEBGPU_MJS),
        resolveAssetUrl(ORT_WASM_BASE),
      ]);
      const ortMod = (await import(/* @vite-ignore */ ortWebgpuUrl)) as OrtModuleLike;
      ortMod.env.wasm.wasmPaths = ortWasmBaseUrl;
      ortMod.env.logLevel = "error";
      this.ort = ortMod;

      const [py, landmarker] = await Promise.all([
        this.initPython(),
        this.initLandmarker(),
      ]);
      this.py = py;
      this.landmarker = landmarker;

      const g = globalThis as Record<string, unknown>;
      g.thNet = (name: string, feeds: Record<string, { data: Float32Array | BigInt64Array; shape: number[] }>) =>
        this.runNet(name, feeds);
      g.thAppearance = (img256: Float32Array) => this.runAppearance(img256);
      g.thMesh = (rgb: Uint8Array, w: number, h: number) => this.runMesh(rgb, w, h);

      const names = [
        "motion_extractor",
        "appearance",
        "hubert_body",
        "hubert_out",
        "lmdm",
        "stitch",
        "warp",
        "decoder",
      ];
      this.progressMap = {};
      const modelBytes = await Promise.all(
        names.map((n) => this.downloadModel(`web/${n}.onnx`))
      );

      for (let i = 0; i < names.length; i++) {
        this.onProgress({
          stage: "initializing",
          statusText: `Preparing WebGPU neural graph (${i + 1} / ${names.length})...`,
          progressRatio: 0.45 + ((i + 1) / names.length) * 0.12,
        });
        await this.ensureSession(names[i], modelBytes[i]);
      }
    })();

    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  private async initPython(): Promise<PyodideInstance> {
    this.onProgress({
      stage: "initializing",
      statusText: "Starting facial kinematics engine...",
      progressRatio: 0.08,
    });
    const [pyodideMjsUrl, pyodideIndexUrl] = await Promise.all([
      resolveAssetUrl(PYODIDE_MJS),
      resolveAssetUrl(PYODIDE_INDEX),
    ]);
    const { loadPyodide } = (await import(/* @vite-ignore */ pyodideMjsUrl)) as {
      loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstance>;
    };
    const py = await loadPyodide({ indexURL: pyodideIndexUrl });
    await py.loadPackage(["numpy", "opencv-python"]);

    const manifest = (await (await this.fetchAsset("py/pkg/manifest.json")).json()) as {
      files: Record<string, string>;
    };
    const home = "/home/pyodide";
    const files: Array<[string, string]> = [
      ...Object.keys(manifest.files).map((f) => [`py/pkg/${f}`, `${home}/${f}`] as [string, string]),
      ["py/web_avatar.py", `${home}/web_avatar.py`],
    ];
    await Promise.all(
      files.map(async ([src, dst]) => {
        const bytes = new Uint8Array(await (await this.fetchAsset(src)).arrayBuffer());
        py.FS.mkdirTree(dst.slice(0, dst.lastIndexOf("/")));
        py.FS.writeFile(dst, bytes);
      })
    );

    const wa = py.pyimport("web_avatar");
    const [meta, npz] = await Promise.all([
      this.downloadModel("common/defaults.json").then((b) => new TextDecoder().decode(b)),
      this.downloadModel("common/defaults.npz"),
    ]);
    this.kw = wa.load_defaults(meta, new Uint8Array(npz));
    this.wa = wa;
    return py;
  }

  private async initLandmarker(): Promise<FaceLandmarker> {
    return withFilteredMediaPipeLogs(async () => {
      const mediapipeWasmUrl = await resolveAssetUrl(MEDIAPIPE_WASM);
      const fileset = await FilesetResolver.forVisionTasks(mediapipeWasmUrl);
      const buffer = new Uint8Array(await this.downloadModel("common/face_landmarker.task"));
      return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetBuffer: buffer, delegate: "CPU" },
        runningMode: "IMAGE",
        numFaces: 1,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: false,
      });
    });
  }

  private async ensureSession(name: string, preloaded: ArrayBuffer | null = null) {
    if (this.sessions.has(name)) return this.sessions.get(name)!;
    const ort = this.ort!;
    const opts: Record<string, unknown> = {
      executionProviders: [
        { name: "webgpu", preferredLayout: NCHW.has(name) ? "NCHW" : "NHWC" },
      ],
    };
    if (GPU_OUT[name]) {
      opts.preferredOutputLocation = Object.fromEntries(
        GPU_OUT[name].map((k) => [k, "gpu-buffer"])
      );
    }
    const bytes = preloaded || (await this.downloadModel(`web/${name}.onnx`));
    const sess = await ort.InferenceSession.create(new Uint8Array(bytes), opts);
    this.sessions.set(name, sess);
    return sess;
  }

  private async runNet(
    name: string,
    feeds: Record<string, { data: Float32Array | BigInt64Array; shape: number[] }>
  ) {
    const ort = this.ort!;
    const sess = await this.ensureSession(name);
    const inputs: Record<string, OrtTensorLike> = {};
    for (const [k, v] of Object.entries(feeds)) {
      const data = v.data;
      const shape = Array.from(v.shape);
      const type =
        data instanceof BigInt64Array
          ? "int64"
          : data instanceof Float32Array
            ? "float32"
            : null;
      if (!type) {
        throw new Error(`Unsupported tensor type for ${name}.${k}`);
      }
      inputs[k] = new ort.Tensor(type, data, shape);
    }
    try {
      const out = await sess.run(inputs);
      const res: Record<string, { data: unknown; shape: number[] }> = {};
      for (const [k, t] of Object.entries(out)) {
        const isCpu = t.location === "cpu";
        res[k] = {
          data: isCpu ? t.data.slice() : await t.getData(true),
          shape: t.dims,
        };
        if (isCpu) {
          try {
            t.dispose();
          } catch {
            // ignore already-released CPU tensor
          }
        }
      }
      return res;
    } finally {
      for (const t of Object.values(inputs)) {
        try {
          t.dispose();
        } catch {
          // ignore
        }
      }
    }
  }

  private async runAppearance(img256: Float32Array) {
    const ort = this.ort!;
    const sess = await this.ensureSession("appearance");
    if (this.fS) {
      try {
        this.fS.dispose();
      } catch {
        // ignore
      }
    }
    const imgTensor = new ort.Tensor("float32", new Float32Array(img256), [1, 3, 256, 256]);
    try {
      const out = await sess.run({ img256: imgTensor });
      this.fS = out.f_s;
    } finally {
      try {
        imgTensor.dispose();
      } catch {
        // ignore
      }
    }
  }

  private runMesh(rgb: Uint8Array, w: number, h: number): Float32Array | null {
    if (!this.landmarker) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += 3) {
      rgba[4 * i] = rgb[j];
      rgba[4 * i + 1] = rgb[j + 1];
      rgba[4 * i + 2] = rgb[j + 2];
      rgba[4 * i + 3] = 255;
    }
    const res = this.landmarker.detect(new ImageData(rgba, w, h));
    if (!res.faceLandmarks || !res.faceLandmarks.length) return null;
    const lm = res.faceLandmarks[0];
    const arr = new Float32Array(lm.length * 3);
    lm.forEach((p, i) => {
      arr[3 * i] = p.x;
      arr[3 * i + 1] = p.y;
      arr[3 * i + 2] = p.z;
    });
    return arr;
  }

  private async decodePhoto(photoBlob: Blob) {
    const bmp = await createImageBitmap(photoBlob, {
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
      imageOrientation: "from-image",
    });
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bmp, 0, 0);
    const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
    const rgb = new Uint8Array(bmp.width * bmp.height * 3);
    for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
      rgb[j] = data[i];
      rgb[j + 1] = data[i + 1];
      rgb[j + 2] = data[i + 2];
    }
    return { rgb, width: bmp.width, height: bmp.height };
  }

  private async decodeAudio(audioBuffer: AudioBuffer) {
    // Resample decoded AudioBuffer cleanly to 16kHz mono for HuBERT neural speech model
    const off16 = new OfflineAudioContext(1, Math.max(1, Math.ceil(audioBuffer.duration * SR)), SR);
    const src16 = off16.createBufferSource();
    src16.buffer = audioBuffer;
    src16.connect(off16.destination);
    src16.start();
    const mono16k = (await off16.startRendering()).getChannelData(0);

    // Prepare 48kHz audio track buffer for universal AAC / Opus WebCodecs MP4 encoding
    let encodeBuffer = audioBuffer;
    if (audioBuffer.sampleRate !== 48000) {
      const ch = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
      const off48 = new OfflineAudioContext(
        ch,
        Math.max(1, Math.ceil(audioBuffer.duration * 48000)),
        48000
      );
      const src48 = off48.createBufferSource();
      src48.buffer = audioBuffer;
      src48.connect(off48.destination);
      src48.start();
      encodeBuffer = await off48.startRendering();
    }

    return { original: encodeBuffer, mono16k };
  }

  async registerPortrait(photoBlob: Blob, cacheKey: string) {
    if (!this.wa) throw new Error("Engine not initialized.");
    if (this.registeredKey === cacheKey && this.avatar && this.photo && this.maps) {
      return;
    }

    this.onProgress({
      stage: "analyzing",
      statusText: "Extracting facial identity & 3D appearance features...",
      progressRatio: 0.58,
    });

    const { rgb, width, height } = await this.decodePhoto(photoBlob);
    const img = this.wa.array(rgb, "uint8", [height, width, 3]);
    if (this.avatar) this.avatar.destroy();
    try {
      this.avatar = await this.wa.WebAvatar.callPromising(img, this.kw);
    } finally {
      img.destroy();
    }
    const imgProxy = this.avatar.image() as { toJs: () => [Uint8Array, number, number]; destroy?: () => void };
    const [bytes, w, h] = imgProxy.toJs();
    imgProxy.destroy?.();
    this.photo = { rgb: bytes, width: w, height: h };
    this.maps = this.avatar.putback_maps();
    this.registeredKey = cacheKey;
  }

  async generateVideo(params: {
    audioBuffer: AudioBuffer;
    emotion?: AmpixaEmotion | null;
    headMotion?: boolean;
    performanceStyle?: AvatarPerformanceStyle;
    enableGestures?: boolean;
    visualGrade?: StudioVisualGrade;
    captions?: CaptionChunk[];
    previewCanvas?: HTMLCanvasElement | null;
    abortSignal?: AbortSignal;
  }): Promise<{ blob: Blob; durationSec: number }> {
    if (!this.avatar || !this.wa || !this.photo || !this.maps) {
      throw new Error("Portrait is not registered.");
    }
    const {
      audioBuffer,
      emotion = "happy",
      headMotion = true,
      performanceStyle = "conversational",
      enableGestures = true,
      visualGrade = "natural",
      captions = [],
      previewCanvas,
      abortSignal,
    } = params;

    if (abortSignal?.aborted) throw new Error("Video generation cancelled.");

    this.onProgress({
      stage: "planning",
      statusText: "Running HuBERT speech & diffusion motion synthesis...",
      progressRatio: 0.64,
    });

    const { original, mono16k } = await this.decodeAudio(audioBuffer);
    if (abortSignal?.aborted) throw new Error("Video generation cancelled.");

    const { energyEnv, gestures } = analyzeProsodyAndGestures(
      mono16k,
      performanceStyle,
      headMotion && enableGestures
    );

    const wav = this.wa.array(mono16k, "float32", [mono16k.length]);
    let plan: { n: number; kp_s: Float32Array; kp_d: Float32Array };
    try {
      const kwargs: Record<string, unknown> = {
        wav,
        head_motion: headMotion ? (performanceStyle === "calm" ? 0.65 : 1.08) : 0.0,
        seed: 1,
      };
      if (emotion != null) kwargs.emotion = emotion;
      if (gestures.length > 0) kwargs.gestures = gestures;
      plan = await this.avatar.plan.callPromisingKwargs(kwargs);
    } finally {
      wav.destroy();
    }

    if (abortSignal?.aborted) throw new Error("Video generation cancelled.");

    const { width: W, height: H, rgb } = this.photo;
    const frame = new Uint8ClampedArray(W * H * 4);
    for (let i = 0, j = 0; i < W * H; i++, j += 3) {
      frame[4 * i] = rgb[j];
      frame[4 * i + 1] = rgb[j + 1];
      frame[4 * i + 2] = rgb[j + 2];
      frame[4 * i + 3] = 255;
    }

    const rawCanvas = document.createElement("canvas");
    rawCanvas.width = W;
    rawCanvas.height = H;
    const rawCtx = rawCanvas.getContext("2d")!;

    const renderCanvas = document.createElement("canvas");
    renderCanvas.width = W;
    renderCanvas.height = H;
    const renderCtx = renderCanvas.getContext("2d")!;
    const frameImageData = new ImageData(frame, W, H);

    if (previewCanvas) {
      previewCanvas.width = W;
      previewCanvas.height = H;
    }
    const previewCtx = previewCanvas?.getContext("2d") || null;

    const { muxer, video, audioEnc, done, check } = await this.createEncoders(W, H, original);
    const warp = await this.ensureSession("warp");
    const decoder = await this.ensureSession("decoder");
    const ort = this.ort!;
    const kpS = plan.kp_s;
    const kpD = plan.kp_d;

    const motionAmp =
      !headMotion
        ? 0
        : performanceStyle === "calm"
          ? 0.5
          : performanceStyle === "presenter"
            ? 1.15
            : 1.0;

    try {
      for (let i = 0; i < plan.n; i++) {
        if (abortSignal?.aborted) {
          throw new Error("Video generation cancelled.");
        }

        const kpSTensor = new ort.Tensor("float32", kpS.slice(i * 63, i * 63 + 63), [1, 21, 3]);
        const kpDTensor = new ort.Tensor("float32", kpD.slice(i * 63, i * 63 + 63), [1, 21, 3]);
        const wOut = await warp.run({
          f_s: this.fS!,
          kp_s: kpSTensor,
          kp_d: kpDTensor,
        });
        kpSTensor.dispose();
        kpDTensor.dispose();
        const dOut = await decoder.run({ feat: wOut.feat });
        wOut.feat.dispose();

        const imgData =
          dOut.img.location === "cpu"
            ? (dOut.img.data as Float32Array)
            : await dOut.img.getData(true);
        pasteBack(frame, rgb, W, imgData, this.maps);
        dOut.img.dispose();

        // Draw pasted frame to rawCanvas, then composite with organic chest breathing & subtle upper-body sway
        rawCtx.putImageData(frameImageData, 0, 0);

        const tSec = i / FPS;
        if (motionAmp > 0) {
          const energy = energyEnv[Math.min(i, energyEnv.length - 1)] || 0;
          const breathWave = 0.5 + 0.5 * Math.sin(tSec * 2.05);
          const scale = 1.032 + breathWave * 0.008 * motionAmp + energy * 0.007 * motionAmp;
          const shiftX =
            (Math.sin(tSec * 0.72) * 2.4 + Math.cos(tSec * 0.37) * 1.1) * motionAmp;
          const shiftY =
            (-breathWave * 2.4 - energy * 1.8) * motionAmp;
          const torsoTilt = Math.sin(tSec * 0.55) * 0.0048 * motionAmp;

          renderCtx.save();
          renderCtx.translate(W * 0.5 + shiftX, H * 0.76 + shiftY);
          renderCtx.rotate(torsoTilt);
          renderCtx.scale(scale, scale);
          renderCtx.drawImage(rawCanvas, -W * 0.5, -H * 0.76);
          renderCtx.restore();
        } else {
          renderCtx.drawImage(rawCanvas, 0, 0);
        }

        applyStudioColorAndVignette(renderCtx, W, H, visualGrade);

        if (captions.length > 0) {
          const activeCap = captions.find((c) => tSec >= c.start && tSec <= c.end)?.text;
          drawCaptionOverlay(renderCtx, W, H, activeCap);
        }

        if (previewCtx) {
          previewCtx.drawImage(renderCanvas, 0, 0);
        }

        const vf = new VideoFrame(renderCanvas, {
          timestamp: Math.round((i * 1e6) / FPS),
          duration: Math.round(1e6 / FPS),
        });
        video.encode(vf, { keyFrame: i % (2 * FPS) === 0 });
        vf.close();

        while (video.encodeQueueSize > 8) {
          await new Promise((r) => setTimeout(r, 1));
        }
        check();

        this.onProgress({
          stage: "rendering",
          statusText: `Rendering neural frame ${i + 1} / ${plan.n}...`,
          progressRatio: 0.68 + ((i + 1) / Math.max(1, plan.n)) * 0.31,
          frameIndex: i + 1,
          totalFrames: plan.n,
        });
        await new Promise((r) => setTimeout(r, 0));
      }

      await video.flush();
      await encodeAudioTracks(audioEnc, original);
      await audioEnc.flush();
      check();
      muxer.finalize();
    } finally {
      if (video.state !== "closed") video.close();
      if (audioEnc.state !== "closed") audioEnc.close();
    }

    this.onProgress({
      stage: "rendering",
      statusText: "Video ready",
      progressRatio: 1,
      frameIndex: plan.n,
      totalFrames: plan.n,
    });

    return {
      blob: new Blob([done()], { type: "video/mp4" }),
      durationSec: Number((plan.n / FPS).toFixed(2)),
    };
  }

  private async createEncoders(W: number, H: number, audio: AudioBuffer) {
    let vcfg: VideoEncoderConfig | null = null;
    for (const codec of [
      "avc1.640033",
      "avc1.4d0033",
      "avc1.42003e",
      "avc1.4d002a",
      "avc1.420028",
      "avc1.42E01E",
    ]) {
      const cfg: VideoEncoderConfig = {
        codec,
        width: W,
        height: H,
        bitrate: 6_000_000,
        framerate: FPS,
        avc: { format: "avc" },
      };
      if ((await VideoEncoder.isConfigSupported(cfg)).supported) {
        vcfg = cfg;
        break;
      }
    }
    if (!vcfg) throw new Error(`Browser cannot encode H.264 video at ${W}x${H}.`);

    let acfg: AudioEncoderConfig | null = null;
    let acodec: "aac" | "opus" = "aac";
    for (const [codec, mux] of [
      ["mp4a.40.2", "aac"],
      ["opus", "opus"],
    ] as const) {
      const cfg: AudioEncoderConfig = {
        codec,
        sampleRate: audio.sampleRate,
        numberOfChannels: audio.numberOfChannels,
        bitrate: 128000,
      };
      if ((await AudioEncoder.isConfigSupported(cfg)).supported) {
        acfg = cfg;
        acodec = mux;
        break;
      }
    }
    if (!acfg) throw new Error("Browser cannot encode AAC or Opus audio.");

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      fastStart: "in-memory",
      firstTimestampBehavior: "offset",
      video: { codec: "avc", width: W, height: H },
      audio: {
        codec: acodec,
        sampleRate: audio.sampleRate,
        numberOfChannels: audio.numberOfChannels,
      },
    });

    const state: { error: Error | null } = { error: null };
    const fail = (what: string) => (e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      state.error ??= new Error(`${what} encoder failed: ${msg}`);
    };

    const video = new VideoEncoder({
      output: (c, m) => muxer.addVideoChunk(c, m),
      error: fail("video"),
    });
    video.configure(vcfg);

    const audioEnc = new AudioEncoder({
      output: (c, m) => muxer.addAudioChunk(c, m),
      error: fail("audio"),
    });
    audioEnc.configure(acfg);

    return {
      muxer,
      video,
      audioEnc,
      done: () => target.buffer,
      check: () => {
        if (state.error) throw state.error;
      },
    };
  }
}

let sharedAmpixaEngine: AmpixaTalkingHeadEngine | null = null;

export function getSharedAmpixaEngine(
  onProgress?: (p: AmpixaProgress) => void
): AmpixaTalkingHeadEngine {
  if (!sharedAmpixaEngine) {
    sharedAmpixaEngine = new AmpixaTalkingHeadEngine(onProgress);
  } else if (onProgress) {
    sharedAmpixaEngine.setProgressCallback(onProgress);
  }
  return sharedAmpixaEngine;
}

/**
 * Crops any image element to an even-dimensioned aspect-matched PNG Blob
 * so Ditto/LivePortrait receives optimal framing for 1:1, 9:16, or 16:9.
 */
export async function prepareCroppedPortraitBlob(
  image: HTMLImageElement,
  aspectRatio: VideoAspectRatio
): Promise<Blob> {
  const { width, height } = getAmpixaDimensions(aspectRatio);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;

  const imgRatio = image.naturalWidth / Math.max(1, image.naturalHeight);
  const targetRatio = width / height;
  let drawW = width;
  let drawH = height;
  if (imgRatio > targetRatio) {
    drawH = height;
    drawW = height * imgRatio;
  } else {
    drawW = width;
    drawH = width / imgRatio;
  }
  const dx = (width - drawW) / 2;
  const dy = Math.min(0, (height - drawH) * 0.24);
  ctx.drawImage(image, dx, dy, drawW, drawH);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Could not encode portrait image."))),
      "image/png"
    );
  });
}

/**
 * Extracts a clean still portrait PNG URL from an uploaded presenter video clip
 * so users can drop either a photo or short clip into Talking Avatar.
 */
export async function extractFrameUrlFromVideoFile(videoFile: File): Promise<string> {
  const objectUrl = URL.createObjectURL(videoFile);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Could not read uploaded video file."));
    });
    const seekTime = Math.min(0.6, (video.duration || 1) * 0.2);
    if (seekTime > 0.05) {
      video.currentTime = seekTime;
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        window.setTimeout(resolve, 400);
      });
    }

    const w = Math.max(2, video.videoWidth || 720);
    const h = Math.max(2, video.videoHeight || 720);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(video, 0, 0, w, h);

    const frameBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Could not capture video frame."))),
        "image/png"
      );
    });
    return URL.createObjectURL(frameBlob);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
