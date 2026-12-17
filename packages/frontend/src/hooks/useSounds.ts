/**
 * Play a sound for each broadcast event, and unlock audio on the first gesture.
 */
import { useEffect, useRef, useState } from "react";
import { isMuted, play, setMuted, unlock, type SoundName } from "../lib/sounds";
import type { ApiGameUpdate } from "../lib/types";

const SOUND_FOR_EVENT: Partial<Record<string, SoundName>> = {
  BUZZ: "buzz",
  ANSWER_REVEALED: "clang",
  STRIKE: "strike",
  POT_AWARDED: "win",
  FM_ANSWER_REVEALED: "clang",
  GAME_FINISHED: "win",
};

/** A `/watch` follower leaves these to the display, the host and the players' own devices. */
const ROOM_EVENTS: ReadonlySet<string> = new Set(["BUZZ", "STRIKE", "ANSWER_REVEALED", "FM_ANSWER_REVEALED"]);

export function withoutRoomSounds(update: ApiGameUpdate | undefined): ApiGameUpdate | undefined {
  return update && ROOM_EVENTS.has(update.event) ? undefined : update;
}

export function useSounds(lastEvent: ApiGameUpdate | undefined): { muted: boolean; toggleMuted: () => void } {
  const [muted, setMutedState] = useState(isMuted);
  const heard = useRef<string>();
  const buzzHeard = useRef(false);

  useEffect(() => {
    const onGesture = (): void => unlock();
    window.addEventListener("pointerdown", onGesture, { passive: true });
    // A touch only counts as a gesture once it ends, which `pointerdown` is too early for.
    window.addEventListener("click", onGesture);
    window.addEventListener("keydown", onGesture);
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("click", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, []);

  useEffect(() => {
    if (!lastEvent) return;
    // Whoever made the change gets both the mutation's response and its broadcast.
    const key = `${lastEvent.event}:${lastEvent.serverTime}`;
    if (key === heard.current) return;
    heard.current = key;
    // The slower contestant's buzz is broadcast too, so count one buzz per arming.
    const answering = lastEvent.game.currentRound?.state === "FACE_OFF_ANSWERING";
    const repeatBuzz = lastEvent.event === "BUZZ" && (buzzHeard.current || !answering);
    buzzHeard.current = answering;
    if (repeatBuzz) return;
    const sound = SOUND_FOR_EVENT[lastEvent.event];
    if (sound) play(sound);
  }, [lastEvent]);

  return {
    muted,
    toggleMuted: () => {
      const next = !muted;
      setMuted(next);
      setMutedState(next);
      if (!next) unlock();
    },
  };
}
