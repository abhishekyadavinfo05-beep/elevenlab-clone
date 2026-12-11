import { AvatarCalibration } from "../types";
import { analyzePortraitWithAI, Point2D } from "./mediapipeVision";

export interface VisemeFrameMetrics {
  jawOpen: number;       // 0..1 vertical jaw drop
  lipSpread: number;     // -1 (OO pucker) .. +1 (EE wide)
  lipPress: number;      // 0..1 bilabial M/B/P closure
  lipTuck: number;       // 0..1 labiodental F/V lower-lip tuck
  browRaise: number;     // 0..1 eyebrow emphasis
  smileAmount: number;   // 0..1 cheek/corner lift
  eyeSquint: number;     // 0..1 subtle lower-lid Duchenne smile lift
  headYaw: number;       // -1..1 subtle 2.5D horizontal face turn
  headTiltRad: number;   // roll
  headNodY: number;      // normalized vertical nod
  headShiftX: number;    // normalized horizontal sway
  breathScale: number;   // 1.0..1.015
  blinkAmount: number;   // 0..1 upper eyelid closure
}

export interface PortraitMeshRig {
  width: number;
  height: number;
  hasAiLandmarks: boolean;
  hasSegmentation: boolean;
  detectedCalibration: AvatarCalibration;
  bgCanvas: HTMLCanvasElement;
  fgCanvas: HTMLCanvasElement;
  baseCanvas: HTMLCanvasElement;
  gridCols: number;
  gridRows: number;
  baseGridXY: Float32Array;
  deformedGridXY: Float32Array;
  indices: Uint16Array;
  wHead: Float32Array;
  wTorso: Float32Array;
  wFaceDepth: Float32Array;
  wJaw: Float32Array;
  wUpperLip: Float32Array;
  wCornerL: Float32Array;
  wCornerR: Float32Array;
  wCheekL: Float32Array;
  wCheekR: Float32Array;
  wEyeLidL: Float32Array;
  wEyeLidR: Float32Array;
  wEyeSquintL: Float32Array;
  wEyeSquintR: Float32Array;
  wBrowL: Float32Array;
  wBrowR: Float32Array;
  // Anatomical reference metrics (normalized 0..1)
  mouthCenter: Point2D;
  mouthWidth: number;
  mouthHeight: number;
  eyeDropL: number;
  eyeDropR: number;
  neckPivot: Point2D;
  torsoPivot: Point2D;
  faceHeight: number;
  baseInnerLip: Point2D[]; // 12 points clockwise
  teethTint: [number, number, number];
  lipTint: [number, number, number];
}

// 12-point MediaPipe inner lip loop (clockwise: left corner -> upper -> right corner -> lower)
const INNER_LIP_INDICES = [78, 80, 82, 13, 312, 310, 308, 318, 317, 14, 87, 88];

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function gaussianFalloff(dist: number, radius: number): number {
  if (dist >= radius) return 0;
  const u = dist / Math.max(1e-5, radius);
  return 0.5 * (1 + Math.cos(Math.PI * u));
}

function avgPoints(pts: Point2D[]): Point2D {
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / Math.max(1, pts.length), y: sy / Math.max(1, pts.length) };
}

/**
 * Generates synthetic 12-point inner lip + key facial landmarks when falling back
 * to manual calibration.
 */
function buildFallbackFeatures(cal: AvatarCalibration) {
  const mx = cal.mouthX;
  const my = cal.mouthY;
  const mw = 0.145 * cal.mouthScale;
  const mh = 0.011 * cal.mouthScale;
  const eyeSpan = 0.088 * cal.mouthScale;
  const eyeH = 0.022 * cal.mouthScale;

  const innerLip: Point2D[] = [
    { x: mx - mw * 0.48, y: my },
    { x: mx - mw * 0.28, y: my - mh * 0.6 },
    { x: mx - mw * 0.12, y: my - mh * 0.85 },
    { x: mx, y: my - mh * 0.7 },
    { x: mx + mw * 0.12, y: my - mh * 0.85 },
    { x: mx + mw * 0.28, y: my - mh * 0.6 },
    { x: mx + mw * 0.48, y: my },
    { x: mx + mw * 0.28, y: my + mh * 0.8 },
    { x: mx + mw * 0.12, y: my + mh * 0.95 },
    { x: mx, y: my + mh },
    { x: mx - mw * 0.12, y: my + mh * 0.95 },
    { x: mx - mw * 0.28, y: my + mh * 0.8 },
  ];

  return {
    innerLip,
    mouthCenter: { x: mx, y: my },
    mouthLeft: { x: mx - mw * 0.52, y: my },
    mouthRight: { x: mx + mw * 0.52, y: my },
    upperLipCenter: { x: mx, y: my - mh * 1.6 },
    lowerLipCenter: { x: mx, y: my + mh * 1.8 },
    chin: { x: mx, y: my + mw * 0.78 },
    noseTip: { x: mx, y: my - mw * 0.42 },
    foreheadTop: { x: mx, y: cal.eyeY - mw * 0.9 },
    leftEyeUpper: { x: mx - eyeSpan, y: cal.eyeY - eyeH * 0.45 },
    leftEyeLower: { x: mx - eyeSpan, y: cal.eyeY + eyeH * 0.45 },
    rightEyeUpper: { x: mx + eyeSpan, y: cal.eyeY - eyeH * 0.45 },
    rightEyeLower: { x: mx + eyeSpan, y: cal.eyeY + eyeH * 0.45 },
    eyeWidth: eyeSpan * 0.58,
    leftBrow: { x: mx - eyeSpan, y: cal.eyeY - eyeH * 2.1 },
    rightBrow: { x: mx + eyeSpan, y: cal.eyeY - eyeH * 2.1 },
    leftCheek: { x: mx - mw * 0.75, y: my - mw * 0.35 },
    rightCheek: { x: mx + mw * 0.75, y: my - mw * 0.35 },
    faceHeight: Math.max(0.24, (my - cal.eyeY) * 2.6),
    faceWidth: mw * 2.2,
    mouthWidth: mw,
    mouthHeight: mh,
  };
}

