import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAppLocationUrl, parseAppLocation } from './appLocation';
import { buildFlowSyncDemoReport } from '../data/demos';

test('parseAppLocation defaults to home and preserves saved report links', () => {
  assert.deepEqual(parseAppLocation(''), { view: 'home', auditId: null, autostart: false });
  assert.deepEqual(parseAppLocation('?audit='), { view: 'home', auditId: null, autostart: false });
  assert.deepEqual(parseAppLocation('?view=intake'), { view: 'intake', auditId: null, autostart: false });
  assert.deepEqual(parseAppLocation('?view=vault'), { view: 'vault', auditId: null, autostart: false });
  assert.deepEqual(parseAppLocation('?audit=saved-123'), {
    view: 'theatre',
    auditId: 'saved-123',
    autostart: false,
  });
  assert.deepEqual(parseAppLocation('?audit=saved-123&view=surgery'), {
    view: 'surgery',
    auditId: 'saved-123',
    autostart: false,
  });
  assert.deepEqual(parseAppLocation('?audit=saved-123&view=objections'), {
    view: 'objections',
    auditId: 'saved-123',
    autostart: false,
  });
  assert.deepEqual(parseAppLocation('?autostart=1'), {
    view: 'theatre',
    auditId: null,
    autostart: true,
  });
});

test('buildAppLocationUrl clears query params when returning home and keeps saved report URLs', () => {
  assert.equal(
    buildAppLocationUrl('http://localhost:3000/?audit=demo-flowsync-v1&view=surgery', 'home'),
    'http://localhost:3000/'
  );
  assert.equal(
    buildAppLocationUrl('http://localhost:3000/', 'intake'),
    'http://localhost:3000/?view=intake'
  );
  assert.equal(
    buildAppLocationUrl('http://localhost:3000/', 'theatre', 'demo-flowsync-v1'),
    'http://localhost:3000/?audit=demo-flowsync-v1'
  );
  assert.equal(
    buildAppLocationUrl('http://localhost:3000/', 'surgery', 'demo-flowsync-v1'),
    'http://localhost:3000/?audit=demo-flowsync-v1&view=surgery'
  );
  assert.equal(
    buildAppLocationUrl('http://localhost:3000/', 'theatre', null),
    null
  );
});

test('FlowSync sample first finding provides original headline and suggested rewrite', () => {
  const sample = buildFlowSyncDemoReport({ skipImages: true });
  const firstFinding = sample.pins[0];
  assert.equal(firstFinding.id, 'PIN-01');
  assert.equal(firstFinding.slideIndex, 0);
  assert.equal(
    firstFinding.quotedWeakText,
    'Reimagining Intelligent Workflow Synergy for Modern Teams'
  );
  assert.equal(
    firstFinding.surgicalFix.replace(/^["“]|["”]$/g, ''),
    'Sync Salesforce, HubSpot, and Billing in 15 Minutes—Zero RevOps Engineering.'
  );
});
