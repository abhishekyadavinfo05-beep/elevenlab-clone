export interface CloudLipSyncModelOption {
  id: string;
  name: string;
  subtitle: string;
  supportsVideoInput: boolean;
  resolutions: string[];
  defaultResolution: string;
}

export const CLOUD_LIPSYNC_MODELS: CloudLipSyncModelOption[] = [
  {
    id: "infinitetalk-image-to-video",
    name: "Infinite Talk",
    subtitle: "Natural full-face & upper-body talking presenter",
    supportsVideoInput: false,
    resolutions: ["480p", "720p"],
    defaultResolution: "720p",
  },
  {
    id: "wan2.2-speech-to-video",
    name: "Wan 2.2 Speech-to-Video",
    subtitle: "Fluid cinematic expression & head motion",
    supportsVideoInput: false,
    resolutions: ["480p", "720p"],
    defaultResolution: "720p",
  },
  {
    id: "ltx-2.3-lipsync",
    name: "LTX 2.3 Lipsync",
    subtitle: "Sharp HD lip articulation & studio lighting",
    supportsVideoInput: true,
    resolutions: ["480p", "720p", "1080p"],
    defaultResolution: "720p",
  },
  {
    id: "omni-human",
    name: "OmniHuman Studio",
    subtitle: "Expressive character talking video",
    supportsVideoInput: false,
    resolutions: ["480p", "720p"],
    defaultResolution: "720p",
  },
];

export interface MuapiStatusResponse {
  configured: boolean;
}

export async function checkMuapiStatus(): Promise<MuapiStatusResponse> {
  try {
    const res = await fetch("/api/muapi/status", {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { configured: false };
    const data = (await res.json()) as Partial<MuapiStatusResponse>;
    return { configured: Boolean(data.configured) };
  } catch {
    return { configured: false };
  }
}

async function uploadMediaBlob(
  blob: Blob,
  filename: string,
  abortSignal?: AbortSignal
): Promise<string> {
  const formData = new FormData();
  formData.append("file", blob, filename);

  const res = await fetch("/api/muapi/upload", {
    method: "POST",
    body: formData,
    signal: abortSignal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Cloud media upload failed (${res.status}): ${errText.slice(0, 140)}`);
  }

  const data = (await res.json()) as {
    url?: string;
    file_url?: string;
    data?: { url?: string };
  };
  const fileUrl = data.url || data.file_url || data.data?.url;
  if (!fileUrl) {
    throw new Error("Cloud upload succeeded without returning a media URL.");
  }
  return fileUrl;
}

export async function runCloudLipSync(params: {
  model: string;
  imageBlob?: Blob;
  videoBlob?: Blob;
  audioBlob: Blob;
  prompt?: string;
  resolution?: string;
  onProgress?: (pct: number, text: string) => void;
  abortSignal?: AbortSignal;
}): Promise<{ videoUrl: string; blob: Blob }> {
  const {
    model,
    imageBlob,
    videoBlob,
    audioBlob,
    prompt,
    resolution,
    onProgress,
    abortSignal,
  } = params;

  onProgress?.(12, "Uploading portrait & voice track to Cloud Studio...");

  const [audioUrl, visualUrl] = await Promise.all([
    uploadMediaBlob(audioBlob, `voice-${Date.now()}.wav`, abortSignal),
    videoBlob
      ? uploadMediaBlob(videoBlob, `avatar-${Date.now()}.mp4`, abortSignal)
      : imageBlob
        ? uploadMediaBlob(imageBlob, `portrait-${Date.now()}.png`, abortSignal)
        : Promise.reject(new Error("Portrait image or video is required.")),
  ]);

  if (abortSignal?.aborted) throw new Error("Cloud generation cancelled.");
  onProgress?.(28, `Starting ${model} render job...`);

  const submitRes = await fetch("/api/muapi/lipsync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      audio_url: audioUrl,
      ...(videoBlob ? { video_url: visualUrl } : { image_url: visualUrl }),
      ...(prompt ? { prompt } : {}),
      ...(resolution ? { resolution } : {}),
    }),
    signal: abortSignal,
  });

  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => "");
    throw new Error(`Cloud render failed (${submitRes.status}): ${errText.slice(0, 160)}`);
  }

  const submitData = (await submitRes.json()) as {
    request_id?: string;
    id?: string;
    url?: string;
    outputs?: string[];
  };

  let outputUrl = submitData.outputs?.[0] || submitData.url;
  const requestId = submitData.request_id || submitData.id;

  if (!outputUrl) {
    if (!requestId) {
      throw new Error("Cloud studio returned neither output video nor job ID.");
    }

    for (let attempt = 1; attempt <= 180; attempt++) {
      if (abortSignal?.aborted) throw new Error("Cloud generation cancelled.");
      await new Promise<void>((resolve, reject) => {
        const t = window.setTimeout(resolve, 2500);
        abortSignal?.addEventListener(
          "abort",
          () => {
            window.clearTimeout(t);
            reject(new Error("Cloud generation cancelled."));
          },
          { once: true }
        );
      });

      const pct = Math.min(92, 32 + Math.round((attempt / 60) * 60));
      onProgress?.(pct, `Rendering Cloud Studio HD video (${attempt * 2.5}s)...`);

      const pollRes = await fetch(`/api/muapi/result/${encodeURIComponent(requestId)}`, {
        signal: abortSignal,
      });
      if (!pollRes.ok) continue;

      const result = (await pollRes.json()) as {
        status?: string;
        outputs?: string[];
        url?: string;
        output?: { url?: string };
        error?: string;
      };

      const status = String(result.status || "").toLowerCase();
      if (status === "failed" || status === "error") {
        throw new Error(result.error || "Cloud video generation failed.");
      }

      outputUrl = result.outputs?.[0] || result.url || result.output?.url;
      if (outputUrl || status === "completed" || status === "succeeded") {
        break;
      }
    }
  }

  if (!outputUrl) {
    throw new Error("Cloud Studio timed out waiting for rendered video.");
  }

  onProgress?.(96, "Downloading rendered HD MP4...");
  const mediaRes = await fetch(outputUrl, { signal: abortSignal });
  if (!mediaRes.ok) {
    throw new Error(`Could not fetch rendered video (${mediaRes.status}).`);
  }
  const blob = await mediaRes.blob();
  onProgress?.(100, "Cloud HD video ready");
  return { videoUrl: outputUrl, blob };
}
