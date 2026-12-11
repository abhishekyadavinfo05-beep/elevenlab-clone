export type KokoroVoiceId =
  | "af_heart"
  | "af_alloy"
  | "af_aoede"
  | "af_bella"
  | "af_jessica"
  | "af_kore"
  | "af_nicole"
  | "af_nova"
  | "af_river"
  | "af_sarah"
  | "af_sky"
  | "am_adam"
  | "am_echo"
  | "am_eric"
  | "am_fenrir"
  | "am_liam"
  | "am_michael"
  | "am_onyx"
  | "am_puck"
  | "am_santa"
  | "bf_alice"
  | "bf_emma"
  | "bf_isabella"
  | "bf_lily"
  | "bm_daniel"
  | "bm_fable"
  | "bm_george"
  | "bm_lewis";

export type BaseVoiceName = KokoroVoiceId;

export type VoiceSource = "premade" | "cloned" | "designed";

export type VoiceCategory =
  | "Narration"
  | "Conversational"
  | "Storytelling"
  | "News"
  | "Characters"
  | "Social Media"
  | "Audiobook";

export interface VoiceProfile {
  id: string;
  name: string;
  gender: "Male" | "Female" | "Neutral";
  age: "Young" | "Middle-aged" | "Old";
  accent: string;
  category: VoiceCategory;
  description: string;
  toneSummary: string;
  baseVoice: BaseVoiceName;
  pitchSemitones?: number;
  warmthDb?: number;
  stylePrompt: string;
  sampleLine: string;
  source: VoiceSource;
  avatarColors: [string, string, string];
  createdAt?: number;
  previewAudioBase64?: string;
  transcript?: string;
}

export type TTSModelId = "eleven_multilingual_v2" | "eleven_flash_v2_5";

export interface TTSModelOption {
  id: TTSModelId;
  name: string;
  tagline: string;
  languages: string;
  bestFor: string;
}

export interface VoiceSettings {
  stability: number;
  similarity: number;
  styleExaggeration: number;
  speed: number;
  speakerBoost: boolean;
  language: string;
}

export interface HistoryItem {
  id: string;
  text: string;
  voiceId: string;
  voiceName: string;
  voiceAvatarColors: [string, string, string];
  modelId: TTSModelId | "speech_to_speech" | "studio_dialogue";
  modelLabel: string;
  audioBase64: string;
  mimeType: string;
  durationSec: number;
  createdAt: number;
  settings?: VoiceSettings;
  mode: "tts" | "sts" | "dialogue";
}

export interface DesignVariation {
  id: string;
  label: string;
  baseVoice: BaseVoiceName;
  pitchSemitones: number;
  warmthDb: number;
  stylePrompt: string;
  toneSummary: string;
  gender: string;
  age: string;
  accent: string;
  audioBase64: string;
  durationSec: number;
}

export interface DialogueLine {
  id: string;
  speakerSlot: 1 | 2;
  text: string;
  direction: string;
}

export type VideoAspectRatio = "1:1" | "9:16" | "16:9";

export interface AvatarCalibration {
  mouthX: number; // normalized 0..1 relative to canvas width
  mouthY: number; // normalized 0..1 relative to canvas height
  mouthScale: number; // 0.6..1.6 multiplier
  eyeY: number; // normalized 0..1 relative to canvas height
}

export type ActiveNavSection =
  | "tts"
  | "sts"
  | "avatar_maker"
  | "avatar"
  | "voices"
  | "clone"
  | "design"
  | "dialogue"
  | "history";
