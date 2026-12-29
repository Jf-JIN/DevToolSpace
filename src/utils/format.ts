export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
export function dateTime(value: string) { const date = new Date(value); return date.toLocaleString('sv-SE', { hour12: false }); }
export function duration(start: string, end?: string) {
  const seconds = Math.max(0, ((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000);
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`;
}
