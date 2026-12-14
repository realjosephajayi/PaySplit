CREATE TYPE "public"."admin_payin_status" AS ENUM('awaiting_payment', 'received', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."audit_actor" AS ENUM('user', 'admin', 'system', 'provider');--> statement-breakpoint
CREATE TYPE "public"."kyc_check_status" AS ENUM('not_started', 'passed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."kyc_id_type" AS ENUM('bvn', 'nin');--> statement-breakpoint
CREATE TYPE "public"."kyc_provider" AS ENUM('dojah');--> statement-breakpoint
CREATE TABLE "admin_payins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"salary_account_id" uuid NOT NULL,
	"amount_kobo" bigint NOT NULL,
	"status" "admin_payin_status" DEFAULT 'awaiting_payment' NOT NULL,
	"salary_payment_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "admin_payins_salary_payment_key" UNIQUE("salary_payment_id"),
	CONSTRAINT "admin_payins_amount_positive" CHECK ("admin_payins"."amount_kobo" > 0),
	CONSTRAINT "admin_payins_received_has_payment" CHECK (("admin_payins"."status" = 'received') = ("admin_payins"."salary_payment_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "admin_payins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "admin_users" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_type" "audit_actor" NOT NULL,
	"actor_id" uuid,
	"action" varchar(80) NOT NULL,
	"subject_type" varchar(40) NOT NULL,
	"subject_id" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "kyc_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" "kyc_provider" NOT NULL,
	"id_type" "kyc_id_type" NOT NULL,
	"id_last4" char(4) NOT NULL,
	"id_sealed" text NOT NULL,
	"identity_status" "kyc_check_status" DEFAULT 'not_started' NOT NULL,
	"identity_reference" text,
	"identity_checked_at" timestamp with time zone,
	"liveness_status" "kyc_check_status" DEFAULT 'not_started' NOT NULL,
	"liveness_attempts" smallint DEFAULT 0 NOT NULL,
	"match_confidence_bps" integer,
	"liveness_checked_at" timestamp with time zone,
	"last_message" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kyc_verifications_last4" CHECK ("kyc_verifications"."id_last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "kyc_verifications_attempts" CHECK ("kyc_verifications"."liveness_attempts" >= 0),
	CONSTRAINT "kyc_verifications_approved_needs_checks" CHECK ("kyc_verifications"."approved_at" IS NULL OR ("kyc_verifications"."identity_status" = 'passed' AND "kyc_verifications"."liveness_status" = 'passed'))
);
--> statement-breakpoint
ALTER TABLE "kyc_verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "salary_payments" ADD COLUMN "livemode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_payins" ADD CONSTRAINT "admin_payins_admin_user_id_admin_users_user_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."admin_users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_payins" ADD CONSTRAINT "admin_payins_salary_payment_id_salary_payments_id_fk" FOREIGN KEY ("salary_payment_id") REFERENCES "public"."salary_payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_payins" ADD CONSTRAINT "admin_payins_account_owner_fk" FOREIGN KEY ("salary_account_id","user_id") REFERENCES "public"."salary_accounts"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kyc_verifications" ADD CONSTRAINT "kyc_verifications_user_id_profiles_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_payins_one_open_per_user" ON "admin_payins" USING btree ("user_id") WHERE "admin_payins"."status" = 'awaiting_payment';--> statement-breakpoint
CREATE INDEX "admin_payins_created_idx" ON "admin_payins" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_events_subject_idx" ON "audit_events" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "audit_events_actor_idx" ON "audit_events" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "kyc_verifications_user_key" ON "kyc_verifications" USING btree ("user_id");