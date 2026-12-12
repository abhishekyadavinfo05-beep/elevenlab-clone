const PROXY_PROBE_PATH =
  "/px/hf/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/config.json";

const HF_PREFIXES = [
  "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/",
  "https://huggingface.co/ampixa/talkinghead/",
];

const CDN_PREFIXES = [
  "https://cdn.jsdelivr.net/npm/@huggingface/transformers@",
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@",
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@",
];

const PYODIDE_PREFIX = "https://cdn.jsdelivr.net/pyodide/v0.29.0/";

const GCP_PREFIXES = [
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/",
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/",
];

let proxyConfirmedTrue = false;
let lastFalseAt = 0;
let inFlightProbe: Promise<boolean> | null = null;
let fetchPatched = false;

export function toProxiedUrl(rawUrl: string): string | null {
  const origin = typeof globalThis !== "undefined" ? globalThis.location?.origin : undefined;
  if (!origin) return null;

  if (HF_PREFIXES.some((p) => rawUrl.startsWith(p))) {
    return `${origin}/px/hf/${rawUrl.slice("https://huggingface.co/".length)}`;
  }

  if (rawUrl.startsWith(PYODIDE_PREFIX)) {
    return `${origin}/px/pyodide/${rawUrl.slice("https://cdn.jsdelivr.net/pyodide/".length)}`;
  }

  if (CDN_PREFIXES.some((p) => rawUrl.startsWith(p))) {
    return `${origin}/px/cdn/${rawUrl.slice("https://cdn.jsdelivr.net/".length)}`;
  }

  if (GCP_PREFIXES.some((p) => rawUrl.startsWith(p))) {
    return `${origin}/px/gcp-models/${rawUrl.slice("https://storage.googleapis.com/mediapipe-models/".length)}`;
  }

  return null;
}

function getDirectCdnMirrors(rawUrl: string): string[] {
  if (rawUrl.startsWith("https://huggingface.co/")) {
    return [
      `https://hf-mirror.com/${rawUrl.slice("https://huggingface.co/".length)}`,
    ];
  }
  if (!rawUrl.startsWith("https://cdn.jsdelivr.net/npm/")) return [];
  const pkgPath = rawUrl.slice("https://cdn.jsdelivr.net/npm/".length);
  return [
    `https://fastly.jsdelivr.net/npm/${pkgPath}`,
    `https://unpkg.com/${pkgPath}`,
  ];
}

export async function ensureEdgeProxyAvailable(): Promise<boolean> {
  if (typeof globalThis === "undefined" || !globalThis.location?.origin) return false;
  if (proxyConfirmedTrue) return true;
  if (lastFalseAt && Date.now() - lastFalseAt < 15000) return false;
  if (inFlightProbe) return inFlightProbe;

  const baseFetch = globalThis.fetch.bind(globalThis);
  inFlightProbe = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await baseFetch(PROXY_PROBE_PATH, {
        method: "GET",
        signal: controller.signal,
      });
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      if (res.ok && ct.includes("json")) {
        proxyConfirmedTrue = true;
        return true;
      }
      lastFalseAt = Date.now();
      return false;
    } catch {
      lastFalseAt = Date.now();
      return false;
    } finally {
      clearTimeout(timer);
      inFlightProbe = null;
    }
  })();

  return inFlightProbe;
}

export async function resolveAssetUrl(rawUrl: string): Promise<string> {
  const useProxy = await ensureEdgeProxyAvailable();
  if (!useProxy) return rawUrl;
  return toProxiedUrl(rawUrl) || rawUrl;
}

function extractUrlString(input: RequestInfo | URL): string | null {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return null;
}

function cloneRequestForUrl(
  origFetch: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  nextUrl: string
): Promise<Response> {
  if (typeof Request !== "undefined" && input instanceof Request) {
    return origFetch(new Request(nextUrl, input), init);
  }
  return origFetch(nextUrl, init);
}

export function installGlobalFetchProxy(): void {
  if (
    fetchPatched ||
    typeof globalThis === "undefined" ||
    !globalThis.location?.origin ||
    typeof globalThis.fetch !== "function"
  ) {
    return;
  }
  fetchPatched = true;
  const origFetch = globalThis.fetch.bind(globalThis);

  const wrappedFetch: typeof fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const rawUrl = extractUrlString(input);
    const proxiedUrl = rawUrl ? toProxiedUrl(rawUrl) : null;

    if (!rawUrl || !proxiedUrl) {
      return origFetch(input, init);
    }

    const isLargeOnnx = rawUrl.split("?")[0].toLowerCase().endsWith(".onnx");
    if (isLargeOnnx) {
      try {
        const directRes = await origFetch(input, init);
        if (directRes.ok) return directRes;
      } catch {
        // Fall through to mirror / edge proxy
      }
      for (const mirrorUrl of getDirectCdnMirrors(rawUrl)) {
        try {
          const mirrorRes = await cloneRequestForUrl(origFetch, input, init, mirrorUrl);
          if (mirrorRes.ok) return mirrorRes;
        } catch {
          // Try next mirror
        }
      }
    }

    const useProxy = await ensureEdgeProxyAvailable();
    if (useProxy) {
      try {
        const res = await cloneRequestForUrl(origFetch, input, init, proxiedUrl);
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (res.ok && !ct.includes("text/html")) {
          return res;
        }
      } catch {
        // Fall through to direct URL mirrors
      }
    }

    try {
      return await origFetch(input, init);
    } catch (directErr) {
      const mirrors = getDirectCdnMirrors(rawUrl);
      for (const mirrorUrl of mirrors) {
        try {
          const mirrorRes = await cloneRequestForUrl(origFetch, input, init, mirrorUrl);
          if (mirrorRes.ok) return mirrorRes;
        } catch {
          // Try next mirror
        }
      }
      throw directErr;
    }
  };

  try {
    const desc =
      Object.getOwnPropertyDescriptor(globalThis, "fetch") ||
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(globalThis), "fetch");

    if (!desc || desc.writable) {
      globalThis.fetch = wrappedFetch;
      return;
    }

    if (desc.configurable) {
      Object.defineProperty(globalThis, "fetch", {
        value: wrappedFetch,
        writable: true,
        configurable: true,
        enumerable: desc.enumerable ?? true,
      });
    }
  } catch {
    // Keep original read-only fetch if runtime locks globalThis.fetch non-configurably
  }
}
