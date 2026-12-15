# PaySplit

## Required submission materials

- **Demo video:** [Watch the PaySplit demo](https://drive.google.com/file/d/1tBa9227ahKgu4uXIGw2-r-EGtJugKeKU/view?usp=drivesdk)
- **Required tool-choice writeup:** [Tools, sandboxes, platforms, languages, frameworks, and reasons](docs/tool-choice.md)

[![CI](https://github.com/realjosephajayi/PaySplit/actions/workflows/ci.yml/badge.svg)](https://github.com/realjosephajayi/PaySplit/actions/workflows/ci.yml)

PaySplit lets employees decide where their salary goes before payday. Once Paystack confirms a deposit, PaySplit applies the employee’s rules in priority order, moves money into savings wallets, sends transfers to beneficiaries and leaves the remainder in the salary account.

[Live app](https://paysplit-zeta.vercel.app) · [Admin sign-in](https://paysplit-zeta.vercel.app/admin/sign-in) · [Tool choices](docs/tool-choice.md) · [Architecture](docs/architecture.md)

This Talent Nation assessment runs in **Paystack test mode and the Dojah sandbox**. The demo uses Paystack checkout because the test business could create customers but could not provision dedicated account numbers. Admin access requires a separate role.

## How a ₦600,000 salary splits

The [database integration tests](packages/db/src/ops.test.ts) use this example. The employee has four active rules and enough money to fund each one.

| Priority | Destination | Rule | Allocation | Salary remaining |
| ---: | --- | --- | ---: | ---: |
| 1 | Investments wallet | 10% of salary | ₦60,000 | ₦540,000 |
| 2 | Mum’s bank account | Fixed | ₦100,000 | ₦440,000 |
| 3 | Brother’s bank account | Fixed | ₦50,000 | ₦390,000 |
| 4 | Savings wallet | Fixed | ₦200,000 | ₦190,000 |

The two wallets receive ₦260,000, beneficiary transfers account for ₦150,000 and ₦190,000 stays in the salary account. A transfer can still be pending after the split allocates the money. The receipt shows the outcome for each destination.

The [split engine](packages/core/src/split-engine.ts) processes priorities 1 through 10. Earlier rules win ties. Percentage rules always use the original salary and round down to a whole kobo. If the remaining salary cannot cover a rule in full, the engine skips it and considers the next rule.

## Try the workflow

1. Sign up, verify your email and complete your profile. For the Nigerian sandbox flow, choose Nigeria and use a Dojah test NIN or BVN, then complete the selfie step. The server requires approval before you can activate rules.
2. On the dashboard, choose **Create my salary account** if prompted. Create a wallet, add a bank beneficiary and activate your split rules. The example above uses two of each.
3. As an administrator, open **Manage Users**, select the verified employee and start a test salary pay-in. Complete the Paystack test checkout using the test details shown on the page.
4. Wait for the signed payment event. The admin page shows the split after processing. If you closed checkout without paying, select **Cancel pay-in** and confirm. **Keep pay-in** leaves the request open.
5. As the employee, check the dashboard balances, open a receipt in **Transactions** and export a CSV statement. The export respects the active filters.

Only one payment per user and pay cycle triggers an automatic split. If another salary arrives in that cycle, use **Run Now** to preview and confirm a split for the eligible payment. A payment that has already been split cannot be split again.

## Run locally

Use Node.js 22.12 or later and pnpm 10. The root package pins pnpm 10.28.0. Run the following commands from the repository root in Bash or Git Bash.

```bash
corepack enable
pnpm install --frozen-lockfile
cp -n .env.example apps/web/.env.local
```

The copy command preserves an existing local file. The example includes placeholders for Resend and Sentry that this build does not use. Fill in the settings below in `apps/web/.env.local` before starting the app. A Vercel deployment has its own environment, so local development needs a separate configuration.

| Purpose | Variables | Setup |
| --- | --- | --- |
| Sign-in | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Use the project URL and publishable key from the same Supabase project. |
| Database | `DATABASE_URL`, `DATABASE_URL_DIRECT` | Use the Supabase **Session pooler** on port **5432** for the app and migrations. The transaction pooler caused timeouts in this deployment. |
| Redirects | `NEXT_PUBLIC_APP_URL` | Use the app origin for the environment, or leave it unset locally to use the request origin. |
| Identity | `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `KYC_ENCRYPTION_KEY` | Use sandbox credentials and a stable, base64-encoded 32-byte encryption key. The Dojah adapter defaults to the sandbox. |
| Payments | `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_SECRET` | Use test credentials and the matching webhook signing secret. |
| Scheduled reconciliation | `CRON_SECRET` | Configure the same secret on the deployed app and the scheduled caller. |

Keep secrets out of Git. Values prefixed with `NEXT_PUBLIC_` are visible to the browser. Using the deployment’s database locally means local writes change the same data. Use an isolated test project for development when possible.

### Set up Supabase

1. Enable email confirmation in Supabase Auth. Add the deployed origin and `http://localhost:3000/**` to the allowed redirects as appropriate. Set the site URL to the origin used for sign-in. The signup form requires 8 to 72 characters with uppercase and lowercase letters, digits and symbols.
2. Run the migrations against the intended test database, then start the app.

```bash
pnpm db:migrate
pnpm dev
```

Open [localhost:3000](http://localhost:3000). To grant admin access on your own test project, register and verify a user first. Replace the example address below with that user’s address in the Supabase SQL editor.

```sql
insert into admin_users (user_id)
select id from auth.users where email = 'you@example.com'
on conflict do nothing;
```

### Connect Paystack

Point the Paystack test webhook to the publicly reachable app at `/api/v1/webhooks/paystack`. A local browser redirect alone cannot confirm a salary. The webhook handler verifies the signature and processes the payment against the database configured for that endpoint.

- **Test checkout.** If dedicated account creation fails but the Paystack customer exists, the admin flow opens a tagged test checkout. PaySplit checks the customer, payment reference and amount against an awaiting request. Cancelling records the admin action in PaySplit. An external checkout tab can remain open, so close it without paying. A delayed confirmation for the cancelled request cannot satisfy a replacement request.
- **Dedicated account.** If the business supports provisioning, use [Paystack’s demo bank](https://demobank.paystackintegrations.com/) and the details shown on the admin page to pay into the assigned test account.

## Engineering and verification

| Location | Responsibility |
| --- | --- |
| [apps/web](apps/web) | Next.js pages, admin console, authentication and API routes |
| [packages/core](packages/core) | Integer kobo arithmetic, balanced journals, allocation rules and provider interfaces |
| [packages/db](packages/db) | Schema, migrations, transactional operations, audit records and reconciliation |
| [packages/providers](packages/providers) | Paystack and Dojah integrations and identity encryption |

PaySplit represents money as integer kobo using `bigint` and calculates balances from ledger postings. Database constraints prevent duplicate salary credits and split runs. If a transfer outcome is uncertain, the reconciliation job checks Paystack before resending with the same reference.

The assessment build passes **205 tests** across core (114), database (50), providers (35) and web (6). Run all three checks from the repository root. The tests use PGlite for database migrations and integration cases, so they require no live database credentials.

```bash
pnpm lint
pnpm typecheck
pnpm test
```

Use `pnpm build` for a production build and `pnpm db:generate` after schema changes. The [CI workflow](.github/workflows/ci.yml) checks the workspace and runs migrations on successful pushes to `main` when the `DATABASE_URL_DIRECT` secret is configured. The [scheduled workflow](.github/workflows/sweep.yml) needs the `SWEEP_URL` variable pointing to `/api/v1/cron/sweep` on the deployment and the matching `CRON_SECRET`.

## Known gaps

- **Provider access.** The assessment demonstrates checkout and test transfers. Live settlement and dedicated account provisioning for the demo business remain unverified.
- **Identity checks.** Verification currently covers Nigeria. The browser rejects blank or very dark selfies, but Dojah’s simulated responses can approve an unrelated face. The demo cannot establish real identity or liveness.
- **Email and notifications.** The dashboard shows onboarding and split updates. Separate emails for completed splits and failed transfers are outstanding. If the project uses Supabase’s default sender, configure custom SMTP before inviting reviewers outside the project team.
- **Settings.** The profile step is available. The complete user and admin settings screens from the designs are outstanding.
- **Operations.** [GET /api/health](https://paysplit-zeta.vercel.app/api/health) reports service status and time without checking the database. A database health check, generated OpenAPI document, dedicated application rate limits and external error monitoring remain outstanding.
