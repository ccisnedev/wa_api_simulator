# Meta official integration: MCP, SDKs and go-live path

Research date: 2026-12-02. Sources are Meta documentation pages fetched on that date unless noted.
Third-party blogs are listed separately and are secondary. Meta changes this platform often;
re-verify anything time-sensitive (pricing, usernames, Embedded Signup versions).

## 1. Does Meta provide an official MCP server, skill, SDK or AI integration?

### 1.1 Official MCP servers (published by Meta)

Meta documents three official **remote** MCP servers at
<https://developers.facebook.com/documentation/mcp>. Auth is OAuth with a Meta account;
permissions are defined by each server. Documented clients: Claude Desktop, Claude Code,
ChatGPT, Codex (app and CLI), Cursor (app and CLI).

| Server | Endpoint | Purpose |
|---|---|---|
| WhatsApp Business Tools MCP | `https://mcp.facebook.com/whatsapp_business_tools` | Set up and manage WhatsApp Business Platform integrations |
| Meta Social Technologies MCP (formerly Meta Developer Tools MCP) | `https://mcp.facebook.com/devtools` | Graph API endpoint discovery, documentation search, error troubleshooting, app/webhook/compliance/API health |
| Meta Ads MCP | `https://mcp.facebook.com/ads` | Ads campaign analysis and management (not relevant to messaging) |

