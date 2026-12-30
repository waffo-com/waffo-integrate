# Enforcement：validator、manifest 与 Claude Code hook

Markdown 只能告诉 AI 应该怎样做，不能证明它真的做了。Waffo 集成同时使用以下三层约束：

| 层级 | 组成 | 能否机械阻断 |
|---|---|---|
| T1 | `SKILL.md` 的流程、问卷和报告规则 | 否 |
| T2 | `bin/waffo-verify.js` | 能；违规时返回非零退出码 |
| T3 | `bin/waffo-claude-hook.js` + Claude Code `PreToolUse` hook | 能；写入正式报告前执行 validator |

T2/T3 负责可机械验证的事实：feature 范围、必需 handler 注册、必答人工决策、当前轮测试证据、支付方式查询、阻塞项和报告资格。业务逻辑是否正确仍需测试和人工 review，不能由正则扫描证明。

## Manifest：`.waffo/integration-manifest.json`

在商户项目中维护该文件。它是 validator 的输入，不是 AI 的自由格式完成声明。validator 会从 `features` 重新推导必需 decision、handler 和 test，空数组不能缩小检查范围。

`skillVersion` 必须**逐字符等于本次实际执行的那份 skill 的 `package.json` 版本**。validator 自己读 `<skill-dir>/package.json` 做严格比对，不一致直接报 ERROR 并阻断报告——这个字段不是自由填写的记录项，而是把验收结论锚定到具体版本的依据。不知道该填什么就先跑一次 `node <skill-dir>/bin/waffo-verify.js .`，输出表头会打印真实版本。skill 升级后必须同步更新本字段和报告 Overview 的 `Skill Version` 行。

## schemaVersion 1 与 2

- **1**：现有结构。走全部闸门校验，但不能渲染报告，报告仍由 AI 手写。存量项目不受影响。
- **2**：在 1 之上新增渲染所需字段（下面的 `report` 块、`tests[].details`、`payMethodCoverage[].country`/`.type`、`qualityFindings[]` 的四个文本字段）。只有 2 能执行 `--emit report`，也只有 2 会被 Claude hook 做字节比对。

新集成一律用 2。v2 额外字段在报告闸门阶段校验，集成中途跑 `waffo-verify .` 不受影响。

## 渲染与字节比对

```bash
node <skill-dir>/bin/waffo-verify.js . --emit report
```

闸门不通过时连 stdout 都不产出（渲染出来的文本会被复制粘贴，等同于交付）。通过时输出整份报告，逐字节写入 `integration-report-{YYYYMMDD}.md` 即可。文件名里的日期必须与 `report.date` 一致。

Claude hook 对 schemaVersion 2 的项目额外执行两件事：写入内容与 `--emit report` 输出逐字节比对，不一致阻断并指出第一处差异行；对已渲染报告的 `Edit` 一律拒绝，要求改 manifest 后重新渲染。这封死了「闸门校验 JSON、交付物却是手抄 Markdown」这个此前完全无约束的环节。

下面展示字段结构；数组内容必须按后续规则完整填写：

