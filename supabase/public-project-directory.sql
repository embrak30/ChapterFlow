-- Expose only public call metadata, never manuscripts, contributors or project teams.
create or replace function public.public_project_directory()
returns table(id uuid, title text, project_type text, public_status text, call_summary text, proposal_deadline date)
language sql stable security definer set search_path=public as $$
  select b.id,b.title,b.project_type::text,b.public_status::text,b.call_summary,b.proposal_deadline
  from public.books b
  where b.public_status::text in ('open','closed')
  order by b.created_at;
$$;
revoke all on function public.public_project_directory() from public;
grant execute on function public.public_project_directory() to anon, authenticated;
