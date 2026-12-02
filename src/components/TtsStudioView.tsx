import { useEffect, useRef, useState } from "react";
import { Download, Loader2, Play, Plus, Square, Trash2, Volume2 } from "lucide-react";
import type { AcousticAudioEngine } from "../lib/audioEngine";
import {
  GeneratedTtsClip,
  KokoroVoiceId,
  VOICE_OPTIONS,
  WorkerLoadState,
} from "../types";

interface DialogueLine {
  id: string;
  speaker: "A" | "B";
  text: string;
}

interface TtsStudioViewProps {
  audioEngine: AcousticAudioEngine;
  ttsStatus: WorkerLoadState;
  ttsProgress: number;
  ttsDetail: string;
  onLoadTts: () => void;
  synthesizeStudioClip: (
    segments: Array<{ text: string; voice: KokoroVoiceId }>,
    speed: number,
    title: string,
    voiceLabel: string
  ) => Promise<GeneratedTtsClip>;
  clips: GeneratedTtsClip[];
  onDeleteClip: (id: string) => void;
}

const SINGLE_PRESETS = [
  {
    label: "ChatGPT Warm Greeting",
    voice: "af_heart" as KokoroVoiceId,
    speed: 1.0,
    text: "Hey! Good to hear from you. Take your time—tell me what you're working on today and we'll break it down step by step.",
  },
  {
    label: "Grok Candid Briefing",
    voice: "am_michael" as KokoroVoiceId,
    speed: 1.08,
    text: "Alright, let's skip the fluff and get straight to the point. Three things actually matter right now, and the first one is latency.",
  },
  {
    label: "Studio Narrator",
    voice: "am_onyx" as KokoroVoiceId,
    speed: 0.95,
    text: "Across the quiet horizon of dawn, acoustic resonance shapes how machines converse—not as cold circuits, but as natural human cadence.",
  },
];

function WaveformPreview({ samples }: { samples: Float32Array | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 520;
    const height = 88;
    canvas.width = width * dpr;
    canvas.height = height * dpr;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const bars = 88;
    const gap = 2;
    const barWidth = Math.max(2, (width - gap * (bars - 1)) / bars);

    if (!samples || samples.length === 0) {
      ctx.fillStyle = "rgba(9, 9, 11, 0.14)";
      for (let i = 0; i < bars; i++) {
        const x = i * (barWidth + gap);
        ctx.fillRect(x, height / 2 - 2, barWidth, 4);
      }
      ctx.restore();
      return;
    }

    const blockSize = Math.max(1, Math.floor(samples.length / bars));
    for (let i = 0; i < bars; i++) {
      let peak = 0;
      const start = i * blockSize;
      for (let j = 0; j < blockSize && start + j < samples.length; j++) {
        const abs = Math.abs(samples[start + j]);
        if (abs > peak) peak = abs;
      }
      const barH = Math.max(4, Math.min(height - 8, peak * (height - 8) * 1.4));
      const x = i * (barWidth + gap);
      const y = (height - barH) / 2;

      ctx.fillStyle = "#2563EB";
      ctx.fillRect(x, y, barWidth, barH);
    }

    ctx.restore();
  }, [samples]);

  return <canvas ref={canvasRef} className="w-full h-22 block rounded-xl bg-[#F4F4F5]" />;
}

