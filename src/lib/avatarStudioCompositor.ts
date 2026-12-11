import { analyzePortraitWithAI, DetectedPortraitAnalysis } from "./mediapipeVision";

export type StudioBackdropId =
  | "original"
  | "cyclorama"
  | "podcast_neon"
  | "sunset_office"
  | "editorial_dark"
  | "emerald_studio";

export type StudioLightingTone =
  | "natural"
  | "warm_golden"
  | "cool_tech"
  | "dramatic_rim";

export type AvatarFramePreset = "1:1" | "3:4" | "16:9";

export interface StudioBackdropOption {
  id: StudioBackdropId;
  label: string;
  subtitle: string;
  swatchCss: string;
  rimRgb: [number, number, number];
}

export const STUDIO_BACKDROPS: StudioBackdropOption[] = [
  {
    id: "original",
    label: "Original / DSLR Bokeh",
    subtitle: "Keep background with AI lens blur",
    swatchCss: "linear-gradient(135deg, #e5e7eb 0%, #9ca3af 100%)",
    rimRgb: [255, 250, 244],
  },
  {
    id: "cyclorama",
    label: "Studio Cyclorama",
    subtitle: "Clean neutral editorial gray",
    swatchCss: "radial-gradient(circle at 50% 25%, #4b5563 0%, #1f2937 65%, #0f172a 100%)",
    rimRgb: [226, 232, 240],
  },
  {
    id: "podcast_neon",
    label: "Podcast Studio",
    subtitle: "Warm amber & indigo acoustic room",
    swatchCss: "radial-gradient(circle at 75% 25%, #f59e0b 0%, #4338ca 42%, #0f172a 100%)",
    rimRgb: [251, 191, 36],
  },
  {
    id: "sunset_office",
    label: "Golden Hour Loft",
    subtitle: "Warm architectural daylight bokeh",
    swatchCss: "radial-gradient(circle at 25% 22%, #fde68a 0%, #d97706 42%, #292524 100%)",
    rimRgb: [253, 224, 171],
  },
  {
    id: "editorial_dark",
    label: "Dark Spotlight",
    subtitle: "High-contrast cinema key stage",
    swatchCss: "radial-gradient(circle at 50% 30%, #3f3f46 0%, #18181b 60%, #09090b 100%)",
    rimRgb: [244, 244, 245],
  },
  {
    id: "emerald_studio",
    label: "Creator Forest",
    subtitle: "Soft sage & teal studio wall",
    swatchCss: "radial-gradient(circle at 70% 28%, #2dd4bf 0%, #115e59 45%, #042f2e 100%)",
    rimRgb: [153, 246, 228],
  },
];

interface CachedSegmentation {
  key: string;
  baseCanvas: HTMLCanvasElement;
  analysis: DetectedPortraitAnalysis;
  alphaMask: Float32Array;
}

const segCache = new Map<string, CachedSegmentation>();

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function getFrameDimensions(aspect: AvatarFramePreset): { width: number; height: number } {
  if (aspect === "3:4") return { width: 720, height: 960 };
  if (aspect === "16:9") return { width: 960, height: 540 };
  return { width: 768, height: 768 };
}

function loadImageForStudio(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith("blob:") && !src.startsWith("data:")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode avatar portrait image."));
    img.src = src;
  });
}

function buildFeatheredPersonMask(
  width: number,
  height: number,
  analysis: DetectedPortraitAnalysis
): Float32Array {
  const out = new Float32Array(width * height);
  const { personMask, maskWidth, maskHeight, landmarks } = analysis;

  // Safeguard: verify MediaPipe mask is non-empty around nose/face center
  let maskLooksValid = false;
  if (personMask && maskWidth > 0 && maskHeight > 0) {
    const pt = landmarks?.[1] || { x: 0.5, y: 0.42 };
    const sx = Math.max(0, Math.min(maskWidth - 1, Math.round(pt.x * (maskWidth - 1))));
    const sy = Math.max(0, Math.min(maskHeight - 1, Math.round(pt.y * (maskHeight - 1))));
    const centerConfidence = personMask[sy * maskWidth + sx];
    if (centerConfidence > 0.32) {
      maskLooksValid = true;
    }
  }

  const faceCenter = landmarks?.[1] || { x: 0.5, y: 0.42 };
  for (let y = 0; y < height; y++) {
    const ny = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const nx = x / Math.max(1, width - 1);
      let rawVal = 0;
      if (maskLooksValid && personMask) {
        const mx = nx * (maskWidth - 1);
        const my = ny * (maskHeight - 1);
        const x0 = Math.floor(mx);
        const y0 = Math.floor(my);
        const x1 = Math.min(maskWidth - 1, x0 + 1);
        const y1 = Math.min(maskHeight - 1, y0 + 1);
        const fx = mx - x0;
        const fy = my - y0;
        const v00 = personMask[y0 * maskWidth + x0];
        const v10 = personMask[y0 * maskWidth + x1];
        const v01 = personMask[y1 * maskWidth + x0];
        const v11 = personMask[y1 * maskWidth + x1];
        rawVal = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
      } else {
        const dx = (nx - faceCenter.x) / 0.28;
        const dy = ny < faceCenter.y ? (ny - faceCenter.y) / 0.24 : (ny - faceCenter.y) * 0.45;
        rawVal = 1 - smoothstep(0.75, 1.18, Math.hypot(dx, dy));
      }
      out[y * width + x] = smoothstep(0.28, 0.72, Math.max(0, Math.min(1, rawVal)));
    }
  }

  return out;
}

function drawSyntheticStudioBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  backdrop: StudioBackdropId,
  baseCanvas: HTMLCanvasElement,
  blurPx: number
) {
  if (backdrop === "original") {
    ctx.save();
    if (blurPx > 0) {
      ctx.filter = `blur(${blurPx}px)`;
    }
    ctx.drawImage(baseCanvas, -blurPx, -blurPx, width + blurPx * 2, height + blurPx * 2);
    ctx.restore();
    return;
  }

  if (backdrop === "cyclorama") {
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.28,
      width * 0.06,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.85
    );
    grad.addColorStop(0, "#525866");
    grad.addColorStop(0.55, "#272b35");
    grad.addColorStop(1, "#12151c");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else if (backdrop === "podcast_neon") {
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, "#13172b");
    bg.addColorStop(0.55, "#1b1d36");
    bg.addColorStop(1, "#0d0e18");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const warmSpot = ctx.createRadialGradient(
      width * 0.78,
      height * 0.28,
      10,
      width * 0.78,
      height * 0.28,
      width * 0.52
    );
    warmSpot.addColorStop(0, "rgba(245, 158, 11, 0.42)");
    warmSpot.addColorStop(0.55, "rgba(217, 119, 6, 0.12)");
    warmSpot.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = warmSpot;
    ctx.fillRect(0, 0, width, height);

    const coolSpot = ctx.createRadialGradient(
      width * 0.18,
      height * 0.35,
      8,
      width * 0.18,
      height * 0.35,
      width * 0.45
    );
    coolSpot.addColorStop(0, "rgba(99, 102, 241, 0.36)");
    coolSpot.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = coolSpot;
    ctx.fillRect(0, 0, width, height);
  } else if (backdrop === "sunset_office") {
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#5c4330");
    bg.addColorStop(0.5, "#36271d");
    bg.addColorStop(1, "#1c1512");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const sun = ctx.createRadialGradient(
      width * 0.24,
      height * 0.24,
      12,
      width * 0.24,
      height * 0.24,
      width * 0.62
    );
    sun.addColorStop(0, "rgba(254, 215, 170, 0.62)");
    sun.addColorStop(0.4, "rgba(245, 158, 11, 0.22)");
    sun.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, width, height);
  } else if (backdrop === "emerald_studio") {
    const grad = ctx.createRadialGradient(
      width * 0.66,
      height * 0.28,
      10,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.86
    );
    grad.addColorStop(0, "#1f6b64");
    grad.addColorStop(0.5, "#0f3d39");
    grad.addColorStop(1, "#061d1c");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else {
    // editorial_dark
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.32,
      10,
      width * 0.5,
      height * 0.45,
      Math.max(width, height) * 0.78
    );
    grad.addColorStop(0, "#35353a");
    grad.addColorStop(0.6, "#161619");
    grad.addColorStop(1, "#08080a");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // Subtle depth-of-field studio floor haze when backdrop blur > 0
  if (blurPx > 2) {
    const bokeh = ctx.createRadialGradient(
      width * 0.82,
      height * 0.78,
      8,
      width * 0.82,
      height * 0.78,
      width * 0.32
    );
    bokeh.addColorStop(0, "rgba(255,255,255,0.06)");
    bokeh.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = bokeh;
    ctx.fillRect(0, 0, width, height);
  }
}

export interface ComposedStudioResult {
  dataUrl: string;
  hasAiMask: boolean;
  hasFaceDetected: boolean;
}

