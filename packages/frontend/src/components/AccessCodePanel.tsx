// Access code entry. Until a code is accepted this must not hint at what it unlocks.
import { useState, type FormEvent } from "react";
import type { AccessCode } from "../hooks/useAccessCode";
import { testAi, toApiError } from "../lib/api";

interface Props {
  gameId: string;
  hostToken: string;
  access: AccessCode;
}

export function AccessCodePanel({ gameId, hostToken, access }: Props) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setMessage(undefined);
    setError(undefined);
    try {
      await action();
    } catch (cause) {
      setError(toApiError(cause).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const code = draft.trim();
    if (!code) return;
    await run(async () => {
      await access.unlock(code);
      setDraft("");
    });
  }

  function forget(): void {
    access.forget();
    setMessage(undefined);
    setError(undefined);
  }

  if (!access.unlocked) {
    const waiting = busy || access.checking;
    return (
      <form className="card form" onSubmit={submit}>
        <div className="field">
          <label className="label" htmlFor="accessCode">
            Access code <span className="muted small">(optional)</span>
          </label>
          <input id="accessCode" className="input" type="password" autoComplete="off" spellCheck={false} maxLength={200} value={draft} disabled={waiting} onChange={(event) => setDraft(event.target.value)} />
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="button-row">
          <button className="button" type="submit" disabled={waiting || !draft.trim()}>
            {waiting ? "Checking…" : "Enter code"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <section className="card form">
      <div>
        <strong>AI features are unlocked</strong>
        <p className="muted small">
          {access.ready ? "This browser remembers the code for your next games." : "AI isn't set up: there is no API key in AWS yet."}
        </p>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="button-row">
        {access.ready && (
          <button
            className="button button--small"
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await access.withCode((code) => testAi(gameId, hostToken, code));
                setMessage("The AI answered. It's working.");
              })
            }
          >
            {busy ? "Testing…" : "Test AI"}
          </button>
        )}
        <button className="button button--small button--ghost" type="button" disabled={busy} onClick={forget}>
          Forget code
        </button>
        {message && <span className="muted small" role="status">{message}</span>}
      </div>
    </section>
  );
}
