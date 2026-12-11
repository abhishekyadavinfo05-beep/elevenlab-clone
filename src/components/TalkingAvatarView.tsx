import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  Crosshair,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  Volume2,
} from "lucide-react";
import { STUDIO_AVATAR_PRESETS } from "../data/avatars";
import {
  AvatarCalibration,
  HistoryItem,
  TTSModelId,
  VideoAspectRatio,
  VoiceProfile,
  VoiceSettings,
} from "../types";
import { VoiceOrb } from "./VoiceOrb";
import {
  downloadAudioBase64,
  formatDuration,
  synthesizeSpeech,
} from "../lib/api";
import { EngineLoadStatus, subscribeEngineStatus } from "../lib/localTtsEngine";
import { unlockAudioElementOnGesture } from "../lib/mobileAudioUnlock";
import {
  analyzeSpeechEnvelope,
  buildCaptionChunks,
  buildPortraitMeshRig,
  decodeAudioToBuffer,
  downloadVideoBlob,
  getAspectDimensions,
  IDLE_VISEME_METRICS,
  loadImageElement,
  PortraitMeshRig,
  RenderedTalkingVideo,
  renderTalkingAvatarVideo,
  VisemeFrameMetrics,
  WebGLAvatarRenderer,
} from "../lib/talkingAvatarEngine";
import {
  AmpixaEmotion,
  AvatarPerformanceStyle,
  extractFrameUrlFromVideoFile,
  getSharedAmpixaEngine,
  isAmpixaSupportedOnDevice,
  prepareCroppedPortraitBlob,
  StudioVisualGrade,
} from "../lib/ampixaEngine";
import {
  checkMuapiStatus,
  CLOUD_LIPSYNC_MODELS,
  runCloudLipSync,
} from "../lib/muapiClient";

interface LiveAvatarSession {
  audioUrl: string;
  audioBuffer: AudioBuffer;
  audioBase64?: string;
  scriptText: string;
  envelope: VisemeFrameMetrics[];
  captions: Array<{ start: number; end: number; text: string }>;
  durationSec: number;
}

interface VideoTakeEntry {
  id: string;
  title: string;
  engineLabel: string;
  styleLabel: string;
  aspectRatio: VideoAspectRatio;
  video: RenderedTalkingVideo;
  audioBase64?: string;
  createdAt: number;
}

export interface IncomingAvatarHandoff {
  url: string;
  name: string;
  script?: string;
  style?: AvatarPerformanceStyle;
  emotion?: AmpixaEmotion;
  nonce: number;
}

interface TalkingAvatarViewProps {
  selectedVoice: VoiceProfile;
  modelId: TTSModelId;
  settings: VoiceSettings;
  history: HistoryItem[];
  onOpenVoicePicker: () => void;
  onPreviewVoice: (voice: VoiceProfile) => void;
  previewingVoiceId: string | null;
  loadingPreviewVoiceId: string | null;
  initialScript?: string;
  incomingAvatar?: IncomingAvatarHandoff | null;
  onOpenAvatarMaker?: () => void;
}

const AVATAR_SCRIPT_IDEAS = [
  {
    label: "Hinglish Creator",
    text: "Namaste doston! Aaj hum ek aise studio tool ki baat karne wale hain jisse aap sirf apni photo aur script se talking avatar video bana sakte hain.",
  },
  {
    label: "Product Launch",
    text: "Welcome to ElevenVoice Studio. <breath> Paste your script, choose any lifelike voice, and bring your portrait to life in seconds.",
  },
];

