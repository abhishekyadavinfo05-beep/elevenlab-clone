interface AssetsFetcher {
  fetch(request: Request | string): Promise<Response>;
}

interface Env {
  ASSETS: AssetsFetcher;
}

const ALLOWED_HF_PREFIXES = [
  "onnx-community/Kokoro-82M-v1.0-ONNX/",
  "ampixa/talkinghead/",
];

const ALLOWED_CDN_PREFIXES = [
  "npm/@huggingface/transformers@",
  "npm/onnxruntime-web@",
  "npm/@mediapipe/tasks-vision@",
];

const ALLOWED_PYODIDE_PREFIXES = ["v0.29.0/"];

const ALLOWED_GCP_PREFIXES = ["face_landmarker/", "image_segmenter/"];

function resolveUpstreamUrl(url: URL): string | null {
  const { search } = url;
  const pathname = url.pathname.startsWith("/px/")
    ? url.pathname.slice(3)
    : url.pathname;

  if (pathname.startsWith("/hf/")) {
    const sub = pathname.slice("/hf/".length);
    if (!ALLOWED_HF_PREFIXES.some((p) => sub.startsWith(p))) return null;
    return `https://huggingface.co/${sub}${search}`;
  }

  if (pathname.startsWith("/cdn/")) {
    const sub = pathname.slice("/cdn/".length);
    if (!ALLOWED_CDN_PREFIXES.some((p) => sub.startsWith(p))) return null;
    return `https://cdn.jsdelivr.net/${sub}${search}`;
  }

  if (pathname.startsWith("/pyodide/")) {
    const sub = pathname.slice("/pyodide/".length);
    if (!ALLOWED_PYODIDE_PREFIXES.some((p) => sub.startsWith(p))) return null;
    return `https://cdn.jsdelivr.net/pyodide/${sub}${search}`;
  }

  if (pathname.startsWith("/gcp-models/")) {
    const sub = pathname.slice("/gcp-models/".length);
    if (!ALLOWED_GCP_PREFIXES.some((p) => sub.startsWith(p))) return null;
    return `https://storage.googleapis.com/mediapipe-models/${sub}${search}`;
  }

  return null;
}

function corsHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "*");
  headers.set("Access-Control-Expose-Headers", "*");
  return headers;
}

function normalizeContentType(pathname: string, upstreamType: string | null): string | null {
  const lower = pathname.toLowerCase();
  if (lower.endsWith(".mjs") || lower.endsWith(".js")) {
    return "application/javascript; charset=utf-8";
  }
  if (lower.endsWith(".wasm")) {
    return "application/wasm";
  }
  if (lower.endsWith(".json")) {
    return "application/json; charset=utf-8";
  }
  return upstreamType;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const upstreamUrl = resolveUpstreamUrl(url);

    if (!upstreamUrl) {
      return env.ASSETS.fetch(request);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: corsHeaders(),
      });
    }

    const forwardHeaders = new Headers();
    forwardHeaders.set("accept-encoding", "identity");
    const passThrough = ["range", "accept", "if-none-match", "if-modified-since"];
    for (const h of passThrough) {
      const val = request.headers.get(h);
      if (val) forwardHeaders.set(h, val);
    }

    const upstreamRes = await fetch(upstreamUrl, {
      method: request.method,
      headers: forwardHeaders,
      redirect: "follow",
    });

    const outHeaders = corsHeaders();
    const isEncoded = Boolean(upstreamRes.headers.get("content-encoding"));
    const copyHeaders = isEncoded
      ? [
          "etag",
          "last-modified",
          "x-repo-commit",
          "x-linked-size",
          "x-linked-etag",
        ]
      : [
          "content-length",
          "content-range",
          "accept-ranges",
          "etag",
          "last-modified",
          "x-repo-commit",
          "x-linked-size",
          "x-linked-etag",
        ];
    for (const h of copyHeaders) {
      const val = upstreamRes.headers.get(h);
      if (val) outHeaders.set(h, val);
    }

    const ct = normalizeContentType(url.pathname, upstreamRes.headers.get("content-type"));
    if (ct) outHeaders.set("content-type", ct);
    const lowerPath = url.pathname.toLowerCase();
    if (upstreamRes.ok) {
      if (lowerPath.endsWith(".js") || lowerPath.endsWith(".mjs") || lowerPath.endsWith(".json")) {
        outHeaders.set("cache-control", "public, max-age=3600");
      } else {
        outHeaders.set(
          "cache-control",
          upstreamRes.headers.get("cache-control") || "public, max-age=86400"
        );
      }
    }

    return new Response(request.method === "HEAD" ? null : upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: outHeaders,
    });
  },
};
