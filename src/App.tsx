import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AudioLines,
  Clock,
  Fingerprint,
  Library,
  Menu,
  Mic2,
  Sliders,
  Sparkles,
  Users,
  Video,
  X,
} from "lucide-react";
import { PREMADE_VOICES, TTS_MODELS } from "./data/voices";
import {
  ActiveNavSection,
  HistoryItem,
  TTSModelId,
  VoiceProfile,
  VoiceSettings,
} from "./types";
import {
  clearAllHistory,
  deleteCustomVoice,
  deleteHistoryItem,
  getCachedPreview,
  loadCustomVoices,
  loadFavorites,
  loadHistory,
  saveCustomVoice,
  saveFavorites,
  saveHistoryItem,
  setCachedPreview,
} from "./lib/storage";
import { synthesizeSpeech } from "./lib/api";
import { EngineLoadStatus, subscribeEngineStatus } from "./lib/localTtsEngine";
import { unlockSharedAudioOnGesture } from "./lib/mobileAudioUnlock";
import { installGlobalFetchProxy } from "./lib/remoteFetchProxy";
import { ActiveTrack, AudioPlayerBar } from "./components/AudioPlayerBar";
import { VoicePickerModal } from "./components/VoicePickerModal";
import { TextToSpeechView } from "./components/TextToSpeechView";
import { VoiceCloneView } from "./components/VoiceCloneView";
import { VoiceDesignView } from "./components/VoiceDesignView";
import { SpeechToSpeechView } from "./components/SpeechToSpeechView";
import { DialogueStudioView } from "./components/DialogueStudioView";
import { VoicesLibraryView } from "./components/VoicesLibraryView";
import { HistoryView } from "./components/HistoryView";
import { IncomingAvatarHandoff, TalkingAvatarView } from "./components/TalkingAvatarView";
import { AvatarMakerView } from "./components/AvatarMakerView";

const DEFAULT_SETTINGS: VoiceSettings = {
  stability: 0.5,
  similarity: 0.75,
  styleExaggeration: 0.2,
  speed: 1.0,
  speakerBoost: true,
  language: "Auto-detect",
};

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: ActiveNavSection; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
  {
    title: "Playground",
    items: [
      { id: "tts", label: "Text to Speech", icon: AudioLines },
      { id: "sts", label: "Voice Changer", icon: Mic2 },
      { id: "avatar_maker", label: "Avatar Maker", icon: Sparkles },
      { id: "avatar", label: "Talking Avatar", icon: Video },
      { id: "dialogue", label: "Studio Dialogue", icon: Users },
    ],
  },
  {
    title: "Voices",
    items: [
      { id: "voices", label: "Voice Library", icon: Library },
      { id: "clone", label: "Voice Cloning", icon: Fingerprint },
      { id: "design", label: "Voice Design", icon: Sliders },
    ],
  },
  {
    title: "Archive",
    items: [{ id: "history", label: "History", icon: Clock }],
  },
];

const SECTION_TITLES: Record<ActiveNavSection, string> = {
  tts: "Text to Speech",
  sts: "Voice Changer",
  avatar_maker: "AI Avatar Maker",
  avatar: "Talking Avatar",
  dialogue: "Studio Dialogue",
  voices: "Voice Library",
  clone: "Instant Voice Cloning",
  design: "Voice Design",
  history: "History",
};

