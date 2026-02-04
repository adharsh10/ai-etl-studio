import React, { useMemo, useState } from "react";
import { Sparkles, Wand2, BarChart3, Send, RefreshCw } from "lucide-react";

function computeQuickInsights(sampleRows) {
  if (!Array.isArray(sampleRows) || sampleRows.length === 0) {
    return { text: "No data loaded yet. Run the workflow (or Preview a node) first.", tables: [] };
  }

  const cols = Object.keys(sampleRows[0] || {});
  const nullCounts = {};
  for (const c of cols) nullCounts[c] = 0;

  const n = sampleRows.length;
  for (let i = 0; i < n; i++) {
    const row = sampleRows[i] || {};
    for (const c of cols) {
      const v = row[c];
      if (v === null || v === undefined || v === "") nullCounts[c] += 1;
    }
  }

  // Detect numeric columns from sample
  const numericCols = cols.filter((c) => {
    let hits = 0;
    const m = Math.min(n, 50);
    for (let i = 0; i < m; i++) {
      const v = sampleRows[i]?.[c];
      if (v === null || v === undefined || v === "") continue;
      if (!Number.isNaN(Number(v))) hits += 1;
    }
    return hits >= Math.min(5, Math.floor(m / 2));
  });

  const numRows = [];
  for (const c of numericCols) {
    const vals = sampleRows
      .map((r) => Number(r?.[c]))
      .filter((v) => Number.isFinite(v));
    if (!vals.length) continue;
    vals.sort((a, b) => a - b);
    const sum = vals.reduce((a, b) => a + b, 0);
    const mean = sum / vals.length;
    const median = vals[Math.floor(vals.length * 0.5)];
    numRows.push([c, vals.length, mean.toFixed(2), median.toFixed(2), vals[0], vals[vals.length - 1]]);
  }

  const textLines = [
    `Rows (sample): ${n}`,
    `Columns: ${cols.length}`,
    "",
    "Null/empty counts (sample):",
    ...cols.map((c) => `- ${c}: ${nullCounts[c]}`),
  ];

  const tables = numRows.length
    ? [
        {
          title: "Numeric summary (sample)",
          columns: ["column", "n", "mean", "median", "min", "max"],
          rows: numRows,
        },
      ]
    : [];

  return { text: textLines.join("\n"), tables };
}


function inferColumnTypes(sampleRows) {
  if (!Array.isArray(sampleRows) || sampleRows.length === 0) return { columns: [] };
  const cols = Object.keys(sampleRows[0] || {});
  const n = sampleRows.length;
  const columns = cols.map((name) => {
    let numHits = 0, dateHits = 0, strHits = 0;
    const m = Math.min(n, 80);
    for (let i = 0; i < m; i++) {
      const v = sampleRows[i]?.[name];
      if (v === null || v === undefined || v === "") continue;
      const s = String(v);
      const num = Number(s);
      if (!Number.isNaN(num) && Number.isFinite(num)) { numHits++; continue; }
      const t = Date.parse(s);
      if (!Number.isNaN(t)) { dateHits++; continue; }
      strHits++;
    }
    let type = "string";
    const denom = Math.max(1, Math.min(n, 80));
    if (numHits / denom > 0.35) type = "number";
    else if (dateHits / denom > 0.35) type = "date";
    return { name, type };
  });
  return { columns };
}

function topKForColumn(sampleRows, col, k = 10) {
  const freq = new Map();
  for (const r of sampleRows) {
    const v = r?.[col];
    const key = v === null || v === undefined || v === "" ? "(empty)" : String(v);
    freq.set(key, (freq.get(key) || 0) + 1);
  }
  const arr = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]).slice(0, k);
  return arr;
}

function pearson(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 3) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    const xi = x[i], yi = y[i];
    if (!Number.isFinite(xi) || !Number.isFinite(yi)) continue;
    sx += xi; sy += yi; sxx += xi * xi; syy += yi * yi; sxy += xi * yi; cnt++;
  }
  if (cnt < 3) return null;
  const cov = sxy - (sx * sy) / cnt;
  const vx = sxx - (sx * sx) / cnt;
  const vy = syy - (sy * sy) / cnt;
  if (vx <= 0 || vy <= 0) return null;
  return cov / Math.sqrt(vx * vy);
}

