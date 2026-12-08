import {
  FaceLandmarker,
  FilesetResolver,
  ImageSegmenter,
} from "@mediapipe/tasks-vision";
import { installGlobalFetchProxy, resolveAssetUrl } from "./remoteFetchProxy";

const WASM_BASE_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const FACE_LANDMARKER_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const SELFIE_SEGMENTER_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";

export interface Point2D {
  x: number;
  y: number;
}

export interface DetectedPortraitAnalysis {
  landmarks: Point2D[] | null;
  personMask: Float32Array | null;
  maskWidth: number;
  maskHeight: number;
}

const BENIGN_WASM_LOG_PATTERN =
  /Created TensorFlow Lite XNNPACK delegate|^\s*INFO:\s|Feedback manager requires a model with a single signature inference|GL version:|OpenGL error checking is disabled/i;

let filterDepth = 0;
let originalConsoleError: typeof console.error | null = null;
let originalConsoleWarn: typeof console.warn | null = null;

/**
 * MediaPipe's WASM runtime routes C++ INFO/TFLite startup messages (such as
 * "INFO: Created TensorFlow Lite XNNPACK delegate for CPU.") to stderr/console.error.
 * Filtering strictly those benign informational lines prevents false runtime errors
 * while preserving real exceptions and application console logs.
 */
export async function withFilteredMediaPipeLogs<T>(task: () => Promise<T>): Promise<T> {
  if (filterDepth === 0) {
    originalConsoleError = console.error.bind(console);
    originalConsoleWarn = console.warn.bind(console);

    console.error = (...args: unknown[]) => {
      const msg = args.map((a) => (typeof a === "string" ? a : "")).join(" ");
      if (BENIGN_WASM_LOG_PATTERN.test(msg)) {
        return;
      }
      originalConsoleError?.(...args);
    };

    console.warn = (...args: unknown[]) => {
      const msg = args.map((a) => (typeof a === "string" ? a : "")).join(" ");
      if (BENIGN_WASM_LOG_PATTERN.test(msg)) {
        return;
      }
      originalConsoleWarn?.(...args);
    };
  }
  filterDepth++;

  try {
    return await task();
  } finally {
    filterDepth--;
    if (filterDepth === 0) {
      if (originalConsoleError) console.error = originalConsoleError;
      if (originalConsoleWarn) console.warn = originalConsoleWarn;
      originalConsoleError = null;
      originalConsoleWarn = null;
    }
  }
}

let visionInitPromise: Promise<{
  faceLandmarker: FaceLandmarker | null;
  imageSegmenter: ImageSegmenter | null;
}> | null = null;

async function initMediaPipeVision() {
  if (!visionInitPromise) {
    visionInitPromise = withFilteredMediaPipeLogs(async () => {
      try {
        installGlobalFetchProxy();
        const [wasmUrl, faceModelUrl, segModelUrl] = await Promise.all([
          resolveAssetUrl(WASM_BASE_URL),
          resolveAssetUrl(FACE_LANDMARKER_MODEL_URL),
          resolveAssetUrl(SELFIE_SEGMENTER_MODEL_URL),
        ]);
        const vision = await FilesetResolver.forVisionTasks(wasmUrl);

        const [faceLandmarker, imageSegmenter] = await Promise.all([
          FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: faceModelUrl,
              delegate: "GPU",
            },
            runningMode: "IMAGE",
            numFaces: 1,
            minFaceDetectionConfidence: 0.35,
            minFacePresenceConfidence: 0.35,
          }).catch(() =>
            FaceLandmarker.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: faceModelUrl,
                delegate: "CPU",
              },
              runningMode: "IMAGE",
              numFaces: 1,
            }).catch(() => null)
          ),
          ImageSegmenter.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: segModelUrl,
              delegate: "GPU",
            },
            runningMode: "IMAGE",
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          }).catch(() =>
            ImageSegmenter.createFromOptions(vision, {
              baseOptions: {
                modelAssetPath: segModelUrl,
                delegate: "CPU",
              },
              runningMode: "IMAGE",
              outputCategoryMask: false,
              outputConfidenceMasks: true,
            }).catch(() => null)
          ),
        ]);

        return { faceLandmarker, imageSegmenter };
      } catch {
        return { faceLandmarker: null, imageSegmenter: null };
      }
    });
  }
  return visionInitPromise;
}

/**
 * Runs 478-point AI Face Landmarker + Selfie Person Segmentation on a portrait canvas.
 * Falls back gracefully if a portrait has no detectable face or network is restricted.
 */
export async function analyzePortraitWithAI(
  sourceCanvas: HTMLCanvasElement
): Promise<DetectedPortraitAnalysis> {
  return withFilteredMediaPipeLogs(async () => {
    const { faceLandmarker, imageSegmenter } = await initMediaPipeVision();

    let landmarks: Point2D[] | null = null;
    if (faceLandmarker) {
      try {
        const res = faceLandmarker.detect(sourceCanvas);
        const firstFace = res.faceLandmarks?.[0];
        if (firstFace && firstFace.length >= 468) {
          landmarks = firstFace.map((pt) => ({ x: pt.x, y: pt.y }));
        }
      } catch {
        landmarks = null;
      }
    }

    let personMask: Float32Array | null = null;
    let maskWidth = sourceCanvas.width;
    let maskHeight = sourceCanvas.height;

    if (imageSegmenter) {
      try {
        const segResult = imageSegmenter.segment(sourceCanvas);
        const confMask = segResult.confidenceMasks?.[0];
        if (confMask) {
          maskWidth = confMask.width;
          maskHeight = confMask.height;
          const raw = confMask.getAsFloat32Array();
          const copy = new Float32Array(raw.length);

          // Verify polarity using face nose tip (index 1) vs top-left corner
          let invert = false;
          const sampleFacePt = landmarks?.[1] || { x: 0.5, y: 0.42 };
          const fx = Math.max(
            0,
            Math.min(maskWidth - 1, Math.round(sampleFacePt.x * (maskWidth - 1)))
          );
          const fy = Math.max(
            0,
            Math.min(maskHeight - 1, Math.round(sampleFacePt.y * (maskHeight - 1)))
          );
          const faceVal = raw[fy * maskWidth + fx];
          const cornerVal = raw[2 * maskWidth + 2];
          if (faceVal < cornerVal) {
            invert = true;
          }

          for (let i = 0; i < raw.length; i++) {
            copy[i] = invert ? 1 - raw[i] : raw[i];
          }
          personMask = copy;
        }
        segResult.close?.();
      } catch {
        personMask = null;
      }
    }

    return { landmarks, personMask, maskWidth, maskHeight };
  });
}
