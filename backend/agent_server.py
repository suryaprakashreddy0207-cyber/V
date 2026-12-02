import ast
import concurrent.futures
import datetime
import html
import json
import math
import operator
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple

from ai_model import vespera_model

PORT = int(os.environ.get("PYTHON_AGENT_PORT", "3001"))
STORE_PATH = os.path.join(os.getcwd(), ".vespera-workspace.json")

_SAFE_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
    ast.Mod: operator.mod,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}

_SAFE_FUNCS = {
    "sqrt": math.sqrt,
    "abs": abs,
    "sin": math.sin,
    "cos": math.cos,
    "tan": math.tan,
    "log": math.log10,
    "ln": math.log,
    "round": round,
    "floor": math.floor,
    "ceil": math.ceil,
}

_SAFE_CONSTS = {"pi": math.pi, "e": math.e}


def safe_eval_math(expression: str) -> float:
    cleaned = expression.replace("^", "**").replace(",", "").strip()
    tree = ast.parse(cleaned, mode="eval")

    def _eval(node: ast.AST) -> float:
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.Name) and node.id.lower() in _SAFE_CONSTS:
            return float(_SAFE_CONSTS[node.id.lower()])
        if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_OPS:
            return float(_SAFE_OPS[type(node.op)](_eval(node.left), _eval(node.right)))
        if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_OPS:
            return float(_SAFE_OPS[type(node.op)](_eval(node.operand)))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            fn_name = node.func.id.lower()
            if fn_name in _SAFE_FUNCS and len(node.args) == 1:
                return float(_SAFE_FUNCS[fn_name](_eval(node.args[0])))
        raise ValueError("Unsupported mathematical operation")

    return _eval(tree)


class WorkspaceStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._data: Dict[str, List[Dict[str, Any]]] = {
            "tasks": [],
            "notes": [],
            "timers": [],
        }
        self._load()

    def _load(self) -> None:
        try:
            if os.path.exists(STORE_PATH):
                with open(STORE_PATH, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                self._data = {
                    "tasks": list(raw.get("tasks", [])),
                    "notes": list(raw.get("notes", [])),
                    "timers": list(raw.get("timers", [])),
                }
        except Exception:
            pass

    def _save(self) -> None:
        try:
            with open(STORE_PATH, "w", encoding="utf-8") as f:
                json.dump(self._data, f, indent=2)
        except Exception:
            pass

    def snapshot(self) -> Dict[str, List[Dict[str, Any]]]:
        with self._lock:
            return {
                "tasks": list(self._data["tasks"]),
                "notes": list(self._data["notes"]),
                "timers": list(self._data["timers"]),
            }

    def add_task(self, title: str, priority: str = "medium") -> Dict[str, Any]:
        prio = priority.lower() if priority.lower() in ("low", "medium", "high") else "medium"
        task = {
            "id": f"task_{int(time.time() * 1000)}_{os.urandom(2).hex()}",
            "title": title.strip(),
            "priority": prio,
            "completed": False,
            "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
        with self._lock:
            self._data["tasks"].insert(0, task)
            self._save()
        return task

    def toggle_task(self, task_id: str, completed: Optional[bool] = None) -> Optional[Dict[str, Any]]:
        with self._lock:
            for task in self._data["tasks"]:
                if task["id"] == task_id:
                    task["completed"] = (not task["completed"]) if completed is None else bool(completed)
                    self._save()
                    return task
        return None

    def complete_task_by_query(self, query: str) -> Optional[Dict[str, Any]]:
        q = query.strip().lower()
        with self._lock:
            for task in self._data["tasks"]:
                if task["id"] == query or (not task["completed"] and q in task["title"].lower()):
                    task["completed"] = True
                    self._save()
                    return task
            for task in self._data["tasks"]:
                if q in task["title"].lower():
                    task["completed"] = True
                    self._save()
                    return task
        return None

    def delete_task(self, task_id: str) -> None:
        with self._lock:
            self._data["tasks"] = [t for t in self._data["tasks"] if t["id"] != task_id]
            self._save()

    def add_note(self, title: str, content: str) -> Dict[str, Any]:
        note = {
            "id": f"note_{int(time.time() * 1000)}_{os.urandom(2).hex()}",
            "title": (title or "Voice Note").strip(),
            "content": content.strip(),
            "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
        with self._lock:
            self._data["notes"].insert(0, note)
            self._save()
        return note

    def delete_note(self, note_id: str) -> None:
        with self._lock:
            self._data["notes"] = [n for n in self._data["notes"] if n["id"] != note_id]
            self._save()

    def add_timer(self, label: str, duration_seconds: int) -> Dict[str, Any]:
        safe_sec = max(1, min(86400, int(duration_seconds)))
        timer = {
            "id": f"timer_{int(time.time() * 1000)}_{os.urandom(2).hex()}",
            "label": (label or "Focus Timer").strip(),
            "durationSeconds": safe_sec,
            "endsAt": int((time.time() + safe_sec) * 1000),
            "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
        with self._lock:
            self._data["timers"].insert(0, timer)
            self._save()
        return timer

    def delete_timer(self, timer_id: str) -> None:
        with self._lock:
            self._data["timers"] = [t for t in self._data["timers"] if t["id"] != timer_id]
            self._save()


store = WorkspaceStore()

WEATHER_CODES = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    61: "Light rain",
    63: "Moderate rain",
    65: "Heavy rain",
    71: "Light snow",
    73: "Moderate snow",
    75: "Heavy snow",
    80: "Rain showers",
    81: "Moderate showers",
    95: "Thunderstorm",
}


def http_get_json(url: str, timeout: float = 5.5) -> Any:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "VesperaVoicePython/1.0",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def execute_tool(name: str, args: Dict[str, Any]) -> Tuple[Dict[str, Any], List[Dict[str, str]]]:
    links: List[Dict[str, str]] = []

    if name == "search_web":
        query = str(args.get("query", "")).strip()
        if not query:
            return {"error": "Missing search query."}, links
        snippets: List[str] = []

        def _fetch_ddg() -> Tuple[List[str], List[Dict[str, str]]]:
            s_out: List[str] = []
            l_out: List[Dict[str, str]] = []
            try:
                ddg = http_get_json(
                    f"https://api.duckduckgo.com/?q={urllib.parse.quote(query)}&format=json&no_html=1&skip_disambig=1"
                )
                if ddg.get("Answer"):
                    s_out.append(str(ddg["Answer"]))
                if ddg.get("AbstractText"):
                    s_out.append(str(ddg["AbstractText"]))
                    if ddg.get("AbstractURL"):
                        l_out.append(
                            {
                                "title": str(ddg.get("Heading") or "DuckDuckGo"),
                                "uri": str(ddg["AbstractURL"]),
                            }
                        )
            except Exception:
                pass
            return s_out, l_out

        def _fetch_wiki() -> Tuple[List[str], List[Dict[str, str]]]:
            s_out: List[str] = []
            l_out: List[Dict[str, str]] = []
            try:
                wiki = http_get_json(
                    f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={urllib.parse.quote(query)}&utf8=&format=json&srlimit=2"
                )
                hits = wiki.get("query", {}).get("search", [])
                if hits:
                    top_title = hits[0]["title"]
                    summary = http_get_json(
                        f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(top_title)}"
                    )
                    if summary.get("extract"):
                        s_out.append(str(summary["extract"]))
                    page_url = summary.get("content_urls", {}).get("desktop", {}).get("page")
                    if page_url:
                        l_out.append(
                            {"title": f"{top_title} — Wikipedia", "uri": str(page_url)}
                        )
            except Exception:
                pass
            return s_out, l_out

        def _fetch_bing_rss() -> Tuple[List[str], List[Dict[str, str]]]:
            s_out: List[str] = []
            l_out: List[Dict[str, str]] = []
            try:
                req = urllib.request.Request(
                    f"https://www.bing.com/search?q={urllib.parse.quote(query)}&format=rss&setlang=en-US&mkt=en-US",
                    headers={"User-Agent": "Mozilla/5.0"},
                )
                with urllib.request.urlopen(req, timeout=5.0) as resp:
                    root = ET.fromstring(resp.read())
                for item in root.findall(".//item")[:5]:
                    title = (item.findtext("title") or "").strip()
                    desc = (item.findtext("description") or "").strip()
                    link = (item.findtext("link") or "").strip()
                    if query.isascii() and not title.isascii():
                        continue
                    if title or desc:
                        s_out.append(f"{title}: {desc}".strip(": "))
                    if link:
                        l_out.append({"title": title or "Web Result", "uri": link})
                    if len(s_out) >= 3:
                        break
            except Exception:
                pass
            return s_out, l_out

        def _fetch_news_rss() -> Tuple[List[str], List[Dict[str, str]]]:
            s_out: List[str] = []
            l_out: List[Dict[str, str]] = []
            try:
                req = urllib.request.Request(
                    f"https://news.google.com/rss/search?q={urllib.parse.quote(query)}&hl=en-US&gl=US&ceid=US:en",
                    headers={"User-Agent": "Mozilla/5.0"},
                )
                with urllib.request.urlopen(req, timeout=5.0) as resp:
                    root = ET.fromstring(resp.read())
                for item in root.findall(".//item")[:3]:
                    title = (item.findtext("title") or "").strip()
                    link = (item.findtext("link") or "").strip()
                    if title:
                        s_out.append(title)
                    if link:
                        l_out.append({"title": title or "News", "uri": link})
            except Exception:
                pass
            return s_out, l_out

        is_live_news = bool(
            re.search(
                r"\b(news|latest|today|headline|headlines|current|recent|update|2025|2026|stock|price|score)\b",
                query,
                re.I,
            )
        )

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            f_ddg = pool.submit(_fetch_ddg)
            f_wiki = None if is_live_news else pool.submit(_fetch_wiki)
            f_bing = pool.submit(_fetch_bing_rss)
            f_news = pool.submit(_fetch_news_rss)

            ordered = [f_news, f_bing, f_ddg] if is_live_news else [f_ddg, f_wiki, f_bing, f_news]
            for fut in ordered:
                if fut is None:
                    continue
                s_res, l_res = fut.result()
                snippets.extend(s_res)
                links.extend(l_res)

        seen_uris: set[str] = set()
        unique_links: List[Dict[str, str]] = []
        for lk in links:
            u = lk.get("uri", "")
            if u and u not in seen_uris:
                seen_uris.add(u)
                unique_links.append(lk)

        return (
            {
                "query": query,
                "summary": " ".join(snippets[:3])
                if snippets
                else f"No live web summary returned for {query}.",
                "sources": unique_links[:5],
            },
            unique_links[:5],
        )

    if name == "get_weather":
        raw_loc = str(args.get("location", "")).strip()
        location = re.sub(
            r"\b(right now|today|currently|tonight|tomorrow|please|for me)\b",
            "",
            raw_loc,
            flags=re.I,
        ).strip(" ?!,.")
        if not location:
            return {"error": "Location is required."}, links
        try:
            geo = http_get_json(
                f"https://geocoding-api.open-meteo.com/v1/search?name={urllib.parse.quote(location)}&count=1&language=en&format=json"
            )
            results = geo.get("results") or []
            if not results:
                return {"error": f"Could not find location '{location}'."}, links
            place = results[0]
            forecast = http_get_json(
                f"https://api.open-meteo.com/v1/forecast?latitude={place['latitude']}&longitude={place['longitude']}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1"
            )
            curr = forecast.get("current", {})
            temp_c = curr.get("temperature_2m", 0)
            temp_f = round((temp_c * 9 / 5) + 32)
            condition = WEATHER_CODES.get(curr.get("weather_code", 0), "Variable conditions")
            display = ", ".join([p for p in [place.get("name"), place.get("admin1"), place.get("country")] if p])
            links.append({"title": f"Open-Meteo Weather — {place.get('name')}", "uri": "https://open-meteo.com/"})
            return (
                {
                    "location": display,
                    "condition": condition,
                    "temperatureC": temp_c,
                    "temperatureF": temp_f,
                    "humidityPercent": curr.get("relative_humidity_2m"),
                    "windKmh": curr.get("wind_speed_10m"),
                },
                links,
            )
        except Exception as exc:
            return {"error": str(exc)}, links

    if name == "read_url":
        url = str(args.get("url", "")).strip()
        if not re.match(r"^https?://", url, re.I):
            return {"error": "URL must start with http:// or https://"}, links
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "VesperaVoicePython/1.0"})
            with urllib.request.urlopen(req, timeout=6.0) as resp:
                raw_html = resp.read().decode("utf-8", errors="ignore")
            m = re.search(r"<title[^>]*>(.*?)</title>", raw_html, re.I | re.S)
            title = html.unescape(re.sub(r"\s+", " ", m.group(1)).strip()) if m else url
            cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.I | re.S)
            cleaned = html.unescape(re.sub(r"<[^>]+>", " ", cleaned))
            cleaned = re.sub(r"\s+", " ", cleaned).strip()[:900]
            links.append({"title": title, "uri": url})
            return {"url": url, "title": title, "excerpt": cleaned}, links
        except Exception as exc:
            return {"error": str(exc)}, links

    if name == "create_task":
        title = str(args.get("title", "")).strip()
        if not title:
            return {"error": "Task title is required."}, links
        task = store.add_task(title, str(args.get("priority", "medium")))
        return {"status": "created", "task": task}, links

    if name == "complete_task":
        query = str(args.get("query", "")).strip()
        task = store.complete_task_by_query(query)
        if not task:
            return {"status": "not_found", "message": f"No task matching '{query}'."}, links
        return {"status": "completed", "task": task}, links

    if name == "list_tasks":
        snap = store.snapshot()
        return {"tasks": snap["tasks"], "notesCount": len(snap["notes"]), "timersCount": len(snap["timers"])}, links

    if name == "save_note":
        title = str(args.get("title", "Voice Note")).strip()
        content = str(args.get("content", "")).strip()
        if not content:
            return {"error": "Note content is required."}, links
        note = store.add_note(title, content)
        return {"status": "saved", "note": note}, links

    if name == "set_timer":
        label = str(args.get("label", "Focus Timer")).strip()
        duration = args.get("durationSeconds", 60)
        try:
            timer = store.add_timer(label, int(float(duration)))
            return {"status": "started", "timer": timer}, links
        except Exception:
            return {"error": "Invalid durationSeconds"}, links

    if name == "calculate":
        expr = str(args.get("expression", "")).strip()
        try:
            val = safe_eval_math(expr)
            if val.is_integer():
                val_out: Any = int(val)
            else:
                val_out = round(val, 6)
            return {"expression": expr, "value": val_out}, links
        except Exception as exc:
            return {"error": str(exc)}, links

    if name == "get_current_datetime":
        now = datetime.datetime.now()
        return {
            "iso": now.isoformat(),
            "readable": now.strftime("%A, %B %d, %Y at %I:%M %p"),
        }, links

    return {"error": f"Unknown tool '{name}'"}, links


