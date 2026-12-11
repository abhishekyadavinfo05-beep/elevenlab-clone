import { AvatarCalibration, VideoAspectRatio } from "../types";
import {
  buildPortraitMeshRig,
  PortraitMeshRig,
  VisemeFrameMetrics,
  WebGLAvatarRenderer,
} from "./faceMeshRig";

export { buildPortraitMeshRig, WebGLAvatarRenderer };
export type { PortraitMeshRig, VisemeFrameMetrics };

export const IDLE_VISEME_METRICS: VisemeFrameMetrics = {
  jawOpen: 0,
  lipSpread: 0.08,
  lipPress: 0,
  lipTuck: 0,
  browRaise: 0,
  smileAmount: 0.16,
  eyeSquint: 0.08,
  headYaw: 0,
  headTiltRad: 0,
  headNodY: 0,
  headShiftX: 0,
  breathScale: 1,
  blinkAmount: 0,
};

export interface RenderedTalkingVideo {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: "mp4" | "webm";
  durationSec: number;
}

const ASPECT_DIMENSIONS: Record<VideoAspectRatio, { width: number; height: number }> = {
  "1:1": { width: 640, height: 640 },
  "9:16": { width: 540, height: 960 },
  "16:9": { width: 960, height: 540 },
};

export function getAspectDimensions(aspect: VideoAspectRatio): { width: number; height: number } {
  return ASPECT_DIMENSIONS[aspect];
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load avatar photo."));
    img.src = src;
  });
}

/**
 * Decodes either a WAV base64 string or a Blob into an AudioBuffer.
 */
export async function decodeAudioToBuffer(params: {
  audioBase64?: string;
  mimeType?: string;
  audioBlob?: Blob;
}): Promise<{ buffer: AudioBuffer; blob: Blob }> {
  let blob: Blob;
  if (params.audioBlob) {
    blob = params.audioBlob;
  } else if (params.audioBase64) {
    const binary = atob(params.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    blob = new Blob([bytes], { type: params.mimeType || "audio/wav" });
  } else {
    throw new Error("No audio source provided for the talking video.");
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    return { buffer: audioBuffer, blob };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * Computes Goertzel magnitude at a target vocal formant frequency across strided samples.
 */
function goertzelEnergy(
  samples: Float32Array,
  start: number,
  end: number,
  stride: number,
  effectiveSampleRate: number,
  targetHz: number
): number {
  const omega = (2 * Math.PI * targetHz) / effectiveSampleRate;
  const coeff = 2 * Math.cos(omega);
  let sPrev = 0;
  let sPrev2 = 0;
  let count = 0;
  const nTotal = Math.max(1, Math.floor((end - start) / stride));

  for (let i = start; i < end; i += stride) {
    // Hann window reduces spectral leakage between vowel formants
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * count) / Math.max(1, nTotal - 1)));
    const x = samples[i] * w;
    const s = x + coeff * sPrev - sPrev2;
    sPrev2 = sPrev;
    sPrev = s;
    count++;
  }

  const power = sPrev2 * sPrev2 + sPrev * sPrev - coeff * sPrev * sPrev2;
  return Math.sqrt(Math.max(0, power)) / Math.max(1, count * 0.5);
}

/**
 * Computes natural non-uniform eye blink amount for timestamp `t` (seconds).
 */
function computeBlinkAt(t: number): number {
  // Variable ~3.1s..4.1s cadence so blinking feels organic rather than mechanical
  const cycle = 3.55;
  const k = Math.floor((t + 0.9) / cycle);
  const jitter = Math.sin(k * 12.9898) * 0.42;
  const localT = ((t + 0.9) % cycle) - Math.max(0, jitter);
  const blinkDur = 0.145;
  if (localT >= 0 && localT <= blinkDur) {
    return Math.sin((localT / blinkDur) * Math.PI);
  }
  // Occasional natural double-blink every ~4th cycle
  if (k % 4 === 2 && localT >= 0.24 && localT <= 0.24 + blinkDur) {
    return Math.sin(((localT - 0.24) / blinkDur) * Math.PI) * 0.92;
  }
  return 0;
}