function extractFeaturesFromLandmarks(lm: Point2D[], cal: AvatarCalibration) {
  const innerLip = INNER_LIP_INDICES.map((idx) => ({ x: lm[idx].x, y: lm[idx].y }));
  const mouthLeft = lm[61];
  const mouthRight = lm[291];
  const upperLipCenter = lm[0];
  const lowerLipCenter = lm[17];
  const chin = lm[152];
  const noseTip = lm[1];
  const foreheadTop = lm[10];
  const leftCheekEdge = lm[234];
  const rightCheekEdge = lm[454];

  const leftEyeUpper = avgPoints([lm[159], lm[158], lm[160]]);
  const leftEyeLower = avgPoints([lm[145], lm[153], lm[144]]);
  const rightEyeUpper = avgPoints([lm[386], lm[385], lm[387]]);
  const rightEyeLower = avgPoints([lm[374], lm[380], lm[373]]);
  const eyeWidth = Math.max(
    0.03,
    Math.hypot(lm[133].x - lm[33].x, lm[133].y - lm[33].y)
  );

  const leftBrow = avgPoints([lm[105], lm[66], lm[107]]);
  const rightBrow = avgPoints([lm[334], lm[296], lm[336]]);
  const leftCheek = lm[205];
  const rightCheek = lm[425];

  const mouthCenter = {
    x: (mouthLeft.x + mouthRight.x) * 0.5,
    y: (lm[13].y + lm[14].y) * 0.5,
  };
  const mouthWidth =
    Math.hypot(mouthRight.x - mouthLeft.x, mouthRight.y - mouthLeft.y) * cal.mouthScale;
  const mouthHeight = Math.max(0.008, Math.abs(lowerLipCenter.y - upperLipCenter.y) * 0.55);
  const faceHeight = Math.max(0.18, Math.abs(chin.y - foreheadTop.y));
  const faceWidth = Math.max(
    mouthWidth * 2.1,
    Math.hypot(rightCheekEdge.x - leftCheekEdge.x, rightCheekEdge.y - leftCheekEdge.y)
  );

  return {
    innerLip,
    mouthCenter,
    mouthLeft,
    mouthRight,
    upperLipCenter,
    lowerLipCenter,
    chin,
    noseTip,
    foreheadTop,
    leftEyeUpper,
    leftEyeLower,
    rightEyeUpper,
    rightEyeLower,
    eyeWidth,
    leftBrow,
    rightBrow,
    leftCheek,
    rightCheek,
    faceHeight,
    faceWidth,
    mouthWidth,
    mouthHeight,
  };
}

/**
 * Samples real portrait lighting & white balance from eye sclera / bright highlight
 * and real lip tone so synthesized oral interior & teeth match the photo seamlessly.
 */
function sampleOralPalette(
  baseCanvas: HTMLCanvasElement,
  features: ReturnType<typeof extractFeaturesFromLandmarks>
): { teethTint: [number, number, number]; lipTint: [number, number, number] } {
  const ctx = baseCanvas.getContext("2d", { willReadFrequently: true })!;
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const data = ctx.getImageData(0, 0, w, h).data;

  const sampleRgb = (nx: number, ny: number): [number, number, number] => {
    const px = Math.max(1, Math.min(w - 2, Math.round(nx * (w - 1))));
    const py = Math.max(1, Math.min(h - 2, Math.round(ny * (h - 1))));
    let r = 0;
    let g = 0;
    let b = 0;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const idx = ((py + oy) * w + (px + ox)) * 4;
        r += data[idx];
        g += data[idx + 1];
        b += data[idx + 2];
      }
    }
    return [r / (9 * 255), g / (9 * 255), b / (9 * 255)];
  };

  // Sample bright forehead / cheek light to match portrait's exposure & warmth
  const litSkin = sampleRgb(
    features.noseTip.x,
    Math.max(0.05, features.leftEyeUpper.y - features.faceHeight * 0.16)
  );
  const lum = litSkin[0] * 0.299 + litSkin[1] * 0.587 + litSkin[2] * 0.114;
  // Normalize neutral studio ivory with 25% of scene color cast
  const baseIvory = Math.max(0.78, Math.min(0.93, 0.74 + lum * 0.22));
  const castScale = lum > 0.05 ? 1 / lum : 1;
  const teethTint: [number, number, number] = [
    Math.min(0.96, baseIvory * (0.76 + 0.24 * Math.min(1.15, litSkin[0] * castScale))),
    Math.min(0.94, baseIvory * 0.975 * (0.76 + 0.24 * Math.min(1.1, litSkin[1] * castScale))),
    Math.min(0.92, baseIvory * 0.94 * (0.76 + 0.24 * Math.min(1.08, litSkin[2] * castScale))),
  ];

  // Sample lower lip vermilion color for natural inner-lip rim shading
  const lipSample = sampleRgb(
    features.mouthCenter.x,
    Math.min(0.98, features.lowerLipCenter.y * 0.65 + features.mouthCenter.y * 0.35)
  );

  return { teethTint, lipTint: lipSample };
}

/**
 * Separates foreground person from background wall using AI segmentation mask
 * and cleanly inpaints the background canvas so head/shoulder movement leaves zero edge artifacts.
 */
