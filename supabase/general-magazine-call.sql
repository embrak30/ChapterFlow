-- Replace the existing LOIS/LYIS call copy once. Editors can change it thereafter.
begin;
do $$
declare target_id uuid; matches integer;
begin
  select count(*) into matches from public.books
  where project_type='magazine' and (title ilike '%LOIS%' or title ilike '%LYIS%' or title ilike '%Leading Your International School%');
  if matches <> 1 then
    raise exception 'Expected one LOIS/LYIS magazine project, found %. No changes made.', matches;
  end if;
  select id into target_id from public.books
  where project_type='magazine' and (title ilike '%LOIS%' or title ilike '%LYIS%' or title ilike '%Leading Your International School%');
  update public.books set
    call_summary='Interested in contributing to the next edition of our magazine? We welcome your interest. Sign in to submit a short article proposal for the editor to consider.',
    author_guidelines='If you would like to contribute to the next edition, please submit a proposed article title and a brief outline. The editor will review your proposal and contact you about the next steps.'
  where id=target_id;
end;
$$;
commit;
