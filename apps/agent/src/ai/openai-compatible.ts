import { z } from "zod";
import { AiProviderError, type GenerateObjectRequest, type ObjectModel } from "./types.js";

const DEFAULT_TIMEOUT_MS = 60_000;

export interface OpenAiCompatibleOptions {
  readonly provider: "openai-compatible" | "local";
  readonly model: string;
  readonly baseURL: string;
  readonly apiKey?: string;
  readonly timeoutMs?: number;
}

interface ChatCompletionResponse {
  readonly choices?: ReadonlyArray<{
    readonly finish_reason?: string | null;
    readonly message?: {
      readonly content?: string | null;
      readonly refusal?: string | null;
    };
  }>;
  readonly error?: { readonly message?: string };
}

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1] ? fenced[1].trim() : trimmed;
}

export function createOpenAiCompatibleModel(opts: OpenAiCompatibleOptions): ObjectModel {
  const endpoint = `${opts.baseURL.replace(/\/+$/, "")}/chat/completions`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const postChat = async (
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<{ ok: boolean; status: number; text: string }> => {
    const combined = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (opts.apiKey) {
      headers.authorization = `Bearer ${opts.apiKey}`;
    }
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: combined,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  };

  return {
    provider: opts.provider,
    model: opts.model,
    async generate<T>(req: GenerateObjectRequest<T>): Promise<T> {
      const jsonSchema = z.toJSONSchema(req.schema);
      const baseBody = {
        model: opts.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
      };

      let response: { ok: boolean; status: number; text: string };
      try {
        response = await postChat(
          {
            ...baseBody,
            response_format: {
              type: "json_schema",
              json_schema: {
                name: req.schemaName,
                strict: true,
                schema: jsonSchema,
              },
            },
          },
          req.signal,
        );

        // Some OpenAI-compatible and local servers reject response_format=json_schema with 400.
        if (response.status === 400) {
          response = await postChat(
            {
              model: opts.model,
              messages: [
                {
                  role: "system",
                  content: `${req.system}\n\nReturn ONLY a single JSON object conforming strictly to this JSON Schema:\n${JSON.stringify(jsonSchema)}`,
                },
                { role: "user", content: req.prompt },
              ],
            },
            req.signal,
          );
        }
      } catch (err) {
        throw new AiProviderError(
          `${opts.provider} request failed: ${err instanceof Error ? err.message : String(err)}`,
          { status: 502, cause: err },
        );
      }

      if (!response.ok) {
        throw new AiProviderError(
          `${opts.provider} returned HTTP ${response.status}: ${response.text.slice(0, 300)}`,
          { status: response.status },
        );
      }

      let parsedEnvelope: ChatCompletionResponse;
      try {
        parsedEnvelope = JSON.parse(response.text) as ChatCompletionResponse;
      } catch (err) {
        throw new AiProviderError(`${opts.provider} returned invalid JSON envelope`, {
          status: 502,
          cause: err,
        });
      }

      const choice = parsedEnvelope.choices?.[0];
      if (!choice) {
        throw new AiProviderError(`${opts.provider} returned no choices`, { status: 502 });
      }
      if (choice.message?.refusal) {
        throw new AiProviderError(`${opts.provider} refused request: ${choice.message.refusal}`, {
          status: 502,
        });
      }
      if (choice.finish_reason && choice.finish_reason !== "stop") {
        throw new AiProviderError(
          `${opts.provider} did not finish cleanly (finish_reason=${choice.finish_reason})`,
          { status: 502 },
        );
      }

      const content = choice.message?.content;
      if (typeof content !== "string" || content.trim().length === 0) {
        throw new AiProviderError(`${opts.provider} returned empty content`, { status: 502 });
      }

      let rawObject: unknown;
      try {
        rawObject = JSON.parse(stripJsonFence(content));
      } catch (err) {
        throw new AiProviderError(`${opts.provider} returned non-JSON content`, {
          status: 502,
          cause: err,
        });
      }

      const validated = req.schema.safeParse(rawObject);
      if (!validated.success) {
        throw new AiProviderError(
          `${opts.provider} output failed schema validation: ${validated.error.issues.map((i) => i.message).join("; ")}`,
          { status: 502, cause: validated.error },
        );
      }
      return validated.data;
    },
  };
}
