import { completeJson } from "./ollama.ts"

export type Question =
  | { type: "noul"; instructions: string; criteria?: { true_description?: string; false_description?: string } }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] }

/** `noul` is the confidence, from 0 to 1, that the answer is true. */
export type Answer = { type: "noul"; noul: number } | { type: "choice"; choice: string } | { type: "score"; score: number }

export type DecisionRequest = {
  input: string
  questions: Record<string, Question>
}

const NOUL_STEPS = 10

const SYSTEM_PROMPT = `You are a careful judge. Read the INPUT, then answer every question about it. Reply with one JSON object that has one field per question id, and nothing else.
- A score question lists numbered levels: answer with the number of the level that fits best.
- A yes/no question: answer with how confident you are that the answer is yes, from 0 (certainly no) to ${NOUL_STEPS} (certainly yes).
- A choice question lists options: answer with the option's name.`

/** Answers every question in one structured call to the local model, constraining each answer to its valid values. */
export async function createDecisions({ input, questions }: DecisionRequest, signal: AbortSignal) {
  const entries = Object.entries(questions)
  const schema = {
    type: "object",
    properties: Object.fromEntries(entries.map(([id, question]) => [id, schemaOf(question)])),
    required: entries.map(([id]) => id),
  }
  const user = `INPUT\n${input}\n\nQUESTIONS\n${entries.map(([id, question]) => describe(id, question)).join("\n\n")}`
  const raw = await completeJson(
    [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: user },
    ],
    schema,
    signal,
  )
  const answers = Object.fromEntries(entries.flatMap(([id, question]) => answerOf(question, raw[id]).map((answer) => [id, answer])))
  return { answers: answers as Record<string, Answer> }
}

function schemaOf(question: Question) {
  if (question.type === "score") return { type: "integer", enum: question.criteria.map((_, i) => i) }
  if (question.type === "noul") return { type: "integer", minimum: 0, maximum: NOUL_STEPS }
  return { type: "string", enum: Object.keys(question.criteria) }
}

function describe(id: string, question: Question) {
  if (question.type === "score") return `${id} (score): ${question.instructions}\n${question.criteria.map((level, i) => `  ${i} = ${level}`).join("\n")}`
  if (question.type === "noul") {
    const { true_description, false_description } = question.criteria ?? {}
    return `${id} (yes/no): ${question.instructions}${true_description ? `\n  yes = ${true_description}` : ""}${false_description ? `\n  no = ${false_description}` : ""}`
  }
  return `${id} (choice): ${question.instructions}\n${Object.entries(question.criteria)
    .map(([name, meaning]) => `  ${name} = ${meaning}`)
    .join("\n")}`
}

function answerOf(question: Question, value: unknown): Answer[] {
  if (question.type === "score" && typeof value === "number") return [{ type: "score", score: clamp(value, 0, question.criteria.length - 1) }]
  if (question.type === "noul" && typeof value === "number") return [{ type: "noul", noul: clamp(value, 0, NOUL_STEPS) / NOUL_STEPS }]
  if (question.type === "choice" && typeof value === "string" && value in question.criteria) return [{ type: "choice", choice: value }]
  return []
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.round(value)))
}
