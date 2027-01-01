let pendingDeletions = 0;

/** Temporarily pause global SSE-driven query refreshes while a habitat is being deleted. */
export function holdProjectDeletionRefreshes(): () => void {
  pendingDeletions += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pendingDeletions = Math.max(0, pendingDeletions - 1);
  };
}

export function projectDeletionRefreshesPaused(): boolean {
  return pendingDeletions > 0;
}
