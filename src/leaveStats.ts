import { EMPTY_MANUAL_ADJUSTMENTS } from "./payAllowances";
import { annualCharges, CARRY_DEADLINE, FIRST_CARRY_YEAR } from "./annualCarryOver";
import { fractionAllowance, isOffSeasonDate } from "./fractionRules";
import type { CetAccount } from "./cet";
import type { BalanceType, LeavePeriod, ManualYearAdjustments } from "./appModel";
import {
  COUNTED_ONLY_TYPES,
  LEAVE_ALLOWANCES,
  addDays,
  dateKey,
  fromKey,
  getDayInfo,
  halfBalanceOf,
  type CountedOnlyType,
} from "./planningLogic";

export type LeaveStatsInput = {
  year: number;
  today: Date;
  periods: LeavePeriod[];
  group: number;
  manualAdjustments: Record<string, ManualYearAdjustments> | undefined;
  cetAccount?: Pick<CetAccount, "enabled" | "operations">;
};

/** Soldes de congés d'une année et suivis sans droit à consommer.
 *
 *  Les jours fériés et les jours non travaillés du cycle ne sont jamais
 *  déduits, et une même date ne peut être comptée deux fois pour un même
 *  type, même si deux périodes se recouvrent.
 */
export function computeLeaveStats({
  year,
  today,
  periods,
  group,
  manualAdjustments,
  cetAccount,
}: LeaveStatsInput) {
  const todayKey = dateKey(today);
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;
  const counted = new Set<string>();
  const manual =
    manualAdjustments?.[String(year)] ??
    EMPTY_MANUAL_ADJUSTMENTS;
  const used: Record<BalanceType, number> = {
    annual: manual.annualUsed,
    rtt: manual.rttUsed,
    fraction: manual.fractionUsed,
  };
  const details: Record<
    BalanceType,
    Array<{ date: string; units: number; period: LeavePeriod }>
  > = {
    annual: [],
    rtt: [],
    fraction: [],
  };
  // Suivis à part : comptés, mais sans droit à consommer.
  const countedOnly: Record<
    CountedOnlyType,
    { used: number; details: Array<{ date: string; units: number; period: LeavePeriod }> }
  > = {
    sick: { used: 0, details: [] },
    strike: { used: 0, details: [] },
    childcare: { used: 0, details: [] },
    exceptional: { used: 0, details: [] },
    other: { used: 0, details: [] },
    cet: { used: 0, details: [] },
    work_accident: { used: 0, details: [] },
  };
  for (const period of periods) {
    if (
      !period.leaveType ||
      period.to < first ||
      period.from > last
    )
      continue;
    // Une récupération rend des heures déjà travaillées : rien n'est déduit,
    // et elle n'alimente aucun compteur non plus.
    if (period.leaveType === "recovery")
      continue;
    // Une demi-journée est prise sur le solde choisi, CA par défaut ; une
    // demi-journée d'ASA ou de Divers rejoint leur compteur, sans quota.
    const category =
      period.leaveType === "half" ? halfBalanceOf(period) : period.leaveType;
    const countedType = COUNTED_ONLY_TYPES.includes(category as CountedOnlyType)
      ? (category as CountedOnlyType)
      : null;
    // Les CA et les fractionnements suivent le report jusqu'au 30 avril : décomptés plus bas.
    if (category === "annual" || category === "fraction") continue;
    const units = period.leaveType === "half" ? 0.5 : 1;
    const from = period.from < first ? first : period.from;
    const to = period.to > last ? last : period.to;
    for (
      let date = fromKey(from);
      dateKey(date) <= to;
      date = addDays(date, 1)
    ) {
      const key = dateKey(date);
      const info = getDayInfo(date, period.group || group);
      if (info.holiday || info.kind === "off") continue;
      const countKey = `${category}:${key}:${units}`;
      if (counted.has(countKey)) continue;
      counted.add(countKey);
      if (countedType) {
        countedOnly[countedType].used += units;
        countedOnly[countedType].details.push({ date: key, units, period });
        continue;
      }
      used[category as BalanceType] += units;
      details[category as BalanceType].push({ date: key, units, period });
    }
  }
  // Congés annuels, RTT et fractionnement : les jours versés au CET sont
  // retirés dès l'année du versement ; les restes de CA et fractionnement se
  // prennent jusqu'au 30 avril suivant, avant ceux de l'année en cours.
  const cetDeposited = (target: number, source: BalanceType) =>
    (cetAccount?.enabled ? cetAccount.operations : []).reduce(
      (sum, op) => sum + (op.kind === "deposit" && op.source === source && op.date.startsWith(`${target}-`) ? op.days : 0),
      0,
    );
  const annualAvailable = (target: number) =>
    Math.max(
      0,
      LEAVE_ALLOWANCES.annual -
        (manualAdjustments?.[String(target)] ?? EMPTY_MANUAL_ADJUSTMENTS).annualUsed -
        cetDeposited(target, "annual"),
    );
  const groupedPeriods = periods.map((period) => ({ ...period, group: period.group || group }));
  const { charges, charged } = annualCharges(groupedPeriods, annualAvailable);
  for (const charge of charges) {
    if (charge.year !== year) continue;
    used.annual += charge.units;
    details.annual.push({ date: charge.date, units: charge.units, period: charge.period });
  }
  const offSeasonOf = (target: number) =>
    charges.reduce((sum, c) => sum + (c.year === target && isOffSeasonDate(c.date) ? c.units : 0), 0);
  const fractionAvailable = (target: number) =>
    Math.max(
      0,
      fractionAllowance(target, offSeasonOf(target)) -
        (manualAdjustments?.[String(target)] ?? EMPTY_MANUAL_ADJUSTMENTS).fractionUsed -
        cetDeposited(target, "fraction"),
    );
  const { charges: fractionCharges, charged: fractionCharged } = annualCharges(groupedPeriods, fractionAvailable, "fraction");
  for (const charge of fractionCharges) {
    if (charge.year !== year) continue;
    used.fraction += charge.units;
    details.fraction.push({ date: charge.date, units: charge.units, period: charge.period });
  }
  const unitsOf = (target: number, dateYear: number) =>
    charges.reduce((sum, c) => sum + (c.year === target && c.date.startsWith(`${dateYear}-`) ? c.units : 0), 0);
  const prevYear = year - 1;
  const prevFractionRemaining = prevYear >= FIRST_CARRY_YEAR
    ? Math.max(0, fractionAvailable(prevYear) - (fractionCharged.get(prevYear) || 0))
    : 0;
  const annualCarry = {
    /** Reste des CA (et fractionnement) de l'année précédente, à prendre avant le 30 avril. */
    fromPrevious: prevYear >= FIRST_CARRY_YEAR
      ? {
          year: prevYear,
          used: unitsOf(prevYear, year),
          remaining: Math.max(0, annualAvailable(prevYear) - (charged.get(prevYear) || 0)),
          fractionRemaining: prevFractionRemaining,
          deadline: `${year}-${CARRY_DEADLINE}`,
        }
      : null,
    /** CA de l'année déjà posés du 1er janvier au 30 avril suivant. */
    intoNext: year >= FIRST_CARRY_YEAR ? unitsOf(year, year + 1) : 0,
    deadline: `${year + 1}-${CARRY_DEADLINE}`,
  };
  // Dès 2027, le fractionnement se gagne avec les CA posés hors mai–octobre
  // (les demi-journées comptent pour moitié) ; les CA saisis sans date n'y
  // entrent pas, faute de savoir quand ils ont été pris.
  const offSeasonDays = details.annual
    .filter((detail) => isOffSeasonDate(detail.date))
    .reduce((sum, detail) => sum + detail.units, 0);
  const allowances: Record<BalanceType, number> = {
    annual: LEAVE_ALLOWANCES.annual,
    rtt: LEAVE_ALLOWANCES.rtt,
    fraction: fractionAllowance(year, offSeasonDays),
  };
  return {
    annualCarry,
    offSeasonDays,
    balances: (["annual", "rtt", "fraction"] as const).map((type) => {
      const manualUsed = manual[`${type}Used` as "annualUsed" | "rttUsed" | "fractionUsed"];
      const cetUsed = cetDeposited(year, type);
      const sortedDetails = details[type].sort((a, b) => a.date.localeCompare(b.date));
      return {
        type,
        allowance: allowances[type],
        manualUsed,
        cetUsed,
        used: used[type],
        taken: manualUsed + sortedDetails.filter((detail) => detail.date <= todayKey).reduce((sum, detail) => sum + detail.units, 0),
        upcoming: sortedDetails.filter((detail) => detail.date > todayKey).reduce((sum, detail) => sum + detail.units, 0),
        remaining: allowances[type] - used[type] - cetUsed,
        details: sortedDetails,
      };
    }),
    countedOnly,
  };
}
