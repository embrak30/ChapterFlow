export type PublicProject = {
  id: string;
  title: string;
  project_type: string | null;
  public_status: string | null;
  call_summary: string | null;
  proposal_deadline: string | null;
};

export function callIsOpen(project: Pick<PublicProject, 'public_status' | 'proposal_deadline'>, today = new Date().toISOString().slice(0, 10)) {
  return project.public_status === 'open' && (!project.proposal_deadline || project.proposal_deadline >= today);
}

export function publicProjectGroups(projects: PublicProject[], today?: string) {
  const published = projects.filter((project) => ['open', 'closed'].includes(project.public_status ?? ''));
  return {
    open: published.filter((project) => callIsOpen(project, today)).sort((a, b) => {
      const priority = (project: PublicProject) => project.project_type === 'magazine' && /\b(lois|lyis|leading your international school)\b/i.test(project.title) ? 0 : project.project_type === 'magazine' ? 1 : 2;
      return priority(a) - priority(b);
    }),
    closed: published.filter((project) => !callIsOpen(project, today))
  };
}
