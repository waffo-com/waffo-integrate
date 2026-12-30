#!/usr/bin/env node

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const contract = require('../bin/waffo-verify.js');

const VERIFY = path.resolve(__dirname, '..', 'bin', 'waffo-verify.js');
const HOOK = path.resolve(__dirname, '..', 'bin', 'waffo-claude-hook.js');
const roots = [];
// 严格比对生效后，fixture 必须携带「本次实际执行的 skill 版本」；写死版本号会在每次发版后失效。
const SKILL_VERSION = contract.readSkillVersion();
assert.ok(SKILL_VERSION, 'readSkillVersion() must resolve the running skill version from package.json');
const IDENTIFIER_VALUES = {
  paymentRequestId: 'payreq-20260803-0001',
  acquiringOrderId: 'acq-20260803-0001',
  refundRequestId: 'refund-20260803-0001',
  originSubscriptionRequest: 'subreq-20260803-origin',
  subscriptionRequest: 'subreq-20260803-new',
  subscriptionId: 'sub-20260803-0001',
  merchantId: 'merchant-20260803-0001',
};

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'waffo-verify-test-'));
  roots.push(root);
  return root;
}

function write(root, relative, content) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function runVerify(root, ...args) {
  return spawnSync(process.execPath, [VERIFY, root, ...args], { encoding: 'utf8' });
}

function decisions(features) {
  return contract.deriveRequiredDecisionIds(features).map((id) => ({
    id,
    status: 'CONFIRMED_BY_HUMAN',
    value: `confirmed-${id}`,
    evidence: { source: 'user_message', quote: `developer-confirmed-${id}` },
  }));
}

function identifiers(fields) {
  return Object.fromEntries(fields.map((field) => [field, IDENTIFIER_VALUES[field]]));
}

function manifest(features) {
  const runId = 'run-20260803';
  const evidenceId = 'evidence-current-run';
  const requiredTests = contract.deriveRequiredTestIds(features);
  return {
    schemaVersion: 1,
    skillVersion: SKILL_VERSION,
    features,
    decisions: decisions(features),
    currentRunId: runId,
    evidence: [{ id: evidenceId, runId, kind: 'test_log', summary: 'current fixture execution', capturedAt: '2026-08-03T10:00:00Z' }],
    phases: {
      A: { status: 'PASS', evidenceIds: [evidenceId] },
      B1: { status: 'PASS', evidenceIds: [evidenceId] },
      B2: { status: 'PASS', evidenceIds: [evidenceId] },
      C1: features.includes('refund') ? { status: 'PASS', evidenceIds: [evidenceId] } : { status: 'N/A', reason: 'refund not integrated' },
      C2: features.some((feature) => ['subscription', 'subscriptionChange'].includes(feature))
        ? { status: 'PASS', evidenceIds: [evidenceId] }
        : { status: 'N/A', reason: 'subscription not integrated' },
      D: { status: 'PASS', evidenceIds: [evidenceId] },
    },
    tests: requiredTests.map((id) => ({
      id,
      status: 'PASS',
      identifiers: identifiers(contract.TEST_IDENTIFIER_REQUIREMENTS[id] || []),
      evidenceIds: [evidenceId],
    })),
    payMethodInquiry: { status: 'PASS', evidenceIds: [evidenceId], activeMethods: [{ id: 'CARD' }] },
    payMethodCoverage: [{
      methodId: 'CARD',
      status: 'PASS',
      identifiers: identifiers(contract.PAY_METHOD_REQUIRED_IDENTIFIERS),
      evidenceIds: [evidenceId],
    }],
    qualityFindings: contract.REQUIRED_QUALITY_CHECKS.map((id) => ({ id, riskLevel: 'PASS', evidenceIds: [evidenceId] })),
    blockers: [],
    mustFix: [],
    outcome: 'FULL',
  };
}

function advisoryManifest(features) {
  return { schemaVersion: 1, skillVersion: SKILL_VERSION, features, decisions: decisions(features) };
}

// schemaVersion 2 fixture。键名刻意写死、不从 waffo-verify 导入——这样重命名或新增必填
// 字段会让测试当场失败，而不是跟着实现一起改口径。
function reportBlock() {
  const q = (status, detail) => ({ status, detail });
  return {
    project: 'demo-shop',
    date: '2026-08-24',
    sdkVersion: '@waffo/waffo-node 2.0.0',
    environment: 'Sandbox',
    mid: '1300000481',
    coverageBasis: 'minimum test set',
    features: 'Order Payment, Webhook',
    integrationConfiguration: {
      userTerminal: 'WEB',
      checkoutSelection: 'Waffo hosted checkout',
      currencyMode: 'single-currency: USD',
      subscriptionMode: 'N/A',
      subscriptionRetryPolicy: 'N/A',
      subscriptionEvents: 'N/A',
    },
    projectSurface: {
      orderEndpoints: 'POST /api/orders',
      refundEndpoints: 'N/A',
      subscriptionEndpoints: 'N/A',
      configEndpoints: 'GET /api/config/pay-methods',
      webhookEndpoint: 'POST /api/webhooks/waffo (raw body, SDK signature verification)',
      webhookBusinessLogic: 'fulfil once per paymentRequestId',
      persistence: 'orders.payment_request_id / orders.acquiring_order_id',
      credentials: 'env vars, sanitized',
      appTerminal: 'N/A',
    },
    webhookDelivery: [
      { status: 'PROJECT_SIDE_VERIFIED', detail: 'replayed the same notification twice, business ran once', nextStep: '-' },
    ],
    apisExercised: [
      { capability: 'Payment create', operation: '`order().create()`', evidence: 'payreq-20260803-0001' },
      { capability: 'Config', operation: '`payMethodConfig().inquiry()`', evidence: 'MID 1300000481, 1 active method' },
    ],
    parameterCheck: {
      orderDescription: 'Demo Credit Pack',
      goodsName: 'from products.name',
      goodsUrlOrAppName: 'goodsUrl provided',
      noAppCase: 'goodsUrl provided, appName not invented',
      goodsUrl: 'product detail page, not an image URL',
      appName: 'N/A - not an App merchant',
      userEmail: 'valid format, no test literal',
      userTerminal: 'WEB, matches actual terminal',
      timeFields: 'ISO 8601 UTC+0',
      nonCardFields: 'N/A - card only in this run',
    },
    dataIntegrity: {
      idempotencyKeyPersisted: 'order row written before the Waffo call',
      acquiringOrderIdStored: 'orders.acquiring_order_id',
      refundRequestIdPersisted: 'N/A - refund not integrated',
      subscriptionIdsStored: 'N/A - subscription not integrated',
      redirectUrls: 'success / failed / cancel all configured',
    },
    appTerminalAssessment: {
      hasApp: 'No',
      checkoutLoadingMode: 'N/A',
      userTerminalApp: 'N/A',
      deviceWalletMethods: 'N/A',
    },
    goLive: {
      q1: q('OK', 'connect/read 10s'),
      q2: q('OK', 'JVM default 30s'),
      q3: q('OK', 'deployed in SGP'),
      q4: q('N/A', 'WeChat Pay not contracted'),
      q5: q('OK', 'no iframe, full-page redirect'),
    },
    notes: 'Outbound calls ran through the local project instance; webhooks landed on the deployed staging service.',
    fixes: [{ testId: 'order-create-error', rootCause: 'local order stuck in CREATED', fixSummary: 'mark FAILED on terminal channel failure' }],
    remediation: ['Deploy the build containing the order-create-error fix before go-live.'],
  };
}

