import "server-only";
import { z } from "zod";

const emptyToUndefined = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? undefined : val;

const optionalString = () =>
  z.preprocess(emptyToUndefined, z.string().min(1).optional());

const aiProviderNameSchema = z.enum(["google", "openrouter", "groq", "openai"]);
export type AIProviderName = z.infer<typeof aiProviderNameSchema>;

const serverEnvSchema = z.object({
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default("RetainOS"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  SUPABASE_EVIDENCE_BUCKET: z.string().min(1).default("return-evidence"),
  DATABASE_URL: z.string().min(1),
  DIRECT_URL: z.string().min(1),

  CLOUDINARY_CLOUD_NAME: optionalString(),
  CLOUDINARY_API_KEY: optionalString(),
  CLOUDINARY_API_SECRET: optionalString(),

  AI_PRIMARY_PROVIDER: aiProviderNameSchema.default("google"),
  AI_FALLBACK_PROVIDERS: z.string().default("openrouter,groq,openai"),
  AI_FALLBACK_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AI_MAX_STEPS: z.coerce.number().int().min(1).max(20).default(6),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(1),
  AI_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120000)
    .default(30000),

  GOOGLE_GENERATIVE_AI_API_KEY: optionalString(),
  GEMINI_MODEL: optionalString(),
  OPENROUTER_API_KEY: optionalString(),
  OPENROUTER_MODEL: optionalString(),
  GROQ_API_KEY: optionalString(),
  GROQ_MODEL: optionalString(),
  OPENAI_API_KEY: optionalString(),
  OPENAI_MODEL: optionalString(),

  EMBEDDING_PROVIDER: z.enum(["google", "openai"]).default("google"),
  GEMINI_EMBEDDING_MODEL: optionalString(),
  OPENAI_EMBEDDING_MODEL: optionalString(),
  GEMINI_EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .positive()
    .default(1536),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedServerEnv: ServerEnv | null = null;

/**
 * Clears cached validated server environment values (used in isolated tests).
 */
export function resetServerEnvCacheForTests(): void {
  cachedServerEnv = null;
}

/**
 * Validates server-side environment variables while keeping AI keys optional.
 * Must only be imported from server modules.
 */
export function getServerEnv(): ServerEnv {
  if (cachedServerEnv) return cachedServerEnv;

  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${issues}`);
  }

  cachedServerEnv = parsed.data;
  return cachedServerEnv;
}

/**
 * Validates credentials for a specific AI provider only when invoked.
 */
export function getProviderCredentials(provider: AIProviderName): {
  apiKey: string;
  model: string;
} | null {
  const env = getServerEnv();
  switch (provider) {
    case "google":
      if (!env.GOOGLE_GENERATIVE_AI_API_KEY) return null;
      return {
        apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
        model: env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
      };
    case "openrouter":
      if (!env.OPENROUTER_API_KEY) return null;
      return {
        apiKey: env.OPENROUTER_API_KEY,
        model: env.OPENROUTER_MODEL ?? "openai/gpt-4.1-mini",
      };
    case "groq":
      if (!env.GROQ_API_KEY) return null;
      return {
        apiKey: env.GROQ_API_KEY,
        model: env.GROQ_MODEL ?? "llama-3.3-70b-versatile",
      };
    case "openai":
      if (!env.OPENAI_API_KEY) return null;
      return {
        apiKey: env.OPENAI_API_KEY,
        model: env.OPENAI_MODEL ?? "gpt-4.1-mini",
      };
  }
}

export interface EmbeddingCredentials {
  provider: "google" | "openai";
  apiKey: string;
  model: string;
  dimensions: number;
}

/**
 * Returns configured embedding candidates ordered by primary provider preference,
 * strictly separate from chat/vision/tool routing (never uses OpenRouter/Groq).
 */
export function getEmbeddingCandidateCredentials(): EmbeddingCredentials[] {
  const env = getServerEnv();
  const dimensions = env.GEMINI_EMBEDDING_DIMENSIONS;
  const order: Array<"google" | "openai"> =
    env.EMBEDDING_PROVIDER === "openai"
      ? ["openai", "google"]
      : ["google", "openai"];

  const results: EmbeddingCredentials[] = [];
  for (const provider of order) {
    if (provider === "google" && env.GOOGLE_GENERATIVE_AI_API_KEY) {
      results.push({
        provider: "google",
        apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
        model: env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001",
        dimensions,
      });
    }
    if (provider === "openai" && env.OPENAI_API_KEY) {
      results.push({
        provider: "openai",
        apiKey: env.OPENAI_API_KEY,
        model: env.OPENAI_EMBEDDING_MODEL ?? "text-embedding-3-small",
        dimensions,
      });
    }
  }
  return results;
}

export function getEmbeddingCredentials(): EmbeddingCredentials | null {
  return getEmbeddingCandidateCredentials()[0] ?? null;
}

export function getConfiguredFallbackProviders(): AIProviderName[] {
  const env = getServerEnv();
  if (!env.AI_FALLBACK_ENABLED) return [];
  return env.AI_FALLBACK_PROVIDERS.split(",")
    .map((item) => item.trim())
    .filter((item): item is AIProviderName =>
      aiProviderNameSchema.safeParse(item).success
    );
}

export function getConfiguredProvidersStatus(): Record<
  AIProviderName,
  { configured: boolean; configuredModel: string | null }
> {
  const env = getServerEnv();
  return {
    google: {
      configured: Boolean(env.GOOGLE_GENERATIVE_AI_API_KEY),
      configuredModel: env.GOOGLE_GENERATIVE_AI_API_KEY
        ? (env.GEMINI_MODEL ?? "gemini-3.5-flash-lite")
        : null,
    },
    openrouter: {
      configured: Boolean(env.OPENROUTER_API_KEY),
      configuredModel: env.OPENROUTER_API_KEY
        ? (env.OPENROUTER_MODEL ?? "openai/gpt-4.1-mini")
        : null,
    },
    groq: {
      configured: Boolean(env.GROQ_API_KEY),
      configuredModel: env.GROQ_API_KEY
        ? (env.GROQ_MODEL ?? "llama-3.3-70b-versatile")
        : null,
    },
    openai: {
      configured: Boolean(env.OPENAI_API_KEY),
      configuredModel: env.OPENAI_API_KEY
        ? (env.OPENAI_MODEL ?? "gpt-4.1-mini")
        : null,
    },
  };
}
