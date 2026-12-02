import json
import math
import os
import re
import time
from collections import Counter, defaultdict
from typing import Any, Dict, List, Tuple

MODEL_STATE_PATH = os.path.join(os.getcwd(), ".vespera-model.json")

# Built-in multi-intent training corpus for Vespera's Python AI classifier
BASE_TRAINING_CORPUS: List[Tuple[str, str]] = [
    # greeting / smalltalk
    ("hi hello hey good morning good evening how are you", "greeting"),
    ("what's up how is it going nice to meet you", "greeting"),
    ("are you there can you hear me let's talk", "greeting"),
    ("thanks thank you appreciate it sounds good okay cool great", "smalltalk"),
    ("goodbye bye see you later talk soon", "smalltalk"),
    ("tell me a joke make me laugh chat with me", "smalltalk"),
    ("who are you what is your name what can you do", "smalltalk"),
    # weather
    ("what is the weather in tokyo london paris new york", "weather"),
    ("is it raining outside forecast temperature humidity wind", "weather"),
    ("how hot or cold is it today in delhi mumbai san francisco", "weather"),
    # timer
    ("set a timer for 2 minutes 5 minutes 30 seconds", "timer"),
    ("start a countdown focus timer alarm for 10 mins", "timer"),
    # tasks & notes
    ("add a task create a todo remind me to buy milk", "task_create"),
    ("mark task done complete task finish task", "task_complete"),
    ("list my tasks show todos what are my tasks", "task_list"),
    ("save a note write down remember this note", "note_save"),
    # math & time
    ("calculate compute solve 25 times 48 plus 100 square root", "math"),
    ("what time is it right now today's date current time", "time_date"),
    # url
    ("read this url summarize https website link webpage", "url_read"),
    # news & live web search
    ("latest news today breaking headlines happening right now", "news"),
    ("current stock price bitcoin crypto market today", "web_search"),
    ("who won the match game championship election award", "web_search"),
    ("search the web look up find information online about", "web_search"),
    ("who is the ceo president founder inventor of", "web_search"),
    ("what is happening in technology space ai science today", "news"),
    ("explain how does quantum computing photosynthesis gravity work", "web_search"),
    ("when was where is why did how many people", "web_search"),
    ("best restaurants movies books tips recommendations", "web_search"),
]


def tokenize(text: str) -> List[str]:
    cleaned = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    tokens = [t for t in cleaned.split() if len(t) > 1]
    # Add bigrams for stronger phrase recognition
    bigrams = [f"{tokens[i]}_{tokens[i + 1]}" for i in range(len(tokens) - 1)]
    return tokens + bigrams


