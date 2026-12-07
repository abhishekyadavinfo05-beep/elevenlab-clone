import React, { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { DialogueLine, HistoryItem, VoiceProfile } from "../types";
import { VoiceOrb } from "./VoiceOrb";
import { synthesizeDialogue } from "../lib/api";

interface DialogueStudioViewProps {
  voices: VoiceProfile[];
  onDialogueGenerated: (item: HistoryItem) => void;
}

const DIALOGUE_PRESETS: Array<{
  label: string;
  speaker1Id: string;
  speaker2Id: string;
  lines: Array<{ speakerSlot: 1 | 2; text: string; direction: string }>;
}> = [
  {
    label: "AI Tech Podcast (English)",
    speaker1Id: "antoni",
    speaker2Id: "rachel",
    lines: [
      {
        speakerSlot: 1,
        text: "Welcome back to Studio Signal! <breath> Today we are talking about something that honestly blew my mind this week.",
        direction: "Enthusiastic podcast host",
      },
      {
        speakerSlot: 2,
        text: "Wait, |yeah| let me guess — real-time voice cloning and expressive dialogue synthesis?",
        direction: "Curious, amused co-host",
      },
      {
        speakerSlot: 1,
        text: "Spot on! <laugh> You can literally write a two-person script with natural pauses and laughs, and it sounds like we are sitting in the same booth.",
        direction: "Excited, energetic",
      },
      {
        speakerSlot: 2,
        text: "|mhm| And the craziest part is how natural the back-and-forth rhythm feels when both voices react to each other.",
        direction: "Thoughtful, warm",
      },
    ],
  },
  {
    label: "Creator Podcast (Hinglish)",
    speaker1Id: "aarav",
    speaker2Id: "ananya",
    lines: [
      {
        speakerSlot: 1,
        text: "Namaste doston! Aaj ke episode mein hum baat karne wale hain AI audio creators ke baare mein.",
        direction: "Warm, upbeat Indian podcast host",
      },
      {
        speakerSlot: 2,
        text: "|yeah| Bilkul sahi kaha, ab ek solo creator bhi poora podcast aur documentary studio jaisi quality mein bana sakta hai.",
        direction: "Engaged, expressive co-host",
      },
      {
        speakerSlot: 1,
        text: "<laugh> Aur sabse badiya baat yeh hai ki Hindi, Hinglish, ya English — har language mein expression bilkul natural lagta hai.",
        direction: "Cheerful, conversational",
      },
    ],
  },
];

export const DialogueStudioView: React.FC<DialogueStudioViewProps> = ({
  voices,
  onDialogueGenerated,
}) => {
  const defaultS1 = voices.find((v) => v.id === "antoni") || voices[0];
  const defaultS2 = voices.find((v) => v.id === "rachel") || voices[1] || voices[0];

  const [speaker1Id, setSpeaker1Id] = useState(defaultS1.id);
  const [speaker2Id, setSpeaker2Id] = useState(defaultS2.id);
  const [lines, setLines] = useState<DialogueLine[]>(() =>
    DIALOGUE_PRESETS[0].lines.map((l, i) => ({ ...l, id: `line_${i}` }))
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const speaker1 = voices.find((v) => v.id === speaker1Id) || voices[0];
  const speaker2 = voices.find((v) => v.id === speaker2Id) || voices[1] || voices[0];

  const updateLine = (id: string, patch: Partial<DialogueLine>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const addLine = () => {
    const lastSlot = lines[lines.length - 1]?.speakerSlot || 2;
    setLines((prev) => [
      ...prev,
      {
        id: `line_${Date.now()}`,
        speakerSlot: lastSlot === 1 ? 2 : 1,
        text: "",
        direction: "",
      },
    ]);
  };

  const removeLine = (id: string) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((l) => l.id !== id));
  };

  const applyPreset = (presetIdx: number) => {
    const p = DIALOGUE_PRESETS[presetIdx];
    if (voices.some((v) => v.id === p.speaker1Id)) setSpeaker1Id(p.speaker1Id);
    if (voices.some((v) => v.id === p.speaker2Id)) setSpeaker2Id(p.speaker2Id);
    setLines(p.lines.map((l, i) => ({ ...l, id: `preset_${Date.now()}_${i}` })));
    setError(null);
  };

  const handleGenerate = async () => {
    setError(null);
    const nonEmpty = lines.filter((l) => l.text.trim().length > 0);
    if (nonEmpty.length === 0) {
      setError("Write at least one dialogue line before generating.");
      return;
    }

    setIsGenerating(true);
    try {
      const res = await synthesizeDialogue({
        lines: nonEmpty,
        speaker1,
        speaker2,
      });

      const summary = nonEmpty
        .map((l) => `${l.speakerSlot === 1 ? speaker1.name : speaker2.name}: ${l.text.trim()}`)
        .join(" / ");

      const item: HistoryItem = {
        id: `dialogue_${Date.now()}`,
        text: summary,
        voiceId: speaker1.id,
        voiceName: `${speaker1.name} & ${speaker2.name}`,
        voiceAvatarColors: speaker1.avatarColors,
        modelId: "studio_dialogue",
        modelLabel: "Studio Dialogue",
        audioBase64: res.audioBase64,
        mimeType: res.mimeType,
        durationSec: res.durationSec,
        createdAt: Date.now(),
        mode: "dialogue",
      };
      onDialogueGenerated(item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate multi-speaker audio.");
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="max-w-4xl mx-auto px-5 lg:px-8 py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-950">
              Studio Dialogue &amp; Podcast
            </h1>
            <p className="text-sm text-neutral-500 mt-1.5 leading-relaxed">
              Direct natural dual-speaker conversations with vocal bursts (
              <code className="font-mono text-xs text-neutral-700">&lt;laugh&gt;</code>,{" "}
              <code className="font-mono text-xs text-neutral-700">&lt;breath&gt;</code>) and
              conversational backchanneling (
              <code className="font-mono text-xs text-neutral-700">|yeah|</code>,{" "}
              <code className="font-mono text-xs text-neutral-700">|mhm|</code>).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {DIALOGUE_PRESETS.map((p, idx) => (
              <button
                key={p.label}
                type="button"
                onClick={() => applyPreset(idx)}
                className="px-3 py-1.5 text-xs font-medium text-neutral-700 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Cast Selection */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 border border-neutral-200 rounded-xl bg-neutral-50/40">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-900">Speaker 1</label>
            <div className="flex items-center gap-2.5">
              <VoiceOrb colors={speaker1.avatarColors} size="sm" />
              <select
                value={speaker1Id}
                onChange={(e) => setSpeaker1Id(e.target.value)}
                className="flex-1 px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.accent} · {v.gender})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-900">Speaker 2</label>
            <div className="flex items-center gap-2.5">
              <VoiceOrb colors={speaker2.avatarColors} size="sm" />
              <select
                value={speaker2Id}
                onChange={(e) => setSpeaker2Id(e.target.value)}
                className="flex-1 px-3 py-2 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.accent} · {v.gender})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Dialogue Script Lines */}
        <div className="space-y-3">
          {lines.map((line, index) => {
            const activeSpk = line.speakerSlot === 1 ? speaker1 : speaker2;
            return (
              <div
                key={line.id}
                className="p-4 border border-neutral-200 rounded-xl bg-white space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono tabular-nums text-neutral-400 w-5">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="flex items-center p-0.5 bg-neutral-100 rounded-md">
                      <button
                        type="button"
                        onClick={() => updateLine(line.id, { speakerSlot: 1 })}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                          line.speakerSlot === 1
                            ? "bg-white text-neutral-950 shadow-xs"
                            : "text-neutral-600 hover:text-neutral-950"
                        }`}
                      >
                        {speaker1.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => updateLine(line.id, { speakerSlot: 2 })}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                          line.speakerSlot === 2
                            ? "bg-white text-neutral-950 shadow-xs"
                            : "text-neutral-600 hover:text-neutral-950"
                        }`}
                      >
                        {speaker2.name}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                    <input
                      type="text"
                      value={line.direction}
                      onChange={(e) => updateLine(line.id, { direction: e.target.value })}
                      placeholder="Tone cue (e.g., Curious, Whispering)"
                      className="flex-1 sm:flex-initial sm:w-48 px-2.5 py-1.5 text-xs bg-neutral-50 border border-neutral-200 rounded-md focus:outline-none focus:border-neutral-900"
                    />
                    <button
                      type="button"
                      onClick={() => removeLine(line.id)}
                      disabled={lines.length <= 1}
                      className="p-1.5 text-neutral-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                      aria-label="Remove line"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <VoiceOrb colors={activeSpk.avatarColors} size="xs" className="mt-2" />
                  <textarea
                    rows={2}
                    value={line.text}
                    onChange={(e) => updateLine(line.id, { text: e.target.value })}
                    placeholder={`Write ${activeSpk.name}'s line...`}
                    className="flex-1 text-sm leading-relaxed text-neutral-950 bg-transparent focus:outline-none resize-none"
                  />
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <div className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={addLine}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-neutral-900 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add turn</span>
          </button>

          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Synthesizing dialogue...</span>
              </>
            ) : (
              <span>Generate studio podcast</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
