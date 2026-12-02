export type KokoroVoiceId =
  | "af_heart"
  | "af_bella"
  | "af_nova"
  | "af_sky"
  | "af_nicole"
  | "am_adam"
  | "am_michael"
  | "am_echo"
  | "am_onyx"
  | "bf_emma"
  | "bm_george"
  | "bm_daniel";

export interface VoiceOption {
  id: KokoroVoiceId;
  name: string;
  descriptor: string;
  accent: string;
  gender: "Female" | "Male";
  toneSample: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: "af_heart",
    name: "Heart",
    descriptor: "Warm, natural, ChatGPT-like conversational warmth",
    accent: "US",
    gender: "Female",
    toneSample: "Warm & Natural",
  },
  {
    id: "af_bella",
    name: "Bella",
    descriptor: "Expressive, upbeat, articulate cadence",
    accent: "US",
    gender: "Female",
    toneSample: "Expressive",
  },
  {
    id: "af_nova",
    name: "Nova",
    descriptor: "Clear, balanced, modern assistant tone",
    accent: "US",
    gender: "Female",
    toneSample: "Balanced",
  },
  {
    id: "af_sky",
    name: "Sky",
    descriptor: "Bright, airy, approachable delivery",
    accent: "US",
    gender: "Female",
    toneSample: "Airy",
  },
  {
    id: "am_michael",
    name: "Michael",
    descriptor: "Relaxed, candid, Grok-style conversational flow",
    accent: "US",
    gender: "Male",
    toneSample: "Candid",
  },
  {
    id: "am_adam",
    name: "Adam",
    descriptor: "Deep, steady, confident presence",
    accent: "US",
    gender: "Male",
    toneSample: "Grounded",
  },
  {
    id: "am_onyx",
    name: "Onyx",
    descriptor: "Rich, resonant, studio narrator warmth",
    accent: "US",
    gender: "Male",
    toneSample: "Resonant",
  },
  {
    id: "am_echo",
    name: "Echo",
    descriptor: "Crisp, quick, analytical voice",
    accent: "US",
    gender: "Male",
    toneSample: "Crisp",
  },
  {
    id: "bf_emma",
    name: "Emma",
    descriptor: "Composed, articulate British cadence",
    accent: "UK",
    gender: "Female",
    toneSample: "Composed",
  },
  {
    id: "bm_george",
    name: "George",
    descriptor: "Measured, authoritative British timbre",
    accent: "UK",
    gender: "Male",
    toneSample: "Authoritative",
  },
];

export type PersonaId = "conversational" | "grok_sharp" | "researcher" | "operator";

export interface PersonaOption {
  id: PersonaId;
  name: string;
  summary: string;
}

export const PERSONA_OPTIONS: PersonaOption[] = [
  {
    id: "conversational",
    name: "Conversational",
    summary: "Warm, fluid, natural spoken cadence",
  },
  {
    id: "grok_sharp",
    name: "Direct & Witty",
    summary: "Candid, punchy, sharp Grok-style edge",
  },
  {
    id: "researcher",
    name: "Research Partner",
    summary: "Fact-checking, structured, thorough",
  },
  {
    id: "operator",
    name: "Executive Operator",
    summary: "Action-driven tasks, notes, and timers",
  },
];

export type EngineMode = "hybrid" | "local_llm" | "fast_agent";

export type WorkerLoadState = "idle" | "loading" | "ready" | "error";

export interface GroundingLink {
  title: string;
  uri: string;
}

export interface ToolLogItem {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "running" | "completed" | "error";
  durationMs?: number;
  output?: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  engineLabel?: string;
  groundingLinks?: GroundingLink[];
  toolCalls?: ToolLogItem[];
}

export interface WorkspaceTask {
  id: string;
  title: string;
  priority: "low" | "medium" | "high";
  completed: boolean;
  createdAt: string;
}

export interface WorkspaceNote {
  id: string;
  title: string;
  content: string;
  createdAt: string;
}

export interface WorkspaceTimer {
  id: string;
  label: string;
  durationSeconds: number;
  endsAt: number;
  createdAt: string;
}

export interface WorkspaceSnapshot {
  tasks: WorkspaceTask[];
  notes: WorkspaceNote[];
  timers: WorkspaceTimer[];
}

export interface GeneratedTtsClip {
  id: string;
  title: string;
  text: string;
  voiceLabel: string;
  speed: number;
  durationSec: number;
  sampleRate: number;
  samples: Float32Array;
  wavUrl: string;
  createdAt: string;
}

export interface TrainedExample {
  id: string;
  question: string;
  answer: string;
  createdAt: string;
}

export interface ModelStats {
  modelName: string;
  intentClasses: number;
  baseSamples: number;
  customExamples: TrainedExample[];
  vocabSize: number;
  lastTrainedAt: string;
}
