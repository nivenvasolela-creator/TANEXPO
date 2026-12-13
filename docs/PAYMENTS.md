# Payments: how they work

Status (2026-12-12): the code is built and tested against a **test payment company** (`mock`).
The AzamPay connection was checked against AzamPay's official API spec
(developerdocs.azampay.co.tz, `/tanzania/v1/schema.json`) and its sandbox endpoints answer as
expected. With real sandbox keys (2026-12-12): login works, checkout requests are accepted
(`success: true`, ~36-38 s per request), and a callback in AzamPay's documented format marks the
booking paid. Not yet seen: a callback sent by AzamPay itself (it goes to the deployed site).
Nothing real has moved. Do not switch on `PAYMENTS_MODE=live` until the sandbox checklist at the bottom is done.

## The idea in one picture

```
Traveler phone ──(push prompt, PIN)──> Payment company (AzamPay) ──callback──> TANEXPO server
                                                                                 │
                                    booking total = TANEXPO fee + operator share │ (fixed when the booking is made)
                                                                                 ▼
                                             ledger: fee -> platform_fee_revenue, share -> operator_payable
                                                                                 │
                                                         payout to the operator's saved M-Pesa / bank account
```

Two tracks from one payment: TANEXPO's cut is recorded as revenue; the operator's share is paid
out straight away to the account they saved under Financials > Payout account. If they have not
saved one yet, the payout waits (`waiting_for_account`) and goes out the moment they save it.

## Step by step

1. **Booking first.** The traveler accepts a quote; the server creates the booking with
   `paymentStatus: 'awaiting_payment'`. The server sets the amount, fee and operator share; the phone never sends an amount.
2. **Payment request.** `POST /api/payments/intents` with `{ bookingId, rail, msisdn }` and an
   `Idempotency-Key` header. Only the traveler who owns the booking (or admin) may start one. The
   same key returns the same request, so a double tap or a retry on a bad network never charges twice.
   While one request waits on the phone (2 minutes), a second is refused.
3. **The phone.** The payment company sends the PIN prompt. The app shows "Approve on your phone" and
   checks `GET /api/payments/intents/:id` every 3 seconds for up to 3 minutes.
4. **The callback.** The payment company calls `POST /api/payments/webhook/<gateway>/<token>`. The server:
   - checks the secret token in the URL, plus AzamPay's RSA signature (SHA-256 over
     utilityref+externalreference+transactionstatus+operator, public key from
     `/azampay/v1/public-key`, cached 24h; required when `AZAMPAY_ENV=production`), or the HMAC signature (mock);
   - stores the event first, so a repeated callback changes nothing;
   - ignores a late "failed" after a success;
   - marks the payment `needs_review` if the amount paid differs from the amount due;
   - marks it `duplicate_paid` (and books a refund in the ledger) if the booking was already paid.
5. **Success** writes, in one database transaction: a balanced ledger entry
   (Dr `gateway_cash` / Cr `operator_payable` + Cr `platform_fee_revenue`), the booking as paid, a
   transaction row for Financials, and a payout row.
6. **Payout.** Sent right after the commit. When the payout succeeds, the ledger records Dr `operator_payable` / Cr `gateway_cash`
   and the operator's transaction shows Paid. Failed payouts are retried by the scheduler (up to 5 tries).
   With AzamPay, automatic payouts are **off** (`manual`) until AzamPay confirms disbursement or split settlement.

## Sandbox findings (2026-12-12)