**WhatsApp Business Tools MCP** (announcement, 2026-09-15:
<https://developers.facebook.com/blog/post/2026/09/15/whatsapp-business-messaging-mcp-ai-agent/>):

- Status: **beta**, gradual rollout, may not be available to every account; tools and interface may change.
- Capabilities: create a WhatsApp Business Account; add and verify a phone number (OTP); register it for
  Cloud API; create/edit message templates and link to approval status; send test messages; configure
  webhook callback URLs and field subscriptions; check prerequisites (Terms of Service, payment method,
  Business Verification) with links to fix them.
- Limits: explicitly "built for development and testing workflows, not production sending at scale".
  It cannot read chat history. State-changing actions need an authenticated person, not an
  app-level credential; reads run in the user's context; calls are logged. Sign-in is Facebook Login for
  Business with a defined set of scopes; the user must be an app admin.
- Meta recommends using it together with the Social Technologies (devtools) MCP.
- Setup guide per the announcement: <https://developers.facebook.com/documentation/mcp/whatsapp-business-tools-mcp>
  (not fetched directly; verify).

**It is a developer/setup tool, not a runtime messaging integration.** A production consumer
still talks to the Cloud API over HTTPS and receives webhooks.

### 1.1.1 Using the official MCP servers from this repo

This repository ships a project-scoped `.mcp.json` that registers the WhatsApp Business Tools MCP
and the Social Technologies (devtools) MCP for Claude Code. No credentials are stored in the file:

1. Open Claude Code at the repository root and approve the project MCP servers when prompted.
2. Run `/mcp`, select each `meta-*` server and complete the Meta OAuth sign-in in the browser
   (Facebook Login for Business; your user must be an admin of the Meta app).
3. Use them for setup tasks only: create the WABA, add/verify/register the number, manage templates,
   configure webhooks and send test messages. Do not use them as a production sending path.

The Ads MCP (`https://mcp.facebook.com/ads`) is intentionally not registered.
Other MCP clients (Codex, Cursor, ChatGPT) can register the same URLs in their own configuration.

### 1.2 Official agent skills

None found. Neither the MCP documentation page nor the launch post mentions agent skills, and no
Meta-published skill repository was found. This is absence of evidence from a limited search, not proof;
check <https://github.com/facebook> and <https://github.com/WhatsApp> before relying on it.

### 1.3 Closest official artifacts

- Postman collection for WhatsApp Business APIs: <https://developers.facebook.com/docs/whatsapp/guides/postman>
  (links to a collection on GitHub; import the JSON files).
- Official docs: <https://developers.facebook.com/documentation/business-messaging/whatsapp/>
  (Get started: <https://developers.facebook.com/docs/whatsapp/cloud-api/get-started>).
- Changelog: <https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog/>
- Official SDK: `WhatsApp/WhatsApp-Nodejs-SDK` is **archived** (GitHub API, last push 2023-06-07). No
  maintained official server-side SDK was found; the Cloud API is plain REST, so a thin HTTP client is the norm.

### 1.4 Community / third-party (NOT official)

Many exist (examples surfaced by search: `marco2901/whatsapp-mcp-server`,
`networkerman/whatsapp-cloud-api-mcp-server`, Zapier/Pipedream/Merge connectors, and numerous
Baileys/whatsmeow-based "WhatsApp MCP" servers). Treat them as unaudited: they hold your token,
Baileys-based ones use an unofficial protocol and carry account-ban risk, and maintenance varies.
Vendor blog posts about Meta's MCP (e.g. trykondo.com, dragapp.com, The New Stack) are secondary coverage.

## 2. Go-live checklist (real Cloud API, direct, no BSP)

Sources: Get Started page, phone-number, messaging-limit and pricing docs (developers.facebook.com,
fetched 2026-12-02).

1. **Meta business portfolio** (Business Manager) and a developer account.
2. **Business Verification**: needed for higher limits and more phone numbers; the WhatsApp Business Tools MCP
   also flags it as a prerequisite. Start early; it is the usual schedule risk.
3. **Create a Meta app** (type Business) and add the WhatsApp product; this creates/links a WhatsApp
   Business Account (WABA).
4. **Payment method** on the WABA. Meta warned that accounts without one could have service-message
   delivery stopped once charges began (2026-10-01).
5. **Phone number**: must be owned, have country and area code, and receive SMS/voice. Adding it in the dashboard
   verifies ownership but does **not** register it: call the **register** endpoint, setting a **two-step
   verification PIN** (mandatory). New portfolios are capped at **2 registered numbers** (20 after
   verification or reaching the 2,000 tier).
6. **Number already used on the WhatsApp app (including as a linked device)**: per the phone-number doc, a
   number in use on the consumer or Business app must be **deleted from WhatsApp first** (or use
   **coexistence**, below). Do not plan to reuse the number the simulator is linked to without one of
   these two decisions. A fresh dedicated number is the lowest-risk option.
7. **Display name**: required at registration; status must be `APPROVED` or `AVAILABLE_WITHOUT_REVIEW` to use the number.
8. **System user and permanent token**: Business Settings > System users; assign the app and WABA with full
   control; generate a token with `whatsapp_business_messaging`, `whatsapp_business_management`
   (and `business_management`). The dashboard temporary token expires fast and is for testing only.
9. **App Review / Advanced Access**: generally needed only when serving other businesses' assets. For your
   own WABA a system user is typically enough (verify for your case).
10. **Webhook**: public HTTPS endpoint; verification via `hub.challenge` / verify token; subscribe the app to the
    WABA and to the `messages` field; validate `X-Hub-Signature-256` with the **app secret**.
11. **Templates**: any business-initiated message outside the 24-hour customer service window must use an
    approved template (marketing / utility / authentication). Free-form replies only inside the window.
12. **Messaging limits** (portfolio-level, unique users per rolling 24 h outside the service window): start at
    **250**, then 2,000 (verification, or 2,000 delivered with high quality), 10,000, 100,000, Unlimited;
    automatic scaling depends on quality.
13. **Pricing**: per delivered message since 2025-07-01 (not per conversation); depends on category and
    recipient country. User-initiated messages are free. Each number gets 1,000 free service messages
    per month; from 2026-10-01 service messages beyond that and utility messages inside the window are
    charged. Click-to-WhatsApp free entry window up to 7 days. Rate changes only on quarter starts
    (Jan/Apr/Jul/Oct 1). Meta Business Agent (AI) messages are a separate category (2026-07-01).
    Current rate card: <https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing>
14. **Business-scoped user IDs (BSUID) and usernames** (see 2.2): mandatory to support.

### 2.1 BSP vs direct

Direct Cloud API (above) is enough for one business consuming its own number. A Business Solution
Provider / Tech Provider adds Embedded Signup, multi-tenant onboarding and sometimes its own pricing and
support; it is not required. Embedded Signup v2 and v3 are deprecated on 2026-10-15 (use v4+).

### 2.2 2026 changes that affect a consumer

Source: <https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/>

- **BSUID**: since April 2026 webhooks carry `user_id` (and `from_user_id`, `recipient_user_id`); `username` appears
  in profiles when adopted; `wa_id`/`from` **may be absent** when the user's phone number is not available
  (phone numbers are still sent for users contacted/contacting within 30 days or in the contact book).
  Business username reservation opened 2026-06-29. Supporting BSUID is required for directly integrated businesses.
- Sending: `to` (phone) or `recipient` (BSUID) accepted; if both, `to` wins. The response adds `user_id`; `wa_id`
  only when a phone number was used. Error `131062` = message type does not support BSUID. The BSUID
  must be sent in full, is scoped to the business portfolio, and changes when the user changes number.
- **Coexistence** (<https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users>):
  a number can stay on the WhatsApp Business app (2.24.17+) and use Cloud API at once. Requires onboarding via
  Embedded Signup (Solution Partner / Tech Provider flow, so not a simple self-serve path for a
  direct integration), fixed 20 messages/second, 1:1 chats only (no groups, calls, broadcast lists, channels),
  history sync within 24 h (180 days), companion apps are unlinked at onboarding, and app-sent messages
  arrive as `smb_message_echoes` webhooks.
- **Pricing changes**: see item 13.

## 3. What a consumer sees that `wa_api` cannot reproduce

| Area | Real Cloud API | `wa_api` simulator |
|---|---|---|
| Transport | Meta infrastructure, SLA, rate limits, throughput tiers | Baileys over the WhatsApp Web protocol; one linked session, can be disconnected or banned |
| 24-hour window | Enforced; outside it only templates are accepted | No faithful enforcement |
| Templates | Created, reviewed and approved by Meta; categories; parameters; quality | No approval workflow |
| Pricing / billing | Per delivered message, payment method required | None |
| Messaging limits / quality rating | Tiers, quality-based throttling, blocks | None |
| Identity | BSUID/usernames; `wa_id` may be missing | Phone-number based identifiers |
| Delivery statuses | sent/delivered/read/failed with pricing and error objects | Derived from WhatsApp events; approximate |
| Interactive, Flows, catalog, calls | Full feature set per account eligibility | Subset only |
| Media | Upload to Meta, ID with expiry, size and MIME limits per type | Local storage |
| Error taxonomy | Documented Graph error codes and subcodes | Approximation |
| Auth | System user token, app secret, app review | Static token |
| Account events | Quality, limit, review and ban webhooks (`account_update`, etc.) | None |
| Display name, profile, verification | Reviewed by Meta | Not applicable |

Implication: test the consumer's handling of template-required sends, error codes, BSUID-only
contacts, and status/pricing payloads against the real test number before cutover; the simulator cannot prove them.

## 4. Migration plan: from `wa_api` to the real Cloud API

The simulator keeps the Meta contract, so the cutover is mostly configuration in the consuming application.

| Setting | Simulator | Real Cloud API |
|---|---|---|
| Base URL | simulator host | `https://graph.facebook.com/v27.0` (pin the Graph version; check its deprecation schedule) |
| Token | simulator `ACCESS_TOKEN` | System user permanent token |
| Phone number ID | `PHONE_NUMBER_ID` | Real phone number ID from WhatsApp Manager / API Setup |
| WABA ID | `WABA_ID` | Real WABA ID |
| App secret | simulator `APP_SECRET` | Meta app secret (for `X-Hub-Signature-256`) |
| Webhook URL | simulator `CALLBACK_URL` | Public HTTPS endpoint registered in the App Dashboard, plus verify token |

Steps:

1. Complete checklist items 1-8 with a **Meta-provided test number** in a non-production app.
2. Make base URL, token, phone-number ID, app secret and webhook path **environment-only**
   configuration in the consumer; do not branch code per environment.
3. Subscribe a staging webhook; confirm signature validation with the real app secret and the
   `hub.challenge` handshake.
4. Add handling for what the simulator hides: template sends outside the window, error codes,
   `wa_id`/`from` absent (BSUID), `user_id` fields, status payloads with pricing, `account_update` events.
5. Create and get templates approved for each business-initiated flow.
6. Register the production number (decision: dedicated new number, delete from app, or coexistence),
   set the PIN, get the display name approved, add a payment method.
7. Cut over in staging first, then production, by changing only the configuration above. Keep the
   simulator for local development and CI.
8. Monitor quality rating, messaging-limit tier and error rates; keep the previous configuration for rollback.
9. Optionally use Meta's WhatsApp Business Tools MCP during steps 1-6 for account, template and webhook setup,
   in a development context only.

## 5. MCP and skills: recommendation

- Use the official MCP servers as **developer tooling** (setup, templates, webhook configuration,
  Graph API docs and error lookup); they are beta and not a production data path.
- Do not put a messaging MCP between the consumer and Meta in production. Keep the REST + webhook path.
- A community MCP over Baileys (like this simulator's session mechanism) is unofficial and risky for a
  production number.
- No official Meta skill was found as of 2026-12-02.

## Sources

Official (Meta):
- <https://developers.facebook.com/documentation/mcp>
- <https://developers.facebook.com/blog/post/2026/09/15/whatsapp-business-messaging-mcp-ai-agent/>
- <https://developers.facebook.com/docs/whatsapp/cloud-api/get-started>
- <https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers>
- <https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits>
- <https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing>
- <https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/>
- <https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users>
- <https://developers.facebook.com/docs/whatsapp/guides/postman>
- <https://github.com/WhatsApp/WhatsApp-Nodejs-SDK> (archived)

Secondary (third-party, not authoritative): trykondo.com/blog/whatsapp-business-mcp,
thenewstack.io/meta-mcp-whatsapp-business-claude/, dragapp.com/blog/whatsapp-mcp-server/.