function correlationPairs(sampleRows, numericCols, topN = 8) {
  const series = {};
  for (const c of numericCols) {
    series[c] = sampleRows.map((r) => {
      const v = r?.[c];
      const num = Number(v);
      return Number.isFinite(num) ? num : NaN;
    });
  }
  const pairs = [];
  for (let i = 0; i < numericCols.length; i++) {
    for (let j = i + 1; j < numericCols.length; j++) {
      const a = numericCols[i], b = numericCols[j];
      const r = pearson(series[a], series[b]);
      if (r === null) continue;
      pairs.push([a, b, r]);
    }
  }
  pairs.sort((p1, p2) => Math.abs(p2[2]) - Math.abs(p1[2]));
  return pairs.slice(0, topN).map(([a, b, r]) => [a, b, r.toFixed(3)]);
}

function detectOutliersZ(sampleRows, col, z = 3.0, maxRows = 10) {
  const vals = [];
  for (const r of sampleRows) {
    const v = Number(r?.[col]);
    if (Number.isFinite(v)) vals.push(v);
  }
  if (vals.length < 10) return [];
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const varr = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
  const sd = Math.sqrt(varr) || 1;
  const out = [];
  for (let i = 0; i < Math.min(sampleRows.length, 200); i++) {
    const v = Number(sampleRows[i]?.[col]);
    if (!Number.isFinite(v)) continue;
    const score = (v - mean) / sd;
    if (Math.abs(score) >= z) out.push([i, v, score.toFixed(2)]);
    if (out.length >= maxRows) break;
  }
  return out;
}