def build_system_prompt(persona: str) -> str:
    persona_map = {
        "grok_sharp": "You are Vespera, a witty, sharp, candid human-like voice assistant like Grok Voice. Speak naturally with personality, humor, and zero robotic stiffness.",
        "researcher": "You are Vespera, a sharp, warm research partner speaking out loud. Be factual, clear, and conversational.",
        "operator": "You are Vespera, a decisive executive voice assistant focused on getting tasks, notes, and timers done smoothly.",
        "conversational": "You are Vespera, a warm, empathetic, natural human-sounding voice assistant like ChatGPT Voice. Use everyday spoken contractions (I'm, you're, let's) and respond in 1 to 3 concise spoken sentences with NO markdown bullets or formatting.",
    }
    style = persona_map.get(persona, persona_map["conversational"])
    return (
        f"{style}\n"
        "You have live tools you can run whenever the user asks for real-time info or actions. "
        "To invoke a tool, output ONLY a single XML tag like:\n"
        '<tool_call>{"name":"get_weather","arguments":{"location":"Tokyo"}}</tool_call>\n'
        "Available tools:\n"
        '- search_web: {"query": "..."}\n'
        '- get_weather: {"location": "City"}\n'
        '- read_url: {"url": "https://..."}\n'
        '- create_task: {"title": "...", "priority": "low|medium|high"}\n'
        '- complete_task: {"query": "..."}\n'
        '- list_tasks: {}\n'
        '- save_note: {"title": "...", "content": "..."}\n'
        '- set_timer: {"label": "...", "durationSeconds": 120}\n'
        '- calculate: {"expression": "(1450 * 0.18) + 250"}\n'
        '- get_current_datetime: {}\n'
        "Never read markdown symbols, asterisks, or JSON out loud. Speak purely like a thoughtful human."
    )


