# TANEXPO WhatsApp layer

One TANEXPO WhatsApp Business number on Meta's Cloud API, used only by registered operators.

| Mode | What happens |
| :--- | :--- |
| **A. We message operators** | New-request alerts, reminders and a Monday digest go to the operator's linked number. They answer with short commands in English or Swahili. |
| **B. Operators forward customers** | An operator forwards (or pastes) a customer's WhatsApp message to the TANEXPO number. It becomes a request in that operator's own pipeline. |

Not built, on purpose: connecting operators' own numbers (Embedded Signup), chatting with travelers on WhatsApp, payments over WhatsApp. A number that is not linked to an operator gets one fixed signpost reply per day and nothing else: no AI call, no lead.

## Commands

| English | Swahili | Effect |
| :--- | :--- | :--- |
| `LEADS` | `MAOMBI` | List open requests |
| `ACCEPT 12` | `KUBALI 12` | Mark request 12 as contacted |
| `QUOTE 12 2500000 note` | `BEI 12 2500000 maelezo` | Send a price in TZS (`2.5M` and `2,500,000` also work), valid 7 days |
| `SEND 12` | `TUMA 12` | Send TANEXPO's draft quote for request 12 (priced from your own package) and get a pay link to forward |
| `REPLY 12 message` | `JIBU 12 ujumbe` | Message the traveler (shown in their TANEXPO thread) |
| `LOST 12` | `FUTA 12` | Close a request |
| `DIGEST` | `MUHTASARI` | Weekly summary now |
| `PAUSE` / `RESUME` | `SIMAMISHA` / `ENDELEA` | Stop / restart alerts |
| `ENGLISH` | `KISWAHILI` | Language of alerts and replies |
| `NEW <text>` | `OMBI <maandishi>` | Save typed text as a request |
| `HELP` | `MSAADA` | List commands |
| `LINK ABCD-2345` | `UNGANISHA ABCD-2345` | Link this number (code from the dashboard) |

A forwarded message always becomes a request, whatever it says. Typed text becomes a request only if it is long enough to be a real inquiry (25+ characters, 5+ words) and does not start with a command word; otherwise the operator gets the help hint.

## How a forwarded message becomes a request