function generateInsightsFromPrompt(sampleRows, prompt, schema) {
  const p = (prompt || "").trim();
  const outQuick = computeQuickInsights(sampleRows || []);
  if (!p) {
    // General insights
    const cols = Object.keys(sampleRows?.[0] || {});
    const inferred = schema?.columns?.length ? schema : inferColumnTypes(sampleRows);
    const numericCols = (inferred.columns || []).filter((c) => c.type === "number").map((c) => c.name);
    const catCols = (inferred.columns || []).filter((c) => c.type === "string").map((c) => c.name);
    const lines = [];
    lines.push("General insights (local heuristics):");
    lines.push("");
    lines.push(`• Rows (sample): ${sampleRows?.length || 0}`);
    lines.push(`• Columns: ${cols.length}`);
    if (numericCols.length) lines.push(`• Numeric columns: ${numericCols.slice(0, 8).join(", ")}${numericCols.length > 8 ? ", ..." : ""}`);
    if (catCols.length) lines.push(`• Categorical columns: ${catCols.slice(0, 8).join(", ")}${catCols.length > 8 ? ", ..." : ""}`);
    lines.push("");
    lines.push("Quick profile:");
    lines.push(outQuick.text);
    const tables = [...(outQuick.tables || [])];
    if (numericCols.length >= 2) {
      tables.push({
        title: "Top correlations (sample)",
        columns: ["col A", "col B", "pearson r"],
        rows: correlationPairs(sampleRows, numericCols, 8),
      });
    }
    if (catCols.length) {
      const c0 = catCols[0];
      const top = topKForColumn(sampleRows, c0, 10).map(([v, c]) => [v, c]);
      tables.push({ title: `Top values: ${c0}`, columns: [c0, "count"], rows: top });
    }
    return { text: lines.join("\\n"), tables };
  }

  const pl = p.toLowerCase();
  const inferred = schema?.columns?.length ? schema : inferColumnTypes(sampleRows);
  const cols = (inferred.columns || []).map((c) => c.name);
  const numericCols = (inferred.columns || []).filter((c) => c.type === "number").map((c) => c.name);
  const catCols = (inferred.columns || []).filter((c) => c.type === "string").map((c) => c.name);

  // Column mention matching (best-effort)
  const mentioned = cols.find((c) => pl.includes(c.toLowerCase()));
  const mentionedNum = numericCols.find((c) => pl.includes(c.toLowerCase()));
  const mentionedCat = catCols.find((c) => pl.includes(c.toLowerCase()));

  // Correlation
  if (pl.includes("correlation") || pl.includes("corr")) {
    if (numericCols.length < 2) return { text: "Not enough numeric columns in the sample to compute correlations.", tables: outQuick.tables || [] };
    return {
      text: `Correlation insights (sample). Showing strongest linear correlations across numeric columns.`,
      tables: [
        ...(outQuick.tables || []),
        { title: "Top correlations (sample)", columns: ["col A", "col B", "pearson r"], rows: correlationPairs(sampleRows, numericCols, 12) },
      ],
    };
  }

  // Top / frequency
  if (pl.includes("top") || pl.includes("most common") || pl.includes("frequency")) {
    const col = mentionedCat || mentioned || catCols[0];
    if (!col) return { text: "Couldn't find a categorical column to rank. Try mentioning a column name.", tables: outQuick.tables || [] };
    const kMatch = pl.match(/top\\s+(\\d+)/);
    const k = kMatch ? Math.max(1, Math.min(25, Number(kMatch[1]))) : 10;
    const rows = topKForColumn(sampleRows, col, k).map(([v, c]) => [v, c]);
    return { text: `Top ${k} values for **${col}** (sample).`, tables: [{ title: `Top values: ${col}`, columns: [col, "count"], rows }] };
  }

  // Outliers
  if (pl.includes("outlier") || pl.includes("anomal") || pl.includes("spike")) {
    const col = mentionedNum || numericCols[0];
    if (!col) return { text: "Couldn't find a numeric column to detect outliers. Try mentioning a numeric column.", tables: outQuick.tables || [] };
    const rows = detectOutliersZ(sampleRows, col, 3.0, 12);
    if (!rows.length) return { text: `No strong outliers detected for ${col} in the sample (z>=3).`, tables: outQuick.tables || [] };
    return {
      text: `Outliers for **${col}** (sample) using z-score threshold 3.0.`,
      tables: [{ title: `Outliers: ${col}`, columns: ["row_index", col, "z_score"], rows }],
    };
  }

  // Distribution / summary for a column
  if (pl.includes("distribution") || pl.includes("hist") || pl.includes("summary")) {
    const col = mentioned || numericCols[0] || catCols[0];
    if (!col) return { text: "No columns found in the sample.", tables: outQuick.tables || [] };
    if (numericCols.includes(col)) {
      // Simple bins
      const vals = sampleRows.map((r) => Number(r?.[col])).filter((v) => Number.isFinite(v));
      if (vals.length < 5) return { text: `Not enough numeric values for ${col} to summarize.`, tables: outQuick.tables || [] };
      vals.sort((a, b) => a - b);
      const min = vals[0], max = vals[vals.length - 1];
      const bins = 8;
      const step = (max - min) / bins || 1;
      const counts = new Array(bins).fill(0);
      for (const v of vals) {
        let b = Math.floor((v - min) / step);
        if (b >= bins) b = bins - 1;
        if (b < 0) b = 0;
        counts[b] += 1;
      }
      const rows = counts.map((c, i) => [`${(min + i * step).toFixed(2)} - ${(min + (i + 1) * step).toFixed(2)}`, c]);
      return { text: `Distribution for **${col}** (sample).`, tables: [{ title: `Histogram: ${col}`, columns: ["bin", "count"], rows }] };
    } else {
      const rows = topKForColumn(sampleRows, col, 15).map(([v, c]) => [v, c]);
      return { text: `Distribution for **${col}** (sample).`, tables: [{ title: `Top values: ${col}`, columns: [col, "count"], rows }] };
    }
  }

  // Default fallback
  return {
    text:
      "I’m using local heuristics (no LLM yet). Try prompts like:\\n" +
      "• top 10 by <column>\\n" +
      "• correlations\\n" +
      "• outliers in <numeric_column>\\n" +
      "• distribution of <column>\\n\\n" +
      "Quick profile:\\n" +
      outQuick.text,
    tables: outQuick.tables || [],
  };
}