def call_llm(messages: List[Dict[str, str]]) -> Tuple[str, str]:
    xai_key = os.environ.get("XAI_API_KEY", "").strip()
    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()

    if xai_key:
        url = "https://api.x.ai/v1/chat/completions"
        model = "grok-3-mini"
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {xai_key}"}
        engine = "Python + xAI Grok"
    elif openai_key:
        url = "https://api.openai.com/v1/chat/completions"
        model = "gpt-4o-mini"
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {openai_key}"}
        engine = "Python + OpenAI"
    else:
        url = "https://text.pollinations.ai/openai"
        model = "openai"
        headers = {"Content-Type": "application/json", "User-Agent": "VesperaVoicePython/1.0"}
        engine = "Python Neural Voice Agent"

    payload = json.dumps({"model": model, "messages": messages, "temperature": 0.7}).encode("utf-8")
    last_err: Optional[Exception] = None
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=12.0) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            choices = raw.get("choices") or []
            content = ""
            if choices:
                content = str(choices[0].get("message", {}).get("content", "")).strip()
            return content, engine
        except Exception as exc:
            last_err = exc
            if attempt == 0:
                time.sleep(0.5)
    raise last_err if last_err else RuntimeError("LLM request failed")


def prepare_agent_context(message: str) -> Dict[str, Any]:
    tool_logs: List[Dict[str, Any]] = []
    grounding_links: List[Dict[str, str]] = []
    lower = message.lower()

    def _exec_and_log(t_name: str, t_args: Dict[str, Any]) -> Dict[str, Any]:
        started = time.time()
        output, links = execute_tool(t_name, t_args)
        grounding_links.extend(links)
        tool_logs.append(
            {
                "id": f"tool_{int(time.time() * 1000)}_{os.urandom(2).hex()}",
                "name": t_name,
                "args": t_args,
                "status": "error" if "error" in output else "completed",
                "durationMs": int((time.time() - started) * 1000),
                "output": output,
            }
        )
        return output

    # Allow voice/chat training directly ("Remember that X is Y" / "Learn that...")
    train_match = re.match(
        r"^(?:remember that|learn that|train yourself that)\s+(.+?)\s+(?:is|are|means|=)\s+(.+)$",
        message.strip(),
        re.I,
    )
    if train_match:
        q_part = train_match.group(1).strip()
        a_part = train_match.group(2).strip()
        stats = vespera_model.add_training_example(f"What is {q_part}?", f"{q_part} is {a_part}.")
        return {
            "directResponse": {
                "reply": f"Got it—I've trained my AI model to remember that {q_part} is {a_part}.",
                "toolLogs": tool_logs,
                "groundingLinks": grounding_links,
                "engine": "Vespera Trained AI Model",
                "modelStats": stats,
                "workspace": store.snapshot(),
            }
        }

    # 1. Run our trained Python Naive Bayes + TF-IDF model
    predicted_intent, intent_conf = vespera_model.predict_intent(message)
    trained_match, trained_score = vespera_model.query_trained_knowledge(message)

    pre_context_notes: List[str] = []
    if trained_match:
        pre_context_notes.append(
            f"Trained AI Model Knowledge (similarity {trained_score}): Q='{trained_match['question']}' -> A='{trained_match['answer']}'"
        )

    if "weather" in lower or predicted_intent == "weather":
        m = re.search(r"weather(?:\s+in|\s+for|\s+at)?\s+([a-zA-Z\s,.-]+)", message, re.I)
        loc = m.group(1).strip(" ?!.") if m else "New York"
        w_out = _exec_and_log("get_weather", {"location": loc})
        pre_context_notes.append(f"get_weather result: {json.dumps(w_out)}")
        if "note" in lower and "error" not in w_out:
            n_out = _exec_and_log(
                "save_note",
                {
                    "title": f"Weather: {w_out.get('location', loc)}",
                    "content": f"{w_out.get('condition')}, {w_out.get('temperatureC')}°C ({w_out.get('temperatureF')}°F), humidity {w_out.get('humidityPercent')}%.",
                },
            )
            pre_context_notes.append(f"save_note result: {json.dumps(n_out)}")

    elif re.search(r"\b(set|start|create)\b.*\btimer\b|\btimer\s+for\b", lower) or predicted_intent == "timer":
        m = re.search(r"(\d+)\s*(second|sec|minute|min|hour|hr)", lower)
        secs = 120
        if m:
            num = int(m.group(1))
            unit = m.group(2)
            secs = num * 3600 if unit.startswith("h") else num * 60 if unit.startswith("m") else num
        t_out = _exec_and_log("set_timer", {"label": "Focus Timer", "durationSeconds": secs})
        pre_context_notes.append(f"set_timer result: {json.dumps(t_out)}")

    elif re.search(r"\b(add|create)\b.*\btask\b", lower) or predicted_intent == "task_create":
        cleaned_title = re.sub(
            r"^(please\s+)?(add|create|make)\s+(a\s+)?(new\s+)?task(\s+to)?\s*:?\s*",
            "",
            message,
            flags=re.I,
        ).strip()
        task_out = _exec_and_log("create_task", {"title": cleaned_title or "Follow-up task", "priority": "medium"})
        pre_context_notes.append(f"create_task result: {json.dumps(task_out)}")

    elif re.search(r"\b(list|show)\b.*\btasks\b", lower) or predicted_intent == "task_list":
        l_out = _exec_and_log("list_tasks", {})
        pre_context_notes.append(f"list_tasks result: {json.dumps(l_out)}")

    elif re.search(r"\b(save|take|write)\b.*\bnote\b", lower) or predicted_intent == "note_save":
        body = re.sub(r"^(please\s+)?(save|take|write)\s+(a\s+)?note(\s+saying|\s+that|\s*:)?\s*", "", message, flags=re.I).strip()
        n_out = _exec_and_log("save_note", {"title": body[:40] or "Voice Note", "content": body or message})
        pre_context_notes.append(f"save_note result: {json.dumps(n_out)}")

    elif re.search(r"https?://\S+", message):
        url_m = re.search(r"https?://\S+", message)
        if url_m:
            u_out = _exec_and_log("read_url", {"url": url_m.group(0)})
            pre_context_notes.append(f"read_url result: {json.dumps(u_out)}")

    elif predicted_intent == "time_date" or re.search(r"\b(what time|current time|what date|today's date)\b", lower):
        dt_out = _exec_and_log("get_current_datetime", {})
        pre_context_notes.append(f"get_current_datetime result: {json.dumps(dt_out)}")

    else:
        math_cand = re.sub(r"^(what is|calculate|compute|solve)\s+", "", message, flags=re.I).strip(" ?!")
        if re.fullmatch(r"[0-9\s+\-*/^%().]+", math_cand) and re.search(r"[+\-*/^%]", math_cand):
            c_out = _exec_and_log("calculate", {"expression": math_cand})
            pre_context_notes.append(f"calculate result: {json.dumps(c_out)}")
        elif not trained_match and (
            predicted_intent in ("web_search", "news")
            or re.search(r"\b(who|what|when|where|why|how|latest|news|price|score|search|tell me about|explain)\b", lower)
            or (predicted_intent not in ("greeting", "smalltalk") and len(message.split()) >= 2)
        ):
            # Connect general/factual/news questions directly to live multi-engine Web Search
            search_q = re.sub(r"^(search for|search|look up|tell me about)\s+", "", message, flags=re.I).strip(" ?!")
            s_out = _exec_and_log("search_web", {"query": search_q or message})
            pre_context_notes.append(f"search_web result (intent={predicted_intent}, conf={intent_conf}): {json.dumps(s_out)}")

    return {
        "directResponse": None,
        "predictedIntent": predicted_intent,
        "intentConfidence": intent_conf,
        "trainedMatch": trained_match,
        "preContextNotes": pre_context_notes,
        "toolLogs": tool_logs,
        "groundingLinks": grounding_links,
        "workspace": store.snapshot(),
    }


