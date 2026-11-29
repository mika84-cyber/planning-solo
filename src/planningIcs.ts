import { WORK_POSTS, noteLines, type Entries } from "./appModel";
import type { MecenatEntry } from "./mecenat";
import type { OvertimeEntry, WorkSchedule } from "./overtime";
import { usableWorkSchedule } from "./overtime";
import {
  TYPE_LABELS,
  addDays,
  dateKey,
  fromKey,
  getDayInfo,
  halfBalanceOf,
  type HalfMoment,
  type LeaveType,
  type StoredHalfBalance,
} from "./planningLogic";

export type AnnualPlanningIcsOptions = {
  year: number;
  group: number;
  entries: Entries;
  leaveTypes: ReadonlyMap<string, LeaveType>;
  halfMoments: ReadonlyMap<string, HalfMoment>;
  halfBalances: ReadonlyMap<string, StoredHalfBalance>;
  closedDates?: ReadonlySet<string>;
  overtimeEntries?: ReadonlyArray<Pick<OvertimeEntry, "id" | "date" | "start" | "end" | "disposition">>;
  mecenatEntries?: ReadonlyArray<Pick<MecenatEntry, "id" | "date" | "start" | "end">>;
  workSchedule?: WorkSchedule;
  now?: Date;
};

const POST_LABELS = new Map(WORK_POSTS.filter((p) => p.value).map((p) => [p.value, p.label]));

const esc = (v: string) =>
  v.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");

function fold(line: string) {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const c = ch.charCodeAt(0);
    const n = c < 0x80 ? 1 : c < 0x800 ? 2 : ch.length > 1 ? 4 : 3;
    if (bytes + n > 75 && cur) {
      out.push(cur);
      cur = ` ${ch}`;
      bytes = 1 + n;
    } else {
      cur += ch;
      bytes += n;
    }
  }
  return cur ? [...out, cur].join("\r\n") : "";
}

const ymd = (k: string) => k.replace(/-/g, "");
const clock = (hm: string) => {
  const [h, m] = hm.split(":");
  return m === "00" ? `${Number(h)} h` : `${Number(h)} h ${m}`;
};

/** Génère un fichier agenda RFC 5545 (.ics) pour l’année choisie, compatible
 *  Apple Calendrier, Google Agenda et Outlook. */
