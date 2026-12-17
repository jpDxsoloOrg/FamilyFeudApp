/**
 * The lock on everything AI. A caller needs the game's host token *and* the
 * owner's access code, checked on every call; calls are also capped per day in
 * case the code leaks.
 */
import { requiredString, type Args } from "../lib/args.js";
import { hashHostToken, requireHost, verifyHostToken } from "../lib/auth.js";
import { getItem, isConditionFailure, putItem, updateItem } from "../lib/db.js";
import { AccessCodeError, AiUnavailableError, ConflictError } from "../lib/errors.js";
import type { FullGame } from "../lib/gameState.js";
import { keys, type TableKey } from "../lib/keys.js";
import { readSecret } from "../lib/secrets.js";
import { serverTime } from "../lib/time.js";
import { claude, type AskOptions } from "./claude.js";

/** A shorter value in AWS (or a placeholder) counts as "no code set". */
export const MIN_CODE_LENGTH = 16;
const MAX_CODE_LENGTH = 200;

export const MAX_MISSES = 5;
export const MISS_WINDOW_MS = 15 * 60_000;

export const DAILY_CALL_CAP = 200;
const DAY_MS = 24 * 60 * 60_000;

interface CounterItem extends Record<string, unknown>, TableKey {
  total: number;
  expiresAt: number;
}

/** Add one to a counter, creating it first; false when it is already at `limit`. */
async function countOne(key: TableKey, expiresAtMs: number, limit?: number): Promise<boolean> {
  try {
    await putItem({ ...key, total: 0, expiresAt: Math.floor(expiresAtMs / 1000) }, { ifNotExists: true });
  } catch (cause) {
    if (!isConditionFailure(cause)) throw cause;
  }
  try {
    await updateItem(key, {
      updateExpression: "SET #total = #total + :one",
      names: { "#total": "total" },
      values: { ":one": 1, ...(limit === undefined ? {} : { ":limit": limit }) },
      ...(limit === undefined ? {} : { conditionExpression: "#total < :limit" }),
    });
    return true;
  } catch (cause) {
    if (isConditionFailure(cause)) return false;
    throw cause;
  }
}

/** Prove the caller is this game's host and knows the access code. */
export async function requireAiHost(args: Args): Promise<FullGame> {
  const gameId = requiredString(args, "gameId");
  const game = await requireHost(gameId, requiredString(args, "hostToken"));
  const presented = requiredString(args, "accessCode", { maxLength: MAX_CODE_LENGTH });

  const now = serverTime();
  const window = Math.floor(now / MISS_WINDOW_MS);
  const missKey = keys.accessCodeMisses(gameId, window);
  const misses = await getItem<CounterItem>(missKey);
  if (misses && misses.total >= MAX_MISSES) {
    throw new ConflictError("Too many wrong codes. Wait 15 minutes and try again.");
  }

  const expected = await readSecret(process.env.ACCESS_CODE_SECRET_ID);
  // verifyHostToken hashes both sides, so the comparison is constant time whatever the lengths.
  if (!expected || expected.length < MIN_CODE_LENGTH || !verifyHostToken(presented, hashHostToken(expected))) {
    await countOne(missKey, (window + 2) * MISS_WINDOW_MS);
    throw new AccessCodeError("That code didn't work");
  }
  return game;
}

export interface AiSession {
  game: FullGame;
  ask(options: AskOptions): Promise<unknown>;
}

/** The only way for a handler to reach Claude. */
export async function openAi(args: Args): Promise<AiSession> {
  const game = await requireAiHost(args);
  return {
    game,
    async ask(options) {
      if (!(await claude().ready())) throw new AiUnavailableError("AI isn't set up yet.");
      const now = serverTime();
      const day = new Date(now).toISOString().slice(0, 10);
      // Counted before the call, so failed calls count too and parallel ones can't overshoot.
      if (!(await countOne(keys.aiCalls(day), now + 3 * DAY_MS, DAILY_CALL_CAP))) {
        throw new AiUnavailableError("Today's AI limit has been reached. It resets at midnight UTC.");
      }
      return claude().ask(options);
    },
  };
}
