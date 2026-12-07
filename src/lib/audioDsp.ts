import { KokoroVoiceId, VoiceProfile } from "../types";

export interface ClonedAudioMetrics {
  durationSec: number;
  estimatedPitchHz: number;
  brightnessRatio: number;
  baseVoice: KokoroVoiceId;
  pitchSemitones: number;
  warmthDb: number;
  gender: "Male" | "Female" | "Neutral";
  age: "Young" | "Middle-aged" | "Old";
  toneSummary: string;
  stylePrompt: string;
}

/**
 * Encodes mono Float32Array [-1, 1] PCM into a base64 WAV string (16-bit PCM).
 */
export function encodeFloat32ToWavBase64(
  samples: Float32Array,
  sampleRate: number
): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Simple high-quality linear-interpolated pitch shift that preserves duration
 * via OLA (Overlap-Add) grain resampling for subtle semitone character sculpting (-3 to +3 st).
 */
function shiftPitchPreserveDuration(
  input: Float32Array,
  sampleRate: number,
  semitones: number
): Float32Array {
  if (Math.abs(semitones) < 0.08) return input;
  const clamped = Math.max(-3.5, Math.min(3.5, semitones));
  const pitchFactor = Math.pow(2, clamped / 12);

  // Resample inside overlapping Hann-windowed grains so duration stays identical
  const grainSize = Math.round(sampleRate * 0.045); // 45ms grains
  const hopOut = Math.round(grainSize / 2);
  const output = new Float32Array(input.length);
  const norm = new Float32Array(input.length);

  for (let pos = 0; pos + grainSize < input.length; pos += hopOut) {
    for (let i = 0; i < grainSize; i++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (grainSize - 1)));
      const srcOffset = i * pitchFactor;
      const srcIdx = pos + srcOffset;
      const idx0 = Math.floor(srcIdx);
      const frac = srcIdx - idx0;
      if (idx0 >= 0 && idx0 + 1 < input.length) {
        const sample = input[idx0] * (1 - frac) + input[idx0 + 1] * frac;
        output[pos + i] += sample * win;
        norm[pos + i] += win;
      }
    }
  }

  for (let i = 0; i < output.length; i++) {
    if (norm[i] > 0.001) {
      output[i] /= norm[i];
    } else {
      output[i] = input[i];
    }
  }
  return output;
}

/**
 * Applies studio EQ, warmth, speaker-boost presence, and soft limiting via OfflineAudioContext.
 */
export async function applyVocalDsp(
  rawSamples: Float32Array,
  sampleRate: number,
  options: {
    pitchSemitones?: number;
    warmthDb?: number;
    speakerBoost?: boolean;
    stability?: number;
    styleExaggeration?: number;
  }
): Promise<Float32Array> {
  const pitched = shiftPitchPreserveDuration(
    rawSamples,
    sampleRate,
    options.pitchSemitones ?? 0
  );

  const length = pitched.length;
  if (length === 0) return pitched;

  const ctx = new OfflineAudioContext(1, length, sampleRate);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  buffer.copyToChannel(new Float32Array(pitched), 0);

  const source = ctx.createBufferSource();
  source.buffer = buffer;

  // Low-shelf warmth filter
  const lowShelf = ctx.createBiquadFilter();
  lowShelf.type = "lowshelf";
  lowShelf.frequency.value = 140;
  lowShelf.gain.value = (options.warmthDb ?? 1.5) + (options.styleExaggeration ?? 0.2) * 1.5;

  // High-shelf studio clarity filter (Speaker boost)
  const highShelf = ctx.createBiquadFilter();
  highShelf.type = "highshelf";
  highShelf.frequency.value = 3600;
  highShelf.gain.value = options.speakerBoost !== false ? 2.8 : 0.4;

  // Gentle vocal dynamics compressor (Stability shapes compression ratio)
  const compressor = ctx.createDynamicsCompressor();
  const stability = options.stability ?? 0.5;
  compressor.threshold.value = options.speakerBoost !== false ? -18 : -14;
  compressor.knee.value = 14;
  compressor.ratio.value = 1.6 + stability * 2.4;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.16;

  source.connect(lowShelf);
  lowShelf.connect(highShelf);
  highShelf.connect(compressor);
  compressor.connect(ctx.destination);

  source.start(0);
  const rendered = await ctx.startRendering();
  const out = rendered.getChannelData(0);

  // Peak normalize safely to -1dB (0.89)
  let maxAbs = 0;
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 0.001) {
    const gain = Math.min(1.6, 0.89 / maxAbs);
    for (let i = 0; i < out.length; i++) {
      out[i] *= gain;
    }
  }

  return out;
}

export function concatAudioSegments(
  segments: Float32Array[],
  sampleRate: number,
  pauseMs = 220
): Float32Array {
  const gapSamples = Math.round((pauseMs / 1000) * sampleRate);
  const totalLen =
    segments.reduce((sum, seg) => sum + seg.length, 0) +
    Math.max(0, segments.length - 1) * gapSamples;
  const out = new Float32Array(totalLen);
  let cursor = 0;
  segments.forEach((seg, idx) => {
    out.set(seg, cursor);
    cursor += seg.length;
    if (idx < segments.length - 1) {
      cursor += gapSamples;
    }
  });
  return out;
}

/**
 * Estimates fundamental pitch (F0 Hz) via normalized autocorrelation on voiced frames.
 */