```json
{
  "schemaVersion": 2,
  "skillVersion": "<running skill version>",
  "features": ["order"],
  "report": {
    "project": "demo-shop",
    "date": "2026-08-24",
    "sdkVersion": "@waffo/waffo-node 2.0.0",
    "environment": "Sandbox",
    "mid": "1300000481",
    "coverageBasis": "minimum test set",
    "features": "Order Payment, Webhook",
    "integrationConfiguration": {
      "userTerminal": "WEB",
      "checkoutSelection": "Waffo hosted checkout",
      "currencyMode": "single-currency: USD",
      "subscriptionMode": "N/A",
      "subscriptionRetryPolicy": "N/A",
      "subscriptionEvents": "N/A"
    },
    "projectSurface": {
      "orderEndpoints": "POST /api/orders",
      "refundEndpoints": "N/A",
      "subscriptionEndpoints": "N/A",
      "configEndpoints": "GET /api/config/pay-methods",
      "webhookEndpoint": "POST /api/webhooks/waffo (raw body, SDK signature verification)",
      "webhookBusinessLogic": "fulfil once per paymentRequestId",
      "persistence": "orders.payment_request_id / orders.acquiring_order_id",
      "credentials": "env vars, sanitized",
      "appTerminal": "N/A"
    },
    "webhookDelivery": [
      { "status": "PROJECT_SIDE_VERIFIED", "detail": "same notification replayed twice, business ran once", "nextStep": "-" }
    ],
    "apisExercised": [
      { "capability": "Payment create", "operation": "order().create()", "evidence": "payreq-20260803-0001" }
    ],
    "parameterCheck": { "orderDescription": "...", "goodsName": "...", "goodsUrlOrAppName": "...", "noAppCase": "...", "goodsUrl": "...", "appName": "N/A - not an App merchant", "userEmail": "...", "userTerminal": "...", "timeFields": "...", "nonCardFields": "..." },
    "dataIntegrity": { "idempotencyKeyPersisted": "...", "acquiringOrderIdStored": "...", "refundRequestIdPersisted": "...", "subscriptionIdsStored": "...", "redirectUrls": "..." },
    "appTerminalAssessment": { "hasApp": "No", "checkoutLoadingMode": "N/A", "userTerminalApp": "N/A", "deviceWalletMethods": "N/A" },
    "goLive": {
      "q1": { "status": "OK", "detail": "connect/read 10s" },
      "q2": { "status": "OK", "detail": "JVM default 30s" },
      "q3": { "status": "OK", "detail": "deployed in SGP" },
      "q4": { "status": "N/A", "detail": "WeChat Pay not contracted" },
      "q5": { "status": "OK", "detail": "no iframe, full-page redirect" }
    },
    "notes": "Anything the fixed sections cannot carry — verification topology, stubbed upstreams, environment caveats.",
    "fixes": [{ "testId": "order-create-error", "rootCause": "...", "fixSummary": "..." }],
    "remediation": ["Deploy the build containing the order-create-error fix before go-live."]
  },
  "decisions": [
    {
      "id": "paymentSourceOfTruth",
      "status": "CONFIRMED_BY_HUMAN",
      "value": "webhook plus same-key inquiry",
      "evidence": {
        "source": "user_message",
        "quote": "支付结果以 webhook 为主，超时后用同一个 request ID inquiry"
      }
    }
  ],
  "currentRunId": "uat-20260803-01",
  "evidence": [
    {
      "id": "ev-phase-a-log",
      "runId": "uat-20260803-01",
      "kind": "test_log",
      "summary": "Phase A project-endpoint execution log",
      "capturedAt": "2026-08-03T10:00:00Z"
    }
  ],
  "phases": {
    "A": { "status": "PASS", "evidenceIds": ["ev-phase-a-log"] },
    "B1": { "status": "PASS", "evidenceIds": ["ev-card"] },
    "B2": { "status": "N/A", "reason": "no active non-card method" },
    "C1": { "status": "N/A", "reason": "refund not integrated" },
    "C2": { "status": "N/A", "reason": "subscription not integrated" },
    "D": { "status": "PASS", "evidenceIds": ["ev-quality"] }
  },
  "tests": [
    {
      "id": "order-create",
      "status": "PASS",
      "identifiers": {
        "paymentRequestId": "payreq-20260803-0001",
        "acquiringOrderId": "acq-20260803-0001"
      },
      "evidenceIds": ["ev-phase-a-log"],
      "details": "returned a checkout URL; local order CREATED"
    }
  ],
  "payMethodInquiry": {
    "status": "PASS",
    "evidenceIds": ["ev-pay-method-inquiry"],
    "activeMethods": [{ "id": "CARD" }]
  },
  "payMethodCoverage": [
    {
      "methodId": "CARD",
      "country": "USA",
      "type": "CREDITCARD",
      "status": "PASS",
      "identifiers": {
        "paymentRequestId": "payreq-20260803-0001",
        "acquiringOrderId": "acq-20260803-0001"
      },
      "evidenceIds": ["ev-card"]
    }
  ],
  "qualityFindings": [
    {
      "id": "webhookSignatureVerification",
      "riskLevel": "PASS",
      "evidenceIds": ["ev-quality"],
      "reviewAnchor": "src/webhooks/waffo.js",
      "finding": "SDK verifies the signature before any business logic runs",
      "recommendation": "keep the signature-first path",
      "evidence": "src/webhooks/waffo.js:18"
    }
  ],
  "blockers": [],
  "mustFix": [],
  "outcome": "FULL"
}
```

### Feature 与 handler

