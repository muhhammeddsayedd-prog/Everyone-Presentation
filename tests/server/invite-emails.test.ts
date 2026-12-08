import assert from 'node:assert/strict';
import test from 'node:test';
import { initialsOf, takeEmails } from '../../apps/web/components/members/member-format.ts';

// The invite modal's chip field (work package L): typing, pasting and committing addresses. Synthetic addresses only.

test('typing keeps the last unfinished address in the box and turns the rest into chips', () => {
  assert.deepEqual(takeEmails([], 'a@example.invalid'), { chips: [], rest: 'a@example.invalid' });
  assert.deepEqual(takeEmails([], 'a@example.invalid,'), { chips: ['a@example.invalid'], rest: '' });
  assert.deepEqual(takeEmails([], 'A@Example.invalid, b@exa'), { chips: ['a@example.invalid'], rest: 'b@exa' });
  assert.deepEqual(takeEmails([], 'a@example.invalid b@example.invalid'), { chips: ['a@example.invalid'], rest: 'b@example.invalid' });
});

test('a final commit (Enter, paste, submit) turns everything into unique chips in typing order', () => {
  const pasted = 'one@example.invalid; two@example.invalid\nthree@example.invalid,\tONE@example.invalid not-an-email';
  assert.deepEqual(takeEmails(['zero@example.invalid'], pasted, true),
    { chips: ['zero@example.invalid', 'one@example.invalid', 'two@example.invalid', 'three@example.invalid', 'not-an-email'], rest: '' });
  assert.deepEqual(takeEmails(['a@example.invalid'], '  ', true), { chips: ['a@example.invalid'], rest: '' });
  // An address already chipped is not added twice; the chip array is reused when nothing changes.
  const chips = ['a@example.invalid'];
  assert.equal(takeEmails(chips, 'a@example.invalid,').chips, chips);
});

test('initials come from the first two words', () => {
  assert.equal(initialsOf('Mona Manager'), 'MM');
  assert.equal(initialsOf('synthetic person three'), 'SP');
  assert.equal(initialsOf('  '), '?');
});