function estimateMedianPitchHz(samples: Float32Array, sampleRate: number): number {
  const frameSize = Math.round(sampleRate * 0.04); // 40ms
  const hop = Math.round(sampleRate * 0.02);
  const minLag = Math.round(sampleRate / 340); // 340 Hz max
  const maxLag = Math.round(sampleRate / 70); // 70 Hz min
  const pitches: number[] = [];

  for (let start = 0; start + frameSize < samples.length; start += hop) {
    let energy = 0;
    for (let i = 0; i < frameSize; i++) {
      const v = samples[start + i];
      energy += v * v;
    }
    const rms = Math.sqrt(energy / frameSize);
    if (rms < 0.015) continue; // skip silence

    let bestLag = -1;
    let bestCorr = 0.45; // voiced threshold

    for (let lag = minLag; lag <= maxLag; lag++) {
      let num = 0;
      let denA = 0;
      let denB = 0;
      for (let i = 0; i < frameSize - lag; i++) {
        const a = samples[start + i];
        const b = samples[start + i + lag];
        num += a * b;
        denA += a * a;
        denB += b * b;
      }
      const corr = num / (Math.sqrt(denA * denB) + 1e-9);
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }

    if (bestLag > 0) {
      pitches.push(sampleRate / bestLag);
    }
    if (pitches.length >= 120) break;
  }

  if (pitches.length === 0) return 155;
  pitches.sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length / 2)];
}

/**
 * Analyzes an uploaded or recorded audio clip directly inside the browser
 * to extract fundamental frequency, brightness, and acoustic voice matching.
 */
export async function analyzeVoiceSampleInBrowser(
  blob: Blob,
  userDescription = ""
): Promise<ClonedAudioMetrics> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    const sampleRate = audioBuffer.sampleRate;
    const durationSec = Number(audioBuffer.duration.toFixed(2));

    const pitchHz = estimateMedianPitchHz(channelData, sampleRate);

    // Zero-crossing rate indicates vocal brightness / airiness
    let zcr = 0;
    const limit = Math.min(channelData.length, sampleRate * 12);
    for (let i = 1; i < limit; i++) {
      if ((channelData[i] >= 0 && channelData[i - 1] < 0) || (channelData[i] < 0 && channelData[i - 1] >= 0)) {
        zcr++;
      }
    }
    const brightnessRatio = zcr / Math.max(1, limit);

    const descLower = userDescription.toLowerCase();
    const isFemaleHint =
      descLower.includes("female") || descLower.includes("woman") || descLower.includes("girl");
    const isMaleHint =
      descLower.includes("male") || descLower.includes("man") || descLower.includes("boy");
    const isBritishHint = descLower.includes("british") || descLower.includes("uk");

    const isFemale = isFemaleHint || (!isMaleHint && pitchHz >= 165);

    let baseVoice: KokoroVoiceId = "af_heart";
    let referenceHz = 195;
    let warmthDb = 1.8;

    if (isFemale) {
      if (isBritishHint) {
        baseVoice = brightnessRatio > 0.09 ? "bf_alice" : "bf_emma";
        referenceHz = 195;
      } else if (pitchHz >= 210) {
        baseVoice = "af_sky";
        referenceHz = 215;
        warmthDb = 1.0;
      } else if (pitchHz >= 188) {
        baseVoice = brightnessRatio > 0.085 ? "af_bella" : "af_heart";
        referenceHz = 195;
        warmthDb = 1.8;
      } else {
        baseVoice = "af_kore";
        referenceHz = 175;
        warmthDb = 2.4;
      }
    } else {
      if (isBritishHint) {
        baseVoice = pitchHz < 120 ? "bm_george" : "bm_daniel";
        referenceHz = 118;
      } else if (pitchHz < 112) {
        baseVoice = "am_adam";
        referenceHz = 105;
        warmthDb = 3.2;
      } else if (pitchHz < 135) {
        baseVoice = brightnessRatio > 0.08 ? "am_fenrir" : "am_michael";
        referenceHz = 122;
        warmthDb = 2.4;
      } else {
        baseVoice = "am_puck";
        referenceHz = 142;
        warmthDb = 1.4;
      }
    }

    // Compute fine semitone shift to match the user's measured pitch
    const rawSemitones = 12 * Math.log2(pitchHz / referenceHz);
    const pitchSemitones = Number(Math.max(-2.6, Math.min(2.6, rawSemitones)).toFixed(2));

    const gender: VoiceProfile["gender"] = isFemale ? "Female" : "Male";
    const age: VoiceProfile["age"] =
      pitchHz < 110 || (isFemale && pitchHz < 170)
        ? "Middle-aged"
        : pitchHz > 210
          ? "Young"
          : "Middle-aged";

    const pitchLabel =
      pitchHz < 115 ? "Deep resonant" : pitchHz < 160 ? "Warm mid-register" : pitchHz < 205 ? "Clear poised" : "Bright expressive";

    const toneSummary = `${pitchLabel} (${Math.round(pitchHz)} Hz)`;
    const stylePrompt = `${toneSummary} cloned ${gender.toLowerCase()} voice${userDescription ? ` — ${userDescription}` : ""}`;

    return {
      durationSec,
      estimatedPitchHz: Math.round(pitchHz),
      brightnessRatio: Number(brightnessRatio.toFixed(4)),
      baseVoice,
      pitchSemitones,
      warmthDb,
      gender,
      age,
      toneSummary,
      stylePrompt,
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
