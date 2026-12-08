-- Public-safe views now run with caller privileges and obey table RLS.
-- Public users may read only ticket summary columns and settled selections
-- from published tickets. Unsettled selection details remain available only
-- through get_daily_picks(), which explicitly masks them unless the caller
-- has an active subscription.
--
-- Trigger-only SECURITY DEFINER functions are no longer executable through
-- the public Data API, and all SECURITY DEFINER trigger functions use an
-- empty search_path with schema-qualified table references.

begin;

-- Apply caller privileges and RLS to both public-safe views.
alter view public.prediction_tickets_safe
  set (security_invoker = true);
alter view public.ticket_selections_safe
  set (security_invoker = true);

-- Remove any inherited table-level access to the source tables, then grant
-- only the columns required by the safe views.
revoke all privileges on table public.prediction_tickets
  from public, anon, authenticated;
revoke all privileges on table public.ticket_selections
  from public, anon, authenticated;

grant select (
  id,
  ticket_date,
  status,
  combined_odds,
  selection_count,
  final_confidence,
  risk_level,
  outcome,
  created_at
) on table public.prediction_tickets to anon, authenticated;

grant select (
  id,
  ticket_date,
  fixture_id,
  home_team,
  away_team,
  league,
  market,
  odds,
  rationale,
  outcome,
  home_score,
  away_score,
  ticket_id
) on table public.ticket_selections to anon, authenticated;

-- Keep the views read-only for browser roles.
revoke all privileges on table public.prediction_tickets_safe
  from public, anon, authenticated;
revoke all privileges on table public.ticket_selections_safe
  from public, anon, authenticated;
grant select on table public.prediction_tickets_safe to anon, authenticated;
grant select on table public.ticket_selections_safe to anon, authenticated;

-- The summary view retains its existing published/no-bet visibility.
drop policy if exists "Public can read published ticket summaries"
  on public.prediction_tickets;
create policy "Public can read published ticket summaries"
  on public.prediction_tickets
  for select
  to anon, authenticated
  using (status in ('published', 'no_bet'));

-- The historical-results view exposes only settled selections belonging to
-- published tickets. Pending markets, odds and rationales are not available
-- from the base table or the safe view.
drop policy if exists "Public can read settled published selections"
  on public.ticket_selections;
create policy "Public can read settled published selections"
  on public.ticket_selections
  for select
  to anon, authenticated
  using (
    outcome in ('win', 'loss', 'void')
    and exists (
      select 1
      from public.prediction_tickets pt
      where pt.id = ticket_selections.ticket_id
        and pt.status = 'published'
    )
  );

-- Trigger functions do not need browser EXECUTE grants. Trigger invocation
-- continues to work after these RPC permissions are revoked.
alter function public.handle_new_user()
  set search_path = '';
alter function public.link_latest_selections_to_published_ticket()
  set search_path = '';
alter function public.link_selection_to_open_published_ticket()
  set search_path = '';
alter function public.refresh_prediction_ticket_outcome(bigint)
  set search_path = '';
alter function public.sync_prediction_ticket_outcome()
  set search_path = '';

revoke execute on function public.handle_new_user()
  from public, anon, authenticated;
revoke execute on function public.link_latest_selections_to_published_ticket()
  from public, anon, authenticated;
revoke execute on function public.link_selection_to_open_published_ticket()
  from public, anon, authenticated;
revoke execute on function public.refresh_prediction_ticket_outcome(bigint)
  from public, anon, authenticated;
revoke execute on function public.sync_prediction_ticket_outcome()
  from public, anon, authenticated;

-- This RPC is intentionally public: it returns fixture teasers to everyone,
-- but reveals market/odds/rationale only after checking the caller's active
-- subscription on the server.
comment on function public.get_daily_picks() is
  'Intentional public teaser endpoint. SECURITY DEFINER checks auth.uid() against active subscriptions and masks market, odds, and rationale for locked callers.';

notify pgrst, 'reload schema';

commit;
