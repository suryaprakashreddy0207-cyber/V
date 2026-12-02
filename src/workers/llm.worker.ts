import { pipeline, TextStreamer, type ProgressCallback } from "@huggingface/transformers";

type TextGenPipeline = Awaited<ReturnType<typeof pipeline<"text-generation">>>;

let generator: TextGenPipeline | null = null;
let loadPromise: Promise<TextGenPipeline> | null = null;
let loadedModelId = "onnx-community/Qwen2.5-0.5B-Instruct";
let activeDevice: "webgpu" | "wasm" = "wasm";

async function detectDevice(): Promise<"webgpu" | "wasm"> {
  try {
    const nav = self.navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } };
    if (nav.gpu) {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) return "webgpu";
    }
  } catch {
    // Fallback cleanly to WASM
  }
  return "wasm";
}

async function ensureLlmLoaded(modelId = loadedModelId): Promise<TextGenPipeline> {
  if (generator && loadedModelId === modelId) return generator;
  if (loadPromise && loadedModelId === modelId) return loadPromise;

  loadedModelId = modelId;
  loadPromise = (async () => {
    self.postMessage({
      type: "status",
      status: "loading",
      progress: 0,
      modelId,
      detail: `Loading ${modelId.split("/")[1]} weights...`,
    });

    const preferred = await detectDevice();
    const progress_callback: ProgressCallback = (info) => {
      if ("progress" in info && typeof info.progress === "number") {
        const file = "file" in info ? info.file : undefined;
        self.postMessage({
          type: "status",
          status: "loading",
          progress: Math.round(info.progress),
          modelId,
          detail: file ? `Downloading ${file}` : "Loading neural model weights...",
        });
      }
    };

    try {
      activeDevice = preferred;
      generator = await pipeline("text-generation", modelId, {
        device: preferred,
        dtype: "q4",
        progress_callback,
      });
    } catch {
      activeDevice = "wasm";
      generator = await pipeline("text-generation", modelId, {
        device: "wasm",
        dtype: "q4",
        progress_callback,
      });
    }

    self.postMessage({
      type: "status",
      status: "ready",
      progress: 100,
      modelId,
      device: activeDevice,
      detail: `${modelId.split("/")[1]} ready (${activeDevice.toUpperCase()})`,
    });

    return generator;
  })();

  try {
    return await loadPromise;
  } catch (err) {
    loadPromise = null;
    throw err;
  }
}

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data as
    | { type: "load"; modelId?: string }
    | {
        type: "generate";
        requestId: string;
        messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
        maxNewTokens?: number;
        streamTokens?: boolean;
      };

  if (msg.type === "load") {
    try {
      await ensureLlmLoaded(msg.modelId || loadedModelId);
    } catch (err) {
      self.postMessage({
        type: "status",
        status: "error",
        detail: err instanceof Error ? err.message : "Failed to load local neural model",
      });
    }
    return;
  }

  if (msg.type === "generate") {
    try {
      const gen = await ensureLlmLoaded();
      let fullReply = "";

      const streamer = new TextStreamer(gen.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (tokenText: string) => {
          fullReply += tokenText;
          if (msg.streamTokens !== false) {
            self.postMessage({
              type: "token",
              requestId: msg.requestId,
              token: tokenText,
              text: fullReply,
            });
          }
        },
      });

      const output = await gen(msg.messages, {
        max_new_tokens: msg.maxNewTokens ?? 220,
        do_sample: true,
        temperature: 0.65,
        top_p: 0.9,
        streamer,
      });

      let finalText = fullReply.trim();
      if (!finalText && Array.isArray(output) && output.length > 0) {
        const first = output[0] as { generated_text?: unknown };
        const genText = first?.generated_text;
        if (Array.isArray(genText)) {
          const last = genText[genText.length - 1] as { content?: string } | undefined;
          finalText = (last?.content ?? "").trim();
        } else if (typeof genText === "string") {
          finalText = genText.trim();
        }
      }

      self.postMessage({
        type: "complete",
        requestId: msg.requestId,
        text: finalText,
      });
    } catch (err) {
      self.postMessage({
        type: "error",
        requestId: msg.requestId,
        message: err instanceof Error ? err.message : "Local LLM generation failed.",
      });
    }
  }
};
