import React, { useState } from "react";
import { Check, Loader2, Play, Plus, Square } from "lucide-react";
import { DesignVariation, VoiceProfile } from "../types";
import { designVoicesFromPrompt, formatDuration } from "../lib/api";

interface VoiceDesignViewProps {
  onSaveDesignedVoice: (voice: VoiceProfile) => void;
  onPlayTempAudio: (params: {
    id: string;
    title: string;
    voiceName: string;
    audioBase64: string;
    durationSec: number;
    avatarColors: [string, string, string];
  }) => void;
  activeTrackId: string | null;
  isTrackPlaying: boolean;
}

const DESIGN_IDEAS = [
  "A deep, warm Indian storyteller with poetic pauses and cinematic documentary presence",
  "Energetic young British female tech reviewer with crisp articulation and upbeat rhythm",
  "Gravelly veteran detective with slow noir cadence and calm dry wit",
  "Gentle, soothing late-night radio host with soft close-mic warmth",
];

const DESIGN_PALETTES: Array<[string, string, string]> = [
  ["#1D4ED8", "#60A5FA", "#1E3A8A"],
  ["#7C3AED", "#C4B5FD", "#4C1D95"],
  ["#0F766E", "#5EEAD4", "#134E4A"],
];

export const VoiceDesignView: React.FC<VoiceDesignViewProps> = ({
  onSaveDesignedVoice,
  onPlayTempAudio,
  activeTrackId,
  isTrackPlaying,
}) => {
  const [prompt, setPrompt] = useState("");
  const [gender, setGender] = useState("Any");
  const [age, setAge] = useState("Middle-aged");
  const [accent, setAccent] = useState("American");
  const [accentStrength, setAccentStrength] = useState(0.65);
  const [previewText, setPreviewText] = useState(
    "Every unforgettable story begins with a voice that makes you stop, lean in, and listen closely."
  );

  const [isDesigning, setIsDesigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [variations, setVariations] = useState<DesignVariation[]>([]);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [customNames, setCustomNames] = useState<Record<string, string>>({});

  const handleGenerateTakes = async () => {
    setError(null);
    if (prompt.trim().length < 8) {
      setError("Describe your voice idea in at least a few words.");
      return;
    }

    setIsDesigning(true);
    try {
      const { variations: next } = await designVoicesFromPrompt({
        prompt: prompt.trim(),
        gender,
        age,
        accent,
        accentStrength,
        previewText: previewText.trim(),
      });
      setVariations(next);
      setSavedIds({});
      const initialNames: Record<string, string> = {};
      next.forEach((v, idx) => {
        initialNames[v.id] = `${v.label.split(" ")[0]} Studio Voice ${idx + 1}`;
      });
      setCustomNames(initialNames);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice Design failed. Please try again.");
    } finally {
      setIsDesigning(false);
    }
  };

  const handleSaveTake = (take: DesignVariation, idx: number) => {
    const finalName = (customNames[take.id] || take.label).trim();
    const voice: VoiceProfile = {
      id: `designed_${Date.now()}_${idx}`,
      name: finalName,
      gender: (take.gender as VoiceProfile["gender"]) || "Neutral",
      age: (take.age as VoiceProfile["age"]) || "Middle-aged",
      accent: take.accent || accent,
      category: "Characters",
      description: prompt.trim(),
      toneSummary: take.toneSummary,
      baseVoice: take.baseVoice,
      pitchSemitones: take.pitchSemitones,
      warmthDb: take.warmthDb,
      stylePrompt: take.stylePrompt,
      sampleLine: previewText.trim(),
      source: "designed",
      avatarColors: DESIGN_PALETTES[idx % DESIGN_PALETTES.length],
      createdAt: Date.now(),
      previewAudioBase64: take.audioBase64,
    };
    onSaveDesignedVoice(voice);
    setSavedIds((prev) => ({ ...prev, [take.id]: true }));
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="max-w-5xl mx-auto px-5 lg:px-8 py-8 space-y-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-950">Voice Design</h1>
          <p className="text-sm text-neutral-500 mt-1.5 leading-relaxed max-w-2xl">
            Invent a brand-new voice from a plain text description. We generate three distinct vocal
            takes so you can audition and save your favorite persona directly to your Voice Library.
          </p>
        </div>

        {/* Prompt Form */}
        <div className="space-y-5 border border-neutral-200 rounded-xl p-6 bg-neutral-50/40">
          <div className="space-y-2">
            <label htmlFor="design-prompt" className="text-xs font-semibold text-neutral-900">
              Voice description
            </label>
            <textarea
              id="design-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe tone, vocal texture, age, pacing, and emotion..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950 resize-none"
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {DESIGN_IDEAS.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  onClick={() => setPrompt(idea)}
                  className="text-left px-2.5 py-1 text-xs text-neutral-600 hover:text-neutral-950 bg-white border border-neutral-200 hover:border-neutral-300 rounded-md transition-colors cursor-pointer"
                >
                  {idea.slice(0, 48)}...
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-neutral-900">Gender</label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              >
                <option value="Any">Any</option>
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Neutral">Neutral</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-neutral-900">Age</label>
              <select
                value={age}
                onChange={(e) => setAge(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              >
                <option value="Young">Young</option>
                <option value="Middle-aged">Middle-aged</option>
                <option value="Old">Old</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-neutral-900">Accent</label>
              <select
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              >
                <option value="American">American</option>
                <option value="British">British</option>
                <option value="Indian">Indian</option>
                <option value="Australian">Australian</option>
                <option value="Irish">Irish</option>
                <option value="French">French</option>
                <option value="Spanish">Spanish</option>
                <option value="Japanese">Japanese</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-900">Accent strength</label>
                <span className="text-xs font-mono tabular-nums text-neutral-500">
                  {Math.round(accentStrength * 100)}%
                </span>
              </div>
              <div className="pt-2">
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={accentStrength}
                  onChange={(e) => setAccentStrength(Number(e.target.value))}
                  className="studio-slider"
                />
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="design-preview-text" className="text-xs font-semibold text-neutral-900">
              Preview script
            </label>
            <input
              id="design-preview-text"
              type="text"
              value={previewText}
              onChange={(e) => setPreviewText(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>

          {error && (
            <div className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleGenerateTakes}
              disabled={isDesigning}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {isDesigning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Designing 3 voice takes...</span>
                </>
              ) : (
                <span>Generate 3 voice previews</span>
              )}
            </button>
          </div>
        </div>

        {/* Generated Variations */}
        {variations.length > 0 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-neutral-950">Audition generated takes</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {variations.map((take, idx) => {
                const isActive = activeTrackId === take.id && isTrackPlaying;
                const isSaved = Boolean(savedIds[take.id]);
                const colors = DESIGN_PALETTES[idx % DESIGN_PALETTES.length];
                return (
                  <div
                    key={take.id}
                    className="border border-neutral-200 rounded-xl p-5 bg-white flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-neutral-950">
                          {take.label}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-neutral-500">
                          {formatDuration(take.durationSec)}
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500">
                        {take.gender} · {take.age} · {take.accent}
                      </p>
                      <p className="text-xs text-neutral-700 leading-relaxed">
                        {take.toneSummary}
                      </p>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-neutral-100">
                      <button
                        type="button"
                        onClick={() =>
                          onPlayTempAudio({
                            id: take.id,
                            title: take.label,
                            voiceName: customNames[take.id] || take.label,
                            audioBase64: take.audioBase64,
                            durationSec: take.durationSec,
                            avatarColors: colors,
                          })
                        }
                        className="w-full inline-flex items-center justify-center gap-2 py-2 text-xs font-semibold text-neutral-900 bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer"
                      >
                        {isActive ? (
                          <>
                            <Square className="w-3 h-3 fill-current" />
                            <span>Stop preview</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3 fill-current" />
                            <span>Play preview</span>
                          </>
                        )}
                      </button>

                      <input
                        type="text"
                        value={customNames[take.id] || ""}
                        onChange={(e) =>
                          setCustomNames((prev) => ({ ...prev, [take.id]: e.target.value }))
                        }
                        placeholder="Voice name"
                        className="w-full px-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-md focus:outline-none focus:border-neutral-950"
                      />

                      <button
                        type="button"
                        onClick={() => handleSaveTake(take, idx)}
                        disabled={isSaved}
                        className={`w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          isSaved
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-neutral-950 text-white hover:bg-neutral-800"
                        }`}
                      >
                        {isSaved ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Saved to My Voices</span>
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            <span>Save voice</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
