import { createHmac, timingSafeEqual } from 'node:crypto';

export type PaidGrant = { account: string; plan: 'monthly' | 'pack'; start: number; end: number };
export const paidLimits = {
  audit: { input: 64_000, output: 16_384 },
  reroll: { input: 16_000, output: 2_048 },
} as const;
export type PaidAction = keyof typeof paidLimits;
export const allowance = (g: PaidGrant) => g.plan === 'monthly' ? 20 : 5;

function valid(g: PaidGrant) {
  return g && typeof g.account === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(g.account) &&
    (g.plan === 'monthly' || g.plan === 'pack') && Number.isSafeInteger(g.start) &&
    Number.isSafeInteger(g.end) && g.start > 0 && g.start < g.end &&
    (g.plan === 'pack' || g.end - g.start <= 32 * 86400_000);
}

export function signGrant(g: PaidGrant, secret: string) {
  if (Buffer.byteLength(secret) < 32 || !valid(g)) throw new Error('Invalid paid period, account, plan or signing key.');
  const body = Buffer.from(JSON.stringify(g)).toString('base64url');
  return body + '.' + createHmac('sha256', secret).update(body).digest('base64url');
}

export function readGrant(token: string, secret: string, now = Date.now()): PaidGrant | null {
  if (!secret || token.length > 1024) return null;
  try {
    const body = token.split('.')[0];
    const g = JSON.parse(Buffer.from(body, 'base64url').toString());
    const expected = Buffer.from(signGrant(g, secret));
    const given = Buffer.from(token);
    return given.length === expected.length && timingSafeEqual(given, expected) &&
      g.start <= now && now < g.end ? g : null;
  } catch { return null; }
}

export class PlanLimitError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

// Count multimodal user content with the provider. Reserve additional input for
// the system instruction, response schema and message framing on each attempt.
export function checkInput(kind: PaidAction, tokens: number | undefined, system: string, schema: unknown) {
  const overhead = Buffer.byteLength(system) + Buffer.byteLength(JSON.stringify(schema)) + 1024;
  if (!Number.isSafeInteger(tokens) || tokens! < 0) throw new PlanLimitError(503, 'Input size could not be verified. Please retry.');
  if (tokens! + overhead > paidLimits[kind].input)
    throw new PlanLimitError(413, 'Input exceeds the live review budget. Shorten the copy or use fewer slides.');
}