function buildSeparatedLayers(
  baseCanvas: HTMLCanvasElement,
  personMask: Float32Array | null,
  maskW: number,
  maskH: number,
  noseCenter: Point2D,
  faceHeight: number
): { bgCanvas: HTMLCanvasElement; fgCanvas: HTMLCanvasElement } {
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const baseCtx = baseCanvas.getContext("2d", { willReadFrequently: true })!;
  const baseData = baseCtx.getImageData(0, 0, w, h);

  const fgCanvas = document.createElement("canvas");
  fgCanvas.width = w;
  fgCanvas.height = h;
  const fgCtx = fgCanvas.getContext("2d", { willReadFrequently: true })!;
  const fgData = fgCtx.createImageData(w, h);

  const bgCanvas = document.createElement("canvas");
  bgCanvas.width = w;
  bgCanvas.height = h;
  const bgCtx = bgCanvas.getContext("2d", { willReadFrequently: true })!;
  const bgData = bgCtx.createImageData(w, h);

  const alphaMask = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ny = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const nx = x / Math.max(1, w - 1);
      let m = 0;
      if (personMask && maskW > 0 && maskH > 0) {
        const mx = nx * (maskW - 1);
        const my = ny * (maskH - 1);
        const x0 = Math.floor(mx);
        const y0 = Math.floor(my);
        const x1 = Math.min(maskW - 1, x0 + 1);
        const y1 = Math.min(maskH - 1, y0 + 1);
        const fx = mx - x0;
        const fy = my - y0;
        const v00 = personMask[y0 * maskW + x0];
        const v10 = personMask[y0 * maskW + x1];
        const v01 = personMask[y1 * maskW + x0];
        const v11 = personMask[y1 * maskW + x1];
        m = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
      } else {
        const dx = (nx - noseCenter.x) / Math.max(0.24, faceHeight * 0.9);
        const dy = ny < noseCenter.y ? (ny - noseCenter.y) / (faceHeight * 0.72) : 0;
        const d = Math.hypot(dx, dy);
        m = 1 - smoothstep(0.62, 1.02, d);
      }
      alphaMask[y * w + x] = smoothstep(0.24, 0.76, m);
    }
  }

  // Safeguard: verify center face area around nose/eyes is strongly opaque in foreground
  let centerSum = 0;
  let centerCount = 0;
  const cx = Math.round(noseCenter.x * (w - 1));
  const cy = Math.round(noseCenter.y * (h - 1));
  for (let oy = -2; oy <= 2; oy++) {
    for (let ox = -2; ox <= 2; ox++) {
      const px = Math.max(0, Math.min(w - 1, cx + ox * 4));
      const py = Math.max(0, Math.min(h - 1, cy + oy * 4));
      centerSum += alphaMask[py * w + px];
      centerCount++;
    }
  }
  const avgCenterAlpha = centerSum / Math.max(1, centerCount);
  if (avgCenterAlpha < 0.55) {
    for (let y = 0; y < h; y++) {
      const ny = y / Math.max(1, h - 1);
      for (let x = 0; x < w; x++) {
        const nx = x / Math.max(1, w - 1);
        const dx = (nx - noseCenter.x) / Math.max(0.24, faceHeight * 0.9);
        const dy = ny < noseCenter.y ? (ny - noseCenter.y) / (faceHeight * 0.72) : 0;
        const oval = 1 - smoothstep(0.62, 1.02, Math.hypot(dx, dy));
        alphaMask[y * w + x] = Math.max(alphaMask[y * w + x], oval);
      }
    }
  }

  const src = baseData.data;
  const fg = fgData.data;
  const bg = bgData.data;

  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    fg[idx] = src[idx];
    fg[idx + 1] = src[idx + 1];
    fg[idx + 2] = src[idx + 2];
    fg[idx + 3] = Math.round(Math.max(0, Math.min(1, alphaMask[i])) * 255);
  }
  fgCtx.putImageData(fgData, 0, 0);

  // Horizontal nearest-background scanline inpainting using strictly pure background pixels
  const leftBgX = new Int16Array(w);
  const rightBgX = new Int16Array(w);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let lastLeft = -1;
    for (let x = 0; x < w; x++) {
      if (alphaMask[rowOff + x] < 0.03) lastLeft = x;
      leftBgX[x] = lastLeft;
    }
    let lastRight = -1;
    for (let x = w - 1; x >= 0; x--) {
      if (alphaMask[rowOff + x] < 0.03) lastRight = x;
      rightBgX[x] = lastRight;
    }
    for (let x = 0; x < w; x++) {
      const i = rowOff + x;
      const idx = i * 4;
      const a = alphaMask[i];
      if (a < 0.03) {
        bg[idx] = src[idx];
        bg[idx + 1] = src[idx + 1];
        bg[idx + 2] = src[idx + 2];
        bg[idx + 3] = 255;
      } else {
        const lx = leftBgX[x];
        const rx = rightBgX[x];
        let br = src[idx];
        let bgg = src[idx + 1];
        let bb = src[idx + 2];
        if (lx >= 0 && rx >= 0) {
          const span = Math.max(1, rx - lx);
          const t = (x - lx) / span;
          const li = (rowOff + lx) * 4;
          const ri = (rowOff + rx) * 4;
          br = Math.round(src[li] * (1 - t) + src[ri] * t);
          bgg = Math.round(src[li + 1] * (1 - t) + src[ri + 1] * t);
          bb = Math.round(src[li + 2] * (1 - t) + src[ri + 2] * t);
        } else if (lx >= 0) {
          const li = (rowOff + lx) * 4;
          br = src[li];
          bgg = src[li + 1];
          bb = src[li + 2];
        } else if (rx >= 0) {
          const ri = (rowOff + rx) * 4;
          br = src[ri];
          bgg = src[ri + 1];
          bb = src[ri + 2];
        }
        // Fill occluded/edge zone cleanly with pure background so dark hair/suit never bleeds outward
        bg[idx] = br;
        bg[idx + 1] = bgg;
        bg[idx + 2] = bb;
        bg[idx + 3] = 255;
      }
    }
  }

  bgCtx.putImageData(bgData, 0, 0);
  const blurCanvas = document.createElement("canvas");
  blurCanvas.width = w;
  blurCanvas.height = h;
  const blurCtx = blurCanvas.getContext("2d")!;
  blurCtx.drawImage(bgCanvas, 0, 0);
  bgCtx.save();
  bgCtx.filter = "blur(12px)";
  bgCtx.drawImage(blurCanvas, 0, 0);
  bgCtx.restore();

  const crispOut = document.createElement("canvas");
  crispOut.width = w;
  crispOut.height = h;
  const crispCtx = crispOut.getContext("2d")!;
  crispCtx.drawImage(bgCanvas, 0, 0);

  const invCanvas = document.createElement("canvas");
  invCanvas.width = w;
  invCanvas.height = h;
  const invCtx = invCanvas.getContext("2d")!;
  const invImg = invCtx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    invImg.data[idx] = src[idx];
    invImg.data[idx + 1] = src[idx + 1];
    invImg.data[idx + 2] = src[idx + 2];
    invImg.data[idx + 3] = Math.round((1 - alphaMask[i]) * 255);
  }
  invCtx.putImageData(invImg, 0, 0);
  crispCtx.drawImage(invCanvas, 0, 0);

  return { bgCanvas: crispOut, fgCanvas };
}

/**
 * Monotonically warps uniform [0, 1] grid coordinates to concentrate 2.8x more mesh
 * vertices directly across the eyes, nose, lips, and chin for silky-smooth micro-expressions.
 */
function buildAdaptiveAxis(steps: number, focus: number, spread: number): Float32Array {
  const weights = new Float32Array(steps);
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const d = (t - focus) / Math.max(0.08, spread);
    // Higher density near focus -> smaller step size (inverse weight)
    const density = 1 + 2.4 * Math.exp(-d * d);
    const stepSize = 1 / density;
    weights[i] = stepSize;
    sum += stepSize;
  }
  const coords = new Float32Array(steps + 1);
  coords[0] = 0;
  let acc = 0;
  for (let i = 0; i < steps; i++) {
    acc += weights[i] / sum;
    coords[i + 1] = i === steps - 1 ? 1 : acc;
  }
  return coords;
}

