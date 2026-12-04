-- Revoke direct PostgREST RPC execute access on the trigger helper function
revoke all on function public.handle_new_user() from public, anon, authenticated;
