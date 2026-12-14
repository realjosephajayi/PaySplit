# Architecture

_Filled in as each block lands. Block 1: ledger, split engine, schema, auth. Block 2: KYC, salary accounts, webhooks, split runs, transfers, Run Now, admin pay-in._

## Boundaries

```
apps/web  ──▶  packages/providers  ──▶  packages/core
   │                                       ▲
   └──────────▶  packages/db  ─────────────┘
```

- `packages/core` holds money, the double-entry ledger, the split engine and (from block 2) the provider ports (`VerificationProvider`, `PaymentProvider`). It imports nothing but itself, and ESLint fails the build if it does.
- `packages/providers` implements the ports for Dojah, Paystack and Resend.
- `packages/db` holds the Drizzle schema, migrations, the ledger store and the money operations (`src/ops`): KYC, salary receipt, split runs, transfers, Run Now and the admin pay-in. The operations take the ports as arguments, so they never import a provider.
- `apps/web` wires it together: pages, the admin area and the `/api/v1` routes, including the webhooks and the sweep endpoint.

## Money

Every amount is a `bigint` of kobo, in TypeScript and in Postgres. Percentages are integer basis points (1% = 100). There is no float anywhere on the money path.

## Split engine (`packages/core/src/split-engine.ts`)

`planSplit({ salaryKobo, availableKobo, rules })` is a pure function. It reads no clock, database or provider.

1. Keep only active rules. Reject invalid ones (priority outside 1–10, 0% or more than 100%, a zero fixed amount, two rules for one destination).
2. Sort by priority ascending, then `createdAt` (earlier first), then id.
3. For each rule, the requested amount is the fixed amount, or `floor(salary × bps / 10,000)` of the **original** salary.
4. If the requested amount fits in what is left, allocate all of it. Otherwise skip the rule as "Skipped — Insufficient Funds", recording requested and available amounts. There are no partial payments. Later rules are still tried.
5. Whatever is left is the remainder. It stays in the salary account.

Rounding always goes down to the kobo, so the total can never exceed the funds available. The engine re-checks that invariant and throws rather than return a plan that over-allocates.

`assertCanActivate(rule, activeRules)` refuses to activate or resume a percentage rule when the active percentage rules would add up to more than 100%, since they could never all be funded. Fixed amounts aren't checked at activation: the salary is unknown until it arrives, and the engine skips what doesn't fit.

## Ledger (`packages/core/src/ledger.ts`, `packages/db`)

| Account | Type | Holds |
| --- | --- | --- |
| `system:paystack:settlement` | asset | Cash PaySplit holds at Paystack |
| `user:<id>:salary` | liability | The user's salary account balance |
| `wallet:<id>` | liability | One wallet's balance |
| `user:<id>:transfer_clearing` | liability | Money committed to transfers awaiting Paystack's answer |

| Movement | Debit | Credit |
| --- | --- | --- |
| Salary received | settlement | salary |
| Wallet allocation | salary | wallet |
| Transfer sent (pending) | salary | clearing |
| Transfer succeeded | clearing | settlement |
| Transfer failed | clearing | salary |
| Transfer reversed after success | settlement | salary |

- Each journal has a unique reference derived from its source (for example `salary_received:paystack:<reference>`), so a replayed event collides instead of posting twice.
- Postgres enforces the rules again: a deferred trigger rejects any journal whose debits and credits differ, and triggers reject UPDATE, DELETE and TRUNCATE on journals and postings.
- Balances are never stored. They are summed from postings (`getBalances`).
- Pending transfers sit in clearing, so the salary balance is exactly the money free to allocate. Funds can't be split twice.

## Idempotency (FR-28)

| Guard | Constraint |
| --- | --- |
| One record per salary payment | `salary_payments (provider, provider_reference)` unique |
| One split run per salary payment | `split_executions (salary_payment_id)` unique |
| One automatic run per pay cycle | `split_executions (user_id, pay_cycle) WHERE trigger = 'automatic'` unique |
| One transfer per idempotency key | `transfers (idempotency_key)` unique; the key is sent as Paystack's transfer `reference` |
| Never two live transfers for one instruction | `transfers (allocation_id) WHERE status IN ('pending','retrying','success')` unique |
| One record per webhook event | `webhook_events (source, event_id)` unique. Paystack sends no event id, so the adapter derives one from the event type and object id |
| One journal per movement | `journals (reference)` unique |

## Auth (FR-01 to FR-03)

- Supabase Auth with email and password. Email confirmation is required before a session exists.
- Forms post to Server Actions, which validate with Zod (the same rules show live in the browser) and call Supabase from the server.
- `/auth/confirm` turns an emailed link into a session: `?code=` from the default templates (same browser) or `?token_hash=&type=` from custom templates (any browser).
- `src/proxy.ts` refreshes the session cookie on each request and redirects signed-out users away from app pages. Pages re-check the user with `supabase.auth.getUser()` before reading data.
- A trigger on `auth.users` creates the `profiles` row. The profile step saves country and an E.164 phone number validated for that country.

## Data access

Row-level security is enabled on every table with no policies, and the `anon` and `authenticated` roles have no grants. The browser can't query tables through the Supabase Data API at all. All reads and writes go through the app server, which scopes every query to the signed-in user.

## Providers (block 2)

`packages/core/src/ports.ts` defines the two ports. Statuses are normalised, so nothing outside the adapters sees a vendor's vocabulary.

| Port | Methods | Adapter |
| --- | --- | --- |
| `VerificationProvider` | `startKyc` (BVN or NIN lookup), `submitLiveness` (liveness plus selfie-to-record face match) | Dojah sandbox. Synchronous, so there is no KYC webhook. Any provider error is an error, never a pass. |
| `PaymentProvider` | `provisionSalaryAccount`, `listBanks`, `resolveAccount`, `createRecipient`, `transfer`, `getTransfer`, `handleWebhook` | Paystack test mode. There is no `payIn()`: Paystack can't credit a dedicated account by API, so test salaries are paid from Paystack's demo bank and arrive as `charge.success`. |

