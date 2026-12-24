import { createAnthropicModel, DEFAULT_ANTHROPIC_MODEL } from "./anthropic.js";
import { createOpenAiCompatibleModel } from "./openai-compatible.js";
import type { AiProviderId, AiResolution, ConsoleAiMeta } from "./types.js";

const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";

export type AiProviderResolver = (env: NodeJS.ProcessEnv) => AiResolution;

export const AI_PROVIDERS: Readonly<Record<AiProviderId, AiProviderResolver>> = {
  anthropic: (env) => {
    const model = env.REDLINE_AI_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
    const baseURL = env.REDLINE_AI_BASE_URL?.trim() || undefined;
    const apiKey = env.ANTHROPIC_API_KEY?.trim() || undefined;
    const authToken = env.ANTHROPIC_AUTH_TOKEN?.trim() || undefined;
    return {
      kind: "on",
      model: createAnthropicModel({ model, baseURL, apiKey, authToken }),
    };
  },
  "openai-compatible": (env) => {
    const model = env.REDLINE_AI_MODEL?.trim();
    if (!model) {
      return {
        kind: "off",
        reason: "REDLINE_AI_MODEL is required when REDLINE_AI_PROVIDER=openai-compatible",
      };
    }
    const apiKey = env.REDLINE_AI_API_KEY?.trim();
    if (!apiKey) {
      return {
        kind: "off",
        reason: "REDLINE_AI_API_KEY is required when REDLINE_AI_PROVIDER=openai-compatible",
      };
    }
    const baseURL = env.REDLINE_AI_BASE_URL?.trim() || DEFAULT_OPENAI_BASE_URL;
    return {
      kind: "on",
      model: createOpenAiCompatibleModel({
        provider: "openai-compatible",
        model,
        baseURL,
        apiKey,
      }),
    };
  },
  local: (env) => {
    const model = env.REDLINE_AI_MODEL?.trim();
    if (!model) {
      return {
        kind: "off",
        reason: "REDLINE_AI_MODEL is required when REDLINE_AI_PROVIDER=local",
      };
    }
    const baseURL = env.REDLINE_AI_BASE_URL?.trim() || DEFAULT_LOCAL_BASE_URL;
    const apiKey = env.REDLINE_AI_API_KEY?.trim() || undefined;
    return {
      kind: "on",
      model: createOpenAiCompatibleModel({
        provider: "local",
        model,
        baseURL,
        apiKey,
      }),
    };
  },
};

export function resolveAi(env: NodeJS.ProcessEnv = process.env): AiResolution {
  const rawProvider = env.REDLINE_AI_PROVIDER?.trim();
  if (!rawProvider) {
    return {
      kind: "off",
      reason: "AI is disabled. Set REDLINE_AI_PROVIDER (anthropic, openai-compatible, or local) to enable.",
    };
  }
  if (!(rawProvider in AI_PROVIDERS)) {
    return {
      kind: "off",
      reason: `Unsupported REDLINE_AI_PROVIDER "${rawProvider}". Use anthropic, openai-compatible, or local.`,
    };
  }
  try {
    return AI_PROVIDERS[rawProvider as AiProviderId](env);
  } catch (err) {
    return {
      kind: "off",
      reason: `AI provider "${rawProvider}" misconfigured: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function aiMetaFromResolution(res: AiResolution): ConsoleAiMeta {
  if (res.kind === "on") {
    return {
      enabled: true,
      provider: res.model.provider,
      model: res.model.model,
    };
  }
  return {
    enabled: false,
    reason: res.reason,
  };
}
