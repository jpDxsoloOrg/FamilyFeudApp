// AI question writer: asks in small batches, previews, and adds only what the host keeps.
import type { BankQuestion, QuestionBank } from "@familyfeud/core";
import { useRef, useState, type FormEvent } from "react";
import type { AccessCode } from "../hooks/useAccessCode";
import { GENERATE_BATCH, generateQuestions, toApiError, type QuestionKind } from "../lib/api";
import { QuestionEditor } from "./QuestionEditor";

const MAX_PER_KIND = 20;

interface Props {
  gameId: string;
  hostToken: string;
  access: AccessCode;
  /** The game has started. */
  locked: boolean;
  surveysMissing: number;
  /** Null when Fast Money is off for this game. */
  fastMoneyMissing: number | null;
  onAdd: (bank: QuestionBank, onSaved: () => void) => Promise<void>;
}

interface Candidate extends BankQuestion {
  id: number;
  kind: QuestionKind;
  keep: boolean;
}

function startingCount(missing: number): string {
  return String(Math.min(MAX_PER_KIND, missing));
}

function validCount(value: string): boolean {
  return /^\d+$/.test(value.trim()) && Number(value) <= MAX_PER_KIND;
}

export function GenerateQuestions({ gameId, hostToken, access, locked, surveysMissing, fastMoneyMissing, onAdd }: Props) {
  const fastMoneyOn = fastMoneyMissing !== null;
  const [theme, setTheme] = useState("");
  const [surveyCount, setSurveyCount] = useState(() => startingCount(surveysMissing || (fastMoneyMissing ? 0 : 4)));
  const [fastMoneyCount, setFastMoneyCount] = useState(() => startingCount(fastMoneyMissing ?? 0));
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const stopped = useRef(false);
  const nextId = useRef(1);

  const busy = progress !== undefined || adding;
  const countsValid = validCount(surveyCount) && (!fastMoneyOn || validCount(fastMoneyCount));
  const wanted = countsValid ? Number(surveyCount) + (fastMoneyOn ? Number(fastMoneyCount) : 0) : 0;
  const kept = candidates.filter((c) => c.keep);

  async function generate(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (busy || locked || wanted === 0) return;
    stopped.current = false;
    setError(undefined);
    setMessage(undefined);
    setProgress({ done: 0, total: wanted });

    const batches: { kind: QuestionKind; count: number }[] = [];
    const plan = (kind: QuestionKind, count: number): void => {
      for (let left = count; left > 0; left -= GENERATE_BATCH) batches.push({ kind, count: Math.min(left, GENERATE_BATCH) });
    };
    plan("SURVEY", Number(surveyCount));
    if (fastMoneyOn) plan("FAST_MONEY", Number(fastMoneyCount));

    const avoid = candidates.map((c) => c.text);
    let asked = 0;
    let usable = 0;
    try {
      for (const { kind, count } of batches) {
        if (stopped.current) break;
        // The server adds the banks' own questions; these are the ones it can't know about.
        const result = await access.withCode((code) => generateQuestions(gameId, hostToken, code, { kind, count, theme: theme.trim(), avoid: avoid.slice(-100) }));
        const fresh = result.questions.map((q): Candidate => ({ ...q, id: nextId.current++, kind, keep: true }));
        avoid.push(...fresh.map((q) => q.text));
        asked += count;
        usable += fresh.length;
        setCandidates((current) => [...current, ...fresh]);
        setProgress({ done: asked, total: wanted });
      }
      if (usable < asked) setMessage(`${asked - usable} of ${asked} weren't usable and were left out.`);
    } catch (cause) {
      setError(toApiError(cause).message);
    } finally {
      setProgress(undefined);
    }
  }

  async function addKept(): Promise<void> {
    setAdding(true);
    setError(undefined);
    setMessage(undefined);
    const surveys = kept.filter((c) => c.kind === "SURVEY");
    const fastMoney = kept.filter((c) => c.kind === "FAST_MONEY");
    const order = [...surveys, ...fastMoney];
    let saved = 0;
    try {
      await onAdd({ surveys, fastMoney }, () => {
        const { id } = order[saved++];
        setCandidates((current) => current.filter((c) => c.id !== id));
      });
      setCandidates([]);
      setMessage(`Added ${surveys.length} round and ${fastMoney.length} Fast Money question${fastMoney.length === 1 ? "" : "s"}.`);
    } catch (cause) {
      setError(`Added ${saved} of ${order.length}. ${toApiError(cause).message}`);
    } finally {
      setAdding(false);
    }
  }

  function patch(id: number, change: Partial<Candidate>): void {
    setCandidates((current) => current.map((c) => (c.id === id ? { ...c, ...change } : c)));
  }

  return (
    <section>
      <h2>Generate with AI</h2>
      <form className="card form" onSubmit={generate} noValidate>
        {locked && <p className="notice">The game has started; no more questions can be generated.</p>}
        <div className="field">
          <label className="label" htmlFor="ai-theme">
            Theme <span className="muted small">(optional)</span>
          </label>
          <input id="ai-theme" className="input" maxLength={100} placeholder="90s movies, office party…" value={theme} disabled={locked || busy} onChange={(event) => setTheme(event.target.value)} />
        </div>
        <div className="grid-2">
          <div className="field">
            <label className="label" htmlFor="ai-surveys">
              Round questions <span className="muted small">(0–{MAX_PER_KIND})</span>
            </label>
            <input id="ai-surveys" className="input input--small" inputMode="numeric" value={surveyCount} disabled={locked || busy} onChange={(event) => setSurveyCount(event.target.value)} />
          </div>
          {fastMoneyOn && (
            <div className="field">
              <label className="label" htmlFor="ai-fast-money">
                Fast Money questions <span className="muted small">(0–{MAX_PER_KIND})</span>
              </label>
              <input id="ai-fast-money" className="input input--small" inputMode="numeric" value={fastMoneyCount} disabled={locked || busy} onChange={(event) => setFastMoneyCount(event.target.value)} />
            </div>
          )}
        </div>
        {!countsValid && <p className="field-error">Use whole numbers from 0 to {MAX_PER_KIND}.</p>}
        <div className="button-row">
          <button className="button button--primary" type="submit" disabled={locked || busy || wanted === 0}>
            {progress ? "Writing…" : candidates.length > 0 ? "Generate more" : "Generate"}
          </button>
          {progress && (
            <button className="button button--small button--ghost" type="button" onClick={() => (stopped.current = true)}>
              Stop after this batch
            </button>
          )}
          <span className="muted small" role="status">
            {progress ? `${progress.done} of ${progress.total} written` : message}
          </span>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
      </form>

      {candidates.length > 0 && (
        <>
          <p className="muted small">
            Nothing is saved yet. Untick any you don't want, then add the rest. Points are the AI's estimates, not real survey results.
          </p>
          <div className="survey-list">
            {candidates.map((c) =>
              editing === c.id ? (
                <QuestionEditor
                  key={c.id}
                  title="Edit question"
                  initial={{ number: 1, text: c.text, answers: c.answers }}
                  takenNumbers={[]}
                  hideNumber
                  busy={false}
                  onSave={({ text, answers }) => {
                    patch(c.id, { text, answers: [...answers].sort((a, b) => b.points - a.points), keep: true });
                    setEditing(null);
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <div className="card survey-list__item" key={c.id}>
                  <label className="hx-check grow">
                    <input type="checkbox" checked={c.keep} disabled={adding} onChange={(event) => patch(c.id, { keep: event.target.checked })} />
                    <span>
                      <span>
                        {c.text} <span className="tag">{c.kind === "SURVEY" ? "round" : "Fast Money"}</span>
                      </span>
                      <span className="muted small">{c.answers.map((a) => `${a.text} ${a.points}`).join(", ")}</span>
                    </span>
                  </label>
                  <div className="roster__actions">
                    <button className="button button--small" type="button" disabled={adding} onClick={() => setEditing(c.id)}>
                      Edit
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
          <div className="button-row">
            <button className="button button--primary" type="button" disabled={busy || locked || editing !== null || kept.length === 0} onClick={addKept}>
              {adding ? "Adding…" : `Add ${kept.length} to the banks`}
            </button>
            <button
              className="button button--ghost"
              type="button"
              disabled={busy}
              onClick={() => {
                setCandidates([]);
                setEditing(null);
              }}
            >
              Discard all
            </button>
          </div>
        </>
      )}
    </section>
  );
}
