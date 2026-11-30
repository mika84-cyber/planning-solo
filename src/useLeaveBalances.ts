import { useMemo } from "react";
import type {
  BalanceType,
  LeavePeriod,
  ManualYearAdjustments,
  RequestKind,
  SelectedDay,
} from "./appModel";
import type { CetAccount } from "./cet";
import { computeLeaveStats } from "./leaveStats";
import { EMPTY_MANUAL_ADJUSTMENTS } from "./payAllowances";
import {
  TYPE_LABELS,
  addDays,
  dateKey,
  fromKey,
  getDayInfo,
  leaveTypeLabel,
  type CountedOnlyType,
} from "./planningLogic";
import { exceededLeaveBalance, type LeaveRemainingByYear } from "./RequestValidationSummary";

type LeaveBalancesInput = {
  /** L'année dont les soldes sont affichés. */
  absenceYear: number;
  now: Date;
  periods: LeavePeriod[];
  group: number;
  manualAdjustments: Record<string, ManualYearAdjustments> | undefined;
  cetAccount?: CetAccount;
  /** Les dates choisies dans la demande en cours, par ordre chronologique. */
  selectedList: SelectedDay[];
  requestKind: RequestKind | null;
  /** Le solde dont le détail est ouvert. */
  balanceDetailType: BalanceType | CountedOnlyType | null;
};

/** Soldes restants d'une année (CA, RTT, fractionnement). Le solde repart au
 *  1er janvier ; du 1er janvier au 30 avril, le reste des CA de l'année
 *  précédente (hors CET) s'ajoute aux CA. */
export function remainingLeaveForYear(
  year: number,
  today: Date,
  periods: Parameters<typeof computeLeaveStats>[0]["periods"],
  group: number,
  manualAdjustments: Parameters<typeof computeLeaveStats>[0]["manualAdjustments"],
  cetAccount?: CetAccount,
) {
  const stats = computeLeaveStats({ year, today, periods, group, manualAdjustments, cetAccount });
  const todayKey = dateKey(today);
  const carry = stats.annualCarry.fromPrevious;
  const open = Boolean(carry && todayKey >= `${year}-01-01` && todayKey <= carry.deadline);
  const carriedAnnual = open && carry ? carry.remaining : 0;
  const carriedFraction = open && carry ? carry.fractionRemaining : 0;
  return Object.fromEntries(stats.balances.map((balance) => [
    balance.type,
    balance.remaining + (balance.type === "annual" ? carriedAnnual : balance.type === "fraction" ? carriedFraction : 0),
  ])) as LeaveRemainingByYear[string];
}

/** Jours de congé CET posés dans le planning, toutes années confondues
 *  (jours travaillés seulement), déjà retirés du solde CET suivi. */
export function plannedCetLeaveDays(periods: LeavePeriod[], group: number) {
  const dates = new Set<string>();
  for (const period of periods) {
    if (period.leaveType !== "cet") continue;
    for (let date = fromKey(period.from); dateKey(date) <= period.to; date = addDays(date, 1)) {
      const info = getDayInfo(date, period.group || group);
      if (!info.holiday && info.kind !== "off") dates.add(dateKey(date));
    }
  }
  return dates.size;
}

/**
 * Les soldes de congés de l'année affichée et ce qui en découle : reste de
 * CA reporté jusqu'au 30 avril, soldes par type et par année pour la demande
 * en cours, jours CET posés, et le détail d'un solde ouvert.
 */
