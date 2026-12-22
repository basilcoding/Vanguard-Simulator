import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { toGeminiResponseSchema } from '@vanguard/schema';
import { agentRunsTable } from '../db/schema.js';
import type { VanguardDb } from '../db/client.js';
import { sha256Hex } from '../stages/image-prep.js';

export interface AgentInvocationParams<T extends z.ZodTypeAny> {
  db: VanguardDb;
  cardId: string;
  role:
    | 'singleCardAgent'
    | 'extractorA'
    | 'extractorB'
    | 'adjudicator'
    | 'compilerA'
    | 'compilerB'
    | 'semanticVerifier'
    | 'redTeamVerifier'
    | 'rulesReferee';
  modelName: string;
  promptVersion: string;
  systemPrompt: string;
  userPrompt: string;
  imagePaths?: string[];
  responseSchema: T;
  skipApiResponseSchema?: boolean;
  mockResponder: () => z.infer<T>;
  perCardBudgetUsd?: number;
  dailyBudgetUsd?: number;
}

export interface AgentInvocationResult<TOut> {
  provider: 'gemini' | 'mock-offline';
  modelName: string;
  output: TOut | null;
  rawOutput: string;
  outcome: 'ok' | 'invalid_schema' | 'error' | 'budget_exceeded';
  error?: string;
}

function getCardSpentUsd(db: VanguardDb, cardId: string): number {
  const row = db.$sqlite
    .prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS total FROM agent_runs WHERE card_id = ?`)
    .get(cardId) as { total: number };
  return row.total ?? 0;
}

function getDailySpentUsd(db: VanguardDb): number {
  const dayPrefix = new Date().toISOString().slice(0, 10);
  const row = db.$sqlite
    .prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS total FROM agent_runs WHERE created_at LIKE ?`)
    .get(`${dayPrefix}%`) as { total: number };
  return row.total ?? 0;
}