1. The text is stored as the first message of a new request owned by the forwarding operator.
2. Details are extracted: customer name, phone (only if written in the text), destination, date, group size, budget. With `GEMINI_API_KEY` set this uses Gemini structured output (`GEMINI_MODEL`, default `gemini-3.8-flash`); the forwarded text is passed as data and the model's output is validated field by field. Without a key, or if the call fails, a keyword parser is used.
3. The operator gets a summary that says what was missing ("Not in the message: date"), and can price it with `QUOTE`.
4. For these requests the customer is in the operator's own WhatsApp, so `QUOTE` answers with a ready-made message to forward to them, including a pay link (`/pay/<token>`).
5. Draft quotes (`server/smart.ts`): when a request matches one of the operator's packages, the alert includes "Draft quote: TZS X". The price ALWAYS comes from the operator's package (price x travelers per pricing unit), adjusted by how the operator usually quotes that package (median of their last 3+ quotes, kept between 0.5x and 2x). Gemini may only choose WHICH package fits (from the operator's own list); it never sets a price. Without a key, word matching picks the package. `SEND 12` puts the draft on the request and replies with the message + pay link to forward.

**Pay links.** The customer opens the link, signs in or makes a free account, confirms ("claims") the quote, and pays with the normal mobile-money checkout. The link page shows the quote, operator name and the customer's first name only, never contact details; once claimed, no other account can use it. TANEXPO's number still never messages customers: the operator forwards the link from their own WhatsApp.

Safeguards: text inside a forwarded message is never run as a command; the same message twice does not create a second request; several messages forwarded together join one request; Meta redeliveries are ignored by message id; 20 inbound messages per sender per 5 minutes.

## Scheduled messages

Checked every 5 minutes, in Africa/Dar_es_Salaam time. Nothing is sent during quiet hours (`WHATSAPP_QUIET_HOURS`, default 21:00 to 07:00); it goes out in the morning instead. Each message is recorded in `notification_log` and can never be sent twice.

| Message | When |
| :--- | :--- |
| New request alert | Immediately, or after quiet hours end |
| "Still waiting" nudge | A new request has had no reply for 2 hours (once) |
| Quote expiring | The day before a quote's valid-until date |
| Trip tomorrow | The day before a booked trip departs |
| Weekly digest | Mondays from 08:00, only for operators with any activity |
| "Book again" nudge | At most once a day, when past travelers' trips come round again (2-8 weeks before the anniversary of a trip 300+ days old); the operator invites them from Past travelers |

An admin can run the jobs on demand: `POST /api/admin/whatsapp/run-jobs` with `{"forceDigest": true}`.

## Going live with a real number (no business verification, near-zero cost)

Meta business verification is NOT needed. An unverified Meta business can use the Cloud API with its own number and start conversations with up to 250 different people a day: far more than 10-20 operators. What you give up until you verify: the green "TANEXPO" name may show as just the number, and authentication (OTP) templates are not allowed. TANEXPO needs neither: operators link by sending a message (below).

**What it costs.** The Cloud API itself is free, and so are the Meta business, developer app and webhook. Meta charges per message, by country and type (rates: Meta's WhatsApp pricing page):
- **Replies inside the 24-hour window** (the operator wrote to TANEXPO in the last 24 hours) are sent as plain text. Meta has said these become chargeable from 1 Oct 2026 beyond a free monthly allowance. Check the pricing page for the current rule.
- **Templates outside the window** (alerts, digests and reminders to an operator who has not written for a day) are paid utility messages. In Tanzania they cost a fraction of a US cent to about one cent each.
- For 20 operators this is a few US dollars a month at most. Meta needs a card on file before it sends paid templates.
- Every operator reply (any command) reopens the free window for 24 hours.

The only other cost is a SIM card for the TANEXPO number.

### 1. Get a number (about 1,000 TZS)
Buy a new SIM (Vodacom, Airtel, Yas or Halotel). The number must NOT already be on WhatsApp or WhatsApp Business: if it is, delete that WhatsApp account first (WhatsApp > Settings > Account > Delete my account). You need the SIM only once, to receive the verification SMS or call. After that, keep it safe and topped up so the number stays yours.

### 2. Meta business and app (free, about 20 minutes)
1. With your own Facebook account, open https://business.facebook.com and create a business portfolio called TANEXPO.
2. Open https://developers.facebook.com > My Apps > Create app. Pick the use case "Connect with customers through WhatsApp" and attach it to the TANEXPO business portfolio.
3. In the app: WhatsApp > API Setup. Meta gives you a free **test number** straight away. You can try everything now by adding your own phone as a recipient (up to 5).

### 3. Add the TANEXPO number
1. In WhatsApp > API Setup, choose "Add phone number".
2. Fill in display name `TANEXPO` and category Travel and transportation, then verify the SIM by SMS or call.
3. Copy the **Phone number ID** and the **WhatsApp Business Account ID** shown on API Setup.

### 4. Permanent access token
The 24-hour token on API Setup stops working. Make a permanent one instead:
1. business.facebook.com > Settings > Users > System users > Add. Choose role Admin.
2. Assign assets: the app and the WhatsApp account, both with full control.
3. Generate token: pick the app, expiry **Never**, permissions `whatsapp_business_messaging` and `whatsapp_business_management`.
4. Copy the token. Never paste it in chat.

If the admin check later says "not registered" (error 133010), register the number once with a 6-digit PIN you choose:
```bash
curl -X POST "https://graph.facebook.com/v25.0/<PHONE_NUMBER_ID>/register" -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" -d '{"messaging_product":"whatsapp","pin":"<6 digits>"}'
```

### 5. Server settings (Northflank > service > Environment)
```env
WHATSAPP_ENABLED=true
WHATSAPP_PHONE_NUMBER_ID=<from step 3>
WHATSAPP_BUSINESS_ACCOUNT_ID=<from step 3>
WHATSAPP_ACCESS_TOKEN=<from step 4>
WHATSAPP_APP_SECRET=<app > App settings > Basic > App secret>
WHATSAPP_VERIFY_TOKEN=<any long random text you make up>
WHATSAPP_PUBLIC_NUMBER=+255XXXXXXXXX
APP_URL=https://safarisync.site
ALLOW_WHATSAPP_SIMULATOR=false
```
`WHATSAPP_GRAPH_VERSION` is optional (default `v25.0`; Meta switches old versions off about two years after release, for example v21.0 on 21 Jan 2027).

### 6. Webhook
1. In the app: WhatsApp > Configuration > Webhook > Edit.
2. Callback URL: `https://safarisync.site/api/whatsapp/webhook`. Verify token: the same text as `WHATSAPP_VERIFY_TOKEN`. Then Verify and save.
3. Under Webhook fields, subscribe to **messages**. It carries incoming messages and delivery reports.

### 7. Switch the app to Live
At the top of the app dashboard, change App mode from Development to **Live**. Meta asks for a privacy policy URL: use `https://safarisync.site/privacy`. In Development mode Meta does not send real people's messages to the webhook.

### 8. Check and submit templates
1. In TANEXPO: account menu > Money desk > **WhatsApp**. Every setting should be ticked and "The number at Meta" should show the number.
2. Tap **Submit to Meta**: the 3 templates go in, in English and Swahili. Approval usually takes minutes, sometimes up to a day.
3. Send `HELP` from your own phone to the TANEXPO number. The check should show "Webhook works" and you get the command list back.
4. Add a payment method: business.facebook.com > WhatsApp accounts > TANEXPO > Payment settings (any Visa/Mastercard, including a virtual or debit card). Without it, paid templates fail with error 131042.

Any send that fails is listed there and under Errors with what it means (for example 131030 "not on the allowed list" while you are still on the test number). Webhook posts are rejected in production until `WHATSAPP_APP_SECRET` is set, and then need a valid `X-Hub-Signature-256`.

### Templates (submitted from the admin desk)

Meta only allows free text within 24 hours of the operator's last message to us. Outside that window the server sends one of these templates. If a template is not approved, the message fails and is logged; it is never sent as free text. Each value appears once, in order, and no template starts or ends with a value (Meta rejects both).

| Name | Category | Body (English) |
| :--- | :--- | :--- |
| `tanexpo_new_lead` | Utility | `New TANEXPO request #{{1}} from {{2}}: {{3}} guests, {{4}}, date {{5}}. Reply ACCEPT {{6}} to respond.` |
| `tanexpo_weekly_digest` | Utility | `Your TANEXPO week: {{1}} new requests, {{2}} waiting for your reply, {{3}} trips in the next 7 days. Reply LEADS to see them.` |
| `tanexpo_reminder` | Utility | `TANEXPO reminder: {{1}}. Reply LEADS to see your open requests.` |

The Swahili bodies are in `server/whatsappMeta.ts`. They were written by a non-native speaker, like the bot replies; a native speaker should read them before operators see them.

## Linking an operator's number

**Live WhatsApp (the normal way):**
1. The operator opens the **WhatsApp** tab and taps **Connect WhatsApp**.
2. The tab shows a one-time code (`LINK ABCD-2345`, valid 30 minutes) and an "Open WhatsApp and send" button. The button opens WhatsApp with the message already typed to the TANEXPO number.
3. They send it from the phone they use for business. The number that sends the code is the number that gets linked, and the tab updates by itself.

The message proves the operator owns the number, opens the free 24-hour window, and needs no paid code message. Each code works once. A number can be linked to one business only. Staff accounts cannot link.

**Preview mode** keeps the older flow: enter a number, get a 6-digit code in the preview chat, and type it in.

## Preview mode (before Meta approval, and for demos)

With `WHATSAPP_ENABLED=false` no message leaves the server. Outside production, or in production with `ALLOW_WHATSAPP_SIMULATOR=true`, the WhatsApp tab shows a chat preview: the linking code appears there, alerts arrive there, and the operator can type commands or forward a sample customer message. Each operator can only act as their own number.

Turn `ALLOW_WHATSAPP_SIMULATOR` off once real WhatsApp is live: in preview mode the linking code is shown in the dashboard, so it does not prove the operator owns the number. (The flag has no effect while `WHATSAPP_ENABLED=true`.)

## Privacy

Logs and `notification_log` hold masked numbers only. `whatsapp_messages` stores the full number of the sender (needed to reply) and the message text. A customer's phone number is saved on a request only when it is written in the forwarded message.

## Tests

`npm test` runs two WhatsApp suites:
- `whatsapp` (24 checks): signed webhooks, linking, commands in both languages, forwarding, duplicates, isolation between operators, scheduled messages sent exactly once, the digest, and privacy of logs.
- `whatsapp-live` (14 checks): starts a server with `WHATSAPP_ENABLED=true` against a stand-in for Meta's Graph API. It covers linking by message, the exact payloads sent to Meta, delivery reports, Meta error codes in plain words, voice notes, the admin check and template submission.

Nothing has been sent through Meta itself yet. The first real check is step 8 above.