export default function AICopilotPanel({
  width = 400,
  sampleRows,
  schema,
  onApplyWorkflow,
}) {
  const [insPrompt, setInsPrompt] = useState("");
  const [insOutput, setInsOutput] = useState("");
  const [insTables, setInsTables] = useState([]);
  const [insLoading, setInsLoading] = useState(false);

  const [chatMode, setChatMode] = useState("workflow"); // workflow | insights
  const [chatInput, setChatInput] = useState("");
  const [messages, setMessages] = useState(() => [
    {
      id: "m0",
      role: "assistant",
      content:
        "I'm your Copilot. Describe the workflow you want, or ask questions about your data.\n\nTip: Run/Preview once to load data context for insights.",
      actions: [],
    },
  ]);

  const canQuickInsights = Array.isArray(sampleRows) && sampleRows.length > 0;

  const schemaHint = useMemo(() => {
    const cols = schema?.columns || schema || [];
    if (!Array.isArray(cols) || cols.length === 0) return "";
    const names = cols
      .map((c) => (typeof c === "string" ? c : c?.name))
      .filter(Boolean)
      .slice(0, 12);
    return names.length ? `Columns: ${names.join(", ")}${cols.length > 12 ? ", ..." : ""}` : "";
  }, [schema]);

  function pushMessage(role, content, actions = []) {
    setMessages((prev) => [...prev, { id: `m${prev.length + 1}`, role, content, actions }]);
  }

  function runQuickInsights() {
    const out = computeQuickInsights(sampleRows || []);
    setInsOutput(out.text);
    setInsTables(out.tables || []);
  }

  async function runAIInsights() {
    setInsLoading(true);
    try {
      // Preferred: call server-side OpenAI (Vercel Serverless Function /api/insights)
      // This keeps your API key out of the browser.
      const prompt = (insPrompt || "").trim();

      const res = await fetch("/api/insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          schema,
          sampleRows: Array.isArray(sampleRows) ? sampleRows.slice(0, 200) : [],
        }),
      });

      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || "Insights request failed");
      }

      const out = await res.json();
      setInsOutput(out.text || "");
      setInsTables(out.tables || []);
    } catch (e) {
      // Fallback for local dev or GitHub Pages (no serverless): run local heuristics
      const out = generateInsightsFromPrompt(sampleRows || [], insPrompt || "", schema);
      setInsOutput(out.text || "");
      setInsTables(out.tables || []);
    } finally {
      setInsLoading(false);
    }
  }

  async function onSendChat() {
    const prompt = chatInput.trim();
    if (!prompt) return;
    setChatInput("");
    pushMessage("user", prompt);

    if (chatMode === "workflow") {
      pushMessage("assistant", "Got it. I can generate a workflow for that (stub for now).", [
        { label: "Apply workflow to canvas", kind: "apply_workflow", payload: { prompt } },
      ]);
    } else {
      pushMessage(
        "assistant",
        "I can help with data questions too. For now, use the Insights panel above (Quick insights works locally; AI insights is stubbed)."
      );
    }
  }

  return (
    <div
      className="h-full border-r bg-white flex flex-col"
      style={{ width, minWidth: 320, maxWidth: 520 }}
    >
      {/* Header */}
      <div className="px-3 py-2 border-b flex items-center gap-2">
        <Sparkles size={16} className="text-purple-600" />
        <div className="font-semibold text-sm">Copilot</div>
        <div className="flex-1" />
        <div className="text-xs text-gray-400">stubbed</div>
      </div>

      {/* Insights (top-left) */}
      <div className="p-3 border-b">
        <div className="flex items-center gap-2 mb-2">
          <BarChart3 size={16} className="text-amber-600" />
          <div className="font-medium text-sm">Generate Insights</div>
          <div className="flex-1" />
          <button
            className="px-2 py-1 text-xs rounded-lg border border-gray-200 hover:bg-gray-50 flex items-center gap-1"
            onClick={() => {
              setInsPrompt("");
              setInsOutput("");
              setInsTables([]);
            }}
            title="Clear"
          >
            <RefreshCw size={12} />
            Clear
          </button>
        </div>

        {schemaHint ? <div className="text-xs text-gray-500 mb-2">{schemaHint}</div> : null}

        <textarea
          value={insPrompt}
          onChange={(e) => setInsPrompt(e.target.value)}
          placeholder="Ask for insights (e.g., top segments, outliers, trends) ..."
          rows={3}
          className="w-full px-3 py-2 rounded-xl border border-gray-200"
        />

        <div className="mt-2 flex gap-2">
          <button
            className="flex-1 px-3 py-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-sm"
            onClick={runQuickInsights}
            disabled={!canQuickInsights}
            title={!canQuickInsights ? "Run/Preview once to load data" : "Compute summary stats"}
          >
            Quick insights
          </button>
          <button
            className="flex-1 px-3 py-2 rounded-xl border border-gray-200 bg-gray-900 text-white hover:bg-gray-800 text-sm flex items-center justify-center gap-2"
            onClick={runAIInsights}
            disabled={insLoading || (!canQuickInsights && !insPrompt.trim())}
          >
            <Wand2 size={14} />
            {insLoading ? "Thinking..." : "AI insights"}
          </button>
        </div>

        <div className="mt-3 border rounded-xl bg-[#fafafa] max-h-52 overflow-auto p-2">
          <pre className="text-xs whitespace-pre-wrap m-0">{insOutput || "No insights yet."}</pre>

          {insTables?.map((t, idx) => (
            <div key={idx} className="mt-3">
              <div className="text-xs font-semibold mb-1">{t.title}</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr>
                      {t.columns.map((c) => (
                        <th key={c} className="text-left border-b border-gray-200 p-1">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {t.rows.map((r, ridx) => (
                      <tr key={ridx}>
                        {r.map((cell, cidx) => (
                          <td key={cidx} className="border-b border-gray-100 p-1">
                            {String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Chat */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="px-3 py-2 border-b flex items-center gap-2">
          <div className="text-xs text-gray-500">Mode</div>
          <select
            value={chatMode}
            onChange={(e) => setChatMode(e.target.value)}
            className="px-2 py-1 rounded-lg border border-gray-200 text-sm"
          >
            <option value="workflow">Workflow</option>
            <option value="insights">Insights</option>
          </select>
          <div className="flex-1" />
          <div className="text-xs text-gray-400">Chat</div>
        </div>

        <div className="flex-1 overflow-auto p-3 space-y-2">
          {messages.map((m) => (
            <div key={m.id} className={m.role === "user" ? "text-right" : "text-left"}>
              <div
                className={
                  "inline-block max-w-[92%] px-3 py-2 rounded-2xl text-sm " +
                  (m.role === "user"
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100 text-gray-900 border border-gray-200")
                }
              >
                <div className="whitespace-pre-wrap">{m.content}</div>

                {Array.isArray(m.actions) && m.actions.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-2 justify-end">
                    {m.actions.map((a, i) => (
                      <button
                        key={i}
                        className="px-2 py-1 rounded-lg text-xs border border-gray-300 hover:bg-white bg-white/80"
                        onClick={() => {
                          if (a.kind === "apply_workflow") {
                            onApplyWorkflow?.(a.payload?.prompt || "");
                          }
                        }}
                      >
                        {a.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <div className="p-3 border-t flex gap-2">
          <textarea
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={chatMode === "workflow" ? "Describe a workflow..." : "Ask a data question..."}
            rows={2}
            className="flex-1 px-3 py-2 rounded-xl border border-gray-200 resize-none"
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") onSendChat();
            }}
          />
          <button
            className="px-3 py-2 rounded-xl border border-gray-200 bg-gray-900 text-white hover:bg-gray-800 flex items-center gap-2"
            onClick={onSendChat}
            title="Send (Ctrl/Cmd+Enter)"
          >
            <Send size={14} />
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