class VesperaTrainableModel:
    """
    Pure-Python Multinomial Naive Bayes intent classifier paired with a
    TF-IDF cosine-similarity retriever for user-trained knowledge & Q&A.
    """

    def __init__(self) -> None:
        self.custom_qa: List[Dict[str, str]] = []
        self.extra_intent_samples: List[Tuple[str, str]] = []
        self.vocab: set[str] = set()
        self.class_counts: Dict[str, int] = defaultdict(int)
        self.token_counts: Dict[str, Counter[str]] = defaultdict(Counter)
        self.total_tokens_per_class: Dict[str, int] = defaultdict(int)
        self.total_docs = 0
        self.idf: Dict[str, float] = {}
        self.qa_vectors: List[Dict[str, float]] = []
        self.last_trained_at = ""
        self.load_and_train()

    def load_and_train(self) -> Dict[str, Any]:
        if os.path.exists(MODEL_STATE_PATH):
            try:
                with open(MODEL_STATE_PATH, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                self.custom_qa = list(raw.get("custom_qa", []))
                self.extra_intent_samples = [
                    (str(item[0]), str(item[1]))
                    for item in raw.get("extra_intent_samples", [])
                    if isinstance(item, list) and len(item) == 2
                ]
            except Exception:
                pass
        return self.train()

    def _save_state(self) -> None:
        try:
            with open(MODEL_STATE_PATH, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "custom_qa": self.custom_qa,
                        "extra_intent_samples": self.extra_intent_samples,
                        "last_trained_at": self.last_trained_at,
                    },
                    f,
                    indent=2,
                )
        except Exception:
            pass

    def train(self) -> Dict[str, Any]:
        # 1. Train Multinomial Naive Bayes Intent Classifier
        self.vocab = set()
        self.class_counts = defaultdict(int)
        self.token_counts = defaultdict(Counter)
        self.total_tokens_per_class = defaultdict(int)
        all_samples = list(BASE_TRAINING_CORPUS) + list(self.extra_intent_samples)
        self.total_docs = len(all_samples)

        for text, label in all_samples:
            self.class_counts[label] += 1
            toks = tokenize(text)
            for tok in toks:
                self.vocab.add(tok)
                self.token_counts[label][tok] += 1
                self.total_tokens_per_class[label] += 1

        # 2. Build TF-IDF index over user-trained Q&A knowledge
        doc_freq: Counter[str] = Counter()
        doc_tokens: List[List[str]] = []
        for qa in self.custom_qa:
            combined = f"{qa.get('question', '')} {qa.get('answer', '')}"
            toks = tokenize(combined)
            doc_tokens.append(toks)
            for tok in set(toks):
                doc_freq[tok] += 1

        n_docs = max(1, len(self.custom_qa))
        self.idf = {
            tok: math.log((n_docs + 1) / (df + 1)) + 1.0 for tok, df in doc_freq.items()
        }
        self.qa_vectors = []
        for toks in doc_tokens:
            tf = Counter(toks)
            vec: Dict[str, float] = {}
            norm_sq = 0.0
            for tok, cnt in tf.items():
                w = (1.0 + math.log(cnt)) * self.idf.get(tok, 1.0)
                vec[tok] = w
                norm_sq += w * w
            norm = math.sqrt(norm_sq) or 1.0
            self.qa_vectors.append({k: v / norm for k, v in vec.items()})

        self.last_trained_at = time.strftime("%Y-%m-%d %H:%M:%S")
        self._save_state()
        return self.stats()

    def add_training_example(
        self, question: str, answer: str, intent: str = "custom_qa"
    ) -> Dict[str, Any]:
        q = question.strip()
        a = answer.strip()
        if q and a:
            self.custom_qa.insert(
                0,
                {
                    "id": f"qa_{int(time.time() * 1000)}_{os.urandom(2).hex()}",
                    "question": q,
                    "answer": a,
                    "createdAt": time.strftime("%H:%M"),
                },
            )
            if intent and intent != "custom_qa":
                self.extra_intent_samples.append((q, intent))
        return self.train()

    def delete_training_example(self, qa_id: str) -> Dict[str, Any]:
        self.custom_qa = [item for item in self.custom_qa if item.get("id") != qa_id]
        return self.train()

    def predict_intent(self, text: str) -> Tuple[str, float]:
        toks = tokenize(text)
        if not toks or not self.class_counts:
            return "web_search", 0.5

        vocab_size = max(1, len(self.vocab))
        log_probs: Dict[str, float] = {}

        for label, doc_count in self.class_counts.items():
            log_p = math.log(doc_count / max(1, self.total_docs))
            denom = self.total_tokens_per_class[label] + vocab_size
            counts = self.token_counts[label]
            for tok in toks:
                log_p += math.log((counts[tok] + 1) / denom)
            log_probs[label] = log_p

        best_label = max(log_probs, key=lambda k: log_probs[k])
        max_lp = log_probs[best_label]
        exp_scores = {k: math.exp(v - max_lp) for k, v in log_probs.items()}
        total_exp = sum(exp_scores.values()) or 1.0
        confidence = exp_scores[best_label] / total_exp
        return best_label, round(confidence, 3)

    def query_trained_knowledge(self, query: str) -> Tuple[Dict[str, str] | None, float]:
        if not self.custom_qa:
            return None, 0.0
        toks = tokenize(query)
        if not toks:
            return None, 0.0
        tf = Counter(toks)
        q_vec: Dict[str, float] = {}
        norm_sq = 0.0
        for tok, cnt in tf.items():
            w = (1.0 + math.log(cnt)) * self.idf.get(tok, 1.0)
            q_vec[tok] = w
            norm_sq += w * w
        norm = math.sqrt(norm_sq) or 1.0
        q_norm = {k: v / norm for k, v in q_vec.items()}

        best_idx = -1
        best_score = 0.0
        for idx, doc_vec in enumerate(self.qa_vectors):
            score = sum(q_norm[t] * doc_vec[t] for t in q_norm if t in doc_vec)
            if score > best_score:
                best_score = score
                best_idx = idx

        if best_idx >= 0 and best_score >= 0.34:
            return self.custom_qa[best_idx], round(best_score, 3)
        return None, round(best_score, 3)

    def stats(self) -> Dict[str, Any]:
        return {
            "modelName": "Vespera NaiveBayes + TF-IDF Retriever (Python)",
            "intentClasses": len(self.class_counts),
            "baseSamples": len(BASE_TRAINING_CORPUS),
            "customExamples": list(self.custom_qa),
            "vocabSize": len(self.vocab),
            "lastTrainedAt": self.last_trained_at,
        }


vespera_model = VesperaTrainableModel()
