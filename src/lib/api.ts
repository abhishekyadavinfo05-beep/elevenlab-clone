import {
  DesignVariation,
  DialogueLine,
  KokoroVoiceId,
  TTSModelId,
  VoiceProfile,
  VoiceSettings,
} from "../types";
import {
  analyzeVoiceSampleInBrowser,
  concatAudioSegments,
  encodeFloat32ToWavBase64,
} from "./audioDsp";
import { synthesizeRawFloat32, synthesizeWavBase64 } from "./localTtsEngine";

export async function synthesizeSpeech(params: {
  text: string;
  voice: VoiceProfile;
  modelId: TTSModelId;
  settings: VoiceSettings;
}): Promise<{ audioBase64: string; mimeType: string; durationSec: number }> {
  const speedMultiplier =
    params.modelId === "eleven_flash_v2_5"
      ? Math.min(1.3, params.settings.speed * 1.04)
      : params.settings.speed;

  return synthesizeWavBase64({
    text: params.text,
    voiceId: params.voice.baseVoice,
    speed: speedMultiplier,
    pitchSemitones: params.voice.pitchSemitones ?? 0,
    warmthDb: params.voice.warmthDb ?? 1.5,
    speakerBoost: params.settings.speakerBoost,
    stability: params.settings.stability,
    styleExaggeration: params.settings.styleExaggeration,
  });
}

export async function cloneVoiceFromAudio(params: {
  name: string;
  description: string;
  audioBlob: Blob;
}): Promise<{
  profile: {
    gender: "Male" | "Female" | "Neutral";
    age: "Young" | "Middle-aged" | "Old";
    accent: string;
    baseVoice: VoiceProfile["baseVoice"];
    pitchSemitones: number;
    warmthDb: number;
    category: VoiceProfile["category"];
    toneSummary: string;
    stylePrompt: string;
  };
  transcript: string;
  previewAudioBase64: string;
  previewDurationSec: number;
}> {
  const metrics = await analyzeVoiceSampleInBrowser(params.audioBlob, params.description);
  const previewLine = `Hello, this is ${params.name.trim()}. My cloned voice profile is calibrated at ${metrics.estimatedPitchHz} hertz and ready for unlimited speech.`;

  const preview = await synthesizeWavBase64({
    text: previewLine,
    voiceId: metrics.baseVoice,
    speed: 1.0,
    pitchSemitones: metrics.pitchSemitones,
    warmthDb: metrics.warmthDb,
    speakerBoost: true,
    stability: 0.55,
    styleExaggeration: 0.25,
  });

  return {
    profile: {
      gender: metrics.gender,
      age: metrics.age,
      accent: params.description.toLowerCase().includes("british")
        ? "British"
        : params.description.toLowerCase().includes("indian") ||
            params.description.toLowerCase().includes("hindi")
          ? "Indian"
          : "Neutral",
      baseVoice: metrics.baseVoice,
      pitchSemitones: metrics.pitchSemitones,
      warmthDb: metrics.warmthDb,
      category: "Conversational",
      toneSummary: metrics.toneSummary,
      stylePrompt: metrics.stylePrompt,
    },
    transcript: `Acoustic signature captured (${metrics.durationSec}s · ${metrics.estimatedPitchHz} Hz F0)`,
    previewAudioBase64: preview.audioBase64,
    previewDurationSec: preview.durationSec,
  };
}

