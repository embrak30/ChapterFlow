-- Recipients may read their own sent messages, never reviewer emails sent to others.
begin;
drop policy if exists "Authors can read email logs for their chapters" on public.email_logs;
drop policy if exists "Recipients can read their sent emails" on public.email_logs;
create policy "Recipients can read their sent emails" on public.email_logs
for select to authenticated using (
  status='sent' and lower(recipient_email)=lower(auth.jwt()->>'email')
);

-- Project-access migrations can remove the original author-read policy.
drop policy if exists "Authors can read peer review feedback packets" on public.peer_review_feedback_packets;
drop policy if exists "Authors can read released review packets" on public.peer_review_feedback_packets;
create policy "Authors can read released review packets" on public.peer_review_feedback_packets
for select to authenticated using (
  status='sent' and public.owns_chapter(chapter_id)
);
commit;
