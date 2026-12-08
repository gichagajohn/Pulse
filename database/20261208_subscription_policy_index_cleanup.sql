-- Remove duplicate owner policies and make auth.uid() initplan-friendly.
-- Add the missing FK index used by subscription lookups and auth joins.

begin;

alter policy "Users can view own profile"
  on public.profiles
  using ((select auth.uid()) = id);

alter policy "Users can update own profile"
  on public.profiles
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "Users can view their own subscriptions"
  on public.subscriptions;

alter policy "Users can view own subscriptions"
  on public.subscriptions
  using ((select auth.uid()) = user_id);

create index if not exists subscriptions_user_id_idx
  on public.subscriptions(user_id);

commit;