export const TalkingAvatarView: React.FC<TalkingAvatarViewProps> = ({
  selectedVoice,
  modelId,
  settings,
  history,
  onOpenVoicePicker,
  onPreviewVoice,
  previewingVoiceId,
  loadingPreviewVoiceId,
  initialScript,
  incomingAvatar,
  onOpenAvatarMaker,
}) => {
  // Photo state
  const [selectedPresetId, setSelectedPresetId] = useState<string>(STUDIO_AVATAR_PRESETS[0].id);
  const [customPhotoUrl, setCustomPhotoUrl] = useState<string | null>(null);
  const [customPhotoName, setCustomPhotoName] = useState<string>("");
  const [calibration, setCalibration] = useState<AvatarCalibration>(
    STUDIO_AVATAR_PRESETS[0].calibration
  );
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [useManualOverride, setUseManualOverride] = useState(false);
  const [rigRevision, setRigRevision] = useState(0);
  const [isAnalyzingFace, setIsAnalyzingFace] = useState(false);
  const [portraitRig, setPortraitRig] = useState<PortraitMeshRig | null>(null);

  // Script & Audio state
  const [script, setScript] = useState<string>(
    initialScript?.trim() || AVATAR_SCRIPT_IDEAS[0].text
  );
  const [audioSourceMode, setAudioSourceMode] = useState<"voice" | "audio">("voice");
  const [selectedHistoryId, setSelectedHistoryId] = useState<string>("");
  const [uploadedAudioBlob, setUploadedAudioBlob] = useState<Blob | null>(null);
  const [uploadedAudioName, setUploadedAudioName] = useState<string>("");
  const [uploadedAudioUrl, setUploadedAudioUrl] = useState<string | null>(null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  // Engine & video output options
  const [engineMode, setEngineMode] = useState<"neural" | "webgl" | "cloud">("neural");
  const [neuralSupported, setNeuralSupported] = useState(true);
  const [neuralUnsupportedReason, setNeuralUnsupportedReason] = useState<string | null>(null);
  const [cloudConfigured, setCloudConfigured] = useState(false);
  const [cloudModelId, setCloudModelId] = useState<string>(CLOUD_LIPSYNC_MODELS[0].id);
  const [cloudResolution, setCloudResolution] = useState<string>("720p");
  const [emotion, setEmotion] = useState<AmpixaEmotion>("happy");
  const [performanceStyle, setPerformanceStyle] =
    useState<AvatarPerformanceStyle>("conversational");
  const [visualGrade, setVisualGrade] = useState<StudioVisualGrade>("natural");
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>("1:1");
  const [enableHeadMotion, setEnableHeadMotion] = useState(true);
  const [enableGestures, setEnableGestures] = useState(true);
  const [enableBlinks, setEnableBlinks] = useState(true);
  const [showCaptions, setShowCaptions] = useState(true);
  const [customVideoBlob, setCustomVideoBlob] = useState<Blob | null>(null);

  // Render & mobile view state
  const [mobileView, setMobileView] = useState<"setup" | "preview">("setup");
  const [phase, setPhase] = useState<"idle" | "synthesizing" | "rendering">("idle");
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStatusText, setRenderStatusText] = useState("");
  const [renderTimeLabel, setRenderTimeLabel] = useState("0:00 / 0:00");
  const [error, setError] = useState<string | null>(null);
  const [liveSession, setLiveSession] = useState<LiveAvatarSession | null>(null);
  const [isPlayingLive, setIsPlayingLive] = useState(false);
  const [liveTimeSec, setLiveTimeSec] = useState(0);
  const [renderedVideo, setRenderedVideo] = useState<RenderedTalkingVideo | null>(null);
  const [videoTakes, setVideoTakes] = useState<VideoTakeEntry[]>([]);
  const [ttsEngineStatus, setTtsEngineStatus] = useState<EngineLoadStatus>({
    state: "idle",
    progress: 0,
    message: "",
  });

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglRendererRef = useRef<WebGLAvatarRenderer | null>(null);
  const calibrationRef = useRef<AvatarCalibration>(calibration);
  calibrationRef.current = calibration;
  const sessionAudioRef = useRef<HTMLAudioElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  // Track latest object URLs for clean unmount-only revocation
  const urlCleanupRef = useRef<{
    photo?: string | null;
    audio?: string | null;
    session?: string | null;
    takes: VideoTakeEntry[];
  }>({ takes: [] });
  urlCleanupRef.current = {
    photo: customPhotoUrl,
    audio: uploadedAudioUrl,
    session: liveSession?.audioUrl,
    takes: videoTakes,
  };

  const activePhotoSrc = useMemo(() => {
    if (customPhotoUrl) return customPhotoUrl;
    return (
      STUDIO_AVATAR_PRESETS.find((p) => p.id === selectedPresetId)?.src ||
      STUDIO_AVATAR_PRESETS[0].src
    );
  }, [customPhotoUrl, selectedPresetId]);

  // Apply custom styled portrait & script sent from AI Avatar Maker
  const appliedHandoffNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!incomingAvatar || incomingAvatar.nonce === appliedHandoffNonceRef.current) {
      return;
    }
    appliedHandoffNonceRef.current = incomingAvatar.nonce;
    setCustomPhotoUrl((prev) => {
      if (prev && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return incomingAvatar.url;
    });
    setCustomPhotoName(incomingAvatar.name);
    setSelectedPresetId("");
    setCustomVideoBlob(null);
    setUseManualOverride(false);
    setCalibration({ mouthX: 0.5, mouthY: 0.45, mouthScale: 1.0, eyeY: 0.34 });
    setRenderedVideo(null);
    if (incomingAvatar.script) {
      setScript(incomingAvatar.script);
    }
    if (incomingAvatar.style) {
      setPerformanceStyle(incomingAvatar.style);
    }
    if (incomingAvatar.emotion) {
      setEmotion(incomingAvatar.emotion);
    }
    setRigRevision((v) => v + 1);
  }, [incomingAvatar]);

  const savedAudioClips = useMemo(
    () => history.filter((item) => item.audioBase64).slice(0, 20),
    [history]
  );

  // Auto-select most recent saved clip when switching to "audio" mode if none chosen yet
  useEffect(() => {
    if (!selectedHistoryId && savedAudioClips.length > 0 && !uploadedAudioBlob) {
      setSelectedHistoryId(savedAudioClips[0].id);
    }
  }, [savedAudioClips, selectedHistoryId, uploadedAudioBlob]);

  // Cleanup URLs, WebGL context, and timers strictly on unmount
  useEffect(() => {
    return () => {
      const refs = urlCleanupRef.current;
      if (refs.photo && refs.photo.startsWith("blob:")) URL.revokeObjectURL(refs.photo);
      if (refs.audio) URL.revokeObjectURL(refs.audio);
      if (refs.session) URL.revokeObjectURL(refs.session);
      refs.takes.forEach((t) => URL.revokeObjectURL(t.video.url));
      if (timerRef.current) window.clearInterval(timerRef.current);
      abortControllerRef.current?.abort();
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
    };
  }, []);

  // Check WebGPU + WebCodecs + JSPI support AND optional server-side Cloud HD (MuAPI) availability
  useEffect(() => {
    let active = true;
    const unsubEngine = subscribeEngineStatus((status) => {
      if (active) setTtsEngineStatus(status);
    });
    isAmpixaSupportedOnDevice().then((res) => {
      if (!active) return;
      if (!res.supported) {
        setNeuralSupported(false);
        setNeuralUnsupportedReason(res.reason || null);
        setEngineMode((prev) => (prev === "neural" ? "webgl" : prev));
      }
    });
    checkMuapiStatus().then((status) => {
      if (active && status.configured) {
        setCloudConfigured(true);
      }
    });
    return () => {
      active = false;
      unsubEngine();
    };
  }, []);

  // Automatically detect 478 facial landmarks & build WebGL2 portrait rig when using Instant WebGL mode
  useEffect(() => {
    if (engineMode !== "webgl") {
      setIsAnalyzingFace(false);
      return;
    }
    let cancelled = false;
    const analyzeAndRig = async () => {
      setIsAnalyzingFace(true);
      try {
        const img = await loadImageElement(activePhotoSrc);
        if (cancelled) return;
        const { width, height } = getAspectDimensions(aspectRatio);
        const rig = await buildPortraitMeshRig({
          image: img,
          width,
          height,
          calibration: calibrationRef.current,
          useManualOverride,
        });
        if (cancelled) return;
        if (!useManualOverride && rig.hasAiLandmarks) {
          setCalibration(rig.detectedCalibration);
        }
        setPortraitRig(rig);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not analyze portrait facial landmarks."
          );
        }
      } finally {
        if (!cancelled) setIsAnalyzingFace(false);
      }
    };
    analyzeAndRig();
    return () => {
      cancelled = true;
    };
  }, [engineMode, activePhotoSrc, aspectRatio, useManualOverride, rigRevision]);

  // Draw static frame when idle/scrubbing, or run uninterrupted 60fps RAF loop during WebGL playback
  useEffect(() => {
    if (engineMode !== "webgl" || !portraitRig || phase === "rendering" || renderedVideo) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const { width, height } = portraitRig;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (!webglRendererRef.current) {
      try {
        webglRendererRef.current = new WebGLAvatarRenderer(width, height);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "WebGL2 is required for realistic avatar rendering."
        );
        return;
      }
    }
    const renderer = webglRendererRef.current;

    const getInterpolatedMetrics = (t: number, env: VisemeFrameMetrics[]): VisemeFrameMetrics => {
      if (env.length === 0) return IDLE_VISEME_METRICS;
      const fPos = Math.max(0, t * 30);
      const i0 = Math.min(env.length - 1, Math.floor(fPos));
      const i1 = Math.min(env.length - 1, i0 + 1);
      const alpha = fPos - i0;
      const a = env[i0];
      const b = env[i1];
      const lerp = (u: number, v: number) => u + (v - u) * alpha;
      return {
        jawOpen: lerp(a.jawOpen, b.jawOpen),
        lipSpread: lerp(a.lipSpread, b.lipSpread),
        lipPress: lerp(a.lipPress, b.lipPress),
        lipTuck: lerp(a.lipTuck, b.lipTuck),
        browRaise: lerp(a.browRaise, b.browRaise),
        smileAmount: lerp(a.smileAmount, b.smileAmount),
        eyeSquint: lerp(a.eyeSquint, b.eyeSquint),
        headYaw: lerp(a.headYaw, b.headYaw),
        headTiltRad: lerp(a.headTiltRad, b.headTiltRad),
        headNodY: lerp(a.headNodY, b.headNodY),
        headShiftX: lerp(a.headShiftX, b.headShiftX),
        breathScale: lerp(a.breathScale, b.breathScale),
        blinkAmount: Math.max(a.blinkAmount, b.blinkAmount),
      };
    };

    const drawAtTime = (t: number) => {
      if (!liveSession) {
        renderer.renderFrame({
          targetCtx: ctx,
          rig: portraitRig,
          metrics: IDLE_VISEME_METRICS,
          enableHeadMotion: false,
          enableBlinks: false,
          captionLine: showCaptions && script.trim() ? script.trim().slice(0, 65) : undefined,
        });
        return;
      }

      const metrics = getInterpolatedMetrics(t, liveSession.envelope);
      const activeCaption = showCaptions
        ? liveSession.captions.find((c) => t >= c.start && t <= c.end)?.text ||
          (t < 0.3 ? liveSession.captions[0]?.text : undefined)
        : undefined;

      renderer.renderFrame({
        targetCtx: ctx,
        rig: portraitRig,
        metrics,
        enableHeadMotion,
        enableBlinks,
        captionLine: activeCaption,
      });
    };

    if (!isPlayingLive) {
      drawAtTime(liveTimeSec);
      return;
    }

    let rafId = 0;
    let lastDrawMs = 0;
    const tick = (now: number) => {
      if (now - lastDrawMs >= 40) {
        lastDrawMs = now;
        const audio = sessionAudioRef.current;
        if (audio) {
          drawAtTime(audio.currentTime);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    engineMode,
    portraitRig,
    phase,
    renderedVideo,
    liveSession,
    isPlayingLive,
    isPlayingLive ? 0 : liveTimeSec,
    enableHeadMotion,
    enableBlinks,
    showCaptions,
    script,
  ]);

  const pushTakeEntry = (
    video: RenderedTalkingVideo,
    engineLabel: string,
    spokenText: string,
    audioBase64?: string
  ) => {
    const cleanSnippet = spokenText.replace(/<[^>]+>/g, " ").trim().slice(0, 32) || "Talking avatar take";
    const entry: VideoTakeEntry = {
      id: `take_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: cleanSnippet,
      engineLabel,
      styleLabel: performanceStyle,
      aspectRatio,
      video,
      audioBase64,
      createdAt: Date.now(),
    };
    setVideoTakes((prev) => {
      const next = [entry, ...prev];
      const trimmed = next.slice(0, 6);
      next.slice(6).forEach((old) => URL.revokeObjectURL(old.video.url));
      return trimmed;
    });
  };

  const clearGeneratedOutputs = () => {
    setIsPlayingLive(false);
    setLiveTimeSec(0);
    setLiveSession((prev) => {
      if (prev?.audioUrl) URL.revokeObjectURL(prev.audioUrl);
      return null;
    });
    setRenderedVideo(null);
  };

  const handlePhotoUpload = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
      setError("Please select an image (JPG, PNG, WebP) or presenter video clip (MP4, WebM).");
      return;
    }
    setError(null);

    try {
      let nextUrl: string;
      if (file.type.startsWith("video/")) {
        nextUrl = await extractFrameUrlFromVideoFile(file);
        setCustomVideoBlob(file);
      } else {
        nextUrl = URL.createObjectURL(file);
        setCustomVideoBlob(null);
      }

      if (customPhotoUrl && customPhotoUrl.startsWith("blob:")) URL.revokeObjectURL(customPhotoUrl);
      setCustomPhotoUrl(nextUrl);
      setCustomPhotoName(file.name);
      setSelectedPresetId("");
      setUseManualOverride(false);
      setCalibration({ mouthX: 0.5, mouthY: 0.54, mouthScale: 1.0, eyeY: 0.42 });
      setRenderedVideo(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load portrait media.");
    }
  };

  const handleAudioUpload = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/")) {
      setError("Please select an audio file (MP3, WAV, M4A, or WebM).");
      return;
    }
    if (uploadedAudioUrl) URL.revokeObjectURL(uploadedAudioUrl);
    setUploadedAudioBlob(file);
    setUploadedAudioName(file.name);
    setUploadedAudioUrl(URL.createObjectURL(file));
    setSelectedHistoryId("");
    setError(null);
  };

  const toggleRecordAudio = async () => {
    setError(null);
    if (isRecordingAudio) {
      mediaRecorderRef.current?.stop();
      setIsRecordingAudio(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) window.clearInterval(timerRef.current);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        if (blob.size > 200) {
          if (uploadedAudioUrl) URL.revokeObjectURL(uploadedAudioUrl);
          setUploadedAudioBlob(blob);
          setUploadedAudioName(`recorded-voice-${Date.now()}.webm`);
          setUploadedAudioUrl(URL.createObjectURL(blob));
          setSelectedHistoryId("");
        }
      };
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
      mediaRecorderRef.current = rec;
      rec.start();
      setIsRecordingAudio(true);
    } catch {
      setError("Microphone permission is needed to record audio.");
    }
  };

  const handleCanvasCalibrationClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isCalibrating) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.max(0.15, Math.min(0.85, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0.2, Math.min(0.85, (e.clientY - rect.top) / rect.height));
    setUseManualOverride(true);
    setCalibration((prev) => ({
      ...prev,
      mouthX: Number(nx.toFixed(3)),
      mouthY: Number(ny.toFixed(3)),
      eyeY: Number(Math.max(0.1, ny - 0.11).toFixed(3)),
    }));
    setRigRevision((v) => v + 1);
  };

  const handleCancelRender = () => {
    abortControllerRef.current?.abort();
    setPhase("idle");
  };

  const handleGenerateVideo = async () => {
    setError(null);
    if (audioSourceMode === "voice" && !script.trim()) {
      setError("Paste or write a script first so your avatar has lines to speak.");
      return;
    }

    const chosenHistoryClip = savedAudioClips.find((c) => c.id === selectedHistoryId);
    if (audioSourceMode === "audio" && !uploadedAudioBlob && !chosenHistoryClip) {
      setError("Select a saved audio clip, upload an audio file, or record your voice.");
      return;
    }

    clearGeneratedOutputs();
    unlockAudioElementOnGesture(sessionAudioRef.current);
    setRenderProgress(0);
    setRenderStatusText("");
    setIsCalibrating(false);
    setMobileView("preview");

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      let audioBase64ToUse: string | undefined;
      let audioMimeToUse: string | undefined;
      let audioBlobToUse: Blob | undefined;

      if (audioSourceMode === "voice") {
        setPhase("synthesizing");
        const tts = await synthesizeSpeech({
          text: script.trim(),
          voice: selectedVoice,
          modelId,
          settings,
        });
        if (controller.signal.aborted) return;
        audioBase64ToUse = tts.audioBase64;
        audioMimeToUse = tts.mimeType;
      } else if (uploadedAudioBlob) {
        audioBlobToUse = uploadedAudioBlob;
      } else if (chosenHistoryClip) {
        audioBase64ToUse = chosenHistoryClip.audioBase64;
        audioMimeToUse = chosenHistoryClip.mimeType;
      }

      const decoded = await decodeAudioToBuffer({
        audioBase64: audioBase64ToUse,
        mimeType: audioMimeToUse,
        audioBlob: audioBlobToUse,
      });
      if (controller.signal.aborted) return;

      const spokenText = script.trim() || chosenHistoryClip?.text || "";
      const envelope = analyzeSpeechEnvelope(decoded.buffer, 30);
      const captions = buildCaptionChunks(spokenText, decoded.buffer.duration);
      const audioUrl = URL.createObjectURL(decoded.blob);

      if (engineMode === "cloud" && cloudConfigured) {
        setPhase("rendering");
        setRenderProgress(8);
        setRenderStatusText("Connecting to Cloud Studio HD...");
        setRenderTimeLabel("");

        const img = await loadImageElement(activePhotoSrc);
        if (controller.signal.aborted) return;

        const chosenModel = CLOUD_LIPSYNC_MODELS.find((m) => m.id === cloudModelId) || CLOUD_LIPSYNC_MODELS[0];
        const useVideoInput = Boolean(customVideoBlob && chosenModel.supportsVideoInput);
        const portraitBlob = useVideoInput
          ? undefined
          : await prepareCroppedPortraitBlob(img, aspectRatio);

        const stylePromptMap: Record<AvatarPerformanceStyle, string> = {
          conversational: "Natural presenter speaking directly to camera with subtle expressive head nods and soft studio lighting.",
          presenter: "Confident keynote presenter speaking clearly to camera with expressive gestures and poised posture.",
          podcast: "Warm podcast host speaking naturally with expressive facial reactions and realistic eye contact.",
          calm: "Calm, composed narrator speaking smoothly with gentle breathing and steady gaze.",
        };

        const cloudRes = await runCloudLipSync({
          model: chosenModel.id,
          imageBlob: portraitBlob,
          videoBlob: useVideoInput ? customVideoBlob || undefined : undefined,
          audioBlob: decoded.blob,
          prompt: stylePromptMap[performanceStyle],
          resolution: cloudResolution,
          onProgress: (pct, text) => {
            setRenderProgress(pct);
            setRenderStatusText(text);
          },
          abortSignal: controller.signal,
        });
        if (controller.signal.aborted) return;

        const videoObjUrl = URL.createObjectURL(cloudRes.blob);
        const videoOut: RenderedTalkingVideo = {
          blob: cloudRes.blob,
          url: videoObjUrl,
          mimeType: "video/mp4",
          extension: "mp4",
          durationSec: Number(decoded.buffer.duration.toFixed(2)),
        };
        setRenderedVideo(videoOut);
        pushTakeEntry(videoOut, chosenModel.name, spokenText, audioBase64ToUse);
        setLiveSession({
          audioUrl,
          audioBuffer: decoded.buffer,
          audioBase64: audioBase64ToUse,
          scriptText: spokenText,
          envelope,
          captions,
          durationSec: decoded.buffer.duration,
        });
        setPhase("idle");
        return;
      }

      if (engineMode === "neural") {
        setPhase("rendering");
        setRenderProgress(4);
        setRenderStatusText("Preparing Neural Ditto AI avatar engine...");
        setRenderTimeLabel("");

        const img = await loadImageElement(activePhotoSrc);
        if (controller.signal.aborted) return;

        const engine = getSharedAmpixaEngine((p) => {
          setRenderProgress(Math.round(p.progressRatio * 100));
          setRenderStatusText(p.statusText);
          if (p.frameIndex && p.totalFrames) {
            setRenderTimeLabel(`${p.frameIndex} / ${p.totalFrames} frames`);
          }
        });

        await engine.init();
        if (controller.signal.aborted) return;

        const portraitBlob = await prepareCroppedPortraitBlob(img, aspectRatio);
        if (controller.signal.aborted) return;

        await engine.registerPortrait(portraitBlob, `${activePhotoSrc}::${aspectRatio}`);
        if (controller.signal.aborted) return;

        const res = await engine.generateVideo({
          audioBuffer: decoded.buffer,
          emotion,
          headMotion: enableHeadMotion,
          performanceStyle,
          enableGestures,
          visualGrade,
          captions: showCaptions ? captions : [],
          previewCanvas: previewCanvasRef.current,
          abortSignal: controller.signal,
        });
        if (controller.signal.aborted) return;

        const videoUrl = URL.createObjectURL(res.blob);
        const videoOut: RenderedTalkingVideo = {
          blob: res.blob,
          url: videoUrl,
          mimeType: "video/mp4",
          extension: "mp4",
          durationSec: res.durationSec,
        };
        setRenderedVideo(videoOut);
        pushTakeEntry(videoOut, "Neural AI HD", spokenText, audioBase64ToUse);
        setLiveSession({
          audioUrl,
          audioBuffer: decoded.buffer,
          audioBase64: audioBase64ToUse,
          scriptText: spokenText,
          envelope,
          captions,
          durationSec: decoded.buffer.duration,
        });
        setPhase("idle");
        return;
      }

      setLiveSession({
        audioUrl,
        audioBuffer: decoded.buffer,
        audioBase64: audioBase64ToUse,
        scriptText: spokenText,
        envelope,
        captions,
        durationSec: decoded.buffer.duration,
      });
      setLiveTimeSec(0);
      setPhase("idle");

      // Start synced talking playback immediately!
      requestAnimationFrame(() => {
        const audio = sessionAudioRef.current;
        if (audio) {
          audio.currentTime = 0;
          audio
            .play()
            .then(() => setIsPlayingLive(true))
            .catch(() => setIsPlayingLive(false));
        }
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not generate talking avatar.");
      }
      setPhase("idle");
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleExportAndDownloadVideo = async () => {
    if (!liveSession) return;
    if (renderedVideo) {
      downloadVideoBlob(
        renderedVideo.blob,
        `elevenvoice-talking-avatar-${Date.now()}`,
        renderedVideo.extension
      );
      return;
    }

    setError(null);
    setIsPlayingLive(false);
    sessionAudioRef.current?.pause();
    setPhase("rendering");
    setRenderProgress(0);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      webglRendererRef.current?.dispose();
      webglRendererRef.current = null;
      const img = await loadImageElement(activePhotoSrc);
      const canvas = previewCanvasRef.current;
      if (!canvas) throw new Error("Preview canvas is not ready.");

      const video = await renderTalkingAvatarVideo({
        image: img,
        audioBuffer: liveSession.audioBuffer,
        aspectRatio,
        calibration,
        useManualOverride,
        existingRig: portraitRig,
        enableHeadMotion,
        enableBlinks,
        showCaptions,
        scriptText: liveSession.scriptText,
        previewCanvas: canvas,
        onProgress: (ratio, curr, total) => {
          setRenderProgress(Math.round(ratio * 100));
          setRenderTimeLabel(`${formatDuration(curr)} / ${formatDuration(total)}`);
        },
        abortSignal: controller.signal,
      });

      setRenderedVideo(video);
      pushTakeEntry(video, "Instant WebGL", liveSession.scriptText, liveSession.audioBase64);
      downloadVideoBlob(
        video.blob,
        `elevenvoice-talking-avatar-${Date.now()}`,
        video.extension
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not export video file.");
      }
    } finally {
      setPhase("idle");
      abortControllerRef.current = null;
    }
  };

  const toggleLivePlayback = () => {
    const audio = sessionAudioRef.current;
    if (!audio || !liveSession) return;
    if (isPlayingLive) {
      audio.pause();
      setIsPlayingLive(false);
    } else {
      if (audio.currentTime >= liveSession.durationSec - 0.05) {
        audio.currentTime = 0;
        setLiveTimeSec(0);
      }
      audio
        .play()
        .then(() => setIsPlayingLive(true))
        .catch(() => setIsPlayingLive(false));
    }
  };

  const aspectBoxClass =
    aspectRatio === "9:16"
      ? "aspect-[9/16] w-[min(100%,29dvh)] lg:w-[min(100%,34vh)]"
      : aspectRatio === "16:9"
        ? "aspect-video w-full max-w-2xl"
        : "aspect-square w-[min(100%,44dvh)] lg:w-[min(100%,56vh)]";

  const isBusy = phase !== "idle";
  const showRenderedPlayer = Boolean(renderedVideo && !isBusy);
  const showIdlePhotoPreview = Boolean(
    engineMode !== "webgl" && !isBusy && !renderedVideo
  );

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-white">
      {/* Hidden synced audio driver for instant zero-lag talking playback */}
      <audio
        ref={sessionAudioRef}
        src={liveSession?.audioUrl || undefined}
        onTimeUpdate={(e) => setLiveTimeSec(e.currentTarget.currentTime)}
        onEnded={() => setIsPlayingLive(false)}
      />

      {/* Mobile-only Studio / Video Switcher */}
      <div className="lg:hidden px-4 py-2.5 border-b border-neutral-200 bg-white shrink-0">
        <div className="grid grid-cols-2 p-1 bg-neutral-100 rounded-lg">
          <button
            type="button"
            onClick={() => setMobileView("setup")}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mobileView === "setup"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            Setup Avatar
          </button>
          <button
            type="button"
            onClick={() => setMobileView("preview")}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              mobileView === "preview"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            {liveSession ? "Talking Video" : "Preview"}
          </button>
        </div>
      </div>

      {/* Left/Center Stage: Live Talking Avatar Canvas */}
      <div
        className={`${
          mobileView === "preview" ? "flex flex-1" : "hidden lg:flex lg:flex-1"
        } flex-col min-h-0 min-w-0 bg-neutral-50/50 overflow-y-auto`}
      >
        <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8 gap-4">
          {/* Top Stage Controls: Aspect Ratio, Engine Mode & Mouth Alignment */}
          <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              {(["1:1", "9:16", "16:9"] as VideoAspectRatio[]).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setAspectRatio(ratio);
                    setRenderedVideo((prev) => {
                      if (prev?.url) URL.revokeObjectURL(prev.url);
                      return null;
                    });
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    aspectRatio === ratio
                      ? "bg-white text-neutral-950 shadow-xs"
                      : "text-neutral-600 hover:text-neutral-950"
                  }`}
                >
                  {ratio === "1:1" ? "1:1 Square" : ratio === "9:16" ? "9:16 Reel" : "16:9 Wide"}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
                <button
                  type="button"
                  disabled={isBusy || !neuralSupported}
                  title={neuralUnsupportedReason || "Photorealistic Ditto neural synthesis"}
                  onClick={() => {
                    setError(null);
                    setEngineMode("neural");
                    setIsCalibrating(false);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                    engineMode === "neural"
                      ? "bg-white text-neutral-950 shadow-xs"
                      : "text-neutral-600 hover:text-neutral-950"
                  }`}
                >
                  Neural AI HD
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setError(null);
                    setEngineMode("webgl");
                    setRenderedVideo(null);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    engineMode === "webgl"
                      ? "bg-white text-neutral-950 shadow-xs"
                      : "text-neutral-600 hover:text-neutral-950"
                  }`}
                >
                  Instant WebGL
                </button>
                {cloudConfigured && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setError(null);
                      setEngineMode("cloud");
                      setIsCalibrating(false);
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      engineMode === "cloud"
                        ? "bg-white text-neutral-950 shadow-xs"
                        : "text-neutral-600 hover:text-neutral-950"
                    }`}
                  >
                    Cloud Studio HD
                  </button>
                )}
              </div>

              {engineMode === "webgl" && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setIsCalibrating((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    isCalibrating
                      ? "bg-neutral-950 text-white border-neutral-950"
                      : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50"
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>{isCalibrating ? "Done aligning" : "Align mouth"}</span>
                </button>
              )}
            </div>
          </div>

          {!neuralSupported && neuralUnsupportedReason && (
            <p className="text-[11px] text-neutral-500 text-center max-w-xl">
              Using Instant WebGL mode: {neuralUnsupportedReason}
            </p>
          )}

          {/* Primary Canvas / Video Stage */}
          <div
            onClick={handleCanvasCalibrationClick}
            className={`relative ${aspectBoxClass} rounded-xl overflow-hidden border border-neutral-200 bg-neutral-950 shadow-sm flex items-center justify-center ${
              isCalibrating && engineMode === "webgl" ? "cursor-crosshair" : ""
            }`}
          >
            <canvas
              ref={previewCanvasRef}
              className={
                showRenderedPlayer || showIdlePhotoPreview
                  ? "hidden"
                  : "w-full h-full object-contain block"
              }
            />

            {showIdlePhotoPreview && (
              <>
                <img
                  src={activePhotoSrc}
                  alt="Selected avatar portrait"
                  className="w-full h-full object-cover object-[50%_24%] block"
                />
                {showCaptions && script.trim() && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-5 pt-8 pb-4 text-center">
                    <p className="text-sm sm:text-base font-semibold text-white drop-shadow line-clamp-2">
                      {script.trim().slice(0, 72)}
                    </p>
                  </div>
                )}
              </>
            )}

            {showRenderedPlayer && renderedVideo && (
              <video
                key={renderedVideo.url}
                src={renderedVideo.url}
                controls
                autoPlay
                playsInline
                className="w-full h-full object-contain block bg-neutral-950"
              />
            )}

            {engineMode === "webgl" && isAnalyzingFace && !isBusy && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/35 pointer-events-none">
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/75 text-white text-xs font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Mapping facial rig...</span>
                </div>
              </div>
            )}

            {/* Interactive Mouth Calibration Reticle (WebGL fallback mode) */}
            {engineMode === "webgl" && isCalibrating && !isBusy && (
              <>
                <div
                  className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 w-10 h-6 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)] bg-white/15"
                  style={{
                    left: `${calibration.mouthX * 100}%`,
                    top: `${calibration.mouthY * 100}%`,
                  }}
                />
                <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-black/75 text-white text-xs whitespace-nowrap pointer-events-none">
                  Tap directly on the mouth to align lip-sync
                </div>
              </>
            )}

            {/* Center Play Overlay when WebGL session is ready and paused */}
            {engineMode === "webgl" &&
              liveSession &&
              !renderedVideo &&
              !isPlayingLive &&
              !isBusy &&
              !isCalibrating && (
                <button
                  type="button"
                  onClick={toggleLivePlayback}
                  className="absolute inset-0 flex items-center justify-center bg-black/20 hover:bg-black/30 transition-colors cursor-pointer"
                  aria-label="Play talking avatar"
                >
                  <span className="w-14 h-14 rounded-full bg-white text-neutral-950 shadow-lg flex items-center justify-center">
                    <Play className="w-6 h-6 fill-current ml-0.5" />
                  </span>
                </button>
              )}

            {/* Rendering / Synthesizing Progress Overlay */}
            {isBusy && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent p-4 text-white">
                <div className="flex items-center justify-between gap-3 text-xs mb-2">
                  <span className="font-medium truncate">
                    {phase === "synthesizing"
                      ? ttsEngineStatus.state === "loading" && ttsEngineStatus.message
                        ? ttsEngineStatus.message
                        : `Synthesizing ${selectedVoice.name} voiceover...`
                      : renderStatusText || `Rendering video (${renderTimeLabel})`}
                  </span>
                  {(phase === "rendering" ||
                    (phase === "synthesizing" && ttsEngineStatus.state === "loading")) && (
                    <span className="font-mono tabular-nums font-semibold shrink-0">
                      {phase === "rendering" ? renderProgress : ttsEngineStatus.progress}%
                    </span>
                  )}
                </div>
                <div className="h-1.5 w-full bg-white/25 rounded-full overflow-hidden">
                  <div
                    className={`h-full bg-white transition-all duration-150 ${
                      phase === "synthesizing" && ttsEngineStatus.state !== "loading"
                        ? "animate-pulse w-1/2"
                        : ""
                    }`}
                    style={
                      phase === "rendering"
                        ? { width: `${Math.max(4, renderProgress)}%` }
                        : ttsEngineStatus.state === "loading"
                          ? { width: `${Math.max(5, ttsEngineStatus.progress)}%` }
                          : undefined
                    }
                  />
                </div>
              </div>
            )}
          </div>

          {/* Mouth Scale Fine-Tuner when calibrating in WebGL mode */}
          {engineMode === "webgl" && isCalibrating && (
            <div className="w-full max-w-sm bg-white border border-neutral-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-neutral-900">Mouth width</span>
                <span className="font-mono tabular-nums text-neutral-500">
                  {Math.round(calibration.mouthScale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.65}
                max={1.45}
                step={0.05}
                value={calibration.mouthScale}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCalibration((prev) => ({
                    ...prev,
                    mouthScale: val,
                  }));
                  setRigRevision((v) => v + 1);
                }}
                className="studio-slider"
              />
              {useManualOverride && (
                <button
                  type="button"
                  onClick={() => {
                    setUseManualOverride(false);
                    setRigRevision((v) => v + 1);
                  }}
                  className="text-xs font-medium text-neutral-700 hover:text-neutral-950 underline cursor-pointer"
                >
                  Reset to automatic AI face tracking
                </button>
              )}
            </div>
          )}

          {/* Action Bar: Rendered MP4 player actions OR WebGL live scrubbing transport */}
          {showRenderedPlayer && renderedVideo ? (
            <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-xs text-neutral-500 font-mono tabular-nums">
                <span>{renderedVideo.extension.toUpperCase()}</span>
                <span aria-hidden="true">·</span>
                <span>{formatDuration(renderedVideo.durationSec)}</span>
                <span aria-hidden="true">·</span>
                <span>{aspectRatio}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setMobileView("setup")}
                  className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Edit setup</span>
                </button>

                <button
                  type="button"
                  onClick={handleGenerateVideo}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Re-render</span>
                </button>

                {liveSession?.audioBase64 && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadAudioBase64(
                        liveSession.audioBase64!,
                        `elevenvoice-avatar-audio-${Date.now()}.wav`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-800 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>WAV Audio</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    downloadVideoBlob(
                      renderedVideo.blob,
                      `elevenvoice-talking-avatar-${Date.now()}`,
                      renderedVideo.extension
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download {renderedVideo.extension.toUpperCase()}</span>
                </button>
              </div>
            </div>
          ) : liveSession && engineMode === "webgl" ? (
            <div className="w-full max-w-2xl space-y-3">
              {/* Scrubbing Transport Bar */}
              <div className="flex items-center gap-3 px-3.5 py-2.5 bg-white border border-neutral-200 rounded-xl">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={toggleLivePlayback}
                  className="w-9 h-9 rounded-full bg-neutral-950 text-white flex items-center justify-center hover:bg-neutral-800 disabled:bg-neutral-300 transition-colors cursor-pointer shrink-0"
                  aria-label={isPlayingLive ? "Pause" : "Play"}
                >
                  {isPlayingLive ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>

                <span className="text-xs font-mono tabular-nums text-neutral-600 w-10 text-right shrink-0">
                  {formatDuration(liveTimeSec)}
                </span>

                <input
                  type="range"
                  min={0}
                  max={liveSession.durationSec || 1}
                  step={0.03}
                  value={Math.min(liveTimeSec, liveSession.durationSec)}
                  disabled={isBusy}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setLiveTimeSec(next);
                    if (sessionAudioRef.current) {
                      sessionAudioRef.current.currentTime = next;
                    }
                  }}
                  aria-label="Talking video timeline"
                  className="studio-slider flex-1"
                />

                <span className="text-xs font-mono tabular-nums text-neutral-500 w-10 shrink-0">
                  {formatDuration(liveSession.durationSec)}
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setMobileView("setup")}
                  className="lg:hidden inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Edit setup</span>
                </button>

                <div className="flex flex-wrap items-center gap-2 ml-auto">
                  {isBusy && phase === "rendering" && (
                    <button
                      type="button"
                      onClick={handleCancelRender}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Cancel export</span>
                    </button>
                  )}

                  {liveSession.audioBase64 && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        downloadAudioBase64(
                          liveSession.audioBase64!,
                          `elevenvoice-avatar-audio-${Date.now()}.wav`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-neutral-800 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>WAV Audio</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleExportAndDownloadVideo}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {phase === "rendering" ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Exporting ({renderProgress}%)...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Video</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          ) : isBusy ? (
            <button
              type="button"
              onClick={handleCancelRender}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Cancel</span>
            </button>
          ) : (
            <p className="text-xs text-neutral-500 text-center max-w-md">
              {engineMode === "neural"
                ? "Neural AI HD synthesizes speech-synced head nods, upper-body breathing, eye blinks, and teeth movement directly in your browser."
                : engineMode === "cloud"
                  ? "Cloud Studio HD renders photorealistic talking presenter videos using Open-Generative-AI cloud models."
                  : "Upload any portrait photo or video frame, paste your script, pick a voice, and preview live lip-sync."}
            </p>
          )}

          {/* Session Takes Gallery */}
          {videoTakes.length > 0 && !isBusy && (
            <div className="w-full max-w-2xl pt-2 border-t border-neutral-200/80 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-neutral-800">
                  Recent takes ({videoTakes.length})
                </span>
                <span className="text-neutral-400">Click any take to preview or export</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {videoTakes.map((take) => {
                  const isActive = renderedVideo?.url === take.video.url;
                  return (
                    <button
                      key={take.id}
                      type="button"
                      onClick={() => setRenderedVideo(take.video)}
                      className={`flex items-center justify-between gap-2.5 px-3 py-2 text-left rounded-lg border transition-colors cursor-pointer ${
                        isActive
                          ? "bg-white border-neutral-950"
                          : "bg-white/80 border-neutral-200 hover:border-neutral-300"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-neutral-900 truncate">
                          {take.title}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          {take.engineLabel} · {take.styleLabel} ·{" "}
                          <span className="font-mono tabular-nums">
                            {formatDuration(take.video.durationSec)}
                          </span>
                        </p>
                      </div>
                      <Film className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div className="lg:hidden w-full max-w-md px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 space-y-2">
              <p>{error}</p>
              <div className="flex flex-wrap items-center gap-3">
                {engineMode === "neural" && (
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setEngineMode("webgl");
                    }}
                    className="font-semibold underline text-red-800 hover:text-red-950 cursor-pointer"
                  >
                    Switch to Instant WebGL mode
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileView("setup")}
                  className="font-semibold underline text-neutral-800 hover:text-neutral-950 cursor-pointer"
                >
                  Back to setup
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Control Drawer: Photo + Script + Audio + Generate */}
      <aside
        className={`${
          mobileView === "setup" ? "flex flex-1" : "hidden lg:flex"
        } w-full lg:w-[400px] xl:w-[420px] lg:flex-initial shrink-0 lg:border-l border-neutral-200 bg-white flex-col min-h-0 overflow-hidden`}
      >
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* 1. Avatar Photo Picker */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-neutral-900">1. Avatar photo or clip</label>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={(e) => handlePhotoUpload(e.target.files?.[0])}
              />
              <div className="flex items-center gap-3">
                {onOpenAvatarMaker && (
                  <button
                    type="button"
                    onClick={onOpenAvatarMaker}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-600 hover:text-neutral-950 cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Studio Maker</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 hover:text-neutral-950 cursor-pointer whitespace-nowrap"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Upload</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {STUDIO_AVATAR_PRESETS.map((preset) => {
                const isSelected = !customPhotoUrl && selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (customPhotoUrl && customPhotoUrl.startsWith("blob:")) {
                        URL.revokeObjectURL(customPhotoUrl);
                      }
                      setCustomPhotoUrl(null);
                      setCustomVideoBlob(null);
                      setCustomPhotoName("");
                      setSelectedPresetId(preset.id);
                      setUseManualOverride(false);
                      setCalibration(preset.calibration);
                      setRenderedVideo(null);
                    }}
                    className={`group relative rounded-lg overflow-hidden border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "border-neutral-950 ring-2 ring-neutral-950/15"
                        : "border-neutral-200 hover:border-neutral-300"
                    }`}
                  >
                    <img
                      src={preset.src}
                      alt={preset.label}
                      className="w-full aspect-square object-cover object-top"
                    />
                    <div className="px-1 py-0.5 bg-white">
                      <p className="text-[10px] font-semibold text-neutral-900 truncate">
                        {preset.label}
                      </p>
                    </div>
                  </button>
                );
              })}

              {/* Custom Upload Tile */}
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className={`relative rounded-lg overflow-hidden border flex flex-col items-center justify-center transition-colors cursor-pointer ${
                  customPhotoUrl
                    ? "border-neutral-950 ring-2 ring-neutral-950/15 bg-white"
                    : "border-dashed border-neutral-300 bg-neutral-50 hover:bg-neutral-100"
                }`}
              >
                {customPhotoUrl ? (
                  <>
                    <img
                      src={customPhotoUrl}
                      alt={customPhotoName || "Uploaded avatar"}
                      className="w-full aspect-square object-cover object-top"
                    />
                    <div className="w-full px-1 py-0.5 bg-white">
                      <p className="text-[10px] font-semibold text-neutral-900 truncate">Custom</p>
                    </div>
                  </>
                ) : (
                  <div className="p-1.5 flex flex-col items-center gap-0.5 text-center">
                    <Upload className="w-3.5 h-3.5 text-neutral-500" />
                    <span className="text-[10px] font-medium text-neutral-600">Yours</span>
                  </div>
                )}
              </button>
            </div>
          </div>

          {/* 2. Script Paste */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="avatar-script" className="text-xs font-semibold text-neutral-900">
                2. Paste script
              </label>
              <div className="flex items-center gap-1.5">
                {AVATAR_SCRIPT_IDEAS.map((idea) => (
                  <button
                    key={idea.label}
                    type="button"
                    onClick={() => setScript(idea.text)}
                    className="px-2 py-0.5 text-[11px] font-medium text-neutral-600 hover:text-neutral-950 bg-neutral-100 hover:bg-neutral-200/70 rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {idea.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="avatar-script"
              rows={4}
              value={script}
              onChange={(e) => setScript(e.target.value.slice(0, 1500))}
              placeholder="Paste your script in English, Hindi, or Hinglish..."
              className="w-full px-3.5 py-2.5 text-sm leading-relaxed bg-white border border-neutral-200 rounded-xl focus:outline-none focus:border-neutral-950 resize-none"
            />
            <div className="flex items-center justify-between text-[11px] text-neutral-400">
              <span>Supports captions &amp; expressive cues</span>
              <span className="font-mono tabular-nums">{script.length} / 1,500</span>
            </div>
          </div>

          {/* 3. Audio / Voice Select */}
          <div className="space-y-3">
            <label className="text-xs font-semibold text-neutral-900 block">
              3. Select audio / voice
            </label>

            <div className="grid grid-cols-2 p-1 bg-neutral-100 rounded-lg">
              <button
                type="button"
                onClick={() => setAudioSourceMode("voice")}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  audioSourceMode === "voice"
                    ? "bg-white text-neutral-950 shadow-xs"
                    : "text-neutral-600 hover:text-neutral-950"
                }`}
              >
                AI Voice
              </button>
              <button
                type="button"
                onClick={() => setAudioSourceMode("audio")}
                className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  audioSourceMode === "audio"
                    ? "bg-white text-neutral-950 shadow-xs"
                    : "text-neutral-600 hover:text-neutral-950"
                }`}
              >
                Audio / Clip
              </button>
            </div>

            {audioSourceMode === "voice" ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenVoicePicker}
                    className="flex-1 flex items-center justify-between gap-2.5 p-2.5 bg-white border border-neutral-200 hover:border-neutral-400 rounded-xl transition-colors text-left cursor-pointer min-w-0"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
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

                  <button
                    type="button"
                    onClick={() => onPreviewVoice(selectedVoice)}
                    disabled={loadingPreviewVoiceId === selectedVoice.id}
                    className="p-3 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-xl text-neutral-700 cursor-pointer shrink-0"
                    aria-label="Preview voice"
                    title="Preview voice"
                  >
                    {loadingPreviewVoiceId === selectedVoice.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {savedAudioClips.length > 0 && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="avatar-saved-clip"
                      className="text-[11px] font-medium text-neutral-600"
                    >
                      Use generated audio from History
                    </label>
                    <select
                      id="avatar-saved-clip"
                      value={selectedHistoryId}
                      onChange={(e) => {
                        setSelectedHistoryId(e.target.value);
                        if (e.target.value) {
                          setUploadedAudioBlob(null);
                          setUploadedAudioName("");
                          if (uploadedAudioUrl) {
                            URL.revokeObjectURL(uploadedAudioUrl);
                            setUploadedAudioUrl(null);
                          }
                        }
                      }}
                      className="w-full px-3 py-2 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
                    >
                      <option value="">-- Pick saved clip ({savedAudioClips.length}) --</option>
                      {savedAudioClips.map((clip) => (
                        <option key={clip.id} value={clip.id}>
                          {clip.voiceName} ({formatDuration(clip.durationSec)}) ·{" "}
                          {clip.text.slice(0, 36)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={(e) => handleAudioUpload(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-800 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload audio</span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleRecordAudio}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      isRecordingAudio
                        ? "bg-red-600 text-white"
                        : "bg-neutral-100 text-neutral-900 hover:bg-neutral-200"
                    }`}
                  >
                    {isRecordingAudio ? (
                      <>
                        <Square className="w-3 h-3 fill-current" />
                        <span>Stop ({formatDuration(recordSeconds)})</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-3.5 h-3.5" />
                        <span>Record audio</span>
                      </>
                    )}
                  </button>
                </div>

                {uploadedAudioUrl && (
                  <div className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-lg space-y-1.5">
                    <p className="text-[11px] font-medium text-neutral-700 truncate">
                      {uploadedAudioName}
                    </p>
                    <audio controls src={uploadedAudioUrl} className="w-full h-8" />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 4. Motion, Expression & Studio Style Options */}
          <div className="pt-2 border-t border-neutral-200/80 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900">
              <SlidersHorizontal className="w-3.5 h-3.5 text-neutral-500" />
              <span>Performance &amp; Captions</span>
            </div>

            {engineMode === "cloud" && cloudConfigured && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="cloud-lipsync-model" className="text-xs text-neutral-700">
                    Cloud model
                  </label>
                  <select
                    id="cloud-lipsync-model"
                    value={cloudModelId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setCloudModelId(nextId);
                      const m = CLOUD_LIPSYNC_MODELS.find((item) => item.id === nextId);
                      if (m) setCloudResolution(m.defaultResolution);
                    }}
                    className="px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
                  >
                    {CLOUD_LIPSYNC_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="cloud-resolution" className="text-xs text-neutral-700">
                    Resolution
                  </label>
                  <select
                    id="cloud-resolution"
                    value={cloudResolution}
                    onChange={(e) => setCloudResolution(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
                  >
                    {(
                      CLOUD_LIPSYNC_MODELS.find((m) => m.id === cloudModelId)?.resolutions || [
                        "480p",
                        "720p",
                      ]
                    ).map((res) => (
                      <option key={res} value={res}>
                        {res}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3">
              <label htmlFor="avatar-performance" className="text-xs text-neutral-700">
                Delivery style
              </label>
              <select
                id="avatar-performance"
                value={performanceStyle}
                onChange={(e) => setPerformanceStyle(e.target.value as AvatarPerformanceStyle)}
                className="px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              >
                <option value="conversational">Conversational</option>
                <option value="presenter">Keynote Presenter</option>
                <option value="podcast">Podcast Host</option>
                <option value="calm">Calm Narrator</option>
              </select>
            </div>

            {engineMode === "neural" && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="avatar-emotion" className="text-xs text-neutral-700">
                    Facial expression
                  </label>
                  <select
                    id="avatar-emotion"
                    value={emotion}
                    onChange={(e) => setEmotion(e.target.value as AmpixaEmotion)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
                  >
                    <option value="happy">Warm Smile</option>
                    <option value="neutral">Natural</option>
                    <option value="surprise">Expressive</option>
                    <option value="contempt">Calm Serious</option>
                  </select>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="avatar-grade" className="text-xs text-neutral-700">
                    Studio tone
                  </label>
                  <select
                    id="avatar-grade"
                    value={visualGrade}
                    onChange={(e) => setVisualGrade(e.target.value as StudioVisualGrade)}
                    className="px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
                  >
                    <option value="natural">Natural Studio</option>
                    <option value="warm">Warm Daylight</option>
                    <option value="cinema">Editorial Contrast</option>
                  </select>
                </div>
              </>
            )}

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs text-neutral-700">Upper-body breathing &amp; sway</span>
              <input
                type="checkbox"
                checked={enableHeadMotion}
                onChange={(e) => setEnableHeadMotion(e.target.checked)}
                className="h-4 w-4 accent-neutral-950 rounded cursor-pointer"
              />
            </label>

            {engineMode === "neural" && enableHeadMotion && (
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-xs text-neutral-700">Speech-sync nods &amp; glances</span>
                <input
                  type="checkbox"
                  checked={enableGestures}
                  onChange={(e) => setEnableGestures(e.target.checked)}
                  className="h-4 w-4 accent-neutral-950 rounded cursor-pointer"
                />
              </label>
            )}

            {engineMode === "webgl" && (
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-xs text-neutral-700">Auto eye blinks</span>
                <input
                  type="checkbox"
                  checked={enableBlinks}
                  onChange={(e) => setEnableBlinks(e.target.checked)}
                  className="h-4 w-4 accent-neutral-950 rounded cursor-pointer"
                />
              </label>
            )}

            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-xs text-neutral-700">Burn-in live subtitles</span>
              <input
                type="checkbox"
                checked={showCaptions}
                onChange={(e) => setShowCaptions(e.target.checked)}
                className="h-4 w-4 accent-neutral-950 rounded cursor-pointer"
              />
            </label>
          </div>

          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 space-y-2">
              <p>{error}</p>
              {engineMode === "neural" && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setEngineMode("webgl");
                  }}
                  className="font-semibold underline text-red-800 hover:text-red-950 cursor-pointer"
                >
                  Switch to Instant WebGL mode
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sticky Primary Action Footer */}
        <div className="shrink-0 p-4 sm:p-5 border-t border-neutral-200 bg-white space-y-2">
          <button
            type="button"
            onClick={handleGenerateVideo}
            disabled={isBusy}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 disabled:bg-neutral-300 disabled:cursor-not-allowed rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {phase === "synthesizing"
                    ? "Synthesizing speech..."
                    : `Generating video (${renderProgress}%)`}
                </span>
              </>
            ) : (
              <>
                <Film className="w-4 h-4" />
                <span>Generate talking video</span>
              </>
            )}
          </button>
        </div>
      </aside>
    </div>
  );
};
