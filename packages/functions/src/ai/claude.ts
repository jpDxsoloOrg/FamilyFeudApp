/**
 * The one place the backend talks to Claude (pattern from Music League, whose
 * API key this shares). Handlers must go through `openAi` in gate.ts, which
 * checks the host and the access code and counts the call.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { AiUnavailableError } from "../lib/errors.js";
import { readSecret } from "../lib/secrets.js";

export const CLAUDE_MODEL = "claude-opus-5-5";

/** AppSync gives up at 30 s and the Lambda at 28 s; stop before either. */
export const MAX_TIMEOUT_MS = 22_000;

export interface AskOptions {
  system: string;
  prompt: string;
  /** Capped at MAX_TIMEOUT_MS. */
  timeoutMs: number;
  maxTokens: number;
  /** The reply is JSON matching this schema (structured outputs). */
  schema: Record<string, unknown>;
}

export interface Claude {
  /** Whether an API key is set. */
  ready(): Promise<boolean>;
  /** The parsed JSON reply. Throws AiUnavailableError on any failure, refusal or cut-off reply. */
  ask(options: AskOptions): Promise<unknown>;
}

async function apiKey(): Promise<string | undefined> {
  const key = await readSecret(process.env.ANTHROPIC_SECRET_ID);
  return key?.startsWith("sk-ant-") ? key : undefined;
}

const realClaude: Claude = {
  async ready() {
    return (await apiKey()) !== undefined;
  },

  async ask({ system, prompt, timeoutMs, maxTokens, schema }) {
    const key = await apiKey();
    if (!key) throw new AiUnavailableError("AI isn't set up yet.");
    const { default: AnthropicClient } = await import("@anthropic-ai/sdk");
    const client = new AnthropicClient({ apiKey: key, maxRetries: 0 });

    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create(
        {
          model: CLAUDE_MODEL,
          max_tokens: maxTokens,
          output_config: { effort: "low", format: { type: "json_schema", schema } },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system,
          messages: [{ role: "user", content: prompt }],
        },
        { timeout: Math.min(timeoutMs, MAX_TIMEOUT_MS) },
      );
    } catch (cause) {
      // Name and status only: never the request, which could hold game content.
      const status = cause instanceof AnthropicClient.APIError ? cause.status : undefined;
      console.error("Claude call failed:", cause instanceof Error ? cause.constructor.name : "unknown", status ?? "");
      if (cause instanceof AnthropicClient.APIConnectionTimeoutError) throw new AiUnavailableError("The AI took too long to answer. Try again.");
      if (cause instanceof AnthropicClient.RateLimitError) throw new AiUnavailableError("The AI is busy right now. Try again in a minute.");
      if (cause instanceof AnthropicClient.AuthenticationError) throw new AiUnavailableError("The AI's API key was rejected. Check it in AWS.");
      throw new AiUnavailableError("The AI couldn't be reached. Try again.");
    }

    if (response.stop_reason === "refusal") throw new AiUnavailableError("The AI declined to answer that one.");
    if (response.stop_reason !== "end_turn") {
      console.error("Claude reply unusable, stop reason:", response.stop_reason);
      throw new AiUnavailableError("The AI's answer was cut off. Try again.");
    }
    const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new AiUnavailableError("The AI's answer couldn't be read. Try again.");
    }
  },
};

let current: Claude = realClaude;

export function claude(): Claude {
  return current;
}

/** Swap in a fake (tests). `undefined` restores the real one. */
export function setClaude(fake: Claude | undefined): void {
  current = fake ?? realClaude;
}
