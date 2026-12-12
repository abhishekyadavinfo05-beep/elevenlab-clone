import { GoogleGenAI } from '@google/genai';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import type { IncomingMessage, ServerResponse } from 'http';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { defineConfig, type Plugin } from 'vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));

const ALLOWED_HF_PREFIXES = [
  'onnx-community/Kokoro-82M-v1.0-ONNX/',
  'ampixa/talkinghead/',
];
const ALLOWED_CDN_PREFIXES = [
  'npm/@huggingface/transformers@',
  'npm/onnxruntime-web@',
  'npm/@mediapipe/tasks-vision@',
];
const ALLOWED_PYODIDE_PREFIXES = ['v0.29.0/'];
const ALLOWED_GCP_PREFIXES = ['face_landmarker/', 'image_segmenter/'];

function resolveDevProxyUpstream(reqUrl: string): string | null {
  const parsed = new URL(reqUrl, 'http://localhost');
  const { search } = parsed;
  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (decodedPath.includes('..') || decodedPath.includes('\\')) {
    return null;
  }
  const pathname = parsed.pathname.startsWith('/px/')
    ? parsed.pathname.slice(3)
    : parsed.pathname;
  if (pathname.startsWith('/hf/')) {
    const sub = pathname.slice('/hf/'.length);
    return ALLOWED_HF_PREFIXES.some((p) => sub.startsWith(p))
      ? `https://huggingface.co/${sub}${search}`
      : null;
  }
  if (pathname.startsWith('/cdn/')) {
    const sub = pathname.slice('/cdn/'.length);
    return ALLOWED_CDN_PREFIXES.some((p) => sub.startsWith(p))
      ? `https://cdn.jsdelivr.net/${sub}${search}`
      : null;
  }
  if (pathname.startsWith('/pyodide/')) {
    const sub = pathname.slice('/pyodide/'.length);
    return ALLOWED_PYODIDE_PREFIXES.some((p) => sub.startsWith(p))
      ? `https://cdn.jsdelivr.net/pyodide/${sub}${search}`
      : null;
  }
  if (pathname.startsWith('/gcp-models/')) {
    const sub = pathname.slice('/gcp-models/'.length);
    return ALLOWED_GCP_PREFIXES.some((p) => sub.startsWith(p))
      ? `https://storage.googleapis.com/mediapipe-models/${sub}${search}`
      : null;
  }
  return null;
}

const ALLOWED_MUAPI_LIPSYNC_MODELS = new Set([
  'infinitetalk-image-to-video',
  'wan2.2-speech-to-video',
  'ltx-2.3-lipsync',
  'kling-lipsync-audio-to-video',
  'omni-human',
  'latentsync',
  'creatify-aurora',
]);

const ALLOWED_KOKORO_VOICES = new Set([
  'af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore',
  'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael',
  'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily',
  'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
]);

type ServerKokoroInstance = {
  generate: (
    text: string,
    opts?: { voice?: string; speed?: number },
  ) => Promise<{ audio: Float32Array; sampling_rate?: number }>;
};

let serverTtsPromise: Promise<ServerKokoroInstance> | null = null;
let serverSynthQueue: Promise<void> = Promise.resolve();

async function getServerKokoroTts(): Promise<ServerKokoroInstance> {
  if (!serverTtsPromise) {
    serverTtsPromise = (async () => {
      const { KokoroTTS } = await import('kokoro-js');
      return (await KokoroTTS.from_pretrained(
        'onnx-community/Kokoro-82M-v1.0-ONNX',
        { dtype: 'q8' },
      )) as unknown as ServerKokoroInstance;
    })().catch((err) => {
      serverTtsPromise = null;
      throw err;
    });
  }
  return serverTtsPromise;
}

function encodeFloat32ToWavBuffer(samples: Float32Array, sampleRate: number): Buffer {
  const numSamples = samples.length;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), 44 + i * 2);
  }
  return buf;
}

