/** Report des congés annuels, d'après la note « Demande de congé » : les CA
 *  (et jours spécifiques du ministère) d'une année se prennent jusqu'au
 *  30 avril de l'année suivante ; les ARTT, eux, s'arrêtent au 31 décembre.
 *
 *  Chaque jour de CA — et chaque demi-journée prise sur les CA — est rattaché
 *  à l'année dont il consomme le solde. Du 1er janvier au 30 avril, le reste
 *  de l'année précédente part en premier, puis le solde de l'année en cours.
 *  Le report ne vaut qu'à partir de 2026, première année suivie par
 *  l'application : avant, les restes sont inconnus.
 *
 *  Partagé par l'application et le serveur. */
import { addDays, dateKey, fromKey, getDayInfo, halfBalanceOf, isStoredHalfBalance } from "./planningLogic";

export const FIRST_CARRY_YEAR = 2026;
/** Dernier jour (mois-jour) où les CA de l'année précédente se prennent. */
export const CARRY_DEADLINE = "04-30";

export type CarryPeriod = {
  from: string;
  to: string;
  leaveType?: string;
  halfBalance?: string;
  /** Année de solde anticipée (année suivante), uniquement pour un CA. */
  balanceYear?: number;
  group: number;
};

/** Valide une année de solde anticipée (dateYear + 1) : réservée aux CA
 *  (journée entière ou demi-journée CA) dont les bornes restent sur la même année. */
export function validAdvanceBalanceYear(
  from: string,
  to: string,
  leaveType: string | undefined,
  halfBalance: string | undefined,
  balanceYear: unknown,
) {
  const year = Number(balanceYear);
  if (!Number.isInteger(year) || !from || !to) return undefined;
  const fromYear = Number(from.slice(0, 4));
  const toYear = Number(to.slice(0, 4));
  if (!Number.isInteger(fromYear) || fromYear !== toYear || year !== fromYear + 1) return undefined;
  const isAnnual = leaveType === "annual" || (leaveType === "half" && !isStoredHalfBalance(halfBalance));
  return isAnnual ? year : undefined;
}

/** Vrai lorsque tous les compteurs de congés d’une année (CA, RTT, fractionnement) sont à zéro. */
export function allLeaveBalancesZero(
  remaining: Partial<Record<"annual" | "rtt" | "fraction", number>> | undefined,
) {
  if (!remaining) return false;
  return (remaining.annual ?? 0) <= 0 && (remaining.rtt ?? 0) <= 0 && (remaining.fraction ?? 0) <= 0;
}

export type AnnualCharge<P extends CarryPeriod = CarryPeriod> = {
  date: string;
  units: number;
  /** Année dont le solde de CA est décompté. */
  year: number;
  period: P;
};

function chargesCategory(period: CarryPeriod, category: "annual" | "fraction") {
  if (category === "fraction") return period.leaveType === "fraction" || (period.leaveType === "half" && halfBalanceOf(period) === "fraction");
  if (period.leaveType === "annual") return true;
  return period.leaveType === "half" && !isStoredHalfBalance(period.halfBalance);
}

/** Rattache chaque jour de CA (ou de fractionnement) à son année de solde. */
export function annualCharges<P extends CarryPeriod>(
  periods: readonly P[],
  available: (year: number) => number,
  category: "annual" | "fraction" = "annual",
) {
  const days: Array<{ date: string; units: number; period: P }> = [];
  const seen = new Set<string>();
  for (const period of periods) {
    if (!chargesCategory(period, category) || !period.from || !period.to) continue;
    const units = period.leaveType === "half" ? 0.5 : 1;
    for (let date = fromKey(period.from); dateKey(date) <= period.to; date = addDays(date, 1)) {
      const key = dateKey(date);
      const info = getDayInfo(date, period.group);
      if (info.holiday || info.kind === "off") continue;
      const unique = `${key}:${units}`;
      if (seen.has(unique)) continue;
      seen.add(unique);
      days.push({ date: key, units, period });
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const charged = new Map<number, number>();
  const remaining = (year: number) => available(year) - (charged.get(year) || 0);
  const charges: AnnualCharge<P>[] = [];
  const charge = (day: (typeof days)[number], year: number, units: number) => {
    charged.set(year, (charged.get(year) || 0) + units);
    charges.push({ date: day.date, units, year, period: day.period });
  };
  for (const day of days) {
    const year = Number(day.date.slice(0, 4));
    const advanceYear = category === "annual"
      ? validAdvanceBalanceYear(day.date, day.date, day.period.leaveType, day.period.halfBalance, day.period.balanceYear)
      : undefined;
    if (advanceYear) {
      charge(day, advanceYear, day.units);
      continue;
    }
    const previous = year - 1;
    const carry = previous >= FIRST_CARRY_YEAR && day.date.slice(5) <= CARRY_DEADLINE
      ? Math.max(0, remaining(previous))
      : 0;
    const fromCarry = Math.min(carry, day.units);
    if (fromCarry > 0) charge(day, previous, fromCarry);
    if (day.units - fromCarry > 0) charge(day, year, day.units - fromCarry);
  }
  return { charges, charged };
}
