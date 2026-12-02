import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, ArrowUp, AudioLines, Mic, MicOff, Plus, SlidersHorizontal, X } from "lucide-react";
import { TtsStudioView } from "./components/TtsStudioView";
import { OrbState, VoiceOrb } from "./components/VoiceOrb";
import { DrawerTab, VoiceSettingsModal, WorkspaceDrawer } from "./components/WorkspaceDrawer";
import { AcousticAudioEngine, encodeWavBlob } from "./lib/audioEngine";
import {
  ChatMessage,
  EngineMode,
  GeneratedTtsClip,
  GroundingLink,
  KokoroVoiceId,
  ModelStats,
  PersonaId,
  ToolLogItem,
  WorkerLoadState,
  WorkspaceSnapshot,
} from "./types";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_ACTIONS = [
  "What's the weather in Tokyo? Save a note.",
  "Set a 2 minute focus timer",
  "Search who invented neural speech synthesis",
  "Calculate (1450 * 0.18) + 250",
];

function buildLocalLlmPrompt(persona: PersonaId): string {
  const tone =
    persona === "grok_sharp"
      ? "Be witty, candid, and direct like Grok Voice."
      : persona === "researcher"
      ? "Be analytical and clear."
      : persona === "operator"
      ? "Be crisp and action-oriented."
      : "Be warm, natural, and conversational like ChatGPT Voice.";

  return `${tone} Speak in 1 to 3 short human sentences using contractions, with zero markdown.
If a real tool is needed, output ONLY <tool_call>{"name":"...","arguments":{...}}</tool_call>.
Tools: search_web, get_weather, read_url, create_task, complete_task, list_tasks, save_note, set_timer, calculate, get_current_datetime.`;
}

