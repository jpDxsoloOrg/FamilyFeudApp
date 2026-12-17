// Task 2.8 — game config, survey authoring, Fast Money question authoring.
import type { QuestionBank } from "@familyfeud/core";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { AccessCodePanel } from "../components/AccessCodePanel";
import { CopyButton } from "../components/CopyButton";
import { GameLineup } from "../components/GameLineup";
import { GenerateQuestions } from "../components/GenerateQuestions";
import { HostTokenGate } from "../components/HostTokenGate";
import { QuestionEditor, type QuestionDraft } from "../components/QuestionEditor";
import { QuestionBankTools } from "../components/QuestionBankTools";
import { RealtimeBadge } from "../components/RealtimeBadge";
import { useAccessCode } from "../hooks/useAccessCode";
import { useHostGame } from "../hooks/useHostGame";
import {
  deleteFastMoneyQuestion,
  deleteSurvey,
  setLineupPins,
  toApiError,
  updateConfig,
  upsertFastMoneyQuestion,
  upsertSurvey,
} from "../lib/api";
import type { FastMoneyQuestion, GameConfig, Survey } from "../lib/types";
import "../host.css";

type NumberKey = Exclude<keyof GameConfig, "roundMultipliers" | "fastMoneyEnabled">;
type ConfigDraft = Record<NumberKey, string> & { roundMultipliers: string[]; fastMoneyEnabled: boolean };

function toDraft(config: GameConfig): ConfigDraft {
  return {
    roundCount: String(config.roundCount),
    strikesToSteal: String(config.strikesToSteal),
    fastMoneyQuestionCount: String(config.fastMoneyQuestionCount),
    fastMoneyP1Seconds: String(config.fastMoneyP1Seconds),
    fastMoneyP2Seconds: String(config.fastMoneyP2Seconds),
    fastMoneyTarget: String(config.fastMoneyTarget),
    fastMoneyEnabled: config.fastMoneyEnabled,
    roundMultipliers: config.roundMultipliers.map(String),
  };
}

/** With Fast Money off its fields are hidden, so a half-typed value there falls back to the saved one. */
function fromDraft(edited: ConfigDraft, saved: GameConfig): GameConfig {
  const draft = edited.fastMoneyEnabled ? edited : { ...toDraft(saved), roundCount: edited.roundCount, strikesToSteal: edited.strikesToSteal, roundMultipliers: edited.roundMultipliers };
  return {
    fastMoneyEnabled: edited.fastMoneyEnabled,
    roundCount: Number(draft.roundCount),
    strikesToSteal: Number(draft.strikesToSteal),
    fastMoneyQuestionCount: Number(draft.fastMoneyQuestionCount),
    fastMoneyP1Seconds: Number(draft.fastMoneyP1Seconds),
    fastMoneyP2Seconds: Number(draft.fastMoneyP2Seconds),
    fastMoneyTarget: Number(draft.fastMoneyTarget),
    roundMultipliers: draft.roundMultipliers.map(Number),
  };
}

interface NumberField {
  key: NumberKey;
  label: string;
  hint: string;
  min: number;
  max: number;
}

const ROUND_FIELDS: NumberField[] = [
  { key: "roundCount", label: "Rounds", hint: "1–10", min: 1, max: 10 },
  { key: "strikesToSteal", label: "Strikes to steal", hint: "1–5", min: 1, max: 5 },
];
const FAST_MONEY_FIELDS: NumberField[] = [
  { key: "fastMoneyQuestionCount", label: "Fast Money questions", hint: "1–10", min: 1, max: 10 },
  { key: "fastMoneyP1Seconds", label: "Player 1 seconds", hint: "5–180", min: 5, max: 180 },
  { key: "fastMoneyP2Seconds", label: "Player 2 seconds", hint: "5–180", min: 5, max: 180 },
  { key: "fastMoneyTarget", label: "Fast Money target", hint: "points to win", min: 1, max: 1000 },
];
const MULTIPLIER_MIN = 1;
const MULTIPLIER_MAX = 10;

