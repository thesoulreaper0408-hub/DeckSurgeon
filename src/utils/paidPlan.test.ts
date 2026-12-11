import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createDeckSurgeonApp } from '../../server.ts';
import { DurableQuotaStore } from './quotaStore.ts';
import { signGrant, readGrant, checkInput, type PaidGrant } from './paidPlan.ts';

const now = Date.now();
const paid: PaidGrant = { account: 'customer_1', plan: 'monthly', start: now - 60_000, end: now + 86400_000 };
const secret = randomBytes(32).toString('hex');

test('signed paid periods reject tampering, early use, expiration, oversized periods and wrong keys', () => {
  const token = signGrant(paid, secret);
  assert.deepEqual(readGrant(token, secret, paid.start), paid);
  assert.equal(readGrant(token + 'x', secret), null);
  assert.equal(readGrant(token, secret, paid.end), null);
  assert.equal(readGrant(token, secret, paid.start - 1), null);
  assert.equal(readGrant(token, 'x'.repeat(32)), null);
  assert.throws(() => signGrant({ ...paid, end: paid.start + 33 * 86400_000 }, secret));
  assert.throws(() => checkInput('reroll', 16_000, '', {}));
  assert.throws(() => checkInput('audit', undefined, '', {}));
});

test('SQLite shares starts and retry reservations across workers and restarts; renewals are isolated', async () => {
  const dir = mkdtempSync(join(tmpdir(),'ds-paid-'));
  const ledger = join(dir,'ledger.sqlite');
  const a = new DurableQuotaStore(ledger), b = new DurableQuotaStore(ledger);
  try {
    const states = await Promise.all(Array.from({ length: 24 }, (_, i) =>
      (i % 2 ? a : b).reservePaidAttempt(paid, 'audit', 'op_' + i, 1)));
    assert.equal(states.filter(s => s === 'ok').length, 20);
    assert.equal(await b.reservePaidAttempt(paid, 'audit', 'op_0', 1), 'duplicate');
    assert.equal(await b.reservePaidAttempt(paid, 'audit', 'op_0', 2), 'ok');
    assert.equal(await a.reservePaidAttempt(paid, 'audit', 'op_0', 2), 'duplicate');
    assert.equal(await b.reservePaidAttempt(paid, 'reroll', 'r0', 1), 'ok');
    a.close(); b.close();
    assert.equal(await a.paidUsage(paid,'audit'), 20);
    assert.equal(await a.paidUsage({ ...paid, account: 'customer_2' },'audit'), 0);
    const renewed = { ...paid, start: paid.end, end: paid.end + 86400_000 };
    assert.equal(await a.paidUsage(renewed,'audit'), 0);
    assert.equal(await a.reservePaidAttempt(renewed,'audit','future',1), 'expired');
    await a.recordPaidUsage(paid,'reroll','r0',1,1,2_000_000);
    assert.equal(await a.reservePaidAttempt(paid,'reroll','r1',1), 'budget');
  } finally { a.close(); b.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('HTTP checks both paid endpoints before billing, including new cookies and validation retries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-paid-http-'));
  const prev = { ...process.env };
  const fetchLocal = globalThis.fetch;
  process.env.DECKSURGEON_PLAN_SECRET = secret;
  process.env.GEMINI_API_KEY = 'local-verification-only';
  delete process.env.DECKSURGEON_ALLOW_FREE_LIVE;
  let calls = 0, counted = 100;
  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('http://127.0.0.1:')) return fetchLocal(input, init);
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    if (url.includes(':countTokens')) return Response.json({ totalTokens: counted });
    assert.ok(url.includes(':generateContent'));
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.ok([2048,16384].includes(body.generationConfig.maxOutputTokens));
    return Response.json({ candidates: [{ content: { parts: [{text: '{}'}] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 2, thoughtsTokenCount: 4, totalTokenCount: 106 } });
  };
  const { app, quotaStore } = await createDeckSurgeonApp({ quotaLedgerPath: join(dir,'meter.sqlite'), serveFrontend: 'none' });
  const server = app.listen(0,'127.0.0.1');
  try {
    await once(server,'listening');
    const address = server.address() as {port: number};
    const url = 'http://127.0.0.1:' + address.port;
    const post = (endpoint: string, body: object, token = '') => fetchLocal(url + endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(token ? {authorization:'Bearer ' + token} : {}) },
      body: JSON.stringify(body),
    });
    const pass = signGrant(paid, secret);
    const audit = { operationId: 'sample_op_000', assetTitle: 'Test slide', assetType: 'raw_copy', targetIcp: 'Startup founders',
      primaryGoal:'book_demos', analysisDepth:'standard', slides:[{label:'Hero',extractedText:'We help compare all sales cycle reports across teams.'}] };
    const rewrite = { originalCopy: 'First version', customDirection: 'Be concrete' };
    assert.equal((await post('/api/audit',audit)).status,402);
    assert.equal((await post('/api/reroll',rewrite)).status,402);
    assert.equal((await post('/api/unlock-pro',{code:pass})).status,200);
    assert.equal((await post('/api/unlock-pro',{code:pass+'x'})).status,401);
    counted = 90_000;
    assert.equal((await post('/api/audit',audit,pass)).status,413);
    assert.equal(await quotaStore.paidUsage(paid,'audit'),0);
    counted = 100;
    assert.equal((await post('/api/audit',{...audit,operationId:'sample_op_001'},pass)).status,502);
    assert.equal(calls,2);
    assert.equal(await quotaStore.paidUsage(paid,'audit'),1);
    assert.equal((await post('/api/reroll',rewrite,pass)).status,502);
    assert.equal(calls,4);
    for (let i=1;i<20;i++) {
      await quotaStore.reservePaidAttempt(paid,'audit','used'+i,1);
      await quotaStore.reservePaidAttempt(paid,'reroll','used'+i,1);
    }
    // No cookies or saved browser identity are carried between these requests.
    assert.equal((await post('/api/audit',{...audit,operationId:'another_operation'},pass)).status,402);
    assert.equal((await post('/api/reroll',rewrite,pass)).status,402);
    assert.equal(calls,4);
    const status = await fetchLocal(url+'/api/gate-status',{headers:{authorization:'Bearer '+pass}});
    assert.equal((await status.json()).freeTeardownsUsed,20);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve()));
    globalThis.fetch = fetchLocal; quotaStore.close(); rmSync(dir,{recursive:true,force:true});
    for (const k of ['DECKSURGEON_PLAN_SECRET','GEMINI_API_KEY','DECKSURGEON_ALLOW_FREE_LIVE']) {
      if (prev[k] === undefined) delete process.env[k]; else process.env[k]=prev[k];
    }
  }
});
