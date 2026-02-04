export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      res.status(405).json({ error: "POST only" });
      return;
    }

    const { prompt, schema, sampleRows } = req.body || {};
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: "Missing OPENAI_API_KEY on server" });
      return;
    }

    // Keep the payload small for hackathon demos.
    const rows = Array.isArray(sampleRows) ? sampleRows.slice(0, 50) : [];

    const context = {
      schema: schema || null,
      sample_rows: rows,
    };

    const userPrompt = (prompt || "").trim() || "Give general insights and key takeaways from this dataset.";

    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              "You are a sharp data analyst. Give concise, actionable insights. Use bullets. If you make assumptions due to sampling, say so."
          },
          {
            role: "user",
            content:
              `Here is dataset context (schema + sample rows):\n${JSON.stringify(context, null, 2)}\n\nUser request: ${userPrompt}`
          }
        ],
      }),
    });

    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      res.status(r.status).json({ error: data });
      return;
    }

    const text = data?.choices?.[0]?.message?.content || "";

    // Allow optional structured tables later; for now just return text.
    res.status(200).json({ text });
  } catch (e) {
    res.status(500).json({ error: e?.message || "Server error" });
  }
}
