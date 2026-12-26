/** Agent seconds as a clock, in the owner's own time zone. A fast clock needs seconds to tell two lines apart. */
export const clockTime = (at: number, seconds = false): string =>
  new Date(at * 1000).toLocaleTimeString("en-GB", {
    hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}),
  });

export function dayName(at: number, now: number): string {
  const day = new Date(at * 1000);
  const days = Math.round((new Date(now * 1000).setHours(0, 0, 0, 0) - new Date(at * 1000).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return day.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/** How long ago in the owner's time. The practice clock runs faster than theirs. */
export function ago(at: number, now: number, clockSpeed: number): string {
  const seconds = Math.max(0, now - at) / clockSpeed;
  if (seconds < 20) return "just now";
  if (seconds < 90) return "a minute ago";
  if (seconds < 3_600) return `${Math.round(seconds / 60)} minutes ago`;
  return `at ${clockTime(at)}`;
}
