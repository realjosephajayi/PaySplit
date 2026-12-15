# Tool choices

[PaySplit overview](../README.md) · [Architecture](architecture.md)

The most important design choice was to keep the split calculation independent of the payment provider. A salary can arrive through a dedicated account or a test checkout. Once the server verifies the payment, both routes use the same allocation rules and ledger.

## Development workspace and source hosting

| Choice | Why it fits PaySplit |
| --- | --- |
| Manus Sandbox on Linux | An isolated cloud workspace for repository edits and app review, separate from the user's personal computer. |
| GitHub public repository | Makes the source and setup documentation available for assessment and keeps changes reviewable. GitHub Actions runs automated checks. |

## Application and interface

| Choice | Why it fits PaySplit |
| --- | --- |
| TypeScript on Node.js 22 | The API, database operations and split engine share types for money, payment events and transfer outcomes. |
| pnpm workspaces | The web app and three packages share a lockfile. A single command runs checks across the workspace. |
| Next.js 16 App Router and React | One deployment serves employee pages, the admin console and the API. Server code checks access before fetching records. Client components handle interactive forms and previews. |
| Tailwind CSS 4 | Shared design tokens and components give forms, status badges and dialogs consistent spacing, colours and focus states. |
| Zod 4 and libphonenumber-js | Zod validates request bodies. Phone validation uses the selected country and stores numbers in international E.164 format. |

## Money and persistence

The [core package](../packages/core/src) uses TypeScript without a web framework. Its [provider interfaces](../packages/core/src/ports.ts) describe what PaySplit needs from a provider. The [adapters](../packages/providers/src) translate vendor requests and responses, which lets tests substitute predictable outcomes for timeouts and failures.

| Choice | Why it fits PaySplit |
| --- | --- |
| Integer kobo and basis points | A naira contains 100 kobo and a percentage point contains 100 basis points. Integer arithmetic lets the engine round down consistently and leave the exact remainder in the salary account. |
| Double-entry ledger | Each movement produces balanced postings. Calculating balances from those postings gives an auditable history and avoids a second balance that could drift. |
| Supabase Postgres | Transactions keep related updates together. Database constraints reject duplicate credits and split runs, and triggers enforce journal balance. |
| Drizzle ORM and postgres.js | Typed queries share the schema with the application. SQL migrations make database changes reviewable and repeatable. |
| Supabase session pooler | The app and migration job use port 5432. During deployment testing, the transaction pooler caused queries to stall until the function timed out. |

## Identity and payments

**Supabase Auth** handles signup, email confirmation, sign-in and password recovery. The server uses `@supabase/ssr` to read the session and checks the admin role before permitting admin operations. Authentication emails use the sender configured in Supabase. The dashboard shows account and split updates, while payment event emails remain outstanding.

**Dojah sandbox** provides an integration path for BVN or NIN lookup and selfie verification. The server enforces the identity gate. Node’s crypto module uses AES-256-GCM to protect the identity number between verification steps. Simulated responses let the workflow run without establishing real identity assurance.

**Paystack test mode** supports bank resolution, checkout, signed payment events and beneficiary transfers. The demo business could create a customer but could not provision a dedicated account, so an admin can start a tagged test checkout. The server validates the signature, customer, amount and pending request reference before accepting a checkout. A cancelled request cannot credit a later checkout.

PaySplit sends the transfer’s idempotency key as its Paystack reference. If a response is lost, the [reconciliation job](../packages/db/src/ops/transfers.ts) checks the reference before deciding whether to resend. This distinction matters because a timeout can occur after the provider has accepted the transfer.

## Verification and deployment

| Choice | What it covers |
| --- | --- |
| Vitest | Runs core arithmetic, allocation, provider, database and web regression tests in TypeScript. |
| PGlite | Runs PostgreSQL migrations and integration tests in an isolated database, including duplicate payments, cancellation and uncertain transfers. |
| React server rendering and jsdom | Server rendering checks signed currency amounts. jsdom exercises the cancellation dialog, including dismissal, confirmation and recovery after an API error. |
| Vercel | Hosts the Next.js app, API and webhook endpoint together. The deployment schedules a daily reconciliation run. |
| GitHub Actions | Runs lint, type checking and tests before configured migrations on main. A separate workflow schedules reconciliation every 15 minutes when its URL and secret are configured. |
| Application logs | Server logs help diagnose API and webhook failures. External error monitoring remains outstanding. |

See the [known gaps](../README.md#known-gaps) for the remaining assessment limitations.
