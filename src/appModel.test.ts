import { describe, expect, it } from "vitest";
import { appendNoteBullet, groupNoteItemsByDate, noteDateLabel, noteDisplayLines, noteLines, personalPresenceForDate, roundCurrency, presenceShownToColleagues, serializeNoteItems, workedDayCount, type Entries, type NoteListItem } from "./appModel";
import { dateKey, getDayInfo } from "./planningLogic";

describe("groupNoteItemsByDate", () => {
  it("réunit les notes de Mika et d’Agnès sur une seule date", () => {
    const items: NoteListItem[] = [
      {
        key: "mika-1",
        date: "2026-09-10",
        label: "Préparer les documents",
        detail: "Jeudi 10 septembre 2026",
        kind: "note",
        author: "mika",
      },
      {
        key: "agnes-1",
        date: "2026-09-10",
        label: "Réserver la table",
        detail: "Jeudi 10 septembre 2026",
        kind: "note",
        author: "agnes",
      },
    ];

    const grouped = groupNoteItemsByDate(items);

    expect(grouped).toHaveLength(1);
    expect(grouped[0].key).toBe("notes-2026-09-10");
    expect(grouped[0].notes).toEqual([
      expect.objectContaining({ author: "mika", label: "Préparer les documents" }),
      expect.objectContaining({ author: "agnes", label: "Réserver la table" }),
    ]);
  });

  it("affiche une date courte sans zéro ni point", () => {
    expect(noteDateLabel("2026-09-02")).toBe("2 sept 2026");
  });

  it("compte chaque ligne d’une note comme une note, sans sa puce", () => {
    expect(noteLines("– Psy 11h45\n– Mécénat 19h30 / minuit\n\n")).toEqual(["Psy 11h45", "Mécénat 19h30 / minuit"]);
    expect(noteLines("• Un\n- Deux\n> Trois\nQuatre")).toEqual(["Un", "Deux", "Trois", "Quatre"]);
    expect(noteLines("Réunion d’équipe")).toEqual(["Réunion d’équipe"]);
  });

  it("ajoute une note avec un point rond, et le donne aux lignes déjà écrites", () => {
    expect(appendNoteBullet("Psy 11h45")).toBe("• Psy 11h45\n\n• ");
    expect(appendNoteBullet("– Psy 11h45\n\n– Mécénat  \n")).toBe("• Psy 11h45\n\n• Mécénat\n\n• ");
    expect(appendNoteBullet("• Un\n> Deux\n-5 % sur le billet")).toBe("• Un\n\n> Deux\n\n• -5 % sur le billet\n\n• ");
  });

  it("repère les puces d’une note à l’affichage, sans perdre les lignes vides", () => {
    expect(noteDisplayLines("– Psy\n\n• Mécénat\nSans puce").map(({ bullet, text }) => [bullet, text])).toEqual([
      [true, "Psy"],
      [false, ""],
      [true, "Mécénat"],
      [false, "Sans puce"],
    ]);
    // Deux lignes identiques gardent chacune leur clé.
    const [first, second] = noteDisplayLines("– Psy\n– Psy");
    expect(first.key).not.toBe(second.key);
  });

  it("recompose proprement une ou plusieurs notes distinctes pour l’enregistrement", () => {
    expect(serializeNoteItems([])).toBe("");
    expect(serializeNoteItems(["– Psy 11h45"])).toBe("Psy 11h45");
    expect(serializeNoteItems(["Psy 11h45", "Mécénat 18h30 / 22h30"])).toBe("• Psy 11h45\n\n• Mécénat 18h30 / 22h30");
  });
});

describe("presenceShownToColleagues", () => {
  it("cache aux collègues quelques heures de récupération, pas une demi-journée", () => {
    const workDate = Array.from({ length: 28 }, (_, index) => new Date(2026, 8, index + 1)).find((date) => getDayInfo(date, 2).kind === "work")!;
    const key = dateKey(workDate);
    expect(presenceShownToColleagues(workDate, 2, [], {}, [{ date: key, minutes: 120, start: "10:00", end: "12:00" }], 465).status).toBe("work");
    expect(presenceShownToColleagues(workDate, 2, [], {}, [{ date: key, minutes: 240, start: "10:00", end: "14:00" }], 465).status).toBe("partial");
    expect(presenceShownToColleagues(workDate, 2, [{ id: "half", from: key, to: key, leaveType: "half", halfMoment: "morning", updatedAt: "" }], {}, [], 465).status).toBe("partial");
    expect(presenceShownToColleagues(workDate, 2, [], {}, [{ date: key, minutes: 465, start: "10:00", end: "17:45" }], 465).status).toBe("absence");
    // Sur un jour de formation, 3 h de récupération restent « 1/2 ».
    const trainingDate = Array.from({ length: 365 }, (_, index) => new Date(2026, 0, index + 1, 12)).find((date) => getDayInfo(date, 2).kind === "training")!;
    expect(presenceShownToColleagues(trainingDate, 2, [], {}, [{ date: dateKey(trainingDate), minutes: 180, start: "10:00", end: "13:00" }], 465).status).toBe("partial");
  });
});

