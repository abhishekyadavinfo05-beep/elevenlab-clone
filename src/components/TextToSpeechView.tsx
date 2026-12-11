import React, { useRef, useState } from "react";
import {
  ChevronRight,
  Download,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
} from "lucide-react";
import { LANGUAGES, SAMPLE_PROMPTS, TTS_MODELS } from "../data/voices";
import { HistoryItem, TTSModelId, VoiceProfile, VoiceSettings } from "../types";
import { VoiceOrb } from "./VoiceOrb";
import { downloadAudioBase64, formatDuration, formatRelativeTime } from "../lib/api";
import { EngineLoadStatus } from "../lib/localTtsEngine";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface TextToSpeechViewProps {
  text: string;
  onTextChange: (val: string) => void;
  selectedVoice: VoiceProfile;
  modelId: TTSModelId;
  onModelChange: (id: TTSModelId) => void;
  settings: VoiceSettings;
  onSettingsChange: (next: VoiceSettings) => void;
  onResetSettings: () => void;
  onOpenVoicePicker: () => void;
  onPreviewVoice: (voice: VoiceProfile) => void;
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
  isGenerating: boolean;
  engineStatus?: EngineLoadStatus;
  error: string | null;
  onGenerate: () => void;
  history: HistoryItem[];
  activeTrackId: string | null;
  isTrackPlaying: boolean;
  onPlayHistoryItem: (item: HistoryItem) => void;
  onDeleteHistoryItem: (id: string) => void;
}

const DEFAULT_TAGS = [
  { label: "<breath>", desc: "Natural inhale pause" },
  { label: "<laugh>", desc: "Light laugh" },
  { label: "<gasp>", desc: "Surprised gasp" },
  { label: "...", desc: "Short pause" },
];

