import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  ImagePlus,
  Loader2,
  RotateCcw,
  Sparkles,
  Upload,
  Video,
  Wand2,
} from "lucide-react";
import { STUDIO_AVATAR_PRESETS, StudioAvatarPreset } from "../data/avatars";
import {
  AvatarFramePreset,
  composeStudioAvatar,
  STUDIO_BACKDROPS,
  StudioBackdropId,
  StudioLightingTone,
} from "../lib/avatarStudioCompositor";
import { AvatarPerformanceStyle, AmpixaEmotion } from "../lib/ampixaEngine";

export interface CustomSavedAvatar {
  id: string;
  label: string;
  role: string;
  dataUrl: string;
  createdAt: number;
}

interface AvatarMakerViewProps {
  onSendToTalkingAvatar: (payload: {
    avatarUrl: string;
    avatarName: string;
    script?: string;
    recommendedStyle?: AvatarPerformanceStyle;
    recommendedExpression?: AmpixaEmotion;
  }) => void;
}

const LIGHTING_OPTIONS: Array<{ id: StudioLightingTone; label: string }> = [
  { id: "natural", label: "Natural Key" },
  { id: "warm_golden", label: "Warm Golden" },
  { id: "cool_tech", label: "Cool Tech" },
  { id: "dramatic_rim", label: "Cinema Rim" },
];

const SCRIPT_TOPICS = [
  "AI productivity app launch in Hinglish",
  "Podcast intro on creator freedom",
  "Short product promo with clear CTA",
  "Daily mindset tip in simple Hindi-English",
];

function buildLocalFallbackScript(topic: string, language: string, persona: string): {
  script: string;
  recommendedStyle: AvatarPerformanceStyle;
  recommendedExpression: AmpixaEmotion;
} {
  const cleanTopic = topic.trim() || "your creator brand";
  if (language === "Hindi") {
    return {
      script: `Namaste! Main hoon ${persona}. Aaj hum baat karenge ${cleanTopic} ke baare mein. <breath> Sirf ek minute mein dekhiye yeh kaise aapke kaam ko aasaan aur tez banata hai.`,
      recommendedStyle: "presenter",
      recommendedExpression: "happy",
    };
  }
  if (language === "English") {
    return {
      script: `Hey everyone, welcome back to the studio. <breath> Today we are breaking down ${cleanTopic} and how you can start using it right away without any complex setup.`,
      recommendedStyle: "conversational",
      recommendedExpression: "happy",
    };
  }
  return {
    script: `Hey doston! Aaj hum explore karne wale hain ${cleanTopic}. <breath> Yeh bilkul simple aur fast hai, toh chaliye bina time waste kiye seedha start karte hain!`,
    recommendedStyle: "podcast",
    recommendedExpression: "happy",
  };
}

