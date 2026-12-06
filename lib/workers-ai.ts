import "server-only";

import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const ADMIN_APP_NAME = "sentence-evaluation";

export async function isSignedInForAI(request: Request) {
  const authorization = request.headers.get("authorization");
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  if (!authorization?.startsWith("Bearer ") || !projectId) return false;

  try {
    const existingApp = getApps().find((app) => app.name === ADMIN_APP_NAME);
    const app = existingApp ?? initializeApp({ projectId }, ADMIN_APP_NAME);
    await getAuth(app).verifyIdToken(authorization.slice(7));
    return true;
  } catch {
    return false;
  }
}

export async function runStructuredAI({ model, prompt, input, schema, maxTokens }: {
  model: string;
  prompt: string;
  input: object;
  schema: object;
  maxTokens: number;
}): Promise<{ output: unknown; model?: string } | { error: Response }> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_AI_API_TOKEN;
  if (!accountId || !apiToken) {
    return { error: Response.json({ error: "ai_not_configured" }, { status: 503 }) };
  }

  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "system", content: prompt },
          { role: "user", content: JSON.stringify(input) },
        ],
        temperature: 0,
        seed: 7,
        max_completion_tokens: maxTokens,
        chat_template_kwargs: { enable_thinking: false },
        response_format: { type: "json_schema", json_schema: schema },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(55_000),
    });
    if (!response.ok) {
      console.error("Workers AI request failed", response.status);
      return { error: Response.json({ error: "ai_unavailable" }, { status: 502 }) };
    }

    const payload = await response.json() as {
      result?: {
        response?: unknown;
        choices?: Array<{ message?: { content?: unknown } }>;
        model?: string;
      };
      success?: boolean;
    };
    if (!payload.success) {
      return { error: Response.json({ error: "invalid_ai_response" }, { status: 502 }) };
    }
    return {
      output: payload.result?.response ?? payload.result?.choices?.[0]?.message?.content,
      model: payload.result?.model,
    };
  } catch (error) {
    console.error("Workers AI request failed", error instanceof Error ? error.name : "unknown");
    return { error: Response.json({ error: "ai_unavailable" }, { status: 502 }) };
  }
}