export function createAnnualPlanningIcs({
  year,
  group,
  entries,
  leaveTypes,
  halfMoments,
  halfBalances,
  closedDates,
  overtimeEntries = [],
  mecenatEntries = [],
  workSchedule,
  now = new Date(),
}: AnnualPlanningIcsOptions) {
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const sched = usableWorkSchedule(workSchedule);
  const schedNote = sched ? `Horaires : ${clock(sched.start)} – ${clock(sched.end)}` : "";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Planning solo//Agenda personnel//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${esc(`Planning ${year} (Groupe ${group})`)}`,
  ];
  let eventCount = 0;

  const push = (uid: string, start: string, end: string, summary: string, desc?: string, free = false) => {
    eventCount += 1;
    lines.push("BEGIN:VEVENT", `UID:${uid}@planning-solo.app`, `DTSTAMP:${stamp}`, start, end, `SUMMARY:${esc(summary)}`);
    if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
    lines.push(free ? "TRANSP:TRANSPARENT" : "TRANSP:OPAQUE", "END:VEVENT");
  };

  const first = `${year}-01-01`;
  const last = `${year}-12-31`;
  for (let date = fromKey(first); dateKey(date) <= last; date = addDays(date, 1)) {
    const key = dateKey(date);
    const info = getDayInfo(date, group);
    const entry = entries[key];
    const leaveType = leaveTypes.get(key);
    const notes = entry?.noteText ? noteLines(entry.noteText) : [];
    const post = entry?.workPost ? POST_LABELS.get(entry.workPost) || "" : "";
    const isReturn = entry?.exchangeRole === "return";
    const isGiven = entry?.exchangeRole === "given";
    const isClosed = Boolean(closedDates?.has(key));
    const isTraining = !info.holiday && info.kind === "training" && !isGiven && !isClosed;
    const works = ((!info.holiday && info.kind === "work" && !isGiven) || isReturn) && !isClosed;

    let summary = "";
    let free = false;
    const desc: string[] = [];
    if (leaveType === "half") {
      const bal = halfBalanceOf({ halfBalance: halfBalances.get(key) });
      const mom = halfMoments.get(key);
      const half = `1/2 journée ${bal === "annual" ? "CA" : TYPE_LABELS[bal]}${mom === "morning" ? " (matin)" : mom === "afternoon" ? " (après-midi)" : ""}`;
      const base = isTraining ? "Formation" : post ? `Travail (${post})` : "Travail";
      summary = `${base} · ${half}`;
      if (schedNote) desc.push(schedNote);
    } else if (leaveType) {
      summary = TYPE_LABELS[leaveType];
      free = true;
    } else if (isClosed && (info.kind === "work" || info.kind === "training" || isReturn)) {
      summary = "Grand Palais fermé";
      free = true;
    } else if (isTraining && !isReturn) {
      summary = "Formation";
      if (schedNote) desc.push(schedNote);
    } else if (works) {
      if (isReturn) {
        const who = entry?.exchangePartner ? ` avec ${entry.exchangePartner}` : "";
        summary = `Travail (échange${who}${post ? ` · ${post}` : ""})`;
        if (entry?.exchangeStart && entry?.exchangeEnd) desc.push(`Horaires : ${clock(entry.exchangeStart)} – ${clock(entry.exchangeEnd)}`);
        else if (schedNote) desc.push(schedNote);
      } else {
        summary = post ? `Travail · ${post}` : `Travail · Groupe ${group}`;
        if (schedNote) desc.push(schedNote);
      }
    } else if (info.holiday && info.kind === "work" && !isGiven && !isClosed) {
      summary = `Férié travaillé · ${info.holiday}`;
      if (schedNote) desc.push(schedNote);
    } else if (notes.length) {
      summary = `Note · ${notes[0].slice(0, 60)}`;
      free = true;
    }
    if (notes.length) desc.push(notes.join("\n"));
    if (summary) {
      push(
        `planning-solo-day-${key}-g${group}`,
        `DTSTART;VALUE=DATE:${ymd(key)}`,
        `DTEND;VALUE=DATE:${ymd(dateKey(addDays(date, 1)))}`,
        summary,
        desc.length ? desc.join("\n\n") : undefined,
        free,
      );
    }
  }

  const pushExtra = (prefix: string, id: string, date: string, start: string, end: string, title: string, desc?: string) => {
    if (date < first || date > last || !start || !end) return;
    const endDate = end <= start ? dateKey(addDays(fromKey(date), 1)) : date;
    push(
      `planning-solo-${prefix}-${id}`,
      `DTSTART:${ymd(date)}T${start.replace(":", "")}00`,
      `DTEND:${ymd(endDate)}T${end.replace(":", "")}00`,
      title,
      desc,
    );
  };
  for (const ot of overtimeEntries) {
    if (ot.start && ot.end) pushExtra("ot", ot.id, ot.date, ot.start, ot.end, "Heures supplémentaires", ot.disposition === "paid" ? "Heures payées" : "Heures en récupération");
  }
  for (const mec of mecenatEntries) {
    pushExtra("mec", mec.id, mec.date, mec.start, mec.end, "Mécénat");
  }

  lines.push("END:VCALENDAR");
  const content = `${lines.map(fold).join("\r\n")}\r\n`;
  return {
    content,
    blob: new Blob([content], { type: "text/calendar;charset=utf-8" }),
    filename: `planning-${year}-groupe-${group}.ics`,
    eventCount,
  };
}
