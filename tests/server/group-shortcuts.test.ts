import assert from 'node:assert/strict';
import test from 'node:test';
import { ariaShortcut, chooseSurface, commandOfAction, groupCommandOf, groupShortcutEntries, isTypingTarget, pickGroupAction, shortcutLabel } from '../../apps/web/components/shortcuts/group-shortcuts';

// Package K, item 14: Cmd/Ctrl+G groups, Cmd/Ctrl+Shift+G ungroups; never while typing; the shortcut runs the bar's action.
const key = (key: string, mods: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; code: string }> = {}) =>
  ({ key, code: mods.code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

test('Ctrl or Cmd + G groups, with Shift ungroups; other keys and Alt do nothing; the physical G key counts', () => {
  assert.equal(groupCommandOf(key('g', { ctrlKey: true })), 'group');
  assert.equal(groupCommandOf(key('g', { metaKey: true })), 'group');
  assert.equal(groupCommandOf(key('G', { ctrlKey: true, shiftKey: true })), 'ungroup');
  assert.equal(groupCommandOf(key('G', { metaKey: true, shiftKey: true })), 'ungroup');
  assert.equal(groupCommandOf(key('ل', { ctrlKey: true, code: 'KeyG' })), 'group');
  assert.equal(groupCommandOf(key('g')), null);
  assert.equal(groupCommandOf(key('g', { ctrlKey: true, altKey: true })), null);
  assert.equal(groupCommandOf(key('h', { ctrlKey: true })), null);
});

test('typing targets: text fields, text areas, selects, editable regions and text widgets; buttons and checkboxes are not', () => {
  const element = (tag: string, attrs: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({ tagName: tag.toUpperCase(), type: attrs.type ?? '', isContentEditable: false,
    getAttribute: (name: string) => attrs[name] ?? null, closest: (selector: string) => selector === '[contenteditable]' && attrs.contenteditable !== undefined ? { getAttribute: () => attrs.contenteditable } : null, ...extra });
  assert.equal(isTypingTarget(element('input', { type: 'text' }) as never), true);
  assert.equal(isTypingTarget(element('input', { type: 'search' }) as never), true);
  assert.equal(isTypingTarget(element('input', { type: 'date' }) as never), true);
  assert.equal(isTypingTarget(element('input', { type: 'checkbox' }) as never), false);
  assert.equal(isTypingTarget(element('textarea') as never), true);
  assert.equal(isTypingTarget(element('select') as never), true);
  assert.equal(isTypingTarget(element('div', { contenteditable: 'true' }) as never), true);
  assert.equal(isTypingTarget(element('div', { contenteditable: 'false' }) as never), false);
  assert.equal(isTypingTarget(element('div', {}, { isContentEditable: true }) as never), true);
  assert.equal(isTypingTarget(element('div', { role: 'combobox' }) as never), true);
  assert.equal(isTypingTarget(element('button') as never), false);
  assert.equal(isTypingTarget(null), false);
});

test('the shortcut picks the bar action of its kind, in order of preference', () => {
  const bar = [{ key: 'open' }, { key: 'group-new' }, { key: 'ungroup' }, { key: 'ungroup-groups' }];
  assert.equal(pickGroupAction(bar, 'group')?.key, 'group-new');
  assert.equal(pickGroupAction(bar, 'ungroup')?.key, 'ungroup-groups');
  assert.equal(pickGroupAction([{ key: 'group' }, { key: 'leave' }], 'ungroup')?.key, 'leave');
  assert.equal(pickGroupAction([{ key: 'open' }], 'group'), null);
  assert.equal(commandOfAction('group'), 'group'); assert.equal(commandOfAction('leave'), 'ungroup'); assert.equal(commandOfAction('close'), null);
});

test('the place with focus wins; otherwise the most recent selection; none leaves the browser shortcut alone', () => {
  const inside = { id: 'inside' } as unknown as Node;
  const panels = { id: 'panels', active: true, stamp: 1, contains: (node: Node) => node === inside };
  const slides = { id: 'slides', active: true, stamp: 5 };
  const folders = { id: 'folders', active: false, stamp: 9 };
  assert.equal(chooseSurface([panels, slides, folders], inside)?.id, 'panels');
  assert.equal(chooseSurface([panels, slides, folders], null)?.id, 'slides');
  assert.equal(chooseSurface([folders], null), null);
});

test('labels: Mac symbols or Ctrl words, both spellings for assistive tech, and the shortcuts list', () => {
  assert.equal(shortcutLabel('group', true), '⌘G'); assert.equal(shortcutLabel('ungroup', true), '⇧⌘G');
  assert.equal(shortcutLabel('group', false), 'Ctrl+G'); assert.equal(shortcutLabel('ungroup', false), 'Ctrl+Shift+G');
  assert.equal(ariaShortcut('ungroup'), 'Control+Shift+G Meta+Shift+G');
  assert.deepEqual(groupShortcutEntries(false).map(entry => entry.keys), ['Ctrl G', 'Ctrl Shift G']);
});
