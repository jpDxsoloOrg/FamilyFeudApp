/**
 * The owner's access code, remembered by this browser across games. The AI
 * features render only while `unlocked`; the server checks the code again on
 * every call, so this is presentation, not protection.
 */
import { useCallback, useEffect, useState } from "react";
import { ApiError, checkAccessCode, toApiError } from "../lib/api";
import { clearAccessCode, getAccessCode, setAccessCode } from "../lib/identity";

export interface AccessCode {
  unlocked: boolean;
  /** False when the code is right but no API key is set. */
  ready: boolean;
  /** Checking the remembered code. */
  checking: boolean;
  /** Throws an ApiError when the code is refused. */
  unlock: (code: string) => Promise<void>;
  forget: () => void;
  /** Make an AI call with the code; a refused code locks this browser again. */
  withCode: <T>(call: (code: string) => Promise<T>) => Promise<T>;
}

export function useAccessCode(gameId: string | undefined, hostToken: string | null): AccessCode {
  const [code, setCode] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [checking, setChecking] = useState(() => getAccessCode() !== null);

  const forget = useCallback(() => {
    clearAccessCode();
    setCode(null);
  }, []);

  const unlock = useCallback(
    async (candidate: string) => {
      if (!gameId || !hostToken) return;
      const result = await checkAccessCode(gameId, hostToken, candidate);
      setAccessCode(candidate);
      setReady(result.ready);
      setCode(candidate);
    },
    [gameId, hostToken],
  );

  useEffect(() => {
    const remembered = getAccessCode();
    if (!remembered || !gameId || !hostToken) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    async function recheck(candidate: string): Promise<void> {
      try {
        const result = await checkAccessCode(gameId as string, hostToken as string, candidate);
        if (cancelled) return;
        setReady(result.ready);
        setCode(candidate);
      } catch (cause) {
        // Only a refused code is forgotten; a network blip keeps it for next time.
        if (!cancelled && toApiError(cause).code === "ACCESS_CODE") clearAccessCode();
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    void recheck(remembered);
    return () => {
      cancelled = true;
    };
  }, [gameId, hostToken]);

  const withCode = useCallback(
    async <T>(call: (code: string) => Promise<T>): Promise<T> => {
      if (!code) throw new ApiError("Enter the access code first", "ACCESS_CODE");
      try {
        return await call(code);
      } catch (cause) {
        if (toApiError(cause).code === "ACCESS_CODE") forget();
        throw cause;
      }
    },
    [code, forget],
  );

  return { unlocked: code !== null, ready, checking, unlock, forget, withCode };
}