export function useLeaveBalances({
  absenceYear,
  now,
  periods,
  group,
  manualAdjustments,
  cetAccount,
  selectedList,
  requestKind,
  balanceDetailType,
}: LeaveBalancesInput) {
  const leaveStats = useMemo(
    () =>
      computeLeaveStats({
        year: absenceYear,
        today: now,
        periods,
        group,
        manualAdjustments,
        cetAccount,
      }),
    [periods, absenceYear, group, manualAdjustments, cetAccount, now],
  );

  const activeManualAdjustments =
    manualAdjustments?.[String(absenceYear)] ??
    EMPTY_MANUAL_ADJUSTMENTS;
  const manualSundayLeaveTotal =
    activeManualAdjustments.sundayLeaveJanJun +
    activeManualAdjustments.sundayLeaveJulSep +
    activeManualAdjustments.sundayLeaveOctNov +
    activeManualAdjustments.sundayLeaveDec;

  // Totaux des seuls congés à quota : la maladie n'y entre pas.
  // Du 1er janvier au 30 avril, les CA et fractionnements restants de l'année
  // précédente (hors CET) s'ajoutent ; avant, ils restent sur leur année.
  const todayKey = dateKey(now);
  const prevCarry = leaveStats.annualCarry.fromPrevious;
  const carryWindowOpen = Boolean(
    prevCarry && todayKey >= `${absenceYear}-01-01` && todayKey <= prevCarry.deadline,
  );
  const carriedAnnualRemaining = carryWindowOpen && prevCarry ? prevCarry.remaining : 0;
  const carriedFractionRemaining = carryWindowOpen && prevCarry ? prevCarry.fractionRemaining : 0;
  const carriedLeaveRemaining = carriedAnnualRemaining + carriedFractionRemaining;
  const carryUrgent = Boolean(
    carryWindowOpen &&
      carriedLeaveRemaining > 0 &&
      prevCarry &&
      Math.round((fromKey(prevCarry.deadline).getTime() - fromKey(todayKey).getTime()) / 86_400_000) <= 15,
  );
  const totalLeaveRemaining = leaveStats.balances.reduce(
    (total, balance) => total + balance.remaining,
    carriedLeaveRemaining,
  );
  const cetLeaveBalances = {
    annual:
      leaveStats.balances.find((balance) => balance.type === "annual")?.remaining || 0,
    rtt:
      leaveStats.balances.find((balance) => balance.type === "rtt")?.remaining || 0,
    fraction:
      leaveStats.balances.find((balance) => balance.type === "fraction")?.remaining || 0,
  };
  const leaveRemainingByType = Object.fromEntries(
    leaveStats.balances.map((balance) => [
      balance.type,
      balance.remaining +
        (balance.type === "annual"
          ? carriedAnnualRemaining
          : balance.type === "fraction"
            ? carriedFractionRemaining
            : 0),
    ]),
  ) as Partial<Record<BalanceType, number>>;
  // Le solde repart au 1er janvier : chaque date compte sur le solde de son
  // année, même posée à l'avance (une date de 2027 choisie en 2026).
  const selectedYears = [...new Set(selectedList.map((item) => item.date.slice(0, 4)))].sort().join(",");
  const leaveRemainingByYear = useMemo(
    () => Object.fromEntries(selectedYears.split(",").filter(Boolean).map((yearKey) => [
      yearKey,
      remainingLeaveForYear(Number(yearKey), now, periods, group, manualAdjustments, cetAccount),
    ])) as LeaveRemainingByYear,
    [selectedYears, now, periods, group, manualAdjustments, cetAccount],
  );
  const leaveSelectionOverBalance = requestKind === "leave" && Boolean(
    exceededLeaveBalance(selectedList, group, leaveRemainingByType, leaveRemainingByYear),
  );
  const cetAnnualDaysTaken =
    leaveStats.balances.find((balance) => balance.type === "annual")?.used || 0;
  const cetPlannedLeaveDays = useMemo(() => plannedCetLeaveDays(periods, group), [periods, group]);
  const balanceDetail = useMemo(() => {
    if (!balanceDetailType) return null;
    if (balanceDetailType !== "annual" && balanceDetailType !== "rtt" &&
      balanceDetailType !== "fraction") {
      const counted = leaveStats.countedOnly[balanceDetailType];
      return {
        title: TYPE_LABELS[balanceDetailType],
        quota: false,
        allowance: 0,
        manualUsed: 0,
        remaining: 0,
        used: counted.used,
        details: counted.details,
      };
    }
    const balance = leaveStats.balances.find(
      (item) => item.type === balanceDetailType,
    );
    return balance
      ? { title: leaveTypeLabel(balance.type), quota: true, ...balance }
      : null;
  }, [balanceDetailType, leaveStats]);
  const recentBalanceDetailDates = useMemo(
    () =>
      new Set(
        (balanceDetail?.details ?? [])
          .map((detail) => detail.date)
          .sort((a, b) => b.localeCompare(a))
          .slice(0, 3),
      ),
    [balanceDetail],
  );
  const balanceDetailPeriods = useMemo(() => {
    const todayKey = dateKey(now);
    const details = balanceDetail?.details ?? [];
    return [
      {
        key: "taken",
        label: "Congés déjà pris",
        details: details
          .filter((detail) => detail.date <= todayKey)
          .sort((a, b) => b.date.localeCompare(a.date)),
      },
      {
        key: "upcoming",
        label: "Congés à venir",
        details: details
          .filter((detail) => detail.date > todayKey)
          .sort((a, b) => a.date.localeCompare(b.date)),
      },
    ].map((period) => ({
      ...period,
      units: period.details.reduce((total, detail) => total + detail.units, 0),
    }));
  }, [balanceDetail, now]);

  return {
    leaveStats,
    activeManualAdjustments,
    manualSundayLeaveTotal,
    carryWindowOpen,
    carriedAnnualRemaining,
    carriedLeaveRemaining,
    carryUrgent,
    totalLeaveRemaining,
    cetLeaveBalances,
    leaveRemainingByType,
    leaveRemainingByYear,
    leaveSelectionOverBalance,
    cetAnnualDaysTaken,
    cetPlannedLeaveDays,
    balanceDetail,
    recentBalanceDetailDates,
    balanceDetailPeriods,
  };
}