`features` 支持 `order`、`refund`、`subscription`、`subscriptionChange`，以及条件能力 `orderInquiry`、`orderCancel`、`orderCapture`、`subscriptionUpdate`、`subscriptionSchedule`、`subscriptionResume`、`subscriptionManage`、`merchantConfig`、`wallet`。订阅条件能力同时要求声明 `subscription`。仅预约取消或改期时手动声明 `subscriptionSchedule`。接入撤销时声明 `subscriptionResume`，已包含预约通知检查。仅立即取消且没有接入预约通知时无需声明这两项。当前校验器会将主动注册预约通知处理器也识别为接入该通知，即使业务代码只调用立即取消。

调价和预约取消变化可用专用方法，或用 `onEvent` 的对应语言写法传入精确的事件名或 SDK 常量及处理器。校验器检查取消请求的预约时间，支持直接调用、简单的订阅资源别名、同文件的字典、模型或直接预约时间字段赋值，以及额外的上下文和请求选项参数。跨函数、动态构造、按条件清空预约时间和自定义封装仍须人工核对并在清单中声明。单文件扫描按最后一次赋值判断，不会枚举每条控制流路径。测试结果要用真实回调和查询核对，不能只凭注册语句或清单认定业务已通过。

预约、改期或撤销的操作结果按接口响应和订阅查询核对。预约和改期后应为 `ACTIVE`，且 `scheduledCancelAt` 与预期一致。撤销后应为 `ACTIVE`，预约时间已清空。支持预约且仍为 `ACTIVE` 的订阅在无预约时重复撤销，无须等待新通知。真正取消以终态通知或查询为准。

SDK-S10 单独验收实际发生的预约变化。需要注册处理器并保留验签、请求号与订阅 ID 关联、查询比对及重放去重证据。尚未实收时，保留当前轮证据并填写适用的条件状态、原因和下一步，不能将通知项记作 `PASS` 或将报告标为 `FULL`。

专用注册方法请直接接在 `webhook()` 后，或在同一文件使用其返回值变量或显式声明的 `WebhookHandler`。动态注入的处理器也可用精确事件名注册。PHP 支持完整命名空间事件常量和可调用的函数名字符串。

此范围检查同时适用于 schemaVersion 1 和 2。已有项目若实际调用这些条件接口，升级后须把对应 feature 加入 manifest 并补测试，不必为此更改 schemaVersion。仅接入未支付订单取消时，`orderCancel` 不额外要求支付 handler；同时接入 `order` 时仍遵守它的既有 handler 要求。

| Feature | validator 要求找到的可执行 SDK 注册调用 |
|---|---|
| `order` | `onPayment` / `on_payment` / `OnPayment` |
| `refund` | `onRefund` / `on_refund` / `OnRefund` |
| `subscription` | `onSubscriptionStatus`、`onSubscriptionPeriodChanged`、subscription-aware `onPayment` 的语言对应写法 |
| `subscriptionChange` | `onSubscriptionChange` / `on_subscription_change` / `OnSubscriptionChange` |
| `orderCapture` | `onPayment` 的语言对应写法 |
| `subscriptionUpdate` | `onSubscriptionPeriodChanged`、`onPayment`、`onSubscriptionUpdate` 的语言对应写法 |
| `subscriptionSchedule`、`subscriptionResume` | `onSubscriptionCancellationSchedule` 的语言对应写法 |
| `orderInquiry`、`subscriptionManage`、`merchantConfig`、`wallet` | 不额外要求 handler |

validator 会移除注释和字符串后再识别 `.handler(...)` / `->handler(...)` 调用（成员访问符 `.` / `->` / `::` 通用，覆盖 PHP 的箭头写法），并排除测试目录与测试文件。只在 checklist、注释、event 常量或测试夹具中出现 handler 名不会通过。

### 人工决策

所有集成都必须登记以下 decision ID：

- `paymentSourceOfTruth`
- `unknownStatusHandling`
- `userTerminal`
- `checkoutOwnership`
- `currencyMode`
- `iframeDeviceWalletHandling`
- `redirectBehavior`
- `goLiveQ1` 至 `goLiveQ8`
- `complianceExemption`

根据 feature 追加：

| Feature | 追加的 decision ID |
|---|---|
| `order` | `onPaymentBusinessLogic` |
| `refund` | `refundBenefitHandling`、`onRefundBusinessLogic` |
| `subscription` | `subscriptionMode`、`cancelBenefitTiming`、`subscriptionRetryConfig`、`onPaymentBusinessLogic`、`onSubscriptionStatusBusinessLogic`、`onSubscriptionPeriodChangedBusinessLogic` |
| `subscriptionChange` | `upgradeDowngradeProration`、`onSubscriptionChangeBusinessLogic` |