export default function App() {
  const [primaryView, setPrimaryView] = useState<"assistant" | "tts">("assistant");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("conversation");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);

  const [selectedVoice, setSelectedVoice] = useState<KokoroVoiceId>("af_heart");
  const [selectedPersona, setSelectedPersona] = useState<PersonaId>("conversational");
  const [engineMode, setEngineMode] = useState<EngineMode>("hybrid");
  const [speechRate, setSpeechRate] = useState(1.0);

  const [ttsStatus, setTtsStatus] = useState<WorkerLoadState>("idle");
  const [ttsProgress, setTtsProgress] = useState(0);
  const [ttsDetail, setTtsDetail] = useState("");

  const [llmStatus, setLlmStatus] = useState<WorkerLoadState>("idle");
  const [llmProgress, setLlmProgress] = useState(0);
  const [llmDetail, setLlmDetail] = useState("");

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [voiceModeActive, setVoiceModeActive] = useState(false);

  const [inputText, setInputText] = useState("");
  const [interimCaption, setInterimCaption] = useState("");
  const [spokenCaption, setSpokenCaption] = useState("");
  const [lastGroundingLinks, setLastGroundingLinks] = useState<GroundingLink[]>([]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [toolLogs, setToolLogs] = useState<ToolLogItem[]>([]);
  const [clips, setClips] = useState<GeneratedTtsClip[]>([]);
  const [modelStats, setModelStats] = useState<ModelStats | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot>({
    tasks: [],
    notes: [],
    timers: [],
  });

  const audioEngineRef = useRef<AcousticAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new AcousticAudioEngine();
  }
  const audioEngine = audioEngineRef.current;

  const ttsWorkerRef = useRef<Worker | null>(null);
  const llmWorkerRef = useRef<Worker | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceModeRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isThinkingRef = useRef(false);
  const ttsStatusRef = useRef<WorkerLoadState>("idle");
  const messagesRef = useRef<ChatMessage[]>([]);

  const speakResolversRef = useRef(new Map<string, () => void>());
  const clipResolversRef = useRef(
    new Map<
      string,
      {
        resolve: (data: { samples: Float32Array; sampleRate: number }) => void;
        reject: (err: Error) => void;
      }
    >()
  );
  const llmResolversRef = useRef(
    new Map<
      string,
      {
        onToken: (text: string) => void;
        resolve: (text: string) => void;
        reject: (err: Error) => void;
      }
    >()
  );

  useEffect(() => {
    voiceModeRef.current = voiceModeActive;
  }, [voiceModeActive]);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  useEffect(() => {
    isThinkingRef.current = isThinking;
  }, [isThinking]);

  useEffect(() => {
    ttsStatusRef.current = ttsStatus;
  }, [ttsStatus]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Hydrate workspace and trained Python AI model stats from backend
  useEffect(() => {
    void fetch("/api/workspace")
      .then((res) => res.json())
      .then((data: WorkspaceSnapshot) => {
        if (data && Array.isArray(data.tasks)) {
          setWorkspace(data);
        }
      })
      .catch(() => {});

    void fetch("/api/model/stats")
      .then((res) => res.json())
      .then((stats: ModelStats) => {
        if (stats && stats.modelName) {
          setModelStats(stats);
        }
      })
      .catch(() => {});
  }, []);

  // Initialize Kokoro-82M TTS Worker & Qwen2.5 LLM Worker
  useEffect(() => {
    const ttsWorker = new Worker(new URL("./workers/tts.worker.ts", import.meta.url), {
      type: "module",
    });

    ttsWorker.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | {
            type: "status";
            status: WorkerLoadState;
            progress?: number;
            detail?: string;
          }
        | {
            type: "audio_chunk";
            requestId: string;
            sampleRate: number;
            samples: Float32Array;
          }
        | { type: "speak_complete"; requestId: string }
        | {
            type: "clip_complete";
            requestId: string;
            sampleRate: number;
            samples: Float32Array;
          }
        | { type: "error"; requestId?: string; message: string };

      if (msg.type === "status") {
        setTtsStatus(msg.status);
        if (typeof msg.progress === "number") setTtsProgress(msg.progress);
        if (msg.detail) setTtsDetail(msg.detail);
      } else if (msg.type === "audio_chunk") {
        setIsSpeaking(true);
        audioEngine.enqueuePcmChunk(msg.samples, msg.sampleRate, () => {
          setIsSpeaking(false);
        });
      } else if (msg.type === "speak_complete") {
        const res = speakResolversRef.current.get(msg.requestId);
        if (res) {
          speakResolversRef.current.delete(msg.requestId);
          res();
        }
        if (!audioEngine.isSpeaking()) {
          setIsSpeaking(false);
        }
      } else if (msg.type === "clip_complete") {
        const pending = clipResolversRef.current.get(msg.requestId);
        if (pending) {
          clipResolversRef.current.delete(msg.requestId);
          pending.resolve({ samples: msg.samples, sampleRate: msg.sampleRate });
        }
      } else if (msg.type === "error") {
        setIsSpeaking(false);
        if (msg.requestId) {
          const speakRes = speakResolversRef.current.get(msg.requestId);
          if (speakRes) {
            speakResolversRef.current.delete(msg.requestId);
            speakRes();
          }
          const clipPending = clipResolversRef.current.get(msg.requestId);
          if (clipPending) {
            clipResolversRef.current.delete(msg.requestId);
            clipPending.reject(new Error(msg.message));
          }
        }
      }
    };

    ttsWorkerRef.current = ttsWorker;
    ttsWorker.postMessage({ type: "load" });

    const llmWorker = new Worker(new URL("./workers/llm.worker.ts", import.meta.url), {
      type: "module",
    });

    llmWorker.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | {
            type: "status";
            status: WorkerLoadState;
            progress?: number;
            detail?: string;
          }
        | { type: "token"; requestId: string; text: string }
        | { type: "complete"; requestId: string; text: string }
        | { type: "error"; requestId?: string; message: string };

      if (msg.type === "status") {
        setLlmStatus(msg.status);
        if (typeof msg.progress === "number") setLlmProgress(msg.progress);
        if (msg.detail) setLlmDetail(msg.detail);
      } else if (msg.type === "token") {
        llmResolversRef.current.get(msg.requestId)?.onToken(msg.text);
      } else if (msg.type === "complete") {
        const pending = llmResolversRef.current.get(msg.requestId);
        if (pending) {
          llmResolversRef.current.delete(msg.requestId);
          pending.resolve(msg.text);
        }
      } else if (msg.type === "error" && msg.requestId) {
        const pending = llmResolversRef.current.get(msg.requestId);
        if (pending) {
          llmResolversRef.current.delete(msg.requestId);
          pending.reject(new Error(msg.message));
        }
      }
    };

    llmWorkerRef.current = llmWorker;

    return () => {
      ttsWorker.terminate();
      llmWorker.terminate();
      audioEngine.stopPlayback();
    };
  }, [audioEngine]);

  const stopSpeaking = useCallback(() => {
    ttsWorkerRef.current?.postMessage({ type: "cancel" });
    audioEngine.stopPlayback();
    setIsSpeaking(false);
    isSpeakingRef.current = false;
  }, [audioEngine]);

  const stopRecognition = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    setIsListening(false);
  }, []);

  /**
   * Speaks immediately: uses Kokoro-82M 24 kHz neural TTS when ready, or falls back
   * instantaneously to the device's natural human voice while Kokoro weights load.
   */
  const speakText = useCallback(
    async (text: string, voice: KokoroVoiceId) => {
      const clean = text.trim();
      if (!clean) return;

      setSpokenCaption(clean);
      const effectiveSpeed =
        selectedPersona === "grok_sharp" ? Math.min(1.3, speechRate * 1.06) : speechRate;

      if (ttsStatusRef.current === "ready" && ttsWorkerRef.current) {
        const requestId = `spk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        setIsSpeaking(true);
        isSpeakingRef.current = true;

        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            speakResolversRef.current.delete(requestId);
            resolve();
          };
          const timeout = window.setTimeout(finish, 18000);
          speakResolversRef.current.set(requestId, () => {
            window.clearTimeout(timeout);
            finish();
          });

          ttsWorkerRef.current!.postMessage({
            type: "stream_speak",
            requestId,
            text: clean,
            voice,
            speed: effectiveSpeed,
          });
        });

        // Wait briefly for remaining AudioBufferSourceNodes to finish playing
        await new Promise<void>((resolve) => {
          const check = () => {
            if (!audioEngine.isSpeaking()) {
              setIsSpeaking(false);
              isSpeakingRef.current = false;
              resolve();
            } else {
              window.setTimeout(check, 120);
            }
          };
          check();
        });
        return;
      }

      // Instant zero-latency speech while Kokoro-82M downloads
      setIsSpeaking(true);
      isSpeakingRef.current = true;
      try {
        await audioEngine.speakWithBrowserVoice(clean, voice, effectiveSpeed);
      } finally {
        setIsSpeaking(false);
        isSpeakingRef.current = false;
      }
    },
    [audioEngine, selectedPersona, speechRate]
  );

  const runLocalLlm = useCallback(
    (
      llmMessages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
      onToken: (text: string) => void
    ) => {
      if (!llmWorkerRef.current) {
        return Promise.reject(new Error("Local AI worker unavailable."));
      }
      const requestId = `llm_${Date.now().toString(36)}`;
      return new Promise<string>((resolve, reject) => {
        llmResolversRef.current.set(requestId, { onToken, resolve, reject });
        llmWorkerRef.current!.postMessage({
          type: "generate",
          requestId,
          messages: llmMessages,
          maxNewTokens: 200,
          streamTokens: true,
        });
      });
    },
    []
  );

  const startRecognitionRef = useRef<() => void>(() => {});

  const handleSend = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || isThinkingRef.current) return;

      audioEngine.unlock();
      stopSpeaking();
      stopRecognition();

      setInputText("");
      setInterimCaption("");
      setLastGroundingLinks([]);
      setStatusNotice(null);
      setIsThinking(true);
      isThinkingRef.current = true;

      const userMsg: ChatMessage = {
        id: `msg_${Date.now().toString(36)}`,
        role: "user",
        content: text,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setMessages((prev) => [...prev, userMsg]);

      const historyPayload = messagesRef.current.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      try {
        let finalReply = "";
        let engineLabel = "Python AI + Web Search";
        const groundingLinks: GroundingLink[] = [];
        const collectedTools: ToolLogItem[] = [];

        const shouldUseLocalLlm =
          (engineMode === "local_llm" || (engineMode === "hybrid" && llmStatus === "ready")) &&
          llmStatus === "ready";

        if (shouldUseLocalLlm) {
          engineLabel = "Qwen2.5-0.5B + Web Search";

          // First query Python AI model & live web search so local Qwen2.5 is grounded
          let preContextNotes: string[] = [];
          let directHandled = false;
          try {
            const ctxRes = await fetch("/api/agent/context", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ message: text }),
            });
            const ctxData = (await ctxRes.json()) as {
              directResponse?: {
                reply?: string;
                toolLogs?: ToolLogItem[];
                groundingLinks?: GroundingLink[];
                engine?: string;
                modelStats?: ModelStats;
                workspace?: WorkspaceSnapshot;
              } | null;
              preContextNotes?: string[];
              toolLogs?: ToolLogItem[];
              groundingLinks?: GroundingLink[];
              workspace?: WorkspaceSnapshot;
            };
            if (ctxData.directResponse) {
              directHandled = true;
              finalReply = ctxData.directResponse.reply || "Model updated.";
              engineLabel = ctxData.directResponse.engine || "Vespera Trained AI Model";
              if (ctxData.directResponse.modelStats) setModelStats(ctxData.directResponse.modelStats);
              if (ctxData.directResponse.workspace) setWorkspace(ctxData.directResponse.workspace);
            } else {
              preContextNotes = ctxData.preContextNotes ?? [];
              if (ctxData.toolLogs?.length) {
                collectedTools.push(...ctxData.toolLogs);
                setToolLogs((prev) => [...ctxData.toolLogs!, ...prev]);
              }
              if (ctxData.groundingLinks?.length) groundingLinks.push(...ctxData.groundingLinks);
              if (ctxData.workspace) setWorkspace(ctxData.workspace);
            }
          } catch {
            // Proceed offline with Qwen2.5
          }

          if (!directHandled) {
            const userPrompt =
              preContextNotes.length > 0
                ? `${text}\n\nLive verified context:\n${preContextNotes.join("\n")}\nAnswer naturally in 1-3 short spoken sentences based on these facts.`
                : text;

            const llmMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
              { role: "system", content: buildLocalLlmPrompt(selectedPersona) },
              ...historyPayload,
              { role: "user", content: userPrompt },
            ];
            let rawOutput = await runLocalLlm(llmMessages, (partial) => {
              if (!partial.includes("<tool_call>")) {
                setSpokenCaption(partial);
              }
            });
            const toolMatch = rawOutput.match(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/i);
            if (toolMatch) {
              try {
                const parsed = JSON.parse(toolMatch[1]) as {
                  name?: string;
                  arguments?: Record<string, unknown>;
                };
                if (parsed.name) {
                  const res = await fetch("/api/tools/execute", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name: parsed.name, args: parsed.arguments ?? {} }),
                  });
                  const toolData = (await res.json()) as {
                    result?: Record<string, unknown>;
                    groundingLinks?: GroundingLink[];
                    durationMs?: number;
                    workspace?: WorkspaceSnapshot;
                  };
                  if (toolData.workspace) setWorkspace(toolData.workspace);
                  if (toolData.groundingLinks) groundingLinks.push(...toolData.groundingLinks);
                  const logItem: ToolLogItem = {
                    id: `tool_${Date.now().toString(36)}`,
                    name: parsed.name,
                    args: parsed.arguments ?? {},
                    status: "completed",
                    durationMs: toolData.durationMs ?? 0,
                    output: toolData.result ?? {},
                  };
                  collectedTools.push(logItem);
                  setToolLogs((prev) => [logItem, ...prev]);

                  llmMessages.push({ role: "assistant", content: rawOutput });
                  llmMessages.push({
                    role: "user",
                    content: `Tool returned ${JSON.stringify(
                      toolData.result
                    )}. Speak the final answer naturally in 1-2 human sentences.`,
                  });
                  rawOutput = await runLocalLlm(llmMessages, (partial) => setSpokenCaption(partial));
                }
              } catch {
                // Keep raw output
              }
            }
            finalReply =
              rawOutput.replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "").trim() || "Done.";
          }
        } else {
          // Python 3.11 AI Model + Live Multi-Source Web Search
          const res = await fetch("/api/agent/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: text,
              history: historyPayload,
              persona: selectedPersona,
            }),
          });
          const data = (await res.json()) as {
            reply?: string;
            toolLogs?: ToolLogItem[];
            groundingLinks?: GroundingLink[];
            workspace?: WorkspaceSnapshot;
            modelStats?: ModelStats;
            engine?: string;
            error?: string;
          };
          if (!res.ok || data.error) {
            throw new Error(data.error || "Python assistant unavailable");
          }
          finalReply = data.reply || "I heard you—say that again?";
          engineLabel = data.engine || "Python AI + Web Search";
          if (data.toolLogs?.length) {
            collectedTools.push(...data.toolLogs);
            setToolLogs((prev) => [...data.toolLogs!, ...prev]);
          }
          if (data.groundingLinks?.length) {
            groundingLinks.push(...data.groundingLinks);
          }
          if (data.workspace) {
            setWorkspace(data.workspace);
          }
          if (data.modelStats) {
            setModelStats(data.modelStats);
          }
        }

        if (groundingLinks.length > 0) {
          setLastGroundingLinks(groundingLinks.slice(0, 3));
        }

        setMessages((prev) => [
          ...prev,
          {
            id: `msg_${Date.now().toString(36)}_a`,
            role: "assistant",
            content: finalReply,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            engineLabel,
            groundingLinks,
            toolCalls: collectedTools,
          },
        ]);

        setIsThinking(false);
        isThinkingRef.current = false;

        await speakText(finalReply, selectedVoice);
      } catch (err) {
        setIsThinking(false);
        isThinkingRef.current = false;
        const msg = err instanceof Error ? err.message : "Could not reach assistant.";
        setStatusNotice(msg);
      } finally {
        if (voiceModeRef.current && !isSpeakingRef.current) {
          startRecognitionRef.current();
        }
      }
    },
    [
      audioEngine,
      engineMode,
      llmStatus,
      runLocalLlm,
      selectedPersona,
      selectedVoice,
      speakText,
      stopRecognition,
      stopSpeaking,
    ]
  );

  const startSpeechRecognition = useCallback(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceModeActive(false);
      voiceModeRef.current = false;
      setIsListening(false);
      setStatusNotice("Live mic requires Chrome or Edge. You can type below anytime.");
      return;
    }

    if (recognitionRef.current) return;

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let interim = "";
      let finalChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const r = event.results[i];
        const t = r[0]?.transcript ?? "";
        if (r.isFinal) finalChunk += t;
        else interim += t;
      }

      if (interim.trim()) setInterimCaption(interim.trim());
      if (finalChunk.trim()) {
        setInterimCaption("");
        void handleSend(finalChunk.trim());
      }
    };

    recognition.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        setStatusNotice("Microphone access blocked. Type below or allow mic permission.");
        setVoiceModeActive(false);
        voiceModeRef.current = false;
        setIsListening(false);
        recognitionRef.current = null;
      }
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      if (voiceModeRef.current && !isSpeakingRef.current && !isThinkingRef.current) {
        try {
          window.setTimeout(() => {
            if (voiceModeRef.current && !isSpeakingRef.current && !isThinkingRef.current) {
              startRecognitionRef.current();
            }
          }, 180);
        } catch {
          setIsListening(false);
        }
      } else {
        setIsListening(false);
      }
    };

    try {
      recognitionRef.current = recognition;
      setIsListening(true);
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setIsListening(false);
    }
  }, [handleSend]);

  useEffect(() => {
    startRecognitionRef.current = startSpeechRecognition;
  }, [startSpeechRecognition]);

  const startVoiceConversation = useCallback(async () => {
    audioEngine.unlock();
    setStatusNotice(null);
    setVoiceModeActive(true);
    voiceModeRef.current = true;

    if (messagesRef.current.length === 0) {
      const greeting =
        selectedPersona === "grok_sharp"
          ? "Hey! I'm online and listening. What are we tackling?"
          : "Hey! I'm here and listening. What's on your mind?";
      setMessages([
        {
          id: `msg_${Date.now().toString(36)}_greet`,
          role: "assistant",
          content: greeting,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          engineLabel: "Vespera Voice",
        },
      ]);
      await speakText(greeting, selectedVoice);
    }

    if (voiceModeRef.current && !isThinkingRef.current && !isSpeakingRef.current) {
      startSpeechRecognition();
    }
  }, [audioEngine, selectedPersona, selectedVoice, speakText, startSpeechRecognition]);

  const endVoiceConversation = useCallback(() => {
    setVoiceModeActive(false);
    voiceModeRef.current = false;
    stopSpeaking();
    stopRecognition();
    setInterimCaption("");
  }, [stopRecognition, stopSpeaking]);

  const handleOrbClick = () => {
    audioEngine.unlock();
    if (isSpeaking) {
      stopSpeaking();
      if (voiceModeActive) {
        startSpeechRecognition();
      }
      return;
    }
    if (voiceModeActive) {
      endVoiceConversation();
    } else {
      void startVoiceConversation();
    }
  };

  const handleMicToggle = () => {
    audioEngine.unlock();
    if (isListening || voiceModeActive) {
      endVoiceConversation();
    } else {
      void startVoiceConversation();
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    void handleSend(inputText);
  };

  const synthesizeStudioClip = useCallback(
    async (
      segments: Array<{ text: string; voice: KokoroVoiceId }>,
      speed: number,
      title: string,
      voiceLabel: string
    ): Promise<GeneratedTtsClip> => {
      if (!ttsWorkerRef.current) {
        throw new Error("TTS worker is unavailable.");
      }
      stopSpeaking();
      const requestId = `clip_${Date.now().toString(36)}`;
      const { samples, sampleRate } = await new Promise<{
        samples: Float32Array;
        sampleRate: number;
      }>((resolve, reject) => {
        clipResolversRef.current.set(requestId, { resolve, reject });
        ttsWorkerRef.current!.postMessage({
          type: "synthesize_clip",
          requestId,
          segments,
          speed,
        });
      });

      const wavBlob = encodeWavBlob(samples, sampleRate);
      const wavUrl = URL.createObjectURL(wavBlob);
      const clip: GeneratedTtsClip = {
        id: requestId,
        title,
        text: segments.map((s) => s.text).join(" "),
        voiceLabel,
        speed,
        durationSec: samples.length / sampleRate,
        sampleRate,
        samples,
        wavUrl,
        createdAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setClips((prev) => [clip, ...prev]);
      return clip;
    },
    [stopSpeaking]
  );

  const orbState: OrbState = useMemo(() => {
    if (isSpeaking) return "speaking";
    if (isThinking) return "thinking";
    if (isListening) return "listening";
    return "idle";
  }, [isSpeaking, isThinking, isListening]);

  return (
    <div className="min-h-screen bg-white text-zinc-900 flex flex-col">
      {/* Minimal 2-Button Header matching reference screenshot */}
      <header className="px-4 sm:px-6 pt-4 pb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="w-11 h-11 rounded-full bg-[#F4F4F5] hover:bg-zinc-200/80 flex items-center justify-center text-zinc-900 transition-colors cursor-pointer"
          aria-label="Open menu, transcript, and workspace"
        >
          <svg
            width="18"
            height="12"
            viewBox="0 0 18 12"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M1 2.25H17"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
            <path
              d="M1 9.75H11"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </svg>
        </button>

        {primaryView === "tts" && (
          <button
            type="button"
            onClick={() => setPrimaryView("assistant")}
            className="px-3.5 py-1.5 rounded-full bg-[#F4F4F5] text-xs font-medium text-zinc-700 hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            Back to Voice Orb
          </button>
        )}

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="w-11 h-11 rounded-full bg-[#F4F4F5] hover:bg-zinc-200/80 flex items-center justify-center text-zinc-900 transition-colors cursor-pointer"
          aria-label="Voice and engine settings"
        >
          <SlidersHorizontal className="w-[18px] h-[18px]" />
        </button>
      </header>

      {primaryView === "assistant" ? (
        <main className="flex-1 flex flex-col justify-between items-center px-4 pb-6 pt-4">
          <div className="flex-1 flex flex-col items-center justify-center w-full max-w-lg">
            <VoiceOrb state={orbState} audioEngine={audioEngine} onClick={handleOrbClick} />

            <div className="mt-6 min-h-[48px] text-center px-3">
              {interimCaption ? (
                <p className="text-sm text-zinc-800 italic">“{interimCaption}”</p>
              ) : isThinking ? (
                <p className="text-sm text-blue-600 font-medium">Thinking...</p>
              ) : isSpeaking ? (
                <p className="text-sm text-zinc-600 leading-relaxed line-clamp-3">
                  {spokenCaption}
                </p>
              ) : isListening ? (
                <p className="text-sm text-zinc-500">Listening... speak naturally</p>
              ) : spokenCaption ? (
                <p className="text-sm text-zinc-500 leading-relaxed line-clamp-2">
                  {spokenCaption}
                </p>
              ) : (
                <p className="text-sm text-zinc-400">Tap the orb or mic to start talking</p>
              )}

              {statusNotice && (
                <p className="text-xs text-red-600 mt-2">{statusNotice}</p>
              )}

              {lastGroundingLinks.length > 0 && !isThinking && (
                <div className="mt-2.5 flex flex-wrap items-center justify-center gap-3">
                  {lastGroundingLinks.map((lk, idx) => (
                    <a
                      key={`${lk.uri}-${idx}`}
                      href={lk.uri}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline max-w-[180px]"
                    >
                      <span className="truncate">{lk.title}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Floating Dock matching screenshot */}
          <div className="relative w-full max-w-lg mx-auto">
            {quickMenuOpen && (
              <div className="absolute bottom-16 left-0 w-72 bg-white border border-zinc-200 rounded-2xl shadow-xl p-2 flex flex-col gap-1 z-20">
                {QUICK_ACTIONS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setQuickMenuOpen(false);
                      void handleSend(prompt);
                    }}
                    className="text-left px-3 py-2 rounded-xl text-xs text-zinc-800 hover:bg-[#F4F4F5] transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
                <div className="border-t border-zinc-100 my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setDrawerTab("train");
                    setDrawerOpen(true);
                  }}
                  className="text-left px-3 py-2 rounded-xl text-xs font-semibold text-zinc-900 hover:bg-[#F4F4F5] transition-colors cursor-pointer"
                >
                  Train AI Model & Knowledge
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuickMenuOpen(false);
                    setPrimaryView("tts");
                  }}
                  className="text-left px-3 py-2 rounded-xl text-xs font-semibold text-blue-600 hover:bg-blue-50 transition-colors cursor-pointer"
                >
                  Open Expressive TTS Studio
                </button>
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <form
                onSubmit={handleFormSubmit}
                className="flex-1 bg-[#F4F4F5] rounded-full px-2.5 py-2 flex items-center gap-2 min-w-0"
              >
                <button
                  type="button"
                  onClick={() => setQuickMenuOpen((v) => !v)}
                  className="w-8 h-8 rounded-full hover:bg-zinc-200/70 flex items-center justify-center text-zinc-800 shrink-0 transition-colors cursor-pointer"
                  aria-label="Quick actions"
                >
                  <Plus className="w-[18px] h-[18px]" />
                </button>

                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Ask Vespera"
                  className="flex-1 bg-transparent text-sm text-zinc-900 placeholder:text-zinc-500 focus:outline-none min-w-0 pr-1"
                />

                {inputText.trim().length > 0 && (
                  <button
                    type="submit"
                    disabled={isThinking}
                    className="w-8 h-8 rounded-full bg-zinc-900 text-white flex items-center justify-center shrink-0 hover:bg-zinc-800 disabled:opacity-40 transition-colors cursor-pointer"
                    aria-label="Send message"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
              </form>

              <button
                type="button"
                onClick={handleMicToggle}
                className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isListening || voiceModeActive
                    ? "bg-blue-50 text-blue-600 ring-1 ring-blue-200"
                    : "bg-[#F4F4F5] text-zinc-900 hover:bg-zinc-200/80"
                }`}
                aria-label={isListening ? "Mute microphone" : "Enable microphone"}
              >
                {isListening || voiceModeActive ? (
                  <Mic className="w-5 h-5" />
                ) : (
                  <MicOff className="w-5 h-5" />
                )}
              </button>

              <button
                type="button"
                onClick={
                  isSpeaking || isListening || voiceModeActive
                    ? endVoiceConversation
                    : () => void startVoiceConversation()
                }
                className="w-12 h-12 rounded-full bg-[#09090B] text-white hover:bg-zinc-800 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                aria-label={
                  isSpeaking || isListening || voiceModeActive
                    ? "End voice session"
                    : "Start voice session"
                }
              >
                {isSpeaking || isListening || voiceModeActive ? (
                  <X className="w-5 h-5" />
                ) : (
                  <AudioLines className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>
        </main>
      ) : (
        <main className="flex-1 pb-8">
          <TtsStudioView
            audioEngine={audioEngine}
            ttsStatus={ttsStatus}
            ttsProgress={ttsProgress}
            ttsDetail={ttsDetail}
            onLoadTts={() => ttsWorkerRef.current?.postMessage({ type: "load" })}
            synthesizeStudioClip={synthesizeStudioClip}
            clips={clips}
            onDeleteClip={(id) => {
              setClips((prev) => {
                const target = prev.find((c) => c.id === id);
                if (target) URL.revokeObjectURL(target.wavUrl);
                return prev.filter((c) => c.id !== id);
              });
            }}
          />
        </main>
      )}

      <WorkspaceDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeTab={drawerTab}
        onChangeTab={setDrawerTab}
        primaryView={primaryView}
        onChangePrimaryView={setPrimaryView}
        messages={messages}
        toolLogs={toolLogs}
        workspace={workspace}
        onWorkspaceChange={setWorkspace}
        modelStats={modelStats}
        onModelStatsChange={setModelStats}
        selectedVoice={selectedVoice}
        onReplayText={(text) => {
          audioEngine.unlock();
          void speakText(text, selectedVoice);
        }}
        onNewSession={() => {
          endVoiceConversation();
          setMessages([]);
          setToolLogs([]);
          setSpokenCaption("");
          setLastGroundingLinks([]);
        }}
      />

      <VoiceSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        selectedVoice={selectedVoice}
        onSelectVoice={setSelectedVoice}
        selectedPersona={selectedPersona}
        onSelectPersona={setSelectedPersona}
        engineMode={engineMode}
        onSelectEngineMode={setEngineMode}
        speechRate={speechRate}
        onChangeSpeechRate={setSpeechRate}
        ttsStatus={ttsStatus}
        ttsProgress={ttsProgress}
        ttsDetail={ttsDetail}
        onLoadTts={() => ttsWorkerRef.current?.postMessage({ type: "load" })}
        llmStatus={llmStatus}
        llmProgress={llmProgress}
        llmDetail={llmDetail}
        onLoadLlm={() =>
          llmWorkerRef.current?.postMessage({
            type: "load",
            modelId: "onnx-community/Qwen2.5-0.5B-Instruct",
          })
        }
        onTestVoice={() => {
          audioEngine.unlock();
          setSettingsOpen(false);
          void speakText(
            "Hey! This is how I sound right now. Tap the orb whenever you want to talk.",
            selectedVoice
          );
        }}
        onOpenTrainAi={() => {
          setDrawerTab("train");
          setDrawerOpen(true);
        }}
      />
    </div>
  );
}
