import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath, quiet: true });
} else {
  config({ quiet: true });
}

function presence(name) {
  const v = process.env[name];
  return Boolean(typeof v === "string" && v.trim().length > 0);
}

async function fetchJson(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text: text.slice(0, 300) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      json: null,
      text: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const summary = {
    envConfigured: {
      AI_PRIMARY_PROVIDER: process.env.AI_PRIMARY_PROVIDER ?? "(default google)",
      AI_FALLBACK_PROVIDERS:
        process.env.AI_FALLBACK_PROVIDERS ?? "(default openrouter,groq,openai)",
      AI_FALLBACK_ENABLED: process.env.AI_FALLBACK_ENABLED ?? "(default false)",
      GOOGLE_GENERATIVE_AI_API_KEY: presence("GOOGLE_GENERATIVE_AI_API_KEY"),
      GEMINI_MODEL: process.env.GEMINI_MODEL ?? "(unset)",
      OPENROUTER_API_KEY: presence("OPENROUTER_API_KEY"),
      OPENROUTER_MODEL: process.env.OPENROUTER_MODEL ?? "(unset)",
      GROQ_API_KEY: presence("GROQ_API_KEY"),
      GROQ_MODEL: process.env.GROQ_MODEL ?? "(unset)",
      OPENAI_API_KEY: presence("OPENAI_API_KEY"),
      OPENAI_MODEL: process.env.OPENAI_MODEL ?? "(unset)",
      EMBEDDING_PROVIDER: process.env.EMBEDDING_PROVIDER ?? "(default google)",
      GEMINI_EMBEDDING_MODEL: process.env.GEMINI_EMBEDDING_MODEL ?? "(unset)",
      GEMINI_EMBEDDING_DIMENSIONS:
        process.env.GEMINI_EMBEDDING_DIMENSIONS ?? "(default 1536)",
    },
    providers: {},
  };

  // 1. Google Gemini Models API
  if (presence("GOOGLE_GENERATIVE_AI_API_KEY")) {
    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY.trim();
    const res = await fetchJson(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
      { "x-goog-api-key": apiKey }
    );
    if (res.ok && res.json && Array.isArray(res.json.models)) {
      const models = res.json.models.map((m) => ({
        id: String(m.name || "").replace(/^models\//, ""),
        methods: m.supportedGenerationMethods ?? [],
        inputTokenLimit: m.inputTokenLimit ?? null,
        outputTokenLimit: m.outputTokenLimit ?? null,
      }));
      const configuredGen = process.env.GEMINI_MODEL?.trim();
      const configuredEmb = process.env.GEMINI_EMBEDDING_MODEL?.trim();
      const embedCandidates = models
        .filter((m) => m.methods.includes("embedContent"))
        .map((m) => m.id);

      let embedding1536Test = null;
      const probeModel =
        (configuredEmb && embedCandidates.includes(configuredEmb)
          ? configuredEmb
          : embedCandidates[0]) ?? null;
      if (probeModel) {
        const embRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${probeModel}:embedContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify({
              model: `models/${probeModel}`,
              content: { parts: [{ text: "RetainOS verification" }] },
              outputDimensionality: 1536,
            }),
          }
        );
        const embData = await embRes.json().catch(() => null);
        embedding1536Test = {
          model: probeModel,
          ok: embRes.ok,
          status: embRes.status,
          dimensions: Array.isArray(embData?.embedding?.values)
            ? embData.embedding.values.length
            : null,
          error: embData?.error?.message ?? null,
        };
      }

      const flashAndProModels = models
        .filter(
          (m) =>
            m.methods.includes("generateContent") &&
            /gemini-(2|3)/i.test(m.id) &&
            !/tts|image|robotics|computer-use|live|deep-research|transcribe/i.test(m.id)
        )
        .slice(0, 20)
        .map((m) => m.id);

      const probeGenCandidates = Array.from(
        new Set(
          [
            configuredGen && models.some((m) => m.id === configuredGen) ? configuredGen : null,
            "gemini-3.5-flash-lite",
            "gemini-3.1-flash-lite",
          ].filter((id) => Boolean(id) && models.some((m) => m.id === id))
        )
      ).slice(0, 3);

      const TINY_PNG_B64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABDQottAAAAABJRU5ErkJggg==";

      async function probeGeminiModelCapabilities(genModel) {
        const callGen = async (body) => {
          const r = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${genModel}:generateContent`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey,
              },
              body: JSON.stringify(body),
            }
          );
          const d = await r.json().catch(() => null);
          return { ok: r.ok, status: r.status, data: d };
        };

        const [textProbe, jsonProbe, toolProbe, visionProbe] = await Promise.all([
          callGen({
            contents: [{ parts: [{ text: "Respond with OK" }] }],
            generationConfig: { maxOutputTokens: 16 },
          }),
          callGen({
            contents: [{ parts: [{ text: 'Return JSON with status="ok".' }] }],
            generationConfig: {
              maxOutputTokens: 64,
              responseMimeType: "application/json",
              responseSchema: {
                type: "OBJECT",
                properties: { status: { type: "STRING" } },
                required: ["status"],
              },
            },
          }),
          callGen({
            contents: [{ parts: [{ text: "Call lookup_window for sku AP-BUDS." }] }],
            tools: [
              {
                functionDeclarations: [
                  {
                    name: "lookup_window",
                    description: "Lookup return window days for a SKU.",
                    parameters: {
                      type: "OBJECT",
                      properties: { sku: { type: "STRING" } },
                      required: ["sku"],
                    },
                  },
                ],
              },
            ],
            generationConfig: { maxOutputTokens: 64 },
          }),
          callGen({
            contents: [
              {
                parts: [
                  { text: "Describe if this PNG image is visible in one short sentence." },
                  { inlineData: { mimeType: "image/png", data: TINY_PNG_B64 } },
                ],
              },
            ],
            generationConfig: { maxOutputTokens: 64 },
          }),
        ]);

        const readParts = (d) => d?.candidates?.[0]?.content?.parts ?? [];
        const readText = (d) =>
          readParts(d)
            .map((p) => p?.text ?? "")
            .join("")
            .trim() || null;

        let jsonValid = false;
        try {
          const parsed = JSON.parse(readText(jsonProbe.data) ?? "");
          jsonValid = parsed?.status === "ok";
        } catch {
          jsonValid = false;
        }

        const hasFunctionCall = readParts(toolProbe.data).some((p) =>
          Boolean(p?.functionCall?.name)
        );
        const visionText = readText(visionProbe.data);

        return {
          model: genModel,
          ok: textProbe.ok && Boolean(readText(textProbe.data)),
          status: textProbe.status,
          textPreview: readText(textProbe.data)?.slice(0, 40) ?? null,
          error: textProbe.data?.error?.message ?? null,
          capabilities: {
            text: textProbe.ok && Boolean(readText(textProbe.data)),
            structuredJson: jsonProbe.ok && jsonValid,
            toolCalling: toolProbe.ok && hasFunctionCall,
            vision: visionProbe.ok && Boolean(visionText),
          },
          capabilityStatuses: {
            structuredJson: jsonProbe.status,
            toolCalling: toolProbe.status,
            vision: visionProbe.status,
          },
        };
      }

      const generationProbes = [];
      for (const genModel of probeGenCandidates) {
        generationProbes.push(await probeGeminiModelCapabilities(genModel));
      }

      summary.providers.google = {
        ok: true,
        configuredGenExists: configuredGen
          ? models.some((m) => m.id === configuredGen)
          : null,
        configuredEmbExists: configuredEmb
          ? models.some((m) => m.id === configuredEmb)
          : null,
        flashAndProModels,
        generationProbes,
        embedCandidates,
        embedding1536Test,
      };
    } else {
      summary.providers.google = {
        ok: false,
        status: res.status,
        error: res.json?.error?.message ?? res.text,
      };
    }
  } else {
    summary.providers.google = { ok: false, reason: "Missing GOOGLE_GENERATIVE_AI_API_KEY" };
  }

  // 2. OpenRouter Models API
  if (presence("OPENROUTER_API_KEY")) {
    const apiKey = process.env.OPENROUTER_API_KEY.trim();
    const res = await fetchJson("https://openrouter.ai/api/v1/models", {
      Authorization: `Bearer ${apiKey}`,
    });
    if (res.ok && res.json && Array.isArray(res.json.data)) {
      const configuredModel = process.env.OPENROUTER_MODEL?.trim();
      const matched = configuredModel
        ? res.json.data.find((m) => m.id === configuredModel)
        : null;
      const sampleVerified = res.json.data
        .filter((m) =>
          [
            "google/gemini-2.5-flash",
            "openai/gpt-4.1-mini",
            "openai/gpt-4o-mini",
            "openai/gpt-5-mini",
            "anthropic/claude-3.5-haiku",
          ].includes(m.id)
        )
        .map((m) => ({
          id: m.id,
          inputModalities: m.architecture?.input_modalities ?? [],
          supportedParams: m.supported_parameters ?? [],
        }));
      summary.providers.openrouter = {
        ok: true,
        totalModels: res.json.data.length,
        configuredModelExists: Boolean(matched),
        configuredModelMeta: matched
          ? {
              id: matched.id,
              inputModalities: matched.architecture?.input_modalities ?? [],
              supportedParams: matched.supported_parameters ?? [],
            }
          : null,
        sampleVerified,
      };
    } else {
      summary.providers.openrouter = {
        ok: false,
        status: res.status,
        error: res.json?.error?.message ?? res.text,
      };
    }
  } else {
    summary.providers.openrouter = { ok: false, reason: "Missing OPENROUTER_API_KEY" };
  }

  // 3. Groq Models API
  if (presence("GROQ_API_KEY")) {
    const apiKey = process.env.GROQ_API_KEY.trim();
    const res = await fetchJson("https://api.groq.com/openai/v1/models", {
      Authorization: `Bearer ${apiKey}`,
    });
    if (res.ok && res.json && Array.isArray(res.json.data)) {
      const configuredModel = process.env.GROQ_MODEL?.trim();
      const ids = res.json.data
        .filter((m) => m.active !== false)
        .map((m) => m.id)
        .sort();
      summary.providers.groq = {
        ok: true,
        configuredModelExists: configuredModel ? ids.includes(configuredModel) : null,
        availableModels: ids,
      };
    } else {
      summary.providers.groq = {
        ok: false,
        status: res.status,
        error: res.json?.error?.message ?? res.text,
      };
    }
  } else {
    summary.providers.groq = { ok: false, reason: "Missing GROQ_API_KEY" };
  }

  // 4. OpenAI Models API
  if (presence("OPENAI_API_KEY")) {
    const apiKey = process.env.OPENAI_API_KEY.trim();
    const res = await fetchJson("https://api.openai.com/v1/models", {
      Authorization: `Bearer ${apiKey}`,
    });
    if (res.ok && res.json && Array.isArray(res.json.data)) {
      const configuredModel = process.env.OPENAI_MODEL?.trim();
      const ids = res.json.data.map((m) => m.id);
      summary.providers.openai = {
        ok: true,
        configuredModelExists: configuredModel ? ids.includes(configuredModel) : null,
        gptModels: ids
          .filter((id) => /^gpt-(4o|4\.1|5)/i.test(id))
          .sort()
          .slice(0, 20),
        embeddingModels: ids
          .filter((id) => /embedding/i.test(id))
          .sort(),
      };
    } else {
      summary.providers.openai = {
        ok: false,
        status: res.status,
        error: res.json?.error?.message ?? res.text,
      };
    }
  } else {
    summary.providers.openai = { ok: false, reason: "Missing OPENAI_API_KEY" };
  }

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error("Verification script failed:", err);
  process.exit(1);
});
