// Tiny 44-byte valid silent mono WAV data URI to bless/unlock HTMLAudioElement synchronously on user tap
const SILENT_WAV_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

let sharedAudioEl: HTMLAudioElement | null = null;
let audioUnlocked = false;

export function getSharedAudioElement(): HTMLAudioElement | null {
  if (typeof window === "undefined" || typeof Audio === "undefined") return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = "auto";
    sharedAudioEl.setAttribute("playsinline", "true");
    sharedAudioEl.setAttribute("webkit-playsinline", "true");
  }
  return sharedAudioEl;
}

/**
 * Unlocks an HTMLAudioElement synchronously inside a user tap/click handler so
 * subsequent async audio.play() calls (after TTS synthesis completes) succeed on
 * iOS Safari and Android Chrome without NotAllowedError autoplay blocks.
 */
export function unlockAudioElementOnGesture(el: HTMLAudioElement | null): void {
  if (!el) return;
  try {
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    if (!el.paused) {
      el.pause();
    }
    const hadRealSrc = Boolean(el.src && el.src !== SILENT_WAV_URI);
    if (hadRealSrc) {
      return;
    }
    const wasMuted = el.muted;
    el.muted = true;
    el.src = SILENT_WAV_URI;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          // Only pause silent primer if caller hasn't already assigned a real track URL
          if (el.src === SILENT_WAV_URI) {
            el.pause();
          }
          el.muted = wasMuted;
        })
        .catch(() => {
          el.muted = wasMuted;
        });
    } else if (el.src === SILENT_WAV_URI) {
      el.pause();
      el.muted = wasMuted;
    }
  } catch {
    // Ignore unsupported environments
  }
}

export function unlockSharedAudioOnGesture(): void {
  if (typeof window === "undefined") return;
  const el = getSharedAudioElement();
  if (!el) return;
  if (!audioUnlocked || (el.paused && (!el.src || el.src === SILENT_WAV_URI))) {
    audioUnlocked = true;
    unlockAudioElementOnGesture(el);
  }
}
