import "server-only";

import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const ADMIN_APP_NAME = "sentence-evaluation";
export const WORKERS_AI_TIMEOUT_MS = 55_000;

type WorkersAIErrorCode = "ai_not_configured" | "ai_unavailable" | "invalid_ai_response";

function workersAIError(code: WorkersAIErrorCode, status: number) {
  return { code, error: Response.json({ error: code }, { status }) };
}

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

export async function runStructuredAI({
  model, prompt, input, schema, maxTokens, signal = AbortSignal.timeout(WORKERS_AI_TIMEOUT_MS),
}: {
  model: string;
  prompt: string;
  input: object;
  schema: object;
  maxTokens: number;
  signal?: AbortSignal;
}): Promise<{ output: unknown; model?: string } | ReturnType<typeof workersAIError>> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_AI_API_TOKEN;
  if (!accountId || !apiToken) {
    return workersAIError("ai_not_configured", 503);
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
      signal,
    });
    if (!response.ok) {
      console.error("Workers AI request failed", response.status);
      return workersAIError("ai_unavailable", 502);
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
      console.warn("Workers AI response did not report success");
      return workersAIError("invalid_ai_response", 502);
    }
    return {
      output: payload.result?.response ?? payload.result?.choices?.[0]?.message?.content,
      model: payload.result?.model,
    };
  } catch (error) {
    console.error("Workers AI request failed", error instanceof Error ? error.name : "unknown");
    return workersAIError("ai_unavailable", 502);
  }
}
