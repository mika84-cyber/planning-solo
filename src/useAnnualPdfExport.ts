import { useCallback, useState } from "react";
import {
  COUNTED_ONLY_TYPES,
  LEAVE_ALLOWANCES,
  addDays,
  dateKey,
  fromKey,
  getDayInfo,
  schoolVacationsForZone,
  wasPompidouHolidayWorked,
  workedHolidaysYearRange,
  type HalfMoment,
  type LeaveType,
  isCountedOnlyHalfBalance,
  isStoredHalfBalance,
  type HalfBalance,
  type StoredHalfBalance,
} from "./planningLogic";
import type { MecenatEntry } from "./mecenat";
import type { OvertimeEntry, RecoveryUse, WorkSchedule } from "./overtime";
import { fractionAllowance, isOffSeasonDate } from "./fractionRules";
import type { Entries } from "./appModel";
import type { PdfExchangeMarker } from "./planningPdf";

type PdfExportPeriod = {
  from: string;
  to: string;
  leaveType?: LeaveType | "";
  halfMoment?: HalfMoment | "";
  halfBalance?: HalfBalance;
};

export type AnnualPdfScope = "selected" | "all" | "my-leaves" | "worked-holidays" | "ics";

type AnnualExportExtras = {
  overtimeEntries?: ReadonlyArray<Pick<OvertimeEntry, "id" | "date" | "start" | "end" | "disposition">>;
  mecenatEntries?: ReadonlyArray<Pick<MecenatEntry, "id" | "date" | "start" | "end">>;
  workSchedule?: WorkSchedule;
};

function normalizePdfBlob(blob: Blob) {
  return blob.type === "application/pdf"
    ? blob
    : new Blob([blob], { type: "application/pdf" });
}

export function buildAnnualPdfAbsences(
  year: number,
  periods: PdfExportPeriod[],
  recoveryUses: ReadonlyArray<Pick<RecoveryUse, "date">>,
  legacyOtherDates: ReadonlySet<string> = new Set(),
) {
  const leaveTypes = new Map<string, LeaveType>();
  const halfMoments = new Map<string, HalfMoment>();
  // Seules les demi-journées hors congés annuels y figurent : RTT,
  // fractionnement, jour exceptionnel ou Divers.
  const halfBalances = new Map<string, StoredHalfBalance>();
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;

  for (const period of periods) {
    const leaveType = period.leaveType;
    if (!leaveType || period.to < first || period.from > last) continue;
    const from = period.from < first ? first : period.from;
    const to = period.to > last ? last : period.to;
    for (
      let date = fromKey(from);
      dateKey(date) <= to;
      date = addDays(date, 1)
    ) {
      const key = dateKey(date);
      if (leaveTypes.has(key)) continue;
      leaveTypes.set(key, leaveType);
      if (leaveType === "half" && period.halfMoment)
        halfMoments.set(key, period.halfMoment);
      if (leaveType === "half" && isStoredHalfBalance(period.halfBalance))
        halfBalances.set(key, period.halfBalance);
    }
  }

  // Les récupérations consommées sont stockées à part des périodes de congé.
  // Elles complètent donc la carte du PDF sans écraser une absence existante.
  for (const recoveryUse of recoveryUses) {
    if (
      recoveryUse.date >= first &&
      recoveryUse.date <= last &&
      !leaveTypes.has(recoveryUse.date)
    )
      leaveTypes.set(recoveryUse.date, "recovery");
  }

  // Les anciennes versions pouvaient enregistrer « Divers » directement sur
  // la case du calendrier, sans créer de période. Ces données historiques
  // doivent rester visibles dans le document généré.
  for (const date of legacyOtherDates)
    if (date >= first && date <= last && !leaveTypes.has(date))
      leaveTypes.set(date, "other");

  return { leaveTypes, halfMoments, halfBalances };
}

