interface AssetsFetcher {
  fetch(request: Request | string): Promise<Response>;
}

interface Env {
  ASSETS: AssetsFetcher;
  MUAPI_API_KEY?: string;
  GEMINI_API_KEY?: string;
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

const ALLOWED_MUAPI_LIPSYNC_MODELS = new Set([
  "infinitetalk-image-to-video",
  "wan2.2-speech-to-video",
  "ltx-2.3-lipsync",
  "kling-lipsync-audio-to-video",
  "omni-human",
  "latentsync",
  "creatify-aurora",
]);

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "::1" ||
      host === "[::1]" ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

async function handleMuapiRequest(request: Request, url: URL, env: Env): Promise<Response | null> {
  if (!url.pathname.startsWith("/api/muapi/")) return null;

  const apiKey = (env.MUAPI_API_KEY || "").trim();

  if (url.pathname === "/api/muapi/status" && request.method === "GET") {
    return jsonResponse({ configured: Boolean(apiKey) });
  }

  if (!apiKey) {
    return jsonResponse(
      { error: "Cloud Studio HD requires MUAPI_API_KEY configured on the server." },
      501
    );
  }

  if (url.pathname === "/api/muapi/upload" && request.method === "POST") {
    const formData = await request.formData();
    const upstreamRes = await fetch("https://api.muapi.ai/api/v1/upload_file", {
      method: "POST",
      headers: { "x-api-key": apiKey },
      body: formData,
    });
    const text = await upstreamRes.text();
    return new Response(text, {
      status: upstreamRes.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  if (url.pathname === "/api/muapi/lipsync" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.model !== "string" || !ALLOWED_MUAPI_LIPSYNC_MODELS.has(body.model)) {
      return jsonResponse({ error: "Unsupported or missing lipsync model." }, 400);
    }
    if (!isSafeHttpsUrl(body.audio_url)) {
      return jsonResponse({ error: "Valid HTTPS audio_url is required." }, 400);
    }
    if (body.image_url !== undefined && !isSafeHttpsUrl(body.image_url)) {
      return jsonResponse({ error: "image_url must be HTTPS." }, 400);
    }
    if (body.video_url !== undefined && !isSafeHttpsUrl(body.video_url)) {
      return jsonResponse({ error: "video_url must be HTTPS." }, 400);
    }
    if (!body.image_url && !body.video_url) {
      return jsonResponse({ error: "Either image_url or video_url is required." }, 400);
    }

    const forwardPayload: Record<string, unknown> = {
      audio_url: body.audio_url,
    };
    if (body.image_url) forwardPayload.image_url = body.image_url;
    if (body.video_url) forwardPayload.video_url = body.video_url;
    if (typeof body.prompt === "string" && body.prompt.trim()) {
      forwardPayload.prompt = body.prompt.trim().slice(0, 600);
    }
    if (typeof body.resolution === "string" && ["480p", "720p", "1080p"].includes(body.resolution)) {
      forwardPayload.resolution = body.resolution;
    }

    const upstreamRes = await fetch(`https://api.muapi.ai/api/v1/${body.model}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify(forwardPayload),
    });
    const text = await upstreamRes.text();
    return new Response(text, {
      status: upstreamRes.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  const resultMatch = url.pathname.match(/^\/api\/muapi\/result\/([a-zA-Z0-9_-]{4,128})$/);
  if (resultMatch && request.method === "GET") {
    const requestId = resultMatch[1];
    const upstreamRes = await fetch(
      `https://api.muapi.ai/api/v1/predictions/${encodeURIComponent(requestId)}/result`,
      {
        method: "GET",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
        },
      }
    );
    const text = await upstreamRes.text();
    return new Response(text, {
      status: upstreamRes.status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  return jsonResponse({ error: "Unknown MuAPI endpoint" }, 404);
}

function resolveUpstreamUrl(url: URL): string | null {
  const { search } = url;
  let decodedPath = url.pathname;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (decodedPath.includes("..") || decodedPath.includes("\\")) {
    return null;
  }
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

async function handleAiDirectorRequest(request: Request, url: URL, env: Env): Promise<Response | null> {
  if (url.pathname !== "/api/ai/director" || request.method !== "POST") return null;

  const geminiKey = (env.GEMINI_API_KEY || "").trim();
  if (!geminiKey) {
    return jsonResponse({ fallback: true, error: "GEMINI_API_KEY not configured on Worker." }, 200);
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const topic = typeof body?.topic === "string" ? body.topic.trim().slice(0, 320) : "";
  const language = typeof body?.language === "string" ? body.language.trim().slice(0, 60) : "Hinglish";
  const persona = typeof body?.persona === "string" ? body.persona.trim().slice(0, 120) : "Creator Host";
  const tone = typeof body?.tone === "string" ? body.tone.trim().slice(0, 60) : "Conversational";

  if (!topic) {
    return jsonResponse({ error: "Please describe a topic or goal for your avatar script." }, 400);
  }

  try {
    const upstream = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": geminiKey,
          "user-agent": "aistudio-build",
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `Write a short, high-engagement talking avatar presenter script (2-4 spoken sentences, roughly 25-55 words total) for a ${persona} speaking in ${language} with a ${tone} delivery about: "${topic}".
You may naturally include at most one vocal cue tag like <breath> or <laugh> where it feels natural.
Respond strictly as valid JSON with keys:
- "script": string
- "hookTitle": string
- "recommendedStyle": "conversational" | "presenter" | "podcast" | "calm"
- "recommendedExpression": "happy" | "neutral" | "surprise" | "contempt"`,
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.75,
          },
        }),
      }
    );

    if (!upstream.ok) {
      return jsonResponse({ fallback: true, error: "AI script generation fallback" }, 200);
    }

    const data = (await upstream.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    const rawText = (data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}")
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const parsedOut = JSON.parse(rawText) as Record<string, unknown>;
    return jsonResponse({
      script: typeof parsedOut.script === "string" ? parsedOut.script.trim() : "",
      hookTitle: typeof parsedOut.hookTitle === "string" ? parsedOut.hookTitle.trim() : "AI Studio Script",
      recommendedStyle:
        typeof parsedOut.recommendedStyle === "string" ? parsedOut.recommendedStyle : "conversational",
      recommendedExpression:
        typeof parsedOut.recommendedExpression === "string" ? parsedOut.recommendedExpression : "happy",
      provider: "gemini-4-hydrogen",
    });
  } catch {
    return jsonResponse({ fallback: true, error: "AI script generation fallback" }, 200);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/tts/synthesize" && request.method === "POST") {
      return jsonResponse({ fallback: true }, 200);
    }
    const aiRes = await handleAiDirectorRequest(request, url, env);
    if (aiRes) {
      return aiRes;
    }

    const muapiRes = await handleMuapiRequest(request, url, env);
    if (muapiRes) {
      return muapiRes;
    }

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