export default function App() {
  const [activeNav, setActiveNav] = useState<ActiveNavSection>("tts");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Voice library state
  const [customVoices, setCustomVoices] = useState<VoiceProfile[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadFavorites());
  const allVoices = useMemo(() => [...customVoices, ...PREMADE_VOICES], [customVoices]);

  // TTS studio state
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>("rachel");
  const [modelId, setModelId] = useState<TTSModelId>("eleven_multilingual_v2");
  const [settings, setSettings] = useState<VoiceSettings>(DEFAULT_SETTINGS);
  const [ttsText, setTtsText] = useState<string>(
    "Good storytelling is never rushed. <breath> Every pause lets the listener feel the weight of what comes next."
  );
  const [isGeneratingTts, setIsGeneratingTts] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);

  // History & Audio player state
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [activeTrack, setActiveTrack] = useState<ActiveTrack | null>(null);
  const [isTrackPlaying, setIsTrackPlaying] = useState(false);

  // Voice preview state
  const [loadingPreviewVoiceId, setLoadingPreviewVoiceId] = useState<string | null>(null);
  const [incomingAvatar, setIncomingAvatar] = useState<IncomingAvatarHandoff | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineLoadStatus>({
    state: "idle",
    progress: 0,
    message: "",
  });

  useEffect(() => {
    installGlobalFetchProxy();
    return subscribeEngineStatus(setEngineStatus);
  }, []);

  const selectedVoice = useMemo(
    () => allVoices.find((v) => v.id === selectedVoiceId) || PREMADE_VOICES[0],
    [allVoices, selectedVoiceId]
  );

  const previewingVoiceId =
    activeTrack && activeTrack.id.startsWith("preview_") && isTrackPlaying
      ? activeTrack.id.replace("preview_", "")
      : null;

  useEffect(() => {
    loadCustomVoices().then(setCustomVoices);
    loadHistory().then(setHistory);
  }, []);

  const handleToggleFavorite = useCallback((voiceId: string) => {
    setFavoriteIds((prev) => {
      const next = prev.includes(voiceId)
        ? prev.filter((id) => id !== voiceId)
        : [...prev, voiceId];
      saveFavorites(next);
      return next;
    });
  }, []);

  const openVoicePicker = useCallback(() => {
    setVoicePickerOpen(true);
  }, []);

  const handlePreviewVoice = useCallback(
    async (voice: VoiceProfile) => {
      unlockSharedAudioOnGesture();
      setTtsError(null);
      const previewTrackId = `preview_${voice.id}`;
      if (activeTrack?.id === previewTrackId && isTrackPlaying) {
        setIsTrackPlaying(false);
        return;
      }

      // Check embedded preview on cloned/designed voice first
      if (voice.previewAudioBase64) {
        setActiveTrack({
          id: previewTrackId,
          title: "Voice preview",
          voiceName: voice.name,
          voiceAvatarColors: voice.avatarColors,
          audioBase64: voice.previewAudioBase64,
          mimeType: "audio/wav",
          durationSec: 0,
        });
        setIsTrackPlaying(true);
        return;
      }

      // Instant ~25KB studio MP3 sample for premade voices (0ms model download, <150ms mobile playback!)
      if (voice.source === "premade") {
        const firstSentence =
          voice.sampleLine.split(/(?<=[.!?।])\s+/)[0]?.trim() || voice.sampleLine;
        const previewTitle =
          firstSentence.length <= 64
            ? firstSentence
            : `${firstSentence.slice(0, 60).replace(/\s+\S*$/, "")}.`;
        setActiveTrack({
          id: previewTrackId,
          title: previewTitle,
          voiceName: voice.name,
          voiceAvatarColors: voice.avatarColors,
          audioUrl: `/voice-previews/${voice.id}.mp3`,
          mimeType: "audio/mpeg",
          durationSec: 0,
        });
        setIsTrackPlaying(true);
        return;
      }

      // Check IndexedDB preview cache for custom voices
      const cached = await getCachedPreview(voice.id);
      if (cached) {
        setActiveTrack({
          id: previewTrackId,
          title: voice.sampleLine,
          voiceName: voice.name,
          voiceAvatarColors: voice.avatarColors,
          audioBase64: cached,
          mimeType: "audio/wav",
          durationSec: 0,
        });
        setIsTrackPlaying(true);
        return;
      }

      // Synthesize a concise first-sentence preview (~3x faster on mobile) and cache it
      const firstSentence =
        voice.sampleLine
          .split(/(?<=[.!?।])\s+/)[0]
          ?.trim() || voice.sampleLine;
      const previewText =
        firstSentence.length <= 54
          ? firstSentence
          : `${firstSentence.slice(0, 50).replace(/\s+\S*$/, "")}.`;

      setLoadingPreviewVoiceId(voice.id);
      try {
        const res = await synthesizeSpeech({
          text: previewText,
          voice,
          modelId: "eleven_multilingual_v2",
          settings: {
            ...DEFAULT_SETTINGS,
            language: voice.accent === "Indian" ? "Hinglish (Hindi + English)" : "Auto-detect",
          },
        });
        await setCachedPreview(voice.id, res.audioBase64);
        setActiveTrack({
          id: previewTrackId,
          title: previewText,
          voiceName: voice.name,
          voiceAvatarColors: voice.avatarColors,
          audioBase64: res.audioBase64,
          mimeType: res.mimeType,
          durationSec: res.durationSec,
        });
        setIsTrackPlaying(true);
      } catch (err) {
        setTtsError(err instanceof Error ? err.message : "Could not generate voice preview.");
      } finally {
        setLoadingPreviewVoiceId(null);
      }
    },
    [activeTrack, isTrackPlaying]
  );

  const handleGenerateTts = useCallback(async () => {
    if (!ttsText.trim()) return;
    unlockSharedAudioOnGesture();
    setIsGeneratingTts(true);
    setTtsError(null);
    try {
      const res = await synthesizeSpeech({
        text: ttsText.trim(),
        voice: selectedVoice,
        modelId,
        settings,
      });

      const modelOption = TTS_MODELS.find((m) => m.id === modelId);
      const item: HistoryItem = {
        id: `tts_${Date.now()}`,
        text: ttsText.trim(),
        voiceId: selectedVoice.id,
        voiceName: selectedVoice.name,
        voiceAvatarColors: selectedVoice.avatarColors,
        modelId,
        modelLabel: modelOption?.name || "Eleven Multilingual v2",
        audioBase64: res.audioBase64,
        mimeType: res.mimeType,
        durationSec: res.durationSec,
        createdAt: Date.now(),
        settings: { ...settings },
        mode: "tts",
      };

      await saveHistoryItem(item);
      setHistory((prev) => [item, ...prev]);

      setActiveTrack({
        id: item.id,
        title: item.text,
        voiceName: item.voiceName,
        voiceAvatarColors: item.voiceAvatarColors,
        audioBase64: item.audioBase64,
        mimeType: item.mimeType,
        durationSec: item.durationSec,
        initialSpeed: settings.speed,
      });
      setIsTrackPlaying(true);
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : "Speech synthesis failed.");
    } finally {
      setIsGeneratingTts(false);
    }
  }, [ttsText, selectedVoice, modelId, settings]);

  const handlePlayHistoryItem = useCallback(
    (item: HistoryItem) => {
      unlockSharedAudioOnGesture();
      if (activeTrack?.id === item.id) {
        setIsTrackPlaying((prev) => !prev);
        return;
      }
      setActiveTrack({
        id: item.id,
        title: item.text,
        voiceName: item.voiceName,
        voiceAvatarColors: item.voiceAvatarColors,
        audioBase64: item.audioBase64,
        mimeType: item.mimeType,
        durationSec: item.durationSec,
        initialSpeed: item.settings?.speed || 1,
      });
      setIsTrackPlaying(true);
    },
    [activeTrack]
  );

  const handleDeleteHistory = useCallback(
    async (id: string) => {
      await deleteHistoryItem(id);
      setHistory((prev) => prev.filter((item) => item.id !== id));
      if (activeTrack?.id === id) {
        setActiveTrack(null);
        setIsTrackPlaying(false);
      }
    },
    [activeTrack]
  );

  const handleClearHistory = useCallback(async () => {
    await clearAllHistory();
    setHistory([]);
  }, []);

  const handleCustomVoiceCreated = useCallback(async (voice: VoiceProfile) => {
    await saveCustomVoice(voice);
    setCustomVoices((prev) => [voice, ...prev]);
    if (voice.previewAudioBase64) {
      setActiveTrack({
        id: `preview_${voice.id}`,
        title: voice.sampleLine,
        voiceName: voice.name,
        voiceAvatarColors: voice.avatarColors,
        audioBase64: voice.previewAudioBase64,
        mimeType: "audio/wav",
        durationSec: 0,
      });
      setIsTrackPlaying(true);
    }
  }, []);

  const handleDeleteCustomVoice = useCallback(
    async (voiceId: string) => {
      await deleteCustomVoice(voiceId);
      setCustomVoices((prev) => prev.filter((v) => v.id !== voiceId));
      if (selectedVoiceId === voiceId) {
        setSelectedVoiceId("rachel");
      }
    },
    [selectedVoiceId]
  );

  const handleUseVoiceInTts = useCallback((voice: VoiceProfile) => {
    setSelectedVoiceId(voice.id);
    setActiveNav("tts");
  }, []);

  const handleAudioItemCreated = useCallback(async (item: HistoryItem) => {
    await saveHistoryItem(item);
    setHistory((prev) => [item, ...prev]);
    setActiveTrack({
      id: item.id,
      title: item.text,
      voiceName: item.voiceName,
      voiceAvatarColors: item.voiceAvatarColors,
      audioBase64: item.audioBase64,
      mimeType: item.mimeType,
      durationSec: item.durationSec,
    });
    setIsTrackPlaying(true);
  }, []);

  const handlePlayTempAudio = useCallback(
    (params: {
      id: string;
      title: string;
      voiceName: string;
      audioBase64: string;
      durationSec: number;
      avatarColors: [string, string, string];
    }) => {
      unlockSharedAudioOnGesture();
      if (activeTrack?.id === params.id && isTrackPlaying) {
        setIsTrackPlaying(false);
        return;
      }
      setActiveTrack({
        id: params.id,
        title: params.title,
        voiceName: params.voiceName,
        voiceAvatarColors: params.avatarColors,
        audioBase64: params.audioBase64,
        mimeType: "audio/wav",
        durationSec: params.durationSec,
      });
      setIsTrackPlaying(true);
    },
    [activeTrack, isTrackPlaying]
  );

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full">
      {/* Brand Wordmark */}
      <div className="h-14 px-5 flex items-center justify-between border-b border-neutral-200/80 shrink-0">
        <button
          type="button"
          onClick={() => {
            setActiveNav("tts");
            setMobileMenuOpen(false);
          }}
          className="flex items-center gap-2 text-left cursor-pointer whitespace-nowrap shrink-0"
        >
          <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
            <span className="w-[3.5px] h-4 bg-neutral-950 rounded-xs" />
            <span className="w-[3.5px] h-4 bg-neutral-950 rounded-xs" />
          </span>
          <span className="text-[16px] font-bold tracking-tight text-neutral-950 font-display">
            ElevenVoice
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1.5 text-neutral-500 hover:text-neutral-950 cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6" aria-label="Studio Navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="space-y-1">
            <p className="px-2.5 text-[11px] font-semibold text-neutral-400 tracking-wide">
              {group.title}
            </p>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 text-[13px] font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      isActive
                        ? "bg-neutral-950 text-white"
                        : "text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? "text-white" : "text-neutral-500"
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.id === "history" && history.length > 0 && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          isActive ? "text-neutral-300" : "text-neutral-400"
                        }`}
                      >
                        {history.length}
                      </span>
                    )}
                    {item.id === "voices" && (
                      <span
                        className={`text-[11px] font-mono tabular-nums ${
                          isActive ? "text-neutral-300" : "text-neutral-400"
                        }`}
                      >
                        {allVoices.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Quiet Footer Summary */}
      <div className="px-5 py-3.5 border-t border-neutral-200/80 text-xs text-neutral-500 shrink-0">
        <div className="flex items-center justify-between">
          <span>Custom voices</span>
          <span className="font-mono tabular-nums text-neutral-900 font-medium">
            {customVoices.length}
          </span>
        </div>
        <div className="flex items-center justify-between mt-1">
          <span>Saved clips</span>
          <span className="font-mono tabular-nums text-neutral-900 font-medium">
            {history.length}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-[100dvh] w-full overflow-hidden flex bg-white text-neutral-950">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex w-60 shrink-0 border-r border-neutral-200 bg-neutral-50/50 flex-col">
        {renderSidebarNav()}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 lg:hidden flex"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="w-64 max-w-[82vw] h-full bg-white border-r border-neutral-200 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Clean Contextual Top Bar */}
        <header className="h-14 shrink-0 border-b border-neutral-200 px-4 lg:px-8 flex items-center justify-between gap-4 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1 text-neutral-600 hover:text-neutral-950 rounded-md cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h2 className="text-sm font-semibold text-neutral-950 truncate">
              {SECTION_TITLES[activeNav]}
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {activeNav !== "clone" && (
              <button
                type="button"
                onClick={() => setActiveNav("clone")}
                className="px-3.5 py-1.5 text-xs font-semibold text-neutral-900 border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Clone voice
              </button>
            )}
          </div>
        </header>

        {/* One-time Browser Neural Model Download Progress */}
        {engineStatus.state === "loading" && (
          <div className="shrink-0 border-b border-neutral-200 bg-neutral-50 px-4 lg:px-8 py-2">
            <div className="flex items-center justify-between gap-3 text-xs text-neutral-700 mb-1.5">
              <span className="min-w-0 truncate">{engineStatus.message}</span>
              <span className="font-mono tabular-nums font-medium shrink-0">{engineStatus.progress}%</span>
            </div>
            <div className="h-1 w-full bg-neutral-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-neutral-950 transition-all duration-200"
                style={{ width: `${engineStatus.progress}%` }}
              />
            </div>
          </div>
        )}

        {/* Active Studio Viewport */}
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {activeNav === "tts" && (
            <TextToSpeechView
              text={ttsText}
              onTextChange={setTtsText}
              selectedVoice={selectedVoice}
              modelId={modelId}
              onModelChange={setModelId}
              settings={settings}
              onSettingsChange={setSettings}
              onResetSettings={() => setSettings(DEFAULT_SETTINGS)}
              onOpenVoicePicker={openVoicePicker}
              onPreviewVoice={handlePreviewVoice}
              previewingVoiceId={previewingVoiceId}
              loadingPreviewVoiceId={loadingPreviewVoiceId}
              isGenerating={isGeneratingTts}
              engineStatus={engineStatus}
              error={ttsError}
              onGenerate={handleGenerateTts}
              history={history}
              activeTrackId={activeTrack?.id || null}
              isTrackPlaying={isTrackPlaying}
              onPlayHistoryItem={handlePlayHistoryItem}
              onDeleteHistoryItem={handleDeleteHistory}
            />
          )}

          {activeNav === "sts" && (
            <SpeechToSpeechView
              targetVoice={selectedVoice}
              onOpenVoicePicker={openVoicePicker}
              onConversionComplete={handleAudioItemCreated}
            />
          )}

          {activeNav === "avatar_maker" && (
            <AvatarMakerView
              onSendToTalkingAvatar={(payload) => {
                setIncomingAvatar({
                  url: payload.avatarUrl,
                  name: payload.avatarName,
                  script: payload.script,
                  style: payload.recommendedStyle,
                  emotion: payload.recommendedExpression,
                  nonce: Date.now(),
                });
                setActiveNav("avatar");
              }}
            />
          )}

          {activeNav === "avatar" && (
            <TalkingAvatarView
              selectedVoice={selectedVoice}
              modelId={modelId}
              settings={settings}
              history={history}
              onOpenVoicePicker={openVoicePicker}
              onPreviewVoice={handlePreviewVoice}
              previewingVoiceId={previewingVoiceId}
              loadingPreviewVoiceId={loadingPreviewVoiceId}
              incomingAvatar={incomingAvatar}
              onOpenAvatarMaker={() => setActiveNav("avatar_maker")}
            />
          )}

          {activeNav === "dialogue" && (
            <DialogueStudioView
              voices={allVoices}
              onDialogueGenerated={handleAudioItemCreated}
            />
          )}

          {activeNav === "voices" && (
            <VoicesLibraryView
              voices={allVoices}
              favoriteIds={favoriteIds}
              previewingVoiceId={previewingVoiceId}
              loadingPreviewVoiceId={loadingPreviewVoiceId}
              onUseVoice={handleUseVoiceInTts}
              onPreviewVoice={handlePreviewVoice}
              onToggleFavorite={handleToggleFavorite}
              onDeleteCustomVoice={handleDeleteCustomVoice}
              onNavigateClone={() => setActiveNav("clone")}
              onNavigateDesign={() => setActiveNav("design")}
            />
          )}

          {activeNav === "clone" && (
            <VoiceCloneView
              clonedVoices={customVoices.filter((v) => v.source === "cloned")}
              onVoiceCreated={handleCustomVoiceCreated}
              onUseVoice={handleUseVoiceInTts}
              onPreviewVoice={handlePreviewVoice}
              onDeleteVoice={handleDeleteCustomVoice}
              previewingVoiceId={previewingVoiceId}
              loadingPreviewVoiceId={loadingPreviewVoiceId}
            />
          )}

          {activeNav === "design" && (
            <VoiceDesignView
              onSaveDesignedVoice={handleCustomVoiceCreated}
              onPlayTempAudio={handlePlayTempAudio}
              activeTrackId={activeTrack?.id || null}
              isTrackPlaying={isTrackPlaying}
            />
          )}

          {activeNav === "history" && (
            <HistoryView
              items={history}
              activeTrackId={activeTrack?.id || null}
              isTrackPlaying={isTrackPlaying}
              onPlayItem={handlePlayHistoryItem}
              onLoadInTts={(item) => {
                setTtsText(item.text);
                if (allVoices.some((v) => v.id === item.voiceId)) {
                  setSelectedVoiceId(item.voiceId);
                }
                setActiveNav("tts");
              }}
              onDeleteItem={handleDeleteHistory}
              onClearAll={handleClearHistory}
            />
          )}
        </main>

        {/* Persistent Bottom Waveform Audio Player */}
        <AudioPlayerBar
          track={activeTrack}
          isPlaying={isTrackPlaying}
          onPlayingChange={setIsTrackPlaying}
          onPlaybackBlocked={(msg) => setTtsError(msg)}
          onClose={() => {
            setIsTrackPlaying(false);
            setActiveTrack(null);
          }}
        />
      </div>

      {/* Global Searchable Voice Picker Modal */}
      <VoicePickerModal
        isOpen={voicePickerOpen}
        onClose={() => setVoicePickerOpen(false)}
        voices={allVoices}
        selectedVoiceId={selectedVoice.id}
        favoriteIds={favoriteIds}
        previewingVoiceId={previewingVoiceId}
        loadingPreviewVoiceId={loadingPreviewVoiceId}
        engineStatus={engineStatus}
        error={ttsError}
        onSelectVoice={(voice) => setSelectedVoiceId(voice.id)}
        onPreviewVoice={handlePreviewVoice}
        onToggleFavorite={handleToggleFavorite}
      />
    </div>
  );
}
