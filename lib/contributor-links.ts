export function contributorLink(projectId: string, submit = false) {
  const params = new URLSearchParams({ project: projectId, view: submit ? 'author' : 'public' });
  return `/?${params}`;
}

export function openMagazineCalls<T extends { project_type?: string | null; public_status: string | null }>(projects: T[]) {
  return projects.filter((project) => project.project_type === 'magazine' && project.public_status === 'open');
}
