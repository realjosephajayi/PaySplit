CREATE TYPE "public"."account_purpose" AS ENUM('provider_settlement', 'user_salary', 'user_wallet', 'transfer_clearing');--> statement-breakpoint
CREATE TYPE "public"."account_type" AS ENUM('asset', 'liability');--> statement-breakpoint
CREATE TYPE "public"."allocation_method" AS ENUM('fixed', 'percentage');--> statement-breakpoint
CREATE TYPE "public"."allocation_status" AS ENUM('pending', 'successful', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."beneficiary_category" AS ENUM('family', 'personal', 'rent', 'utilities', 'education', 'bills', 'other');--> statement-breakpoint
CREATE TYPE "public"."destination_type" AS ENUM('wallet', 'beneficiary');--> statement-breakpoint
CREATE TYPE "public"."execution_status" AS ENUM('pending', 'successful', 'partially_completed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."journal_kind" AS ENUM('salary_received', 'wallet_allocation', 'transfer_initiated', 'transfer_settled', 'transfer_failed', 'transfer_reversed', 'wallet_to_salary');--> statement-breakpoint
CREATE TYPE "public"."kyc_status" AS ENUM('not_started', 'in_progress', 'pending_review', 'action_required', 'approved', 'rejected', 'reverification_required');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('paystack');--> statement-breakpoint
CREATE TYPE "public"."posting_direction" AS ENUM('debit', 'credit');--> statement-breakpoint
CREATE TYPE "public"."rule_status" AS ENUM('draft', 'active', 'paused');--> statement-breakpoint
CREATE TYPE "public"."salary_account_status" AS ENUM('pending', 'active', 'failed', 'deactivated');--> statement-breakpoint
CREATE TYPE "public"."salary_payment_status" AS ENUM('confirmed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."skip_reason" AS ENUM('insufficient_funds', 'zero_amount');--> statement-breakpoint
CREATE TYPE "public"."split_trigger" AS ENUM('automatic', 'manual');--> statement-breakpoint
CREATE TYPE "public"."transfer_status" AS ENUM('pending', 'retrying', 'success', 'failed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."wallet_category" AS ENUM('savings', 'emergency', 'rent', 'bills', 'education', 'travel', 'investment', 'other');--> statement-breakpoint
CREATE TYPE "public"."webhook_source" AS ENUM('paystack', 'dojah');--> statement-breakpoint
CREATE TABLE "beneficiaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"category" "beneficiary_category" NOT NULL,
	"bank_code" varchar(10) NOT NULL,
	"bank_name" text NOT NULL,
	"account_number" char(10) NOT NULL,
	"account_name" text NOT NULL,
	"narration" varchar(100),
	"provider" "payment_provider" NOT NULL,
	"provider_recipient_code" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "beneficiaries_id_user_key" UNIQUE("id","user_id"),
	CONSTRAINT "beneficiaries_provider_recipient_key" UNIQUE("provider","provider_recipient_code"),
	CONSTRAINT "beneficiaries_account_number_nuban" CHECK ("beneficiaries"."account_number" ~ '^[0-9]{10}$')
);
--> statement-breakpoint
ALTER TABLE "beneficiaries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "journals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"kind" "journal_kind" NOT NULL,
	"description" text NOT NULL,
	"user_id" uuid NOT NULL,
	"salary_payment_id" uuid,
	"split_execution_id" uuid,
	"split_allocation_id" uuid,
	"transfer_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journals_reference_key" UNIQUE("reference"),
	CONSTRAINT "journals_reference_format" CHECK ("journals"."reference" ~ '^[a-z_]+:[A-Za-z0-9:_.-]{1,180}$')
);
--> statement-breakpoint
ALTER TABLE "journals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"type" "account_type" NOT NULL,
	"purpose" "account_purpose" NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"user_id" uuid,
	"wallet_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_accounts_code_key" UNIQUE("code"),
	CONSTRAINT "ledger_accounts_owner" CHECK (CASE "ledger_accounts"."purpose"
            WHEN 'provider_settlement' THEN "ledger_accounts"."user_id" IS NULL AND "ledger_accounts"."wallet_id" IS NULL
            WHEN 'user_wallet' THEN "ledger_accounts"."user_id" IS NOT NULL AND "ledger_accounts"."wallet_id" IS NOT NULL
            ELSE "ledger_accounts"."user_id" IS NOT NULL AND "ledger_accounts"."wallet_id" IS NULL END)
);
--> statement-breakpoint
ALTER TABLE "ledger_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ledger_postings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"journal_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" "posting_direction" NOT NULL,
	"amount_kobo" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_postings_amount_positive" CHECK ("ledger_postings"."amount_kobo" > 0)
);
--> statement-breakpoint
ALTER TABLE "ledger_postings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"first_name" varchar(60) NOT NULL,
	"last_name" varchar(60) NOT NULL,
	"country" char(2),
	"phone_e164" varchar(16),
	"profile_completed_at" timestamp with time zone,
	"kyc_status" "kyc_status" DEFAULT 'not_started' NOT NULL,
	"expected_salary_day" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profiles_country_iso2" CHECK ("profiles"."country" ~ '^[A-Z]{2}$'),
	CONSTRAINT "profiles_phone_e164" CHECK ("profiles"."phone_e164" ~ '^\+[1-9][0-9]{6,14}$'),
	CONSTRAINT "profiles_completed_needs_fields" CHECK ("profiles"."profile_completed_at" IS NULL OR ("profiles"."country" IS NOT NULL AND "profiles"."phone_e164" IS NOT NULL)),
	CONSTRAINT "profiles_salary_day" CHECK ("profiles"."expected_salary_day" BETWEEN 1 AND 31)
);
--> statement-breakpoint
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "salary_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"status" "salary_account_status" DEFAULT 'pending' NOT NULL,
	"provider_customer_code" text,
	"provider_account_id" text,
	"account_number" varchar(10),
	"account_name" text,
	"bank_name" text,
	"bank_slug" text,
	"failure_reason" text,
	"activated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_accounts_id_user_key" UNIQUE("id","user_id"),
	CONSTRAINT "salary_accounts_provider_account_number_key" UNIQUE("provider","account_number"),
	CONSTRAINT "salary_accounts_provider_account_id_key" UNIQUE("provider","provider_account_id"),
	CONSTRAINT "salary_accounts_provider_customer_key" UNIQUE("provider","provider_customer_code"),
	CONSTRAINT "salary_accounts_account_number_nuban" CHECK ("salary_accounts"."account_number" ~ '^[0-9]{10}$'),
	CONSTRAINT "salary_accounts_active_has_details" CHECK ("salary_accounts"."status" <> 'active' OR ("salary_accounts"."account_number" IS NOT NULL AND "salary_accounts"."account_name" IS NOT NULL AND "salary_accounts"."bank_name" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "salary_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "salary_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"salary_account_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_reference" text NOT NULL,
	"provider_transaction_id" text,
	"amount_kobo" bigint NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"pay_cycle" char(7) NOT NULL,
	"status" "salary_payment_status" DEFAULT 'confirmed' NOT NULL,
	"sender_name" text,
	"sender_bank" text,
	"paid_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_payments_provider_reference_key" UNIQUE("provider","provider_reference"),
	CONSTRAINT "salary_payments_provider_transaction_key" UNIQUE("provider","provider_transaction_id"),
	CONSTRAINT "salary_payments_amount_positive" CHECK ("salary_payments"."amount_kobo" > 0),
	CONSTRAINT "salary_payments_currency_ngn" CHECK ("salary_payments"."currency" = 'NGN'),
	CONSTRAINT "salary_payments_pay_cycle_format" CHECK ("salary_payments"."pay_cycle" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "salary_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "split_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"execution_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"rule_id" uuid NOT NULL,
	"rule_name" text NOT NULL,
	"destination_type" "destination_type" NOT NULL,
	"wallet_id" uuid,
	"beneficiary_id" uuid,
	"destination_name" text NOT NULL,
	"method" "allocation_method" NOT NULL,
	"amount_kobo" bigint,
	"percent_bps" integer,
	"priority" smallint NOT NULL,
	"requested_kobo" bigint NOT NULL,
	"available_kobo" bigint NOT NULL,
	"allocated_kobo" bigint NOT NULL,
	"status" "allocation_status" NOT NULL,
	"skip_reason" "skip_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "split_allocations_position_key" UNIQUE("execution_id","position"),
	CONSTRAINT "split_allocations_rule_key" UNIQUE("execution_id","rule_id"),
	CONSTRAINT "split_allocations_skip_reason" CHECK (("split_allocations"."status" = 'skipped') = ("split_allocations"."skip_reason" IS NOT NULL)),
	CONSTRAINT "split_allocations_amounts" CHECK ("split_allocations"."requested_kobo" >= 0 AND "split_allocations"."available_kobo" >= 0
       AND CASE WHEN "split_allocations"."status" = 'skipped' THEN "split_allocations"."allocated_kobo" = 0
                ELSE "split_allocations"."allocated_kobo" = "split_allocations"."requested_kobo" AND "split_allocations"."allocated_kobo" > 0 AND "split_allocations"."allocated_kobo" <= "split_allocations"."available_kobo" END)
);
--> statement-breakpoint
ALTER TABLE "split_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "split_executions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"salary_payment_id" uuid NOT NULL,
	"trigger" "split_trigger" NOT NULL,
	"reference" text NOT NULL,
	"pay_cycle" char(7) NOT NULL,
	"base_kobo" bigint NOT NULL,
	"available_kobo" bigint NOT NULL,
	"total_allocated_kobo" bigint NOT NULL,
	"total_to_wallets_kobo" bigint NOT NULL,
	"total_to_beneficiaries_kobo" bigint NOT NULL,
	"remainder_kobo" bigint NOT NULL,
	"status" "execution_status" DEFAULT 'pending' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "split_executions_reference_key" UNIQUE("reference"),
	CONSTRAINT "split_executions_salary_payment_key" UNIQUE("salary_payment_id"),
	CONSTRAINT "split_executions_base_positive" CHECK ("split_executions"."base_kobo" > 0),
	CONSTRAINT "split_executions_available_nonnegative" CHECK ("split_executions"."available_kobo" >= 0),
	CONSTRAINT "split_executions_remainder_nonnegative" CHECK ("split_executions"."remainder_kobo" >= 0),
	CONSTRAINT "split_executions_totals_add_up" CHECK ("split_executions"."total_allocated_kobo" = "split_executions"."total_to_wallets_kobo" + "split_executions"."total_to_beneficiaries_kobo"
       AND "split_executions"."total_allocated_kobo" + "split_executions"."remainder_kobo" = "split_executions"."available_kobo")
);
--> statement-breakpoint
ALTER TABLE "split_executions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "split_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"destination_type" "destination_type" NOT NULL,
	"wallet_id" uuid,
	"beneficiary_id" uuid,
	"method" "allocation_method" NOT NULL,
	"amount_kobo" bigint,
	"percent_bps" integer,
	"priority" smallint NOT NULL,
	"status" "rule_status" DEFAULT 'draft' NOT NULL,
	"activated_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "split_rules_priority_range" CHECK ("split_rules"."priority" BETWEEN 1 AND 10),
	CONSTRAINT "split_rules_one_destination" CHECK (("split_rules"."destination_type" = 'wallet' AND "split_rules"."wallet_id" IS NOT NULL AND "split_rules"."beneficiary_id" IS NULL)
       OR ("split_rules"."destination_type" = 'beneficiary' AND "split_rules"."beneficiary_id" IS NOT NULL AND "split_rules"."wallet_id" IS NULL)),
	CONSTRAINT "split_rules_one_allocation" CHECK (("split_rules"."method" = 'fixed' AND "split_rules"."amount_kobo" > 0 AND "split_rules"."percent_bps" IS NULL)
       OR ("split_rules"."method" = 'percentage' AND "split_rules"."percent_bps" BETWEEN 1 AND 10000 AND "split_rules"."amount_kobo" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "split_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"beneficiary_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"attempt" smallint DEFAULT 1 NOT NULL,
	"idempotency_key" varchar(50) NOT NULL,
	"amount_kobo" bigint NOT NULL,
	"currency" char(3) DEFAULT 'NGN' NOT NULL,
	"recipient_code" text,
	"provider_transfer_code" text,
	"status" "transfer_status" DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"request_count" integer DEFAULT 0 NOT NULL,
	"last_requested_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfers_idempotency_key" UNIQUE("idempotency_key"),
	CONSTRAINT "transfers_allocation_attempt_key" UNIQUE("allocation_id","attempt"),
	CONSTRAINT "transfers_provider_code_key" UNIQUE("provider","provider_transfer_code"),
	CONSTRAINT "transfers_amount_positive" CHECK ("transfers"."amount_kobo" > 0),
	CONSTRAINT "transfers_attempt_positive" CHECK ("transfers"."attempt" >= 1),
	CONSTRAINT "transfers_idempotency_key_format" CHECK ("transfers"."idempotency_key" ~ '^[a-z0-9_-]{16,50}$')
);
--> statement-breakpoint
ALTER TABLE "transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"category" "wallet_category" NOT NULL,
	"target_kobo" bigint,
	"description" varchar(280),
	"accent_color" char(7),
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_id_user_key" UNIQUE("id","user_id"),
	CONSTRAINT "wallets_target_positive" CHECK ("wallets"."target_kobo" > 0),
	CONSTRAINT "wallets_accent_hex" CHECK ("wallets"."accent_color" ~ '^#[0-9A-Fa-f]{6}$')
);
--> statement-breakpoint
ALTER TABLE "wallets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" "webhook_source" NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"processing_error" text,
	CONSTRAINT "webhook_events_source_event_key" UNIQUE("source","event_id")
);
--> statement-breakpoint
ALTER TABLE "webhook_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "beneficiaries" ADD CONSTRAINT "beneficiaries_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_salary_payment_id_salary_payments_id_fk" FOREIGN KEY ("salary_payment_id") REFERENCES "public"."salary_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_split_execution_id_split_executions_id_fk" FOREIGN KEY ("split_execution_id") REFERENCES "public"."split_executions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_split_allocation_id_split_allocations_id_fk" FOREIGN KEY ("split_allocation_id") REFERENCES "public"."split_allocations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journals" ADD CONSTRAINT "journals_transfer_id_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."transfers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_journal_id_journals_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."journals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_postings" ADD CONSTRAINT "ledger_postings_account_id_ledger_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_accounts" ADD CONSTRAINT "salary_accounts_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_account_owner_fk" FOREIGN KEY ("salary_account_id","user_id") REFERENCES "public"."salary_accounts"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_allocations" ADD CONSTRAINT "split_allocations_execution_id_split_executions_id_fk" FOREIGN KEY ("execution_id") REFERENCES "public"."split_executions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_allocations" ADD CONSTRAINT "split_allocations_rule_id_split_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."split_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_allocations" ADD CONSTRAINT "split_allocations_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_allocations" ADD CONSTRAINT "split_allocations_beneficiary_id_beneficiaries_id_fk" FOREIGN KEY ("beneficiary_id") REFERENCES "public"."beneficiaries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_executions" ADD CONSTRAINT "split_executions_salary_payment_id_salary_payments_id_fk" FOREIGN KEY ("salary_payment_id") REFERENCES "public"."salary_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_wallet_owner_fk" FOREIGN KEY ("wallet_id","user_id") REFERENCES "public"."wallets"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "split_rules" ADD CONSTRAINT "split_rules_beneficiary_owner_fk" FOREIGN KEY ("beneficiary_id","user_id") REFERENCES "public"."beneficiaries"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_allocation_id_split_allocations_id_fk" FOREIGN KEY ("allocation_id") REFERENCES "public"."split_allocations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_beneficiary_owner_fk" FOREIGN KEY ("beneficiary_id","user_id") REFERENCES "public"."beneficiaries"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "beneficiaries_user_account_key" ON "beneficiaries" USING btree ("user_id","bank_code","account_number") WHERE "beneficiaries"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "journals_user_created_idx" ON "journals" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_accounts_user_idx" ON "ledger_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "ledger_postings_journal_idx" ON "ledger_postings" USING btree ("journal_id");--> statement-breakpoint
CREATE INDEX "ledger_postings_account_idx" ON "ledger_postings" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "salary_accounts_user_key" ON "salary_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "salary_payments_user_paid_idx" ON "salary_payments" USING btree ("user_id","paid_at");--> statement-breakpoint
CREATE UNIQUE INDEX "split_executions_one_automatic_per_cycle" ON "split_executions" USING btree ("user_id","pay_cycle") WHERE "split_executions"."trigger" = 'automatic';--> statement-breakpoint
CREATE INDEX "split_executions_user_started_idx" ON "split_executions" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "split_rules_one_per_wallet" ON "split_rules" USING btree ("wallet_id") WHERE "split_rules"."deleted_at" IS NULL AND "split_rules"."wallet_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "split_rules_one_per_beneficiary" ON "split_rules" USING btree ("beneficiary_id") WHERE "split_rules"."deleted_at" IS NULL AND "split_rules"."beneficiary_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "split_rules_user_status_idx" ON "split_rules" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "transfers_one_live_per_allocation" ON "transfers" USING btree ("allocation_id") WHERE "transfers"."status" IN ('pending', 'retrying', 'success');--> statement-breakpoint
CREATE INDEX "transfers_status_idx" ON "transfers" USING btree ("status");--> statement-breakpoint
CREATE INDEX "wallets_user_idx" ON "wallets" USING btree ("user_id");