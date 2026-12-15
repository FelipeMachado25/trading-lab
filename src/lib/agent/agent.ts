import { createHash } from "node:crypto";
import { GLOSSARY, STRATEGY_GUIDES } from "@/lib/lab/learn";
import type { ChatMessage, LlmAnswer } from "./llm";
import type { Source } from "./search";

/**
 * The agent answers questions. It only reads (context, web) and writes notes and cache entries:
 * none of its dependencies can place, change or cancel an order (spec rule: outputs are never orders).
 */

export const CACHE_HOURS = 24;

export interface AskInput {
  question: string;
  history: { role: "user" | "assistant"; content: string }[];
  symbol: string | null;
  useWeb: boolean;
  useData: boolean;
}

export interface AgentReply {
  answer: string;
  sources: Source[];
  provider: LlmAnswer["provider"];
  model: string;
  cached: boolean;
  webSkipped?: string;
}

export interface AgentDeps {
  context: (symbol: string | null) => Promise<Record<string, unknown>>;
  /** null when there is no search key. */
  search: ((query: string) => Promise<Source[]>) | null;
  llm: (messages: ChatMessage[]) => Promise<LlmAnswer>;
  cache: { get: (key: string) => Promise<AgentReply | null>; set: (key: string, value: AgentReply) => Promise<void> };
  saveNote: (note: { question: string; symbol: string | null; reply: AgentReply }) => Promise<void>;
}

const glossary = Object.values(GLOSSARY).map((g) => `- ${g.term}: ${g.long}`).join("\n");
const guides = Object.entries(STRATEGY_GUIDES).map(([name, g]) => `- ${name}: ${g.idea} Se basa en: ${g.basis}`).join("\n");

export const SYSTEM_PROMPT = `Eres el agente del Trading Lab, una app personal para aprender trading con dinero simulado.
Quien te pregunta está empezando: explica en español claro, con ejemplos y números concretos, sin jerga sin explicar. Sé breve (máximo unas 250 palabras salvo que pida más).

Reglas:
- Es una simulación educativa. Nunca des órdenes ni instrucciones de compra o venta ("compra X", "vende Y", "pon un stop en…"). Puedes explicar riesgos, leer un gráfico, comparar estrategias y proponer ideas para investigar en el laboratorio.
- Si te pide qué comprar, explica cómo pensarlo y recuerda que no es asesoramiento financiero.
- Usa los DATOS DE LA APP cuando sean relevantes y cita sus cifras. Los porcentajes en los datos vienen en tanto por uno (0,12 = 12 %).
- Si usas RESULTADOS DE INTERNET, cítalos con [1], [2]… según su número. No inventes fuentes ni cifras; si no lo sabes, dilo.
- Formato: párrafos cortos y listas con "-". Negrita con **texto**. Sin tablas, sin LaTeX ni fórmulas en notación matemática.

Cómo funciona la app (para responder preguntas sobre ella):
- Solo se opera en largo (comprar y vender lo que se tiene; no hay cortos ni apalancamiento).
- Broker simulado: 1.000.000 $ iniciales, las órdenes de mercado se llenan a la apertura de la siguiente vela, comisión de 1 € por orden y deslizamiento del 0,05 %.
- Torneo: 7 estrategias sobre 5 años de datos, 70 % dentro de muestra y 30 % fuera de muestra; se descalifican con caída máxima > 20 % o menos de 20 operaciones. Se adopta solo si gana a SPY comprar y mantener en las ventanas de prueba del walk-forward.
- Walk-forward: elige parámetros con 2 años y examina los 6 meses siguientes, avanzando 6 meses cada vez.
- Diario: tras cada torneo compara día a día lo prometido con lo real; la degradación resta puntos (2 por punto, máximo 20).

Glosario:
${glossary}

Estrategias del laboratorio:
${guides}`;

export function buildMessages(input: AskInput, context: Record<string, unknown> | null, sources: Source[]): ChatMessage[] {
  const msgs: ChatMessage[] = [{ role: "system", content: SYSTEM_PROMPT }];
  if (context) msgs.push({ role: "system", content: `DATOS DE LA APP (JSON):\n${JSON.stringify(context)}` });
  if (sources.length) {
    msgs.push({ role: "system", content: `RESULTADOS DE INTERNET:\n${sources.map((s, i) => `[${i + 1}] ${s.title} (${s.url})\n${s.snippet}`).join("\n\n")}` });
  }
  for (const h of input.history.slice(-6)) msgs.push({ role: h.role, content: h.content.slice(0, 4_000) });
  msgs.push({ role: "user", content: input.question });
  return msgs;
}

/** Same question, same conversation, same data, same options → same key (the web results are not part of it). */
export function cacheKey(model: string, input: AskInput, context: Record<string, unknown> | null): string {
  const payload = JSON.stringify({ model, q: input.question.trim().toLowerCase(), h: input.history.slice(-6), web: input.useWeb, ctx: context });
  return createHash("sha256").update(payload).digest("hex");
}

export async function ask(input: AskInput, deps: AgentDeps, model: string): Promise<AgentReply> {
  const context = input.useData ? await deps.context(input.symbol) : null;
  const key = cacheKey(model, input, context);
  const hit = await deps.cache.get(key);
  if (hit) {
    const reply = { ...hit, cached: true };
    await deps.saveNote({ question: input.question, symbol: input.symbol, reply });
    return reply;
  }

  let sources: Source[] = [];
  let webSkipped: string | undefined;
  if (input.useWeb) {
    if (!deps.search) webSkipped = "Búsqueda en internet no configurada (falta TAVILY_API_KEY).";
    else {
      try {
        sources = await deps.search(input.question);
      } catch {
        webSkipped = "La búsqueda en internet falló; respondo sin ella.";
      }
    }
  }

  const out = await deps.llm(buildMessages(input, context, sources));
  const reply: AgentReply = { answer: out.text, sources, provider: out.provider, model: out.model, cached: false, ...(webSkipped ? { webSkipped } : {}) };
  if (!webSkipped) await deps.cache.set(key, reply);
  await deps.saveNote({ question: input.question, symbol: input.symbol, reply });
  return reply;
}
