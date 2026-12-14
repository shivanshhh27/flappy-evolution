/**
 * Optional LLM polish for coaching tips.
 *
 * The rule-based brain always produces the tip and the facts behind it. If an
 * Anthropic credential is configured (ANTHROPIC_API_KEY, or LLM_COACH=true with an
 * `ant auth login` profile), Claude may rephrase that tip in a friendlier
 * voice - it is given ONLY the measured facts and told not to add any new claims.
 * Called at most once per completed run (never per frame/tap), with a per-user
 * daily cap and a short timeout; any failure falls back to the rule-based tip.
 */
import Anthropic from '@anthropic-ai/sdk';

export interface TipPolisher {
  polish(userId: string, ruleTip: string, facts: Record<string, unknown>): Promise<string | null>;
}

const SYSTEM = `You are the friendly coach in an arcade flying game.
You receive a coaching tip that was computed from measured gameplay data, plus the raw facts.
Rewrite the tip in one encouraging sentence of at most 28 words.
Rules: keep every number exactly as given; do not add observations, numbers, causes or advice that are not in the tip or facts; no emojis; plain text only.`;

export function createTipPolisher(enabled: boolean, model: string, dailyLimit: number): TipPolisher | null {
  if (!enabled) return null;
  // Zero-arg credentials: ANTHROPIC_API_KEY, or the active `ant auth login` profile.
  const client = new Anthropic({ timeout: 8000, maxRetries: 1 });
  const usage = new Map<string, { day: string; n: number }>();

  return {
    async polish(userId, ruleTip, facts) {
      const day = new Date().toISOString().slice(0, 10);
      const u = usage.get(userId);
      if (u && u.day === day && u.n >= dailyLimit) return null;
      usage.set(userId, { day, n: u && u.day === day ? u.n + 1 : 1 });
      try {
        const response = await client.beta.messages.create({
          model,
          max_tokens: 2000,
          output_config: { effort: 'low' },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system: SYSTEM,
          messages: [{ role: 'user', content: `Tip: ${ruleTip}\nFacts: ${JSON.stringify(facts)}` }],
        });
        if (response.stop_reason === 'refusal') return null;
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
          .map((b) => b.text)
          .join(' ')
          .trim();
        if (!text || text.length > 220) return null;
        // Guard: every number in the polished text must appear in the original tip or facts.
        const allowed = new Set([...ruleTip.matchAll(/\d+/g), ...JSON.stringify(facts).matchAll(/\d+/g)].map((m) => m[0]));
        for (const m of text.matchAll(/\d+/g)) if (!allowed.has(m[0])) return null;
        return text;
      } catch (error) {
        if (error instanceof Anthropic.RateLimitError) console.warn('[coach] LLM rate limited; using rule-based tip');
        else if (error instanceof Anthropic.APIError) console.warn(`[coach] LLM error ${error.status}; using rule-based tip`);
        else console.warn('[coach] LLM unavailable; using rule-based tip');
        return null;
      }
    },
  };
}
