import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setClaude, type AskOptions } from "../ai/claude.js";
import { DAILY_CALL_CAP, MAX_MISSES, MISS_WINDOW_MS } from "../ai/gate.js";
import { AccessCodeError, AiUnavailableError, ConflictError, ForbiddenError, ValidationError } from "../lib/errors.js";
import { setSecretReader } from "../lib/secrets.js";
import { installFakeDynamo, type FakeTable } from "../testSupport/fakeDynamo.js";
import { GAME_ID, HOST_TOKEN, seedGame } from "../testSupport/fixtures.js";
import { keys } from "../lib/keys.js";
import { checkAccessCode, generateQuestions, testAi } from "./ai.js";

const CODE = "0123456789abcdef0123456789abcdef";
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

let table: FakeTable;
let storedCode: string | undefined;
let ready: boolean;
let asked: AskOptions[];
let reply: () => Promise<unknown>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  process.env.ACCESS_CODE_SECRET_ID = "code-secret";
  table = installFakeDynamo();
  seedGame(table);
  storedCode = CODE;
  ready = true;
  asked = [];
  reply = async () => ({ ok: true });
  setSecretReader(async () => storedCode);
  setClaude({
    ready: async () => ready,
    ask: (options) => {
      asked.push(options);
      return reply();
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setSecretReader(undefined);
  setClaude(undefined);
  delete process.env.ACCESS_CODE_SECRET_ID;
});

const args = (accessCode: unknown = CODE, hostToken = HOST_TOKEN) => ({ gameId: GAME_ID, hostToken, accessCode });

describe("access code", () => {
  it("unlocks with the right code and says whether a key is set", async () => {
    expect(await checkAccessCode(args())).toEqual({ ready: true });
    ready = false;
    expect(await checkAccessCode(args())).toEqual({ ready: false });
  });

  it("refuses a wrong or missing code, or a wrong host token, before reaching Claude", async () => {
    await expect(testAi(args("wrong"))).rejects.toThrow(AccessCodeError);
    await expect(testAi(args(null))).rejects.toThrow(ValidationError);
    await expect(testAi(args(CODE, "nope"))).rejects.toThrow(ForbiddenError);
    expect(asked).toHaveLength(0);
  });

  it("stays locked when no code is set, or only a short placeholder", async () => {
    storedCode = undefined;
    await expect(checkAccessCode(args())).rejects.toThrow(AccessCodeError);
    storedCode = "not-set";
    await expect(checkAccessCode(args("not-set"))).rejects.toThrow(AccessCodeError);
  });

  it("stays locked when the secret can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setSecretReader(async () => {
      throw new Error("denied");
    });
    await expect(checkAccessCode(args())).rejects.toThrow(AccessCodeError);
  });

  it("drops the old code within a minute of it changing", async () => {
    await checkAccessCode(args());
    storedCode = "f".repeat(32);
    vi.setSystemTime(NOW + 61_000);
    await expect(checkAccessCode(args())).rejects.toThrow(AccessCodeError);
    expect(await checkAccessCode(args(storedCode))).toEqual({ ready: true });
  });

  it("blocks even the right code after too many wrong ones, then lets go", async () => {
    for (let n = 0; n < MAX_MISSES; n++) await expect(checkAccessCode(args("wrong"))).rejects.toThrow(AccessCodeError);
    await expect(checkAccessCode(args())).rejects.toThrow(ConflictError);
    vi.setSystemTime(NOW + MISS_WINDOW_MS);
    expect(await checkAccessCode(args())).toEqual({ ready: true });
  });

  it("never stores or logs a presented code", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(checkAccessCode(args("a-wrong-guess"))).rejects.toThrow(AccessCodeError);
    await testAi(args());
    const stored = JSON.stringify(table.all());
    expect(stored).not.toContain("a-wrong-guess");
    expect(stored).not.toContain(CODE);
    expect(logged).not.toHaveBeenCalled();
  });
});

