/** Served by Vite's dev proxy, which forwards to the Ollama server, so the browser needs no CORS setup. */
const API_URL = "/ollama/api/chat"
const DEFAULT_MODEL = "qwen3.5:9b"
/** One context size for every call: Ollama reloads the model whenever it changes. */
const CONTEXT_TOKENS = 8192

export const MODEL_STORAGE = "ollama-model"

export const storedModel = () => localStorage.getItem(MODEL_STORAGE)?.trim() || DEFAULT_MODEL

export type CompletionRequest = {
  system: string
  user: string
  temperature: number
  maxCompletionTokens: number
  signal: AbortSignal
}

export async function* streamCompletion({ system, user, temperature, maxCompletionTokens, signal }: CompletionRequest) {
  const response = await chat(
    {
      stream: true,
      options: { temperature, num_predict: maxCompletionTokens },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    },
    signal,
  )
  if (!response.body) throw new Error("no response body")

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""

  while (true) {
    const { done, value } = await reader.read()
    if (done) return
    buffer += value

    const lines = buffer.split("\n")
    buffer = lines.pop() ?? ""

    for (const line of lines) {
      if (!line.trim()) continue
      const chunk = JSON.parse(line)
      if (chunk.error) throw new Error(chunk.error)
      const content = chunk.message?.content
      if (content) yield content as string
    }
  }
}

/** Asks for one JSON object that matches `schema`, using Ollama's structured outputs. */
export async function completeJson(messages: { role: string; content: string }[], schema: object, signal: AbortSignal) {
  const response = await chat({ stream: false, format: schema, options: { temperature: 0 }, messages }, signal)
  const body = await response.json()
  return JSON.parse(body.message.content) as Record<string, unknown>
}

async function chat(request: { stream: boolean; format?: object; options: Record<string, number>; messages: object[] }, signal: AbortSignal) {
  const response = await fetch(API_URL, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...request,
      model: storedModel(),
      think: false,
      options: { num_ctx: CONTEXT_TOKENS, ...request.options },
    }),
  })
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return response
}
