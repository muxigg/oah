/** Split a task's acceptance text into individual review checklist items. */
export function acceptanceItems(acceptance: string): string[] {
  return acceptance
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter(Boolean);
}
