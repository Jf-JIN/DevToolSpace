import type { WorkProject } from '../types/index';
export function moveProject(projects: WorkProject[], id: string, delta: number) {
  const index = projects.findIndex(p => p.project_id === id), target = index + delta;
  if (index < 0 || target < 0 || target >= projects.length) return;
  [projects[index],projects[target]] = [projects[target],projects[index]];
}
export function sortProjects(projects: WorkProject[], order: string) {
  if (order === 'manual') return;
  const direction = order.endsWith('desc') ? -1 : 1;
  const field = order.startsWith('environment') ? 'environment' : 'name';
  projects.sort((a,b) => direction * a[field].localeCompare(b[field], 'zh-CN', { numeric: true, sensitivity: 'base' }));
}
