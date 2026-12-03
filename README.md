# 🧠 MI-AI (Artificial Market Intelligence)

## 🎯 Value Proposition: Your Private Researcher

MI-AI transforms the complexity of research across multiple sources and disciplines into **structured executive reports, ready to support decision-making.**

Our main goal is to address one of the biggest bottlenecks in modern consulting: **fragmented information and the time spent synthesizing it.**


---

## ⚙️ ARCHITECTURE AND BACKEND: SELF-HOSTED LLMs

The system is designed to run language models locally through **Ollama**. This provides **complete privacy** and removes reliance on third-party APIs, which is essential when handling sensitive data.

### 💻 Runtime Requirements
*   **Ollama:** Must be installed and running in the background.
*   **Local Model:** Download a compatible model (e.g., `llama2`, `mistral`) using the command `ollama pull <model_name>`.

---

## 🔍 Multi-Agent Architecture: The Analysis Engine

The system orchestrates multiple roles, with its reasoning engine powered by local models.

### 🏛️ Agent Types (The Specialists)
*   **Extractor/Detective Agent:** (Role: Detective). Extracts facts without interpretation.
*   **Synthesizer/Curator Agent:** (Role: Editor-in-Chief). Creates a coherent narrative.
*   **Critical Analyst Agent:** (Role: Critic). Looks for logical flaws.
*   **Generative Agent:** (Role: Visionary). Proposes new hypotheses.

---

## 🌐 Data Sources (The Fuel)

The *backend* supports multiple information sources:

1.  **Document Knowledge Base:** (RAG - PDFs/documents)
    *   *Method:* Vectorization and semantic search.
2.  **Web Crawling:** (User-provided URLs)
    *   *Method:* Advanced web content scraping.

---

## 🔌 MCP Server (for Other Agents)

Other agents (Cursor, Claude Desktop, etc.) can call MI-AI pipelines through the Model Context Protocol.

- Entry point: `mcp_server.py` (stdio)
- For setup instructions, available tools, and a Cursor `mcp.json` example, see [MCP.md](MCP.md).

## 🧩 Installing the Obsidian Plugin from Source

The plugin build creates a self-contained runtime package at `plugin/dist/mi-ai-brain`, including the FastAPI server and its Python modules.

1. Install Node.js, Python 3.10 or newer, and [Ollama](https://ollama.com/).
2. From the repository, build the plugin:

   ```sh
   cd plugin
   npm ci
   npm run build
   ```

3. Copy `plugin/dist/mi-ai-brain` into your vault's `.obsidian/plugins/` directory.
4. Enable **MI-AI Second Brain** in Obsidian, then open its settings and click **Preparar backend**. This creates a plugin-local virtual environment and installs `requirements.txt`; the first installation may take several minutes.
5. Start Ollama and download a model, for example with `ollama pull llama3.1`. Select it in the plugin settings.

The plugin only starts FastAPI after the backend environment is prepared, and checks `/health` before enabling requests.

## 🚀 Development Roadmap (Toward the Full Product)

*   **PHASE 1 (Completed):** Advanced Text Analyst (PDFs/documents).
*   **PHASE 2 (Current): Basic Web Researcher:**
    *   *Focus:* Integrate web scraping and the debate pattern.
    *   *Outcome:* Compare perspectives using real-time sources (URLs).
*   **PHASE 3: Mastery — Idea Lab:** (Maintain a focus on full orchestration).