function manifestV2(features) {
  const base = manifest(features);
  base.schemaVersion = 2;
  base.report = reportBlock();
  base.tests = base.tests.map((t) => ({ ...t, details: `verified ${t.id} end to end` }));
  base.payMethodCoverage = base.payMethodCoverage.map((r) => ({ ...r, country: 'USA', type: 'CREDITCARD' }));
  base.qualityFindings = base.qualityFindings.map((q) => ({
    ...q,
    reviewAnchor: 'src/integration.js',
    finding: 'signature verified before business logic',
    recommendation: 'keep as is',
    evidence: 'src/integration.js:1',
  }));
  return base;
}

function saveManifest(root, data) {
  write(root, '.waffo/integration-manifest.json', JSON.stringify(data, null, 2));
}

function transcriptFor(data, root) {
  const text = data.decisions.map((decision) => decision.evidence.quote).join('\n');
  const transcript = path.join(root, 'claude-transcript.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
  return transcript;
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('valid Node report manifest passes', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({ paymentRequestId: crypto.randomUUID().replace(/-/g, "") });\nwaffo.webhook().onPayment(() => {});\n');
  saveManifest(root, manifest(['order']));
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('valid full-feature report with business identifiers passes', () => {
  const root = fixture();
  write(root, 'src/integration.js', [
    'waffo.order().create({});',
    'waffo.order().refund({});',
    'waffo.refund().inquiry({});',
    'waffo.subscription().create({});',
    'waffo.subscription().change({});',
    'waffo.webhook()',
    '  .onPayment(() => {})',
    '  .onRefund(() => {})',
    '  .onSubscriptionStatus(() => {})',
    '  .onSubscriptionPeriodChanged(() => {})',
    '  .onSubscriptionChange(() => {});',
  ].join('\n'));
  saveManifest(root, manifest(['order', 'refund', 'subscription', 'subscriptionChange']));
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('empty incomplete manifest is blocked', () => {
  const root = fixture();
  saveManifest(root, { features: [], decisions: [], phases: {}, outcome: 'INCOMPLETE' });
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /non-empty array|Formal reports require outcome/);
});

test('non-terminal phase is blocked', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  data.phases.A = { status: 'RUNNING' };
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /Phase "A" has non-terminal/);
});

test('stale evidence cannot support a current report', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  data.evidence[0].runId = 'older-run';
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /stale evidence/);
});

test('every active pay method requires a coverage row', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  data.payMethodCoverage = [];
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /Active pay method "CARD" is missing/);
});

test('MUST_FIX findings block a formal report', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  data.qualityFindings[0].riskLevel = 'MUST_FIX';
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /is MUST_FIX/);
});

test('handler names in comments and strings do not count as registration', () => {
  const root = fixture();
  write(root, 'src/integration.js', [
    'waffo.subscription().create({});',
    '// .onPayment(() => {}).onSubscriptionStatus(() => {}).onSubscriptionPeriodChanged(() => {})',
    'const fake = ".onPayment(.onSubscriptionStatus(.onSubscriptionPeriodChanged(";',
  ].join('\n'));
  saveManifest(root, advisoryManifest(['subscription']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 1);
  assert.match(result.stdout, /onSubscriptionPeriodChanged/);
});

test('valid Go registrations are accepted', () => {
  const root = fixture();
  write(root, 'waffo.go', [
    'package demo',
    'func integrate() {',
    '  client.Subscription().Create(nil)',
    '  client.Webhook().OnPayment(func() {}).OnSubscriptionStatus(func() {}).OnSubscriptionPeriodChanged(func() {})',
    '}',
  ].join('\n'));
  saveManifest(root, advisoryManifest(['subscription']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 0, result.stdout);
});

test('valid PHP arrow registrations are accepted', () => {
  const root = fixture();
  write(root, 'src/Webhook/WaffoWebhook.php', [
    '<?php',
    '$waffo->subscription()->create([]);',
    '$waffo->webhook()',
    '    ->onPayment(static function (array $event): void {})',
    '    ->onSubscriptionStatus(static function (array $event): void {})',
    '    ->onSubscriptionPeriodChanged(static function (array $event): void {})',
    '    ->handleWebhook($body, $signature);',
  ].join('\n'));
  saveManifest(root, advisoryManifest(['subscription']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 0, result.stdout);
});

test('empty decision register cannot bypass required questions', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = advisoryManifest(['order']);
  data.decisions = [];
  saveManifest(root, data);
  const result = runVerify(root);
  assert.strictEqual(result.status, 1);
  assert.match(result.stdout, /Required human decision/);
});

test('raw randomUUID request id is rejected', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({ paymentRequestId: crypto.randomUUID() });\nwaffo.webhook().onPayment(() => {});\n');
  saveManifest(root, advisoryManifest(['order']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 1);
  assert.match(result.stdout, /raw dashed UUID/);
});

test('raw Java UUID builder value is rejected', () => {
  const root = fixture();
  write(root, 'src/Integration.java', 'waffo.order().create(Order.builder().paymentRequestId(UUID.randomUUID().toString()).build());\nwaffo.webhook().onPayment(notification -> {});\n');
  saveManifest(root, advisoryManifest(['order']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 1);
  assert.match(result.stdout, /raw dashed UUID/);
});

test('dash-stripped Go UUID is accepted', () => {
  const root = fixture();
  write(root, 'integration.go', 'package demo\nfunc integrate() { client.Order().Create(Order{PaymentRequestID: strings.ReplaceAll(uuid.New().String(), "-", "")}); client.Webhook().OnPayment(func() {}) }\n');
  saveManifest(root, advisoryManifest(['order']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 0, result.stdout);
});

test('Claude hook reads stdin and blocks an invalid report write', () => {
  const root = fixture();
  saveManifest(root, { features: [], decisions: [], phases: {}, outcome: 'INCOMPLETE' });
  const input = { tool_name: 'Write', cwd: root, transcript_path: path.join(root, 'missing.jsonl'), tool_input: { file_path: path.join(root, 'integration-report-20260803.md') } };
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /BLOCKED report write/);
});

test('Claude hook authenticates decision quotes from user messages', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  saveManifest(root, data);
  const input = { tool_name: 'Edit', cwd: root, transcript_path: transcriptFor(data, root), tool_input: { file_path: path.join(root, 'integration-report-20260803.md') } };
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
});

test('Claude hook fails closed when transcript_path is absent', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  saveManifest(root, data);
  const input = { tool_name: 'Write', cwd: root, tool_input: { file_path: path.join(root, 'integration-report-20260803.md') } };
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /did not provide transcript_path/);
});

test('Claude hook rejects fabricated human quotes', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  saveManifest(root, data);
  const transcript = path.join(root, 'claude-transcript.jsonl');
  fs.writeFileSync(transcript, JSON.stringify({ type: 'user', message: { role: 'user', content: 'Please integrate Waffo.' } }) + '\n');
  const input = { tool_name: 'Write', cwd: root, transcript_path: transcript, tool_input: { file_path: path.join(root, 'integration-report-20260803.md') } };
  const result = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /quote was not found/);
});

test('JS private-field reference does not hide a handler registration', () => {
  const root = fixture();
  write(root, 'src/webhook.js', [
    'class W {',
    '  #ready = true;',
    '  register(w) {',
    '    if (this.#ready) w.webhook().onSubscriptionPeriodChanged(() => {});',
    '    w.webhook().onPayment(() => {}).onSubscriptionStatus(() => {});',
    '    w.subscription().create({});',
    '  }',
    '}',
  ].join('\n'));
  saveManifest(root, advisoryManifest(['subscription']));
  const result = runVerify(root);
  assert.strictEqual(result.status, 0, result.stdout + result.stderr);
});

