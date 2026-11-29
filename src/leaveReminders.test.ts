import { describe, expect, it } from "vitest";
import { computeLeaveProactiveReminders } from "./leaveReminders";

describe("computeLeaveProactiveReminders", () => {
  it("alerte entre le 1er janvier et le 30 avril quand il reste des CA reportés", () => {
    const warn = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-03-10",
      annualCarry: { fromPrevious: { year: 2026, used: 1, remaining: 3, deadline: "2027-04-30" } },
      offSeasonDays: 0,
      annualRemaining: 25,
    });
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({
      id: "carry-over",
      tone: "warn",
      title: "3 jours reportés de 2026 à poser avant le 30 avril",
      actionLabel: "Poser des CA",
    });

    const urgent = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-04-20",
      annualCarry: { fromPrevious: { year: 2026, used: 0, remaining: 1, deadline: "2027-04-30" } },
      offSeasonDays: 0,
      annualRemaining: 25,
    });
    expect(urgent[0].tone).toBe("urgent");
    expect(urgent[0].detail).toContain("10 jours");
  });

  it("se tait après le 30 avril ou en 2026 sans report ni règle de fractionnement", () => {
    expect(
      computeLeaveProactiveReminders({
        year: 2026,
        todayKey: "2026-03-15",
        annualCarry: { fromPrevious: null },
        offSeasonDays: 2,
        annualRemaining: 20,
      }),
    ).toEqual([]);

    expect(
      computeLeaveProactiveReminders({
        year: 2027,
        todayKey: "2027-05-02",
        annualCarry: { fromPrevious: { year: 2026, used: 0, remaining: 2, deadline: "2027-04-30" } },
        offSeasonDays: 0,
        annualRemaining: 25,
      }),
    ).toEqual([]);
  });

  it("suit les paliers de fractionnement à partir de 2027 (1 à 3,5 j, 4 à 6,5 j, 7 j+)", () => {
    const nearFirst = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-06-01",
      annualCarry: { fromPrevious: null },
      offSeasonDays: 2.5,
      annualRemaining: 10,
    });
    expect(nearFirst[0]).toMatchObject({
      id: "fraction",
      tone: "info",
      title: "Fractionnement : plus que 1,5 j pour +1 jour",
      progress: { value: 2.5, max: 4 },
    });

    const nearSecond = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-06-01",
      annualCarry: { fromPrevious: null },
      offSeasonDays: 5,
      annualRemaining: 5,
    });
    expect(nearSecond[0]).toMatchObject({
      id: "fraction",
      tone: "info",
      title: "1 jour de fractionnement acquis",
      progress: { value: 5, max: 7 },
    });

    const maxed = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-06-01",
      annualCarry: { fromPrevious: null },
      offSeasonDays: 7,
      annualRemaining: 0,
    });
    expect(maxed[0]).toMatchObject({
      id: "fraction",
      tone: "ok",
      title: "2 jours de fractionnement acquis",
    });

    // Année passée : pas d'incitation à poser des CA.
    expect(
      computeLeaveProactiveReminders({
        year: 2027,
        todayKey: "2028-02-01",
        annualCarry: { fromPrevious: null },
        offSeasonDays: 2,
        annualRemaining: 10,
      }),
    ).toEqual([]);
  });
});
