import test from 'node:test';
import assert from 'node:assert/strict';
import { addNote, completeNote, openNotes } from '../src/store.js';

test('新增的便签排在最后，并拿到下一个编号', () => {
  const notes = addNote([], '  修补木桥  ');
  assert.deepEqual(notes, [{ id: 1, text: '修补木桥', done: false }]);
});

test('空白便签会被拒绝', () => {
  assert.throws(() => addNote([], '   '), /不能是空的/);
});

test('完成便签不会影响其他便签', () => {
  const notes = addNote(addNote([], '第一件事'), '第二件事');
  const next = completeNote(notes, 1);
  assert.equal(next[0].done, true);
  assert.equal(next[1].done, false);
  assert.equal(notes[0].done, false);
});

test('未完成列表会过滤掉已完成便签', () => {
  const notes = completeNote(addNote([], '一件事'), 1);
  assert.deepEqual(openNotes(notes), []);
});
