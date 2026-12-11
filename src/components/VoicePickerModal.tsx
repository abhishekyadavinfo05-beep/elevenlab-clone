import React, { useMemo, useState } from "react";
import { Check, Loader2, Play, Search, Square, Star, X } from "lucide-react";
import { VoiceProfile } from "../types";
import { VoiceOrb } from "./VoiceOrb";
import { EngineLoadStatus } from "../lib/localTtsEngine";

interface VoicePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  voices: VoiceProfile[];
  selectedVoiceId: string;
  favoriteIds: string[];
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
  engineStatus?: EngineLoadStatus;
  error?: string | null;
  onSelectVoice: (voice: VoiceProfile) => void;
  onPreviewVoice: (voice: VoiceProfile) => void;
  onToggleFavorite: (voiceId: string) => void;
}

type PickerFilter = "all" | "favorites" | "custom" | "indian" | "narration" | "conversational";

export const VoicePickerModal: React.FC<VoicePickerModalProps> = ({
  isOpen,
  onClose,
  voices,
  selectedVoiceId,
  favoriteIds,
  previewingVoiceId,
  loadingPreviewVoiceId,
  engineStatus,
  error,
  onSelectVoice,
  onPreviewVoice,
  onToggleFavorite,
}) => {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PickerFilter>("all");
  const [genderFilter, setGenderFilter] = useState<string>("All");

  const filteredVoices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return voices.filter((v) => {
      if (filter === "favorites" && !favoriteIds.includes(v.id)) return false;
      if (filter === "custom" && v.source === "premade") return false;
      if (filter === "indian" && v.accent.toLowerCase() !== "indian") return false;
      if (filter === "narration" && v.category !== "Narration" && v.category !== "Audiobook") return false;
      if (filter === "conversational" && v.category !== "Conversational" && v.category !== "Social Media") return false;
      if (genderFilter !== "All" && v.gender !== genderFilter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.accent.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        v.toneSummary.toLowerCase().includes(q)
      );
    });
  }, [voices, query, filter, genderFilter, favoriteIds]);

  if (!isOpen) return null;

  const filterTabs: Array<{ id: PickerFilter; label: string }> = [
    { id: "all", label: `All (${voices.length})` },
    { id: "favorites", label: "Favorites" },
    { id: "custom", label: "Cloned & Designed" },
    { id: "indian", label: "Hindi & Indian" },
    { id: "narration", label: "Narration" },
    { id: "conversational", label: "Conversational" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88dvh] sm:max-h-[82vh] bg-white border border-neutral-200 rounded-xl shadow-xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200">
          <div>
            <h2 className="text-base font-semibold text-neutral-950">Select a voice</h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Audition premade studio voices, Hindi voices, or your instant clones
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:text-neutral-950 hover:bg-neutral-100 transition-colors cursor-pointer"
            aria-label="Close voice selector"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="px-5 py-3.5 border-b border-neutral-100 space-y-3 bg-neutral-50/60">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by voice name, accent, tone, or use case..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-900 transition-colors"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg shrink-0">
              {["All", "Female", "Male"].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGenderFilter(g)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    genderFilter === g
                      ? "bg-white text-neutral-950 shadow-xs"
                      : "text-neutral-600 hover:text-neutral-950"
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {filterTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? "bg-neutral-950 text-white"
                    : "bg-white text-neutral-600 border border-neutral-200 hover:text-neutral-950 hover:border-neutral-300"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Live Browser Voice Engine Progress / Synthesizing / Error inside Modal (visible on phone!) */}
        {engineStatus?.state === "loading" && (
          <div className="px-4 sm:px-5 py-2.5 border-b border-neutral-200 bg-neutral-50 shrink-0">
            <div className="flex items-center justify-between gap-2 text-xs text-neutral-700 mb-1.5">
              <span className="truncate">{engineStatus.message}</span>
              <span className="font-mono tabular-nums font-semibold shrink-0">
                {engineStatus.progress}%
              </span>
            </div>
            <div className="h-1.5 w-full bg-neutral-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-neutral-950 transition-all duration-200"
                style={{ width: `${Math.max(4, engineStatus.progress)}%` }}
              />
            </div>
          </div>
        )}

        {engineStatus?.state !== "loading" && loadingPreviewVoiceId && (
          <div className="px-4 sm:px-5 py-2 border-b border-neutral-200 bg-neutral-50 flex items-center gap-2 text-xs text-neutral-700 shrink-0">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-neutral-950" />
            <span className="truncate">
              Generating studio preview in background (cached after first play)...
            </span>
          </div>
        )}

        {error && (
          <div className="px-4 sm:px-5 py-2.5 border-b border-red-200 bg-red-50 text-xs text-red-700 shrink-0">
            {error}
          </div>
        )}

        {/* Voice List */}
        <div className="flex-1 overflow-y-auto divide-y divide-neutral-100">
          {filteredVoices.length === 0 ? (
            <div className="py-16 text-center px-6">
              <p className="text-sm font-medium text-neutral-900">No voices matched your filter</p>
              <p className="text-xs text-neutral-500 mt-1">
                Try clearing your search or create a custom voice in Voice Cloning or Voice Design.
              </p>
            </div>
          ) : (
            filteredVoices.map((voice) => {
              const isSelected = voice.id === selectedVoiceId;
              const isFav = favoriteIds.includes(voice.id);
              const isPreviewing = previewingVoiceId === voice.id;
              const isLoadingPreview = loadingPreviewVoiceId === voice.id;

              return (
                <div
                  key={voice.id}
                  onClick={() => {
                    onSelectVoice(voice);
                    onClose();
                  }}
                  className={`flex items-center justify-between gap-2.5 sm:gap-4 px-4 sm:px-5 py-3.5 transition-colors cursor-pointer ${
                    isSelected ? "bg-neutral-50" : "hover:bg-neutral-50/70"
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewVoice(voice);
                      }}
                      className="relative group shrink-0 cursor-pointer"
                      aria-label={`Preview ${voice.name}`}
                      title={`Preview ${voice.name}`}
                    >
                      <VoiceOrb
                        colors={voice.avatarColors}
                        size="md"
                        isPlaying={isPreviewing}
                      />
                      {!isPreviewing && (
                        <span className="absolute inset-0 rounded-full bg-black/20 sm:bg-black/0 sm:group-hover:bg-black/35 flex items-center justify-center transition-colors">
                          {isLoadingPreview ? (
                            <Loader2 className="w-4 h-4 text-white animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 text-white fill-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 ml-0.5 transition-opacity" />
                          )}
                        </span>
                      )}
                      {isPreviewing && (
                        <span className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center">
                          <Square className="w-3 h-3 text-white fill-white" />
                        </span>
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-neutral-950 truncate">
                          {voice.name}
                        </span>
                        {voice.source !== "premade" && (
                          <span className="text-xs font-medium text-neutral-500">
                            · {voice.source === "cloned" ? "Cloned" : "Designed"}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500 truncate mt-0.5">
                        {voice.gender} · {voice.accent} · {voice.category} · {voice.toneSummary}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewVoice(voice);
                      }}
                      disabled={isLoadingPreview}
                      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                        isPreviewing
                          ? "bg-neutral-950 text-white border-neutral-950"
                          : "bg-white text-neutral-800 border-neutral-200 hover:bg-neutral-100"
                      }`}
                    >
                      {isLoadingPreview ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Loading...</span>
                        </>
                      ) : isPreviewing ? (
                        <>
                          <Square className="w-2.5 h-2.5 fill-current" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current" />
                          <span>Sample</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(voice.id);
                      }}
                      className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                        isFav
                          ? "text-amber-500 hover:bg-amber-50"
                          : "text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100"
                      }`}
                      aria-label={isFav ? "Remove favorite" : "Add favorite"}
                    >
                      <Star className={`w-4 h-4 ${isFav ? "fill-current" : ""}`} />
                    </button>

                    <div className="w-6 flex items-center justify-center">
                      {isSelected && <Check className="w-4 h-4 text-neutral-950" />}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