export const TextToSpeechView: React.FC<TextToSpeechViewProps> = ({
  text,
  onTextChange,
  selectedVoice,
  modelId,
  onModelChange,
  settings,
  onSettingsChange,
  onResetSettings,
  onOpenVoicePicker,
  onPreviewVoice,
  previewingVoiceId,
  loadingPreviewVoiceId,
  isGenerating,
  engineStatus,
  error,
  onGenerate,
  history,
  activeTrackId,
  isTrackPlaying,
  onPlayHistoryItem,
  onDeleteHistoryItem,
}) => {
  const [rightTab, setRightTab] = useState<"settings" | "history">("settings");
  const [mobileTab, setMobileTab] = useState<"write" | "settings" | "history">("write");
  const [isDictating, setIsDictating] = useState(false);
  const [dictationError, setDictationError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const insertAtCursor = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      onTextChange(text ? `${text} ${snippet}` : snippet);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const prefix = text.slice(0, start);
    const suffix = text.slice(end);
    const spacer = prefix && !prefix.endsWith(" ") ? " " : "";
    const nextText = `${prefix}${spacer}${snippet} ${suffix}`;
    onTextChange(nextText);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + spacer.length + snippet.length + 1;
      el.setSelectionRange(pos, pos);
    });
  };

  const toggleDictation = () => {
    setDictationError(null);
    if (isDictating) {
      recognitionRef.current?.stop();
      setIsDictating(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setDictationError("Live browser dictation works best in Chrome or Edge.");
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = false;
      rec.lang = settings.language === "Hindi" ? "hi-IN" : "en-US";
      let latestText = text;
      rec.onresult = (event) => {
        let added = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal) {
            added += event.results[i][0].transcript + " ";
          }
        }
        if (added.trim()) {
          latestText = latestText.trim() ? `${latestText.trim()} ${added.trim()}` : added.trim();
          onTextChange(latestText.slice(0, 5000));
        }
      };
      rec.onerror = () => {
        setIsDictating(false);
      };
      rec.onend = () => {
        setIsDictating(false);
      };
      recognitionRef.current = rec;
      rec.start();
      setIsDictating(true);
    } catch {
      setDictationError("Microphone permission is needed for live dictation.");
    }
  };

  const charCount = text.length;
  const maxChars = 5000;
  const recentTtsHistory = history.filter((h) => h.mode === "tts").slice(0, 25);

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Mobile-only 3-Tab Studio Switcher */}
      <div className="lg:hidden px-4 py-2.5 border-b border-neutral-200 bg-white shrink-0">
        <div className="grid grid-cols-3 p-1 bg-neutral-100 rounded-lg">
          <button
            type="button"
            onClick={() => setMobileTab("write")}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mobileTab === "write"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            Write
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileTab("settings");
              setRightTab("settings");
            }}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mobileTab === "settings"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            Settings
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileTab("history");
              setRightTab("history");
            }}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mobileTab === "history"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            History ({recentTtsHistory.length})
          </button>
        </div>
      </div>

      {/* Center Primary Script Workspace */}
      <div
        className={`${
          mobileTab === "write" ? "flex" : "hidden lg:flex"
        } flex-1 flex-col min-h-0 min-w-0 bg-white`}
      >
        {/* Mobile Compact Voice Picker Bar */}
        <div className="lg:hidden px-4 py-2.5 border-b border-neutral-100 bg-neutral-50/40 flex items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenVoicePicker}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <VoiceOrb
              colors={selectedVoice.avatarColors}
              size="xs"
              isPlaying={previewingVoiceId === selectedVoice.id}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-neutral-950 truncate">
                {selectedVoice.name}
              </div>
              <div className="text-[11px] text-neutral-500 truncate">
                {selectedVoice.accent} · {selectedVoice.category}
              </div>
            </div>
            <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-neutral-500 shrink-0">
              <span>Voice</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>
          <button
            type="button"
            onClick={() => onPreviewVoice(selectedVoice)}
            disabled={loadingPreviewVoiceId === selectedVoice.id}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg shrink-0 cursor-pointer"
            aria-label={`Preview ${selectedVoice.name}`}
          >
            {loadingPreviewVoiceId === selectedVoice.id ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
            <span>{previewingVoiceId === selectedVoice.id ? "Stop" : "Sample"}</span>
          </button>
        </div>

        {/* Sample Presets Strip */}
        <div className="px-4 lg:px-8 pt-3 lg:pt-4 pb-2.5 lg:pb-3 border-b border-neutral-100 flex items-center gap-2 overflow-x-auto shrink-0">
          <span className="text-xs text-neutral-400 shrink-0 mr-1">Try a script</span>
          {SAMPLE_PROMPTS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                onTextChange(preset.text);
                onSettingsChange({ ...settings, language: preset.language });
              }}
              className="px-3 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200/80 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Distraction-Free Text Editor */}
        <div className="flex-1 flex flex-col px-4 lg:px-8 py-4 lg:py-5 min-h-0">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => onTextChange(e.target.value.slice(0, maxChars))}
            placeholder="Start typing here or paste any script in English, Hindi, Hinglish, or 29+ languages to turn it into lifelike speech..."
            className="flex-1 min-h-[140px] w-full resize-none bg-transparent text-[16px] leading-[1.7] text-neutral-950 placeholder:text-neutral-400 focus:outline-none"
          />

          {(error || dictationError) && (
            <div className="mt-3 px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 shrink-0">
              {error || dictationError}
            </div>
          )}

          {/* Expressive Vocal Tags + Dictate Bar */}
          <div className="pt-3.5 mt-2 border-t border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0 sm:flex-wrap">
              <span className="text-xs text-neutral-400 mr-1 shrink-0">Cue</span>
              {DEFAULT_TAGS.map((tag) => (
                <button
                  key={tag.label}
                  type="button"
                  onClick={() => insertAtCursor(tag.label)}
                  title={tag.desc}
                  className="px-2.5 py-1 text-xs font-mono text-neutral-600 hover:text-neutral-950 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200/70 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {tag.label}
                </button>
              ))}
              <button
                type="button"
                onClick={toggleDictation}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isDictating
                    ? "bg-red-600 text-white border-red-600"
                    : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50"
                }`}
              >
                {isDictating ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    <span>Stop</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" />
                    <span>Dictate</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 sm:ml-auto">
              <span className="text-xs font-mono tabular-nums text-neutral-500 shrink-0">
                {charCount.toLocaleString()} / {maxChars.toLocaleString()}
              </span>
              <button
                type="button"
                onClick={onGenerate}
                disabled={isGenerating || !text.trim()}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {engineStatus?.state === "loading"
                        ? `Loading AI (${engineStatus.progress}%)`
                        : "Generating..."}
                    </span>
                  </>
                ) : (
                  <span>Generate speech</span>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right ElevenLabs Settings & History Drawer */}
      <aside
        className={`${
          mobileTab === "write" ? "hidden lg:flex" : "flex flex-1"
        } w-full lg:w-[360px] xl:w-[384px] lg:flex-initial shrink-0 lg:border-l border-neutral-200 bg-neutral-50/40 flex-col min-h-0 overflow-hidden`}
      >
        {/* Desktop Segmented Panel Tabs */}
        <div className="hidden lg:block px-5 pt-4 pb-3 border-b border-neutral-200/80 bg-white">
          <div className="grid grid-cols-2 p-1 bg-neutral-100 rounded-lg">
            <button
              type="button"
              onClick={() => setRightTab("settings")}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                rightTab === "settings"
                  ? "bg-white text-neutral-950 shadow-xs"
                  : "text-neutral-600 hover:text-neutral-950"
              }`}
            >
              Settings
            </button>
            <button
              type="button"
              onClick={() => setRightTab("history")}
              className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                rightTab === "history"
                  ? "bg-white text-neutral-950 shadow-xs"
                  : "text-neutral-600 hover:text-neutral-950"
              }`}
            >
              History ({recentTtsHistory.length})
            </button>
          </div>
        </div>

        {rightTab === "settings" ? (
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
            {/* Voice Selector */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-900">Voice</label>
                <button
                  type="button"
                  onClick={() => onPreviewVoice(selectedVoice)}
                  disabled={loadingPreviewVoiceId === selectedVoice.id}
                  className="inline-flex items-center gap-1 text-xs font-medium text-neutral-600 hover:text-neutral-950 cursor-pointer"
                >
                  {loadingPreviewVoiceId === selectedVoice.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {previewingVoiceId === selectedVoice.id ? "Stop sample" : "Preview"}
                  </span>
                </button>
              </div>
              <button
                type="button"
                onClick={onOpenVoicePicker}
                className="w-full flex items-center justify-between gap-3 p-3 bg-white border border-neutral-200 hover:border-neutral-400 rounded-xl transition-colors text-left cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <VoiceOrb
                    colors={selectedVoice.avatarColors}
                    size="sm"
                    isPlaying={previewingVoiceId === selectedVoice.id}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-neutral-950 truncate">
                      {selectedVoice.name}
                    </div>
                    <div className="text-xs text-neutral-500 truncate">
                      {selectedVoice.accent} · {selectedVoice.category}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
              </button>
            </div>

            {/* Model Selector */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-neutral-900">Model</label>
              <div className="space-y-2">
                {TTS_MODELS.map((m) => {
                  const active = modelId === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onModelChange(m.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                        active
                          ? "bg-white border-neutral-950 ring-1 ring-neutral-950/10"
                          : "bg-white border-neutral-200 hover:border-neutral-300"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-neutral-950">{m.name}</span>
                        <span className="text-[11px] text-neutral-500">{m.languages}</span>
                      </div>
                      <p className="text-xs text-neutral-500 mt-1 leading-relaxed">{m.tagline}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Language Selector */}
            <div className="space-y-2">
              <label htmlFor="tts-language" className="text-xs font-semibold text-neutral-900">
                Language / Accent Guidance
              </label>
              <select
                id="tts-language"
                value={settings.language}
                onChange={(e) => onSettingsChange({ ...settings, language: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-900"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            {/* Voice Calibration Sliders */}
            <div className="pt-2 border-t border-neutral-200/80 space-y-5">
              {/* Speed */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-900">Speed</span>
                  <span className="text-xs font-mono tabular-nums text-neutral-600">
                    {settings.speed.toFixed(2)}x
                  </span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.2}
                  step={0.05}
                  value={settings.speed}
                  onChange={(e) =>
                    onSettingsChange({ ...settings, speed: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
                <div className="flex justify-between text-[11px] text-neutral-400">
                  <span>Slower</span>
                  <span>Faster</span>
                </div>
              </div>

              {/* Stability */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-900">Stability</span>
                  <span className="text-xs font-mono tabular-nums text-neutral-600">
                    {Math.round(settings.stability * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.stability}
                  onChange={(e) =>
                    onSettingsChange({ ...settings, stability: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
                <div className="flex justify-between text-[11px] text-neutral-400">
                  <span>More variable</span>
                  <span>More stable</span>
                </div>
              </div>

              {/* Similarity */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-900">Similarity</span>
                  <span className="text-xs font-mono tabular-nums text-neutral-600">
                    {Math.round(settings.similarity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.similarity}
                  onChange={(e) =>
                    onSettingsChange({ ...settings, similarity: Number(e.target.value) })
                  }
                  className="studio-slider"
                />
                <div className="flex justify-between text-[11px] text-neutral-400">
                  <span>Low</span>
                  <span>High</span>
                </div>
              </div>

              {/* Style Exaggeration */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-900">
                    Style Exaggeration
                  </span>
                  <span className="text-xs font-mono tabular-nums text-neutral-600">
                    {Math.round(settings.styleExaggeration * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.styleExaggeration}
                  onChange={(e) =>
                    onSettingsChange({
                      ...settings,
                      styleExaggeration: Number(e.target.value),
                    })
                  }
                  className="studio-slider"
                />
                <div className="flex justify-between text-[11px] text-neutral-400">
                  <span>None</span>
                  <span>Exaggerated</span>
                </div>
              </div>

              {/* Speaker Boost Toggle */}
              <div className="flex items-center justify-between pt-1">
                <div>
                  <div className="text-xs font-semibold text-neutral-900">Speaker boost</div>
                  <div className="text-[11px] text-neutral-500">
                    Enhances studio clarity and vocal presence
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.speakerBoost}
                  onClick={() =>
                    onSettingsChange({
                      ...settings,
                      speakerBoost: !settings.speakerBoost,
                    })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
                    settings.speakerBoost ? "bg-neutral-950" : "bg-neutral-300"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform mt-0.5 ${
                      settings.speakerBoost ? "translate-x-4.5" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="pt-2 border-t border-neutral-200/80">
              <button
                type="button"
                onClick={onResetSettings}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-950 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset values</span>
              </button>
            </div>
          </div>
        ) : (
          /* Compact History Drawer */
          <div className="flex-1 overflow-y-auto divide-y divide-neutral-200/70">
            {recentTtsHistory.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <SlidersHorizontal className="w-5 h-5 text-neutral-300 mx-auto mb-2.5" />
                <p className="text-sm font-medium text-neutral-800">No generations yet</p>
                <p className="text-xs text-neutral-500 mt-1">
                  Your generated speech clips appear here automatically and stay saved locally.
                </p>
              </div>
            ) : (
              recentTtsHistory.map((item) => {
                const isActive = activeTrackId === item.id;
                const playingThis = isActive && isTrackPlaying;
                return (
                  <div
                    key={item.id}
                    className={`p-4 transition-colors ${
                      isActive ? "bg-white" : "hover:bg-white/80"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onPlayHistoryItem(item)}
                        className="flex items-start gap-2.5 text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <VoiceOrb
                          colors={item.voiceAvatarColors}
                          size="xs"
                          isPlaying={playingThis}
                          className="mt-0.5"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs text-neutral-900 line-clamp-2 leading-relaxed">
                            {item.text}
                          </p>
                          <p className="text-[11px] text-neutral-500 mt-1 font-mono tabular-nums">
                            {item.voiceName} · {formatDuration(item.durationSec)} ·{" "}
                            {formatRelativeTime(item.createdAt)}
                          </p>
                        </div>
                      </button>
                    </div>
                    <div className="flex items-center gap-2 mt-2.5 pl-7">
                      <button
                        type="button"
                        onClick={() => onPlayHistoryItem(item)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-700 hover:text-neutral-950 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>{playingThis ? "Pause" : "Play"}</span>
                      </button>
                      <span className="text-neutral-300 text-xs">·</span>
                      <button
                        type="button"
                        onClick={() => onTextChange(item.text)}
                        className="text-[11px] font-medium text-neutral-600 hover:text-neutral-950 cursor-pointer"
                      >
                        Load text
                      </button>
                      <span className="text-neutral-300 text-xs">·</span>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAudioBase64(
                            item.audioBase64,
                            `elevenvoice-${item.voiceName.toLowerCase()}-${item.createdAt}.wav`
                          )
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-neutral-950 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>WAV</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteHistoryItem(item.id)}
                        className="ml-auto p-1 text-neutral-400 hover:text-red-600 cursor-pointer"
                        aria-label="Delete clip"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </aside>
    </div>
  );
};
