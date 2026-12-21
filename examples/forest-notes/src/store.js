import fs from 'node:fs';

export function loadNotes(file) {
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf8').trim();
  if (!raw) return [];
  const data = JSON.parse(raw);
  if (!Array.isArray(data)) throw new Error('notes.json 应该是一个数组');
  return data;
}

export function saveNotes(file, notes) {
  fs.writeFileSync(file, JSON.stringify(notes, null, 2) + '\n', 'utf8');
}

export function nextId(notes) {
  return notes.reduce((max, note) => Math.max(max, note.id), 0) + 1;
}

export function addNote(notes, text) {
  const clean = text.trim();
  if (!clean) throw new Error('便签不能是空的');
  return [...notes, { id: nextId(notes), text: clean, done: false }];
}

export function completeNote(notes, id) {
  if (!notes.some((note) => note.id === id)) {
    throw new Error(`找不到编号为 ${id} 的便签`);
  }
  return notes.map((note) => (note.id === id ? { ...note, done: true } : note));
}

export function openNotes(notes) {
  return notes.filter((note) => !note.done);
}
