import { describe, expect, it } from "vitest";
import { computeLeaveProactiveReminders } from "./leaveReminders";

describe("computeLeaveProactiveReminders", () => {
  it("alerte entre le 1er janvier et le 30 avril quand il reste des CA ou fractionnements reportés", () => {
    const warn = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-03-10",
      annualCarry: { fromPrevious: { year: 2026, used: 1, remaining: 3, fractionRemaining: 2, deadline: "2027-04-30" } },
      holidayRecoveryMinutes: 495,
    });
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({
      id: "carry-over",
      tone: "warn",
      badge: "30",
      badgeUnit: "avr",
      kicker: "Report 2026",
      title: "3 CA, 2 fractionnements, 8 h 15 férié",
      detail: "À poser avant le 30 avril",
      actionLabel: "Poser",
      actionKind: "leave",
    });

    const recoveryOnly = computeLeaveProactiveReminders({
      year: 2027,
      todayKey: "2027-04-20",
      annualCarry: { fromPrevious: { year: 2026, used: 0, remaining: 0, fractionRemaining: 0, deadline: "2027-04-30" } },
      holidayRecoveryMinutes: 495,
    });
    expect(recoveryOnly[0]).toMatchObject({
      tone: "urgent",
      title: "8 h 15 férié",
      actionKind: "recovery",
    });
  });

  it("se tait après le 30 avril, sans report ou en 2026", () => {
    expect(
      computeLeaveProactiveReminders({
        year: 2026,
        todayKey: "2026-03-15",
        annualCarry: { fromPrevious: null },
      }),
    ).toEqual([]);

    expect(
      computeLeaveProactiveReminders({
        year: 2027,
        todayKey: "2027-05-02",
        annualCarry: { fromPrevious: { year: 2026, used: 0, remaining: 2, fractionRemaining: 1, deadline: "2027-04-30" } },
      }),
    ).toEqual([]);

    expect(
      computeLeaveProactiveReminders({
        year: 2027,
        todayKey: "2027-02-15",
        annualCarry: { fromPrevious: { year: 2026, used: 2, remaining: 0, fractionRemaining: 0, deadline: "2027-04-30" } },
      }),
    ).toEqual([]);
  });
});
