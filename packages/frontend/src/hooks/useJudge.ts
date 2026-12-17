/**
 * The AI judge's latest opinion. It belongs to one guess (`contextKey`), so a
 * verdict that lands after play has moved on is never shown.
 */
import { useCallback, useRef, useState } from "react";
import { judgeAnswer, toApiError, type JudgeCase, type Verdict } from "../lib/api";
import type { AccessCode } from "./useAccessCode";

const GIVE_UP_MS = 9_000;

interface Opinion {
  contextKey: string;
  asking: boolean;
  verdict?: Verdict;
  problem?: string;
}

export interface Judge {
  contextKey: string;
  asking: boolean;
  verdict: Verdict | undefined;
  problem: string | undefined;
  ask: (judged: JudgeCase) => void;
}

function giveUp(): Promise<never> {
  return new Promise((_, reject) => window.setTimeout(() => reject(new Error("The judge took too long. You decide.")), GIVE_UP_MS));
}

export function useJudge(gameId: string, hostToken: string, access: AccessCode, contextKey: string): Judge {
  const [opinion, setOpinion] = useState<Opinion>();
  const latest = useRef(0);
  const { withCode } = access;

  const ask = useCallback(
    async (judged: JudgeCase): Promise<void> => {
      const request = ++latest.current;
      setOpinion({ contextKey, asking: true });
      let result: Omit<Opinion, "contextKey" | "asking">;
      try {
        result = { verdict: await Promise.race([withCode((code) => judgeAnswer(gameId, hostToken, code, judged)), giveUp()]) };
      } catch (cause) {
        result = { problem: toApiError(cause).message };
      }
      if (request === latest.current) setOpinion({ contextKey, asking: false, ...result });
    },
    [gameId, hostToken, withCode, contextKey],
  );

  const current = opinion?.contextKey === contextKey ? opinion : undefined;
  return {
    contextKey,
    asking: current?.asking ?? false,
    verdict: current?.verdict,
    problem: current?.problem,
    ask: (judged) => void ask(judged),
  };
}
