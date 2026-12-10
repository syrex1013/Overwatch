import { askFirstRead, locate, parseFirstRead, defaultModel } from './locate.mjs';

// Free vision models go out of quota one at a time, not all at once, so the
// cascade keeps a short ordered pool and moves on when a model is exhausted.
// Every entry must end in :free and accept image input.
export const visionModels = [
  defaultModel,
  'openrouter/nvidia/nemotron-3.5-super-vl:free',
  'unorouter/gemini-3-flash:free',
];

// Model-scoped failures: the next model in the pool may still answer.
const modelScoped = [
  /429/,
  /quota/i,
  /rate.?limit/i,
  /\b(?:401|403|404|500|502|503|504)\b/,
  /authentication token is invalid/i,
  /no longer available/i,
  /unavailable for free/i,
  /temporarily rate-limited/i,
  /deadline exceeded/i,
  /did not complete/i,
  /returned an invalid location report/i,
  /does not list/i,
];

function degradedReport(model, named, firstRead, attempts) {
  const clue = named.clue ? ` because of ${named.clue}` : '';
  return {
    model,
    clues: named.clue ? [named.clue] : [],
    candidates: [{
      place: named.place,
      granularity: named.city ? 'city' : 'country',
      confidence: 'low',
      latitude: null,
      longitude: null,
      radius: null,
      mapUrl: null,
      reason: `A quick first read named ${named.place}${clue}; the detailed estimate did not finish.`,
    }],
    uncertainty: 'Only a first-pass read of the frame supported this place, and the detailed estimate timed out. The pin is the geocoded name, not a measured camera position.',
    firstRead,
    degraded: true,
    attempts,
  };
}

function isModelScoped(error) {
  const message = `${error?.message ?? error}`;
  return modelScoped.some((pattern) => pattern.test(message));
}

/**
 * Runs the vision stage across the free model pool.
 * `options.model` pins one model and disables the fallback.
 */
const firstReadMs = 50_000;
const perModelMs = 110_000;
const poolMs = 220_000;
const minimumSliceMs = 25_000;

export async function locateAcrossModels(image, options = {}) {
  const models = options.model ? [options.model] : visionModels;
  const budget = Number.isFinite(options.budgetMs) ? options.budgetMs : poolMs;
  const startedAt = Date.now();
  const attempts = [];
  for (const model of models) {
    const remaining = budget - (Date.now() - startedAt);
    if (remaining < minimumSliceMs) {
      attempts.push({ model, status: 'skipped', error: 'Out of time budget for another model.' });
      continue;
    }
    try {
      const firstRead = await askFirstRead(image, model, {
        deadlineMs: Math.min(firstReadMs, remaining),
      });
      const named = parseFirstRead(firstRead);
      try {
        const report = await locate(image, model, {
          hints: options.hints,
          firstRead,
          deadlineMs: Math.min(perModelMs, budget - (Date.now() - startedAt)),
        });
        attempts.push({ model, status: 'ok' });
        return { ...report, model, firstRead, attempts };
      } catch (error) {
        if (!named || !isModelScoped(error)) throw error;
        // The model named a place but ran out of time on the details. A geocoded
        // city is a weak answer, but it is a real one; analysis resolves the name.
        const message = `${error?.message ?? error}`.replace(/\s+/g, ' ').trim();
        attempts.push({ model, status: 'degraded', error: message.slice(0, 240) });
        return degradedReport(model, named, firstRead, attempts);
      }
    } catch (error) {
      const message = `${error?.message ?? error}`.replace(/\s+/g, ' ').trim();
      attempts.push({ model, status: 'error', error: message.slice(0, 240) });
      if (!isModelScoped(error)) break;
    }
  }

  const failure = new Error(
    attempts.length
      ? `No free vision model could read the image. ${attempts[attempts.length - 1].error}`
      : 'No free vision model is configured.',
  );
  failure.attempts = attempts;
  throw failure;
}