export async function designVoicesFromPrompt(params: {
  prompt: string;
  gender: string;
  age: string;
  accent: string;
  accentStrength: number;
  previewText: string;
}): Promise<{ variations: DesignVariation[] }> {
  const p = params.prompt.toLowerCase();
  const isBritish =
    params.accent.toLowerCase() === "british" || p.includes("british") || p.includes("uk");
  const wantFemale =
    params.gender === "Female" ||
    (params.gender === "Any" &&
      (p.includes("female") || p.includes("woman") || p.includes("girl")));
  const wantMale =
    params.gender === "Male" ||
    (params.gender === "Any" &&
      (p.includes("male") || p.includes("man") || p.includes("baritone") || p.includes("detective")));

  const agePitch = params.age === "Young" ? 0.5 : params.age === "Old" ? -0.9 : 0;

  let candidates: Array<{
    label: string;
    baseVoice: KokoroVoiceId;
    pitchSemitones: number;
    warmthDb: number;
    toneSummary: string;
    speed: number;
  }>;

  if (wantFemale) {
    candidates = isBritish
      ? [
          { label: "Poised & Warm", baseVoice: "bf_emma", pitchSemitones: agePitch, warmthDb: 2.0, toneSummary: "Warm British studio voice", speed: 1.0 },
          { label: "Crisp & Bright", baseVoice: "bf_alice", pitchSemitones: agePitch + 0.5, warmthDb: 1.0, toneSummary: "Crisp broadcast clarity", speed: 1.04 },
          { label: "Deep Velvet", baseVoice: "bf_lily", pitchSemitones: agePitch - 0.6, warmthDb: 2.8, toneSummary: "Rich dramatic narration", speed: 0.96 },
        ]
      : [
          { label: "Warm & Natural", baseVoice: "af_heart", pitchSemitones: agePitch, warmthDb: 1.8, toneSummary: "Balanced studio warmth", speed: 1.0 },
          { label: "Expressive & Bright", baseVoice: "af_bella", pitchSemitones: agePitch + 0.4, warmthDb: 1.2, toneSummary: "Expressive storytelling flow", speed: 1.03 },
          { label: "Deep & Grounded", baseVoice: "af_kore", pitchSemitones: agePitch - 0.8, warmthDb: 2.8, toneSummary: "Grounded close-mic presence", speed: 0.96 },
        ];
  } else if (wantMale) {
    candidates = isBritish
      ? [
          { label: "Refined Narrator", baseVoice: "bm_george", pitchSemitones: agePitch, warmthDb: 2.4, toneSummary: "Refined British narrator", speed: 0.98 },
          { label: "Crisp Anchor", baseVoice: "bm_daniel", pitchSemitones: agePitch + 0.3, warmthDb: 1.4, toneSummary: "Authoritative broadcast edge", speed: 1.02 },
          { label: "Deep Resonance", baseVoice: "bm_lewis", pitchSemitones: agePitch - 0.8, warmthDb: 3.0, toneSummary: "Deep literary resonance", speed: 0.95 },
        ]
      : [
          { label: "Balanced Studio", baseVoice: "am_fenrir", pitchSemitones: agePitch, warmthDb: 2.0, toneSummary: "Balanced studio delivery", speed: 1.0 },
          { label: "Upbeat & Clear", baseVoice: "am_puck", pitchSemitones: agePitch + 0.6, warmthDb: 1.0, toneSummary: "Energetic creator cadence", speed: 1.04 },
          { label: "Deep Baritone", baseVoice: "am_adam", pitchSemitones: agePitch - 0.9, warmthDb: 3.2, toneSummary: "Deep documentary gravitas", speed: 0.95 },
        ];
  } else {
    candidates = [
      { label: "Warm & Neutral", baseVoice: "af_river", pitchSemitones: -0.6 + agePitch, warmthDb: 1.8, toneSummary: "Calm gender-neutral poise", speed: 1.0 },
      { label: "Crisp Conversational", baseVoice: "am_liam", pitchSemitones: 0.4 + agePitch, warmthDb: 1.2, toneSummary: "Clear conversational pacing", speed: 1.03 },
      { label: "Velvet Storyteller", baseVoice: "bf_isabella", pitchSemitones: -0.4 + agePitch, warmthDb: 2.6, toneSummary: "Velvet narrative warmth", speed: 0.96 },
    ];
  }

  const sampleText =
    params.previewText.trim() ||
    "Every unforgettable story begins with a voice that makes you stop and listen closely.";

  const variations: DesignVariation[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const audio = await synthesizeWavBase64({
      text: sampleText,
      voiceId: c.baseVoice,
      speed: c.speed,
      pitchSemitones: c.pitchSemitones,
      warmthDb: c.warmthDb,
      speakerBoost: true,
      stability: 0.5,
      styleExaggeration: 0.35,
    });

    variations.push({
      id: `design_take_${Date.now()}_${i}`,
      label: c.label,
      baseVoice: c.baseVoice,
      pitchSemitones: c.pitchSemitones,
      warmthDb: c.warmthDb,
      stylePrompt: `${params.prompt.trim()} — ${c.label}`,
      toneSummary: c.toneSummary,
      gender: params.gender === "Any" ? (wantMale ? "Male" : wantFemale ? "Female" : "Neutral") : params.gender,
      age: params.age,
      accent: params.accent,
      audioBase64: audio.audioBase64,
      durationSec: audio.durationSec,
    });
  }

  return { variations };
}

