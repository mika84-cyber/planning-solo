import { describe, expect, it } from "vitest";
import { annualCharges } from "./annualCarryOver";
import { computeLeaveStats } from "./leaveStats";
import { EMPTY_MANUAL_ADJUSTMENTS } from "./payAllowances";
import { addDays, dateKey, fromKey, getDayInfo } from "./planningLogic";
import { remainingLeaveForYear } from "./useLeaveBalances";

function workDays(from: string, count: number) {
  const days: string[] = [];
  for (let date = fromKey(from); days.length < count; date = addDays(date, 1)) {
    const info = getDayInfo(date, 2);
    if (!info.holiday && info.kind !== "off") days.push(dateKey(date));
  }
  return days;
}
const annual = (date: string, id = date) => ({ id, from: date, to: date, leaveType: "annual" as const, group: 2 });
const manual = (year: string, annualUsed: number) => ({ [year]: { ...EMPTY_MANUAL_ADJUSTMENTS, annualUsed } });

describe("report des congés annuels jusqu'au 30 avril", () => {
  it("prend d'abord le reste de l'année précédente, jusqu'au 30 avril seulement", () => {
    const [january, february] = workDays("2027-01-11", 2);
    const [may] = workDays("2027-05-10", 1);
    // 2026 : il ne reste que 1,5 jour.
    const available = (year: number) => (year === 2026 ? 1.5 : 29);
    const { charges } = annualCharges([annual(january), annual(february), annual(may)], available);
    expect(charges.map(({ date, units, year }) => [date, units, year])).toEqual([
      [january, 1, 2026],
      [february, 0.5, 2026],
      [february, 0.5, 2027],
      [may, 1, 2027],
    ]);
  });

  it("ne reporte rien avant 2026 et rien après le 30 avril", () => {
    const [january2026] = workDays("2026-01-12", 1);
    expect(annualCharges([annual(january2026)], () => 29).charges[0].year).toBe(2026);
  });

  it("montre le report dans les soldes des deux années", () => {
    const winter = workDays("2027-01-11", 3);
    const periods = winter.map((date) => annual(date));
    const stats2026 = computeLeaveStats({ year: 2026, today: new Date(2026, 8, 27), periods: periods as never, group: 2, manualAdjustments: manual("2026", 27) });
    const cp2026 = stats2026.balances.find((balance) => balance.type === "annual");
    // 2 jours restaient en 2026 : ils partent en janvier 2027.
    expect(cp2026).toMatchObject({ used: 29, remaining: 0, upcoming: 2 });
    expect(stats2026.annualCarry).toMatchObject({ intoNext: 2, deadline: "2027-04-30" });

    const stats2027 = computeLeaveStats({ year: 2027, today: new Date(2026, 8, 27), periods: periods as never, group: 2, manualAdjustments: manual("2026", 27) });
    expect(stats2027.balances.find((balance) => balance.type === "annual")).toMatchObject({ used: 1, remaining: 28 });
    expect(stats2027.annualCarry.fromPrevious).toMatchObject({ year: 2026, used: 2, remaining: 0, deadline: "2027-04-30" });
  });

  it("laisse les RTT sur leur année", () => {
    const [january] = workDays("2027-01-11", 1);
    const stats = computeLeaveStats({ year: 2026, today: new Date(2026, 8, 27), periods: [{ id: "rtt", from: january, to: january, leaveType: "rtt", group: 2 }] as never, group: 2, manualAdjustments: undefined });
    expect(stats.balances.find((balance) => balance.type === "rtt")?.used).toBe(0);
  });

  it("exclut les CA versés sur le CET des jours reportés jusqu'au 30 avril", () => {
    // 22 CA pris en 2026 -> 7 restants, dont 5 versés sur le CET : seuls 2 se reportent jusqu'au 30 avril 2027.
    const cetAccount = {
      enabled: true,
      workRule: "six_days" as const,
      initialBalance: 0,
      operations: [
        { id: "d1", date: "2026-12-01", kind: "deposit" as const, source: "annual" as const, days: 5 },
        { id: "d2", date: "2026-12-01", kind: "deposit" as const, source: "rtt" as const, days: 2 },
      ],
    };
    const stats2027 = computeLeaveStats({
      year: 2027,
      today: new Date(2027, 1, 15),
      periods: [],
      group: 2,
      manualAdjustments: manual("2026", 22),
      cetAccount,
    });
    expect(stats2027.annualCarry.fromPrevious).toEqual({
      year: 2026,
      used: 0,
      remaining: 2,
      fractionRemaining: 2,
      deadline: "2027-04-30",
    });

    // Si tous les CA (7) et les fractionnements (2) restants sont mis sur le CET, plus rien ne reste.
    const allDeposited = computeLeaveStats({
      year: 2027,
      today: new Date(2027, 1, 15),
      periods: [],
      group: 2,
      manualAdjustments: manual("2026", 22),
      cetAccount: {
        ...cetAccount,
        operations: [
          { id: "d3", date: "2026-12-01", kind: "deposit" as const, source: "annual" as const, days: 7 },
          { id: "d4", date: "2026-12-01", kind: "deposit" as const, source: "fraction" as const, days: 2 },
        ],
      },
    });
    expect(allDeposited.annualCarry.fromPrevious?.remaining).toBe(0);
    expect(allDeposited.annualCarry.fromPrevious?.fractionRemaining).toBe(0);

    // Dès décembre 2026, les jours versés au CET sortent immédiatement du solde 2026 (sans gonfler les CA pris).
    const statsDec2026 = computeLeaveStats({
      year: 2026,
      today: new Date(2026, 11, 15),
      periods: [],
      group: 2,
      manualAdjustments: manual("2026", 22),
      cetAccount,
    });
    expect(statsDec2026.balances.find((b) => b.type === "annual")).toMatchObject({ used: 22, cetUsed: 5, remaining: 2 });
    expect(statsDec2026.balances.find((b) => b.type === "rtt")).toMatchObject({ used: 0, cetUsed: 2, remaining: 13 });
  });

  it("reporte aussi les fractionnements de 2026 jusqu'au 30 avril 2027 sans entamer 2027", () => {
    const [feb] = workDays("2027-02-08", 1);
    const periods = [{ id: "f1", from: feb, to: feb, leaveType: "fraction" as const, group: 2 }];
    const stats2026 = computeLeaveStats({
      year: 2026,
      today: new Date(2027, 1, 1),
      periods: periods as never,
      group: 2,
      manualAdjustments: undefined,
    });
    expect(stats2026.balances.find((b) => b.type === "fraction")).toMatchObject({ used: 1, remaining: 1 });

    const stats2027 = computeLeaveStats({
      year: 2027,
      today: new Date(2027, 1, 1),
      periods: periods as never,
      group: 2,
      manualAdjustments: undefined,
    });
    // Le jour de février 2027 part sur 2026 : Fract. 2027 reste à 0 pris, et il reste 1 fractionnement reporté.
    expect(stats2027.balances.find((b) => b.type === "fraction")).toMatchObject({ used: 0, remaining: 0 });
    expect(stats2027.annualCarry.fromPrevious?.fractionRemaining).toBe(1);

    // Le solde posable en février 2027 inclut ce jour de fractionnement reporté.
    const available = remainingLeaveForYear(2027, new Date(2027, 1, 1), periods as never, 2, undefined);
    expect(available.fraction).toBe(1);
  });

  it("impute un congé annuel anticipé (balanceYear) sur le solde de l'année suivante sans entamer l'année en cours", () => {
    const [dec1, dec2] = workDays("2026-12-21", 2);
    const all2026Used = {
      "2026": { ...EMPTY_MANUAL_ADJUSTMENTS, annualUsed: 29, rttUsed: 15, fractionUsed: 2 },
    };
    const periods = [
      { id: "adv1", from: dec1, to: dec1, leaveType: "annual" as const, balanceYear: 2027, group: 2 },
      { id: "adv2", from: dec2, to: dec2, leaveType: "half" as const, halfMoment: "morning" as const, balanceYear: 2027, group: 2 },
    ];
    const stats2026 = computeLeaveStats({
      year: 2026,
      today: new Date(2026, 11, 15),
      periods: periods as never,
      group: 2,
      manualAdjustments: all2026Used,
    });
    expect(stats2026.balances.find((b) => b.type === "annual")).toMatchObject({ used: 29, remaining: 0 });
    expect(stats2026.balances.find((b) => b.type === "rtt")).toMatchObject({ used: 15, remaining: 0 });
    expect(stats2026.balances.find((b) => b.type === "fraction")).toMatchObject({ used: 2, remaining: 0 });

    const stats2027 = computeLeaveStats({
      year: 2027,
      today: new Date(2026, 11, 15),
      periods: periods as never,
      group: 2,
      manualAdjustments: all2026Used,
    });
    expect(stats2027.balances.find((b) => b.type === "annual")).toMatchObject({
      used: 1.5,
      remaining: 27.5,
    });
    expect(remainingLeaveForYear(2027, new Date(2026, 11, 15), periods as never, 2, all2026Used).annual).toBe(27.5);
  });
});