test('Python handlers are detected and # comment fakes are rejected', () => {
  const ok = fixture();
  write(ok, 'app.py', [
    'client.subscription().create({})',
    'client.webhook().on_payment(lambda n: None)',
    'client.webhook().on_subscription_status(lambda n: None)',
    'client.webhook().on_subscription_period_changed(lambda n: None)',
  ].join('\n'));
  saveManifest(ok, advisoryManifest(['subscription']));
  assert.strictEqual(runVerify(ok).status, 0, 'real python handlers should pass');

  const bad = fixture();
  write(bad, 'app.py', [
    'client.subscription().create({})',
    'client.webhook().on_payment(lambda n: None).on_subscription_status(lambda n: None)',
    '# client.webhook().on_subscription_period_changed(lambda n: None)',
  ].join('\n'));
  saveManifest(bad, advisoryManifest(['subscription']));
  const badResult = runVerify(bad);
  assert.strictEqual(badResult.status, 1);
  assert.match(badResult.stdout, /onSubscriptionPeriodChanged/);
});

test('Ruby and PHP backtick command strings do not count as handler registrations', () => {
  for (const extension of ['rb', 'php']) {
    const root = fixture();
    write(root, 'src/integration.js', [
      'client.subscription().create({});',
      'client.webhook().onPayment(() => {}).onSubscriptionStatus(() => {});',
    ].join('\n'));
    write(root, `script.${extension}`, 'fake = `printf .on_subscription_period_changed(`;');
    saveManifest(root, advisoryManifest(['subscription']));
    const result = runVerify(root);
    assert.strictEqual(result.status, 1, `${extension} backtick content must not pass\n${result.stdout}`);
    assert.match(result.stdout, /onSubscriptionPeriodChanged/);
  }
});

test('formal report requires concrete business identifiers for passing tests', () => {
  const missingRoot = fixture();
  write(missingRoot, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const missingData = manifest(['order']);
  delete missingData.tests.find((item) => item.id === 'order-create').identifiers;
  saveManifest(missingRoot, missingData);
  const missingResult = runVerify(missingRoot, '--gate', 'report');
  assert.strictEqual(missingResult.status, 2);
  assert.match(missingResult.stderr, /Test "order-create" must include an identifiers object/);

  const placeholderRoot = fixture();
  write(placeholderRoot, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const placeholderData = manifest(['order']);
  placeholderData.tests.find((item) => item.id === 'payment-success').identifiers.acquiringOrderId = '{acquiringOrderId}';
  saveManifest(placeholderRoot, placeholderData);
  const placeholderResult = runVerify(placeholderRoot, '--gate', 'report');
  assert.strictEqual(placeholderResult.status, 2);
  assert.match(placeholderResult.stderr, /identifiers\.acquiringOrderId must be a concrete string/);
});

test('subscription period-change evidence requires subscriptionRequest and subscriptionId', () => {
  const root = fixture();
  write(root, 'src/integration.js', [
    'waffo.subscription().create({});',
    'waffo.webhook().onPayment(() => {}).onSubscriptionStatus(() => {}).onSubscriptionPeriodChanged(() => {});',
  ].join('\n'));
  const data = manifest(['subscription']);
  const periodChanged = data.tests.find((item) => item.id === 'subscription-event-period-changed');
  delete periodChanged.identifiers.subscriptionId;
  periodChanged.identifiers.acquiringOrderId = IDENTIFIER_VALUES.acquiringOrderId;
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /Test "subscription-event-period-changed" identifiers\.subscriptionId/);
});

test('passing pay-method coverage requires paymentRequestId and acquiringOrderId', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({});\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  delete data.payMethodCoverage[0].identifiers.acquiringOrderId;
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /Pay method "CARD" identifiers\.acquiringOrderId/);
});

test('required test ids match acceptance-criteria vocabulary', () => {
  const orderIds = contract.deriveRequiredTestIds(['order']);
  assert.ok(orderIds.includes('order-create'), 'order should require order-create');
  assert.ok(orderIds.includes('order-create-error'), 'order should require order-create-error');
  assert.ok(!orderIds.includes('payment-create'), 'must not require the old payment-create id');
  assert.ok(!orderIds.includes('payment-webhook'), 'must not require the old payment-webhook id');
  assert.ok(contract.deriveRequiredTestIds(['subscription']).includes('subscription-renewal'), 'subscription should require subscription-renewal');
  const everyTestId = contract.deriveRequiredTestIds(['order', 'refund', 'subscription', 'subscriptionChange']);
  for (const id of everyTestId) {
    assert.ok(contract.TEST_IDENTIFIER_REQUIREMENTS[id]?.length, `${id} must declare required business identifiers`);
  }
});

const CONDITIONAL_SOURCE = [
  'waffo.order().inquiry({});',
  'waffo.order().cancel({});',
  'waffo.order().capture({});',
  'waffo.subscription().create({});',
  'waffo.subscription().update({});',
  'waffo.subscription().resume({});',
  'waffo.subscription().manage({});',
  'waffo.merchantConfig().inquiry({});',
  'waffo.wallet().inquiry({});',
  'waffo.webhook().onPayment(() => {});',
  'waffo.webhook().onSubscriptionStatus(() => {});',
  'waffo.webhook().onSubscriptionPeriodChanged(() => {});',
  'waffo.webhook().onSubscriptionUpdate(() => {});',
  'waffo.webhook().onSubscriptionCancellationSchedule(() => {});',
].join('\n');
const CONDITIONAL_FEATURES = ['orderInquiry', 'orderCancel', 'orderCapture', 'subscription', 'subscriptionUpdate', 'subscriptionResume', 'subscriptionManage', 'merchantConfig', 'wallet'];

test('resume and subscription events require separate evidence and handlers', () => {
  const root = fixture();
  write(root, 'src/integration.js', CONDITIONAL_SOURCE);
  saveManifest(root, manifest(CONDITIONAL_FEATURES.filter(f => f !== 'subscriptionResume')));
  assert.match(runVerify(root, '--gate', 'report').stderr, /Code uses "subscriptionResume"/);
  for (const id of ['subscription-resume', 'subscription-event-update', 'subscription-event-cancellation-schedule']) {
    const data = manifest(CONDITIONAL_FEATURES);
    delete data.tests.find(row => row.id === id).identifiers.subscriptionId;
    saveManifest(root, data);
    assert.ok(runVerify(root, '--gate', 'report').stderr.includes('Test "' + id + '" identifiers.subscriptionId'));
    data.tests = data.tests.filter(row => row.id !== id);
    saveManifest(root, data);
    assert.ok(runVerify(root, '--gate', 'report').stderr.includes('Required test "' + id + '" is missing'));
  }
  saveManifest(root, manifestV2(CONDITIONAL_FEATURES));
  const report = runVerify(root, '--emit', 'report');
  assert.strictEqual(report.status, 0, report.stderr);
  const events = report.stdout.split('## Subscription Event Coverage')[1];
  assert.match(events, /subscription-event-update \| SUBSCRIPTION_UPDATE_NOTIFICATION/);
  assert.match(events, /subscription-event-cancellation-schedule \| SUBSCRIPTION_CANCELLATION_SCHEDULE_NOTIFICATION/);
  for (const handler of ['onSubscriptionUpdate', 'onSubscriptionCancellationSchedule']) {
    write(root, 'src/integration.js', CONDITIONAL_SOURCE.replace(handler, 'unregistered'));
    assert.ok(runVerify(root, '--gate', 'report').stderr.includes('Required handler "' + handler + '"'));
  }
});

