import { describe, expect, it } from "vitest";
import { BankParseError, keepValidQuestions, parseBank, parseBankCsv, parseBankJson, splitCsvLine, toBankCsv, toBankJson, type QuestionBank } from "./questionBank.js";

const bank: QuestionBank = {
  surveys: [{ text: "Name a pet", answers: [{ text: "Dog", points: 55 }, { text: "Cat, the fluffy", points: 30 }] }],
  fastMoney: [{ text: 'Say "hi"', answers: [{ text: "Hi", points: 60 }] }],
};

describe("JSON round trip", () => {
  it("serialises with a format tag and parses back", () => {
    const json = toBankJson(bank);
    expect(JSON.parse(json)).toMatchObject({ format: "familyfeud-bank", version: 1 });
    expect(parseBankJson(json)).toEqual(bank);
  });

  it("validates shape and answer rules", () => {
    expect(() => parseBankJson("nope")).toThrow(BankParseError);
    expect(() => parseBankJson("{}")).toThrow(/no questions/);
    expect(() => parseBankJson(JSON.stringify({ surveys: [{ text: "", answers: [] }] }))).toThrow(/missing question text/);
    expect(() => parseBankJson(JSON.stringify({ surveys: [{ text: "q", answers: [] }] }))).toThrow(/at least one answer/);
    expect(() => parseBankJson(JSON.stringify({ surveys: [{ text: "q", answers: [{ text: "a", points: 101 }] }] }))).toThrow(/0–100/);
    expect(() => parseBankJson(JSON.stringify({ surveys: "x" }))).toThrow(/must be a list/);
    expect(parseBankJson(JSON.stringify({ fastMoney: [{ text: " q ", answers: [{ text: " a ", points: "5" }] }] }))).toEqual({
      surveys: [],
      fastMoney: [{ text: "q", answers: [{ text: "a", points: 5 }] }],
    });
  });
});

describe("CSV round trip", () => {
  it("quotes commas and quotes, and parses back", () => {
    const csv = toBankCsv(bank);
    expect(csv.split("\n")[1]).toBe('survey,Name a pet,Dog,55,"Cat, the fluffy",30');
    expect(csv.split("\n")[2]).toBe('fastmoney,"Say ""hi""",Hi,60');
    expect(parseBankCsv(csv)).toEqual(bank);
  });

  it("accepts no header, odd type spellings and blank trailing cells", () => {
    const parsed = parseBankCsv("Survey,Q1,A,10,B,5,,\nfast-money,Q2,C,7\n");
    expect(parsed.surveys).toEqual([{ text: "Q1", answers: [{ text: "A", points: 10 }, { text: "B", points: 5 }] }]);
    expect(parsed.fastMoney).toEqual([{ text: "Q2", answers: [{ text: "C", points: 7 }] }]);
  });

  it("rejects bad types and points with the line number", () => {
    expect(() => parseBankCsv("type,question\nround,Q,A,1")).toThrow(/line 2: type/);
    expect(() => parseBankCsv("survey,Q,A,lots")).toThrow(/line 1: answer 1/);
    expect(() => parseBankCsv("\n\n")).toThrow(/no questions/);
  });

  it("splitCsvLine handles quotes", () => {
    expect(splitCsvLine('a,"b,c","d ""e""",f')).toEqual(["a", "b,c", 'd "e"', "f"]);
  });
});

describe("parseBank", () => {
  it("sniffs JSON vs CSV", () => {
    expect(parseBank(toBankJson(bank))).toEqual(bank);
    expect(parseBank(toBankCsv(bank))).toEqual(bank);
  });
});

describe("keepValidQuestions", () => {
  const q = (text: string, ...answers: [string, number][]) => ({ text, answers: answers.map(([t, points]) => ({ text: t, points })) });

  it("keeps good questions, sorted highest first, and counts the bad ones", () => {
    const { questions, dropped } = keepValidQuestions(
      [
        q("Name a pet", ["Cat", 30], ["Dog", 60]),
        q("No answers"),
        q("Same twice", ["Cat", 30], ["cat!", 20]),
        q("Fraction", ["Cat", 1.5]),
        q("Nine", ...Array.from({ length: 9 }, (_, i): [string, number] => [`a${i}`, 1])),
        q("x".repeat(201), ["Cat", 30]),
        q("Long answer", ["y".repeat(61), 30]),
        q("Pointless", ["Cat", 0]),
        "nonsense",
        null,
      ],
      [],
      20,
    );
    expect(questions).toEqual([q("Name a pet", ["Dog", 60], ["Cat", 30])]);
    expect(dropped).toBe(9);
  });

  it("drops repeats of earlier questions whatever the punctuation", () => {
    const result = keepValidQuestions([q("name a PET!", ["Dog", 9]), q("Name a fruit", ["Fig", 9]), q("Name a fruit.", ["Fig", 9])], ["Name a pet"], 20);
    expect(result.questions.map((x) => x.text)).toEqual(["Name a fruit"]);
    expect(result.dropped).toBe(2);
  });

  it("shrinks a board that totals more than 100", () => {
    const [question] = keepValidQuestions([q("Name a pet", ["Dog", 80], ["Cat", 60])], [], 1).questions;
    expect(question.answers).toEqual([{ text: "Dog", points: 57 }, { text: "Cat", points: 42 }]);
  });

  it("stops at the limit and survives a reply that isn't a list", () => {
    expect(keepValidQuestions([q("A", ["x", 1]), q("B", ["x", 1])], [], 1).questions).toHaveLength(1);
    expect(keepValidQuestions({ no: 1 }, [], 5)).toEqual({ questions: [], dropped: 0 });
  });
});
