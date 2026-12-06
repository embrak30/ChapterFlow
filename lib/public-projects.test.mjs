import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callIsOpen, publicProjectGroups } from './public-projects.ts';

test('expired calls close after the deadline, not during the deadline day', () => {
  const project = { public_status: 'open', proposal_deadline: '2026-10-09' };
  assert.equal(callIsOpen(project, '2026-10-09'), true);
  assert.equal(callIsOpen(project, '2026-12-06'), false);
  assert.equal(callIsOpen({ public_status: 'closed', proposal_deadline: null }), false);
});

test('open calls precede closed calls and drafts are never listed', () => {
  const projects = [
    { id: 'book', public_status: 'open', proposal_deadline: '2026-10-09' },
    { id: 'magazine', public_status: 'open', proposal_deadline: null },
    { id: 'draft', public_status: 'draft', proposal_deadline: null }
  ];
  const result = publicProjectGroups(projects, '2026-12-06');
  assert.deepEqual(result.open.map((p) => p.id), ['magazine']);
  assert.deepEqual(result.closed.map((p) => p.id), ['book']);
});

test('the open LYIS magazine is first and January 31 remains open until the end of that day', () => {
  const projects = [
    { id: 'other', title: 'Other magazine', project_type: 'magazine', public_status: 'open', proposal_deadline: null },
    { id: 'lyis', title: 'LYIS magazine', project_type: 'magazine', public_status: 'open', proposal_deadline: '2027-01-31' }
  ];
  assert.equal(publicProjectGroups(projects, '2026-12-06').open[0].id, 'lyis');
  assert.equal(callIsOpen(projects[1], '2027-01-31'), true);
  assert.equal(callIsOpen(projects[1], '2027-02-01'), false);
});
