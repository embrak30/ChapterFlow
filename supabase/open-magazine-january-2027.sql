-- Run once in Supabase SQL Editor. Only the named magazine call is changed.
begin;
do $$
declare target_id uuid; matches integer;
begin
  select count(*) into matches from public.books
  where project_type='magazine' and (title ilike '%LOIS%' or title ilike '%LYIS%' or title ilike '%Leading Your International School%');
  if matches <> 1 then
    raise exception 'Expected one LOIS/LYIS magazine project, found %. No changes made. Check the magazine title before continuing.', matches;
  end if;
  select id into target_id from public.books
  where project_type='magazine' and (title ilike '%LOIS%' or title ilike '%LYIS%' or title ilike '%Leading Your International School%');
  update public.books set public_status='open', proposal_deadline=date '2027-01-31'
  where id=target_id;
end;
$$;
commit;