export async function composeStudioAvatar(params: {
  imageSrc: string;
  backdrop: StudioBackdropId;
  lighting: StudioLightingTone;
  backgroundBlurPx: number;
  zoomScale: number;
  offsetY: number;
  aspect: AvatarFramePreset;
  rimLightStrength: number;
}): Promise<ComposedStudioResult> {
  const { width, height } = getFrameDimensions(params.aspect);
  const cacheKey = `${params.imageSrc}::${params.aspect}::${params.zoomScale.toFixed(2)}::${params.offsetY.toFixed(2)}`;

  let cached = segCache.get(cacheKey);
  if (!cached) {
    const img = await loadImageForStudio(params.imageSrc);
    const baseCanvas = document.createElement("canvas");
    baseCanvas.width = width;
    baseCanvas.height = height;
    const baseCtx = baseCanvas.getContext("2d", { willReadFrequently: true })!;

    const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
    const targetRatio = width / height;
    let drawW = width;
    let drawH = height;
    if (imgRatio > targetRatio) {
      drawH = height;
      drawW = height * imgRatio;
    } else {
      drawW = width;
      drawH = width / imgRatio;
    }

    drawW *= params.zoomScale;
    drawH *= params.zoomScale;

    const dx = (width - drawW) * 0.5;
    const dy = (height - drawH) * 0.24 + params.offsetY * height * 0.18;
    baseCtx.drawImage(img, dx, dy, drawW, drawH);

    const analysis = await analyzePortraitWithAI(baseCanvas);
    const alphaMask = buildFeatheredPersonMask(width, height, analysis);

    cached = {
      key: cacheKey,
      baseCanvas,
      analysis,
      alphaMask,
    };

    if (segCache.size >= 8) {
      const oldestKey = segCache.keys().next().value;
      if (oldestKey) segCache.delete(oldestKey);
    }
    segCache.set(cacheKey, cached);
  }

  const outCanvas = document.createElement("canvas");
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext("2d", { willReadFrequently: true })!;

  // 1. Paint chosen studio backdrop (or original blurred portrait background)
  drawSyntheticStudioBackdrop(
    outCtx,
    width,
    height,
    params.backdrop,
    cached.baseCanvas,
    params.backgroundBlurPx
  );

  // 2. Prepare person cutout with subtle studio lighting & edge rim highlight
  const fgCanvas = document.createElement("canvas");
  fgCanvas.width = width;
  fgCanvas.height = height;
  const fgCtx = fgCanvas.getContext("2d", { willReadFrequently: true })!;

  const srcCtx = cached.baseCanvas.getContext("2d", { willReadFrequently: true })!;
  const srcImg = srcCtx.getImageData(0, 0, width, height);
  const fgImg = fgCtx.createImageData(width, height);

  const src = srcImg.data;
  const dst = fgImg.data;
  const mask = cached.alphaMask;
  const backdropMeta =
    STUDIO_BACKDROPS.find((b) => b.id === params.backdrop) || STUDIO_BACKDROPS[0];
  const [rimR, rimG, rimB] = backdropMeta.rimRgb;
  const rimAmt = params.backdrop === "original" ? 0 : params.rimLightStrength;

  for (let i = 0; i < width * height; i++) {
    const a = mask[i];
    const idx = i * 4;
    if (a < 0.01) {
      dst[idx + 3] = 0;
      continue;
    }

    let r = src[idx];
    let g = src[idx + 1];
    let b = src[idx + 2];

    if (params.lighting === "warm_golden") {
      r = Math.min(255, r * 1.07 + 4);
      g = Math.min(255, g * 1.01 + 1);
      b = b * 0.93;
    } else if (params.lighting === "cool_tech") {
      r = r * 0.95;
      g = Math.min(255, g * 1.01);
      b = Math.min(255, b * 1.07 + 4);
    } else if (params.lighting === "dramatic_rim") {
      const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const cBoost = 1 + (lum - 0.45) * 0.16;
      r = Math.max(0, Math.min(255, r * cBoost));
      g = Math.max(0, Math.min(255, g * cBoost));
      b = Math.max(0, Math.min(255, b * cBoost));
    }

    // Apply soft Fresnel-style rim highlight strictly on transition silhouette edge
    if (rimAmt > 0 && a > 0.12 && a < 0.88) {
      const edgeWeight = Math.sin(((a - 0.12) / 0.76) * Math.PI) * rimAmt * 0.42;
      r = Math.min(255, r * (1 - edgeWeight) + rimR * edgeWeight);
      g = Math.min(255, g * (1 - edgeWeight) + rimG * edgeWeight);
      b = Math.min(255, b * (1 - edgeWeight) + rimB * edgeWeight);
    }

    dst[idx] = Math.round(r);
    dst[idx + 1] = Math.round(g);
    dst[idx + 2] = Math.round(b);
    dst[idx + 3] = Math.round(a * 255);
  }

  fgCtx.putImageData(fgImg, 0, 0);
  outCtx.drawImage(fgCanvas, 0, 0);

  // Subtle vignette unifying subject and studio lighting
  if (params.lighting === "dramatic_rim" || params.backdrop !== "original") {
    const vig = outCtx.createRadialGradient(
      width * 0.5,
      height * 0.46,
      width * 0.28,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, params.lighting === "dramatic_rim" ? "rgba(0,0,0,0.34)" : "rgba(0,0,0,0.16)");
    outCtx.fillStyle = vig;
    outCtx.fillRect(0, 0, width, height);
  }

  return {
    dataUrl: outCanvas.toDataURL("image/jpeg", 0.92),
    hasAiMask: Boolean(cached.analysis.personMask),
    hasFaceDetected: Boolean(cached.analysis.landmarks),
  };
}
