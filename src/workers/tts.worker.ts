import { KokoroTTS, TextSplitterStream } from "kokoro-js";
import type { KokoroVoiceId } from "../types";

let ttsInstance: KokoroTTS | null = null;
let loadPromise: Promise<KokoroTTS> | null = null;
let activeDevice: "webgpu" | "wasm" = "wasm";
let cancelFlag = false;

interface ProgressEvent {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

async function detectPreferredDevice(): Promise<"webgpu" | "wasm"> {
  try {
    const nav = self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
    if (nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return "webgpu";
    }
  } catch {
    // Fall back cleanly to WASM
  }
  return "wasm";
}

async function ensureTtsLoaded(): Promise<KokoroTTS> {
  if (ttsInstance) return ttsInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    self.postMessage({
      type: "status",
      status: "loading",
      progress: 0,
      detail: "Initializing Kokoro-82M neural voice weights...",
    });

    const preferred = await detectPreferredDevice();
    const modelId = "onnx-community/Kokoro-82M-v1.0-ONNX";

    const progressCallback = (info: ProgressEvent) => {
      if (typeof info.progress === "number") {
        self.postMessage({
          type: "status",
          status: "loading",
          progress: Math.round(info.progress),
          detail: info.file ? `Downloading ${info.file}` : "Loading neural voice weights...",
        });
      }
    };

    try {
      activeDevice = preferred;
      ttsInstance = await KokoroTTS.from_pretrained(modelId, {
        dtype: preferred === "webgpu" ? "fp32" : "q8",
        device: preferred,
        progress_callback: progressCallback,
      });
    } catch {
      // Fallback to quantized WASM if WebGPU backend fails on device
      activeDevice = "wasm";
      ttsInstance = await KokoroTTS.from_pretrained(modelId, {
        dtype: "q8",
        device: "wasm",
        progress_callback: progressCallback,
      });
    }

    self.postMessage({
      type: "status",
      status: "ready",
      progress: 100,
      device: activeDevice,
      detail: `Kokoro-82M ready (${activeDevice.toUpperCase()})`,
    });

    return ttsInstance;
  })();

  try {
    return await loadPromise;
  } catch (err) {
    loadPromise = null;
    throw err;
  }
}

function concatFloat32(arrays: Float32Array[]): Float32Array {
  let totalLength = 0;
  for (const arr of arrays) totalLength += arr.length;
  const out = new Float32Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data as
    | { type: "load" }
    | { type: "cancel" }
    | {
        type: "stream_speak";
        requestId: string;
        text: string;
        voice: KokoroVoiceId;
        speed?: number;
      }
    | {
        type: "synthesize_clip";
        requestId: string;
        segments: Array<{ text: string; voice: KokoroVoiceId }>;
        speed?: number;
      };

  if (msg.type === "cancel") {
    cancelFlag = true;
    return;
  }

  if (msg.type === "load") {
    try {
      await ensureTtsLoaded();
    } catch (err) {
      self.postMessage({
        type: "status",
        status: "error",
        detail: err instanceof Error ? err.message : "Failed to load Kokoro-82M",
      });
    }
    return;
  }

  if (msg.type === "stream_speak") {
    cancelFlag = false;
    try {
      const tts = await ensureTtsLoaded();
      const splitter = new TextSplitterStream();
      const stream = tts.stream(splitter, {
        voice: msg.voice,
        speed: msg.speed ?? 1.0,
      });

      splitter.push(msg.text);
      splitter.close();

      for await (const { text: chunkText, audio } of stream) {
        if (cancelFlag) break;
        const pcm = new Float32Array(audio.audio);
        self.postMessage(
          {
            type: "audio_chunk",
            requestId: msg.requestId,
            chunkText,
            sampleRate: audio.sampling_rate,
            samples: pcm,
          },
          { transfer: [pcm.buffer] }
        );
      }

      self.postMessage({
        type: "speak_complete",
        requestId: msg.requestId,
        cancelled: cancelFlag,
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : "TTS synthesis failed.",
      });
    }
    return;
  }

  if (msg.type === "synthesize_clip") {
    cancelFlag = false;
    try {
      const tts = await ensureTtsLoaded();
      const parts: Float32Array[] = [];
      const sampleRate = 24000;
      const pauseSamples = new Float32Array(Math.floor(sampleRate * 0.24));

      for (let i = 0; i < msg.segments.length; i++) {
        if (cancelFlag) break;
        const seg = msg.segments[i];
        const cleanText = seg.text.trim();
        if (!cleanText) continue;

        const stream = tts.stream(cleanText, {
          voice: seg.voice,
          speed: msg.speed ?? 1.0,
        });

        for await (const { audio } of stream) {
          if (cancelFlag) break;
          const pcm = new Float32Array(audio.audio);
          parts.push(pcm);
          const streamCopy = new Float32Array(pcm);
          self.postMessage(
            {
              type: "audio_chunk",
              requestId: msg.requestId,
              sampleRate: audio.sampling_rate,
              samples: streamCopy,
            },
            { transfer: [streamCopy.buffer] }
          );
        }

        if (i < msg.segments.length - 1) {
          parts.push(pauseSamples);
        }
      }

      const fullAudio = concatFloat32(parts);
      self.postMessage(
        {
          type: "clip_complete",
          requestId: msg.requestId,
          sampleRate,
          samples: fullAudio,
          cancelled: cancelFlag,
        },
        { transfer: [fullAudio.buffer] }
      );
    } catch (err) {
      self.postMessage({
        type: "error",
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : "Studio TTS synthesis failed.",
      });
    }
  }
};