test('exact event registrations count only for the matching subscription event', () => {
  const root = fixture();
  saveManifest(root, manifest(CONDITIONAL_FEATURES));
  for (const call of [
    "w.onEvent('SUBSCRIPTION_UPDATE_NOTIFICATION', callback)",
    'w.OnEvent(core.EventSubscriptionUpdate, handler)',
    'w->onEvent(WebhookEventType::SubscriptionUpdate, $handler)',
    'w.on_event(WebhookEventType.SUBSCRIPTION_UPDATE_NOTIFICATION.value, handler)',
    'w.onEvent(KnownWebhookEventType.SUBSCRIPTION_UPDATE_NOTIFICATION, cb)',
    'w.onEvent(WebhookEventType.SUBSCRIPTION_UPDATE_NOTIFICATION, cb)',
  ]) {
    write(root, 'src/integration.js', CONDITIONAL_SOURCE
      .replace('waffo.webhook().onSubscriptionUpdate(() => {})', call)
      .replace('onSubscriptionCancellationSchedule(() => {})', 'onEvent("SUBSCRIPTION_CANCELLATION_SCHEDULE_NOTIFICATION", cb)'));
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 0, result.stderr);
  }
  for (const fake of [
    '// w.onEvent("SUBSCRIPTION_UPDATE_NOTIFICATION", cb)',
    "'w.onEvent(\"SUBSCRIPTION_UPDATE_NOTIFICATION\", cb)'",
    'w.onEvent("SUBSCRIPTION_UPDATE_NOTIFICATION_X", cb)',
    'w.onEvent("SUBSCRIPTION_UPDATE_NOTIFICATION", null)',
    'w.onEvent("SUBSCRIPTION_CANCELLATION_SCHEDULE_NOTIFICATION", cb)',
    'w.onSubscriptionUpdate(null)',
  ]) {
    write(root, 'src/integration.js', CONDITIONAL_SOURCE.replace('waffo.webhook().onSubscriptionUpdate(() => {})', fake));
    assert.match(runVerify(root, '--gate', 'report').stderr, /Required handler "onSubscriptionUpdate"/, fake);
  }
});

test('business methods are not SDK event registrations', () => {
  const root = fixture();
  const base = 'w.webhook().onPayment(pay).onSubscriptionStatus(status).onSubscriptionPeriodChanged(period);\n';
  for (const method of ['onSubscriptionUpdate', 'onSubscriptionCancellationSchedule']) {
    const business = 'const billing = { ' + method + '(sub) { this.last = sub } }; billing.' + method + '(sub);';
    write(root, 'src/integration.js', base + business);
    saveManifest(root, manifest(['subscription']));
    assert.strictEqual(runVerify(root, '--gate', 'report').status, 0, method);

    const without = CONDITIONAL_SOURCE.replace('waffo.webhook().' + method + '(() => {});', '');
    saveManifest(root, manifest(CONDITIONAL_FEATURES));
    for (const invalid of [business, 'let billing = w.webhook(); billing = other; billing.' + method + '(sub);']) {
      write(root, 'src/integration.js', without + invalid);
      assert.ok(runVerify(root, '--gate', 'report').stderr.includes('Required handler "' + method + '"'), invalid);
    }
    for (const handler of [
      'w.webhook().onPayment((v) => save(v)).' + method + '(cb);',
      'const h = w.webhook(); h.' + method + '(cb);',
      'const h = await w.webhook(); h.' + method + '(cb);',
      'WebhookHandler h = factory.create(); h.' + method + '(cb);',
      'Service(WebhookHandler handler) { this.handler = handler; } this.handler.' + method + '(cb);',
      'private WebhookHandler $handler; $this->handler->' + method + '($cb);',
      'function register(h: WebhookHandler) { h.' + method + '(cb); }',
    ]) {
      write(root, 'src/integration.js', without + handler);
      const result = runVerify(root, '--gate', 'report');
      assert.strictEqual(result.status, 0, result.stderr);
    }
  }
});

test('numbered merchant identifiers may start with pending or none', () => {
  const root = fixture();
  write(root, 'src/integration.js', CONDITIONAL_SOURCE);
  const data = manifestV2(CONDITIONAL_FEATURES);
  data.tests.find(row => row.id === 'subscription-resume').identifiers = { subscriptionRequest: 'pending_order_1001', subscriptionId: 'none-001' };
  data.tests.find(row => row.id === 'subscription-event-update').identifiers = { subscriptionRequest: 'pending-20261230-0001', subscriptionId: 'none-2026-01' };
  data.tests.find(row => row.id === 'subscription-event-cancellation-schedule').identifiers.subscriptionRequest = 'pending_7f3a9c';
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('regional identifier prefixes are not placeholders', () => {
  const root = fixture();
  write(root, 'src/integration.js', CONDITIONAL_SOURCE);
  const data = manifestV2(CONDITIONAL_FEATURES);
  data.tests.find(row => row.id === 'subscription-resume').identifiers = { subscriptionRequest: 'NA.2026-0001', subscriptionId: 'NA:123' };
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('subscription receipts reject decorated placeholders in both identifiers', () => {
  const root = fixture();
  write(root, 'src/integration.js', CONDITIONAL_SOURCE);
  for (const [id, request, subscription] of [
    ['subscription-resume', '{{subscriptionRequest}}', 'undefined'],
    ['subscription-resume', 'N/A (later)', 'pending'],
    ['subscription-event-update', 'FIXME', 'placeholder text'],
    ['subscription-event-update', 'TODO later', 'placeholder'],
    ['subscription-event-update', 'TODO-1', 'pending_x'],
    ['subscription-event-update', '待补充', 'TBD-123'],
    ['subscription-event-cancellation-schedule', 'TBD.', '<id> extra'],
  ]) {
    const data = manifestV2(CONDITIONAL_FEATURES);
    data.tests.find(row => row.id === id).identifiers = { subscriptionRequest: request, subscriptionId: subscription };
    saveManifest(root, data);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 2);
    for (const key of ['subscriptionRequest', 'subscriptionId']) {
      assert.ok(result.stderr.includes('Test "' + id + '" identifiers.' + key));
    }
  }
});

test('a price notification handler also requires price update evidence', () => {
  const root = fixture();
  saveManifest(root, manifest(['subscription']));
  write(root, 'src/integration.py',
    'w.webhook().on_payment(pay).on_subscription_status(status).on_subscription_period_changed(period).on_subscription_update(update)');
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /Code uses "subscriptionUpdate"/);
});

test('generated cancellation request models require schedule evidence unless cleared', () => {
  const root = fixture();
  saveManifest(root, manifest(['subscription']));
  const base = 'w.webhook().onPayment(pay).onSubscriptionStatus(status).onSubscriptionPeriodChanged(period);\n';
  for (const call of [
    "$p = new SubscriptionCancelRequest(['scheduledCancelAt' => $time]); $w->subscription()->cancel($p);",
    "$p = new \\Waffo\\Model\\Generated\\SubscriptionCancelRequest(['scheduledCancelAt' => $time]); $w->subscription()->cancel($p);",
    "$p = SubscriptionCancelRequest::fromArray(['scheduledCancelAt' => $time]); $w->subscription()->cancel($p);",
    'p = SubscriptionCancelRequest(subscription_id=id, scheduled_cancel_at=at)\nw.subscription().cancel(p)',
  ]) {
    write(root, 'src/integration.js', base + call);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 2, call);
    assert.match(result.stderr, /Code uses "subscriptionSchedule"/);
  }
  for (const call of [
    "$p = new SubscriptionCancelRequest(['scheduledCancelAt' => null]); $w->subscription()->cancel($p);",
    'p = SubscriptionCancelRequest(scheduled_cancel_at=at)\np.scheduled_cancel_at = None\nw.subscription().cancel(p)',
  ]) {
    write(root, 'src/integration.js', base + call);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 0, result.stderr);
  }
});

