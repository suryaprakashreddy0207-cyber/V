import { FormEvent, useEffect, useState } from "react";
import {
  Brain,
  CheckCircle2,
  Circle,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Timer,
  Trash2,
  Volume2,
  Wrench,
  X,
} from "lucide-react";
import {
  ChatMessage,
  EngineMode,
  KokoroVoiceId,
  ModelStats,
  PERSONA_OPTIONS,
  PersonaId,
  ToolLogItem,
  VOICE_OPTIONS,
  WorkerLoadState,
  WorkspaceSnapshot,
} from "../types";

export type DrawerTab = "conversation" | "tools" | "workspace" | "train";

interface WorkspaceDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  primaryView: "assistant" | "tts";
  onChangePrimaryView: (view: "assistant" | "tts") => void;
  messages: ChatMessage[];
  toolLogs: ToolLogItem[];
  workspace: WorkspaceSnapshot;
  onWorkspaceChange: (snap: WorkspaceSnapshot) => void;
  modelStats: ModelStats | null;
  onModelStatsChange: (stats: ModelStats) => void;
  selectedVoice: KokoroVoiceId;
  onReplayText: (text: string) => void;
  onNewSession: () => void;
}

function formatCountdown(endsAt: number, nowMs: number): string {
  const remaining = Math.max(0, Math.ceil((endsAt - nowMs) / 1000));
  const hrs = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  const secs = remaining % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function WorkspaceDrawer({
  open,
  onClose,
  activeTab,
  onChangeTab,
  primaryView,
  onChangePrimaryView,
  messages,
  toolLogs,
  workspace,
  onWorkspaceChange,
  modelStats,
  onModelStatsChange,
  onReplayText,
  onNewSession,
}: WorkspaceDrawerProps) {
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [trainQuestion, setTrainQuestion] = useState("");
  const [trainAnswer, setTrainAnswer] = useState("");
  const [trainIntent, setTrainIntent] = useState("custom_qa");
  const [isTraining, setIsTraining] = useState(false);
  const [trainNotice, setTrainNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open || workspace.timers.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, workspace.timers.length]);

  if (!open) return null;

  const handleTrainSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!trainQuestion.trim() || !trainAnswer.trim() || isTraining) return;
    setIsTraining(true);
    setTrainNotice(null);
    try {
      const res = await fetch("/api/model/train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trainQuestion.trim(),
          answer: trainAnswer.trim(),
          intent: trainIntent,
        }),
      });
      const stats = (await res.json()) as ModelStats;
      if (stats && stats.modelName) {
        onModelStatsChange(stats);
        setTrainQuestion("");
        setTrainAnswer("");
        setTrainNotice("Model retrained and saved.");
      }
    } catch {
      setTrainNotice("Could not reach Python model trainer.");
    } finally {
      setIsTraining(false);
    }
  };

  const handleRetrainOnly = async () => {
    if (isTraining) return;
    setIsTraining(true);
    setTrainNotice(null);
    try {
      const res = await fetch("/api/model/train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const stats = (await res.json()) as ModelStats;
      if (stats && stats.modelName) {
        onModelStatsChange(stats);
        setTrainNotice("Retrained Naive Bayes + TF-IDF index.");
      }
    } finally {
      setIsTraining(false);
    }
  };

  const handleDeleteTrainingExample = async (qaId: string) => {
    const res = await fetch(`/api/model/train/${qaId}`, { method: "DELETE" });
    const stats = (await res.json()) as ModelStats;
    if (stats && stats.modelName) {
      onModelStatsChange(stats);
    }
  };

  const handleToggleTask = async (taskId: string, completed: boolean) => {
    const res = await fetch(`/api/workspace/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completed }),
    });
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    if (data.workspace) onWorkspaceChange(data.workspace);
  };

  const handleDeleteTask = async (taskId: string) => {
    const res = await fetch(`/api/workspace/tasks/${taskId}`, { method: "DELETE" });
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    if (data.workspace) onWorkspaceChange(data.workspace);
  };

  const handleAddTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    const res = await fetch("/api/workspace/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: newTaskTitle.trim(), priority: "medium" }),
    });
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    if (data.workspace) onWorkspaceChange(data.workspace);
    setNewTaskTitle("");
  };

  const handleDeleteNote = async (noteId: string) => {
    const res = await fetch(`/api/workspace/notes/${noteId}`, { method: "DELETE" });
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    if (data.workspace) onWorkspaceChange(data.workspace);
  };

  const handleDeleteTimer = async (timerId: string) => {
    const res = await fetch(`/api/workspace/timers/${timerId}`, { method: "DELETE" });
    const data = (await res.json()) as { workspace?: WorkspaceSnapshot };
    if (data.workspace) onWorkspaceChange(data.workspace);
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      <div
        className="fixed inset-0 bg-black/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-md bg-white h-full shadow-2xl border-r border-zinc-200 flex flex-col">
        <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-bold text-zinc-900">
              Vespera
            </span>
            <span className="text-zinc-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs text-zinc-500">Python Agent</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onNewSession();
                onClose();
              }}
              className="px-3 py-1.5 rounded-full bg-[#F4F4F5] text-xs font-medium text-zinc-800 hover:bg-zinc-200 transition-colors cursor-pointer"
            >
              New Chat
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full hover:bg-[#F4F4F5] flex items-center justify-center text-zinc-600 cursor-pointer"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Switch */}
        <div className="px-5 pt-3 pb-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onChangePrimaryView("assistant");
              onClose();
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              primaryView === "assistant"
                ? "bg-zinc-900 text-white"
                : "bg-[#F4F4F5] text-zinc-700 hover:bg-zinc-200"
            }`}
          >
            Voice Assistant
          </button>
          <button
            type="button"
            onClick={() => {
              onChangePrimaryView("tts");
              onClose();
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              primaryView === "tts"
                ? "bg-zinc-900 text-white"
                : "bg-[#F4F4F5] text-zinc-700 hover:bg-zinc-200"
            }`}
          >
            TTS Studio
          </button>
        </div>

        {/* Drawer Sub-Tabs */}
        <div className="px-4 py-2 border-b border-zinc-200 flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeTab("conversation")}
            className={`flex-1 py-1.5 px-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === "conversation"
                ? "bg-[#F4F4F5] text-zinc-900"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            Chat ({messages.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("train")}
            className={`flex-1 py-1.5 px-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === "train"
                ? "bg-[#F4F4F5] text-zinc-900"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            Train AI ({modelStats?.customExamples.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("tools")}
            className={`flex-1 py-1.5 px-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === "tools"
                ? "bg-[#F4F4F5] text-zinc-900"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            Tools ({toolLogs.length})
          </button>
          <button
            type="button"
            onClick={() => onChangeTab("workspace")}
            className={`flex-1 py-1.5 px-1 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === "workspace"
                ? "bg-[#F4F4F5] text-zinc-900"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            Tasks ({workspace.tasks.length + workspace.notes.length + workspace.timers.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === "conversation" && (
            <div className="flex flex-col gap-4">
              {messages.length === 0 ? (
                <div className="py-12 text-center">
                  <Volume2 className="w-7 h-7 text-zinc-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-zinc-700">No messages yet</p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Tap the blue orb or mic to start talking.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className="pb-4 border-b border-zinc-100 last:border-b-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-zinc-400 mb-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-semibold ${
                            msg.role === "user" ? "text-zinc-900" : "text-blue-600"
                          }`}
                        >
                          {msg.role === "user" ? "You" : "Vespera"}
                        </span>
                        {msg.engineLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{msg.engineLabel}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{msg.timestamp}</span>
                      </div>
                      {msg.role === "assistant" && msg.content && (
                        <button
                          type="button"
                          onClick={() => onReplayText(msg.content)}
                          className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-blue-600 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          <span>Speak</span>
                        </button>
                      )}
                    </div>

                    <p className="text-sm text-zinc-800 leading-relaxed whitespace-pre-wrap">
                      {msg.content}
                    </p>

                    {msg.groundingLinks && msg.groundingLinks.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2.5">
                        {msg.groundingLinks.map((link, idx) => (
                          <a
                            key={`${link.uri}-${idx}`}
                            href={link.uri}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
                          >
                            <span className="truncate max-w-[180px]">{link.title}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "tools" && (
            <div className="flex flex-col gap-3">
              {toolLogs.length === 0 ? (
                <div className="py-12 text-center">
                  <Wrench className="w-7 h-7 text-zinc-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-zinc-700">No tool runs yet</p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Ask for weather, web facts, timers, tasks, or math to inspect live Python tool
                    calls here.
                  </p>
                </div>
              ) : (
                toolLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3 rounded-xl bg-[#F9FAFB] border border-zinc-200"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-xs font-mono font-semibold text-blue-700">
                        {log.name}
                      </span>
                      <div className="flex items-center gap-1.5 text-xs">
                        <span
                          className={
                            log.status === "completed"
                              ? "text-emerald-700"
                              : log.status === "error"
                              ? "text-red-600"
                              : "text-blue-600"
                          }
                        >
                          {log.status === "completed"
                            ? "Completed"
                            : log.status === "error"
                            ? "Failed"
                            : "Running"}
                        </span>
                        {typeof log.durationMs === "number" && (
                          <>
                            <span className="text-zinc-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono tabular-nums text-zinc-500">
                              {log.durationMs} ms
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="text-xs font-mono text-zinc-600 bg-white rounded-lg p-2 border border-zinc-200 overflow-x-auto">
                      <div>args: {JSON.stringify(log.args)}</div>
                      {log.output && (
                        <div className="mt-1 text-zinc-800">
                          out: {JSON.stringify(log.output)}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "workspace" && (
            <div className="flex flex-col gap-6">
              <div>
                <h3 className="text-xs font-semibold text-zinc-500 mb-2">Running Timers</h3>
                {workspace.timers.length === 0 ? (
                  <p className="text-xs text-zinc-400">No active timers.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {workspace.timers.map((timer) => {
                      const done = timer.endsAt <= nowMs;
                      return (
                        <div
                          key={timer.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F4F4F5]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Timer className="w-4 h-4 text-blue-600 shrink-0" />
                            <span className="text-sm text-zinc-900 truncate">{timer.label}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono tabular-nums text-xs font-semibold text-blue-700">
                              {done ? "00:00 Done" : formatCountdown(timer.endsAt, nowMs)}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTimer(timer.id)}
                              className="text-zinc-400 hover:text-red-500 cursor-pointer"
                              aria-label="Delete timer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-zinc-500 mb-2">Tasks</h3>
                <form onSubmit={handleAddTask} className="flex items-center gap-2 mb-2.5">
                  <input
                    type="text"
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder="Add a task..."
                    className="flex-1 bg-[#F4F4F5] rounded-xl px-3 py-1.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 text-white text-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </form>

                {workspace.tasks.length === 0 ? (
                  <p className="text-xs text-zinc-400">No tasks queued.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {workspace.tasks.map((task) => (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F4F4F5]"
                      >
                        <button
                          type="button"
                          onClick={() => void handleToggleTask(task.id, !task.completed)}
                          className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                        >
                          {task.completed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <Circle className="w-4 h-4 text-zinc-400 shrink-0" />
                          )}
                          <span
                            className={`text-sm truncate ${
                              task.completed ? "line-through text-zinc-400" : "text-zinc-900"
                            }`}
                          >
                            {task.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTask(task.id)}
                          className="text-zinc-400 hover:text-red-500 cursor-pointer shrink-0"
                          aria-label="Delete task"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-zinc-500 mb-2">Notes</h3>
                {workspace.notes.length === 0 ? (
                  <p className="text-xs text-zinc-400">No saved notes yet.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {workspace.notes.map((note) => (
                      <div
                        key={note.id}
                        className="p-3 rounded-xl bg-[#F4F4F5]"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="text-sm font-medium text-zinc-900 truncate">
                            {note.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteNote(note.id)}
                            className="text-zinc-400 hover:text-red-500 cursor-pointer shrink-0"
                            aria-label="Delete note"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-zinc-600 leading-relaxed whitespace-pre-wrap">
                          {note.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "train" && (
            <div className="flex flex-col gap-5">
              <div className="p-4 rounded-2xl bg-[#F4F4F5] flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-zinc-900">
                      <Brain className="w-4 h-4 text-blue-600" />
                      <span>Python AI Model</span>
                    </div>
                    <p className="text-xs text-zinc-500 mt-0.5">
                      {modelStats?.modelName || "Vespera NaiveBayes + TF-IDF Retriever"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRetrainOnly()}
                    disabled={isTraining}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-zinc-200 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${isTraining ? "animate-spin" : ""}`} />
                    <span>Retrain</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-white rounded-xl p-2 border border-zinc-200/70">
                    <div className="font-mono tabular-nums text-sm font-semibold text-zinc-900">
                      {modelStats?.intentClasses ?? 14}
                    </div>
                    <div className="text-[11px] text-zinc-500">Intents</div>
                  </div>
                  <div className="bg-white rounded-xl p-2 border border-zinc-200/70">
                    <div className="font-mono tabular-nums text-sm font-semibold text-zinc-900">
                      {modelStats?.vocabSize ?? 0}
                    </div>
                    <div className="text-[11px] text-zinc-500">Vocab Tokens</div>
                  </div>
                  <div className="bg-white rounded-xl p-2 border border-zinc-200/70">
                    <div className="font-mono tabular-nums text-sm font-semibold text-zinc-900">
                      {modelStats?.customExamples.length ?? 0}
                    </div>
                    <div className="text-[11px] text-zinc-500">Custom Q&A</div>
                  </div>
                </div>

                {modelStats?.lastTrainedAt && (
                  <p className="text-[11px] text-zinc-500 font-mono tabular-nums">
                    Last trained: {modelStats.lastTrainedAt} · Connected to live Web Search
                  </p>
                )}
              </div>

              <form onSubmit={handleTrainSubmit} className="flex flex-col gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-zinc-700">Teach Vespera Custom Facts</h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Add Q&A pairs below, or speak “Remember that X is Y” directly.
                  </p>
                </div>

                <input
                  type="text"
                  value={trainQuestion}
                  onChange={(e) => setTrainQuestion(e.target.value)}
                  placeholder="Question (e.g. What is my company's motto?)"
                  className="bg-[#F4F4F5] rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />

                <textarea
                  rows={2}
                  value={trainAnswer}
                  onChange={(e) => setTrainAnswer(e.target.value)}
                  placeholder="Answer (e.g. Build fast, verify everything, stay human.)"
                  className="bg-[#F4F4F5] rounded-xl px-3.5 py-2.5 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />

                <div className="flex items-center gap-2">
                  <select
                    value={trainIntent}
                    onChange={(e) => setTrainIntent(e.target.value)}
                    className="bg-[#F4F4F5] rounded-xl px-3 py-2 text-xs text-zinc-800 focus:outline-none"
                  >
                    <option value="custom_qa">Custom Q&A</option>
                    <option value="web_search">Web Search Intent</option>
                    <option value="news">News Intent</option>
                    <option value="weather">Weather Intent</option>
                    <option value="task_create">Task Intent</option>
                    <option value="smalltalk">Smalltalk Intent</option>
                  </select>

                  <button
                    type="submit"
                    disabled={isTraining || !trainQuestion.trim() || !trainAnswer.trim()}
                    className="flex-1 py-2 px-4 rounded-xl bg-zinc-900 text-white text-xs font-semibold hover:bg-zinc-800 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    {isTraining ? "Training..." : "Add & Train Model"}
                  </button>
                </div>

                {trainNotice && (
                  <p className="text-xs text-emerald-700 font-medium">{trainNotice}</p>
                )}
              </form>

              <div>
                <h3 className="text-xs font-semibold text-zinc-500 mb-2">
                  Trained Knowledge Base ({modelStats?.customExamples.length ?? 0})
                </h3>
                {!modelStats || modelStats.customExamples.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    No custom Q&A added yet. General questions automatically query live multi-source web search.
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {modelStats.customExamples.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-[#F4F4F5] flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-zinc-900">
                            {item.question}
                          </div>
                          <div className="text-xs text-zinc-600 mt-0.5 leading-relaxed">
                            {item.answer}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTrainingExample(item.id)}
                          className="text-zinc-400 hover:text-red-500 cursor-pointer shrink-0"
                          aria-label="Delete trained item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

interface VoiceSettingsModalProps {
  open: boolean;
  onClose: () => void;
  selectedVoice: KokoroVoiceId;
  onSelectVoice: (v: KokoroVoiceId) => void;
  selectedPersona: PersonaId;
  onSelectPersona: (p: PersonaId) => void;
  engineMode: EngineMode;
  onSelectEngineMode: (m: EngineMode) => void;
  speechRate: number;
  onChangeSpeechRate: (r: number) => void;
  ttsStatus: WorkerLoadState;
  ttsProgress: number;
  ttsDetail: string;
  onLoadTts: () => void;
  llmStatus: WorkerLoadState;
  llmProgress: number;
  llmDetail: string;
  onLoadLlm: () => void;
  onTestVoice: () => void;
  onOpenTrainAi: () => void;
}

export function VoiceSettingsModal({
  open,
  onClose,
  selectedVoice,
  onSelectVoice,
  selectedPersona,
  onSelectPersona,
  engineMode,
  onSelectEngineMode,
  speechRate,
  onChangeSpeechRate,
  ttsStatus,
  ttsProgress,
  ttsDetail,
  onLoadTts,
  llmStatus,
  llmProgress,
  llmDetail,
  onLoadLlm,
  onTestVoice,
  onOpenTrainAi,
}: VoiceSettingsModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        className="fixed inset-0 bg-black/25 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-zinc-200 p-6 shadow-2xl flex flex-col gap-5 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Voice & AI Settings</h2>
            <p className="text-xs text-zinc-500">
              Choose how Vespera sounds and reasons
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F4F4F5] hover:bg-zinc-200 flex items-center justify-center text-zinc-700 cursor-pointer"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-600">Voice Persona</span>
          <select
            value={selectedVoice}
            onChange={(e) => onSelectVoice(e.target.value as KokoroVoiceId)}
            className="bg-[#F4F4F5] rounded-xl px-3.5 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {VOICE_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.accent} · {v.toneSample}) — {v.descriptor}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-600">Conversation Style</span>
          <select
            value={selectedPersona}
            onChange={(e) => onSelectPersona(e.target.value as PersonaId)}
            className="bg-[#F4F4F5] rounded-xl px-3.5 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {PERSONA_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.summary}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs text-zinc-600">
            <span className="font-medium">Speaking Speed</span>
            <span className="font-mono tabular-nums text-blue-600">
              {speechRate.toFixed(2)}x
            </span>
          </div>
          <input
            type="range"
            min={0.8}
            max={1.35}
            step={0.05}
            value={speechRate}
            onChange={(e) => onChangeSpeechRate(Number(e.target.value))}
            className="accent-blue-600 cursor-pointer"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-zinc-600">AI Reasoning Backend</span>
          <select
            value={engineMode}
            onChange={(e) => onSelectEngineMode(e.target.value as EngineMode)}
            className="bg-[#F4F4F5] rounded-xl px-3.5 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="hybrid">Python AI Agent + Local Qwen2.5 (Recommended)</option>
            <option value="fast_agent">Python AI Agent (Instant Cloudless Tools)</option>
            <option value="local_llm">On-Device Qwen2.5-0.5B Neural LLM</option>
          </select>
        </label>

        <div className="p-3.5 rounded-2xl bg-[#F4F4F5] flex flex-col gap-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-600 font-medium">Neural Voice (Kokoro-82M)</span>
            {ttsStatus === "ready" ? (
              <span className="text-emerald-700 font-medium">{ttsDetail || "Ready"}</span>
            ) : ttsStatus === "loading" ? (
              <span className="text-blue-600 tabular-nums inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                {ttsProgress}%
              </span>
            ) : (
              <button
                type="button"
                onClick={onLoadTts}
                className="text-blue-600 font-medium hover:underline cursor-pointer"
              >
                Load Weights
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-600 font-medium">On-Device AI (Qwen2.5-0.5B)</span>
            {llmStatus === "ready" ? (
              <span className="text-emerald-700 font-medium">{llmDetail || "Ready"}</span>
            ) : llmStatus === "loading" ? (
              <span className="text-blue-600 tabular-nums inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                {llmProgress}%
              </span>
            ) : (
              <button
                type="button"
                onClick={onLoadLlm}
                className="text-blue-600 font-medium hover:underline cursor-pointer"
              >
                Download Local AI
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={onTestVoice}
            className="w-full py-2.5 rounded-full bg-zinc-900 text-white text-sm font-semibold hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            Preview Selected Voice
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenTrainAi();
            }}
            className="w-full py-2.5 rounded-full bg-[#F4F4F5] text-zinc-900 text-sm font-medium hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            Train AI Model & Custom Knowledge
          </button>
        </div>
      </div>
    </div>
  );
}
