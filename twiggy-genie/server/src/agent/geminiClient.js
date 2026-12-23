import { GoogleGenAI } from '@google/genai';
import { config } from '../config/env.js';
import { AppError } from '../utils/errors.js';

function mapGeminiError(err) {
  if (err instanceof AppError) return err;

  if (err?.name === 'AbortError' || /timeout|aborted/i.test(err?.message || '')) {
    return new AppError(
      504,
      'AI_TIMEOUT',
      'The AI assistant took too long to respond. Please try again.'
    );
  }

  const status = Number(err?.status || err?.code);
  if (status === 429 || /rate limit|quota|resource_exhausted/i.test(err?.message || '')) {
    return new AppError(
      429,
      'AI_RATE_LIMITED',
      'The AI assistant is temporarily busy due to rate limits. Please wait a moment and try again.'
    );
  }

  if (status === 401 || status === 403 || /api key/i.test(err?.message || '')) {
    return new AppError(
      503,
      'AI_CONFIGURATION_ERROR',
      'Gemini AI service authentication failed. Please check server configuration.'
    );
  }

  return new AppError(
    503,
    'AI_SERVICE_UNAVAILABLE',
    'The AI assistant is temporarily unavailable. Please try again shortly.'
  );
}

const DEFAULT_FALLBACK_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
];

/**
 * Creates a Gemini client adapter using @google/genai.
 * Supports dependency injection for deterministic automated testing while
 * calling the real Gemini API in production.
 */
export function createGeminiClient({
  apiKey = config.gemini.apiKey,
  model = config.gemini.model,
  timeoutMs = config.gemini.timeoutMs,
  sdkClient = null,
} = {}) {
  let ai = sdkClient;

  function ensureClient() {
    if (ai) return ai;
    if (!apiKey || !apiKey.trim()) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'GEMINI_API_KEY is not configured on the server.'
      );
    }
    ai = new GoogleGenAI({ apiKey: apiKey.trim() });
    return ai;
  }

  async function invokeStreamOnce(
    client,
    targetModel,
    { contents, systemInstruction, functionDeclarations, onTextDelta }
  ) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let emittedAnyOutput = false;

    try {
      const stream = await client.models.generateContentStream({
        model: targetModel,
        contents,
        config: {
          systemInstruction,
          temperature: 0.2,
          abortSignal: controller.signal,
          tools:
            functionDeclarations && functionDeclarations.length > 0
              ? [{ functionDeclarations }]
              : undefined,
        },
      });

      const collectedParts = [];
      const functionCalls = [];
      let fullText = '';

      for await (const chunk of stream) {
        const parts = chunk?.candidates?.[0]?.content?.parts || [];
        for (const part of parts) {
          if (part.functionCall) {
            emittedAnyOutput = true;
            collectedParts.push(part);
            functionCalls.push(part.functionCall);
          } else if (typeof part.text === 'string' && !part.thought) {
            if (part.text.length > 0) {
              emittedAnyOutput = true;
              fullText += part.text;
              if (onTextDelta) onTextDelta(part.text);
            }
          } else if (part.thoughtSignature || part.thought) {
            collectedParts.push(part);
          }
        }
      }

      if (fullText) {
        collectedParts.push({ text: fullText });
      }

      return {
        modelContent: { role: 'model', parts: collectedParts },
        text: fullText,
        functionCalls,
      };
    } catch (err) {
      err.__emittedAnyOutput = emittedAnyOutput;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Streams one Gemini model round and returns assembled model parts,
   * collected text, and any requested functionCalls while emitting text deltas.
   * Retries transient 503/500/429/404 model availability errors before failing.
   */
  async function streamTurn(params) {
    const client = ensureClient();
    const modelsToTry = sdkClient
      ? [model]
      : [model, ...DEFAULT_FALLBACK_MODELS.filter((m) => m !== model)];

    let lastErr;
    for (let i = 0; i < modelsToTry.length; i++) {
      const targetModel = modelsToTry[i];
      const maxAttempts = sdkClient ? 1 : 2;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          return await invokeStreamOnce(client, targetModel, params);
        } catch (err) {
          lastErr = err;
          const status = Number(err?.status || err?.code);
          console.error(
            `[GeminiClient] model=${targetModel} attempt=${attempt + 1} status=${status || err?.name} msg=${String(err?.message || '').slice(0, 180)}`
          );

          if (err.__emittedAnyOutput) {
            throw mapGeminiError(err);
          }

          const isRetryableSameModel =
            (status === 503 || status === 500 || status === 502 || status === 429 || err?.name === 'AbortError') &&
            attempt < maxAttempts - 1;
          if (isRetryableSameModel) {
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
            continue;
          }

          const canTryNextModel =
            (status === 404 || status === 503 || status === 500 || status === 429 || err?.name === 'AbortError') &&
            i < modelsToTry.length - 1;
          if (canTryNextModel) {
            await new Promise((r) => setTimeout(r, 350));
            break;
          }

          throw mapGeminiError(err);
        }
      }
    }

    throw mapGeminiError(lastErr);
  }

  return {
    model,
    streamTurn,
  };
}