describe("testAi", () => {
  it("makes one call and leaves the game alone", async () => {
    const before = JSON.stringify(table.all().filter((item) => String(item.pk).startsWith("GAME#")));
    expect(await testAi(args())).toBe(true);
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(table.all().filter((item) => String(item.pk).startsWith("GAME#")))).toBe(before);
  });

  it("says AI isn't set up without counting a call", async () => {
    ready = false;
    await expect(testAi(args())).rejects.toThrow("AI isn't set up");
    expect(table.get("AICALLS", "DAY#2026-12-17")).toBeUndefined();
  });

  it("passes a failure on to the host, and rejects an odd reply", async () => {
    reply = async () => {
      throw new AiUnavailableError("The AI took too long to answer. Try again.");
    };
    await expect(testAi(args())).rejects.toThrow("took too long");
    reply = async () => ({ ok: "yes" });
    await expect(testAi(args())).rejects.toThrow(AiUnavailableError);
  });

  it("stops at the daily cap and starts again the next day", async () => {
    table.seed({ pk: "AICALLS", sk: "DAY#2026-12-17", total: DAILY_CALL_CAP - 1 });
    expect(await testAi(args())).toBe(true);
    await expect(testAi(args())).rejects.toThrow("limit");
    expect(asked).toHaveLength(1);
    vi.setSystemTime(NOW + 24 * 60 * 60_000);
    expect(await testAi(args())).toBe(true);
  });
});

describe("generateQuestions", () => {
  const request = (overrides: Record<string, unknown> = {}) => ({ ...args(), kind: "SURVEY", count: 2, theme: "", avoid: [], ...overrides });
  const good = { text: "Name a fruit", answers: [{ text: "Apple", points: 40 }, { text: "Fig", points: 10 }] };

  it("returns the usable questions, counts the rest, and saves nothing", async () => {
    reply = async () => ({ questions: [good, { text: "Broken", answers: [] }] });
    const before = table.all().filter((item) => String(item.pk).startsWith("GAME#")).length;
    expect(await generateQuestions(request())).toEqual({ questions: [good], dropped: 1 });
    expect(table.all().filter((item) => String(item.pk).startsWith("GAME#"))).toHaveLength(before);
  });

  it("sends the theme and every known question, and refuses a repeat", async () => {
    table.seed({ ...keys.survey(GAME_ID, 1), text: "Name a fruit", answers: [{ text: "Apple", points: 1 }], used: false });
    table.seed({ ...keys.fastMoneyQuestion(GAME_ID, 1), text: "Name a tree", answers: [{ text: "Oak", points: 1 }] });
    reply = async () => ({ questions: [good] });
    expect(await generateQuestions(request({ theme: "picnic", avoid: ["Name a bug"] }))).toEqual({ questions: [], dropped: 1 });
    for (const text of ["picnic", "Name a fruit", "Name a tree", "Name a bug"]) expect(asked[0].prompt).toContain(text);
  });

  it("is refused without the code, without the host token, or once the game has started", async () => {
    await expect(generateQuestions(request({ accessCode: "wrong" }))).rejects.toThrow(AccessCodeError);
    await expect(generateQuestions(request({ hostToken: "nope" }))).rejects.toThrow(ForbiddenError);
    seedGame(table, { meta: { status: "ROUND_ACTIVE" } });
    await expect(generateQuestions(request())).rejects.toThrow(ConflictError);
    expect(asked).toHaveLength(0);
  });

  it("rejects bad arguments", async () => {
    for (const bad of [{ count: 0 }, { count: 5 }, { kind: "OTHER" }, { theme: "x".repeat(101) }, { avoid: [3] }]) {
      await expect(generateQuestions(request(bad))).rejects.toThrow(ValidationError);
    }
  });

  it("passes on a failure from Claude", async () => {
    reply = async () => {
      throw new AiUnavailableError("The AI took too long to answer. Try again.");
    };
    await expect(generateQuestions(request())).rejects.toThrow("took too long");
  });
});