- The app name must match exactly, including spaces (TANEXPO's is registered as `"TANEXPO "`).
  Login tries the name as given, trimmed, and trimmed + one space.
- The checkout call takes ~36-38 s. It runs in the background: the traveler gets an answer within
  8 s and sees "Approve on your phone". Only a clear refusal (4xx / `success:false`) marks the
  payment failed; timeouts keep it waiting for the callback.
- The portal's "Token" is the `X-API-Key` (`AZAMPAY_API_KEY`).
- `GET /azampay/v1/public-key` returns 404 on the sandbox. Sandbox callbacks are then guarded by
  the secret URL token; in production a callback must carry a verifiable signature
  (`AZAMPAY_PUBLIC_KEY` can hold the key if AzamPay gives it to you directly).

## Limits

- AzamPay mobile-money checkout accepts at most **5,000,000 TZS per payment**. Larger bookings are
  refused with a clear message for now; deposits/instalments are a later build.
- AzamPay has a disburse API, but it needs a checksum whose fields AzamPay gives each merchant, so
  payouts stay `manual` until that is agreed with them.

## Settings (server environment)

| Variable | Meaning |
| --- | --- |
| `PAYMENTS_GATEWAY` | `none` (default: no online checkout, old demo flow), `mock` (test money, approve/decline buttons), `azampay` |
| `PAYMENTS_MODE` | `simulated` (default) or `live`. `live` + `mock` refuses to start. `live` + `azampay` needs `AZAMPAY_ENV=production`. |
| `MOCK_PAYMENTS_SECRET` | Signs mock callbacks. Random per start if unset. |
| `AZAMPAY_ENV` | `sandbox` (default) or `production` |
| `AZAMPAY_APP_NAME`, `AZAMPAY_CLIENT_ID`, `AZAMPAY_CLIENT_SECRET` | From the AzamPay developer portal. Secrets: set them in Northflank, never in git. |
| `AZAMPAY_API_KEY` | The portal's "Token", sent as `X-API-Key` |
| `AZAMPAY_PUBLIC_KEY` | Optional PEM key for callback signatures, if AzamPay gives it directly (`\n` allowed) |
| `PAYMENTS_WEBHOOK_TOKEN` | 24+ random characters; part of the callback URL |

Callback URL to give AzamPay: `https://safarisync.site/api/payments/webhook/azampay/<PAYMENTS_WEBHOOK_TOKEN>`

To demo the full flow with test money on the live site: set `PAYMENTS_GATEWAY=mock` on Northflank.

## Admin and operator views

- `GET /api/payments/ledger` (admin): balance per ledger account. It must always balance to zero.
- `GET /api/payments/payouts` (operator: own payouts; admin: all). Account numbers are masked.

## Tests

`scripts/payments-test.mjs` (40 checks, part of `npm test`, runs with `PAYMENTS_GATEWAY=mock`):
idempotency, ownership, forged callback, amount mismatch, duplicate and out-of-order callbacks,
payout waiting for an account, retry after decline, already paid, ledger balance.

## Before real money (AzamPay sandbox checklist)

1. Sandbox keys in the server env (Northflank secrets, never git); run a sandbox payment and
   confirm the callback arrives and verifies (`server/payments/gateways.ts`).
2. Pay in the sandbox with each network; send the same callback twice and out of order.
3. Ask AzamPay (and PayIn / Flutterwave): split settlement or disbursement API for TZS mobile money?
   Fees? Settlement time? Then turn on automatic payouts in the adapter.
4. A lawyer on whether briefly holding the operator's share needs a licence (Bank of Tanzania).
5. A second sign-in factor for operator and admin accounts before live money (CLAUDE.md section 6).
6. Rotate any secret that was ever pasted in chat.

## Deposits, refunds, plans and Sponsored spots (2026-12-13)

- **Deposit or full**: `POST /api/payments/intents` takes `choice: "deposit" | "full"`. A deposit (30%) is only possible as the first payment; every later payment is the balance (split into several pushes above the 5,000,000 TZS mobile-money limit). Fee and operator share are taken in proportion and the last part takes the remainder, so totals match the booking exactly. The booking keeps `paidTZS`, `paidFeeTZS` and `paymentStatus` (`deposit_paid`, then `paid`). Each part creates its own transaction record and payout.
- **Cancelling**: `GET /api/bookings/:id/cancellation-quote` says what comes back before anything changes. On cancel, the refund is journalled (fee revenue and operator payable debited, `refunds_payable` credited), unsent payouts are reduced or cancelled, and a `refunds` row waits on the admin Money desk. The admin sends the money by mobile money and records the reference (`POST /api/admin/refunds/:id/paid`), which journals `refund_paid`. If the operator was already paid, the desk shows what they owe.
- **Late payments**: money arriving for a cancelled or already-paid booking is marked `duplicate_paid` and queued as a refund automatically.
- **Plans and Sponsored spots** use the same payment flow with `purpose: "subscription" | "promotion"`; income goes to `platform_subscription_revenue` / `platform_promotion_revenue`. A Sponsored payment that arrives after both spots were taken is refunded.
- **Payouts by hand**: until AzamPay gives the disburse checksum fields, payouts wait on the Money desk with the operator's full account; download them as CSV for a bulk upload, then mark each sent with its reference.

## Pay links (2026-12-13)

- `POST /api/leads/:id/pay-link` (operator or admin; needs a quote) returns a link `/pay/<token>`, a ready message (English or Swahili) and a `wa.me` link to send it from the operator's own WhatsApp. The token is random (18 bytes), stored on the lead, and reused.
- `GET /api/pay/:token` is public but shows only the quote, package, date, group size, operator name and the customer's first name. `POST /api/pay/:token/claim` (signed-in traveler) attaches the request to that account; a link already claimed by someone else answers 403.
- The traveler then books and pays exactly as with any quote: the server takes the amount from the stored quote, never from the link or the browser. A quoted custom request with no package can be booked too (charged at the quote total).

## Payments made outside TANEXPO (2026-12-13)

Most travelers will still pay operators in cash, by bank transfer or M-Pesa to the operator's own number. The operator records it on the booking (Bookings > Record a payment: amount, method, reference, date). Nothing changes until an admin checks it in Money desk > **Paid to operators** and approves it. Operators can never settle their own bookings.

Approval, in one transaction: adds the amount to the booking's paid totals (deposit or full; the trip can then be completed and reviewed), books TANEXPO's fee on that part as owed by the operator (`operator_payable:<id>` debit, `platform_fee_revenue` credit; no cash account moves because the money is with the operator), adds a "Received by operator" record to the operator's Financials, and writes an `audit_log` row. The fee is in proportion to the part; the part that completes the booking takes exactly what is left, so the total fee equals the booking's fee.

Rules: amount in whole shillings, never more than what is still unpaid (counting payments waiting to be checked); a reference is required except for cash; one reference cannot be used twice by the same operator; date not in the future; rejecting needs a reason; a waiting payment can be withdrawn by the operator. Money desk > Payouts & refunds shows how much each operator owes. Collecting that fee (netting it against payouts, or an invoice) is not automated yet. Tests: `scripts/recovery-test.mjs` (first half).
