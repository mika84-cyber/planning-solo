import { describe, expect, it } from "vitest";
import {
  buildPlanningRequestStart,
  sameSelectionChoice,
  selectableDatesInRange,
  toggleSortedDate,
} from "./usePlanningInteractionActions";

describe("interactions du planning", () => {
  it("ajoute et retire une date en conservant un ordre stable", () => {
    const source = ["2026-09-10", "2026-09-12"];
    expect(toggleSortedDate(source, "2026-09-09")).toEqual([
      "2026-09-09",
      "2026-09-10",
      "2026-09-12",
    ]);
    expect(toggleSortedDate(source, "2026-09-10")).toEqual(["2026-09-12"]);
    expect(source).toEqual(["2026-09-10", "2026-09-12"]);
  });

  it("laisse la durée d’une récupération de formation à saisir", () => {
    const start = buildPlanningRequestStart({
      kind: "recovery",
      initialDate: "2026-09-09",
      requestedType: "recovery_training",
      group: 2,
      workQuota: "half",
      isSelectable: () => true,
    });

    expect(start).toEqual({
      initialType: "recovery_training",
      sickRequest: false,
      selections: {
        "2026-09-09": {
          date: "2026-09-09",
          type: "recovery_training",
        },
      },
      warningDate: null,
    });
  });

  it("signale une date non sélectionnable sans l'ajouter", () => {
    const start = buildPlanningRequestStart({
      kind: "leave",
      initialDate: "2026-09-13",
      requestedType: "sick",
      group: 1,
      workQuota: "full",
      isSelectable: () => false,
    });

    expect(start.initialType).toBe("sick");
    expect(start.sickRequest).toBe(true);
    expect(start.selections).toEqual({});
    expect(start.warningDate).toBe("2026-09-13");
  });

  it("distingue journée entière, matin et après-midi pour basculer ou retirer une demi-journée CA", () => {
    expect(sameSelectionChoice(
      { date: "2026-09-10", type: "half", halfMoment: "morning" },
      { date: "2026-09-10", type: "half", halfMoment: "morning" },
    )).toBe(true);
    expect(sameSelectionChoice(
      { date: "2026-09-10", type: "half", start: "09:15", end: "13:00" },
      { date: "2026-09-10", type: "half", halfMoment: "morning" },
    )).toBe(true);
    expect(sameSelectionChoice(
      { date: "2026-09-10", type: "half", halfMoment: "morning" },
      { date: "2026-09-10", type: "half", halfMoment: "afternoon" },
    )).toBe(false);
    expect(sameSelectionChoice(
      { date: "2026-09-10", type: "annual" },
      { date: "2026-09-10", type: "half", halfMoment: "morning" },
    )).toBe(false);
  });

  it("sélectionne toutes les journées travaillées d'une plage, dans les deux sens, hors dates exclues", () => {
    const forward = selectableDatesInRange("2026-09-07", "2026-09-13", 2, (date) => date === "2026-09-10");
    const reverse = selectableDatesInRange("2026-09-13", "2026-09-07", 2, (date) => date === "2026-09-10");
    expect(forward).toEqual(reverse);
    expect(forward.length).toBeGreaterThan(0);
    expect(forward).not.toContain("2026-09-10");
  });

  it("démarre un congé souhaité comme les autres congés et distingue ses demi-journées", () => {
    const start = buildPlanningRequestStart({
      kind: "wish",
      initialDate: "2026-10-22",
      requestedType: "wish",
      group: 2,
      workQuota: "full",
      isSelectable: () => true,
    });
    expect(start).toEqual({
      initialType: "wish",
      sickRequest: false,
      selections: { "2026-10-22": { date: "2026-10-22", type: "wish" } },
      warningDate: null,
    });
    expect(sameSelectionChoice(
      { date: "2026-10-22", type: "wish", halfMoment: "morning" },
      { date: "2026-10-22", type: "wish", halfMoment: "morning" },
    )).toBe(true);
    expect(sameSelectionChoice(
      { date: "2026-10-22", type: "wish", halfMoment: "morning" },
      { date: "2026-10-22", type: "wish", halfMoment: "afternoon" },
    )).toBe(false);
    expect(sameSelectionChoice(
      { date: "2026-10-22", type: "wish" },
      { date: "2026-10-22", type: "wish", halfMoment: "morning" },
    )).toBe(false);
  });
});
