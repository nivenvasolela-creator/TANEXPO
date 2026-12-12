# Payments: how they work

Status (2026-12-12): the code is built and tested against a **test payment company** (`mock`).
The AzamPay connection was checked against AzamPay's official API spec
(developerdocs.azampay.co.tz, `/tanzania/v1/schema.json`) and its sandbox endpoints answer as
expected, but it has **not** been run with real sandbox keys yet: nothing real has moved. Do not switch on `PAYMENTS_MODE=live` until the sandbox checklist at the bottom is done.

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
| `AZAMPAY_API_KEY` | Optional, sent as `X-API-Key` if AzamPay gives you one |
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
