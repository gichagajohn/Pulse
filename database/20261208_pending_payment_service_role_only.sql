-- Pending payment rows are created only by the authenticated payment Edge Function.
-- Browser clients must not be able to forge checkout IDs or provider references.

begin;

drop policy if exists "Users can create own pending payments"
  on public.pending_payments;

revoke insert on table public.pending_payments from authenticated;

commit;