/**
 * Builds an adaptive 76x76 face-focused anatomical triangle mesh rig from an image.
 */
export async function buildPortraitMeshRig(params: {
  image: HTMLImageElement;
  width: number;
  height: number;
  calibration: AvatarCalibration;
  useManualOverride?: boolean;
}): Promise<PortraitMeshRig> {
  const { image, width, height, calibration, useManualOverride } = params;

  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = width;
  baseCanvas.height = height;
  const baseCtx = baseCanvas.getContext("2d", { willReadFrequently: true })!;

  const imgRatio = image.naturalWidth / Math.max(1, image.naturalHeight);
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
  const dx = (width - drawW) / 2;
  const dy = Math.min(0, (height - drawH) * 0.24);
  baseCtx.drawImage(image, dx, dy, drawW, drawH);

  const ai = await analyzePortraitWithAI(baseCanvas);
  const hasAiLandmarks = Boolean(ai.landmarks && !useManualOverride);
  const features =
    hasAiLandmarks && ai.landmarks
      ? extractFeaturesFromLandmarks(ai.landmarks, calibration)
      : buildFallbackFeatures(calibration);

  const detectedCalibration: AvatarCalibration = {
    mouthX: Number(features.mouthCenter.x.toFixed(3)),
    mouthY: Number(features.mouthCenter.y.toFixed(3)),
    mouthScale: calibration.mouthScale,
    eyeY: Number(((features.leftEyeUpper.y + features.rightEyeUpper.y) * 0.5).toFixed(3)),
  };

  const { teethTint, lipTint } = sampleOralPalette(baseCanvas, features);
  const { bgCanvas, fgCanvas } = buildSeparatedLayers(
    baseCanvas,
    ai.personMask,
    ai.maskWidth,
    ai.maskHeight,
    features.noseTip,
    features.faceHeight
  );

  // 48x48 adaptive mesh concentrated around face center for fast, smooth animation
  const gridCols = 48;
  const gridRows = 48;
  const faceFocusY = features.mouthCenter.y * 0.55 + features.noseTip.y * 0.45;
  const axisX = buildAdaptiveAxis(gridCols, features.noseTip.x, features.faceWidth * 0.72);
  const axisY = buildAdaptiveAxis(gridRows, faceFocusY, features.faceHeight * 0.65);

  const vertCount = (gridCols + 1) * (gridRows + 1);
  const baseGridXY = new Float32Array(vertCount * 2);
  const deformedGridXY = new Float32Array(vertCount * 2);
  const wHead = new Float32Array(vertCount);
  const wTorso = new Float32Array(vertCount);
  const wFaceDepth = new Float32Array(vertCount);
  const wJaw = new Float32Array(vertCount);
  const wUpperLip = new Float32Array(vertCount);
  const wCornerL = new Float32Array(vertCount);
  const wCornerR = new Float32Array(vertCount);
  const wCheekL = new Float32Array(vertCount);
  const wCheekR = new Float32Array(vertCount);
  const wEyeLidL = new Float32Array(vertCount);
  const wEyeLidR = new Float32Array(vertCount);
  const wEyeSquintL = new Float32Array(vertCount);
  const wEyeSquintR = new Float32Array(vertCount);
  const wBrowL = new Float32Array(vertCount);
  const wBrowR = new Float32Array(vertCount);

  const neckPivot: Point2D = {
    x: features.noseTip.x,
    y: Math.min(0.92, features.chin.y + features.faceHeight * 0.28),
  };
  const torsoPivot: Point2D = {
    x: features.noseTip.x,
    y: 0.98,
  };
  const jawCenterY = features.mouthCenter.y + features.mouthWidth * 0.3;
  const eyeDropL = Math.max(0.008, features.leftEyeLower.y - features.leftEyeUpper.y);
  const eyeDropR = Math.max(0.008, features.rightEyeLower.y - features.rightEyeUpper.y);

  for (let r = 0; r <= gridRows; r++) {
    const vy = axisY[r];
    for (let c = 0; c <= gridCols; c++) {
      const vx = axisX[c];
      const vi = r * (gridCols + 1) + c;
      baseGridXY[vi * 2] = vx;
      baseGridXY[vi * 2 + 1] = vy;
      deformedGridXY[vi * 2] = vx;
      deformedGridXY[vi * 2 + 1] = vy;

      const borderPin =
        smoothstep(0.0, 0.03, vx) *
        smoothstep(0.0, 0.03, 1 - vx) *
        smoothstep(0.0, 0.03, vy) *
        smoothstep(0.0, 0.03, 1 - vy);

      // Head pose region: full on head/hair, smooth taper across neck
      wHead[vi] =
        (1 - smoothstep(features.chin.y, features.chin.y + features.faceHeight * 0.62, vy)) *
        borderPin;

      // Upper body / shoulders breathing & natural counter-sway below neck
      wTorso[vi] =
        smoothstep(features.chin.y + features.faceHeight * 0.15, features.chin.y + features.faceHeight * 0.95, vy) *
        borderPin;

      // 2.5D depth profile across inner face (strongest at nose/lips, tapers to ears/hair)
      const faceCenterY = (features.noseTip.y + features.mouthCenter.y) * 0.5;
      const depthDist = Math.hypot(
        (vx - features.noseTip.x) / Math.max(0.1, features.faceWidth * 0.55),
        (vy - faceCenterY) / Math.max(0.12, features.faceHeight * 0.58)
      );
      wFaceDepth[vi] = gaussianFalloff(depthDist, 1.0) * wHead[vi];

      // Jaw hinge weight: strong on lower lip -> chin -> jawline, strictly 0 above nose tip
      const noseClear = smoothstep(
        features.noseTip.y + features.faceHeight * 0.015,
        features.mouthCenter.y,
        vy
      );
      const jawDist = Math.hypot(
        (vx - features.mouthCenter.x) / 1.08,
        (vy - jawCenterY) / 1.18
      );
      wJaw[vi] = gaussianFalloff(jawDist, features.mouthWidth * 1.44) * noseClear;

      // Upper lip lift & cupid's-bow shaping (strictly below nose base)
      const upperClear = smoothstep(features.noseTip.y, features.upperLipCenter.y, vy);
      const upperDist = Math.hypot(
        (vx - features.mouthCenter.x) / 1.12,
        (vy - features.upperLipCenter.y) / 0.62
      );
      wUpperLip[vi] = gaussianFalloff(upperDist, features.mouthWidth * 0.7) * upperClear;

      // Left / Right mouth corners for EE wide / OO pucker
      const dCornerL = Math.hypot(vx - features.mouthLeft.x, vy - features.mouthLeft.y);
      const dCornerR = Math.hypot(vx - features.mouthRight.x, vy - features.mouthRight.y);
      wCornerL[vi] = gaussianFalloff(dCornerL, features.mouthWidth * 0.54);
      wCornerR[vi] = gaussianFalloff(dCornerR, features.mouthWidth * 0.54);

      // Cheeks subtle lift on smile / speech
      const dCheekL = Math.hypot(vx - features.leftCheek.x, vy - features.leftCheek.y);
      const dCheekR = Math.hypot(vx - features.rightCheek.x, vy - features.rightCheek.y);
      wCheekL[vi] = gaussianFalloff(dCheekL, features.mouthWidth * 0.92);
      wCheekR[vi] = gaussianFalloff(dCheekR, features.mouthWidth * 0.92);

      // Left / Right Upper Eyelid (anchored strictly above lower lid & below brow)
      const lEyeRx = features.eyeWidth * 0.72;
      const lEyeRy = Math.max(0.012, eyeDropL * 1.75);
      const lLidAnchorY = features.leftEyeUpper.y - eyeDropL * 0.08;
      const lLidBound =
        (1 - smoothstep(features.leftEyeLower.y, features.leftEyeLower.y + eyeDropL * 0.45, vy)) *
        smoothstep(features.leftBrow.y, features.leftEyeUpper.y, vy);
      wEyeLidL[vi] =
        gaussianFalloff(
          Math.hypot((vx - features.leftEyeUpper.x) / lEyeRx, (vy - lLidAnchorY) / lEyeRy),
          1.0
        ) * lLidBound;

      const rEyeRx = features.eyeWidth * 0.72;
      const rEyeRy = Math.max(0.012, eyeDropR * 1.75);
      const rLidAnchorY = features.rightEyeUpper.y - eyeDropR * 0.08;
      const rLidBound =
        (1 - smoothstep(features.rightEyeLower.y, features.rightEyeLower.y + eyeDropR * 0.45, vy)) *
        smoothstep(features.rightBrow.y, features.rightEyeUpper.y, vy);
      wEyeLidR[vi] =
        gaussianFalloff(
          Math.hypot((vx - features.rightEyeUpper.x) / rEyeRx, (vy - rLidAnchorY) / rLidRySafe(rEyeRy)),
          1.0
        ) * rLidBound;

      // Subtle lower-lid lift on genuine Duchenne smile
      wEyeSquintL[vi] = gaussianFalloff(
        Math.hypot(
          (vx - features.leftEyeLower.x) / (features.eyeWidth * 0.8),
          (vy - (features.leftEyeLower.y + eyeDropL * 0.45)) / Math.max(0.014, eyeDropL * 1.6)
        ),
        1.0
      );
      wEyeSquintR[vi] = gaussianFalloff(
        Math.hypot(
          (vx - features.rightEyeLower.x) / (features.eyeWidth * 0.8),
          (vy - (features.rightEyeLower.y + eyeDropR * 0.45)) / Math.max(0.014, eyeDropR * 1.6)
        ),
        1.0
      );

      // Left / Right Eyebrow lift
      wBrowL[vi] = gaussianFalloff(
        Math.hypot(
          (vx - features.leftBrow.x) / (features.eyeWidth * 0.9),
          (vy - features.leftBrow.y) / (features.faceHeight * 0.09)
        ),
        1.0
      );
      wBrowR[vi] = gaussianFalloff(
        Math.hypot(
          (vx - features.rightBrow.x) / (features.eyeWidth * 0.9),
          (vy - features.rightBrow.y) / (features.faceHeight * 0.09)
        ),
        1.0
      );
    }
  }

  const indices = new Uint16Array(gridCols * gridRows * 6);
  let ptr = 0;
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      const i0 = r * (gridCols + 1) + c;
      const i1 = i0 + 1;
      const i2 = i0 + (gridCols + 1);
      const i3 = i2 + 1;
      indices[ptr++] = i0;
      indices[ptr++] = i2;
      indices[ptr++] = i1;
      indices[ptr++] = i1;
      indices[ptr++] = i2;
      indices[ptr++] = i3;
    }
  }

  return {
    width,
    height,
    hasAiLandmarks,
    hasSegmentation: Boolean(ai.personMask),
    detectedCalibration,
    bgCanvas,
    fgCanvas,
    baseCanvas,
    gridCols,
    gridRows,
    baseGridXY,
    deformedGridXY,
    indices,
    wHead,
    wTorso,
    wFaceDepth,
    wJaw,
    wUpperLip,
    wCornerL,
    wCornerR,
    wCheekL,
    wCheekR,
    wEyeLidL,
    wEyeLidR,
    wEyeSquintL,
    wEyeSquintR,
    wBrowL,
    wBrowR,
    mouthCenter: features.mouthCenter,
    mouthWidth: features.mouthWidth,
    mouthHeight: features.mouthHeight,
    eyeDropL,
    eyeDropR,
    neckPivot,
    torsoPivot,
    faceHeight: features.faceHeight,
    baseInnerLip: features.innerLip,
    teethTint,
    lipTint,
  };
}