function concatServerSegments(
  segments: Float32Array[],
  sampleRate: number,
  gapMs = 150,
): Float32Array {
  if (segments.length === 0) return new Float32Array(0);
  if (segments.length === 1) return segments[0];
  const gapSamples = Math.round((sampleRate * gapMs) / 1000);
  const totalLen =
    segments.reduce((acc, s) => acc + s.length, 0) +
    gapSamples * (segments.length - 1);
  const out = new Float32Array(totalLen);
  let offset = 0;
  for (let i = 0; i < segments.length; i++) {
    out.set(segments[i], offset);
    offset += segments[i].length;
    if (i < segments.length - 1) offset += gapSamples;
  }
  return out;
}

function isSafeHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function readNodeBody(req: IncomingMessage, maxBytes = 32 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

async function handleDevMuapiRoute(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const parsed = new URL(req.url || '/', 'http://localhost');
  if (!parsed.pathname.startsWith('/api/muapi/')) return false;

  const apiKey = (process.env.MUAPI_API_KEY || '').trim();

  if (parsed.pathname === '/api/muapi/status' && req.method === 'GET') {
    sendJson(res, 200, { configured: Boolean(apiKey) });
    return true;
  }

  if (!apiKey) {
    sendJson(res, 501, {
      error: 'Cloud Studio HD requires MUAPI_API_KEY configured on the server.',
    });
    return true;
  }

  try {
    if (parsed.pathname === '/api/muapi/upload' && req.method === 'POST') {
      const body = await readNodeBody(req);
      const headers: Record<string, string> = { 'x-api-key': apiKey };
      if (typeof req.headers['content-type'] === 'string') {
        headers['content-type'] = req.headers['content-type'];
      }
      const upstream = await fetch('https://api.muapi.ai/api/v1/upload_file', {
        method: 'POST',
        headers,
        body: new Uint8Array(body),
      });
      const text = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(text);
      return true;
    }

    if (parsed.pathname === '/api/muapi/lipsync' && req.method === 'POST') {
      const raw = await readNodeBody(req, 1024 * 1024);
      const body = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      if (typeof body.model !== 'string' || !ALLOWED_MUAPI_LIPSYNC_MODELS.has(body.model)) {
        sendJson(res, 400, { error: 'Unsupported or missing lipsync model.' });
        return true;
      }
      if (!isSafeHttpsUrl(body.audio_url)) {
        sendJson(res, 400, { error: 'Valid HTTPS audio_url is required.' });
        return true;
      }
      if (body.image_url !== undefined && !isSafeHttpsUrl(body.image_url)) {
        sendJson(res, 400, { error: 'image_url must be HTTPS.' });
        return true;
      }
      if (body.video_url !== undefined && !isSafeHttpsUrl(body.video_url)) {
        sendJson(res, 400, { error: 'video_url must be HTTPS.' });
        return true;
      }
      if (!body.image_url && !body.video_url) {
        sendJson(res, 400, { error: 'Either image_url or video_url is required.' });
        return true;
      }
      const forwardPayload: Record<string, unknown> = { audio_url: body.audio_url };
      if (body.image_url) forwardPayload.image_url = body.image_url;
      if (body.video_url) forwardPayload.video_url = body.video_url;
      if (typeof body.prompt === 'string' && body.prompt.trim()) {
        forwardPayload.prompt = body.prompt.trim().slice(0, 600);
      }
      if (
        typeof body.resolution === 'string' &&
        ['480p', '720p', '1080p'].includes(body.resolution)
      ) {
        forwardPayload.resolution = body.resolution;
      }
      const upstream = await fetch(`https://api.muapi.ai/api/v1/${body.model}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify(forwardPayload),
      });
      const text = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(text);
      return true;
    }

    const match = parsed.pathname.match(/^\/api\/muapi\/result\/([a-zA-Z0-9_-]{4,128})$/);
    if (match && req.method === 'GET') {
      const upstream = await fetch(
        `https://api.muapi.ai/api/v1/predictions/${encodeURIComponent(match[1])}/result`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
          },
        },
      );
      const text = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(text);
      return true;
    }

    sendJson(res, 404, { error: 'Unknown MuAPI endpoint' });
    return true;
  } catch (err) {
    sendJson(res, 502, {
      error: err instanceof Error ? err.message : 'MuAPI proxy error',
    });
    return true;
  }
}