test('PHP event registrations accept SDK class paths and callable names only at call sites', () => {
  const root = fixture();
  saveManifest(root, manifest(CONDITIONAL_FEATURES));
  const base = CONDITIONAL_SOURCE.replace('waffo.webhook().onSubscriptionUpdate(() => {})', '');
  write(root, 'src/integration.js', base);
  for (const call of [
    "$h->onEvent(\\Waffo\\Webhook\\WebhookEventType::SubscriptionUpdate, $cb);",
    "$h->onEvent('SUBSCRIPTION_UPDATE_NOTIFICATION', 'handleUpdate');",
    "$h->onSubscriptionUpdate('Billing::handleUpdate');",
  ]) {
    write(root, 'src/callback.php', '<?php $h = $w->webhook(); ' + call);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 0, result.stderr);
  }
  for (const call of [
    "$h->onEvent('SUBSCRIPTION_UPDATE_NOTIFICATION', '');",
    "$h->onSubscriptionUpdate('not a callable');",
    "// $h->onSubscriptionUpdate('handleUpdate');",
    "echo \"$h->onSubscriptionUpdate('handleUpdate')\";",
  ]) {
    write(root, 'src/callback.php', '<?php $h = $w->webhook(); ' + call);
    assert.match(runVerify(root, '--gate', 'report').stderr, /Required handler "onSubscriptionUpdate"/);
  }
  write(root, 'src/callback.php', '');
  write(root, 'src/integration.js', base + "w.webhook().onSubscriptionUpdate('handleUpdate');");
  assert.match(runVerify(root, '--gate', 'report').stderr, /Required handler "onSubscriptionUpdate"/);
});

test('subscription resources and handler assignments respect local bindings', () => {
  const root = fixture();
  const base = 'w.webhook().onPayment(pay).onSubscriptionStatus(status).onSubscriptionPeriodChanged(period);\n';
  saveManifest(root, manifest(['subscription']));
  for (const action of [
    'this.subs = w.subscription(); subs.cancel({scheduledCancelAt:t});',
    'subs = w.subscription(); this.subs.cancel({scheduledCancelAt:t});',
    'const sub = w.subscription(); const run = ()=>sub.cancel({scheduledCancelAt:t});',
    's.subs = w.Subscription(); s.subs.Cancel(ctx, &subscription.CancelSubscriptionParams{ScheduledCancelAt: t}, nil)',
  ]) {
    write(root, 'src/integration.js', base + action);
    assert.match(runVerify(root, '--gate', 'report').stderr, /Code uses "subscriptionSchedule"/, action);
  }
  write(root, 'src/integration.js', base + 'this.subs = w.subscription(); other.subs.cancel({scheduledCancelAt:t});');
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
  const unrelated = 'function a(h: WebhookHandler) {} const h = billing; h.onSubscriptionUpdate(sub);';
  write(root, 'src/integration.js', base + unrelated);
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
  saveManifest(root, manifest(CONDITIONAL_FEATURES));
  write(root, 'src/integration.js', CONDITIONAL_SOURCE.replace('waffo.webhook().onSubscriptionUpdate(() => {})', ''));
  write(root, 'src/events.py', 'handler = w.webhook()\nf(handler=other)\nhandler.on_subscription_update(cb)');
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('dedicated webhook helpers accept factory results, declared handlers and safe access', () => {
  const root = fixture();
  saveManifest(root, manifest(['subscription', 'subscriptionSchedule']));
  write(root, 'src/base.js', 'w.webhook().onPayment(pay).onSubscriptionStatus(status).onSubscriptionPeriodChanged(period);');
  for (const [file, source] of [
    ['events.js', 'const h = getWaffo().webhook(); h.onSubscriptionCancellationSchedule(cb);'],
    ['events.ts', 'const h = client.webhook(); h?.onSubscriptionCancellationSchedule(cb);'],
    ['events.php', '<?php $h = app(Waffo::class)->webhook(); $h->onSubscriptionCancellationSchedule($cb);'],
    ['events.py', 'def reg(handler: Optional["WebhookHandler"]):\n    if handler: handler.on_subscription_cancellation_schedule(cb)'],
    ['events.py', 'def reg(handler: Optional[WebhookHandler]):\n    if handler: handler.on_subscription_cancellation_schedule(cb)'],
    ['events.py', 'def reg(handler: "WebhookHandler"):\n    handler.on_subscription_cancellation_schedule(cb)'],
    ['Events.kt', 'val h = w.webhook(); f(h = h); h.onSubscriptionCancellationSchedule(cb)'],
  ]) {
    write(root, 'src/' + file, source);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 0, source + result.stderr);
    write(root, 'src/' + file, '');
  }
  for (const [file, source] of [
    ['events.js', 'const h = getWaffo(); other.webhook(); h?.onSubscriptionCancellationSchedule(cb);'],
    ['events.py', 'label = "handler: WebhookHandler"\nhandler.on_subscription_cancellation_schedule(cb)'],
  ]) {
    write(root, 'src/' + file, source);
    assert.match(runVerify(root, '--gate', 'report').stderr, /Required handler "onSubscriptionCancellationSchedule"/);
    write(root, 'src/' + file, '');
  }
});

test('PHP nullsafe calls and Python typed aliases keep the schedule gate', () => {
  const root = fixture();
  saveManifest(root, manifest(['subscription']));
  write(root, 'src/base.js', 'w.webhook().onPayment(pay).onSubscriptionStatus(status).onSubscriptionPeriodChanged(period);');
  const php = "<?php $p = new SubscriptionCancelRequest(['subscriptionId'=>$id, 'scheduledCancelAt'=>$at]); ";
  const py = 'p = SubscriptionCancelRequest(subscription_id=s, merchant_id=m, requested_at=t, scheduled_cancel_at=at)\n';
  for (const [file, code] of [
    ['merchant.php', php + '$w->subscription()?->cancel($p);'],
    ['merchant.php', php + '$sub = $w?->subscription(); $sub?->cancel($p);'],
    ['merchant.py', py + 'w.subscription().cancel(options=self.opts, params=p)'],
    ['merchant.php', php + '$w->subscription()->cancel(options: $this->options, params: $p);'],
    ['merchant.py', py + 'w.subscription().cancel(options=options, params=p)'],
    ['merchant.py', py + 'w.subscription().cancel(params=p, options=options)'],
    ['merchant.php', php + '$w->subscription()->cancel(params: $p);'],
    ['merchant.py', py + 'sub: Optional[SubscriptionResource] = getWaffo().subscription()\nsub.cancel(p)'],
    ['merchant.py', py + 'sub: SubscriptionResource = w.subscription()\nsub.cancel(p)'],
    ['merchant.py', py + 'self.client.subs = w.subscription()\nself.client.subs.cancel(p)'],
    ['merchant.py', py + 'w.subscription() \\\n    .cancel(p)'],
  ]) {
    write(root, 'src/' + file, code);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 2, code);
    assert.match(result.stderr, /Code uses "subscriptionSchedule"/, code);
    write(root, 'src/' + file, '');
  }
  write(root, 'src/merchant.php', php.replace('=>$at', '=>null') + '$w->subscription()?->cancel($p);');
  write(root, 'src/merchant.py', py + 'sub: SubscriptionResource = w.subscription()\nother.cancel(p)');
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
  write(root, 'src/merchant.py', py.replace('=at', '=None') + 'w.subscription().cancel(params=p)');
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
  write(root, 'src/merchant.py', py + 'now = {"subscriptionId": s}\nw.subscription().cancel(options=opts(a, params=p), params=now)');
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
  saveManifest(root, manifest(['subscription', 'subscriptionSchedule']));
  write(root, 'src/merchant.php', "<?php $h = $w->webhook(); $h->onSubscriptionCancellationSchedule('\\\\App\\\\Billing::handleSchedule');");
  const handled = runVerify(root, '--gate', 'report');
  assert.strictEqual(handled.status, 0, handled.stderr);
});