export const AvatarMakerView: React.FC<AvatarMakerViewProps> = ({
  onSendToTalkingAvatar,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [selectedPreset, setSelectedPreset] = useState<StudioAvatarPreset>(
    STUDIO_AVATAR_PRESETS[0]
  );
  const [uploadedSrc, setUploadedSrc] = useState<string | null>(null);
  const [uploadedName, setUploadedName] = useState<string>("");
  const [savedAvatars, setSavedAvatars] = useState<CustomSavedAvatar[]>([]);

  // Studio look controls
  const [aspect, setAspect] = useState<AvatarFramePreset>("1:1");
  const [backdrop, setBackdrop] = useState<StudioBackdropId>("original");
  const [lighting, setLighting] = useState<StudioLightingTone>("natural");
  const [backgroundBlurPx, setBackgroundBlurPx] = useState<number>(6);
  const [rimLightStrength, setRimLightStrength] = useState<number>(0.45);
  const [zoomScale, setZoomScale] = useState<number>(1.0);
  const [offsetY, setOffsetY] = useState<number>(0);

  // Composited output state
  const [composedUrl, setComposedUrl] = useState<string>(STUDIO_AVATAR_PRESETS[0].src);
  const [isCompositing, setIsCompositing] = useState<boolean>(false);
  const [hasAiMask, setHasAiMask] = useState<boolean>(false);
  const [mobileView, setMobileView] = useState<"studio" | "preview">("studio");
  const [savedToast, setSavedToast] = useState<boolean>(false);

  // AI Script Director state
  const [topic, setTopic] = useState<string>("Launch of our new AI creator tool");
  const [scriptLang, setScriptLang] = useState<"Hinglish" | "English" | "Hindi">("Hinglish");
  const [scriptDraft, setScriptDraft] = useState<string>(
    "Namaste doston! Aaj hum dekhenge ki kaise sirf ek photo aur script se aap apna realistic talking AI avatar bana sakte hain."
  );
  const [recommendedStyle, setRecommendedStyle] =
    useState<AvatarPerformanceStyle>("conversational");
  const [recommendedExpression, setRecommendedExpression] =
    useState<AmpixaEmotion>("happy");
  const [isWritingScript, setIsWritingScript] = useState<boolean>(false);
  const [directorError, setDirectorError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadedUrlCleanupRef = useRef<string | null>(null);
  uploadedUrlCleanupRef.current = uploadedSrc;

  useEffect(() => {
    return () => {
      if (uploadedUrlCleanupRef.current) {
        URL.revokeObjectURL(uploadedUrlCleanupRef.current);
      }
    };
  }, []);

  const activeBaseSrc = uploadedSrc || selectedPreset.src;
  const activeAvatarName = uploadedSrc
    ? uploadedName.replace(/\.[^/.]+$/, "") || "Custom Avatar"
    : selectedPreset.label;

  const filteredPresets = useMemo(() => {
    if (categoryFilter === "All") return STUDIO_AVATAR_PRESETS;
    return STUDIO_AVATAR_PRESETS.filter((p) => p.category === categoryFilter);
  }, [categoryFilter]);

  // Run MediaPipe AI segmentation + studio backdrop & relighting whenever controls update
  useEffect(() => {
    let cancelled = false;
    const isDefaultUntouched =
      !uploadedSrc &&
      backdrop === "original" &&
      lighting === "natural" &&
      backgroundBlurPx === 0 &&
      zoomScale === 1 &&
      offsetY === 0 &&
      aspect === "1:1";

    if (isDefaultUntouched) {
      setComposedUrl(activeBaseSrc);
      setIsCompositing(false);
      return;
    }

    setIsCompositing(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await composeStudioAvatar({
          imageSrc: activeBaseSrc,
          backdrop,
          lighting,
          backgroundBlurPx,
          zoomScale,
          offsetY,
          aspect,
          rimLightStrength,
        });
        if (cancelled) return;
        setComposedUrl(res.dataUrl);
        setHasAiMask(res.hasAiMask);
      } catch {
        if (!cancelled) {
          setComposedUrl(activeBaseSrc);
        }
      } finally {
        if (!cancelled) {
          setIsCompositing(false);
        }
      }
    }, 60);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeBaseSrc,
    uploadedSrc,
    backdrop,
    lighting,
    backgroundBlurPx,
    zoomScale,
    offsetY,
    aspect,
    rimLightStrength,
  ]);

  const handleUploadPortrait = (file?: File) => {
    if (!file || !file.type.startsWith("image/")) {
      return;
    }
    if (uploadedSrc) {
      URL.revokeObjectURL(uploadedSrc);
    }
    const url = URL.createObjectURL(file);
    setUploadedSrc(url);
    setUploadedName(file.name);
    // Automatically spotlight subject nicely when uploading a raw photo
    if (backdrop === "original" && backgroundBlurPx < 4) {
      setBackgroundBlurPx(8);
    }
    setMobileView("preview");
  };

  const handleResetLook = () => {
    setBackdrop("original");
    setLighting("natural");
    setBackgroundBlurPx(0);
    setRimLightStrength(0.45);
    setZoomScale(1.0);
    setOffsetY(0);
  };

  const handleSaveLookToGallery = () => {
    const item: CustomSavedAvatar = {
      id: `av_${Date.now()}`,
      label: `${activeAvatarName} (${STUDIO_BACKDROPS.find((b) => b.id === backdrop)?.label.split(" ")[0] || "Studio"})`,
      role: uploadedSrc ? "Custom Portrait" : selectedPreset.role,
      dataUrl: composedUrl,
      createdAt: Date.now(),
    };
    setSavedAvatars((prev) => [item, ...prev].slice(0, 8));
    setSavedToast(true);
    window.setTimeout(() => setSavedToast(false), 1800);
  };

  const handleDownloadPortrait = () => {
    const a = document.createElement("a");
    a.href = composedUrl;
    a.download = `${activeAvatarName.toLowerCase().replace(/\s+/g, "-")}-studio-avatar.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleGenerateAiScript = async () => {
    setDirectorError(null);
    if (!topic.trim()) {
      setDirectorError("Enter a short topic or idea for your avatar script.");
      return;
    }
    setIsWritingScript(true);
    try {
      const res = await fetch("/api/ai/director", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topic.trim(),
          language: scriptLang,
          persona: `${activeAvatarName} (${uploadedSrc ? "Digital Creator" : selectedPreset.role})`,
          tone: lighting === "dramatic_rim" ? "Bold Editorial" : "Warm Conversational",
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          fallback?: boolean;
          script?: string;
          recommendedStyle?: AvatarPerformanceStyle;
          recommendedExpression?: AmpixaEmotion;
        };
        if (!data.fallback && data.script) {
          setScriptDraft(data.script);
          if (data.recommendedStyle) setRecommendedStyle(data.recommendedStyle);
          if (data.recommendedExpression) setRecommendedExpression(data.recommendedExpression);
          return;
        }
      }

      const fallback = buildLocalFallbackScript(topic, scriptLang, activeAvatarName);
      setScriptDraft(fallback.script);
      setRecommendedStyle(fallback.recommendedStyle);
      setRecommendedExpression(fallback.recommendedExpression);
    } catch {
      const fallback = buildLocalFallbackScript(topic, scriptLang, activeAvatarName);
      setScriptDraft(fallback.script);
      setRecommendedStyle(fallback.recommendedStyle);
      setRecommendedExpression(fallback.recommendedExpression);
    } finally {
      setIsWritingScript(false);
    }
  };

  const previewFrameClass =
    aspect === "3:4"
      ? "aspect-[3/4] w-[min(100%,340px)] lg:w-[min(100%,410px)]"
      : aspect === "16:9"
        ? "aspect-video w-full max-w-2xl"
        : "aspect-square w-[min(100%,420px)] lg:w-[min(100%,490px)]";

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden bg-white">
      {/* Mobile View Switcher */}
      <div className="lg:hidden px-4 py-2.5 border-b border-neutral-200 bg-white shrink-0">
        <div className="grid grid-cols-2 p-1 bg-neutral-100 rounded-lg">
          <button
            type="button"
            onClick={() => setMobileView("studio")}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              mobileView === "studio"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            Avatar Controls
          </button>
          <button
            type="button"
            onClick={() => setMobileView("preview")}
            className={`py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              mobileView === "preview"
                ? "bg-white text-neutral-950 shadow-xs"
                : "text-neutral-600 hover:text-neutral-950"
            }`}
          >
            Studio Preview
          </button>
        </div>
      </div>

      {/* Left/Center Canvas Stage */}
      <div
        className={`${
          mobileView === "preview" ? "flex flex-1" : "hidden lg:flex lg:flex-1"
        } flex-col min-h-0 min-w-0 bg-neutral-50/50 overflow-y-auto`}
      >
        <div className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 lg:p-8 gap-4">
          {/* Top Stage Bar */}
          <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              {(["1:1", "3:4", "16:9"] as AvatarFramePreset[]).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAspect(preset)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    aspect === preset
                      ? "bg-white text-neutral-950 shadow-xs"
                      : "text-neutral-600 hover:text-neutral-950"
                  }`}
                >
                  {preset === "1:1"
                    ? "1:1 Square"
                    : preset === "3:4"
                      ? "3:4 Portrait"
                      : "16:9 Wide"}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetLook}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-700 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset studio look</span>
              </button>
            </div>
          </div>

          {/* Primary Studio Preview Card */}
          <div
            className={`relative ${previewFrameClass} rounded-xl overflow-hidden border border-neutral-200 bg-neutral-950 shadow-sm flex items-center justify-center`}
          >
            <img
              src={composedUrl}
              alt={`${activeAvatarName} studio portrait`}
              className="w-full h-full object-cover block"
            />

            {isCompositing && (
              <div className="absolute inset-0 bg-black/30 flex items-center justify-center pointer-events-none">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-black/80 text-white text-xs font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Applying AI studio backdrop &amp; lighting...</span>
                </div>
              </div>
            )}
          </div>

          {/* Stage Action Bar */}
          <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-2.5">
            <div className="text-xs text-neutral-500">
              <span className="font-semibold text-neutral-900">{activeAvatarName}</span>
              <span aria-hidden="true"> · </span>
              <span>{STUDIO_BACKDROPS.find((b) => b.id === backdrop)?.label}</span>
              {hasAiMask && backdrop !== "original" && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span>AI person cutout active</span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={handleDownloadPortrait}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-800 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save JPG</span>
              </button>

              <button
                type="button"
                onClick={handleSaveLookToGallery}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-800 bg-white border border-neutral-200 hover:bg-neutral-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {savedToast ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Saved</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Save variant</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  onSendToTalkingAvatar({
                    avatarUrl: composedUrl,
                    avatarName: activeAvatarName,
                    script: scriptDraft.trim() || undefined,
                    recommendedStyle,
                    recommendedExpression,
                  })
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Video className="w-3.5 h-3.5" />
                <span>Animate as Talking Video</span>
              </button>
            </div>
          </div>

          {/* Saved Custom Variants Strip */}
          {savedAvatars.length > 0 && (
            <div className="w-full max-w-2xl pt-3 border-t border-neutral-200/80 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-neutral-800">
                  Saved avatar variants ({savedAvatars.length})
                </span>
                <span className="text-neutral-400">Click to send to Talking Avatar</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {savedAvatars.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      onSendToTalkingAvatar({
                        avatarUrl: item.dataUrl,
                        avatarName: item.label,
                        script: scriptDraft.trim() || undefined,
                        recommendedStyle,
                        recommendedExpression,
                      })
                    }
                    className="group rounded-xl overflow-hidden border border-neutral-200 hover:border-neutral-950 bg-white text-left transition-colors cursor-pointer"
                  >
                    <img
                      src={item.dataUrl}
                      alt={item.label}
                      className="w-full aspect-square object-cover"
                    />
                    <div className="px-2 py-1.5">
                      <p className="text-[11px] font-semibold text-neutral-900 truncate">
                        {item.label}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Studio Workbench Drawer */}
      <aside
        className={`${
          mobileView === "studio" ? "flex flex-1" : "hidden lg:flex"
        } w-full lg:w-[410px] xl:w-[440px] lg:flex-initial shrink-0 lg:border-l border-neutral-200 bg-white flex-col min-h-0 overflow-hidden`}
      >
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* 1. Persona Library + Custom Selfie Upload */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-neutral-900">
                1. Choose AI persona or upload photo
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => handleUploadPortrait(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-800 hover:text-neutral-950 cursor-pointer whitespace-nowrap"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Upload selfie</span>
              </button>
            </div>

            {/* Category Tabs */}
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
              {["All", "Creators", "Podcast", "Business", "Editorial"].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`flex-1 px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    categoryFilter === cat
                      ? "bg-white text-neutral-950 shadow-xs"
                      : "text-neutral-600 hover:text-neutral-950"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {filteredPresets.map((preset) => {
                const isSelected = !uploadedSrc && selectedPreset.id === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (uploadedSrc) {
                        URL.revokeObjectURL(uploadedSrc);
                        setUploadedSrc(null);
                      }
                      setUploadedName("");
                      setSelectedPreset(preset);
                    }}
                    className={`group rounded-xl overflow-hidden border text-left transition-colors cursor-pointer ${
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
                    <div className="px-2 py-1.5 bg-white">
                      <p className="text-[11px] font-semibold text-neutral-900 truncate">
                        {preset.label}
                      </p>
                      <p className="text-[10px] text-neutral-500 truncate">{preset.role}</p>
                    </div>
                  </button>
                );
              })}

              {/* Custom Upload Tile */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`rounded-xl overflow-hidden border flex flex-col items-center justify-center transition-colors cursor-pointer ${
                  uploadedSrc
                    ? "border-neutral-950 ring-2 ring-neutral-950/15 bg-white"
                    : "border-dashed border-neutral-300 bg-neutral-50 hover:bg-neutral-100"
                }`}
              >
                {uploadedSrc ? (
                  <>
                    <img
                      src={uploadedSrc}
                      alt={uploadedName || "Uploaded photo"}
                      className="w-full aspect-square object-cover object-top"
                    />
                    <div className="w-full px-2 py-1.5 bg-white">
                      <p className="text-[11px] font-semibold text-neutral-900 truncate">
                        Your Photo
                      </p>
                      <p className="text-[10px] text-neutral-500 truncate">AI Segmented</p>
                    </div>
                  </>
                ) : (
                  <div className="p-3 flex flex-col items-center gap-1.5 text-center">
                    <Upload className="w-4 h-4 text-neutral-500" />
                    <span className="text-[11px] font-medium text-neutral-700">
                      Upload photo
                    </span>
                  </div>
                )}
              </button>
            </div>
          </div>

          {/* 2. AI Studio Backdrop & Lighting */}
          <div className="pt-2 border-t border-neutral-200/80 space-y-3">
            <label className="text-xs font-semibold text-neutral-900 block">
              2. AI Studio backdrop &amp; relighting
            </label>

            <div className="grid grid-cols-2 gap-2">
              {STUDIO_BACKDROPS.map((item) => {
                const isSelected = backdrop === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setBackdrop(item.id)}
                    className={`flex items-center gap-2.5 p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "border-neutral-950 bg-neutral-50"
                        : "border-neutral-200 hover:border-neutral-300 bg-white"
                    }`}
                  >
                    <span
                      className="w-7 h-7 rounded-lg shrink-0 border border-black/10"
                      style={{ background: item.swatchCss }}
                    />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-neutral-900 truncate">
                        {item.label}
                      </p>
                      <p className="text-[10px] text-neutral-500 truncate">{item.subtitle}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Lighting Grade */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-neutral-600 block">
                Studio lighting tone
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {LIGHTING_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLighting(opt.id)}
                    className={`py-1.5 px-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                      lighting === opt.id
                        ? "bg-neutral-950 text-white border-neutral-950"
                        : "bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Precision Framing & Depth Sliders */}
            <div className="space-y-3 pt-1">
              {backdrop === "original" ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-neutral-700">DSLR background bokeh</span>
                    <span className="font-mono tabular-nums text-neutral-500">
                      {backgroundBlurPx}px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={22}
                    step={1}
                    value={backgroundBlurPx}
                    onChange={(e) => setBackgroundBlurPx(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-neutral-700">Edge rim highlight</span>
                    <span className="font-mono tabular-nums text-neutral-500">
                      {Math.round(rimLightStrength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={rimLightStrength}
                    onChange={(e) => setRimLightStrength(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-neutral-700">Camera zoom</span>
                    <span className="font-mono tabular-nums text-neutral-500">
                      {zoomScale.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.9}
                    max={1.35}
                    step={0.03}
                    value={zoomScale}
                    onChange={(e) => setZoomScale(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-neutral-700">Vertical crop</span>
                    <span className="font-mono tabular-nums text-neutral-500">
                      {offsetY >= 0 ? `+${Math.round(offsetY * 100)}` : Math.round(offsetY * 100)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-0.3}
                    max={0.3}
                    step={0.03}
                    value={offsetY}
                    onChange={(e) => setOffsetY(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 3. AI Script & Look Director */}
          <div className="pt-2 border-t border-neutral-200/80 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="avatar-topic" className="text-xs font-semibold text-neutral-900">
                3. AI Script Director (Hinglish / English)
              </label>
              <select
                value={scriptLang}
                onChange={(e) =>
                  setScriptLang(e.target.value as "Hinglish" | "English" | "Hindi")
                }
                aria-label="Script language"
                className="px-2 py-1 text-[11px] font-medium bg-white border border-neutral-200 rounded-md focus:outline-none focus:border-neutral-950"
              >
                <option value="Hinglish">Hinglish</option>
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SCRIPT_TOPICS.map((presetTopic) => (
                <button
                  key={presetTopic}
                  type="button"
                  onClick={() => setTopic(presetTopic)}
                  className="px-2 py-0.5 text-[11px] text-neutral-600 hover:text-neutral-950 bg-neutral-100 hover:bg-neutral-200/70 rounded transition-colors cursor-pointer"
                >
                  {presetTopic}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                id="avatar-topic"
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value.slice(0, 240))}
                placeholder="What should your avatar talk about?"
                className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-neutral-950"
              />
              <button
                type="button"
                onClick={handleGenerateAiScript}
                disabled={isWritingScript}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-950 bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isWritingScript ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5" />
                )}
                <span>Write script</span>
              </button>
            </div>

            {directorError && (
              <p className="text-[11px] text-red-600">{directorError}</p>
            )}

            <textarea
              rows={3}
              value={scriptDraft}
              onChange={(e) => setScriptDraft(e.target.value.slice(0, 1500))}
              placeholder="Generated or custom spoken script..."
              className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-neutral-200 rounded-xl focus:outline-none focus:border-neutral-950 resize-none"
            />
          </div>
        </div>

        {/* Sticky Primary Action Footer */}
        <div className="shrink-0 p-4 sm:p-5 border-t border-neutral-200 bg-white">
          <button
            type="button"
            onClick={() =>
              onSendToTalkingAvatar({
                avatarUrl: composedUrl,
                avatarName: activeAvatarName,
                script: scriptDraft.trim() || undefined,
                recommendedStyle,
                recommendedExpression,
              })
            }
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-neutral-950 hover:bg-neutral-800 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
          >
            <Video className="w-4 h-4" />
            <span>Create Talking Video with This Avatar</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