export async function runStructuredAgent<T extends z.ZodTypeAny>(
  params: AgentInvocationParams<T>,
): Promise<AgentInvocationResult<z.infer<T>>> {
  const apiKey = process.env['GEMINI_API_KEY']?.trim();
  const perCardLimit =
    params.perCardBudgetUsd ?? Number(process.env['PIPELINE_PER_CARD_BUDGET_USD'] ?? '0.25');
  const dailyLimit =
    params.dailyBudgetUsd ?? Number(process.env['PIPELINE_DAILY_BUDGET_USD'] ?? '10.00');

  const inputHash = sha256Hex(
    JSON.stringify({
      role: params.role,
      model: params.modelName,
      promptVersion: params.promptVersion,
      systemPrompt: params.systemPrompt,
      userPrompt: params.userPrompt,
      imagePaths: params.imagePaths ?? [],
    }),
  );

  if (getCardSpentUsd(params.db, params.cardId) >= perCardLimit || getDailySpentUsd(params.db) >= dailyLimit) {
    return {
      provider: apiKey ? 'gemini' : 'mock-offline',
      modelName: params.modelName,
      output: null,
      rawOutput: '',
      outcome: 'budget_exceeded',
      error: 'Budget ceiling reached for card or daily pipeline quota.',
    };
  }

  const started = Date.now();
  const now = new Date().toISOString();
  const runId = `run-${inputHash.slice(0, 10)}-${started}-${Math.floor(Math.random() * 10000)}`;

  if (!apiKey) {
    const mockVal = params.mockResponder();
    const raw = JSON.stringify(mockVal);
    const parsed = params.responseSchema.safeParse(mockVal);
    const outcome = parsed.success ? 'ok' : 'invalid_schema';
    params.db
      .insert(agentRunsTable)
      .values({
        id: runId,
        cardId: params.cardId,
        role: params.role,
        provider: 'mock-offline',
        modelName: `${params.modelName}-mock`,
        modelVersion: 'offline-1.0',
        promptVersion: params.promptVersion,
        inputHash,
        rawOutput: raw,
        validatedOutputJson: parsed.success ? raw : null,
        tokensUsed: 0,
        costUsd: 0,
        latencyMs: Date.now() - started,
        outcome,
        createdAt: now,
      })
      .run();

    return {
      provider: 'mock-offline',
      modelName: `${params.modelName}-mock`,
      output: parsed.success ? parsed.data : null,
      rawOutput: raw,
      outcome,
      error: parsed.success ? undefined : parsed.error.message,
    };
  }

  // Real @google/genai call with retries & exponential backoff
  const ai = new GoogleGenAI({ apiKey });
  const jsonSchema = params.skipApiResponseSchema ? undefined : toGeminiResponseSchema(params.responseSchema);

  const parts: Array<
    { text: string } | { inlineData: { data: string; mimeType: string } }
  > = [{ text: `${params.systemPrompt}\n\n${params.userPrompt}` }];

  for (const imgPath of params.imagePaths ?? []) {
    if (fs.existsSync(imgPath)) {
      const buf = fs.readFileSync(imgPath);
      const ext = imgPath.toLowerCase().endsWith('.jpg') || imgPath.toLowerCase().endsWith('.jpeg')
        ? 'image/jpeg'
        : imgPath.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/png';
      parts.push({
        inlineData: {
          data: buf.toString('base64'),
          mimeType: ext,
        },
      });
    }
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: params.modelName,
        contents: [{ role: 'user', parts }],
        config: {
          temperature: 0,
          maxOutputTokens: 8192,
          responseMimeType: 'application/json',
          ...(params.skipApiResponseSchema ? {} : { responseSchema: jsonSchema }),
        },
      });

      const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
      const fallbackPartsText = candidateParts
        .map((p) => ('text' in p && typeof p.text === 'string' ? p.text : ''))
        .join('');
      const rawText = (response.text ?? fallbackPartsText ?? '').trim();
      const finishReason = response.candidates?.[0]?.finishReason;
      let cleanedJson = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();
      if (cleanedJson && !cleanedJson.startsWith('{')) {
        const start = cleanedJson.indexOf('{');
        const end = cleanedJson.lastIndexOf('}');
        if (start >= 0 && end > start) cleanedJson = cleanedJson.slice(start, end + 1);
      }
      let parsedJson: unknown;
      try {
        if (!cleanedJson) {
          throw new Error(`Empty response from Gemini (finishReason=${String(finishReason ?? 'unknown')})`);
        }
        parsedJson = JSON.parse(cleanedJson);
      } catch (e) {
        params.db
          .insert(agentRunsTable)
          .values({
            id: `${runId}-${attempt}`,
            cardId: params.cardId,
            role: params.role,
            provider: 'gemini',
            modelName: params.modelName,
            modelVersion: 'api',
            promptVersion: params.promptVersion,
            inputHash,
            rawOutput: rawText,
            validatedOutputJson: null,
            tokensUsed: response.usageMetadata?.totalTokenCount ?? 0,
            costUsd: ((response.usageMetadata?.totalTokenCount ?? 0) / 1_000_000) * 1.5,
            latencyMs: Date.now() - started,
            outcome: 'invalid_schema',
            createdAt: new Date().toISOString(),
          })
          .run();
        return {
          provider: 'gemini',
          modelName: params.modelName,
          output: null,
          rawOutput: rawText,
          outcome: 'invalid_schema',
          error: `JSON parse failed: ${String(e)}`,
        };
      }

      const validated = params.responseSchema.safeParse(parsedJson);
      const tokensUsed = response.usageMetadata?.totalTokenCount ?? 0;
      const costUsd = (tokensUsed / 1_000_000) * 1.5;

      params.db
        .insert(agentRunsTable)
        .values({
          id: `${runId}-${attempt}`,
          cardId: params.cardId,
          role: params.role,
          provider: 'gemini',
          modelName: params.modelName,
          modelVersion: 'api',
          promptVersion: params.promptVersion,
          inputHash,
          rawOutput: rawText,
          validatedOutputJson: validated.success ? JSON.stringify(validated.data) : null,
          tokensUsed,
          costUsd,
          latencyMs: Date.now() - started,
          outcome: validated.success ? 'ok' : 'invalid_schema',
          createdAt: new Date().toISOString(),
        })
        .run();

      return {
        provider: 'gemini',
        modelName: params.modelName,
        output: validated.success ? validated.data : null,
        rawOutput: rawText,
        outcome: validated.success ? 'ok' : 'invalid_schema',
        error: validated.success ? undefined : validated.error.message,
      };
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
    }
  }

  params.db
    .insert(agentRunsTable)
    .values({
      id: `${runId}-err`,
      cardId: params.cardId,
      role: params.role,
      provider: 'gemini',
      modelName: params.modelName,
      modelVersion: 'api',
      promptVersion: params.promptVersion,
      inputHash,
      rawOutput: String(lastErr),
      validatedOutputJson: null,
      tokensUsed: 0,
      costUsd: 0,
      latencyMs: Date.now() - started,
      outcome: 'error',
      createdAt: new Date().toISOString(),
    })
    .run();

  return {
    provider: 'gemini',
    modelName: params.modelName,
    output: null,
    rawOutput: String(lastErr),
    outcome: 'error',
    error: String(lastErr),
  };
}
