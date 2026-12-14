-- Database-level guards that Drizzle cannot express in the schema file.
-- Statement breakpoints keep each statement separate for the migrator.

-- ── 1. The ledger is append-only (FR-27) ──
-- A mistake is corrected with a new reversing journal, never by editing or
-- deleting history.
CREATE OR REPLACE FUNCTION public.ledger_reject_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'ledger is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation',
          HINT = 'Post a new reversing journal instead.';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journals_append_only BEFORE UPDATE OR DELETE ON public.journals
  FOR EACH ROW EXECUTE FUNCTION public.ledger_reject_change();
--> statement-breakpoint
CREATE TRIGGER journals_no_truncate BEFORE TRUNCATE ON public.journals
  FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_change();
--> statement-breakpoint
CREATE TRIGGER ledger_postings_append_only BEFORE UPDATE OR DELETE ON public.ledger_postings
  FOR EACH ROW EXECUTE FUNCTION public.ledger_reject_change();
--> statement-breakpoint
CREATE TRIGGER ledger_postings_no_truncate BEFORE TRUNCATE ON public.ledger_postings
  FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_change();
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_append_only BEFORE UPDATE OR DELETE ON public.ledger_accounts
  FOR EACH ROW EXECUTE FUNCTION public.ledger_reject_change();
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_no_truncate BEFORE TRUNCATE ON public.ledger_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION public.ledger_reject_change();
--> statement-breakpoint

-- ── 2. Every journal balances (FR-27) ──
-- Checked at COMMIT (deferred), once all of a journal's postings are in:
-- at least two postings, and total debits equal total credits.
CREATE OR REPLACE FUNCTION public.ledger_check_journal_balanced() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  target uuid;
  posting_count integer;
  debit_total numeric;
  credit_total numeric;
BEGIN
  IF TG_TABLE_NAME = 'journals' THEN
    target := NEW.id;
  ELSE
    target := NEW.journal_id;
  END IF;

  SELECT count(*),
         coalesce(sum(amount_kobo) FILTER (WHERE direction = 'debit'), 0),
         coalesce(sum(amount_kobo) FILTER (WHERE direction = 'credit'), 0)
    INTO posting_count, debit_total, credit_total
    FROM public.ledger_postings
   WHERE journal_id = target;

  IF posting_count < 2 OR debit_total <> credit_total THEN
    RAISE EXCEPTION 'journal % does not balance: % postings, debits %, credits %',
      target, posting_count, debit_total, credit_total
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journals_balanced AFTER INSERT ON public.journals
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.ledger_check_journal_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_postings_balanced AFTER INSERT ON public.ledger_postings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.ledger_check_journal_balanced();
--> statement-breakpoint

-- ── 3. A profile row for every new Supabase Auth user (FR-01, FR-03) ──
-- Names come from the sign-up form's user metadata. ON CONFLICT keeps the
-- trigger safe to re-run, so a sign-up never fails because of it.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, first_name, last_name)
  VALUES (
    NEW.id,
    coalesce(NEW.email, ''),
    left(coalesce(NEW.raw_user_meta_data ->> 'first_name', ''), 60),
    left(coalesce(NEW.raw_user_meta_data ->> 'last_name', ''), 60)
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();
--> statement-breakpoint

-- ── 4. Least privilege for the Supabase Data API (FR-26) ──
-- The browser's publishable key maps to the anon and authenticated roles.
-- PaySplit never queries tables from the browser: every read and write goes
-- through the app server, which checks the signed-in user. So those roles get
-- no table, sequence or function access at all, on top of RLS with no policies.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
--> statement-breakpoint
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
--> statement-breakpoint
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
