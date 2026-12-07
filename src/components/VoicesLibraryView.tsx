import React, { useMemo, useState } from "react";
import { Loader2, Play, Plus, Search, Square, Star, Trash2 } from "lucide-react";
import { VoiceProfile } from "../types";
import { VoiceOrb } from "./VoiceOrb";

interface VoicesLibraryViewProps {
  voices: VoiceProfile[];
  favoriteIds: string[];
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
  onUseVoice: (voice: VoiceProfile) => void;
  onPreviewVoice: (voice: VoiceProfile) => void;
  onToggleFavorite: (voiceId: string) => void;
  onDeleteCustomVoice: (voiceId: string) => void;
  onNavigateClone: () => void;
  onNavigateDesign: () => void;
}

type LibraryTab = "all" | "my_voices" | "premade" | "favorites" | "indian";

export const VoicesLibraryView: React.FC<VoicesLibraryViewProps> = ({
  voices,
  favoriteIds,
  previewingVoiceId,
  loadingPreviewVoiceId,
  onUseVoice,
  onPreviewVoice,
  onToggleFavorite,
  onDeleteCustomVoice,
  onNavigateClone,
  onNavigateDesign,
}) => {
  const [tab, setTab] = useState<LibraryTab>("all");
  const [search, setSearch] = useState("");
  const [gender, setGender] = useState("All");
  const [category, setCategory] = useState("All");

  const customCount = useMemo(
    () => voices.filter((v) => v.source !== "premade").length,
    [voices]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return voices.filter((v) => {
      if (tab === "my_voices" && v.source === "premade") return false;
      if (tab === "premade" && v.source !== "premade") return false;
      if (tab === "favorites" && !favoriteIds.includes(v.id)) return false;
      if (tab === "indian" && v.accent.toLowerCase() !== "indian") return false;
      if (gender !== "All" && v.gender !== gender) return false;
      if (category !== "All" && v.category !== category) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.accent.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        v.toneSummary.toLowerCase().includes(q)
      );
    });
  }, [voices, tab, search, gender, category, favoriteIds]);

  const categories = [
    "All",
    "Narration",
    "Conversational",
    "Storytelling",
    "News",
    "Social Media",
    "Audiobook",
    "Characters",
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="max-w-6xl mx-auto px-5 lg:px-8 py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-950">Voice Library</h1>
            <p className="text-sm text-neutral-500 mt-1">
              Explore {voices.length} studio voices including classic narrators, Hindi &amp; Indian
              voices, and your custom clones.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNavigateDesign}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-900 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Design a voice</span>
            </button>
            <button
              type="button"
              onClick={onNavigateClone}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Clone a voice</span>
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="space-y-3 pb-2 border-b border-neutral-200">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: "all", label: `All voices (${voices.length})` },
                { id: "my_voices", label: `My voices (${customCount})` },
                { id: "premade", label: "Premade library" },
                { id: "indian", label: "Hindi & Indian" },
                { id: "favorites", label: `Favorites (${favoriteIds.length})` },
              ] as Array<{ id: LibraryTab; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? "bg-neutral-950 text-white"
                    : "text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Rachel, Adam, Kabir, British, documentary..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              />
            </div>

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="Filter by category"
              className="px-3 py-2 text-xs font-medium bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === "All" ? "All categories" : c}
                </option>
              ))}
            </select>

            <select
              value={gender}
              onChange={(e) => setGender(e.target.value)}
              aria-label="Filter by gender"
              className="px-3 py-2 text-xs font-medium bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
            >
              <option value="All">All genders</option>
              <option value="Female">Female</option>
              <option value="Male">Male</option>
              <option value="Neutral">Neutral</option>
            </select>
          </div>
        </div>

        {/* Voice Grid */}
        {filtered.length === 0 ? (
          <div className="py-16 text-center border border-neutral-200 rounded-xl bg-neutral-50/40 px-6">
            <p className="text-sm font-semibold text-neutral-900">No voices found</p>
            <p className="text-xs text-neutral-500 mt-1">
              Adjust your search filters or create a brand-new cloned voice.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((voice) => {
              const isFav = favoriteIds.includes(voice.id);
              const isPreviewing = previewingVoiceId === voice.id;
              const isLoading = loadingPreviewVoiceId === voice.id;
              const isCustom = voice.source !== "premade";

              return (
                <div
                  key={voice.id}
                  className="p-4 border border-neutral-200 hover:border-neutral-300 rounded-xl bg-white flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <VoiceOrb
                          colors={voice.avatarColors}
                          size="md"
                          isPlaying={isPreviewing}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-sm font-semibold text-neutral-950 truncate">
                              {voice.name}
                            </h3>
                            {isCustom && (
                              <span className="text-[11px] font-medium text-neutral-500 shrink-0">
                                · {voice.source === "cloned" ? "Cloned" : "Designed"}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-neutral-500 truncate mt-0.5">
                            {voice.gender} · {voice.accent} · {voice.category}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleFavorite(voice.id)}
                          className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                            isFav
                              ? "text-amber-500 hover:bg-amber-50"
                              : "text-neutral-300 hover:text-neutral-600"
                          }`}
                          aria-label={isFav ? "Remove favorite" : "Add favorite"}
                        >
                          <Star className={`w-4 h-4 ${isFav ? "fill-current" : ""}`} />
                        </button>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={() => onDeleteCustomVoice(voice.id)}
                            className="p-1.5 text-neutral-400 hover:text-red-600 rounded-md cursor-pointer"
                            aria-label={`Delete ${voice.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-neutral-600 leading-relaxed line-clamp-2">
                      {voice.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-neutral-100">
                    <button
                      type="button"
                      onClick={() => onPreviewVoice(voice)}
                      disabled={isLoading}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Loading...</span>
                        </>
                      ) : isPreviewing ? (
                        <>
                          <Square className="w-3 h-3 fill-current" />
                          <span>Stop</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current" />
                          <span>Preview</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUseVoice(voice)}
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Use voice
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
