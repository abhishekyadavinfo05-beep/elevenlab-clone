import React, { useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Loader2,
  Mic,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import { HistoryItem, VoiceProfile } from "../types";
import { VoiceOrb } from "./VoiceOrb";
import { convertSpeechToSpeech, formatDuration } from "../lib/api";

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

interface SpeechToSpeechViewProps {
  targetVoice: VoiceProfile;
  onOpenVoicePicker: () => void;
  onConversionComplete: (item: HistoryItem) => void;
}

export const SpeechToSpeechView: React.FC<SpeechToSpeechViewProps> = ({
  targetVoice,
  onOpenVoicePicker,
  onConversionComplete,
}) => {
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [transcriptText, setTranscriptText] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const [stability, setStability] = useState(0.5);
  const [similarity, setSimilarity] = useState(0.8);
  const [styleExaggeration, setStyleExaggeration] = useState(0.35);

  const [isConverting, setIsConverting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    transcript: string;
    performanceNotes: string;
  } | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      if (timerRef.current) window.clearInterval(timerRef.current);
      recognitionRef.current?.stop();
    };
  }, [sourceUrl]);

  const attachSource = (blob: Blob, filename: string) => {
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    setSourceBlob(blob);
    setSourceUrl(URL.createObjectURL(blob));
    setSourceName(filename);
    setError(null);
  };

  const toggleRecording = async () => {
    setError(null);
    if (isRecording) {
      recorderRef.current?.stop();
      recognitionRef.current?.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) window.clearInterval(timerRef.current);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size > 200) {
          attachSource(blob, `voice-take-${Date.now()}.webm`);
        }
      };

      // Capture live speech-to-text in parallel during recording
      const win = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
      if (SpeechRec) {
        try {
          const rec = new SpeechRec();
          rec.continuous = true;
          rec.interimResults = false;
          rec.lang = "en-US";
          let captured = "";
          rec.onresult = (event) => {
            for (let i = event.resultIndex; i < event.results.length; i++) {
              if (event.results[i].isFinal) {
                captured = `${captured} ${event.results[i][0].transcript}`.trim();
              }
            }
            if (captured) setTranscriptText(captured);
          };
          rec.onerror = () => {};
          recognitionRef.current = rec;
          rec.start();
        } catch {
          // SpeechRecognition optional
        }
      }

      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      recorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setError("Microphone access is required to record audio.");
    }
  };

  const handleConvert = async () => {
    setError(null);
    if (!sourceBlob) {
      setError("Record or upload a source audio take first.");
      return;
    }
    if (!transcriptText.trim()) {
      setError("Enter or confirm the spoken words below so the target voice can re-perform them.");
      return;
    }

    setIsConverting(true);
    try {
      const res = await convertSpeechToSpeech({
        sourceBlob,
        transcriptText: transcriptText.trim(),
        targetVoice,
        stability,
        similarity,
        styleExaggeration,
      });

      setLastResult({
        transcript: res.transcript,
        performanceNotes: res.performanceNotes,
      });

      const item: HistoryItem = {
        id: `sts_${Date.now()}`,
        text: res.transcript,
        voiceId: targetVoice.id,
        voiceName: targetVoice.name,
        voiceAvatarColors: targetVoice.avatarColors,
        modelId: "speech_to_speech",
        modelLabel: "Voice Changer",
        audioBase64: res.audioBase64,
        mimeType: res.mimeType,
        durationSec: res.durationSec,
        createdAt: Date.now(),
        mode: "sts",
      };
      onConversionComplete(item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Voice conversion failed.");
    } finally {
      setIsConverting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden bg-white">
      {/* Main Source Audio Zone */}
      <div className="shrink-0 lg:shrink lg:flex-1 lg:overflow-y-auto px-4 sm:px-5 lg:px-8 py-6 lg:py-8">
        <div className="max-w-2xl mx-auto space-y-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-950">
              Voice Changer (Speech to Speech)
            </h1>
            <p className="text-sm text-neutral-500 mt-1.5 leading-relaxed">
              Record your voice or upload an audio clip, match your speaking pace, and re-synthesize
              it into any studio or cloned voice directly in your browser.
            </p>
          </div>

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              if (file) attachSource(file, file.name);
            }}
            className="border border-dashed border-neutral-300 rounded-xl p-5 sm:p-8 bg-neutral-50/50 text-center space-y-5"
          >
            {isRecording ? (
              <div className="space-y-4">
                <p className="text-lg font-mono tabular-nums font-semibold text-red-600">
                  {formatDuration(recordSeconds)}
                </p>
                <p className="text-xs text-neutral-500">
                  Speak naturally — your pacing and spoken lines will transfer to{" "}
                  {targetVoice.name}.
                </p>
                <button
                  type="button"
                  onClick={toggleRecording}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop recording</span>
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-neutral-900">
                    Record your voice or drop an audio file here
                  </p>
                  <p className="text-xs text-neutral-500">MP3, WAV, M4A, or WebM up to 20 MB</p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={toggleRecording}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Mic className="w-4 h-4" />
                    <span>Record audio</span>
                  </button>

                  <input
                    ref={fileRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) attachSource(f, f.name);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-neutral-900 bg-white border border-neutral-200 hover:bg-neutral-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload audio</span>
                  </button>
                </div>
              </>
            )}

            {sourceUrl && !isRecording && (
              <div className="pt-4 border-t border-neutral-200 flex items-center gap-3 text-left">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-neutral-800 truncate mb-1.5">
                    {sourceName}
                  </p>
                  <audio controls src={sourceUrl} className="w-full h-9" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSourceBlob(null);
                    setSourceName("");
                    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
                    setSourceUrl(null);
                  }}
                  className="p-2 text-neutral-400 hover:text-red-600 cursor-pointer"
                  aria-label="Clear source audio"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sts-transcript" className="text-xs font-semibold text-neutral-900">
              Spoken script (auto-captured while recording, or paste for uploaded clips)
            </label>
            <textarea
              id="sts-transcript"
              rows={3}
              value={transcriptText}
              onChange={(e) => setTranscriptText(e.target.value)}
              placeholder="Type or confirm the words spoken in your audio take..."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950 resize-none"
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
              onClick={handleConvert}
              disabled={isConverting || !sourceBlob}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-2.5 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 disabled:cursor-not-allowed rounded-lg transition-colors cursor-pointer max-w-full"
            >
              {isConverting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Transforming voice...</span>
                </>
              ) : (
                <span className="truncate">Generate speech in {targetVoice.name}&apos;s voice</span>
              )}
            </button>
          </div>

          {lastResult && (
            <div className="p-5 border border-neutral-200 rounded-xl bg-neutral-50/40 space-y-2">
              <p className="text-xs font-semibold text-neutral-900">Converted take</p>
              <p className="text-sm text-neutral-700 leading-relaxed">{lastResult.transcript}</p>
              <p className="text-xs text-neutral-500">{lastResult.performanceNotes}</p>
            </div>
          )}
        </div>
      </div>

      {/* Right Target Voice & Settings */}
      <aside className="w-full lg:w-[360px] shrink-0 border-t lg:border-t-0 lg:border-l border-neutral-200 bg-neutral-50/40 p-4 sm:p-5 space-y-6 lg:overflow-y-auto">
        <div className="space-y-2">
          <label className="text-xs font-semibold text-neutral-900">Target voice</label>
          <button
            type="button"
            onClick={onOpenVoicePicker}
            className="w-full flex items-center justify-between gap-3 p-3 bg-white border border-neutral-200 hover:border-neutral-400 rounded-xl transition-colors text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <VoiceOrb colors={targetVoice.avatarColors} size="sm" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-neutral-950 truncate">
                  {targetVoice.name}
                </div>
                <div className="text-xs text-neutral-500 truncate">
                  {targetVoice.accent} · {targetVoice.category}
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
          </button>
        </div>

        <div className="space-y-5 pt-2 border-t border-neutral-200/80">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-neutral-900">Stability</span>
              <span className="text-xs font-mono tabular-nums text-neutral-600">
                {Math.round(stability * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={stability}
              onChange={(e) => setStability(Number(e.target.value))}
              className="studio-slider"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-neutral-900">Similarity</span>
              <span className="text-xs font-mono tabular-nums text-neutral-600">
                {Math.round(similarity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={similarity}
              onChange={(e) => setSimilarity(Number(e.target.value))}
              className="studio-slider"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-neutral-900">Style Exaggeration</span>
              <span className="text-xs font-mono tabular-nums text-neutral-600">
                {Math.round(styleExaggeration * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={styleExaggeration}
              onChange={(e) => setStyleExaggeration(Number(e.target.value))}
              className="studio-slider"
            />
          </div>
        </div>
      </aside>
    </div>
  );
};