function outOfRange(value: string, min: number, max: number): boolean {
  const number = Number(value);
  return !Number.isInteger(number) || number < min || number > max;
}

function ConfigForm({
  config,
  locked,
  onSave,
}: {
  config: GameConfig;
  locked: boolean;
  onSave: (config: GameConfig) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ConfigDraft>(() => toDraft(config));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();

  // By value: a broadcast of the same config must not wipe unsaved edits.
  const configKey = JSON.stringify(config);
  useEffect(() => {
    setDraft(toDraft(JSON.parse(configKey) as GameConfig));
  }, [configKey]);

  /** Keep the multiplier list the same length as the round count while typing. */
  function setRoundCount(value: string): void {
    const count = Number(value);
    setDraft((current) => {
      const multipliers = [...current.roundMultipliers];
      if (Number.isInteger(count) && count >= 1 && count <= 10) {
        while (multipliers.length < count) multipliers.push("1");
        multipliers.length = count;
      }
      return { ...current, roundCount: value, roundMultipliers: multipliers };
    });
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      await onSave(fromDraft(draft, config));
      setMessage("Saved");
    } catch (cause) {
      setError(toApiError(cause).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={submit} noValidate>
      {locked && <p className="notice">The game has started; settings are locked.</p>}
      <label className="hx-check">
        <input
          type="checkbox"
          checked={draft.fastMoneyEnabled}
          disabled={locked}
          onChange={(event) => setDraft((current) => ({ ...current, fastMoneyEnabled: event.target.checked }))}
        />
        <span>
          <strong>Play Fast Money</strong>
          <span className="muted small">{draft.fastMoneyEnabled ? "Two players race the clock after the last round." : "The game ends after the last round. Highest score wins."}</span>
        </span>
      </label>
      <div className="grid-2">
        {(draft.fastMoneyEnabled ? [...ROUND_FIELDS, ...FAST_MONEY_FIELDS] : ROUND_FIELDS).map(({ key, label, hint, min, max }) => (
          <div className="field" key={key}>
            <label className="label" htmlFor={`cfg-${key}`}>
              {label} <span className="muted small">({hint})</span>
            </label>
            <input
              id={`cfg-${key}`}
              className="input input--small"
              inputMode="numeric"
              value={draft[key]}
              disabled={locked}
              onChange={(event) =>
                key === "roundCount"
                  ? setRoundCount(event.target.value)
                  : setDraft((current) => ({ ...current, [key]: event.target.value }))
              }
            />
            {!locked && outOfRange(draft[key], min, max) && (
              <span className="hx-range">
                Whole number from {min} to {max}
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="field">
        <span className="label">Round point multipliers</span>
        <div className="button-row">
          {draft.roundMultipliers.map((value, index) => (
            <label key={index} className="field field--row">
              <span className="muted small">R{index + 1} ×</span>
              <input
                className="input input--small input--points"
                inputMode="numeric"
                aria-label={`Round ${index + 1} multiplier`}
                value={value}
                disabled={locked}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    roundMultipliers: current.roundMultipliers.map((m, i) => (i === index ? event.target.value : m)),
                  }))
                }
              />
            </label>
          ))}
        </div>
        {!locked && draft.roundMultipliers.some((value) => outOfRange(value, MULTIPLIER_MIN, MULTIPLIER_MAX)) && (
          <span className="hx-range">
            Multipliers are whole numbers from {MULTIPLIER_MIN} to {MULTIPLIER_MAX}
          </span>
        )}
      </div>
      {error && <p className="field-error">{error}</p>}
      <div className="button-row">
        <button className="button button--primary" type="submit" disabled={busy || locked}>
          {busy ? "Saving…" : "Save settings"}
        </button>
        {message && <span className="muted small">{message}</span>}
      </div>
    </form>
  );
}

function nextNumber(taken: number[]): number {
  let n = 1;
  while (taken.includes(n)) n += 1;
  return n;
}

interface QuestionListProps<T extends { number: number; text: string; answers: { text: string; points: number }[] }> {
  heading: string;
  intro: string;
  items: T[];
  editorTitle: string;
  canDelete: (item: T) => boolean;
  canEdit: (item: T) => boolean;
  lockedTag?: (item: T) => string | undefined;
  onSave: (draft: QuestionDraft) => Promise<void>;
  onDelete?: (item: T) => Promise<void>;
}

function QuestionList<T extends { number: number; text: string; answers: { text: string; points: number }[] }>({
  heading,
  intro,
  items,
  editorTitle,
  canDelete,
  canEdit,
  lockedTag,
  onSave,
  onDelete,
}: QuestionListProps<T>) {
  const [editing, setEditing] = useState<QuestionDraft | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const taken = items.map((item) => item.number);

  useEffect(() => {
    if (confirming === null && !editing) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || busy) return;
      // A stray Esc while typing must not throw away a half-written question.
      if (event.target instanceof HTMLElement && event.target.matches("input, textarea, select")) return;
      setConfirming(null);
      setEditing(null);
      setError(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirming, editing, busy]);

  async function save(draft: QuestionDraft): Promise<void> {
    setBusy(true);
    setError(undefined);
    try {
      await onSave(draft);
      setEditing(null);
    } catch (cause) {
      setError(toApiError(cause).message);
    } finally {
      setBusy(false);
    }
  }

  // In-page confirmation instead of window.confirm: some browsers (Arc, embedded
  // webviews) suppress native dialogs, which made Delete silently do nothing.
  async function remove(item: T): Promise<void> {
    if (!onDelete) return;
    setBusy(true);
    setError(undefined);
    try {
      await onDelete(item);
      setConfirming(null);
    } catch (cause) {
      setError(toApiError(cause).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>{heading}</h2>
      <p className="muted small">{intro}</p>
      {items.length === 0 && !editing && <p className="muted">None yet.</p>}
      <div className="survey-list">
        {items.map((item) => (
          <div className="card survey-list__item" key={item.number}>
            <span className="roster__order">{item.number}</span>
            <div className="grow">
              <div>
                {item.text}
                {lockedTag?.(item) && <span className="tag">{lockedTag(item)}</span>}
              </div>
              <div className="muted small">
                {item.answers.length} answers · {item.answers.map((a) => `${a.text} ${a.points}`).join(", ")}
              </div>
            </div>
            <div className="roster__actions">
              <button
                className="button button--small"
                type="button"
                disabled={busy || !canEdit(item)}
                onClick={() => setEditing({ number: item.number, text: item.text, answers: item.answers })}
              >
                Edit
              </button>
              {onDelete && confirming !== item.number && (
                <button
                  className="button button--small hx-ember"
                  type="button"
                  disabled={busy || !canDelete(item)}
                  onClick={() => setConfirming(item.number)}
                >
                  Delete
                </button>
              )}
              {onDelete && confirming === item.number && (
                <>
                  <button
                    className="button button--small hx-ember"
                    type="button"
                    disabled={busy}
                    aria-label={`Confirm delete #${item.number}`}
                    onClick={() => remove(item)}
                  >
                    {busy ? "Deleting…" : "Confirm delete"}
                  </button>
                  <button className="button button--small button--ghost" type="button" disabled={busy} onClick={() => setConfirming(null)}>
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {error && !editing && <p className="field-error">{error}</p>}
      {editing ? (
        <QuestionEditor
          key={editing.number}
          title={`${editorTitle} #${editing.number}`}
          initial={editing}
          takenNumbers={taken.filter((n) => n !== editing.number)}
          busy={busy}
          error={error}
          onSave={save}
          onCancel={() => {
            setEditing(null);
            setError(undefined);
          }}
        />
      ) : (
        <div className="button-row">
          <button
            className="button"
            type="button"
            onClick={() => setEditing({ number: nextNumber(taken), text: "", answers: [] })}
          >
            + Add {editorTitle.toLowerCase()}
          </button>
        </div>
      )}
    </section>
  );
}

export function HostSetup() {
  const { gameId } = useParams<{ gameId: string }>();
  const { game, host, hostToken, isHost, realtime, loading, error, hostError, applyUpdate, patchHost } =
    useHostGame(gameId);
  const access = useAccessCode(gameId, hostToken);

  if (!gameId) {
    return (
      <main className="hx hx-center">
        <div className="hx-panel">
          <h1>Game Setup</h1>
          <Link to="/">Back to start</Link>
        </div>
      </main>
    );
  }
  if (!isHost || !hostToken) {
    return <HostTokenGate gameId={gameId} title="Game Setup" onStored={() => window.location.reload()} />;
  }

  if (!game) {
    return (
      <main className="hx hx-center">
        <div className="hx-panel">
          <h1>Game Setup</h1>
          <p className="muted">{loading ? "Loading…" : (error?.message ?? "That game could not be found.")}</p>
        </div>
      </main>
    );
  }

  const locked = game.status !== "LOBBY" && game.status !== "TEAMS_SET";
  const surveys = host?.surveys ?? [];
  const fastMoneyQuestions = host?.fastMoneyQuestions ?? [];
  const surveysNeeded = game.config.roundCount;
  const fmNeeded = game.config.fastMoneyQuestionCount;
  const fmOn = game.config.fastMoneyEnabled;
  const lineup = host?.lineup;

  /** Add questions after the existing ones. Each shows as soon as it is saved, so a failure part-way loses nothing. */
  async function addToBank(bank: QuestionBank, onSaved?: () => void): Promise<void> {
    if (!gameId || !hostToken) return;
    let nextSurvey = surveys.reduce((max, s) => Math.max(max, s.number), 0) + 1;
    let nextFm = fastMoneyQuestions.reduce((max, q) => Math.max(max, q.number), 0) + 1;
    for (const q of bank.surveys) {
      const saved = await upsertSurvey(gameId, hostToken, nextSurvey++, q.text, q.answers);
      patchHost((current) => ({ ...current, surveys: [...current.surveys, saved].sort((a, b) => a.number - b.number) }));
      onSaved?.();
    }
    for (const q of bank.fastMoney) {
      const saved = await upsertFastMoneyQuestion(gameId, hostToken, nextFm++, q.text, q.answers);
      patchHost((current) => ({ ...current, fastMoneyQuestions: [...current.fastMoneyQuestions, saved].sort((a, b) => a.number - b.number) }));
      onSaved?.();
    }
  }

  const inLineup = (numbers: number[] | null | undefined, number: number): boolean => numbers?.includes(number) ?? false;

  return (
    <main className="hx hx-page">
      <header className="hx-setup__bar">
        <h1>Game Setup</h1>
        <nav className="hx-setup__nav">
          <span className="hx-note">
            Code <strong>{game.joinCode}</strong>
          </span>
          <Link className="button button--small" to={`/host/${gameId}`}>
            Host console →
          </Link>
          <CopyButton value={hostToken} label="Copy host token" />
          <RealtimeBadge status={realtime} />
        </nav>
      </header>

      {hostError && <p className="field-error">{hostError.message}</p>}

      <nav className="hx-jumps" aria-label="Jump to">
        <a href="#settings">Settings</a>
        <a href="#bank">Bank</a>
        <a href="#lineup">Lineup</a>
        <a href="#surveys">
          Surveys {surveys.length}/{surveysNeeded}
        </a>
        <a href="#fast-money">
          Fast Money {fmOn ? `${fastMoneyQuestions.length}/${fmNeeded}` : "off"}
        </a>
      </nav>

      <div className="hx-setup">
        <div className="hx-setup__left">
          <div id="settings">
            <h2>Settings</h2>
            <ConfigForm
              config={game.config}
              locked={locked}
              onSave={async (config) => applyUpdate(await updateConfig(gameId, hostToken, config))}
            />
          </div>

          <div id="bank">
            <QuestionBankTools
              surveys={surveys}
              fastMoneyQuestions={fastMoneyQuestions}
              busy={locked}
              onImport={addToBank}
            />
          </div>

          {access.unlocked && access.ready && host && (
            <GenerateQuestions
              gameId={gameId}
              hostToken={hostToken}
              access={access}
              locked={locked}
              surveysMissing={Math.max(0, surveysNeeded - surveys.length)}
              fastMoneyMissing={fmOn ? Math.max(0, fmNeeded - fastMoneyQuestions.length) : null}
              onAdd={addToBank}
            />
          )}

          <AccessCodePanel gameId={gameId} hostToken={hostToken} access={access} />
        </div>

        <div className="hx-setup__right">
          {lineup && (
            <div id="lineup">
              <GameLineup
                config={game.config}
                surveys={surveys}
                fastMoneyQuestions={fastMoneyQuestions}
                lineup={lineup}
                onSave={async (surveyPins, fastMoneyPins) => {
                  const saved = await setLineupPins(gameId, hostToken, surveyPins, fastMoneyPins);
                  patchHost({ lineup: saved });
                }}
              />
            </div>
          )}

          <div id="surveys">
            <QuestionList<Survey>
              heading={`Survey bank (${surveys.length} · ${surveysNeeded} needed)`}
              intro="Round questions. Each round draws a different one at random unless you pin it in the lineup. Up to 8 answers each; the board sorts them by points. A survey that has been played is locked."
              items={surveys}
              editorTitle="Survey"
              canEdit={(survey) => !survey.used}
              canDelete={(survey) => !survey.used && !inLineup(lineup?.surveys, survey.number)}
              lockedTag={(survey) => (survey.used ? "played" : inLineup(lineup?.surveys, survey.number) ? "in lineup" : undefined)}
              onSave={async (draft) => {
                const saved = await upsertSurvey(gameId, hostToken, draft.number, draft.text, draft.answers);
                patchHost((current) => ({
                  ...current,
                  surveys: [...current.surveys.filter((s) => s.number !== saved.number), saved].sort(
                    (a, b) => a.number - b.number,
                  ),
                }));
              }}
              onDelete={async (survey) => {
                await deleteSurvey(gameId, hostToken, survey.number);
                patchHost((current) => ({ ...current, surveys: current.surveys.filter((s) => s.number !== survey.number) }));
              }}
            />
          </div>

          <div id="fast-money">
            <QuestionList<FastMoneyQuestion>
              heading={`Fast Money bank (${fastMoneyQuestions.length} · ${fmOn ? `${fmNeeded} needed` : "off for this game"})`}
              intro="Quick-fire questions for the finale, drawn at random from this bank unless pinned in the lineup. Locked once Fast Money starts."
              items={fastMoneyQuestions}
              editorTitle="Fast Money question"
              canEdit={() => game.status !== "FAST_MONEY" && game.status !== "FINISHED"}
              canDelete={(question) =>
                game.status !== "FAST_MONEY" && game.status !== "FINISHED" && !inLineup(lineup?.fastMoney, question.number)
              }
              lockedTag={(question) =>
                game.status === "FAST_MONEY" || game.status === "FINISHED"
                  ? "locked"
                  : inLineup(lineup?.fastMoney, question.number)
                    ? "in lineup"
                    : undefined
              }
              onSave={async (draft) => {
                const saved = await upsertFastMoneyQuestion(gameId, hostToken, draft.number, draft.text, draft.answers);
                patchHost((current) => ({
                  ...current,
                  fastMoneyQuestions: [...current.fastMoneyQuestions.filter((q) => q.number !== saved.number), saved].sort(
                    (a, b) => a.number - b.number,
                  ),
                }));
              }}
              onDelete={async (question) => {
                await deleteFastMoneyQuestion(gameId, hostToken, question.number);
                patchHost((current) => ({
                  ...current,
                  fastMoneyQuestions: current.fastMoneyQuestions.filter((q) => q.number !== question.number),
                }));
              }}
            />
          </div>
        </div>
      </div>
    </main>
  );
}