test('scheduled cancellation cannot silently use immediate-only evidence', () => {
  const root = fixture();
  saveManifest(root, manifest(['subscription']));
  const base = 'w.webhook().onPayment(pay).onSubscriptionStatus(status).onSubscriptionPeriodChanged(period);\n';
  for (const call of [
    'w.webhook().onSubscriptionCancellationSchedule(process);',
    'const p = { scheduledCancelAt: at }; w.subscription().cancel(p, options);',
    'params := &subscription.CancelSubscriptionParams{ScheduledCancelAt: at}; w.Subscription().Cancel(ctx, params, nil)',
    'p = CancelSubscriptionParams(scheduled_cancel_at=at)\nw.subscription().cancel(p)',
    'CancelSubscriptionParams p = CancelSubscriptionParams.builder().subscriptionId(id).scheduledCancelAt(at).build(); w.subscription().cancel(p);',
    'const sub = w.subscription(); sub.cancel({scheduledCancelAt});',
    'this.subs = w.subscription(); this.subs.cancel({scheduledCancelAt});',
    'w.subscription().cancel(scheduled_cancel_at=None if immediate else future)',
    "$s = $this->waffo->subscription(); $s->cancel(['scheduledCancelAt' => $at]);",
    'const p = {subscriptionId: id}; p.scheduledCancelAt = at; w.subscription().cancel(p);',
    'p = CancelSubscriptionParams(subscription_id=id)\np.scheduled_cancel_at = at\nw.subscription().cancel(p)',
    'p := &subscription.CancelSubscriptionParams{SubscriptionID: id}; p.ScheduledCancelAt = &at; w.Subscription().Cancel(ctx, p, nil)',
    'CancelSubscriptionParams p = new CancelSubscriptionParams(); p.setScheduledCancelAt(at); w.subscription().cancel(p);',
    'const s = w.subscription(); const p = {scheduledCancelAt: at}; s.cancel(p);',
    'w.onEvent("SUBSCRIPTION_CANCELLATION_SCHEDULE_NOTIFICATION", cb);',
    'w.subscription().cancel({subscriptionId: id, scheduledCancelAt: future});',
    'const p = { subscriptionId: id, scheduledCancelAt: future }; w.subscription().cancel(p);',
    'const p = { subscriptionId: ids[0], scheduledCancelAt: future }; w.subscription().cancel(p);',
    'const p: CancelParams = { metadata: { tag }, scheduledCancelAt: future }; w.subscription().cancel(p);',
    "$params = ['scheduledCancelAt' => $at]; $w->subscription()->cancel($params);",
    'p = {"scheduledCancelAt": future}\nw.subscription().cancel(p)',
    'w.subscription().cancel({subscriptionId: getId(req.user()), scheduledCancelAt: future});',
    'w.subscription().cancel({"subscriptionId": id, "scheduledCancelAt": future})',
    "$w->subscription()->cancel(['subscriptionId' => $id, 'scheduledCancelAt' => $future]);",
    'w.subscription().cancel(subscription_id=id, scheduled_cancel_at=future)',
    'w.Subscription().Cancel(ctx, &subscription.CancelSubscriptionParams{SubscriptionID: id, ScheduledCancelAt: future})',
    'w.subscription().cancel(CancelSubscriptionParams.builder().subscriptionId(id).scheduledCancelAt(future).build());',
  ]) {
    write(root, 'src/integration.js', base + call);
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 2, call);
    assert.match(result.stderr, /Code uses "subscriptionSchedule"/);
  }
  write(root, 'src/integration.js', base + 'w.subscription().cancel({ subscriptionId: id }) // scheduledCancelAt\n' +
    'w.subscription().cancel({ reason: "scheduledCancelAt" })\n' +
    'w.subscription().cancel({ subscriptionId: id, scheduledCancelAt: undefined })\n' +
    'w.subscription().cancel(CancelSubscriptionParams.builder().subscriptionId(id).scheduledCancelAt(null).build())\n' +
    'const p = { scheduledCancelAt: future }; const now = { subscriptionId: id }; w.subscription().cancel(now);\n' +
    'w.subscription().cancel(externalParams);\n' +
    'const cleared = {scheduledCancelAt: at}; cleared.scheduledCancelAt = null; w.subscription().cancel(cleared);\n' +
    'const direct = {subscriptionId:id}; other.scheduledCancelAt = at; w.subscription().cancel(direct); direct.scheduledCancelAt = at;\n' +
    'const java = new CancelSubscriptionParams(); java.setScheduledCancelAt(null); w.subscription().cancel(java);\n' +
    'const sub = w.subscription(); sub.cancel({ subscriptionId: id }); other.cancel({scheduledCancelAt});\n' +
    'const unused = {scheduledCancelAt: at}; w.subscription().cancel(now, unused);\n' +
    'w.Subscription().Cancel(ctx, &subscription.CancelSubscriptionParams{ScheduledCancelAt: nil}, nil);\n' +
    'w.subscription().cancel(CancelSubscriptionParams(scheduled_cancel_at=None))\n' +
    "$w->subscription()->cancel(['scheduledCancelAt' => null]);\n" +
    'console.log(result.scheduledCancelAt);\n' +
    'w.subscription().cancel(');
  const immediate = runVerify(root, '--gate', 'report');
  assert.strictEqual(immediate.status, 0, immediate.stderr);
});

test('schedule-only subscription requires its notification but not resume or price updates', () => {
  const root = fixture();
  write(root, 'src/checkout.py', [
    'client.webhook().on_payment(pay).on_subscription_status(status).on_subscription_period_changed(period)',
    'client.webhook().on_subscription_cancellation_schedule(schedule)',
  ].join('\n'));
  const data = manifest(['subscription', 'subscriptionSchedule']);
  assert.ok(data.tests.some(row => row.id === 'subscription-event-cancellation-schedule'));
  assert.ok(!data.tests.some(row => ['subscription-resume', 'subscription-event-update'].includes(row.id)));
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('cancel-only integration does not require a payment handler', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().cancel({});');
  saveManifest(root, manifest(['orderCancel']));
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
});

test('all declared conditional interfaces require real current-run tests', () => {
  const root = fixture();
  write(root, 'src/integration.js', CONDITIONAL_SOURCE);
  saveManifest(root, manifest(CONDITIONAL_FEATURES));
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
  const data = manifest(CONDITIONAL_FEATURES);
  data.tests = data.tests.filter((item) => item.id !== 'subscription-update');
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /subscription-update/);
});

