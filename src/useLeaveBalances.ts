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
  /** L'année actuellement affichée dans le calendrier (pour le congé anticipé sur l'année suivante). */
  viewYear?: number;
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

function carriedForWindow(
  stats: ReturnType<typeof computeLeaveStats>,
  year: number,
  todayKey: string,
) {
  const prev = stats.annualCarry.fromPrevious;
  const open = Boolean(prev && todayKey >= `${year}-01-01` && todayKey <= prev.deadline);
  return {
    open,
    annual: open && prev ? prev.remaining : 0,
    fraction: open && prev ? prev.fractionRemaining : 0,
    prev,
  };
}

function carriedByType(
  stats: ReturnType<typeof computeLeaveStats>,
  annual: number,
  fraction: number,
) {
  return Object.fromEntries(stats.balances.map((b) => [
    b.type,
    b.remaining + (b.type === "annual" ? annual : b.type === "fraction" ? fraction : 0),
  ])) as LeaveRemainingByYear[string];
}

export function remainingLeaveForYear(
  year: number,
  today: Date,
  periods: Parameters<typeof computeLeaveStats>[0]["periods"],
  group: number,
  manualAdjustments: Parameters<typeof computeLeaveStats>[0]["manualAdjustments"],
  cetAccount?: CetAccount,
) {
  const stats = computeLeaveStats({ year, today, periods, group, manualAdjustments, cetAccount });
  const c = carriedForWindow(stats, year, dateKey(today));
  return carriedByType(stats, c.annual, c.fraction);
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
  viewYear,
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
  const { open: carryWindowOpen, annual: carriedAnnualRemaining, fraction: carriedFractionRemaining, prev: prevCarry } =
    carriedForWindow(leaveStats, absenceYear, todayKey);
  const carriedLeaveRemaining = carriedAnnualRemaining + carriedFractionRemaining;
  const carryUrgent = Boolean(
    carryWindowOpen &&
      carriedLeaveRemaining > 0 &&
      prevCarry &&
      Math.round((fromKey(prevCarry.deadline).getTime() - fromKey(todayKey).getTime()) / 86_400_000) <= 15,
  );
  const totalLeaveRemaining = leaveStats.balances.reduce((total, b) => total + b.remaining, carriedLeaveRemaining);
  // Mon CET porte toujours sur l'année en cours, même si l'on consulte 2027
  // dans « Mes soldes de congés ».
  const currentYear = now.getFullYear();
  const cetYearStats = useMemo(
    () =>
      absenceYear === currentYear
        ? leaveStats
        : computeLeaveStats({
            year: currentYear,
            today: now,
            periods,
            group,
            manualAdjustments,
            cetAccount,
          }),
    [absenceYear, currentYear, leaveStats, now, periods, group, manualAdjustments, cetAccount],
  );
  const cetByType = (type: BalanceType) => cetYearStats.balances.find((b) => b.type === type)?.remaining || 0;
  const cetLeaveBalances = { annual: cetByType("annual"), rtt: cetByType("rtt"), fraction: cetByType("fraction") };
  const leaveRemainingByType: Partial<Record<BalanceType, number>> = carriedByType(
    leaveStats,
    carriedAnnualRemaining,
    carriedFractionRemaining,
  );
  // Le solde repart au 1er janvier : chaque date compte sur le solde de son
  // année (ou sur l'année suivante en cas de CA anticipé quand les compteurs
  // de l'année en cours sont à zéro). On inclut aussi l'année affichée et sa
  // suivante pour proposer le congé anticipé en direct dans la fenêtre.
  const activeViewYear = viewYear ?? absenceYear;
  const selectedYears = [
    ...new Set([
      String(activeViewYear),
      String(activeViewYear + 1),
      ...selectedList.flatMap((item) => [
        item.date.slice(0, 4),
        ...(item.balanceYear ? [String(item.balanceYear)] : []),
      ]),
    ]),
  ].sort().join(",");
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
    cetYearStats.balances.find((balance) => balance.type === "annual")?.used || 0;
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