async function handleDevAiDirectorRoute(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const parsed = new URL(req.url || '/', 'http://localhost');
  if (parsed.pathname !== '/api/ai/director' || req.method !== 'POST') {
    return false;
  }

  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!geminiKey) {
    sendJson(res, 200, {
      error: 'GEMINI_API_KEY is not configured on this server.',
      fallback: true,
    });
    return true;
  }

  try {
    const raw = await readNodeBody(req, 64 * 1024);
    const body = JSON.parse(raw.toString('utf8')) as {
      topic?: unknown;
      language?: unknown;
      persona?: unknown;
      tone?: unknown;
    };

    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 320) : '';
    const language = typeof body.language === 'string' ? body.language.trim().slice(0, 60) : 'Hinglish';
    const persona = typeof body.persona === 'string' ? body.persona.trim().slice(0, 120) : 'Creator Host';
    const tone = typeof body.tone === 'string' ? body.tone.trim().slice(0, 60) : 'Conversational';

    if (!topic) {
      sendJson(res, 400, { error: 'Please describe a topic or goal for your avatar script.' });
      return true;
    }

    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Write a short, high-engagement talking avatar presenter script (2-4 spoken sentences, roughly 25-55 words total) for a ${persona} speaking in ${language} with a ${tone} delivery about: "${topic}".
