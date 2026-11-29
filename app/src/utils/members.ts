// Shared look for a member on the map and in the crew list, so the same person
// has the same color and initial everywhere.
const COLORS = ['#BC7654', '#4F78B0', '#8C6BB1', '#C98A1E', '#3E8E7E', '#C2577A'];
export const STALE_COLOR = '#9AA093';

// A point older than this is shown as "last seen" rather than live.
export const STALE_AFTER_MS = 30000;

export function memberColor(userID: string): string {
  let hash = 0;
  for (let i = 0; i < userID.length; i++) hash = (hash * 31 + userID.charCodeAt(i)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
}

export function initial(name: string): string {
  return name.trim().charAt(0).toUpperCase() || '?';
}

export function lastSeen(timestamp: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds * 1000 <= STALE_AFTER_MS) return 'Live';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ago` : `${Math.floor(minutes / 60)}h ago`;
}
