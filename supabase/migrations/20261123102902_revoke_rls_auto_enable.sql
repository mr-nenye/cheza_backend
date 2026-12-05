-- Supabase installs public.rls_auto_enable() as an event trigger that turns on
-- row level security for new public tables. It is security definer and was
-- executable by anon through the Data API. The trigger keeps working after
-- this revoke because it runs as the function owner.
revoke all on function public.rls_auto_enable() from public, anon, authenticated;