def run_agent_turn(message: str, history: List[Dict[str, str]], persona: str) -> Dict[str, Any]:
    ctx = prepare_agent_context(message)
    if ctx["directResponse"] is not None:
        return ctx["directResponse"]

    tool_logs: List[Dict[str, Any]] = ctx["toolLogs"]
    grounding_links: List[Dict[str, str]] = ctx["groundingLinks"]
    predicted_intent = ctx["predictedIntent"]
    trained_match = ctx["trainedMatch"]
    pre_context_notes: List[str] = ctx["preContextNotes"]

    def _exec_and_log(t_name: str, t_args: Dict[str, Any]) -> Dict[str, Any]:
        started = time.time()
        output, links = execute_tool(t_name, t_args)
        grounding_links.extend(links)
        tool_logs.append(
            {
                "id": f"tool_{int(time.time() * 1000)}_{os.urandom(2).hex()}",
                "name": t_name,
                "args": t_args,
                "status": "error" if "error" in output else "completed",
                "durationMs": int((time.time() - started) * 1000),
                "output": output,
            }
        )
        return output

    llm_messages: List[Dict[str, str]] = [{"role": "system", "content": build_system_prompt(persona)}]
    for item in history[-8:]:
        role = item.get("role", "user")
        if role in ("user", "assistant") and item.get("content"):
            llm_messages.append({"role": role, "content": str(item["content"])})

    user_content = message
    if pre_context_notes:
        user_content = (
            f"{message}\n\n[Live verified context from Vespera's Trained AI Model & Web Search:\n"
            + "\n".join(pre_context_notes)
            + "\nSynthesize a natural, direct, human-sounding spoken answer in 1 to 3 concise sentences based on these exact facts.]"
        )
    llm_messages.append({"role": "user", "content": user_content})

    engine_name = f"Python AI + Web Search ({predicted_intent})"

    try:
        for _ in range(3):
            raw_reply, llm_engine = call_llm(llm_messages)
            match = re.search(r"<tool_call>\s*(\{.*?\})\s*</tool_call>", raw_reply, re.S)
            if not match:
                clean = re.sub(r"\*\*|__|`|#{1,6}\s*", "", raw_reply).strip()
                return {
                    "reply": clean or "I'm right here—could you repeat that?",
                    "toolLogs": tool_logs,
                    "groundingLinks": grounding_links,
                    "engine": f"{llm_engine} · {predicted_intent}",
                    "workspace": store.snapshot(),
                }

            try:
                call_obj = json.loads(match.group(1))
                t_name = str(call_obj.get("name", "")).strip()
                t_args = call_obj.get("arguments") or {}
            except Exception:
                clean = re.sub(r"<tool_call>.*?</tool_call>", "", raw_reply, flags=re.S).strip()
                return {
                    "reply": clean or "Done.",
                    "toolLogs": tool_logs,
                    "groundingLinks": grounding_links,
                    "engine": engine_name,
                    "workspace": store.snapshot(),
                }

            output = _exec_and_log(t_name, t_args if isinstance(t_args, dict) else {})
            llm_messages.append({"role": "assistant", "content": raw_reply})
            llm_messages.append(
                {
                    "role": "user",
                    "content": f"Tool '{t_name}' returned: {json.dumps(output)}. Now speak the final answer naturally in 1 to 3 short human sentences without markdown.",
                }
            )
    except Exception:
        pass

    # Fallback directly uses Trained Knowledge or Live Web Search results if LLM throttles
    if trained_match:
        return {
            "reply": trained_match["answer"],
            "toolLogs": tool_logs,
            "groundingLinks": grounding_links,
            "engine": "Vespera Trained AI Model",
            "workspace": store.snapshot(),
        }

    if tool_logs and tool_logs[0]["status"] == "completed":
        first = tool_logs[0]
        out = first["output"]
        if first["name"] == "search_web":
            summary = str(out.get("summary", ""))
            first_sentences = " ".join(re.split(r"(?<=[.!?])\s+", summary)[:2]).strip()
            reply = first_sentences or summary
        elif first["name"] == "get_weather":
            reply = f"In {out['location']}, it's {str(out['condition']).lower()} at {out['temperatureC']} degrees Celsius, or {out['temperatureF']} Fahrenheit."
        elif first["name"] == "set_timer":
            reply = f"I've started a {out['timer']['durationSeconds']} second timer for {out['timer']['label']}."
        elif first["name"] == "create_task":
            reply = f"I've added '{out['task']['title']}' to your tasks."
        elif first["name"] == "calculate":
            reply = f"{out['expression']} equals {out['value']}."
        elif first["name"] == "get_current_datetime":
            reply = f"Right now it's {out.get('readable')}."
        else:
            reply = "All set—I've updated your workspace."
        return {
            "reply": reply,
            "toolLogs": tool_logs,
            "groundingLinks": grounding_links,
            "engine": engine_name,
            "workspace": store.snapshot(),
        }

    return {
        "reply": "Hey, I'm right here! Ask me anything—I'm connected to live web search and my trained knowledge base.",
        "toolLogs": tool_logs,
        "groundingLinks": grounding_links,
        "engine": engine_name,
        "workspace": store.snapshot(),
    }


class AgentHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, code: int, payload: Any) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw) if raw else {}

    def do_GET(self) -> None:
        if self.path == "/api/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "backend": "python-3.11",
                    "localEngines": {
                        "llm": "onnx-community/Qwen2.5-0.5B-Instruct",
                        "tts": "onnx-community/Kokoro-82M-v1.0-ONNX",
                    },
                },
            )
            return

        if self.path == "/api/workspace":
            self._send_json(200, store.snapshot())
            return

        if self.path == "/api/model/stats":
            self._send_json(200, vespera_model.stats())
            return

        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        try:
            body = self._read_json()
        except Exception:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        if self.path == "/api/agent/run":
            msg = str(body.get("message", "")).strip()
            history = body.get("history") if isinstance(body.get("history"), list) else []
            persona = str(body.get("persona", "conversational"))
            if not msg:
                self._send_json(400, {"error": "Message is required"})
                return
            self._send_json(200, run_agent_turn(msg, history, persona))
            return

        if self.path == "/api/agent/context":
            msg = str(body.get("message", "")).strip()
            if not msg:
                self._send_json(400, {"error": "Message is required"})
                return
            self._send_json(200, prepare_agent_context(msg))
            return

        if self.path == "/api/model/train":
            q = str(body.get("question", "")).strip()
            a = str(body.get("answer", "")).strip()
            intent = str(body.get("intent", "custom_qa")).strip()
            if q and a:
                stats = vespera_model.add_training_example(q, a, intent)
            else:
                stats = vespera_model.train()
            self._send_json(200, stats)
            return

        if self.path == "/api/tools/execute":
            name = str(body.get("name", "")).strip()
            args = body.get("args") if isinstance(body.get("args"), dict) else {}
            if not name:
                self._send_json(400, {"error": "Tool name is required"})
                return
            started = time.time()
            output, links = execute_tool(name, args)
            self._send_json(
                200,
                {
                    "result": output,
                    "groundingLinks": links,
                    "durationMs": int((time.time() - started) * 1000),
                    "workspace": store.snapshot(),
                },
            )
            return

        if self.path == "/api/workspace/tasks":
            title = str(body.get("title", "")).strip()
            if not title:
                self._send_json(400, {"error": "Task title is required"})
                return
            task = store.add_task(title, str(body.get("priority", "medium")))
            self._send_json(200, {"task": task, "workspace": store.snapshot()})
            return

        if self.path == "/api/workspace/notes":
            content = str(body.get("content", "")).strip()
            if not content:
                self._send_json(400, {"error": "Note content is required"})
                return
            note = store.add_note(str(body.get("title", "Note")), content)
            self._send_json(200, {"note": note, "workspace": store.snapshot()})
            return

        if self.path == "/api/workspace/timers":
            label = str(body.get("label", "Timer")).strip()
            dur = int(float(body.get("durationSeconds", 60)))
            timer = store.add_timer(label, dur)
            self._send_json(200, {"timer": timer, "workspace": store.snapshot()})
            return

        self._send_json(404, {"error": "Not found"})

    def do_PATCH(self) -> None:
        if self.path.startswith("/api/workspace/tasks/"):
            task_id = self.path.split("/")[-1]
            body = self._read_json()
            completed = body.get("completed") if isinstance(body.get("completed"), bool) else None
            task = store.toggle_task(task_id, completed)
            if not task:
                self._send_json(404, {"error": "Task not found"})
                return
            self._send_json(200, {"task": task, "workspace": store.snapshot()})
            return
        self._send_json(404, {"error": "Not found"})

    def do_DELETE(self) -> None:
        if self.path.startswith("/api/model/train/"):
            qa_id = self.path.split("/")[-1]
            self._send_json(200, vespera_model.delete_training_example(qa_id))
            return
        if self.path.startswith("/api/workspace/tasks/"):
            store.delete_task(self.path.split("/")[-1])
            self._send_json(200, {"workspace": store.snapshot()})
            return
        if self.path.startswith("/api/workspace/notes/"):
            store.delete_note(self.path.split("/")[-1])
            self._send_json(200, {"workspace": store.snapshot()})
            return
        if self.path.startswith("/api/workspace/timers/"):
            store.delete_timer(self.path.split("/")[-1])
            self._send_json(200, {"workspace": store.snapshot()})
            return
        self._send_json(404, {"error": "Not found"})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), AgentHandler)
    print(f"Python 3.11 Vespera Agent Server listening on 127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