test('packed installer preserves verification and rejects invalid evidence in each installed skill', () => {
  const root = fixture();
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  fs.mkdirSync(home);
  fs.mkdirSync(project);
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    npm_config_cache: path.join(root, 'npm-cache'),
    npm_config_offline: 'true',
  };
  const toolRoot = path.resolve(__dirname, '..');
  function npm(args, cwd) {
    const cli = process.env.npm_execpath;
    if (cli) return spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8' });
    return spawnSync('npm', args, { cwd, env, encoding: 'utf8', shell: process.platform === 'win32' });
  }
  const pack = npm(['pack', '--ignore-scripts', '--json', '--pack-destination', root], toolRoot);
  assert.strictEqual(pack.status, 0, pack.stderr || String(pack.error));
  const [{ filename }] = JSON.parse(pack.stdout);
  const installed = npm(['install', '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', path.join(root, filename)], project);
  assert.strictEqual(installed.status, 0, installed.stderr || String(installed.error));
  const entry = path.join(project, 'node_modules', '@waffo', 'waffo-integrate', 'bin', 'install.js');
  const setup = spawnSync(process.execPath, [entry, '--codex', '--claude', '--cursor'], { cwd: project, env, encoding: 'utf8' });
  assert.strictEqual(setup.status, 0, setup.stderr || String(setup.error));

  // Verify outside the package directory, so a checkout or node_modules cannot hide a missing file.
  const merchant = fixture();
  write(merchant, 'src/integration.js', CONDITIONAL_SOURCE);
  for (const [label, skill] of [
    ['Codex', path.join(home, '.agents', 'skills', 'waffo-integrate')],
    ['Claude Code', path.join(home, '.claude', 'skills', 'waffo-integrate')],
    ['Cursor', path.join(project, '.cursor', 'skills', 'waffo-integrate')],
  ]) {
    const verify = () => spawnSync(process.execPath, [path.join(skill, 'bin', 'waffo-verify.js'), merchant, '--gate', 'report'], {
      cwd: merchant, env, encoding: 'utf8',
    });
    const data = manifest(CONDITIONAL_FEATURES);
    saveManifest(merchant, data);
    const good = verify();
    assert.strictEqual(good.status, 0, label + ': ' + good.stderr);
    assert.ok(good.stdout.includes('skill ' + SKILL_VERSION), label + ' must report its installed version');

    saveManifest(merchant, { ...data, skillVersion: '0.0.0-test' });
    const wrongVersion = verify();
    assert.strictEqual(wrongVersion.status, 2, label + ': ' + wrongVersion.stderr);
    assert.match(wrongVersion.stderr, /does not match the running skill version/);

    saveManifest(merchant, { ...data, tests: data.tests.filter(item => item.id !== 'subscription-update') });
    const missing = verify();
    assert.strictEqual(missing.status, 2, label + ': ' + missing.stderr);
    assert.match(missing.stderr, /Required test "subscription-update" is missing/);
  }
});

test('a conditionally integrated interface cannot be omitted from the manifest', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.subscription().update({});\nwaffo.webhook().onPayment(() => {});\n');
  saveManifest(root, manifest(['order']));
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /Code uses "subscriptionUpdate"/);
});

test('conditional feature discovery covers Node, Java, Go, Python and PHP spellings', () => {
  for (const [name, source] of [
    ['integration.js', 'waffo.merchantConfig().inquiry({});'],
    ['Integration.java', 'waffo.merchantConfig().inquiry(request);'],
    ['integration.go', 'waffo.MerchantConfig().Inquiry(request)'],
    ['integration.py', 'waffo.merchant_config().inquiry(request)'],
    ['integration.php', '$waffo->merchantConfig()->inquiry($request);'],
  ]) {
    const root = fixture();
    write(root, 'src/' + name, source);
    saveManifest(root, manifest(['wallet']));
    const result = runVerify(root, '--gate', 'report');
    assert.strictEqual(result.status, 2);
    assert.match(result.stderr, /Code uses "merchantConfig"/, name);
  }
});

test('subscription update requires subscription scope and real identifiers', () => {
  const root = fixture();
  write(root, 'src/integration.js', CONDITIONAL_SOURCE);
  const data = manifest(CONDITIONAL_FEATURES);
  data.features = data.features.filter((feature) => feature !== 'subscription');
  saveManifest(root, data);
  assert.match(runVerify(root, '--gate', 'report').stderr, /subscriptionUpdate.*requires "subscription"/);
  const complete = manifest(CONDITIONAL_FEATURES);
  delete complete.tests.find((item) => item.id === 'wallet-inquiry').identifiers.merchantId;
  saveManifest(root, complete);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /wallet-inquiry.*identifiers\.merchantId/);
});

test('conditional interface text in comments and strings does not expand feature scope', () => {
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.webhook().onPayment(() => {});\n// waffo.subscription().update({});\nconst example = "waffo.wallet().inquiry({})";');
  saveManifest(root, manifest(['order']));
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
});

test('manifest skillVersion that does not match the running skill blocks the report', () => {
  // 集成方自报的版本号是不可信的。报告里的 Skill Version 决定了「这份报告是按哪套规则跑出来的」，
  // 声明值与实际执行的 skill 不一致时必须拦下，否则验收结论无法归因到具体版本。
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({ paymentRequestId: crypto.randomUUID().replace(/-/g, "") });\nwaffo.webhook().onPayment(() => {});\n');
  const data = manifest(['order']);
  data.skillVersion = '0.0.1-not-the-running-version';
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2, result.stdout);
  assert.match(result.stderr, /does not match the running skill version/);
  assert.ok(result.stderr.includes(SKILL_VERSION), 'the blocker must name the actual running version so it can be corrected');
});

test('validator output names the running skill version', () => {
  // 拦下不匹配之后还得让集成方知道「该填什么」，否则只能靠猜。
  const root = fixture();
  write(root, 'src/integration.js', 'waffo.order().create({ paymentRequestId: crypto.randomUUID().replace(/-/g, "") });\nwaffo.webhook().onPayment(() => {});\n');
  saveManifest(root, manifest(['order']));
  const gate = runVerify(root, '--gate', 'report');
  assert.strictEqual(gate.status, 0, gate.stderr);
  assert.ok(gate.stdout.includes(SKILL_VERSION), `gate pass message must state the running version, got: ${gate.stdout}`);
  const plain = runVerify(root);
  assert.ok(plain.stdout.includes(SKILL_VERSION), `scan header must state the running version, got: ${plain.stdout}`);
});

const ORDER_SOURCE = 'waffo.order().create({ paymentRequestId: crypto.randomUUID().replace(/-/g, "") });\nwaffo.webhook().onPayment(() => {});\n';

test('schemaVersion 1 manifests keep passing the gate unchanged', () => {
  // 双版共存的前提：存量商户不能因为我们加了 v2 就出不了报告。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifest(['order']);
  assert.strictEqual(data.schemaVersion, 1, 'baseline fixture must still be v1');
  saveManifest(root, data);
  assert.strictEqual(runVerify(root, '--gate', 'report').status, 0);
});

test('a complete schemaVersion 2 manifest passes the gate', () => {
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  saveManifest(root, manifestV2(['order']));
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
});

test('unsupported schemaVersion is rejected', () => {
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  data.schemaVersion = 3;
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /schemaVersion must be one of 1, 2/);
});

test('schemaVersion 2 without the report block is blocked', () => {
  // v2 的全部意义就是携带渲染所需数据；缺了就不该放行。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  delete data.report;
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /report block is required/);
});

test('schemaVersion 2 requires per-test details and pay-method country/type', () => {
  // 这三个字段是渲染 Active Test Results 与 Pay Method Coverage 的唯一来源，
  // 缺一个就会渲染出空单元格——必须在闸门拦下，而不是让空格进报告。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  delete data.tests[0].details;
  delete data.payMethodCoverage[0].country;
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /must include details for report rendering/);
  assert.match(result.stderr, /must include country for report rendering/);
});

test('schemaVersion 2 rejects an invented webhook delivery status', () => {
  // 报告漂移里最典型的一类就是自创状态词（真实案例：PASS*）。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  data.report.webhookDelivery[0].status = 'MOSTLY_VERIFIED*';
  saveManifest(root, data);
  const result = runVerify(root, '--gate', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /webhookDelivery status must be one of/);
});

