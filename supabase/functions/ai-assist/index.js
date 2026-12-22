// Entrée de la fonction ai-assist : accès Supabase et appel au modèle Claude (Anthropic).
// La logique est dans core.js (construit depuis core.ts par « npm run build:functions »).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { handle } from "./core.js";

const MODEL = Deno.env.get("AI_MODEL") ?? "claude-sonnet-5-5";

async function callModel({ system, content, tool, maxTokens }) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": Deno.env.get("ANTHROPIC_API_KEY") ?? "",
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      tools: [tool],
      tool_choice: { type: "tool", name: tool.name },
      messages: [{ role: "user", content }],
    }),
  });
  const out = await res.json().catch(() => ({}));
  const usage = out.usage ?? {};
  const tokens = { inputTokens: usage.input_tokens ?? 0, outputTokens: usage.output_tokens ?? 0 };
  if (!res.ok) return { ...tokens, error: out.error?.message ?? `HTTP ${res.status}` };
  const block = (out.content ?? []).find((b) => b.type === "tool_use" && b.name === tool.name);
  return { ...tokens, input: block?.input };
}

Deno.serve((req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  return handle(req, admin, callModel);
});