/**
 * Extracts multi-band formant visemes (jaw drop, EE/OO lip spread, M/B/P lip press,
 * eyebrow emphasis, organic head pose, and natural blinking) from vocal audio.
 */
export function analyzeSpeechEnvelope(
  audioBuffer: AudioBuffer,
  fps = 30
): VisemeFrameMetrics[] {
  const samples = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const duration = audioBuffer.duration;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const windowSamples = Math.max(256, Math.round(sampleRate * 0.045));
  const stride = Math.max(1, Math.floor(sampleRate / 12000));
  const effRate = sampleRate / stride;

  // Normalize global vocal peak for consistent articulation across quiet/loud voices
  let globalPeak = 0.02;
  for (let i = 0; i < samples.length; i += 8) {
    const a = Math.abs(samples[i]);
    if (a > globalPeak) globalPeak = a;
  }

  const frames: VisemeFrameMetrics[] = [];
  let smoothedJaw = 0;
  let smoothedSpread = 0;
  let smoothedPress = 0;
  let smoothedTuck = 0;
  let smoothedBrow = 0;
  let smoothedNodImpulse = 0;
  let prevEnergy = 0;

  for (let f = 0; f < totalFrames; f++) {
    const t = f / fps;
    const centerIdx = Math.floor(t * sampleRate);
    const start = Math.max(0, centerIdx - Math.floor(windowSamples / 2));
    const end = Math.min(samples.length, start + windowSamples);

    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const v = samples[i];
      sumSq += v * v;
    }

    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    const normEnergy = Math.min(1, Math.pow(rms / (globalPeak * 0.38), 0.75));
    const isSpeaking = normEnergy > 0.07;

    // Multi-band formant analysis:
    // 280Hz (OO/OH rounded), 680Hz & 1150Hz (AA/AH open jaw), 2150Hz & 3200Hz (EE/F/S)
    let rawJaw = 0;
    let rawSpread = 0;
    let rawPress = 0;
    let rawTuck = 0;

    if (isSpeaking) {
      const eLow = goertzelEnergy(samples, start, end, stride, effRate, 280);
      const eF1 = goertzelEnergy(samples, start, end, stride, effRate, 680);
      const eF1b = goertzelEnergy(samples, start, end, stride, effRate, 1150);
      const eF2 = goertzelEnergy(samples, start, end, stride, effRate, 2150);
      const eHigh = goertzelEnergy(samples, start, end, stride, effRate, 3200);

      const bandTotal = eLow + eF1 + eF1b + eF2 + eHigh + 1e-6;
      const openRatio = (eF1 * 1.2 + eF1b) / bandTotal;
      const roundRatio = eLow / bandTotal;
      const wideRatio = (eF2 * 1.15 + eHigh * 0.85) / bandTotal;
      const fricativeRatio = eHigh / bandTotal;

      // Vowel jaw drop scales smoothly with vocal energy & F1 openness
      rawJaw = Math.min(1, normEnergy * (0.7 + openRatio * 0.88));

      // Lip spread: negative (-1) for rounded OO/OH pucker, positive (+1) for EE/IH wide
      const shapeBalance = (wideRatio - roundRatio * 1.05) * 3.4;
      rawSpread = Math.max(-0.95, Math.min(0.95, shapeBalance * normEnergy));

      // Labiodental F/V/TH lower-lip tuck when high fricative ratio pairs with low F1
      if (fricativeRatio > 0.24 && openRatio < 0.36) {
        rawTuck = Math.min(0.85, (fricativeRatio - 0.22) * 3.2 * normEnergy);
      }

      // Bilabial M/B/P closure on rapid syllable boundary dips
      const slope = Math.abs(normEnergy - prevEnergy);
      if (normEnergy < 0.24 && slope > 0.055) {
        rawPress = Math.min(0.88, slope * 3.8);
      }
    } else if (prevEnergy > 0.14) {
      rawPress = 0.5;
    }

    // Detect vocal emphasis onset for natural head nod & eyebrow lift
    const onset = Math.max(0, normEnergy - prevEnergy);
    if (onset > 0.14) {
      smoothedNodImpulse = Math.min(1, smoothedNodImpulse + onset * 1.8);
    } else {
      smoothedNodImpulse *= 0.86;
    }
    prevEnergy = normEnergy;

    // Fast syllable attack, smooth anatomical release
    smoothedJaw =
      rawJaw > smoothedJaw
        ? smoothedJaw * 0.28 + rawJaw * 0.72
        : smoothedJaw * 0.56 + rawJaw * 0.44;
    smoothedSpread = smoothedSpread * 0.5 + rawSpread * 0.5;
    smoothedPress =
      rawPress > smoothedPress
        ? smoothedPress * 0.32 + rawPress * 0.68
        : smoothedPress * 0.62 + rawPress * 0.38;
    smoothedTuck = smoothedTuck * 0.5 + rawTuck * 0.5;

    const targetBrow = Math.max(
      normEnergy > 0.44 ? (normEnergy - 0.44) * 1.45 : 0,
      smoothedNodImpulse * 0.7
    );
    smoothedBrow = smoothedBrow * 0.82 + Math.min(1, targetBrow) * 0.18;

    // 2.5D head pose: gentle conversational yaw turn + stress nod + organic roll/sway
    const headYaw =
      Math.sin(t * 0.68 + 0.4) * 0.36 +
      Math.sin(t * 1.45) * 0.24 * (0.35 + smoothedJaw);
    const headTiltRad =
      Math.sin(t * 0.85) * 0.017 +
      Math.sin(t * 1.95) * 0.012 * (0.25 + smoothedJaw);
    const headNodY =
      Math.sin(t * 1.35) * 0.002 +
      smoothedNodImpulse * 0.0065 +
      smoothedJaw * 0.0028 * Math.sin(t * 3.6);
    const headShiftX =
      Math.sin(t * 0.65) * 0.0038 +
      headYaw * 0.004;
    const breathScale = 1.005 + Math.sin(t * 1.3) * 0.0045 + smoothedJaw * 0.0018;

    // Warm presenter smile increases gently during pauses & bright vowels
    const pauseWarmth = isSpeaking ? 0.12 : 0.28;
    const smileAmount = Math.min(
      1,
      pauseWarmth + Math.max(0, smoothedSpread) * 0.36 + smoothedBrow * 0.18
    );
    const eyeSquint = Math.min(1, smileAmount * 0.55 + smoothedBrow * 0.15);

    frames.push({
      jawOpen: smoothedJaw,
      lipSpread: smoothedSpread,
      lipPress: smoothedPress,
      lipTuck: smoothedTuck,
      browRaise: Math.min(1, smoothedBrow),
      smileAmount,
      eyeSquint,
      headYaw,
      headTiltRad,
      headNodY,
      headShiftX,
      breathScale,
      blinkAmount: computeBlinkAt(t),
    });
  }

  return frames;
}