每项状态只能为：

- `CONFIRMED_BY_HUMAN`：必须包含明确 `value`，并把开发者原话写入 `evidence.quote`；`evidence.source` 固定为 `user_message`。
- `READ_FROM_CODE_PENDING_CONFIRMATION`：代码中找到了候选答案，但用户尚未确认。
- `UNRESOLVED`：当前无人回答。

后两种状态必须让受影响分支执行 `WAFFO_DECISION_REQUIRED` runtime stub，并使正式报告不可生成。它们不阻止继续完成与该决策无关的 SDK wiring、字段映射、handler 注册和持久化。

Claude hook 会把当前 Claude transcript 传给 validator。validator 必须在真实 `user` 消息中找到 `evidence.quote`，因此 AI 自己写入 `CONFIRMED_BY_HUMAN` 或伪造一段未出现过的回答会被阻断。Codex/Cursor 没有同等 transcript hook 时，只能校验 evidence 结构，不能认证回答者身份。

### 当前轮证据与报告资格

- `currentRunId` 标识本轮验证。
- `evidence` 每项必须包含 `id`、`runId`、`kind`、`summary`、`capturedAt`。
- `PASS`、`USED`、`CONDITIONAL` 及人工/支持类结果必须通过 `evidenceIds` 引用 `currentRunId` 下的证据；旧轮证据不能支撑本轮报告。
- `phases` 必须完整包含 `A`、`B1`、`B2`、`C1`、`C2`、`D`。`PASS`/`CONDITIONAL` 需要证据；`N/A`/`SKIPPED` 需要原因；`FAIL` 和非终态会阻断报告。
- `tests` 必须覆盖以下按 feature 推导的测试 ID（与 `references/acceptance-criteria.md` §3 词汇一致；pay-method 覆盖由 `payMethodInquiry`/`payMethodCoverage` 单独校验，不在此列）：
  - `order`：`order-create`、`order-create-error`、`payment-success`、`payment-failure`、`webhook-idempotency`
  - `refund`：`refund-success`、`refund-inquiry`、`refund-webhook`
  - `subscription`：`subscription-create`、`subscription-inquiry`、`subscription-renewal`、`subscription-cancel`、`subscription-event-status`、`subscription-event-period-changed`、`subscription-event-payment`
  - `subscriptionChange`：`subscription-change`、`subscription-change-inquiry`、`subscription-event-change`
  - `orderInquiry`：`order-inquiry`
  - `orderCancel`：`order-cancel`
  - `orderCapture`：`order-capture`
  - `subscriptionUpdate` 需要 `subscription-update` 和 `subscription-event-update`
  - `subscriptionSchedule` 需要 `subscription-event-cancellation-schedule`
  - `subscriptionResume` 需要 `subscription-resume` 和 `subscription-event-cancellation-schedule`
  - `subscriptionManage`：`subscription-manage`
  - `merchantConfig`：`merchant-config-inquiry`
  - `wallet`：`wallet-inquiry`

  `PASS`/`USED` 测试还必须通过 `identifiers` 记录本轮真实业务对象。字段名严格使用 API contract 的 camelCase；`-`、`N/A`、`unknown`、`xxx`、`{subscriptionId}` 等占位值不能通过：

  | 测试 ID | 必需 `identifiers` | 有值时追加 |
  |---|---|---|
  | `order-create`、`payment-success`、`payment-failure`、`webhook-idempotency` | `paymentRequestId`、`acquiringOrderId` | - |
  | `order-create-error` | `paymentRequestId` | `acquiringOrderId` |
  | `refund-success` | `paymentRequestId`、`acquiringOrderId`、`refundRequestId` | - |
  | `refund-inquiry`、`refund-webhook` | `acquiringOrderId`、`refundRequestId` | `paymentRequestId` |
  | `subscription-create`、`subscription-renewal` | `subscriptionRequest`、`subscriptionId` | `paymentRequestId`、`acquiringOrderId` |
  | `subscription-inquiry`、`subscription-cancel`、`subscription-event-status`、`subscription-event-period-changed` | `subscriptionRequest`、`subscriptionId` | - |
  | `subscription-event-payment` | `subscriptionRequest`、`subscriptionId` | `paymentRequestId`、`acquiringOrderId` |
  | `subscription-change`、`subscription-change-inquiry`、`subscription-event-change` | `originSubscriptionRequest`、新的 `subscriptionRequest`、`subscriptionId` | - |
  | `order-inquiry`、`order-cancel`、`order-capture` | `paymentRequestId`、`acquiringOrderId` | - |
  | `subscription-update`、`subscription-manage`、`subscription-resume`、`subscription-event-update`、`subscription-event-cancellation-schedule` | `subscriptionRequest`、`subscriptionId` | - |
  | `merchant-config-inquiry`、`wallet-inquiry` | `merchantId` | - |

  `payMethodCoverage` 中状态为 `PASS`/`USED` 的每个支付方式也必须记录 `paymentRequestId` 和 `acquiringOrderId`。人工、支持或跳过状态可能尚未产生业务 ID，因此仍按 `evidenceIds`、`reason`、`nextStep` 规则校验，不强制 `identifiers`。

  `FAIL`/`PARTIAL` 阻断报告；`MANUAL`、`WAFFO_SUPPORT_REQUIRED`、`SKIP_WITH_REASON`、`N/A` 必须有当前轮证据、原因和下一步，并把结果限制为 `CONDITIONAL`。