test('rendering is byte-deterministic for the same manifest', () => {
  // 字节比对闸门的前提：同一份 manifest 必须永远渲染出同样的字节，否则闸门会误杀。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  saveManifest(root, manifestV2(['order']));
  const first = runVerify(root, '--emit', 'report');
  const second = runVerify(root, '--emit', 'report');
  assert.strictEqual(first.status, 0, first.stderr);
  assert.strictEqual(first.stdout, second.stdout, 'two renders of one manifest must be byte-identical');
  assert.ok(first.stdout.startsWith('# Integration Acceptance Report / 集成验收报告'), 'must render the canonical title');
});

test('every contracted method is rendered as its own row', () => {
  // 真实漂移案例：50 个签约方式被并成 39 行，ATONE_PAY_LATER_NEXT_MONTH 的名字整个消失。
  // 覆盖表由 inquiry 结果推导而非手抄，这类合并在结构上不可能再发生。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  const ids = ['CARD', 'ATONE_PAY_LATER', 'ATONE_PAY_LATER_NEXT_MONTH'];
  data.payMethodInquiry.activeMethods = ids.map((id) => ({ id }));
  data.payMethodCoverage = [
    data.payMethodCoverage[0],
    { methodId: 'ATONE_PAY_LATER', country: 'JPN', type: 'BNPL', status: 'SKIP_WITH_REASON', reason: 'redundant - BNPL already covered by PAIDY', nextStep: 'none', evidenceIds: ['evidence-current-run'] },
    { methodId: 'ATONE_PAY_LATER_NEXT_MONTH', country: 'JPN', type: 'BNPL', status: 'SKIP_WITH_REASON', reason: 'redundant - BNPL already covered by PAIDY', nextStep: 'none', evidenceIds: ['evidence-current-run'] },
  ];
  // SKIP_WITH_REASON 属于 conditional 项，与 outcome FULL 互斥（闸门既有规则）
  data.outcome = 'CONDITIONAL';
  saveManifest(root, data);
  const result = runVerify(root, '--emit', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
  const coverage = result.stdout.split('## Pay Method Coverage')[1].split('## APP Terminal')[0];
  for (const id of ids) {
    assert.ok(coverage.includes('| ' + id + ' |'), id + ' must have its own coverage row');
  }
  assert.ok(result.stdout.includes('3: ' + ids.join(', ')), 'Overview must list every contracted method');
});

test('subscription features render the event coverage section', () => {
  const root = fixture();
  write(root, 'src/integration.js', [
    'waffo.order().create({});',
    'waffo.subscription().create({});',
    'waffo.webhook()',
    '  .onPayment(() => {})',
    '  .onSubscriptionStatus(() => {})',
    '  .onSubscriptionPeriodChanged(() => {});',
  ].join('\n'));
  saveManifest(root, manifestV2(['order', 'subscription']));
  const result = runVerify(root, '--emit', 'report');
  assert.strictEqual(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes('## Subscription Event Coverage'));
  for (const event of ['SUBSCRIPTION_STATUS_NOTIFICATION', 'SUBSCRIPTION_PERIOD_CHANGED_NOTIFICATION', 'PAYMENT_NOTIFICATION']) {
    assert.ok(result.stdout.includes(event), event + ' must appear as its own event row');
  }
  // 事件行归入独立段落，不应在 Active Test Results 里重复出现
  const active = result.stdout.split('## Active Test Results')[1].split('## Subscription Event Coverage')[0];
  assert.ok(!active.includes('subscription-event-status'), 'event rows belong to the event section only');
});

test('schemaVersion 1 cannot render a report', () => {
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  saveManifest(root, manifest(['order']));
  const result = runVerify(root, '--emit', 'report');
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /cannot render a report; upgrade the manifest to schemaVersion 2/);
});

test('a blocked gate refuses to render, not just to save', () => {
  // 渲染出来的文本会被复制粘贴。闸门不通过时连 stdout 都不能产出。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  data.outcome = 'INCOMPLETE';
  saveManifest(root, data);
  const result = runVerify(root, '--emit', 'report');
  assert.strictEqual(result.status, 2);
  assert.strictEqual(result.stdout, '', 'nothing may be rendered when the gate blocks');
  assert.match(result.stderr, /cannot render report/);
});

function runHook(input) {
  return spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), encoding: 'utf8' });
}

function v2ReportProject() {
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifestV2(['order']);
  saveManifest(root, data);
  return { root, data, reportPath: path.join(root, 'integration-report-20260824.md') };
}

test('hook accepts a report written exactly as rendered', () => {
  const { root, data, reportPath } = v2ReportProject();
  const rendered = runVerify(root, '--emit', 'report').stdout;
  const result = runHook({ tool_name: 'Write', cwd: root, transcript_path: transcriptFor(data, root), tool_input: { file_path: reportPath, content: rendered } });
  assert.strictEqual(result.status, 0, result.stderr);
});

test('hook blocks a report whose bytes drift from the rendered output', () => {
  // 本次审计发现的真实漂移：状态被改成 PASS*、溯源列被删。字节比对让这两类都写不进去。
  const { root, data, reportPath } = v2ReportProject();
  const tampered = runVerify(root, '--emit', 'report').stdout.replace('| order-create | PASS |', '| order-create | PASS* |');
  const result = runHook({ tool_name: 'Write', cwd: root, transcript_path: transcriptFor(data, root), tool_input: { file_path: reportPath, content: tampered } });
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /differs from "waffo-verify \. --emit report"/);
  assert.match(result.stderr, /change the manifest, not the Markdown/);
});

test('hook refuses hand edits of a rendered report', () => {
  const { root, data, reportPath } = v2ReportProject();
  const result = runHook({ tool_name: 'Edit', cwd: root, transcript_path: transcriptFor(data, root), tool_input: { file_path: reportPath, old_string: 'PASS', new_string: 'PASS*' } });
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /rendered from \.waffo\/integration-manifest\.json/);
});

test('hook rejects a file name whose date contradicts the manifest', () => {
  const { root, data } = v2ReportProject();
  const rendered = runVerify(root, '--emit', 'report').stdout;
  const wrongName = path.join(root, 'integration-report-20250101.md');
  const result = runHook({ tool_name: 'Write', cwd: root, transcript_path: transcriptFor(data, root), tool_input: { file_path: wrongName, content: rendered } });
  assert.strictEqual(result.status, 2);
  assert.match(result.stderr, /does not match report\.date/);
});

test('hook leaves schemaVersion 1 projects on gate-only behaviour', () => {
  // 双版共存的兑现点：未迁移的商户不能因为渲染器上线而突然写不了报告。
  const root = fixture();
  write(root, 'src/integration.js', ORDER_SOURCE);
  const data = manifest(['order']);
  saveManifest(root, data);
  const result = runHook({
    tool_name: 'Write', cwd: root, transcript_path: transcriptFor(data, root),
    tool_input: { file_path: path.join(root, 'integration-report-20260803.md'), content: '# hand written report\n' },
  });
  assert.strictEqual(result.status, 0, result.stderr);
});

module.exports = { manifest, manifestV2, reportBlock, decisions, identifiers, saveManifest, write, fixture, roots };

if (require.main !== module) return;

let failures = 0;
for (const item of tests) {
  try {
    item.fn();
    process.stdout.write(`✓ ${item.name}\n`);
  } catch (err) {
    failures++;
    process.stderr.write(`✗ ${item.name}\n${err.stack}\n`);
  }
}
for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
if (failures) process.exit(1);
process.stdout.write(`\n${tests.length} validator tests passed.\n`);
