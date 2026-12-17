import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setSecretReader } from "../lib/secrets.js";
import { claude, MAX_TIMEOUT_MS, type AskOptions } from "./claude.js";

const options: AskOptions = { system: "s", prompt: "p", timeoutMs: 60_000, maxTokens: 100, schema: { type: "object" } };
const fetchMock = vi.fn();

function respond(status: number, body: unknown): void {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}
const message = (stop_reason: string, text: string) => ({ id: "m", type: "message", role: "assistant", model: "x", stop_reason, content: [{ type: "text", text }], usage: {} });

beforeEach(() => {
  process.env.ANTHROPIC_SECRET_ID = "key-secret";
  setSecretReader(async () => "sk-ant-test");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setSecretReader(undefined);
  delete process.env.ANTHROPIC_SECRET_ID;
});

it("returns the parsed JSON reply", async () => {
  respond(200, message("end_turn", '{"ok":true}'));
  expect(await claude().ask(options)).toEqual({ ok: true });
  expect(MAX_TIMEOUT_MS).toBeLessThan(28_000);
});

it.each([
  ["a refusal", 200, message("refusal", ""), "declined"],
  ["a cut-off reply", 200, message("max_tokens", '{"ok"'), "cut off"],
  ["unreadable JSON", 200, message("end_turn", "hello"), "couldn't be read"],
  ["a rejected key", 401, { error: { message: "bad" } }, "key was rejected"],
  ["a rate limit", 429, { error: { message: "slow" } }, "busy"],
  ["a server error", 500, { error: { message: "oops" } }, "couldn't be reached"],
])("turns %s into a short message, without retrying", async (_name, status, body, expected) => {
  respond(status, body);
  await expect(claude().ask(options)).rejects.toMatchObject({ name: "AiUnavailableError", message: expect.stringContaining(expected) });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("isn't ready, and makes no request, without a real key", async () => {
  setSecretReader(async () => "placeholder");
  expect(await claude().ready()).toBe(false);
  await expect(claude().ask(options)).rejects.toThrow("isn't set up");
  expect(fetchMock).not.toHaveBeenCalled();
});