- `payMethodInquiry.status` 必须为 `PASS`；每个 `activeMethods` 条目必须出现在 `payMethodCoverage`。
- `qualityFindings` 必须包含 `webhookSignatureVerification`、`idempotencyAndLocking`、`unknownStatusRecovery`、`requestIdPersistence`、`refundEntitlementRollback`、`subscriptionEventRouting`、`appIframeCheckoutRisk`。`PASS` 需要当前轮证据；`N/A` 需要当前轮证据和原因；`MUST_FIX` 阻断报告。
- `blockers` 与 `mustFix` 必须存在；正式报告要求没有 OPEN blocker，且 `mustFix` 为空。
- 正式报告只接受 `FULL` 或 `CONDITIONAL`。`INCOMPLETE` 只能输出 Verification Blocked/Failed Summary。

## T2：运行 validator

从商户项目根目录执行：

```bash
node ~/.claude/skills/waffo-integrate/bin/waffo-verify.js .
node ~/.claude/skills/waffo-integrate/bin/waffo-verify.js . --gate report
```

退出码含义：`0` 表示通过；`1` 表示普通检查发现违规；`2` 表示 report write 被阻断。`--json` 可输出机器可读结果。

各宿主的常见 Skill 路径：Claude Code 使用 `~/.claude/skills/...`；Codex 使用 `~/.agents/skills/...` 或 `~/.codex/skills/...`；Cursor 使用 `./.cursor/skills/...`。

## T3：Claude Code hook

hook 是 opt-in 配置，安装器不会静默修改用户 settings。将以下内容合并到全局 `~/.claude/settings.json` 或商户项目 `.claude/settings.json`：

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit",
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/skills/waffo-integrate/bin/waffo-claude-hook.js\""
          }
        ]
      }
    ]
  }
}
```

`waffo-claude-hook.js` 从 stdin 读取 Claude hook JSON。只有目标文件名匹配 `integration-report-{YYYYMMDD}.md` 时才运行 report gate；其他 Write/Edit 原样放行。它同时传入 `transcript_path`，用于认证 decision quote 确实来自用户消息。

Claude hook 只能拦截工具调用，不能拦截模型直接打印文字。Skill 因此仍要求在打印或保存报告前主动运行 `--gate report`；T3 提供的是文件写入层的机械保护。

## 可机械验证的边界

| 规则 | T2 | T3 |
|---|---|---|
| 空 feature、漏 decision、漏 phase/test/evidence | 检出 | 阻断报告写入 |
| 缺少实际 handler 注册 | 检出 | 阻断报告写入 |
| 注释/字符串伪造 handler | 检出 | 阻断报告写入 |
| Go/Java/Node/Python/PHP handler 命名差异（`.` / `->` / `::` 成员访问符） | 支持 | 支持 |
| 原始 36 字符 UUID request ID | 检出 | 阻断报告写入 |
| 人工回答是否来自当前 Claude 用户消息 | 无 transcript 时只能校验结构 | 通过 transcript 认证 |
| 业务逻辑和测试结果本身是否真实正确 | 需要 review/E2E | 需要 review/E2E |