export async function convertSpeechToSpeech(params: {
  sourceBlob: Blob;
  transcriptText: string;
  targetVoice: VoiceProfile;
  stability: number;
  similarity: number;
  styleExaggeration: number;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  transcript: string;
  performanceNotes: string;
}> {
  const cleanTranscript = params.transcriptText.trim();
  if (!cleanTranscript) {
    throw new Error("Please enter or dictate the spoken lines from your audio take.");
  }

  // Analyze source audio duration to estimate pacing rate automatically
  const metrics = await analyzeVoiceSampleInBrowser(params.sourceBlob, "");
  const wordCount = cleanTranscript.split(/\s+/).filter(Boolean).length;
  const sourceWps = wordCount / Math.max(0.8, metrics.durationSec);
  const estimatedSpeed = Number(Math.max(0.8, Math.min(1.25, sourceWps / 2.6)).toFixed(2));

  const res = await synthesizeWavBase64({
    text: cleanTranscript,
    voiceId: params.targetVoice.baseVoice,
    speed: estimatedSpeed,
    pitchSemitones: params.targetVoice.pitchSemitones ?? 0,
    warmthDb: params.targetVoice.warmthDb ?? 1.8,
    speakerBoost: true,
    stability: params.stability,
    styleExaggeration: params.styleExaggeration,
  });

  return {
    audioBase64: res.audioBase64,
    mimeType: res.mimeType,
    durationSec: res.durationSec,
    transcript: cleanTranscript,
    performanceNotes: `Matched source pacing (${metrics.durationSec}s · ${estimatedSpeed}x rate) into ${params.targetVoice.name}`,
  };
}

export async function synthesizeDialogue(params: {
  lines: DialogueLine[];
  speaker1: VoiceProfile;
  speaker2: VoiceProfile;
}): Promise<{ audioBase64: string; mimeType: string; durationSec: number }> {
  const validLines = params.lines.filter((l) => l.text.trim().length > 0);
  if (validLines.length === 0) {
    throw new Error("Add at least one dialogue line.");
  }

  const segments: Float32Array[] = [];
  let sampleRate = 24000;

  for (const line of validLines) {
    const spk = line.speakerSlot === 1 ? params.speaker1 : params.speaker2;
    const dir = line.direction.toLowerCase();
    const speed =
      dir.includes("fast") || dir.includes("excited")
        ? 1.07
        : dir.includes("slow") || dir.includes("whisper")
          ? 0.92
          : 1.0;

    const rendered = await synthesizeRawFloat32({
      text: line.text,
      voiceId: spk.baseVoice,
      speed,
      pitchSemitones: spk.pitchSemitones ?? 0,
      warmthDb: spk.warmthDb ?? 1.6,
      speakerBoost: true,
      stability: 0.5,
      styleExaggeration: 0.3,
    });
    sampleRate = rendered.sampleRate;
    segments.push(rendered.samples);
  }

  const combined = concatAudioSegments(segments, sampleRate, 260);
  const durationSec = Number((combined.length / sampleRate).toFixed(2));
  const audioBase64 = encodeFloat32ToWavBase64(combined, sampleRate);

  return {
    audioBase64,
    mimeType: "audio/wav",
    durationSec,
  };
}

export function base64ToBlobUrl(base64: string, mimeType = "audio/wav"): string {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

export function downloadAudioBase64(base64: string, filename: string, mimeType = "audio/wav") {
  const url = base64ToBlobUrl(base64, mimeType);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".wav") ? filename : `${filename}.wav`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  const d = new Date(timestamp);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