export function TtsStudioView({
  audioEngine,
  ttsStatus,
  ttsProgress,
  ttsDetail,
  onLoadTts,
  synthesizeStudioClip,
  clips,
  onDeleteClip,
}: TtsStudioViewProps) {
  const [mode, setMode] = useState<"single" | "dual">("single");
  const [voiceA, setVoiceA] = useState<KokoroVoiceId>("af_heart");
  const [voiceB, setVoiceB] = useState<KokoroVoiceId>("am_michael");
  const [speed, setSpeed] = useState(1.0);
  const [singleText, setSingleText] = useState(SINGLE_PRESETS[0].text);
  const [dialogueLines, setDialogueLines] = useState<DialogueLine[]>([
    {
      id: "line_1",
      speaker: "A",
      text: "So we finally have natural speech synthesis running directly in the browser with zero cloud lag.",
    },
    {
      id: "line_2",
      speaker: "B",
      text: "Yeah, and the cadence actually sounds like a real late-night conversation instead of a rigid screen reader.",
    },
  ]);

  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthError, setSynthError] = useState<string | null>(null);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [isPlayingClip, setIsPlayingClip] = useState(false);

  const activeClip = clips.find((c) => c.id === activeClipId) ?? clips[0] ?? null;

  const handleSynthesize = async () => {
    audioEngine.unlock();
    setSynthError(null);
    setIsSynthesizing(true);

    try {
      const segments =
        mode === "single"
          ? [{ text: singleText.trim(), voice: voiceA }]
          : dialogueLines
              .filter((l) => l.text.trim().length > 0)
              .map((l) => ({
                text: l.text.trim(),
                voice: l.speaker === "A" ? voiceA : voiceB,
              }));

      if (segments.length === 0 || !segments[0].text) {
        throw new Error("Please enter text to synthesize.");
      }

      const vA = VOICE_OPTIONS.find((v) => v.id === voiceA)?.name ?? voiceA;
      const vB = VOICE_OPTIONS.find((v) => v.id === voiceB)?.name ?? voiceB;
      const voiceLabel = mode === "single" ? vA : `${vA} & ${vB}`;
      const titleText = segments[0].text.slice(0, 42);

      const clip = await synthesizeStudioClip(segments, speed, titleText, voiceLabel);
      setActiveClipId(clip.id);
    } catch (err) {
      setSynthError(err instanceof Error ? err.message : "Synthesis failed.");
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handlePlayClip = (clip: GeneratedTtsClip) => {
    audioEngine.unlock();
    setActiveClipId(clip.id);
    setIsPlayingClip(true);
    audioEngine.playBuffer(clip.samples, clip.sampleRate, 1.0, () => {
      setIsPlayingClip(false);
    });
  };

  const handleStopClip = () => {
    audioEngine.stopPlayback();
    setIsPlayingClip(false);
  };

  const addDialogueLine = () => {
    setDialogueLines((prev) => [
      ...prev,
      {
        id: `line_${Date.now().toString(36)}`,
        speaker: prev.length % 2 === 0 ? "A" : "B",
        text: "",
      },
    ]);
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-2xl bg-[#F4F4F5]">
        <div>
          <h2 className="text-base font-semibold text-zinc-900">
            Neural Text-to-Speech Studio
          </h2>
          <p className="text-xs text-zinc-500">
            Kokoro-82M neural voice synthesis · 24 kHz studio WAV export
          </p>
        </div>

        <div className="flex items-center gap-3">
          {ttsStatus === "ready" ? (
            <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
              {ttsDetail || "Kokoro-82M Ready"}
            </span>
          ) : ttsStatus === "loading" ? (
            <div className="flex items-center gap-2 text-xs text-blue-600 tabular-nums whitespace-nowrap">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Loading Voice {ttsProgress}%</span>
            </div>
          ) : (
            <button
              type="button"
              onClick={onLoadTts}
              className="px-3.5 py-1.5 rounded-full bg-white border border-zinc-200 text-xs font-medium text-zinc-900 hover:border-blue-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Load Neural Voice
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="lg:col-span-7 rounded-2xl bg-white border border-zinc-200 p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[#F4F4F5]">
              <button
                type="button"
                onClick={() => setMode("single")}
                className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === "single"
                    ? "bg-white text-zinc-900 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                Single Voice
              </button>
              <button
                type="button"
                onClick={() => setMode("dual")}
                className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === "dual"
                    ? "bg-white text-zinc-900 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                Dual-Speaker Dialogue
              </button>
            </div>

            {mode === "single" && (
              <div className="flex flex-wrap gap-1.5">
                {SINGLE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setVoiceA(preset.voice);
                      setSpeed(preset.speed);
                      setSingleText(preset.text);
                    }}
                    className="px-2.5 py-1 rounded-full bg-[#F4F4F5] text-xs text-zinc-700 hover:text-zinc-950 hover:bg-zinc-200/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-zinc-500">
                {mode === "single" ? "Voice Persona" : "Speaker A"}
              </span>
              <select
                value={voiceA}
                onChange={(e) => setVoiceA(e.target.value as KokoroVoiceId)}
                className="bg-[#F4F4F5] rounded-xl px-3 py-2 text-xs text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.accent} ({v.toneSample})
                  </option>
                ))}
              </select>
            </label>

            {mode === "dual" && (
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-500">Speaker B</span>
                <select
                  value={voiceB}
                  onChange={(e) => setVoiceB(e.target.value as KokoroVoiceId)}
                  className="bg-[#F4F4F5] rounded-xl px-3 py-2 text-xs text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.accent} ({v.toneSample})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span className="font-medium">Speaking Pace</span>
                <span className="font-mono tabular-nums text-blue-600">
                  {speed.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.45}
                step={0.05}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="accent-blue-600 mt-2 cursor-pointer"
              />
            </label>
          </div>

          {mode === "single" ? (
            <div className="flex flex-col gap-1.5 flex-1">
              <div className="flex items-center justify-between text-xs text-zinc-500">
                <span>Spoken Script</span>
                <span className="font-mono tabular-nums">{singleText.length} chars</span>
              </div>
              <textarea
                value={singleText}
                onChange={(e) => setSingleText(e.target.value)}
                rows={7}
                placeholder="Write anything to speak naturally..."
                className="w-full flex-1 bg-[#F4F4F5] rounded-2xl p-4 text-sm text-zinc-900 leading-relaxed placeholder:text-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 resize-none"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-3 flex-1">
              {dialogueLines.map((line) => (
                <div
                  key={line.id}
                  className="flex items-start gap-2.5 p-3 rounded-2xl bg-[#F4F4F5]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setDialogueLines((prev) =>
                        prev.map((l) =>
                          l.id === line.id
                            ? { ...l, speaker: l.speaker === "A" ? "B" : "A" }
                            : l
                        )
                      )
                    }
                    className={`px-2.5 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                      line.speaker === "A"
                        ? "bg-blue-600 text-white"
                        : "bg-zinc-900 text-white"
                    }`}
                  >
                    Speaker {line.speaker}
                  </button>
                  <textarea
                    value={line.text}
                    onChange={(e) =>
                      setDialogueLines((prev) =>
                        prev.map((l) =>
                          l.id === line.id ? { ...l, text: e.target.value } : l
                        )
                      )
                    }
                    rows={2}
                    placeholder="Enter line..."
                    className="flex-1 bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus-visible:outline-none resize-none"
                  />
                  {dialogueLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDialogueLines((prev) => prev.filter((l) => l.id !== line.id))
                      }
                      className="text-zinc-400 hover:text-red-500 transition-colors cursor-pointer"
                      aria-label="Remove line"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={addDialogueLine}
                className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F4F4F5] text-xs font-medium text-zinc-700 hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Dialogue Turn</span>
              </button>
            </div>
          )}

          {synthError && <p className="text-xs text-red-600">{synthError}</p>}

          <div className="flex items-center justify-end pt-2">
            <button
              type="button"
              onClick={() => void handleSynthesize()}
              disabled={isSynthesizing}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-zinc-900 text-white font-semibold text-sm hover:bg-zinc-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSynthesizing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Synthesizing...</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4" />
                  <span>Synthesize & Stream</span>
                </>
              )}
            </button>
          </div>
        </section>

        <aside className="lg:col-span-5 rounded-2xl bg-white border border-zinc-200 p-5 flex flex-col gap-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">Master Output</h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {activeClip
                ? `${activeClip.voiceLabel} · ${activeClip.durationSec.toFixed(1)}s · 24 kHz WAV`
                : "Synthesize a script to inspect waveform and export WAV"}
            </p>
          </div>

          <WaveformPreview samples={activeClip?.samples ?? null} />

          {activeClip && (
            <div className="flex items-center justify-between gap-3">
              {isPlayingClip ? (
                <button
                  type="button"
                  onClick={handleStopClip}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-50 text-blue-700 text-xs font-semibold hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handlePlayClip(activeClip)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-zinc-900 text-white text-xs font-semibold hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Replay Clip</span>
                </button>
              )}

              <a
                href={activeClip.wavUrl}
                download={`vespera-${activeClip.id}.wav`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F4F5] text-xs font-medium text-zinc-800 hover:bg-zinc-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download WAV</span>
              </a>
            </div>
          )}

          <div className="flex-1 flex flex-col gap-2.5 pt-4 border-t border-zinc-200 overflow-y-auto max-h-[300px]">
            <h4 className="text-xs font-semibold text-zinc-500 tracking-wide">
              Generated Clips ({clips.length})
            </h4>

            {clips.length === 0 ? (
              <p className="text-xs text-zinc-400 py-8 text-center">
                No clips synthesized yet.
              </p>
            ) : (
              clips.map((clip) => (
                <div
                  key={clip.id}
                  className={`p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                    activeClip?.id === clip.id
                      ? "bg-blue-50/50 border-blue-200"
                      : "bg-[#F9FAFB] border-zinc-200"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handlePlayClip(clip)}
                    className="min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <div className="text-sm font-medium text-zinc-900 truncate">
                      {clip.title}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5">
                      <span>{clip.voiceLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {clip.durationSec.toFixed(1)}s
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{clip.createdAt}</span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={clip.wavUrl}
                      download={`vespera-${clip.id}.wav`}
                      className="p-1.5 text-zinc-500 hover:text-zinc-900 transition-colors"
                      aria-label="Download clip"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                    <button
                      type="button"
                      onClick={() => onDeleteClip(clip.id)}
                      className="p-1.5 text-zinc-400 hover:text-red-500 transition-colors cursor-pointer"
                      aria-label="Delete clip"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
