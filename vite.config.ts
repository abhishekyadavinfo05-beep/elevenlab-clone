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
      const isTextAsset =
        lowerPath.endsWith('.mjs') ||
        lowerPath.endsWith('.js') ||
        lowerPath.endsWith('.json');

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

      if (isTextAsset && upstreamRes.ok && req.method === 'GET') {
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
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
