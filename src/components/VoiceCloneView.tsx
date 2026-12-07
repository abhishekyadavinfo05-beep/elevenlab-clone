import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { VoiceProfile } from "../types";
import { cloneVoiceFromAudio, formatDuration } from "../lib/api";
import { VoiceOrb } from "./VoiceOrb";

interface VoiceCloneViewProps {
  clonedVoices: VoiceProfile[];
  onVoiceCreated: (voice: VoiceProfile) => void;
  onUseVoice: (voice: VoiceProfile) => void;
  onPreviewVoice: (voice: VoiceProfile) => void;
  onDeleteVoice: (voiceId: string) => void;
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
}

const CLONE_PALETTES: Array<[string, string, string]> = [
  ["#0F172A", "#6366F1", "#1E1B4B"],
  ["#065F46", "#34D399", "#022C22"],
  ["#9A3412", "#FB923C", "#431407"],
  ["#831843", "#F472B6", "#500724"],
  ["#1E3A8A", "#38BDF8", "#0C4A6E"],
];

export const VoiceCloneView: React.FC<VoiceCloneViewProps> = ({
  clonedVoices,
  onVoiceCreated,
  onUseVoice,
  onPreviewVoice,
  onDeleteVoice,
  previewingVoiceId,
  loadingPreviewVoiceId,
}) => {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [consent, setConsent] = useState(false);

  const [sampleBlob, setSampleBlob] = useState<Blob | null>(null);
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);
  const [sampleFilename, setSampleFilename] = useState<string>("");

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [isCloning, setIsCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastCloned, setLastCloned] = useState<VoiceProfile | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (sampleUrl) URL.revokeObjectURL(sampleUrl);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (timerRef.current) window.clearInterval(timerRef.current);
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [sampleUrl]);

  const setNewSample = (blob: Blob, filename: string) => {
    if (sampleUrl) URL.revokeObjectURL(sampleUrl);
    setSampleBlob(blob);
    setSampleUrl(URL.createObjectURL(blob));
    setSampleFilename(filename);
    setError(null);
  };

  const handleFileChange = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/")) {
      setError("Please upload an audio file (MP3, WAV, M4A, WebM, or OGG).");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("Audio sample must be under 20 MB.");
      return;
    }
    setNewSample(file, file.name);
  };

  const startRecording = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        if (timerRef.current) window.clearInterval(timerRef.current);
        audioCtxRef.current?.close().catch(() => {});
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size > 200) {
          setNewSample(blob, `mic-recording-${Date.now()}.webm`);
        }
      };

      // Live canvas waveform analyzer
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const draw = () => {
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext("2d");
          if (ctx) {
            analyser.getByteFrequencyData(dataArray);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const barCount = 40;
            const barWidth = canvas.width / barCount;
            for (let i = 0; i < barCount; i++) {
              const v = dataArray[i % dataArray.length] / 255;
              const h = Math.max(4, v * canvas.height * 0.85);
              ctx.fillStyle = "#0a0a0a";
              ctx.fillRect(
                i * barWidth + 2,
                (canvas.height - h) / 2,
                Math.max(2, barWidth - 4),
                h
              );
            }
          }
        }
        rafRef.current = requestAnimationFrame(draw);
      };
      draw();

      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setError("Microphone access was denied. You can also upload a pre-recorded audio clip.");
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
  };

  const handleClone = async () => {
    setError(null);
    if (!name.trim()) {
      setError("Enter a name for your cloned voice.");
      return;
    }
    if (!sampleBlob) {
      setError("Record or upload at least one clear voice sample first.");
      return;
    }
    if (!consent) {
      setError("Please confirm you have rights and consent to clone this voice.");
      return;
    }

    setIsCloning(true);
    try {
      const result = await cloneVoiceFromAudio({
        name: name.trim(),
        description: description.trim(),
        audioBlob: sampleBlob,
      });

      const palette = CLONE_PALETTES[clonedVoices.length % CLONE_PALETTES.length];
      const newVoice: VoiceProfile = {
        id: `clone_${Date.now()}`,
        name: name.trim(),
        gender: result.profile.gender,
        age: result.profile.age,
        accent: result.profile.accent,
        category: result.profile.category || "Conversational",
        description:
          description.trim() ||
          `Instant voice clone calibrated from ${sampleFilename || "audio sample"}.`,
        toneSummary: result.profile.toneSummary,
        baseVoice: result.profile.baseVoice,
        pitchSemitones: result.profile.pitchSemitones,
        warmthDb: result.profile.warmthDb,
        stylePrompt: result.profile.stylePrompt,
        sampleLine: `Hello, this is ${name.trim()}. My cloned voice is ready for your scripts.`,
        source: "cloned",
        avatarColors: palette,
        createdAt: Date.now(),
        previewAudioBase64: result.previewAudioBase64,
        transcript: result.transcript,
      };

      onVoiceCreated(newVoice);
      setLastCloned(newVoice);
      setName("");
      setDescription("");
      setConsent(false);
      setSampleBlob(null);
      setSampleFilename("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice cloning failed. Please try again.");
    } finally {
      setIsCloning(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-white">
      <div className="max-w-6xl mx-auto px-5 lg:px-8 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Instant Voice Cloning Studio Form */}
        <div className="lg:col-span-7 space-y-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-950">
              Instant Voice Cloning
            </h1>
            <p className="text-sm text-neutral-500 mt-1.5 leading-relaxed">
              Clone a voice from a clean 10–60 second recording or audio file. Our acoustic engine
              profiles pitch, accent, texture, and cadence so you can synthesize new speech in any
              language.
            </p>
          </div>

          <div className="space-y-5 pt-2">
            {/* Voice Name */}
            <div className="space-y-1.5">
              <label htmlFor="clone-name" className="text-xs font-semibold text-neutral-900">
                Voice name
              </label>
              <input
                id="clone-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., My Studio Voice, Hindi Narrator, Client Voice"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950 transition-colors"
              />
            </div>

            {/* Audio Sample Capture / Upload */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-neutral-900">
                Reference voice sample
              </label>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  handleFileChange(file);
                }}
                className="border border-dashed border-neutral-300 rounded-xl p-6 bg-neutral-50/50 space-y-4"
              >
                {isRecording ? (
                  <div className="space-y-3 text-center">
                    <canvas
                      ref={canvasRef}
                      width={420}
                      height={56}
                      className="w-full h-14 mx-auto"
                    />
                    <div className="flex items-center justify-center gap-3">
                      <span className="text-sm font-mono tabular-nums font-semibold text-red-600">
                        Recording · {formatDuration(recordSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={stopRecording}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                      >
                        <Square className="w-3 h-3 fill-current" />
                        <span>Stop recording</span>
                      </button>
                    </div>
                    <p className="text-xs text-neutral-500">
                      Read naturally for 10–30 seconds in a quiet room for best acoustic accuracy.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="text-center sm:text-left">
                      <p className="text-sm font-medium text-neutral-900">
                        Upload audio or record with microphone
                      </p>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        Supports MP3, WAV, M4A, WebM up to 20 MB. Single speaker without background
                        music works best.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(e) => handleFileChange(e.target.files?.[0])}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-900 bg-white border border-neutral-200 hover:bg-neutral-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload file</span>
                      </button>
                      <button
                        type="button"
                        onClick={startRecording}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Mic className="w-3.5 h-3.5" />
                        <span>Record sample</span>
                      </button>
                    </div>
                  </div>
                )}

                {sampleUrl && !isRecording && (
                  <div className="pt-3 border-t border-neutral-200 flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-neutral-800 truncate mb-1.5">
                        {sampleFilename}
                      </p>
                      <audio controls src={sampleUrl} className="w-full h-9" />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSampleBlob(null);
                        setSampleFilename("");
                        if (sampleUrl) URL.revokeObjectURL(sampleUrl);
                        setSampleUrl(null);
                      }}
                      className="self-end sm:self-center p-2 text-neutral-400 hover:text-red-600 cursor-pointer"
                      aria-label="Remove sample"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Optional Description */}
            <div className="space-y-1.5">
              <label htmlFor="clone-desc" className="text-xs font-semibold text-neutral-900">
                Voice notes & speaking style (optional)
              </label>
              <textarea
                id="clone-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g., Calm Hindi-English tech creator voice, slightly deep, conversational pacing..."
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950 transition-colors resize-none"
              />
            </div>

            {/* Consent Checkbox */}
            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-neutral-300 accent-neutral-950 cursor-pointer"
              />
              <span className="text-xs text-neutral-600 leading-relaxed">
                I confirm that I have all necessary rights or explicit consent to clone and upload
                this voice sample and will not use it for deceptive impersonation.
              </span>
            </label>

            {error && (
              <div className="px-4 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleClone}
              disabled={isCloning}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {isCloning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Analyzing & cloning voice...</span>
                </>
              ) : (
                <span>Create voice clone</span>
              )}
            </button>

            {lastCloned && (
              <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-sm font-semibold">
                      {lastCloned.name} is ready in your Voice Library
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUseVoice(lastCloned)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-950 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <span>Use in TTS</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-emerald-900/80">
                  Detected profile: {lastCloned.gender} · {lastCloned.age} · {lastCloned.accent} ·{" "}
                  {lastCloned.toneSummary}
                </p>
                {lastCloned.transcript && (
                  <p className="text-xs text-neutral-600 italic">
                    Sample transcript: &ldquo;{lastCloned.transcript}&rdquo;
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: Existing Cloned Voices */}
        <div className="lg:col-span-5 lg:border-l lg:border-neutral-200 lg:pl-8 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-neutral-950">
              Your cloned voices ({clonedVoices.length})
            </h2>
          </div>

          {clonedVoices.length === 0 ? (
            <div className="py-12 px-5 border border-neutral-200 rounded-xl bg-neutral-50/40 text-center">
              <p className="text-sm font-medium text-neutral-800">No cloned voices yet</p>
              <p className="text-xs text-neutral-500 mt-1 leading-relaxed">
                Record or upload a voice sample on the left. Every clone is saved locally in your
                browser and immediately selectable in Text to Speech and Studio Dialogue.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-xl overflow-hidden bg-white">
              {clonedVoices.map((voice) => {
                const isPreviewing = previewingVoiceId === voice.id;
                const isLoading = loadingPreviewVoiceId === voice.id;
                return (
                  <div key={voice.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <VoiceOrb
                          colors={voice.avatarColors}
                          size="sm"
                          isPlaying={isPreviewing}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-neutral-950 truncate">
                            {voice.name}
                          </p>
                          <p className="text-xs text-neutral-500 truncate">
                            {voice.gender} · {voice.accent} · {voice.toneSummary}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteVoice(voice.id)}
                        className="p-1.5 text-neutral-400 hover:text-red-600 rounded-md cursor-pointer"
                        aria-label={`Delete ${voice.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onPreviewVoice(voice)}
                        disabled={isLoading}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 border border-neutral-200 hover:bg-neutral-50 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        {isLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3 fill-current" />
                        )}
                        <span>{isPreviewing ? "Stop" : "Preview"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onUseVoice(voice)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <span>Use in TTS</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
