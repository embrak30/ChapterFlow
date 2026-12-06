import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contributorLink, openMagazineCalls } from './contributor-links.ts';

test('contributor links preserve project and destination', () => {
  const call = new URL(contributorLink('magazine-1'), 'https://chapterflow.xyz');
  const submit = new URL(contributorLink('magazine-1', true), 'https://chapterflow.xyz');
  assert.equal(call.searchParams.get('project'), 'magazine-1');
  assert.equal(call.searchParams.get('view'), 'public');
  assert.equal(submit.searchParams.get('view'), 'author');
});

test('only open magazines appear as public calls', () => {
  const projects = [
    { project_type: 'magazine', public_status: 'open' },
    { project_type: 'magazine', public_status: 'draft' },
    { project_type: 'magazine', public_status: 'closed' },
    { project_type: 'book', public_status: 'open' }
  ];
  assert.deepEqual(openMagazineCalls(projects), [projects[0]]);
});
