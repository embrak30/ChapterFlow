export function needsReviewReminder(assignment: { status: string; notified_at: string | null; peer_reviews?: unknown[] | null }) {
  return Boolean(assignment.notified_at) && assignment.status !== 'completed' && !(assignment.peer_reviews?.length);
}
