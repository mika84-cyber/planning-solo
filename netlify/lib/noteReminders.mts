import type { getStore } from "@netlify/blobs";
import type { CalendarEntry } from "./calendarShared.mts";
import { LEGACY_OWNER_KEY, userDataKey } from "./userScopedStore.mts";

type Store = ReturnType<typeof getStore>;

export const NOTE_REMINDER_KEY = "reminders/mika-note-eve-v1";
export const DEFAULT_REMINDER_HOUR = 20;
export const MIN_REMINDER_HOUR = 7;
export const MAX_REMINDER_HOUR = 22;

export type NoteReminderSettings = {
  enabled: boolean;
  hour: number;
  userId?: string;
  lastSentDate?: string;
  lastSentAt?: string;
  updatedAt?: string;
};

export type PublicNoteReminderSettings = {
  enabled: boolean;
  hour: number;
  lastSentDate?: string;
};

export type TomorrowNoteNotification = {
  title: string;
  body: string;
  url: string;
  tag: string;
  recipients: Array<"mika">;
};

export function validReminderHour(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_REMINDER_HOUR && value <= MAX_REMINDER_HOUR;
}

export function normalizeNoteReminderSettings(raw: unknown): NoteReminderSettings {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    enabled: typeof input.enabled === "boolean" ? input.enabled : true,
    hour: validReminderHour(input.hour) ? input.hour : DEFAULT_REMINDER_HOUR,
    userId: typeof input.userId === "string" && input.userId ? input.userId : undefined,
    lastSentDate: typeof input.lastSentDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.lastSentDate) ? input.lastSentDate : undefined,
    lastSentAt: typeof input.lastSentAt === "string" ? input.lastSentAt : undefined,
    updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : undefined,
  };
}

export function publicNoteReminderSettings(settings: NoteReminderSettings): PublicNoteReminderSettings {
  return {
    enabled: settings.enabled,
    hour: settings.hour,
    ...(settings.lastSentDate ? { lastSentDate: settings.lastSentDate } : {}),
  };
}

/** Date du jour, date du lendemain et heure locale à Paris (heure d'été/hiver comprise). */
export function parisNowParts(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const todayKey = `${pick("year")}-${pick("month")}-${pick("day")}`;
  const hour = Number(pick("hour"));
  const tomorrowKey = new Date(Date.parse(`${todayKey}T12:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  return { todayKey, tomorrowKey, hour };
}

export function parseNoteLines(value: string) {
  return value
    .split("\n")
    .map((line) => line.replace(/^[–—\-•>]\s*/, "").trim())
    .filter(Boolean);
}

/** Construit la notification de veille pour les notes prévues demain (Mika et/ou Agnès). */
export function buildTomorrowNotesNotification({
  tomorrowKey,
  mikaNoteText = "",
  agnesNoteText = "",
}: {
  tomorrowKey: string;
  mikaNoteText?: string;
  agnesNoteText?: string;
}): TomorrowNoteNotification | null {
  const mikaLines = parseNoteLines(mikaNoteText);
  const agnesLines = parseNoteLines(agnesNoteText);
  const total = mikaLines.length + agnesLines.length;
  if (!total) return null;

  const parts: string[] = [];
  if (mikaLines.length) {
    const joined = mikaLines.join(" · ");
    parts.push(agnesLines.length ? `Mika : ${joined}` : joined);
  }
  if (agnesLines.length) {
    parts.push(`Agnès : ${agnesLines.join(" · ")}`);
  }
  const rawBody = parts.join(" — ");
  const body = rawBody.length > 180 ? `${rawBody.slice(0, 177).trimEnd()}…` : rawBody;
  return {
    title: total > 1 ? `${total} notes prévues demain` : "Note prévue demain",
    body,
    url: "https://planning-solo.netlify.app/",
    tag: `planning-note-eve-${tomorrowKey}`,
    recipients: ["mika"],
  };
}

export async function readNoteReminderSettings(store: Store) {
  const raw = await store.get(NOTE_REMINDER_KEY, { type: "json" });
  return normalizeNoteReminderSettings(raw);
}

export async function saveNoteReminderSettings(
  store: Store,
  patch: Partial<NoteReminderSettings>,
) {
  const current = await readNoteReminderSettings(store);
  const next: NoteReminderSettings = {
    ...current,
    ...patch,
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    hour: validReminderHour(patch.hour) ? patch.hour : current.hour,
    updatedAt: new Date().toISOString(),
  };
  await store.setJSON(NOTE_REMINDER_KEY, next);
  return next;
}

export async function rememberMikaReminderUser(store: Store, userId: string) {
  if (!userId) return readNoteReminderSettings(store);
  const current = await readNoteReminderSettings(store);
  if (current.userId === userId) return current;
  return saveNoteReminderSettings(store, { userId });
}

export async function runNoteEveReminders({
  store,
  now = new Date(),
  readAgnes,
  sendNotification,
}: {
  store: Store;
  now?: Date;
  readAgnes: (enabled: boolean) => Promise<{ status: string; entries: unknown[] }>;
  sendNotification: (payload: TomorrowNoteNotification) => Promise<boolean>;
}) {
  const settings = await readNoteReminderSettings(store);
  if (!settings.enabled) return { sent: false, reason: "disabled" as const };
  const paris = parisNowParts(now);
  if (paris.hour !== settings.hour) {
    return { sent: false, reason: "wrong-hour" as const, parisHour: paris.hour, targetHour: settings.hour };
  }
  if (settings.lastSentDate === paris.tomorrowKey) {
    return { sent: false, reason: "already-sent" as const, date: paris.tomorrowKey };
  }

  let userId = settings.userId;
  if (!userId) {
    const legacyOwner = (await store.get(LEGACY_OWNER_KEY, { type: "json" })) as { user_id?: string } | null;
    if (legacyOwner?.user_id) userId = legacyOwner.user_id;
  }

  let mikaNoteText = "";
  if (userId) {
    const entry = (await store.get(userDataKey(userId, `entry/${paris.tomorrowKey}`), {
      type: "json",
    })) as CalendarEntry | null;
    mikaNoteText = entry?.note_text || "";
  }

  let agnesNoteText = "";
  try {
    const shared = await readAgnes(true);
    if (shared.status === "connected") {
      const agnesEntry = shared.entries.find((item) => {
        const record = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        return record?.date === paris.tomorrowKey && record?.note_author === "agnes" && typeof record?.note_text === "string" && record.note_text.trim();
      }) as { note_text?: string } | undefined;
      agnesNoteText = agnesEntry?.note_text || "";
    }
  } catch {
    // Le calendrier partagé peut être momentanément indisponible : on envoie tout de même la note de Mika.
  }

  const payload = buildTomorrowNotesNotification({
    tomorrowKey: paris.tomorrowKey,
    mikaNoteText,
    agnesNoteText,
  });
  if (!payload) return { sent: false, reason: "no-notes" as const, date: paris.tomorrowKey };

  const ok = await sendNotification(payload);
  if (!ok) return { sent: false, reason: "delivery-failed" as const, date: paris.tomorrowKey };

  await saveNoteReminderSettings(store, {
    ...(userId ? { userId } : {}),
    lastSentDate: paris.tomorrowKey,
    lastSentAt: now.toISOString(),
  });
  return { sent: true, date: paris.tomorrowKey, payload };
}