describe("personalPresenceForDate", () => {
  const workDate = Array.from({ length: 31 }, (_, index) => new Date(2026, 8, index + 1, 12)).find((date) => getDayInfo(date, 2).kind === "work")!;
  const offDate = Array.from({ length: 31 }, (_, index) => new Date(2026, 8, index + 1, 12)).find((date) => getDayInfo(date, 2).kind === "off")!;
  const entry = (overrides: Partial<Entries[string]>): Entries[string] => ({ noteText: "", noteColor: "", noteUpdatedAt: "", noteGroupId: "", leave: false, wish: false, holidayPay: "", closureOverride: "", updatedAt: "", ...overrides });

  it("libère la journée quand la récupération en heures couvre les horaires habituels", () => {
    const key = dateKey(workDate);
    // 10 h – 17 h 45 : 7 h 45, moins que les 8 h d'un temps plein.
    const recovery = [{ date: key, minutes: 465, start: "10:00", end: "17:45" }];
    expect(personalPresenceForDate(workDate, 2, [], {}, recovery, 480).status).toBe("partial");
    expect(personalPresenceForDate(workDate, 2, [], {}, recovery, 480, () => false, { start: "10:00", end: "17:45" }).status).toBe("absence");
    // Quelques heures seulement restent une présence partielle.
    expect(personalPresenceForDate(workDate, 2, [], {}, [{ date: key, minutes: 120, start: "10:00", end: "12:00" }], 480, () => false, { start: "10:00", end: "17:45" }).status).toBe("partial");
  });

  it("réutilise les mêmes priorités pour échange, absence directe et fermeture", () => {
    expect(personalPresenceForDate(offDate, 2, [], { [dateKey(offDate)]: entry({ exchangeRole: "return" }) }).status).toBe("work");
    expect(personalPresenceForDate(workDate, 2, [], { [dateKey(workDate)]: entry({ exchangeRole: "given" }) }).status).toBe("absence");
    expect(personalPresenceForDate(workDate, 2, [], { [dateKey(workDate)]: entry({ leave: true }) }).status).toBe("absence");
    expect(personalPresenceForDate(workDate, 2, [], {}, [], 480, () => true).status).toBe("absence");
  });

  it("partage précisément une demi-journée et une récupération partielle", () => {
    const key = dateKey(workDate);
    expect(personalPresenceForDate(workDate, 2, [{ id: "half", from: key, to: key, leaveType: "half", halfMoment: "afternoon", updatedAt: "" }], {}).halfMoment).toBe("afternoon");
    expect(personalPresenceForDate(workDate, 2, [], {}, [{ date: key, minutes: 240, start: "08:00", end: "12:00" }], 480)).toMatchObject({ status: "partial", halfMoment: "morning", absentMinutes: 240 });
  });

  it("cumule une demi-journée de congé et les récupérations sans dépasser la journée", () => {
    const key = dateKey(workDate);
    const periods = [{ id: "half", from: key, to: key, leaveType: "half" as const, halfMoment: "morning" as const, updatedAt: "" }];
    expect(personalPresenceForDate(workDate, 2, periods, {}, [{ date: key, minutes: 60, start: "15:00", end: "16:00" }], 480)).toMatchObject({
      status: "partial",
      absentMinutes: 300,
      halfMoment: undefined,
    });
    expect(personalPresenceForDate(workDate, 2, periods, {}, [{ date: key, minutes: 300 }], 480).status).toBe("absence");
  });

  it("ne transforme pas une heure de récupération en une demi-journée entière", () => {
    const key = dateKey(workDate);
    expect(personalPresenceForDate(workDate, 2, [], {}, [{ date: key, minutes: 60, start: "15:00", end: "16:00" }], 480)).toMatchObject({
      status: "partial",
      absentMinutes: 60,
      halfMoment: undefined,
    });
  });

  it("retire une fermeture exceptionnelle sur un jour de formation", () => {
    const trainingDate = Array.from({ length: 366 }, (_, index) => new Date(2026, 0, index + 1, 12)).find((date) => getDayInfo(date, 2).kind === "training")!;
    const result = workedDayCount(trainingDate.getFullYear(), trainingDate.getMonth(), trainingDate.getMonth(), 2, [], {}, [], 480, (key) => key === dateKey(trainingDate));
    expect(result.worked).toBeGreaterThanOrEqual(0);
    expect(result.exceptionallyClosed).toBe(1);
  });
});

describe("roundCurrency", () => {
  it("conserve une égalité exacte entre les montants affichés au centime", () => {
    const beforeTax = roundCurrency(2_001.005);
    const tax = roundCurrency(137.336);
    expect(roundCurrency(beforeTax - tax)).toBe(1_863.67);
  });
});
