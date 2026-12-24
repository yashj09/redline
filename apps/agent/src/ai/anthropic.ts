import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  AnthropicError,
} from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AiProviderError, type GenerateObjectRequest, type ObjectModel } from "./types.js";

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-6";
const SERVER_SIDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";
const ANTHROPIC_MAX_TOKENS = 16_000;
const DEFAULT_TIMEOUT_MS = 60_000;

export interface AnthropicAdapterOptions {
  readonly model?: string;
  readonly baseURL?: string;
  readonly apiKey?: string;
  readonly authToken?: string;
  readonly timeoutMs?: number;
}

export function createAnthropicModel(opts: AnthropicAdapterOptions = {}): ObjectModel {
  const model = opts.model?.trim() || DEFAULT_ANTHROPIC_MODEL;
  const client = new Anthropic({
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
    ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
    ...(!opts.apiKey && opts.authToken ? { authToken: opts.authToken } : {}),
    timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxRetries: 1,
  });

  return {
    provider: "anthropic",
    model,
    async generate<T>(req: GenerateObjectRequest<T>): Promise<T> {
      try {
        const message = await client.beta.messages.parse(
          {
            model,
            max_tokens: ANTHROPIC_MAX_TOKENS,
            betas: [SERVER_SIDE_FALLBACK_BETA],
            fallbacks: "default",
            system: req.system,
            messages: [{ role: "user", content: req.prompt }],
            output_config: {
              effort: req.effort,
              format: betaZodOutputFormat(req.schema),
            },
          },
          {
            signal: req.signal,
          },
        );

        if (message.stop_reason !== "end_turn") {
          throw new AiProviderError(
            `Anthropic did not complete cleanly (stop_reason=${String(message.stop_reason)})`,
            { status: 502 },
          );
        }
        if (message.parsed_output === null || message.parsed_output === undefined) {
          throw new AiProviderError("Anthropic response contained no structured output", {
            status: 502,
          });
        }
        return message.parsed_output as T;
      } catch (err) {
        if (err instanceof AiProviderError) throw err;
        if (err instanceof APIUserAbortError) {
          throw new AiProviderError("Anthropic request aborted", { status: 499, cause: err });
        }
        if (err instanceof APIConnectionTimeoutError) {
          throw new AiProviderError("Anthropic request timed out", { status: 504, cause: err });
        }
        if (err instanceof APIConnectionError) {
          throw new AiProviderError(`Anthropic connection failed: ${err.message}`, {
            status: 502,
            cause: err,
          });
        }
        if (err instanceof APIError) {
          throw new AiProviderError(`Anthropic API error (${err.status}): ${err.message}`, {
            status: err.status ?? 502,
            cause: err,
          });
        }
        if (err instanceof AnthropicError) {
          throw new AiProviderError(`Anthropic SDK error: ${err.message}`, {
            status: 502,
            cause: err,
          });
        }
        throw new AiProviderError(
          `Anthropic structured output failed: ${err instanceof Error ? err.message : String(err)}`,
          { status: 502, cause: err },
        );
      }
    },
  };
}