You may naturally include at most one vocal cue tag like <breath> or <laugh> where it feels natural.
Respond strictly as valid JSON with keys:
- "script": string (only the spoken presenter lines, no stage directions)
- "hookTitle": string (3-5 word take title)
- "recommendedStyle": one of "conversational" | "presenter" | "podcast" | "calm"
- "recommendedExpression": one of "happy" | "neutral" | "surprise" | "contempt"`,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.75,
      },
    });

    const rawText = (response.text || '').trim();
    const cleanedJson = rawText
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsedOut = JSON.parse(cleanedJson) as Record<string, unknown>;
    sendJson(res, 200, {
      script: typeof parsedOut.script === 'string' ? parsedOut.script.trim() : '',
      hookTitle: typeof parsedOut.hookTitle === 'string' ? parsedOut.hookTitle.trim() : 'AI Studio Script',
      recommendedStyle:
        typeof parsedOut.recommendedStyle === 'string' ? parsedOut.recommendedStyle : 'conversational',
      recommendedExpression:
        typeof parsedOut.recommendedExpression === 'string' ? parsedOut.recommendedExpression : 'happy',
      provider: 'gemini-4-hydrogen',
    });
    return true;
  } catch (err) {
    sendJson(res, 200, {
      fallback: true,
      error: err instanceof Error ? err.message : 'AI script generation fallback',
    });
    return true;
  }
}

async function handleDevTtsRoute(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const parsed = new URL(req.url || '/', 'http://localhost');
  if (parsed.pathname !== '/api/tts/synthesize' || req.method !== 'POST') {
    return false;
  }

  try {
    const raw = await readNodeBody(req, 64 * 1024);
    const body = JSON.parse(raw.toString('utf8')) as {
      chunks?: unknown;
      text?: unknown;
      voiceId?: unknown;
      speed?: unknown;
    };

    const rawVoice = typeof body.voiceId === 'string' ? body.voiceId.trim() : '';
    if (!ALLOWED_KOKORO_VOICES.has(rawVoice)) {
      sendJson(res, 400, { error: 'Unsupported voiceId.' });
      return true;
    }

    const speed =
      typeof body.speed === 'number' && Number.isFinite(body.speed)
        ? Math.max(0.7, Math.min(1.4, body.speed))
        : 1.0;

    let chunks: string[] = [];
    if (Array.isArray(body.chunks)) {
      chunks = body.chunks
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .map((c) => c.trim().slice(0, 320))
        .slice(0, 40);
    } else if (typeof body.text === 'string' && body.text.trim()) {
      chunks = [body.text.trim().slice(0, 500)];
    }

    if (chunks.length === 0) {
      sendJson(res, 400, { error: 'Please provide text to synthesize.' });
      return true;
    }

    const synthResult = await new Promise<{ audioBase64: string; sampleRate: number }>(
      (resolve, reject) => {
        serverSynthQueue = serverSynthQueue
          .then(async () => {
            const tts = await getServerKokoroTts();
            const segments: Float32Array[] = [];
            let sampleRate = 24000;
            for (const chunk of chunks) {
              const out = await tts.generate(chunk, {
                voice: rawVoice,
                speed,
              });
              sampleRate = out.sampling_rate || 24000;
              segments.push(out.audio);
            }
            const merged = concatServerSegments(segments, sampleRate, 150);
            const wavBuf = encodeFloat32ToWavBuffer(merged, sampleRate);
            resolve({
              audioBase64: wavBuf.toString('base64'),
              sampleRate,
            });
          })
          .catch(reject);
      },
    );

    sendJson(res, 200, synthResult);
    return true;
  } catch (err) {
    sendJson(res, 200, {
      fallback: true,
      error: err instanceof Error ? err.message : 'Server TTS unavailable',
    });
    return true;
  }
}

function attachDevEdgeProxy(middlewares: {
  use: (
    handler: (
      req: IncomingMessage,
      res: ServerResponse,
      next: () => void,
    ) => void,
  ) => void;
}) {
  middlewares.use(async (req, res, next) => {
    const reqUrl = req.url || '';
    if (await handleDevTtsRoute(req, res)) {
      return;
    }
    if (await handleDevAiDirectorRoute(req, res)) {
      return;
    }
    if (await handleDevMuapiRoute(req, res)) {
      return;
    }
    const upstreamUrl = resolveDevProxyUpstream(reqUrl);
    if (!upstreamUrl) {
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Expose-Headers', '*');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405;
      res.end('Method Not Allowed');
      return;
    }

    try {
      const forwardHeaders: Record<string, string> = {
        'accept-encoding': 'identity',
      };
      if (typeof req.headers.range === 'string') {
        forwardHeaders.range = req.headers.range;
      }
      if (typeof req.headers.accept === 'string') {
        forwardHeaders.accept = req.headers.accept;
      }

      const upstreamRes = await fetch(upstreamUrl, {
        method: req.method,
        headers: forwardHeaders,
        redirect: 'follow',
      });

      const lowerPath = reqUrl.split('?')[0].toLowerCase();
      const upstreamLen = Number(upstreamRes.headers.get('content-length') || 0);
      const shouldBufferAsset =
        lowerPath.endsWith('.mjs') ||
        lowerPath.endsWith('.js') ||
        lowerPath.endsWith('.json') ||
        (lowerPath.endsWith('.wasm') && (upstreamLen === 0 || upstreamLen <= 28 * 1024 * 1024));

      res.statusCode = upstreamRes.status;

      if (lowerPath.endsWith('.mjs') || lowerPath.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      } else if (lowerPath.endsWith('.wasm')) {
        res.setHeader('Content-Type', 'application/wasm');
      } else if (lowerPath.endsWith('.json')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
      } else {
        const ct = upstreamRes.headers.get('content-type');
        if (ct) res.setHeader('Content-Type', ct);
      }

      if (shouldBufferAsset && upstreamRes.ok && req.method === 'GET') {
        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        res.setHeader('Content-Length', String(buf.length));
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.end(buf);
        return;
      }

      const isEncoded = Boolean(upstreamRes.headers.get('content-encoding'));
      const copyHeaders = isEncoded
        ? ['etag', 'last-modified']
        : [
            'content-length',
            'content-range',
            'accept-ranges',
            'etag',
            'last-modified',
          ];
      for (const h of copyHeaders) {
        const val = upstreamRes.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      res.setHeader(
        'Cache-Control',
        upstreamRes.headers.get('cache-control') || 'public, max-age=86400',
      );

      if (req.method === 'HEAD' || !upstreamRes.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(
        upstreamRes.body as unknown as import('stream/web').ReadableStream,
      );
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.destroy();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.end('Upstream proxy error');
      } else if (!res.writableEnded) {
        res.destroy();
      }
    }
  });

  // Non-blocking background warm-up so the very first new-tab TTS request returns in ~1-3s
  setTimeout(() => {
    getServerKokoroTts().catch(() => {});
  }, 1500);
}

function devEdgeProxyPlugin(): Plugin {
  return {
    name: 'dev-edge-proxy',
    configureServer(server) {
      attachDevEdgeProxy(server.middlewares);
    },
    configurePreviewServer(server) {
      attachDevEdgeProxy(server.middlewares);
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      devEdgeProxyPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(ROOT_DIR, 'dist');
          const srcAssets = path.resolve(ROOT_DIR, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, '.'),
      },
    },
    worker: {
      format: 'es' as const,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
