import type { MeetingSummary } from "../lib/types";
import type { WaveMeeting } from "../voiceprint";
import i18n from "../i18n";

/** How many single meetings the wave draws before older ones are gathered by month. */
export const WAVE_SINGLES = 60;
export const AGG_PREFIX = "agg:";

const monthKey = (d: Date) => {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/**
 * Every meeting of the workspace as bars: the newest `max` one each, older ones
 * gathered into one bar per month (its length is their total, its title says
 * how many). Nothing is dropped, so a long history is still all there.
 */
export function waveMeetings(meetings: MeetingSummary[], max = WAVE_SINGLES): WaveMeeting[] {
  // Decode each timestamp once. The comparator may run many times per row.
  const byNew = meetings.map((meeting) => {
    const iso = meeting.start_time;
    return { meeting, iso, date: new Date(iso) };
  }).sort((a, b) => b.date.getTime() - a.date.getTime());
  const out: WaveMeeting[] = byNew.slice(0, max).map(({ meeting: m, iso }) => ({
    id: m.id, title: m.title, date: iso, duration_seconds: m.duration_seconds,
  }));
  const groups = new Map<string, { count: number; total: number; oldest: string }>();
  for (const { meeting, iso, date } of byNew.slice(max)) {
    const key = monthKey(date);
    const group = groups.get(key);
    if (group) {
      group.count++;
      group.total += meeting.duration_seconds ?? 0;
      group.oldest = iso; // Newest first, so the last entry is the oldest.
    } else {
      groups.set(key, { count: 1, total: meeting.duration_seconds ?? 0, oldest: iso });
    }
  }
  for (const [key, { count, total, oldest }] of groups) {
    out.push({
      id: `${AGG_PREFIX}${key}`,
      title: i18n.t("workspace:wave.earlier", { count }),
      date: oldest,
      duration_seconds: total || null,
    });
  }
  return out;
}
