// 同じ Worker で直近の地域と日付だけ再利用する。利用者別の情報や残り時間は保持しない。
let formatter: { tz: string; fmt: Intl.DateTimeFormat } | undefined;
export function dateFormatter(tz: string): Intl.DateTimeFormat {
  if (formatter?.tz === tz) return formatter.fmt;
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  formatter = { tz, fmt };
  return fmt;
}

export function dayOf(ms: number, tz = "Asia/Tokyo"): string {
  return dateFormatter(tz).format(ms);
}

// 日の長さを24時間と仮定しない。指定タイムゾーンで翌日になる最初の秒を求める。
export function nextMidnight(ms: number, tz: string): number {
  const fmt = dateFormatter(tz);
  const day = fmt.format(ms);
  let lo = Math.floor(ms / 1000), hi = lo + 36 * 3600;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (fmt.format(mid * 1000) === day) lo = mid;
    else hi = mid;
  }
  return hi * 1000;
}

let currentDay: { tz: string; day: string; dayStart: number; resetsAt: number } | undefined;
export function dayBounds(now: number, tz: string) {
  if (currentDay?.tz === tz && currentDay.dayStart <= now && now < currentDay.resetsAt) return currentDay;
  const day = dayOf(now, tz);
  const resetsAt = nextMidnight(now, tz);
  const dayStart = nextMidnight(resetsAt - 36 * 3600_000, tz);
  currentDay = { tz, day, dayStart, resetsAt };
  return currentDay;
}

export const shiftDay = (day: string, offset: number) =>
  new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
