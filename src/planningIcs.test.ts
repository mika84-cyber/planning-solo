import { describe, expect, it } from "vitest";
import { emptyEntry } from "./appModel";
import { createAnnualPlanningIcs } from "./planningIcs";

describe("createAnnualPlanningIcs", () => {
  it("génère un fichier ICS valide avec travail occupé, formations, fermetures, congés, notes, heures sup et mécénats", () => {
    const result = createAnnualPlanningIcs({
      year: 2026,
      group: 2,
      entries: {
        "2026-01-03": { ...emptyEntry(), noteText: "• Penser au badge", workPost: "counter" },
        "2026-01-04": { ...emptyEntry(), noteText: "• Rendez-vous perso" },
      },
      leaveTypes: new Map([
        ["2026-01-05", "annual"],
        ["2026-01-07", "half"],
      ]),
      halfMoments: new Map([["2026-01-07", "afternoon"]]),
      halfBalances: new Map([["2026-01-07", "rtt"]]),
      closedDates: new Set(["2026-09-10"]),
      overtimeEntries: [
        { id: "ot-1", date: "2026-03-14", start: "18:00", end: "20:30", disposition: "paid" },
      ],
      mecenatEntries: [
        { id: "mec-1", date: "2026-05-20", start: "22:00", end: "01:00" },
      ],
      workSchedule: { start: "09:15", end: "17:15" },
      now: new Date("2026-01-01T10:00:00Z"),
    });

    expect(result.filename).toBe("planning-2026-groupe-2.ics");
    expect(result.blob.type).toContain("text/calendar");
    expect(result.eventCount).toBeGreaterThan(100);
    expect(result.content).toContain("BEGIN:VCALENDAR\r\n");
    expect(result.content).toContain("X-WR-CALNAME:Planning 2026 (Groupe 2)\r\n");
    expect(result.content).toContain("SUMMARY:Travail · Accueil\r\n");
    expect(result.content).toContain("SUMMARY:Congés annuels\r\n");
    expect(result.content).toContain("SUMMARY:Travail · 1/2 journée RTT (après-midi)\r\n");
    // Mercredi 2 décembre 2026 : journée de formation du groupe 2, marquée occupée.
    expect(result.content).toContain("DTSTART;VALUE=DATE:20261202\r\nDTEND;VALUE=DATE:20261203\r\nSUMMARY:Formation\r\nDESCRIPTION:Horaires : 9 h 15 – 17 h 15\r\nTRANSP:OPAQUE\r\n");
    // Fermeture exceptionnelle : jamais exportée en « Travail ».
    expect(result.content).toContain("DTSTART;VALUE=DATE:20260910\r\nDTEND;VALUE=DATE:20260911\r\nSUMMARY:Grand Palais fermé\r\nTRANSP:TRANSPARENT\r\n");
    expect(result.content).toContain("SUMMARY:Heures supplémentaires\r\n");
    expect(result.content).toContain("DTSTART:20260314T180000\r\n");
    expect(result.content).toContain("DTEND:20260314T203000\r\n");
    // Mécénat passant minuit : fin le lendemain.
    expect(result.content).toContain("SUMMARY:Mécénat\r\n");
    expect(result.content).toContain("DTSTART:20260520T220000\r\n");
    expect(result.content).toContain("DTEND:20260521T010000\r\n");
    expect(result.content).toContain("END:VCALENDAR\r\n");
  });

  it("échappe virgules, points-virgules et replie les longues lignes à 75 octets", () => {
    const result = createAnnualPlanningIcs({
      year: 2026,
      group: 1,
      entries: {
        "2026-02-10": {
          ...emptyEntry(),
          noteText: "Note très longue avec virgule, point-virgule; et beaucoup de texte pour vérifier le pliage RFC 5545 sur plusieurs lignes",
        },
      },
      leaveTypes: new Map(),
      halfMoments: new Map(),
      halfBalances: new Map(),
      now: new Date("2026-01-01T10:00:00Z"),
    });

    expect(result.content).toContain("virgule\\, point-virgule\\;");
    const unfoldedLines = result.content.split("\r\n");
    const encoder = new TextEncoder();
    for (const line of unfoldedLines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});
