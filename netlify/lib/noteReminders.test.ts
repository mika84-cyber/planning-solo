import { describe, expect, it, vi } from "vitest";
import {
  NOTE_REMINDER_KEY,
  buildTomorrowNotesNotification,
  parisNowParts,
  runNoteEveReminders,
} from "./noteReminders.mts";
import { LEGACY_OWNER_KEY, userDataKey } from "./userScopedStore.mts";

function memoryStore(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    data,
    get: vi.fn(async (key: string) => (data.has(key) ? data.get(key) : null)),
    setJSON: vi.fn(async (key: string, value: unknown) => {
      data.set(key, value);
      return { modified: true };
    }),
  };
}

describe("rappels de la veille d’une note", () => {
  it("calcule la date du lendemain et l’heure locale à Paris en hiver comme en été", () => {
    // 8 décembre 2026 à 19h00 UTC = 20h00 heure d'hiver à Paris.
    expect(parisNowParts(new Date("2026-12-08T19:00:00Z"))).toEqual({
      todayKey: "2026-12-08",
      tomorrowKey: "2026-12-09",
      hour: 20,
    });
    // 8 juillet 2026 à 18h00 UTC = 20h00 heure d'été à Paris.
    expect(parisNowParts(new Date("2026-07-08T18:00:00Z"))).toEqual({
      todayKey: "2026-07-08",
      tomorrowKey: "2026-07-09",
      hour: 20,
    });
  });

  it("met en forme une ou plusieurs notes de Mika et/ou d’Agnès", () => {
    expect(buildTomorrowNotesNotification({ tomorrowKey: "2026-12-09" })).toBeNull();
    expect(
      buildTomorrowNotesNotification({
        tomorrowKey: "2026-12-09",
        mikaNoteText: "• Grand audition à 14h30\n\n• Récupérer le colis",
      }),
    ).toEqual({
      title: "2 notes prévues demain",
      body: "Grand audition à 14h30 · Récupérer le colis",
      url: "https://planning-solo.netlify.app/",
      tag: "planning-note-eve-2026-12-09",
      recipients: ["mika"],
    });
    expect(
      buildTomorrowNotesNotification({
        tomorrowKey: "2026-12-09",
        mikaNoteText: "Grand audition",
        agnesNoteText: "Dentiste à 18 h",
      }),
    ).toMatchObject({
      title: "2 notes prévues demain",
      body: "Mika : Grand audition — Agnès : Dentiste à 18 h",
    });
  });

  it("envoie le rappel à l’heure choisie puis ne le renvoie pas une seconde fois", async () => {
    const store = memoryStore({
      [LEGACY_OWNER_KEY]: { user_id: "mika-1" },
      [userDataKey("mika-1", "entry/2026-12-09")]: {
        date: "2026-12-09",
        note_text: "Préparer les documents",
      },
    });
    const readAgnes = vi.fn(async () => ({
      status: "connected",
      entries: [{ date: "2026-12-09", note_author: "agnes", note_text: "Réserver la table" }],
    }));
    const sendNotification = vi.fn(async () => true);

    // 19h à Paris : trop tôt pour le réglage par défaut (20h).
    const early = await runNoteEveReminders({
      store: store as never,
      now: new Date("2026-12-08T18:00:00Z"),
      readAgnes,
      sendNotification,
    });
    expect(early).toMatchObject({ sent: false, reason: "wrong-hour" });
    expect(sendNotification).not.toHaveBeenCalled();

    // 20h à Paris : envoi réel.
    const sent = await runNoteEveReminders({
      store: store as never,
      now: new Date("2026-12-08T19:00:00Z"),
      readAgnes,
      sendNotification,
    });
    expect(sent.sent).toBe(true);
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "2 notes prévues demain",
        body: "Mika : Préparer les documents — Agnès : Réserver la table",
        recipients: ["mika"],
      }),
    );

    // Second passage pour le même lendemain : ignoré.
    const repeat = await runNoteEveReminders({
      store: store as never,
      now: new Date("2026-12-08T19:05:00Z"),
      readAgnes,
      sendNotification,
    });
    expect(repeat).toEqual({ sent: false, reason: "already-sent", date: "2026-12-09" });
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it("respecte la désactivation et n’enregistre pas l’envoi si le push échoue", async () => {
    const store = memoryStore({
      [NOTE_REMINDER_KEY]: { enabled: false, hour: 19, userId: "mika-1" },
      [userDataKey("mika-1", "entry/2026-12-09")]: { date: "2026-12-09", note_text: "Dentiste" },
    });
    const sendNotification = vi.fn(async () => false);
    const readAgnes = vi.fn(async () => ({ status: "disabled", entries: [] }));

    expect(
      await runNoteEveReminders({
        store: store as never,
        now: new Date("2026-12-08T18:00:00Z"),
        readAgnes,
        sendNotification,
      }),
    ).toEqual({ sent: false, reason: "disabled" });

    store.data.set(NOTE_REMINDER_KEY, { enabled: true, hour: 19, userId: "mika-1" });
    const failed = await runNoteEveReminders({
      store: store as never,
      now: new Date("2026-12-08T18:00:00Z"),
      readAgnes,
      sendNotification,
    });
    expect(failed).toEqual({ sent: false, reason: "delivery-failed", date: "2026-12-09" });
    expect((store.data.get(NOTE_REMINDER_KEY) as { lastSentDate?: string }).lastSentDate).toBeUndefined();
  });
});