/**
 * Splits a script into timed caption chunks across total audio duration.
 */
export function buildCaptionChunks(
  script: string,
  durationSec: number
): Array<{ start: number; end: number; text: string }> {
  const clean = script
    .replace(/<(breath|laugh|gasp)>/gi, "")
    .replace(/\|([^|]+)\|/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean || durationSec <= 0) return [];

  const words = clean.split(" ");
  const chunkSize = 7;
  const groups: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    groups.push(words.slice(i, i + chunkSize).join(" "));
  }
  const totalChars = groups.reduce((acc, g) => acc + g.length, 0) || 1;
  let cursor = 0;
  return groups.map((text) => {
    const share = (text.length / totalChars) * durationSec;
    const chunk = { start: cursor, end: cursor + share, text };
    cursor += share;
    return chunk;
  });
}

function pickSupportedVideoMimeType(): { mimeType: string; extension: "mp4" | "webm" } {
  // Prefer WebM VP8/VP9 first because Chromium's MP4 MediaRecorder frequently outputs
  // black frames with canvas.captureStream(), while Safari falls through cleanly to MP4.
  const candidates: Array<{ mimeType: string; extension: "mp4" | "webm" }> = [
    { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
    { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
    { mimeType: "video/webm", extension: "webm" },
    { mimeType: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", extension: "mp4" },
    { mimeType: "video/mp4", extension: "mp4" },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: "video/webm", extension: "webm" };
}

/**
 * Encodes a synchronized talking avatar video (30fps WebGL2 mesh render + decoded audio track)
 * completely inside the browser using MediaRecorder.
 */
export async function renderTalkingAvatarVideo(params: {
  image: HTMLImageElement;
  audioBuffer: AudioBuffer;
  aspectRatio: VideoAspectRatio;
  calibration: AvatarCalibration;
  useManualOverride?: boolean;
  existingRig?: PortraitMeshRig | null;
  enableHeadMotion: boolean;
  enableBlinks: boolean;
  showCaptions: boolean;
  scriptText: string;
  previewCanvas: HTMLCanvasElement;
  onProgress: (progressRatio: number, currentSec: number, totalSec: number) => void;
  abortSignal?: AbortSignal;
}): Promise<RenderedTalkingVideo> {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("Video export is not supported in this browser. Try Chrome, Edge, or Safari.");
  }

  const { width, height } = getAspectDimensions(params.aspectRatio);
  const rig =
    params.existingRig &&
    params.existingRig.width === width &&
    params.existingRig.height === height
      ? params.existingRig
      : await buildPortraitMeshRig({
          image: params.image,
          width,
          height,
          calibration: params.calibration,
          useManualOverride: params.useManualOverride,
        });

  const fps = 25;
  const frameIntervalMs = Math.round(1000 / fps);
  const envelope = analyzeSpeechEnvelope(params.audioBuffer, fps);
  const captions = params.showCaptions
    ? buildCaptionChunks(params.scriptText, params.audioBuffer.duration)
    : [];

  const glRenderer = new WebGLAvatarRenderer(width, height);
  glRenderer.uploadRig(rig);

  // Dedicated fresh in-DOM export canvas (never reset/re-painted by React re-renders and not z-index:-1 culled)
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = width;
  exportCanvas.height = height;
  exportCanvas.style.cssText =
    "position:fixed;bottom:0;right:0;width:64px;height:64px;opacity:0.02;pointer-events:none;";
  document.body.appendChild(exportCanvas);

  const exportCtx = exportCanvas.getContext("2d", { alpha: false });
  if (!exportCtx) {
    glRenderer.dispose();
    exportCanvas.remove();
    throw new Error("Could not initialize video render canvas.");
  }

  const previewCanvas = params.previewCanvas;
  if (previewCanvas.width !== width || previewCanvas.height !== height) {
    previewCanvas.width = width;
    previewCanvas.height = height;
  }
  const previewCtx = previewCanvas.getContext("2d");

  if (typeof exportCanvas.captureStream !== "function") {
    glRenderer.dispose();
    exportCanvas.remove();
    throw new Error("Canvas stream recording is unavailable in this browser.");
  }

  // Draw the initial frame before opening captureStream so track starts with valid pixels
  glRenderer.renderFrame({
    targetCtx: exportCtx,
    rig,
    metrics: envelope[0] || IDLE_VISEME_METRICS,
    enableHeadMotion: params.enableHeadMotion,
    enableBlinks: params.enableBlinks,
    captionLine: captions[0]?.text,
  });
  if (previewCtx) {
    previewCtx.drawImage(exportCanvas, 0, 0);
  }

  const canvasStream = exportCanvas.captureStream(fps);
  const videoTrack = canvasStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx();
  await audioCtx.resume().catch(() => {});

  const mediaDest = audioCtx.createMediaStreamDestination();
  const source = audioCtx.createBufferSource();
  source.buffer = params.audioBuffer;
  source.connect(mediaDest);

  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...mediaDest.stream.getAudioTracks(),
  ]);

  const { mimeType, extension } = pickSupportedVideoMimeType();
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: 3_500_000,
    audioBitsPerSecond: 128_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  return new Promise<RenderedTalkingVideo>((resolve, reject) => {
    let timerId = 0;
    let finished = false;
    let stopping = false;
    const duration = params.audioBuffer.duration;
    const startWallMs = performance.now() + 80;
    const startAudioTime = audioCtx.currentTime + 0.08;

    const cleanup = () => {
      if (timerId) window.clearTimeout(timerId);
      combinedStream.getTracks().forEach((t) => t.stop());
      audioCtx.close().catch(() => {});
      glRenderer.dispose();
      exportCanvas.remove();
    };

    const stopRecordingSafely = () => {
      if (stopping || finished) return;
      stopping = true;
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
      if (recorder.state === "recording") {
        try {
          recorder.requestData();
        } catch {
          // ignore if unsupported
        }
        window.setTimeout(() => {
          if (!finished && recorder.state === "recording") {
            recorder.stop();
          }
        }, 120);
      }
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      try {
        source.stop();
      } catch {
        // ignore
      }
      if (recorder.state !== "inactive") {
        recorder.stop();
      }
      cleanup();
      reject(new Error("Video generation cancelled."));
    };

    if (params.abortSignal) {
      if (params.abortSignal.aborted) {
        handleAbort();
        return;
      }
      params.abortSignal.addEventListener("abort", handleAbort, { once: true });
    }

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error("Browser video encoding failed."));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size === 0) {
        reject(new Error("Rendered video was empty. Please try exporting again."));
        return;
      }
      const url = URL.createObjectURL(blob);
      resolve({
        blob,
        url,
        mimeType,
        extension,
        durationSec: Number(duration.toFixed(2)),
      });
    };

    let mirroredFrame = 0;
    const tickFrame = () => {
      if (finished || stopping) return;
      const frameStartMs = performance.now();
      const elapsed = Math.max(0, (frameStartMs - startWallMs) / 1000);
      const frameIndex = Math.min(envelope.length - 1, Math.floor(elapsed * fps));
      const metrics = envelope[frameIndex] || envelope[0] || IDLE_VISEME_METRICS;
      const activeCaption = captions.find((c) => elapsed >= c.start && elapsed <= c.end)?.text;

      glRenderer.renderFrame({
        targetCtx: exportCtx,
        rig,
        metrics,
        enableHeadMotion: params.enableHeadMotion,
        enableBlinks: params.enableBlinks,
        captionLine: activeCaption,
      });
      videoTrack?.requestFrame?.();

      mirroredFrame++;
      if (previewCtx && mirroredFrame % 2 === 1) {
        previewCtx.drawImage(exportCanvas, 0, 0);
      }

      params.onProgress(
        Math.min(1, elapsed / Math.max(0.1, duration)),
        Math.min(elapsed, duration),
        duration
      );

      if (elapsed >= duration + 0.18) {
        stopRecordingSafely();
        return;
      }

      const workMs = performance.now() - frameStartMs;
      const delayMs = Math.max(8, frameIntervalMs - workMs);
      timerId = window.setTimeout(tickFrame, delayMs);
    };

    recorder.start(250);
    source.start(startAudioTime);
    source.onended = () => {
      window.setTimeout(stopRecordingSafely, 180);
    };
    timerId = window.setTimeout(tickFrame, 16);
  });
}

export function downloadVideoBlob(blob: Blob, filename: string, extension: "mp4" | "webm") {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(`.${extension}`) ? filename : `${filename}.${extension}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