function rLidRySafe(v: number): number {
  return Math.max(0.01, v);
}

/**
 * Evaluates a single 2D coordinate under current phoneme visemes, micro-expressions,
 * 2.5D head yaw/roll/nod, and upper-body breathing.
 */
function deformSinglePoint(
  vx: number,
  vy: number,
  rig: PortraitMeshRig,
  m: VisemeFrameMetrics,
  enableHeadMotion: boolean,
  weights: {
    head: number;
    torso: number;
    depth: number;
    jaw: number;
    upperLip: number;
    cornerL: number;
    cornerR: number;
    cheekL: number;
    cheekR: number;
    eyeL: number;
    eyeR: number;
    squintL: number;
    squintR: number;
    browL: number;
    browR: number;
  }
): [number, number] {
  const pucker = Math.max(0, -m.lipSpread); // 0..1 when pronouncing OO/OH/W
  const widen = Math.max(0, m.lipSpread);   // 0..1 when pronouncing EE/IH/smile

  // On strong OO pucker, vertical jaw drop softens slightly while center lips round outward
  const effectiveJaw = m.jawOpen * (1 - pucker * 0.22) * (1 - m.lipPress * 0.85);
  const jawDrop = effectiveJaw * rig.mouthWidth * 0.44;
  const aspect = rig.width / Math.max(1, rig.height);

  let dx = 0;
  let dy = 0;

  // 1. Upper eyelid blink + subtle Duchenne lower-lid smile lift
  dy += m.blinkAmount * rig.eyeDropL * 1.18 * weights.eyeL;
  dy += m.blinkAmount * rig.eyeDropR * 1.18 * weights.eyeR;
  dy -= m.eyeSquint * rig.eyeDropL * 0.24 * (weights.squintL + weights.squintR);

  // 2. Eyebrow vocal emphasis lift
  dy -= m.browRaise * rig.faceHeight * 0.024 * (weights.browL + weights.browR);

  // 3. Jaw drop + slight chin narrowing + labiodental F/V tuck
  dy += jawDrop * weights.jaw;
  dy -= m.lipTuck * rig.mouthHeight * 0.48 * weights.jaw;
  dx -= (vx - rig.mouthCenter.x) * effectiveJaw * 0.075 * weights.jaw;

  // 4. Upper lip lift on open vowels / outward curl on OO / seal on M/B/P
  dy +=
    (-jawDrop * 0.16 - pucker * rig.mouthHeight * 0.24 + m.lipPress * rig.mouthHeight * 0.36) *
    weights.upperLip;

  // 5. Phoneme lip spread: strong inward pucker on OO (-), outward pull on EE (+)
  const cornerInwardPull = pucker * rig.mouthWidth * 0.24;
  const cornerWidenPull = widen * rig.mouthWidth * 0.12;
  const cornerDeltaX = cornerWidenPull - cornerInwardPull;
  dx -= cornerDeltaX * weights.cornerL;
  dx += cornerDeltaX * weights.cornerR;

  const cornerLift =
    Math.max(0, widen * 0.55 + m.smileAmount * 0.45) * rig.mouthWidth * 0.065 -
    pucker * rig.mouthWidth * 0.015;
  dy -= cornerLift * (weights.cornerL + weights.cornerR);

  // 6. Cheek lift on smile & EE articulation
  dy -=
    (m.smileAmount * 0.55 + widen * 0.45) *
    rig.faceHeight *
    0.015 *
    (weights.cheekL + weights.cheekR);

  let x = vx + dx;
  let y = vy + dy;

  // 7. 2.5D head pose (parallax yaw + roll + nod) + subtle living torso sway/breathing
  if (enableHeadMotion) {
    if (weights.head > 0.001) {
      // Pseudo-3D yaw parallax shifts nose/inner face across face contour
      x += m.headYaw * rig.faceHeight * 0.042 * weights.depth;
      y += Math.abs(m.headYaw) * rig.faceHeight * 0.008 * weights.depth;

      const px = x - rig.neckPivot.x;
      const py = y - rig.neckPivot.y;
      const cosA = Math.cos(m.headTiltRad * weights.head);
      const sinA = Math.sin(m.headTiltRad * weights.head);
      const scale = 1 + (m.breathScale - 1) * weights.head;

      const rx = (px * cosA - (py / aspect) * sinA) * scale;
      const ry = (px * aspect * sinA + py * cosA) * scale;

      x = rig.neckPivot.x + rx + m.headShiftX * weights.head;
      y = rig.neckPivot.y + ry + m.headNodY * weights.head;
    }

    if (weights.torso > 0.001) {
      const breathLift = -(m.breathScale - 1) * 0.42 * weights.torso;
      const shoulderSwayX = m.headShiftX * 0.36 * weights.torso;
      const shoulderBobY = m.headNodY * 0.25 * weights.torso;
      x += shoulderSwayX;
      y += breathLift + shoulderBobY;
    }
  }

  return [x, y];
}

const VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
out vec2 v_pos;
void main() {
  v_uv = a_uv;
  v_pos = a_pos;
  gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
}`;

const BG_VERTEX_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
}`;

const BG_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_bgTex;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_bgTex, v_uv);
}`;

const FG_FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_fgTex;
uniform vec2 u_innerLip[12];
uniform vec4 u_mouthBounds; // left, top, right, bottom
uniform float u_jawOpen;
uniform float u_lipPucker;
uniform vec3 u_teethTint;
uniform vec3 u_lipTint;
in vec2 v_uv;
in vec2 v_pos;
out vec4 outColor;

// Signed distance to 12-vertex inner lip polygon (POSITIVE inside mouth, NEGATIVE outside)
float sdPoly12(vec2 p) {
  float d = dot(p - u_innerLip[0], p - u_innerLip[0]);
  float s = 1.0;
  for (int i = 0; i < 12; i++) {
    int j = (i + 11) % 12;
    vec2 e = u_innerLip[j] - u_innerLip[i];
    vec2 w = p - u_innerLip[i];
    vec2 b = w - e * clamp(dot(w, e) / max(1e-7, dot(e, e)), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 cond = bvec3(p.y >= u_innerLip[i].y, p.y < u_innerLip[j].y, e.x * w.y > e.y * w.x);
    if (all(cond) || all(not(cond))) s *= -1.0;
  }
  return -s * sqrt(d);
}

void main() {
  vec4 fg = texture(u_fgTex, v_uv);
  if (fg.a < 0.005) discard;

  vec3 color = fg.rgb;

  float mouthW = max(0.018, u_mouthBounds.z - u_mouthBounds.x);
  float mouthH = max(0.0035, u_mouthBounds.w - u_mouthBounds.y);
  float cx = (u_mouthBounds.x + u_mouthBounds.z) * 0.5;

  // Natural ambient occlusion shadow beneath lower lip/chin as jaw drops
  if (u_jawOpen > 0.06 && v_pos.y > u_mouthBounds.w) {
    float dxChin = abs(v_pos.x - cx) / (mouthW * 0.9);
    float dyChin = (v_pos.y - u_mouthBounds.w) / (mouthW * 0.52);
    float chinShadow = exp(-dxChin * dxChin * 1.35 - dyChin * dyChin * 2.1) * 0.13 * u_jawOpen;
    color *= (1.0 - chinShadow);
  }

  // Sculpted 3D oral cavity, dental arches, tongue, and wet-line lip border (strictly bounded to mouth box)
  if (
    u_jawOpen > 0.025 &&
    v_pos.x >= u_mouthBounds.x - 0.015 &&
    v_pos.x <= u_mouthBounds.z + 0.015 &&
    v_pos.y >= u_mouthBounds.y - 0.015 &&
    v_pos.y <= u_mouthBounds.w + 0.015
  ) {
    float dist = sdPoly12(v_pos);
    float openAlpha = smoothstep(0.025, 0.10, u_jawOpen);

    // Soft inner-lip wet-line border just outside the inner polygon
    float rimMask = smoothstep(-0.0045, -0.0005, dist) * (1.0 - smoothstep(-0.0005, 0.0022, dist)) * openAlpha;
    color = mix(color, u_lipTint * 0.62, rimMask * 0.42);

    float inside = smoothstep(-0.0014, 0.0018, dist) * openAlpha;
    if (inside > 0.001) {
      float mx = clamp((v_pos.x - cx) / max(0.008, mouthW * 0.5), -1.0, 1.0);
      float my = clamp((v_pos.y - u_mouthBounds.y) / mouthH, 0.0, 1.0);

      // Deep shaded oral interior (darker toward buccal corners & roof)
      vec3 cavity = vec3(0.085, 0.028, 0.032);
      float cornerShadow = 1.0 - 0.68 * (mx * mx);
      float topAO = smoothstep(0.0, 0.28, my);

      // Warm tongue curvature visible across lower palate
      float tongueCurve = smoothstep(0.46, 0.88, my) * max(0.0, 1.0 - mx * mx * 0.72);
      vec3 tongueCol = mix(u_lipTint * 0.68, vec3(0.42, 0.16, 0.17), 0.55);
      cavity = mix(cavity, tongueCol, tongueCurve * 0.65);

      // Studio-lit curved upper dental arch (hidden slightly during tight OO pucker)
      float puckerHide = 1.0 - smoothstep(0.35, 0.85, u_lipPucker) * 0.65;
      if (u_jawOpen > 0.10) {
        // Curved smile arc dips slightly at center incisors & rises toward corners
        float archOffset = mx * mx * 0.09;
        float ty = my + archOffset;
        float upperTeethBand =
          smoothstep(0.03, 0.14, ty) * (1.0 - smoothstep(0.28, 0.48, ty));
        float archFade = pow(max(0.0, 1.0 - mx * mx * 0.86), 1.35);
        // Subtle inter-tooth shading (wider central incisors, softer canines)
        float toothRidge = 0.94 + 0.06 * cos(mx * 18.8);
        // Subtle upper-lip contact shadow just above the gumline
        float lipCastShadow = mix(0.60, 1.0, smoothstep(0.03, 0.22, ty));
        float teethVis =
          upperTeethBand * archFade * smoothstep(0.10, 0.30, u_jawOpen) * puckerHide;
        vec3 upperTeethCol = u_teethTint * toothRidge * lipCastShadow;
        cavity = mix(cavity, upperTeethCol, teethVis * 0.93);
      }

      // Subtle lower teeth tips on wider vowel openings (AH / AA / AI)
      if (u_jawOpen > 0.34) {
        float lowerBand =
          smoothstep(0.74, 0.86, my) * (1.0 - smoothstep(0.92, 0.99, my));
        float lowerArch = max(0.0, 1.0 - mx * mx * 0.92);
        float lowerVis =
          lowerBand * lowerArch * smoothstep(0.34, 0.68, u_jawOpen) * puckerHide;
        vec3 lowerTeethCol = u_teethTint * 0.74 * (0.95 + 0.05 * cos(mx * 22.0));
        cavity = mix(cavity, lowerTeethCol, lowerVis * 0.68);
      }

      cavity *= cornerShadow * mix(0.58, 1.0, topAO);
      color = mix(color, cavity, inside * 0.96);
    }
  }

  outColor = vec4(color, fg.a);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || "Shader compile error";
    gl.deleteShader(sh);
    throw new Error(info);
  }
  return sh;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const prog = gl.createProgram()!;
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "Program link error");
  }
  return prog;
}

/**
 * Hardware-accelerated WebGL2 face mesh renderer. Renders steady background +
 * deformed foreground person mesh with 2.5D head parallax & sculpted oral cavity.
 */
export class WebGLAvatarRenderer {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private bgProg: WebGLProgram;
  private fgProg: WebGLProgram;
  private bgTex: WebGLTexture;
  private fgTex: WebGLTexture;
  private bgVao: WebGLVertexArrayObject;
  private fgVao: WebGLVertexArrayObject;
  private posBuf: WebGLBuffer;
  private uvBuf: WebGLBuffer;
  private idxBuf: WebGLBuffer;
  private currentRig: PortraitMeshRig | null = null;

  constructor(width: number, height: number) {
    this.glCanvas = document.createElement("canvas");
    this.glCanvas.width = width;
    this.glCanvas.height = height;
    const gl = this.glCanvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new Error("WebGL2 is required for realistic avatar rendering.");
    }
    this.gl = gl;

    this.bgProg = linkProgram(gl, BG_VERTEX_SHADER, BG_FRAGMENT_SHADER);
    this.fgProg = linkProgram(gl, VERTEX_SHADER, FG_FRAGMENT_SHADER);

    this.bgVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.bgVao);
    const quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]),
      gl.STATIC_DRAW
    );
    const bgPosLoc = gl.getAttribLocation(this.bgProg, "a_pos");
    gl.enableVertexAttribArray(bgPosLoc);
    gl.vertexAttribPointer(bgPosLoc, 2, gl.FLOAT, false, 0, 0);

    this.fgVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.fgVao);
    this.posBuf = gl.createBuffer()!;
    this.uvBuf = gl.createBuffer()!;
    this.idxBuf = gl.createBuffer()!;

    this.bgTex = this.createTex();
    this.fgTex = this.createTex();
  }

  private createTex(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  uploadRig(rig: PortraitMeshRig) {
    const gl = this.gl;
    this.currentRig = rig;
    if (this.glCanvas.width !== rig.width || this.glCanvas.height !== rig.height) {
      this.glCanvas.width = rig.width;
      this.glCanvas.height = rig.height;
    }

    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, rig.bgCanvas);

    gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, rig.fgCanvas);

    gl.bindVertexArray(this.fgVao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, rig.deformedGridXY, gl.DYNAMIC_DRAW);
    const posLoc = gl.getAttribLocation(this.fgProg, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, rig.baseGridXY, gl.STATIC_DRAW);
    const uvLoc = gl.getAttribLocation(this.fgProg, "a_uv");
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, rig.indices, gl.STATIC_DRAW);
  }

  renderFrame(params: {
    targetCtx: CanvasRenderingContext2D;
    rig: PortraitMeshRig;
    metrics: VisemeFrameMetrics;
    enableHeadMotion: boolean;
    enableBlinks: boolean;
    captionLine?: string;
  }) {
    const { targetCtx, rig, metrics, enableHeadMotion, enableBlinks, captionLine } = params;
    if (this.currentRig !== rig) {
      this.uploadRig(rig);
    }

    const gl = this.gl;
    const effectiveMetrics: VisemeFrameMetrics = enableBlinks
      ? metrics
      : { ...metrics, blinkAmount: 0 };

    // 1. Update deformed mesh vertices
    const vertCount = rig.wHead.length;
    for (let i = 0; i < vertCount; i++) {
      const vx = rig.baseGridXY[i * 2];
      const vy = rig.baseGridXY[i * 2 + 1];
      const [nx, ny] = deformSinglePoint(vx, vy, rig, effectiveMetrics, enableHeadMotion, {
        head: rig.wHead[i],
        torso: rig.wTorso[i],
        depth: rig.wFaceDepth[i],
        jaw: rig.wJaw[i],
        upperLip: rig.wUpperLip[i],
        cornerL: rig.wCornerL[i],
        cornerR: rig.wCornerR[i],
        cheekL: rig.wCheekL[i],
        cheekR: rig.wCheekR[i],
        eyeL: rig.wEyeLidL[i],
        eyeR: rig.wEyeLidR[i],
        squintL: rig.wEyeSquintL[i],
        squintR: rig.wEyeSquintR[i],
        browL: rig.wBrowL[i],
        browR: rig.wBrowR[i],
      });
      rig.deformedGridXY[i * 2] = nx;
      rig.deformedGridXY[i * 2 + 1] = ny;
    }

    // 2. Deform the 12 inner-lip polygon vertices identically for crisp oral cavity cutout
    const innerLipFlat = new Float32Array(24);
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;

    for (let k = 0; k < 12; k++) {
      const p = rig.baseInnerLip[k];
      const isUpper = k >= 1 && k <= 5;
      const isLower = k >= 7 && k <= 11;
      const isLeft = k === 0 || k === 1 || k === 11;
      const isRight = k === 5 || k === 6 || k === 7;
      const jawFactor = isLower ? Math.sin(((k - 6) / 6) * Math.PI) : 0;
      const upperFactor = isUpper ? Math.sin((k / 6) * Math.PI) : 0;

      const [lx, ly] = deformSinglePoint(p.x, p.y, rig, effectiveMetrics, enableHeadMotion, {
        head: 1.0,
        torso: 0.0,
        depth: 0.92,
        jaw: jawFactor,
        upperLip: upperFactor,
        cornerL: isLeft ? 0.96 : 0.14,
        cornerR: isRight ? 0.96 : 0.14,
        cheekL: 0,
        cheekR: 0,
        eyeL: 0,
        eyeR: 0,
        squintL: 0,
        squintR: 0,
        browL: 0,
        browR: 0,
      });

      innerLipFlat[k * 2] = lx;
      innerLipFlat[k * 2 + 1] = ly;
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
    }

    gl.viewport(0, 0, rig.width, rig.height);
    gl.clearColor(0.04, 0.04, 0.04, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Pass 1: Steady background
    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProg);
    gl.bindVertexArray(this.bgVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.uniform1i(gl.getUniformLocation(this.bgProg, "u_bgTex"), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // Pass 2: Animated foreground face & sculpted oral cavity
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.fgProg);
    gl.bindVertexArray(this.fgVao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, rig.deformedGridXY);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fgTex);
    gl.uniform1i(gl.getUniformLocation(this.fgProg, "u_fgTex"), 0);
    gl.uniform2fv(gl.getUniformLocation(this.fgProg, "u_innerLip"), innerLipFlat);
    gl.uniform4f(
      gl.getUniformLocation(this.fgProg, "u_mouthBounds"),
      minX,
      minY,
      maxX,
      maxY
    );
    gl.uniform1f(
      gl.getUniformLocation(this.fgProg, "u_jawOpen"),
      effectiveMetrics.jawOpen * (1 - effectiveMetrics.lipPress * 0.85)
    );
    gl.uniform1f(
      gl.getUniformLocation(this.fgProg, "u_lipPucker"),
      Math.max(0, -effectiveMetrics.lipSpread)
    );
    gl.uniform3f(
      gl.getUniformLocation(this.fgProg, "u_teethTint"),
      rig.teethTint[0],
      rig.teethTint[1],
      rig.teethTint[2]
    );
    gl.uniform3f(
      gl.getUniformLocation(this.fgProg, "u_lipTint"),
      rig.lipTint[0],
      rig.lipTint[1],
      rig.lipTint[2]
    );

    gl.drawElements(gl.TRIANGLES, rig.indices.length, gl.UNSIGNED_SHORT, 0);

    targetCtx.drawImage(this.glCanvas, 0, 0);

    if (captionLine && captionLine.trim()) {
      const grad = targetCtx.createLinearGradient(0, rig.height * 0.74, 0, rig.height);
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, "rgba(0,0,0,0.72)");
      targetCtx.fillStyle = grad;
      targetCtx.fillRect(0, rig.height * 0.74, rig.width, rig.height * 0.26);

      const fontSize = Math.max(18, Math.round(rig.width * 0.036));
      targetCtx.font = `600 ${fontSize}px "Plus Jakarta Sans", -apple-system, sans-serif`;
      targetCtx.textAlign = "center";
      targetCtx.textBaseline = "bottom";

      const maxTextW = rig.width * 0.84;
      const words = captionLine.trim().split(/\s+/);
      const wrapped: string[] = [];
      let current = "";
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (targetCtx.measureText(test).width > maxTextW && current) {
          wrapped.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) wrapped.push(current);

      const linesToShow = wrapped.slice(-2);
      const lineHeight = fontSize * 1.3;
      const startY =
        rig.height - Math.round(rig.height * 0.055) - (linesToShow.length - 1) * lineHeight;

      targetCtx.shadowColor = "rgba(0,0,0,0.85)";
      targetCtx.shadowBlur = 8;
      targetCtx.fillStyle = "#ffffff";
      linesToShow.forEach((line, i) => {
        targetCtx.fillText(line, rig.width / 2, startY + i * lineHeight);
      });
      targetCtx.shadowBlur = 0;
    }
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.bgTex);
    gl.deleteTexture(this.fgTex);
    gl.deleteBuffer(this.posBuf);
    gl.deleteBuffer(this.uvBuf);
    gl.deleteBuffer(this.idxBuf);
    gl.deleteVertexArray(this.bgVao);
    gl.deleteVertexArray(this.fgVao);
    gl.deleteProgram(this.bgProg);
    gl.deleteProgram(this.fgProg);
  }
}