export function buildAnnualPdfOverlays(
  year: number,
  entries: Entries,
  isExceptionallyClosed: (date: string) => boolean,
) {
  const first = `${year}-01-01`;
  const last = `${year}-12-31`;
  const closedDates = new Set<string>();
  for (let date = fromKey(first); dateKey(date) <= last; date = addDays(date, 1)) {
    const key = dateKey(date);
    if (isExceptionallyClosed(key)) closedDates.add(key);
  }

  const exchangeDatesById = new Map<string, Set<string>>();
  for (const [date, entry] of Object.entries(entries)) {
    if (!entry.exchangeId) continue;
    const dates = exchangeDatesById.get(entry.exchangeId) || new Set<string>();
    dates.add(date);
    if (entry.exchangeOtherDate) dates.add(entry.exchangeOtherDate);
    exchangeDatesById.set(entry.exchangeId, dates);
  }
  const exchangeNumbers = new Map(
    [...exchangeDatesById.entries()]
      .filter(([, dates]) => [...dates].some((date) => date >= first && date <= last))
      .sort(([, left], [, right]) =>
        [...left].sort()[0].localeCompare([...right].sort()[0]))
      .map(([id], index) => [id, index + 1]),
  );
  const exchangeMarkers = new Map<string, PdfExchangeMarker>();
  for (const [date, entry] of Object.entries(entries)) {
    const number = entry.exchangeId ? exchangeNumbers.get(entry.exchangeId) : undefined;
    if (date < first || date > last || !number || !entry.exchangeRole) continue;
    exchangeMarkers.set(date, { number, role: entry.exchangeRole });
  }
  return { closedDates, exchangeMarkers };
}

