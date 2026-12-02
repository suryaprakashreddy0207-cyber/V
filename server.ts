import { spawn } from "child_process";
import "dotenv/config";
import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";

const PYTHON_PORT = Number(process.env.PYTHON_AGENT_PORT || "3001");
const PYTHON_URL = `http://127.0.0.1:${PYTHON_PORT}`;

function startPythonBackend() {
  const py = spawn("python3", [path.resolve(process.cwd(), "backend/agent_server.py")], {
    env: { ...process.env, PYTHON_AGENT_PORT: String(PYTHON_PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });

  py.stdout.on("data", (chunk: Buffer) => {
    process.stdout.write(`[python] ${chunk.toString()}`);
  });
  py.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(`[python-err] ${chunk.toString()}`);
  });
  py.on("exit", (code) => {
    console.error(`Python agent exited with code ${code}; restarting in 1s...`);
    setTimeout(startPythonBackend, 1000);
  });
  return py;
}

async function startServer() {
  startPythonBackend();

  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: "2mb" }));

  // Proxy all /api/* requests directly to the Python 3.11 AI & Agentic server
  app.use("/api", async (req, res) => {
    const targetUrl = `${PYTHON_URL}/api${req.url}`;
    try {
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers: { "Content-Type": "application/json" },
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      });
      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader(
        "Content-Type",
        upstream.headers.get("Content-Type") || "application/json"
      );
      res.send(text);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? `Python backend starting: ${err.message}`
            : "Python backend unavailable",
      });
    }
  });

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Vespera server running on http://0.0.0.0:${PORT} (Python AI backend on :${PYTHON_PORT})`);
  });
}

startServer();
