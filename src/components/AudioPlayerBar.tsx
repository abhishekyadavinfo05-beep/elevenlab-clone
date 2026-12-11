import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { VoiceOrb } from "./VoiceOrb";
import { base64ToBlobUrl, downloadAudioBase64, formatDuration } from "../lib/api";
import { getSharedAudioElement } from "../lib/mobileAudioUnlock";

export interface ActiveTrack {
  id: string;
  title: string;
  voiceName: string;
  voiceAvatarColors: [string, string, string];
  audioBase64?: string;
  audioUrl?: string;
  mimeType: string;
  durationSec: number;
  initialSpeed?: number;
}

interface AudioPlayerBarProps {
  track: ActiveTrack | null;
  isPlaying: boolean;
  onPlayingChange: (playing: boolean) => void;
  onPlaybackBlocked?: (notice: string) => void;
  onClose: () => void;
}

const WAVE_BARS = 56;

export const AudioPlayerBar: React.FC<AudioPlayerBarProps> = ({
  track,
  isPlaying,
  onPlayingChange,
  onPlaybackBlocked,
  onClose,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);

  // Deterministic clean waveform profile per track id
  const waveformHeights = useMemo(() => {
    const seedStr = track?.id || "default";
    let seed = 0;
    for (let i = 0; i < seedStr.length; i++) {
      seed = (seed * 31 + seedStr.charCodeAt(i)) % 10000;
    }
    return Array.from({ length: WAVE_BARS }, (_, i) => {
      const n = Math.sin(seed + i * 0.65) * 0.5 + 0.5;
      const envelope = Math.sin((i / (WAVE_BARS - 1)) * Math.PI);
      return Math.max(18, Math.round((0.28 + n * 0.72) * (0.4 + 0.6 * envelope) * 100));
    });
  }, [track?.id]);

  // Bind events to persistent gesture-unlocked shared <audio> element
  useEffect(() => {
    const shared = getSharedAudioElement();
    if (!shared) return;
    audioRef.current = shared;

    const handleLoaded = () => {
      const d = shared.duration;
      if (Number.isFinite(d) && d > 0) setDuration(d);
    };
    const handleTime = () => setCurrentTime(shared.currentTime);
    const handleEnded = () => onPlayingChange(false);

    shared.addEventListener("loadedmetadata", handleLoaded);
    shared.addEventListener("timeupdate", handleTime);
    shared.addEventListener("ended", handleEnded);

    return () => {
      shared.removeEventListener("loadedmetadata", handleLoaded);
      shared.removeEventListener("timeupdate", handleTime);
      shared.removeEventListener("ended", handleEnded);
    };
  }, [onPlayingChange]);

  useEffect(() => {
    const shared = getSharedAudioElement();
    if (!track) {
      setBlobUrl(null);
      setCurrentTime(0);
      setDuration(0);
      if (shared) {
        shared.pause();
      }
      return;
    }

    if (track.audioUrl) {
      setBlobUrl(track.audioUrl);
      setCurrentTime(0);
      setDuration(track.durationSec || 0);
      setPlaybackRate(track.initialSpeed || 1);
      if (shared) {
        shared.src = track.audioUrl;
      }
      return;
    }

    if (!track.audioBase64) return;
    const url = base64ToBlobUrl(track.audioBase64, track.mimeType || "audio/wav");
    setBlobUrl(url);
    setCurrentTime(0);
    setDuration(track.durationSec || 0);
    setPlaybackRate(track.initialSpeed || 1);
    if (shared) {
      shared.src = url;
    }

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [track]);

  useEffect(() => {
    const audio = audioRef.current || getSharedAudioElement();
    if (!audio || !blobUrl) return;
    audio.playbackRate = playbackRate;
    audio.muted = muted;
    audio.volume = muted ? 0 : volume;
    if (isPlaying) {
      audio.play().catch((err: unknown) => {
        const name = err instanceof Error ? err.name : "";
        if (name !== "AbortError") {
          onPlayingChange(false);
          onPlaybackBlocked?.("Sample ready — tap Play or Sample once to start audio.");
        }
      });
    } else {
      audio.pause();
    }
  }, [blobUrl, isPlaying, playbackRate, muted, volume, onPlayingChange, onPlaybackBlocked]);

  if (!track) return null;

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const handleSeekRatio = (ratio: number) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const next = Math.max(0, Math.min(duration, ratio * duration));
    audio.currentTime = next;
    setCurrentTime(next);
  };

  const skip = (delta: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const next = Math.max(0, Math.min(duration || audio.duration || 0, audio.currentTime + delta));
    audio.currentTime = next;
    setCurrentTime(next);
  };

  const cycleRate = () => {
    const rates = [0.75, 1, 1.25, 1.5];
    const idx = rates.indexOf(playbackRate);
    const next = rates[(idx + 1) % rates.length];
    setPlaybackRate(next);
  };

  const isMp3 = track.mimeType.includes("mpeg") || track.audioUrl?.endsWith(".mp3");
  const formatExt = isMp3 ? "mp3" : "wav";

  const handleDownload = () => {
    const slug = track.voiceName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (track.audioBase64) {
      downloadAudioBase64(track.audioBase64, `elevenvoice-${slug}-${Date.now()}.${formatExt}`, track.mimeType);
    } else if (track.audioUrl) {
      const a = document.createElement("a");
      a.href = track.audioUrl;
      a.download = `elevenvoice-${slug}-${Date.now()}.${formatExt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  return (
    <div className="shrink-0 border-t border-neutral-200 bg-white px-3.5 sm:px-4 lg:px-6 py-2.5 sm:py-3 z-20">

      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-4 lg:gap-6">
        {/* Top Row on Mobile / Left+Right Split on Desktop */}
        <div className="flex items-center justify-between gap-2.5 sm:w-52 lg:w-56 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <VoiceOrb colors={track.voiceAvatarColors} size="sm" isPlaying={isPlaying} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-neutral-950 truncate leading-tight">
                {track.voiceName}
              </p>
              <p className="text-xs text-neutral-500 truncate mt-0.5">{track.title}</p>
            </div>
          </div>

          {/* Mobile-only compact action controls (Speed, Format, Close) */}
          <div className="flex sm:hidden items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={cycleRate}
              className="px-2 py-1 text-xs font-mono tabular-nums font-medium text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              title="Playback speed"
            >
              {playbackRate}x
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-900 border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              aria-label={`Download ${formatExt.toUpperCase()}`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{formatExt.toUpperCase()}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-neutral-400 hover:text-neutral-700 rounded-md transition-colors cursor-pointer"
              aria-label="Close player"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center: Transport & interactive waveform scrubber */}
        <div className="flex-1 flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <button
              type="button"
              onClick={() => skip(-10)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 transition-colors cursor-pointer"
              title="Rewind 10 seconds"
              aria-label="Rewind 10 seconds"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onPlayingChange(!isPlaying)}
              className="w-9 h-9 rounded-full bg-neutral-950 text-white flex items-center justify-center hover:bg-neutral-800 transition-colors cursor-pointer"
              aria-label={isPlaying ? "Pause audio" : "Play audio"}
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => skip(10)}
              className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-600 hover:text-neutral-950 hover:bg-neutral-100 transition-colors cursor-pointer"
              title="Forward 10 seconds"
              aria-label="Forward 10 seconds"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          </div>

          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-neutral-500 w-9 sm:w-10 text-right shrink-0">
            {formatDuration(currentTime)}
          </span>

          {/* Interactive waveform scrubber */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Audio playback progress"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientX - rect.left) / rect.width;
              handleSeekRatio(ratio);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") skip(2);
              if (e.key === "ArrowLeft") skip(-2);
            }}
            className="flex-1 h-7 sm:h-8 flex items-center gap-[2px] cursor-pointer group min-w-[60px]"
          >
            {waveformHeights.map((h, i) => {
              const barRatio = i / WAVE_BARS;
              const isPassed = barRatio <= progressRatio;
              return (
                <div
                  key={i}
                  className="flex-1 h-full flex items-center"
                >
                  <div
                    className={`w-full rounded-full transition-colors duration-150 ${
                      isPassed
                        ? "bg-neutral-950"
                        : "bg-neutral-200 group-hover:bg-neutral-300"
                    }`}
                    style={{ height: `${h}%` }}
                  />
                </div>
              );
            })}
          </div>

          <span className="text-[11px] sm:text-xs font-mono tabular-nums text-neutral-500 w-9 sm:w-10 shrink-0">
            {formatDuration(duration)}
          </span>
        </div>

        {/* Desktop Right: Speed, Volume, Download, Dismiss */}
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={cycleRate}
            className="px-2.5 py-1.5 text-xs font-mono tabular-nums font-medium text-neutral-700 hover:text-neutral-950 hover:bg-neutral-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            title="Playback speed"
          >
            {playbackRate}x
          </button>

          <div className="hidden md:flex items-center gap-1.5 w-24">
            <button
              type="button"
              onClick={() => setMuted(!muted)}
              className="p-1.5 text-neutral-600 hover:text-neutral-950 rounded-md cursor-pointer"
              aria-label={muted ? "Unmute" : "Mute"}
            >
              {muted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              aria-label="Volume"
              className="studio-slider"
            />
          </div>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-900 border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{formatExt.toUpperCase()}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-neutral-400 hover:text-neutral-700 rounded-md transition-colors cursor-pointer"
            aria-label="Close player"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
