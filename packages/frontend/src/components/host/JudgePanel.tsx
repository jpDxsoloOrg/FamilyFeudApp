/** Asking the AI judge about an unclear answer. Host console only: a verdict can name hidden answers. */
import { useState, type FormEvent } from "react";
import type { Judge } from "../../hooks/useJudge";

interface VerdictProps {
  judge: Judge;
  board: { text: string }[];
}

export function JudgeVerdict({ judge, board }: VerdictProps) {
  const { verdict, problem } = judge;
  let headline = "";
  if (verdict) {
    const match = verdict.matchedIndex === null ? undefined : board[verdict.matchedIndex]?.text;
    if (verdict.matchedIndex === null) headline = "Not on the board.";
    else if (verdict.alreadyRevealed) headline = `Already revealed: ${match ?? `answer ${verdict.matchedIndex + 1}`}.`;
    else headline = `Matches ${verdict.matchedIndex + 1}${match ? `, ${match}` : ""}.`;
  }
  return (
    <p className="hx-judge__verdict" role="status" hidden={!verdict && !problem}>
      {problem ?? (
        <>
          <strong>{headline}</strong> {verdict?.reason}
        </>
      )}
    </p>
  );
}

interface FormProps extends VerdictProps {
  onAsk: (answer: string) => void;
}

/** Keyed by the guess, so the box empties when play moves on. */
export function JudgeForm({ judge, board, onAsk }: FormProps) {
  const [answer, setAnswer] = useState("");

  function submit(event: FormEvent): void {
    event.preventDefault();
    const spoken = answer.trim();
    if (!spoken || judge.asking) return;
    // Give the keyboard back, so 1-8 and X work on the verdict.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onAsk(spoken);
  }

  return (
    <form className="hx-judge" onSubmit={submit}>
      <input className="input input--small" aria-label="What the player said" placeholder="Not sure? Type what they said" maxLength={100} autoComplete="off" value={answer} onChange={(event) => setAnswer(event.target.value)} />
      <button className="button button--small" type="submit" disabled={judge.asking || !answer.trim()}>
        {judge.asking ? "Asking…" : "Ask the judge"}
      </button>
      <JudgeVerdict judge={judge} board={board} />
    </form>
  );
}
