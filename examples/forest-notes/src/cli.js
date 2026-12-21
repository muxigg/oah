#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addNote, completeNote, loadNotes, openNotes, saveNotes } from './store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.resolve(here, '..', 'notes.json');
const [command, ...args] = process.argv.slice(2);

try {
  let notes = loadNotes(file);
  if (command === 'add') {
    notes = addNote(notes, args.join(' '));
    saveNotes(file, notes);
    console.log(`写下了第 ${notes.at(-1).id} 条便签。`);
  } else if (command === 'list') {
    const open = openNotes(notes);
    if (open.length === 0) {
      console.log('林子很安静，没有未完成的便签。');
    } else {
      for (const note of open) console.log(`${note.id}. ${note.text}`);
    }
  } else if (command === 'done') {
    notes = completeNote(notes, Number(args[0]));
    saveNotes(file, notes);
    console.log(`划掉了第 ${args[0]} 条便签。`);
  } else {
    console.log('用法: node src/cli.js <add|list|done> [内容或编号]');
  }
} catch (error) {
  console.error(`出了点问题：${error.message}`);
  process.exitCode = 1;
}
