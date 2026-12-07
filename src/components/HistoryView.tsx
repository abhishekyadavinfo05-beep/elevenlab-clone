import React, { useMemo, useState } from "react";
import { Download, Pause, Play, Search, Trash2 } from "lucide-react";
import { HistoryItem } from "../types";
import { VoiceOrb } from "./VoiceOrb";
import { downloadAudioBase64, formatDuration, formatRelativeTime } from "../lib/api";

interface HistoryViewProps {
  items: HistoryItem[];
  activeTrackId: string | null;
  isTrackPlaying: boolean;
  onPlayItem: (item: HistoryItem) => void;
  onLoadInTts: (item: HistoryItem) => void;
  onDeleteItem: (id: string) => void;
  onClearAll: () => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  items,
  activeTrackId,
  isTrackPlaying,
  onPlayItem,
  onLoadInTts,
  onDeleteItem,
  onClearAll,
}) => {
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState<"all" | "tts" | "sts" | "dialogue">("all");
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (modeFilter !== "all" && item.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        item.text.toLowerCase().includes(q) ||
        item.voiceName.toLowerCase().includes(q) ||
        item.modelLabel.toLowerCase().includes(q)
      );
    });
  }, [items, search, modeFilter]);

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="max-w-5xl mx-auto px-5 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-950">History</h1>
            <p className="text-sm text-neutral-500 mt-1">
              All speech generations, voice conversions, and studio podcasts saved locally in your
              browser.
            </p>
          </div>
          {items.length > 0 && (
            <div className="shrink-0">
              {confirmClear ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClear(false);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Confirm delete all
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-3 py-1.5 text-xs font-medium text-neutral-700 border border-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="px-3 py-1.5 text-xs font-medium text-neutral-600 hover:text-red-600 border border-neutral-200 hover:border-red-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  Clear history
                </button>
              )}
            </div>
          )}
        </div>

        {/* Filter Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search scripts or voice names..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                { id: "all", label: "All" },
                { id: "tts", label: "Text to Speech" },
                { id: "sts", label: "Voice Changer" },
                { id: "dialogue", label: "Dialogue" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setModeFilter(m.id)}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  modeFilter === m.id
                    ? "bg-white text-neutral-950 shadow-xs"
                    : "text-neutral-600 hover:text-neutral-950"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* History List */}
        {filtered.length === 0 ? (
          <div className="py-16 text-center border border-neutral-200 rounded-xl bg-neutral-50/40 px-6">
            <p className="text-sm font-semibold text-neutral-900">No audio clips recorded yet</p>
            <p className="text-xs text-neutral-500 mt-1">
              Generate speech in Text to Speech, Voice Changer, or Studio Dialogue to build your
              audio archive.
            </p>
          </div>
        ) : (
          <div className="border border-neutral-200 rounded-xl divide-y divide-neutral-200 bg-white overflow-hidden">
            {filtered.map((item) => {
              const isActive = activeTrackId === item.id;
              const playing = isActive && isTrackPlaying;
              return (
                <div
                  key={item.id}
                  className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                    isActive ? "bg-neutral-50" : "hover:bg-neutral-50/60"
                  }`}
                >
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onPlayItem(item)}
                      className="w-9 h-9 rounded-full bg-neutral-950 text-white flex items-center justify-center shrink-0 hover:bg-neutral-800 transition-colors cursor-pointer mt-0.5"
                      aria-label={playing ? "Pause" : "Play"}
                    >
                      {playing ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-neutral-950 line-clamp-2 leading-relaxed">
                        {item.text}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-xs text-neutral-500">
                        <VoiceOrb colors={item.voiceAvatarColors} size="xs" />
                        <span className="font-medium text-neutral-700">{item.voiceName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.modelLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDuration(item.durationSec)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeTime(item.createdAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pl-12 sm:pl-0">
                    {item.mode === "tts" && (
                      <button
                        type="button"
                        onClick={() => onLoadInTts(item)}
                        className="px-3 py-1.5 text-xs font-medium text-neutral-700 border border-neutral-200 hover:bg-neutral-100 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Reuse text
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        downloadAudioBase64(
                          item.audioBase64,
                          `elevenvoice-${item.voiceName.toLowerCase().replace(/\s+/g, "-")}-${item.createdAt}.wav`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 border border-neutral-200 hover:bg-neutral-100 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>WAV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      className="p-1.5 text-neutral-400 hover:text-red-600 rounded-lg cursor-pointer"
                      aria-label="Delete item"
                    >
                      <Trash2 className="w-4 h-4" />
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
