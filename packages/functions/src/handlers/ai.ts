// AI features: unlocking with the owner's access code, checking the connection, writing questions.
import { keepValidQuestions, MAX_ANSWER_LENGTH, MAX_BANK_ANSWERS, MAX_QUESTION_LENGTH, type BankQuestion } from "@familyfeud/core";
import { claude } from "../ai/claude.js";
import { openAi, requireAiHost } from "../ai/gate.js";
import { optionalString, requiredArray, requiredInt, requiredString, type Args } from "../lib/args.js";
import { AiUnavailableError, ConflictError, ValidationError } from "../lib/errors.js";

export async function checkAccessCode(args: Args): Promise<{ ready: boolean }> {
  await requireAiHost(args);
  return { ready: await claude().ready() };
}

const TEST_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
};

/** One tiny real call, so the owner can see the key works before game night. */
export async function testAi(args: Args): Promise<boolean> {
  const { ask } = await openAi(args);
  const reply = await ask({
    system: "This is a connection test for a party game.",
    prompt: "Reply with ok set to true.",
    timeoutMs: 15_000,
    maxTokens: 1000,
    schema: TEST_SCHEMA,
  });
  if (!reply || typeof reply !== "object" || !("ok" in reply) || reply.ok !== true) {
    throw new AiUnavailableError("The AI answered, but not as expected. Try again.");
  }
  return true;
}

/** Small enough for one reply to finish inside the request limit; the browser asks again for more. */
export const MAX_GENERATE_BATCH = 4;
const MAX_THEME_LENGTH = 100;
const MAX_AVOID = 100;

const QUESTIONS_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          answers: {
            type: "array",
            items: {
              type: "object",
              properties: { text: { type: "string" }, points: { type: "integer" } },
              required: ["text", "points"],
              additionalProperties: false,
            },
          },
        },
        required: ["text", "answers"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
};

const GENERATE_SYSTEM = `You write questions for a party game played like Family Feud, where players guess the most popular answers to a survey of 100 people.

Questions:
- Open-ended and about everyday life, so a room of mixed ages can shout out answers without special knowledge. Usually "Name something...", "Name a reason...", "Tell me...".
- Fun and suitable for a family or office party.
- At most ${MAX_QUESTION_LENGTH} characters.

Answers:
- What ordinary people would really say first, in one to four words (at most ${MAX_ANSWER_LENGTH} characters).
- Clearly different from each other: a host must never wonder which of two answers a guess belongs to.
- Points are your estimate of how many of the 100 people gave that answer. Most popular first, whole numbers, totalling between 85 and 100 because a few people always say something odd.`;

const KIND_RULES = {
  SURVEY: `These are main-round questions. Give each 5 to ${MAX_BANK_ANSWERS} answers.`,
  FAST_MONEY: "These are for the quick-fire finale, read and answered in a few seconds. Keep each question short, answerable in a word or two, with 4 to 6 answers.",
};

export interface GeneratedQuestions {
  questions: BankQuestion[];
  /** Written by the AI but unusable (broke the rules or repeated a question). */
  dropped: number;
}

/** Write one batch of questions for the host to look over. Saves nothing. */
export async function generateQuestions(args: Args): Promise<GeneratedQuestions> {
  const kind = requiredString(args, "kind");
  if (kind !== "SURVEY" && kind !== "FAST_MONEY") throw new ValidationError('"kind" must be SURVEY or FAST_MONEY');
  const count = requiredInt(args, "count", { min: 1, max: MAX_GENERATE_BATCH });
  const theme = optionalString({ theme: args.theme || null }, "theme", { maxLength: MAX_THEME_LENGTH });
  const pending = requiredArray(args, "avoid");
  if (pending.length > MAX_AVOID || !pending.every((text) => typeof text === "string" && text.length <= MAX_QUESTION_LENGTH)) {
    throw new ValidationError(`"avoid" must be at most ${MAX_AVOID} questions`);
  }

  const { game, ask } = await openAi(args);
  if (game.status !== "LOBBY" && game.status !== "TEAMS_SET") {
    throw new ConflictError("Questions can't be generated once the game has started");
  }

  const avoid = [...game.surveys.map((q) => q.text), ...game.fastMoneyQuestions.map((q) => q.text), ...(pending as string[])];
  const reply = await ask({
    system: GENERATE_SYSTEM,
    prompt: [
      `Write ${count} question${count === 1 ? "" : "s"}. ${KIND_RULES[kind]}`,
      theme ? `Theme chosen by the host: ${JSON.stringify(theme)}. Every question should fit it.` : "No theme: pick varied everyday topics.",
      avoid.length > 0 ? `The host already has these. Don't repeat or closely reword any of them:\n${JSON.stringify(avoid)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    timeoutMs: 22_000,
    maxTokens: 8000,
    schema: QUESTIONS_SCHEMA,
  });
  return keepValidQuestions(reply && typeof reply === "object" && "questions" in reply ? reply.questions : undefined, avoid, count);
}