export function useAnnualPdfExport(
  view: Date,
  group: number,
  periods: PdfExportPeriod[],
  recoveryUses: ReadonlyArray<Pick<RecoveryUse, "date">>,
  legacyOtherDates: ReadonlySet<string>,
  wishDates: ReadonlySet<string>,
  entries: Entries,
  isExceptionallyClosed: (date: string) => boolean,
  notify: (text: string) => void,
  extras?: AnnualExportExtras,
) {
  const [pdfExporting, setPdfExporting] = useState<
    AnnualPdfScope | null
  >(null);
  const deliverFile = useCallback((blob: Blob, filename: string, mimeType: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.type = mimeType;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }, []);
  const deliverPdf = useCallback((blob: Blob, filename: string) => {
    deliverFile(normalizePdfBlob(blob), filename, "application/pdf");
  }, [deliverFile]);
  /** `selectedGroup` : le groupe choisi sur la page PDF, pour « Mon groupe »
   *  seulement ; vos congés restent toujours sur votre groupe. */
  async function exportAnnualPlanning(
    scope: AnnualPdfScope,
    includeSchoolVacations = false,
    selectedGroup = group,
  ) {
    if (pdfExporting) return;
    setPdfExporting(scope);
    try {
      if (scope === "ics") {
        const year = view.getFullYear();
        const { leaveTypes, halfMoments, halfBalances } = buildAnnualPdfAbsences(
          year,
          periods,
          recoveryUses,
          legacyOtherDates,
        );
        const { closedDates } = buildAnnualPdfOverlays(year, entries, isExceptionallyClosed);
        const { createAnnualPlanningIcs } = await import("./deferredScreens");
        const result = createAnnualPlanningIcs({
          year,
          group,
          entries,
          leaveTypes,
          halfMoments,
          halfBalances,
          closedDates,
          overtimeEntries: extras?.overtimeEntries,
          mecenatEntries: extras?.mecenatEntries,
          workSchedule: extras?.workSchedule,
        });
        deliverFile(result.blob, result.filename, "text/calendar;charset=utf-8");
        return;
      }
      const { createAnnualPlanningPdf, createWorkedHolidaysPdf, loadPlanningPdfAssets } = await import("./planningPdf");
      if (scope === "worked-holidays") {
        const result = createWorkedHolidaysPdf({ ...workedHolidaysYearRange(), getDayInfo });
        deliverPdf(result.blob, result.filename);
        return;
      }
      let leaveTypes = new Map<string, LeaveType>();
      let halfMoments = new Map<string, HalfMoment>();
      let halfBalances = new Map<string, StoredHalfBalance>();
      // Bornée à l'année affichée, comme le reste du PDF : une case déborde
      // volontairement de part et d'autre pour qu'une période à cheval sur
      // le 1er janvier affiche quand même son vrai repère de début ou de fin.
      let schoolVacationDates: Set<string> | undefined;
      let schoolVacationsByZone:
        | Record<"A" | "B" | "C", Array<{ name: string; from: string; to: string }>>
        | undefined;
      if (includeSchoolVacations) {
        const year = view.getFullYear();
        const first = `${year}-01-01`;
        const last = `${year}-12-31`;
        schoolVacationsByZone = { A: [], B: [], C: [] };
        schoolVacationDates = new Set();
        for (const zone of ["A", "B", "C"] as const) {
          for (const vacation of schoolVacationsForZone(zone)) {
            if (vacation.to < first || vacation.from > last) continue;
            schoolVacationsByZone[zone].push(vacation);
            for (
              let date = fromKey(vacation.from);
              dateKey(date) <= vacation.to;
              date = addDays(date, 1)
            )
              schoolVacationDates.add(dateKey(date));
          }
        }
      }
      if (scope === "my-leaves") {
        const year = view.getFullYear();
        ({ leaveTypes, halfMoments, halfBalances } = buildAnnualPdfAbsences(
          year,
          periods,
          recoveryUses,
          legacyOtherDates,
        ));
      }
      const overlays = scope === "my-leaves"
        ? buildAnnualPdfOverlays(view.getFullYear(), entries, isExceptionallyClosed)
        : undefined;
      const assets = scope === "my-leaves" ? await loadPlanningPdfAssets() : undefined;
      const quotaDaysUsed = Array.from(leaveTypes.entries()).reduce(
        (total, [date, type]) =>
          // Une récupération ne consomme aucun droit, comme les types
          // seulement comptés et leurs demi-journées : elle reste hors du total.
          type === "recovery" || type === "work_accident" ||
          COUNTED_ONLY_TYPES.includes(type as (typeof COUNTED_ONLY_TYPES)[number]) ||
          (type === "half" && isCountedOnlyHalfBalance(halfBalances.get(date)))
            ? total
            : total + (type === "half" ? 0.5 : 1),
        0,
      );
      const result = createAnnualPlanningPdf({
        year: view.getFullYear(),
        groups: scope === "all" ? [1, 2, 3] : [scope === "selected" ? selectedGroup : group],
        getDayInfo,
        wasPompidouHolidayWorked,
        leaveTypes: scope === "my-leaves" ? leaveTypes : undefined,
        halfMoments: scope === "my-leaves" ? halfMoments : undefined,
        halfBalances: scope === "my-leaves" ? halfBalances : undefined,
        leaveSummary:
          scope === "my-leaves"
            ? {
                // Maladie, garde d'enfant et jours exceptionnels apparaissent
                // sur le planning mais n'entament aucun droit : ils sont
                // affichés sans entrer dans ce décompte.
                used: quotaDaysUsed,
                // Dès 2027, le fractionnement dépend des CA posés hors
                // mai–octobre, comme dans les soldes.
                remaining:
                  LEAVE_ALLOWANCES.annual +
                  LEAVE_ALLOWANCES.rtt +
                  fractionAllowance(
                    view.getFullYear(),
                    Array.from(leaveTypes.entries()).reduce(
                      (total, [date, type]) =>
                        !isOffSeasonDate(date)
                          ? total
                          : type === "annual"
                            ? total + 1
                            : type === "half" && !halfBalances.has(date)
                              ? total + 0.5
                              : total,
                      0,
                    ),
                  ) - quotaDaysUsed,
              }
            : undefined,
        wishDates: scope === "my-leaves" ? wishDates : undefined,
        closedDates: overlays?.closedDates,
        exchangeMarkers: overlays?.exchangeMarkers,
        assets,
        showColorLegend: scope === "my-leaves",
        schoolVacationDates,
        schoolVacationsByZone,
        filenameLabel:
          scope === "my-leaves" ? `groupe-${group}-avec-conges` : undefined,
      });
      deliverPdf(result.blob, result.filename);
    } catch {
      notify(
        scope === "ics"
          ? "L’agenda n’a pas pu être créé. Rechargez la page puis réessayez."
          : "Le PDF n’a pas pu être créé. Rechargez la page puis réessayez.",
      );
    } finally {
      setPdfExporting(null);
    }
  }

  return {
    pdfExporting,
    exportAnnualPlanning,
  };
}