Transfer results are `pending`, `success`, `failed` or `uncertain`. A timeout, network error, 429 or 5xx is `uncertain`, never `failed`. A 4xx is only `failed` after `getTransfer` confirms Paystack has no record of that reference.

## KYC (FR-04 to FR-06)

1. Profile (country and phone) must be complete; Nigeria only in this version.
2. `POST /api/v1/kyc/identity` looks up the BVN or NIN. The number is stored sealed with AES-256-GCM (`KYC_ENCRYPTION_KEY`), and only the last four digits are ever shown. Status becomes In progress, or Action required if not found.
3. `POST /api/v1/kyc/liveness` sends a camera selfie to Dojah's liveness check and face match. Both must pass for Approved. After 5 failed attempts the status becomes Pending review.
4. On approval the salary account is created straight away (FR-07). If Paystack fails, KYC stays approved and the dashboard offers a retry.

The gate: every money action (activating or resuming a rule, a split run, Run Now, a transfer retry, an admin pay-in) locks the user's profile row inside its transaction and refuses unless `kyc_status = 'approved'`. A direct API call can't skip it, and a payment that arrives for an unverified user is recorded but never split.

## Salary in: the webhook (FR-07, FR-18, FR-28)

`POST /api/v1/webhooks/paystack`:

1. Verify `Paystack-Signature` (`t=…,v1=whk_…:hex`, HMAC-SHA512 of `t.rawBody` with the `whsec_` secret, within 5 minutes), or the legacy `X-Paystack-Signature` (HMAC-SHA512 of the body with the secret key). Unsigned or wrong: 401.
2. Derive the event id `<event>:<data.id>`, because Paystack sends none.
3. In one transaction: insert the event (unique on source and event id) and lock it. If it was already processed, stop: a repeat changes nothing. Otherwise apply it and mark it processed. If anything fails, the whole transaction rolls back, the error is stored on the event, and the 500 makes Paystack retry.
4. `charge.success` with channel `dedicated_nuban` → match the receiving account number → insert `salary_payments` (unique on the Paystack reference) → post `salary_received` → link a waiting admin pay-in → run the split.
5. Answer 200, then send beneficiary transfers with `after()`. The sweep sends any that didn't go out.

## Split runs (FR-18, FR-19)

`runSplitInTx` runs inside the webhook's or Run Now's transaction, with the profile row locked:

- It refuses if KYC isn't approved, the salary account isn't active, the payment already has a run, or (automatic only) the pay cycle already had an automatic run. A second salary in the same Lagos month is recorded and waits for Run Now.
- Free funds are the salary ledger balance. A run splits at most its own payment: `available = min(free salary balance, payment amount)`.
- `planSplit` makes the plan. Wallet allocations post salary → wallet at once. Beneficiary allocations create a pending transfer (attempt 1, its own idempotency key) and post salary → clearing, so the money can't be planned twice. Skipped rules are stored with requested and available amounts.
- Overall status comes from `executionStatus` and is recomputed whenever a transfer settles, fails or is reversed.

Run Now: `GET /api/v1/splits/run-now` previews the oldest unsplit payment and returns a SHA-256 hash of the plan. `POST` with that hash re-plans inside the transaction and refuses with `plan_changed` if anything differs, and with `conflict` if the payment was already split.

## Transfers (FR-28)

| Situation | What happens |
| --- | --- |
| First send | The request is counted before it goes out, so a crash leaves a record that the outcome is unknown. A 60-second lease stops two workers sending at once. |
| Paystack answers success | `transfer_settled` (clearing → settlement), allocation successful. |
| Paystack answers pending or OTP | Stays pending; the `transfer.success` or `transfer.failed` webhook settles it. |
| Timeout or 5xx | Marked `retrying`. Never re-sent blindly. |
| Sweep, or any resend | `getTransfer(key)` first. Found: apply Paystack's status. Not found: re-send with the same key, which Paystack treats as the same transfer. Unknown: wait. |
| Definite failure | `transfer_failed` (clearing → salary), so no wrong deduction stays. |
| Reversal after success | `transfer_reversed` (settlement → salary). |
| User retries a failed one | New attempt, new key, funded again from free salary funds; a partial unique index allows only one live attempt per allocation. |

Status changes follow allowed transitions (pending or retrying → success or failed; success → reversed), and each journal reference is unique per transfer. A webhook and an API answer arriving together, or a repeated webhook, can't settle or refund twice.

The sweep is `GET|POST /api/v1/cron/sweep` with `Authorization: Bearer CRON_SECRET`: daily from Vercel Cron, and every 15 minutes from the GitHub Actions workflow once `SWEEP_URL` and `CRON_SECRET` are set.

## Admin (FR-29, FR-30, FR-32)

- Admins are rows in `admin_users`, added by hand in SQL. `/admin/sign-in` signs in with Supabase, then signs a non-admin straight back out. Both outcomes go to the audit log.
- The overview counts users and confirmed salary (test mode shown separately). Only verified users with an active salary account can get a pay-in.
- A test pay-in records the admin, user and amount, then shows the account to pay from Paystack's demo bank. The `charge.success` that follows is linked to it, and the page shows the split breakdown once the webhook has been processed. It never shows success before that.

## Audit log

`audit_events` is append-only (a trigger rejects UPDATE, DELETE and TRUNCATE). It records KYC steps, rule changes, salary receipts, runs, transfer outcomes, retries and admin actions. It never stores full identity or account numbers.
