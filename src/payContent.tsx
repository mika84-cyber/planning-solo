import { mealVoucherAgentPart, mealVoucherWaived, type MealVoucherPlan } from "./mealVouchers";
import { payslipVerificationFor } from "./payslipVerificationRecords";
import type { usePayslipVerifications } from "./usePayslipVerifications";
import { Suspense, useState } from "react";
import {
  CET_INDEMNITY_RATES,
  cetPayMonthOptions,
  cetPendingIndemnities,
  withCetOperationPayMonth,
  type CetAccount,
} from "./cet";
import { DeferredSection } from "./DeferredSection";
import { PayEstimateDetails, PayslipCheckSection } from "./appSections";
import type { PayslipCheckSectionProps } from "./PayslipCheckSection";
import type { PayCalculationBreakdown } from "./PayEstimateDetails";
import type { PayDashboardVariable } from "./PayDashboard";
import type { usePayUiState } from "./usePayUiState";
import type { usePayActions } from "./usePayActions";
import type { monthGross } from "./payMonth";
import type { calculatePaidOvertime, WorkQuota } from "./overtime";
import { minutesLabel } from "./overtime";
import type { MecenatEntry, mecenatForPayMonth } from "./mecenat";
import type { StrikePayEstimate } from "./strike";
import { DeductionSources, type DeductionSourceLine } from "./DeductionSources";
import { ofPayMonth, payMonthKey, payMonthLabel } from "./deductionPayMonth";
import type { sickLeaveSummaryForYear } from "./sickLeaveSummary";
import { isMecenatLabel, isOvertimeLabel, oneOffExtraLines, oneOffExtraTotal, usesAverageNetRatios, type inspectNetRatioCalibration } from "./payslip";
import { auditPayslip } from "./payslipAudit";
import { MECENAT_NIGHT_REGULARISATION, mecenatRatesFor, pendingNightMajoration } from "./mecenat";
import type { computePayAllowances } from "./payAllowances";
import {
  isUnplannedPayslipCarence,
  summarizePayslipReview,
} from "./payslipReview";
import { explainPayslipGapChain, type PayEstimateSnapshot } from "./payslipGapExplanation";
import { acceptedGapSummary, correctedPayMonth } from "./payslipAcceptedGap";
import { euros, type PayCalibrationRegime, type PayProfile } from "./appModel";
import { MONTHS, SUNDAY_ALLOWANCE, s, sundayCountLabel } from "./planningLogic";

/** La paie du mois affiché, telle que l'assemble l'écran de paie. */
type MonthPaySummary = {
  index: number;
  flat: number;
  sunday: number;
  sundayCount: number;
  carryover: number;
  reported: number;
  carriedFrom?: { year: number; month: number };
  reportedTo?: { year: number; month: number };
  holiday: number;
  holidayCount: number;
  compensated: number;
  compensatedCount: number;
  sick: number;
  sickDays: number;
  /** Jours d’arrêt retenus à demi-traitement (au-delà de trois mois). */
  sickHalfPayDays?: number;
  strike: number;
  strikeDays: number;
  strikeDeductedDays: number;
  strikeAutomaticDays: number;
  strikePotentialDays: number;
  cia: number;
  cetIndemnity: number;
  cetIndemnityDays: number;
  cetIndemnityRate: number;
} & ReturnType<typeof monthGross>;

type PaidOvertimeSummary = { performedMonth: number; performedYear: number } & ReturnType<
  typeof calculatePaidOvertime
>;

/** Le net estimé du mois, ou `null` tant que les taux manquent. */
type NetCalculation = {
  netFromGross: number;
  estimatedContributions: number;
  mealVouchers: number;
  netBeforeTax: number;
  incomeTax: number;
  net: number;
};

export type PayContentInput = {
  payUi: ReturnType<typeof usePayUiState>;
  payActions: ReturnType<typeof usePayActions>;
  allowances: ReturnType<typeof computePayAllowances> | null;
  monthPay: MonthPaySummary | null;
  sickLeaves: ReturnType<typeof sickLeaveSummaryForYear> | null;
  overtimeForPayMonth: PaidOvertimeSummary;
  mecenatForCurrentPayMonth: ReturnType<typeof mecenatForPayMonth>;
  mecenatEntries: MecenatEntry[];
  onMarkMecenatsPaidEarly: (entries: MecenatEntry[], year: number, month: number) => void;
  overtimeEarlyCandidates: PayslipCheckSectionProps["overtimeEarlyCandidates"];
  onMarkOvertimePaidEarly: PayslipCheckSectionProps["onMarkOvertimePaidEarly"];
  onDeferMecenats: PayslipCheckSectionProps["onDeferMecenats"];
  onChangeStatus: PayslipCheckSectionProps["onChangeStatus"];
  onChangeWorkQuota: PayslipCheckSectionProps["onChangeWorkQuota"];
  onOpenHolidayChoices: PayslipCheckSectionProps["onOpenHolidayChoices"];
  onOpenMealVouchers: PayslipCheckSectionProps["onOpenMealVouchers"];
  onOpenYear: PayslipCheckSectionProps["onOpenYear"];
  strikeForCurrentPayMonth: StrikePayEstimate;
  netCalculation: NetCalculation | null;
  monthNet: number | null;
  grossEstimateComplete: boolean;
  netEstimateMissing: string[];
  payProfiles: Record<string, PayProfile>;
  payYear: string;
  hasPayValue: (field: keyof PayProfile) => boolean;
  viewedPayRegime: PayCalibrationRegime;
  payslipRateCalibration: ReturnType<typeof inspectNetRatioCalibration>;
  isContractuel: boolean;
  /** Statut « Contractuel » réellement choisi, et non valeur de repli. */
  confirmedContractuel: boolean;
  workQuota: WorkQuota;
  baseSalary: number;
  residenceAllowance: number | undefined;
  ifse: number;
  otherFixed: number;
  cia: number;
  ciaMonth: number | undefined;
  carenceDay: number;
  navigo: number;
  mealVoucherDeduction: number;
  mealVoucherPlan: MealVoucherPlan | null;
  mealVoucherSummary: string;
  pasRate: number;
  netRatioFixed: number;
  netRatioVariable: number;
  /** Le facteur du net imposable sur le net avant impôt. */
  pasBaseAdjustment: number;
  sundayCarryover: number;
  sundayCarryoverMonth: number | undefined;
  sundayCarryoverYear: number | undefined;
  payslipVerifications: ReturnType<typeof usePayslipVerifications>;
  /** Le nom et la signature de l'agent, pour le courrier à la hiérarchie. */
  fullName?: string;
  signature?: string;
  changePayMonth: (delta: 1 | -1) => void;
  goPayToday: () => void;
  cetAccount?: CetAccount;
  savingCet?: boolean;
  onSaveCetAccount?: (account: CetAccount) => Promise<boolean>;
};

const cetOpDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** Encart discret dans Ma paie tant qu'une indemnisation CET attend son mois de versement. */
function CetPendingPayBanner({ account, saving, currentPayMonth, onSave }: {
  account: CetAccount; saving: boolean; currentPayMonth: string; onSave: (next: CetAccount) => Promise<boolean>;
}) {
  const [pickingId, setPickingId] = useState<string | null>(null);
  const [pickedMonth, setPickedMonth] = useState(currentPayMonth);
  const pending = cetPendingIndemnities(account);
  if (!pending.length) return null;
  const rate = CET_INDEMNITY_RATES[account.category];
  const cur = payMonthLabel(currentPayMonth);
  const assign = async (id: string, m: string) => { if (await onSave(withCetOperationPayMonth(account, id, m))) setPickingId(null); };
  return (
    <>
      {pending.map((op) => {
        const open = pickingId === op.id;
        return (
          <aside key={op.id} className="cet-pb" aria-label="Indemnisation CET en attente">
            <div className="cet-pb-h">
              <div>
                <span className="cet-pb-k">Indemnisation CET en attente</span>
                <strong>{op.days} jour{s(op.days)} à intégrer sur une paie</strong>
                <small>Demande du {cetOpDate.format(new Date(`${op.date}T12:00:00`))} · {rate} € brut / jour</small>
              </div>
              <span className="cet-pb-a">+ {(op.days * rate).toLocaleString("fr-FR")} € brut</span>
            </div>
            <div className="cet-pb-act">
              <button type="button" className="cet-pb-p" disabled={saving} onClick={() => void assign(op.id, currentPayMonth)}>Intégrer sur {cur}</button>
              <button type="button" className="cet-pb-s" disabled={saving} onClick={() => { if (open) setPickingId(null); else { setPickingId(op.id); setPickedMonth(currentPayMonth); } }}>{open ? "Fermer" : "Choisir un autre mois"}</button>
            </div>
            {open ? <div className="cet-pb-pk">
              <select aria-label="Choisir le mois de versement CET" value={pickedMonth} onChange={(e) => setPickedMonth(e.target.value)}>
                {cetPayMonthOptions(op.date, currentPayMonth).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <button type="button" className="cet-pb-p" disabled={saving || !pickedMonth} onClick={() => void assign(op.id, pickedMonth)}>Valider</button>
            </div> : null}
          </aside>
        );
      })}
    </>
  );
}

/** Assemble l'écran de paie du mois : estimation, vérification, réglages. */
export function buildPayContent({
  confirmedContractuel,
  payUi,
  payActions,
  allowances,
  monthPay,
  sickLeaves,
  overtimeForPayMonth,
  mecenatForCurrentPayMonth,
  mecenatEntries,
  onMarkMecenatsPaidEarly,
  overtimeEarlyCandidates,
  onMarkOvertimePaidEarly,
  onDeferMecenats,
  onChangeStatus,
  onChangeWorkQuota,
  onOpenHolidayChoices,
  onOpenMealVouchers,
  onOpenYear,
  strikeForCurrentPayMonth,
  netCalculation,
  monthNet,
  grossEstimateComplete,
  netEstimateMissing,
  payProfiles,
  payYear,
  hasPayValue,
  viewedPayRegime,
  payslipRateCalibration,
  isContractuel,
  workQuota,
  baseSalary,
  residenceAllowance,
  ifse,
  otherFixed,
  cia,
  ciaMonth,
  carenceDay,
  navigo,
  mealVoucherDeduction,
  mealVoucherPlan,
  mealVoucherSummary,
  pasRate,
  netRatioFixed,
  netRatioVariable,
  pasBaseAdjustment,
  sundayCarryover,
  sundayCarryoverMonth,
  sundayCarryoverYear,
  payslipVerifications,
  fullName,
  signature,
  changePayMonth,
  goPayToday,
  cetAccount,
  savingCet = false,
  onSaveCetAccount,
}: PayContentInput) {
  const {
    payView,
    payslipCheck,
    payslipError,
    payslipHelpOpen,
    setPayslipHelpOpen,
    payslipImportBusy,
    payslipImportMode,
    payslipImportError,
    payslipImportResult,
    payslipNeedsPeriod,
    payslipPhotoPending,
    payslipFallbackMonth,
    setPayslipFallbackMonth,
    payslipFallbackYear,
    setPayslipFallbackYear,
    payEstimateSnapshot,
    setPayEstimateSnapshot,
    payslipRateSamples,
    paySettingsOpen,
    setPaySettingsOpen,
    payDrafts,
    setPayDrafts,
    savingPay,
  } = payUi;
  const {
    importPayslips,
    addPayslipPages,
    finishPayslipPhotos,
    applyPayslipFallbackPeriod,
    grossForMonth,
    reportMissingSundays,
    nextSundayPayoutSlot,
    clearSundayCarryover,
    savePayAmount,
    saveAnnualPayProfile,
    saveCiaMonth,
    moveDeduction,
  } = payActions;

  if (!allowances || !monthPay || !sickLeaves) return null;
  const missing = netEstimateMissing.length > 0;
  const showPayslipHelp = payslipHelpOpen;
  /* Seules les primes qui varient d'un mois à l'autre sont détaillées : le
     traitement, l'IFSE et les éléments fixes se retrouvent dans le brut sans
     qu'il soit utile de les répéter chaque mois. */
  const monthPayRows = [
    monthPay.sundayCount || monthPay.reported
      ? {
          key: "sundays",
          label: `Dimanches (${sundayCountLabel(monthPay.sundayCount)})`,
          // Les dimanches se paient en juillet, octobre, décembre et janvier :
          // un dimanche manquant attend la paie primée suivante, qu'on nomme.
          detail: monthPay.carryover
            ? monthPay.carriedFrom
              ? `dont ${sundayCountLabel(monthPay.carryover)} reporté${s(monthPay.carryover)} de la paie ${ofPayMonth(payMonthKey(monthPay.carriedFrom.year, monthPay.carriedFrom.month))}`
              : `dont ${sundayCountLabel(monthPay.carryover)} reporté${s(monthPay.carryover)} d’une paie précédente`
            : monthPay.reported
              ? monthPay.reportedTo
                ? `${monthPay.reported} pas encore payé${s(monthPay.reported)}, reporté${s(monthPay.reported)} sur la paie ${ofPayMonth(payMonthKey(monthPay.reportedTo.year, monthPay.reportedTo.month))}`
                : `${monthPay.reported} pas encore payé${s(monthPay.reported)}, reporté${s(monthPay.reported)} sur la paie primée suivante`
              : `${sundayCountLabel(monthPay.sundayCount)} × ${euros(SUNDAY_ALLOWANCE.perSunday)}`,
          amount: monthPay.sunday,
        }
      : null,
    monthPay.holidayCount
      ? {
          key: "holidays",
          label: `Jours fériés (${monthPay.holidayCount})`,
          detail: monthPay.holiday
            ? "travaillés le mois précédent"
            : "compensation à décider",
          amount: monthPay.holiday,
        }
      : null,
    monthPay.compensatedCount
      ? {
          key: "compensated",
          label: `Fériés compensés (${monthPay.compensatedCount})`,
          detail: monthPay.compensated
            ? `non travaillés en ${allowances.compensatedYear}`
            : `non travaillés en ${allowances.compensatedYear}, compensation à décider`,
          amount: monthPay.compensated,
        }
      : null,
    monthPay.cia
      ? {
          key: "cia",
          label: "CIA",
          detail: "complément indemnitaire annuel",
          amount: monthPay.cia,
        }
      : null,
    overtimeForPayMonth.totalMinutes
      ? {
          key: "overtime",
          label: `Heures supplémentaires (${minutesLabel(
            overtimeForPayMonth.totalMinutes,
          )})`,
          detail: overtimeForPayMonth.ready
            ? `effectuées en ${MONTHS[overtimeForPayMonth.performedMonth]} · base ${euros(
                overtimeForPayMonth.hourlyBase,
              )}/h${workQuota === "full" ? " · majorations appliquées" : " · règle temps partiel"}`
            : "traitement de base à compléter pour calculer le montant",
          amount: overtimeForPayMonth.ready
            ? overtimeForPayMonth.amount
            : null,
        }
      : null,
    mecenatForCurrentPayMonth.lines.length
      ? {
          key: "mecenat",
          label: `Mécénats (${mecenatForCurrentPayMonth.lines.length})`,
          detail: mecenatForCurrentPayMonth.pendingCents
            ? `${minutesLabel(mecenatForCurrentPayMonth.totalMinutes)} · majoration de 22 h à minuit en attente (${euros(mecenatForCurrentPayMonth.pendingCents / 100)})`
            : `${minutesLabel(mecenatForCurrentPayMonth.totalMinutes)} · tarifs réglementaires fixes`,
          amount: mecenatForCurrentPayMonth.grossAmountCents / 100,
        }
      : null,
    monthPay.cetIndemnity
      ? {
          key: "cet-indemnity",
          label: "Indemnisation CET",
          detail: `${monthPay.cetIndemnityDays} jour${s(monthPay.cetIndemnityDays)} × ${euros(monthPay.cetIndemnityRate)}`,
          amount: monthPay.cetIndemnity,
        }
      : null,
    monthPay.sickDays
      ? {
          key: "sick",
          label: `Arrêt maladie (${monthPay.sickDays} j)`,
          detail: monthPay.sickHalfPayDays
            ? `carence, 10 % puis 50 % : ${monthPay.sickHalfPayDays} j à demi-traitement`
            : "carence et retenue de 10 %",
          amount: -monthPay.sick,
        }
      : null,
    monthPay.strikeDeductedDays || monthPay.strikePotentialDays
      ? {
          key: "strike",
          label: `Grève (${monthPay.strikeDeductedDays} journée${s(monthPay.strikeDeductedDays)} retenue${s(monthPay.strikeDeductedDays)})`,
          detail:
            strikeForCurrentPayMonth.dailyDeduction === null
                ? "traitement et indemnité de résidence antérieurs à compléter"
                : strikeForCurrentPayMonth.potentialAdditionalDays.length
                  ? `Attention : ${strikeForCurrentPayMonth.potentialAdditionalDays.length} jour${s(strikeForCurrentPayMonth.potentialAdditionalDays.length)} intermédiaire${s(strikeForCurrentPayMonth.potentialAdditionalDays.length)} à vérifier. Les repos noirs encadrés sont inclus automatiquement ; les autres absences restent hors retenue tant qu’elles ne sont pas confirmées. ${strikeForCurrentPayMonth.exactMonthValues ? "Valeurs exactes du mois." : strikeForCurrentPayMonth.sourcePeriod ? `Dernières valeurs connues : ${strikeForCurrentPayMonth.sourcePeriod}.` : ""}`
                  : `retenue au 1/30 · ${euros(strikeForCurrentPayMonth.dailyDeduction)} brut par jour${strikeForCurrentPayMonth.automaticAdditionalDays.length ? ` · ${strikeForCurrentPayMonth.automaticAdditionalDays.length} repos noir${s(strikeForCurrentPayMonth.automaticAdditionalDays.length)} encadré${s(strikeForCurrentPayMonth.automaticAdditionalDays.length)} inclus` : ""} · ${strikeForCurrentPayMonth.exactMonthValues ? "valeurs exactes du mois" : "dernières valeurs antérieures connues"}`,
          amount:
            strikeForCurrentPayMonth.totalDeduction !== null
              ? -strikeForCurrentPayMonth.totalDeduction
              : null,
        }
      : null,
    // Un mois sans titre : signalé ici comme les autres lignes qui varient
    // d'un mois sur l'autre, plutôt que de laisser deviner pourquoi le net grimpe.
    mealVoucherWaived(mealVoucherPlan, monthPay.index, mealVoucherDeduction)
      ? {
          key: "mealVoucher",
          label: "Titres repas",
          detail: `aucun titre en ${MONTHS[monthPay.index]}`,
          amount: mealVoucherWaived(mealVoucherPlan, monthPay.index, mealVoucherDeduction),
        }
      : null,
  ].filter((row): row is NonNullable<typeof row> => Boolean(row));
  const comparablePayslip =
    payslipCheck?.reading.month !== undefined &&
    payslipCheck.reading.year === allowances.year &&
    payslipCheck.reading.month === payView.getMonth();
  const payslipMonth = comparablePayslip
    ? (payslipCheck.reading.month as number)
    : payView.getMonth();
  const unplannedPayslipCarence = comparablePayslip && isUnplannedPayslipCarence(
    payslipCheck.reading.carenceDay,
    sickLeaves.byMonth[payslipMonth]?.days || 0,
  );
  const payslipExpectedSundays = comparablePayslip
    ? allowances.monthly.find(
        (slot) => slot.index === payslipMonth,
      )?.sundayCount || 0
    : 0;
  // Une ligne inconnue ponctuelle (ou un rappel) s'ajoute au brut attendu
  // de ce seul mois.
  const payslipRecallExtras = comparablePayslip ? oneOffExtraTotal(payslipCheck.reading.extraLines) : 0;
  const paidOnLines = (matches: (label: string) => boolean) =>
    comparablePayslip && payslipCheck.reading.gross !== undefined
      ? Math.round((payslipCheck.reading.extraLines || []).filter((line) => matches(line.label)).reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : undefined;
  const payslipOvertimePaid = paidOnLines(isOvertimeLabel);
  const payslipMecenatPaid = paidOnLines(isMecenatLabel);
  const payslipReview = comparablePayslip
    ? summarizePayslipReview([
        {
          key: "gross",
          label: "Cumul brut",
          found: payslipCheck.reading.gross,
          expected: Math.round((grossForMonth(payslipMonth) + payslipRecallExtras) * 100) / 100,
        },
        ...(netCalculation?.netBeforeTax !== undefined
          ? [{
              key: "net-before-tax",
              label: "Net avant impôt",
              found: payslipCheck.reading.netBeforeTax,
              expected: netCalculation.netBeforeTax,
              tolerance: 0.5,
            }]
          : []),
        {
          key: "base",
          label: "Traitement de base",
          found: payslipCheck.reading.baseSalary,
          expected: baseSalary,
        },
        ...(residenceAllowance !== undefined
          ? [{
              key: "residence",
              label: "Indemnité de résidence",
              found: payslipCheck.reading.residenceAllowance,
              expected: residenceAllowance,
            }]
          : []),
        ...(!isContractuel
          ? [
              {
                key: "ifse",
                label: "IFSE",
                found: payslipCheck.reading.ifse,
                expected: ifse,
              },
            ]
          : []),
        ...(otherFixed || payslipCheck.reading.otherFixed !== undefined
          ? [{
              key: "other-fixed",
              label: "Autres éléments fixes",
              found: payslipCheck.reading.otherFixed,
              expected: otherFixed,
            }]
          : []),
        // Un contractuel n'a ni IFSE ni CIA : leur présence sur son bulletin
        // signale plutôt un statut à corriger.
        ...(confirmedContractuel &&
        (payslipCheck.reading.ifse !== undefined || payslipCheck.reading.cia !== undefined)
          ? [{
              key: "status",
              label: "IFSE ou CIA",
              found: (payslipCheck.reading.ifse || 0) + (payslipCheck.reading.cia || 0),
              expected: 0,
            }]
          : []),
        ...(!confirmedContractuel && (monthPay.cia || payslipCheck.reading.cia !== undefined)
          ? [{
              key: "cia",
              label: "CIA",
              found: payslipCheck.reading.cia,
              expected: monthPay.cia,
            }]
          : []),
        ...(navigo || payslipCheck.reading.navigo !== undefined
          ? [{
              key: "navigo",
              label: "Remboursement Navigo",
              found: payslipCheck.reading.navigo,
              expected: navigo,
            }]
          : []),
        ...((netCalculation?.mealVouchers || 0) || payslipCheck.reading.mealVoucherDeduction !== undefined
          ? [{
              key: "meal-vouchers",
              label: "Titres repas",
              found: payslipCheck.reading.mealVoucherDeduction,
              expected: netCalculation?.mealVouchers || 0,
            }]
          : []),
        ...(pasRate || payslipCheck.reading.pasRate !== undefined
          ? [{
              key: "pas-rate",
              label: "Taux d’imposition (PAS)",
              found: payslipCheck.reading.pasRate,
              expected: pasRate,
              tolerance: 0.01,
            }]
          : []),
        // Le férié travaillé le mois précédent, payé sur ce bulletin.
        ...(monthPay.holidayCount || (payslipCheck.reading.holidayPay ?? 0) > 0
          ? [{
              key: "holidays",
              label: "Jours fériés travaillés",
              found: payslipCheck.reading.holidayPay,
              expected: monthPay.holiday,
            }]
          : []),
        ...(payslipCheck.reading.sundayFlat !== undefined
          ? [{
              key: "sunday-flat",
              label: "Forfait des dimanches",
              found: payslipCheck.reading.sundayFlat,
              expected: SUNDAY_ALLOWANCE.monthlyFlat,
            }]
          : []),
        {
          key: "sundays",
          label: "Dimanches payés",
          found: payslipCheck.reading.sundaysBeyondTen,
          expected: payslipExpectedSundays,
          // Les dimanches se comptent par moitié : un demi manquant est un écart.
          tolerance: 0.25,
        },
        ...(unplannedPayslipCarence
          ? [
              {
                key: "carence",
                label: "Jour de carence non prévu",
                found: payslipCheck.reading.carenceDay,
                expected: 0,
              },
            ]
          : []),
        // Le taux horaire des heures sup s'arrondit au centime sur le
        // bulletin : quelques centimes d'écart ne comptent pas.
        ...(overtimeForPayMonth.totalMinutes || (payslipOvertimePaid ?? 0) > 0
          ? [
              {
                key: "overtime",
                label: "Heures supplémentaires",
                found: payslipOvertimePaid,
                expected: overtimeForPayMonth.amount,
                tolerance: 0.5,
              },
            ]
          : []),
        ...(mecenatForCurrentPayMonth.totalMinutes || (payslipMecenatPaid ?? 0) > 0
          ? [
              {
                key: "mecenat",
                label: "Mécénats",
                found: payslipMecenatPaid,
                expected:
                  mecenatForCurrentPayMonth.grossAmountCents / 100,
                tolerance: 0.1,
              },
            ]
          : []),
      ])
    : null;
  // L'estimation du mois affiché, ligne par ligne : gardée juste avant la
  // lecture d'un bulletin, qui met le profil à jour.
  const estimateNow: PayEstimateSnapshot | null = grossEstimateComplete
    ? {
        year: allowances.year,
        month: payView.getMonth(),
        gross: Math.round(grossForMonth(payView.getMonth()) * 100) / 100,
        netBeforeTax: netCalculation?.netBeforeTax,
        incomeTax: netCalculation?.incomeTax,
        expected: {
          base: baseSalary,
          ...(residenceAllowance !== undefined ? { residence: residenceAllowance } : {}),
          ifse,
          "other-fixed": otherFixed,
          cia: monthPay.cia,
          navigo,
          "meal-vouchers": netCalculation?.mealVouchers ?? 0,
          "pas-rate": pasRate,
          holidays: monthPay.holiday,
          "sunday-flat": SUNDAY_ALLOWANCE.monthlyFlat,
          sundays: allowances.monthly.find((slot) => slot.index === payView.getMonth())?.sundayCount || 0,
          overtime: overtimeForPayMonth.amount,
          mecenat: mecenatForCurrentPayMonth.grossAmountCents / 100,
        },
        netRatioFixed,
        netRatioVariable,
      }
    : null;
  const snapshot = comparablePayslip && payEstimateSnapshot?.year === allowances.year && payEstimateSnapshot.month === payslipMonth
    ? payEstimateSnapshot
    : null;
  const currentChecks = payslipReview ? [...payslipReview.verified, ...payslipReview.unavailable] : [];
  const stillDiffers = new Set(payslipReview?.issues.map((issue) => issue.key) ?? []);
  // Ce que la lecture a déjà corrigé : l'estimation d'avant attendait
  // autre chose, celle d'après suit le bulletin.
  const sundayTarget = nextSundayPayoutSlot(allowances.year, payslipMonth);
  const appliedByReading = snapshot
    ? Object.fromEntries(
        currentChecks
          .filter((check) => check.found !== undefined && !stillDiffers.has(check.key) && snapshot.expected[check.key] !== undefined &&
            Math.abs((check.found as number) - snapshot.expected[check.key]) >= (check.tolerance ?? 0.05))
          .map((check) => [
            check.key,
            check.key === "sundays"
              // Moins payés que prévu : reportés ; plus : le report d'avant est retiré.
              ? (check.found as number) > snapshot.expected.sundays
                ? "report retiré : ce bulletin les paie"
                : sundayTarget ? `reporté sur ${MONTHS[sundayTarget.month]} ${sundayTarget.year}` : "pris en compte"
              : check.key === "pas-rate" ? "nouveau taux enregistré" : "enregistré dans votre profil",
          ]),
      )
    : undefined;
  // Des mécénats payés au seul taux de jour : la majoration de nuit, que
  // fixe l'arrêté, manque.
  const mecenatNight = (() => {
    const lines = mecenatForCurrentPayMonth.lines;
    const nightMinutes = lines.reduce((sum, entry) => sum + entry.nightMinutes, 0);
    if (!nightMinutes || payslipMecenatPaid === undefined) return null;
    const dayOnly = lines.reduce((sum, entry) => sum + ((entry.dayMinutes + entry.nightMinutes) / 60) * mecenatRatesFor(entry.date).dayRateCents, 0) / 100;
    if (Math.abs(dayOnly - payslipMecenatPaid) >= 0.1) return null;
    const rates = mecenatRatesFor(lines[0].date);
    const nightFrom = `${rates.nightStartMinutes / 60 === 24 ? "minuit" : `${rates.nightStartMinutes / 60} heures`}`;
    return {
      detail: `${minutesLabel(mecenatForCurrentPayMonth.totalMinutes)} payées au taux de jour (${euros(rates.dayRateCents / 100)}) : la majoration de nuit de ${minutesLabel(nightMinutes)} manque`,
      reference: `article 2 de l’arrêté du 18 mai 2010, modifié par l’${rates.source}, fixe un taux majoré de ${euros(rates.nightRateCents / 100)} par heure effectuée de ${nightFrom} à 7 heures du matin`,
    };
  })();
  // Plus de mécénats que prévu, sans dépasser la majoration de 22 h à minuit
  // que les paies d'avant n'ont pas versée : sans doute sa régularisation.
  const mecenatRegularisation = (() => {
    if (payslipMecenatPaid === undefined || MECENAT_NIGHT_REGULARISATION.settledPayMonth) return null;
    const surplus = payslipMecenatPaid - mecenatForCurrentPayMonth.grossAmountCents / 100;
    const before = mecenatEntries.filter((entry) => entry.payYear * 12 + entry.payMonth < allowances.year * 12 + payslipMonth);
    const pending = pendingNightMajoration(before, "9999-12-31").cents / 100;
    if (surplus < 0.1 || surplus > pending + 0.1) return null;
    return `sans doute la régularisation de la majoration de 22 h à minuit (${euros(pending)} en attente depuis le 1er janvier 2024)`;
  })();
  // Des taux de cotisations recalés par la lecture du bulletin.
  const ratesRecalibrated = snapshot !== null &&
    (Math.abs(snapshot.netRatioFixed - netRatioFixed) >= 0.01 || Math.abs(snapshot.netRatioVariable - netRatioVariable) >= 0.01);
  const carenceDetail = payslipCheck?.reading.carenceDates?.length
    ? `retenue sur le brut pour le ${payslipCheck.reading.carenceDates.map((date) =>
        new Date(`${date}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }),
      ).join(" et le ")} (aucun arrêt maladie enregistré)`
    : undefined;
  const auditRateWarning = payslipCheck
    ? auditPayslip(payslipCheck.reading).find((finding) => finding.tone === "warn" && finding.key.startsWith("rate-"))
    : undefined;
  const contributionsDetail = ratesRecalibrated
    ? "les taux de l’estimation ne suivaient pas encore vos bulletins"
    : auditRateWarning
      ? `taux anormal relevé sur le bulletin : ${auditRateWarning.title}`
      : usesAverageNetRatios(netRatioFixed, netRatioVariable) || payslipRateCalibration.reason === "approximate"
        ? "les cotisations étaient encore estimées sur des taux moyens ou un seul bulletin : vérifiez un mois aux primes différentes pour affiner"
        : undefined;
  // D'où vient l'écart, pas à pas, du brut jusqu'au net versé : contre
  // l'estimation d'avant la lecture quand elle a été gardée.
  const payslipGapExplanation = payslipReview && comparablePayslip
    ? explainPayslipGapChain({
        checks: snapshot
          ? currentChecks.map((check) => ({ ...check, expected: snapshot.expected[check.key] ?? check.expected }))
          : currentChecks,
        expected: snapshot ?? {
          gross: Math.round(grossForMonth(payslipMonth) * 100) / 100,
          netBeforeTax: netCalculation?.netBeforeTax,
          incomeTax: netCalculation?.incomeTax,
        },
        applied: {
          ...appliedByReading,
          ...(ratesRecalibrated ? { "contributions-other": "taux de cotisations recalés sur ce bulletin" } : {}),
          ...(snapshot !== null && payslipCheck.reading.taxableNet !== undefined ? { "income-tax": "assiette d’impôt calibrée sur ce bulletin" } : {}),
        },
        details: {
          ...(mecenatNight ? { mecenat: mecenatNight.detail } : mecenatRegularisation ? { mecenat: mecenatRegularisation } : {}),
          ...(carenceDetail ? { carence: carenceDetail } : {}),
          ...(contributionsDetail ? { "contributions-other": contributionsDetail } : {}),
        },
        references: mecenatNight ? { mecenat: mecenatNight.reference } : undefined,
        // L'impôt comme l'estimation le calcule, heures sup et mécénats
        // payés exonérés.
        taxBase: {
          pasRate,
          adjustment: pasBaseAdjustment,
          exemptActual: (payslipOvertimePaid ?? 0) + (payslipMecenatPaid ?? 0),
        },
        actual: {
          gross: payslipCheck.reading.gross,
          netBeforeTax: payslipCheck.reading.netBeforeTax,
          incomeTax: payslipCheck.reading.incomeTax,
          taxableNet: payslipCheck.reading.taxableNet,
        },
        netRatioFixed: snapshot?.netRatioFixed ?? netRatioFixed,
        netRatioVariable: snapshot?.netRatioVariable ?? netRatioVariable,
        oneOff: payslipRecallExtras
          ? {
              amount: payslipRecallExtras,
              labels: oneOffExtraLines(payslipCheck.reading.extraLines).map((line) => line.label),
            }
          : undefined,
      })
    : null;
  const payReliability = !grossEstimateComplete
    ? {
        tone: "incomplete" as const,
        label: "Données à compléter",
        detail: "Certaines valeurs nécessaires au calcul de la paie sont encore manquantes.",
      }
    : payslipReview?.tone === "ok"
      ? {
          tone: "exact" as const,
          label: "Valeurs vérifiées avec le bulletin",
          detail: `Les lignes lisibles du bulletin de ${MONTHS[monthPay.index]} ${allowances.year} correspondent à l’estimation.`,
        }
      : payslipReview?.tone === "partial"
        ? {
            tone: "estimated" as const,
            label: "Vérification partielle",
            detail: `${payslipReview.verified.length} ligne${s(payslipReview.verified.length)} vérifiée${s(payslipReview.verified.length)} ; des lignes restent non comparables et le net estimé n’est donc pas présenté comme confirmé.`,
          }
      : payProfiles[payYear]
        ? {
            tone: "estimated" as const,
            label: "Valeurs enregistrées pour cette année",
            detail: `Estimation calculée avec le profil de paie ${payYear}.`,
            quiet: true,
          }
        : {
            tone: "estimated" as const,
            label: "Estimation avec les dernières valeurs connues",
            detail: "Le montant sera recalculé lorsqu’un bulletin plus récent sera renseigné.",
          };

  const otherFixedWithoutResidence =
    residenceAllowance === undefined ? otherFixed : otherFixed - residenceAllowance;
  const grossDeductionRows = monthPayRows
    .filter((row) => row.key === "sick" || row.key === "strike")
    .map((row) => ({
      ...row,
      amount: row.amount === null ? null : Math.abs(row.amount),
    }));
  const payCalculation: PayCalculationBreakdown = {
    grossComposition: [
      {
        key: "base",
        // Le nom de la ligne du bulletin, pour tous les statuts.
        label: "Traitement de base",
        detail: "montant mensuel enregistré",
        amount: hasPayValue("baseSalary") ? baseSalary : null,
      },
      residenceAllowance !== undefined
        ? {
            key: "residence",
            label: "Indemnité de résidence",
            detail: isContractuel && !hasPayValue("residenceAllowance")
              ? "3 % du traitement de base"
              : "valeur enregistrée",
            amount: residenceAllowance,
          }
        : null,
      !isContractuel && (ifse || hasPayValue("ifse"))
        ? { key: "ifse", label: "IFSE", detail: "indemnité mensuelle", amount: ifse }
        : null,
      otherFixedWithoutResidence
        ? {
            key: "other-fixed",
            label: "Autres éléments fixes",
            detail: residenceAllowance === undefined ? "total enregistré" : "hors indemnité de résidence",
            amount: otherFixedWithoutResidence,
          }
        : null,
      {
        key: "sunday-flat",
        label: "Forfait mensuel de dimanches",
        detail: "montant fixe déjà inclus dans l’estimation",
        amount: SUNDAY_ALLOWANCE.monthlyFlat,
      },
      monthPay.cia
        ? { key: "cia", label: "CIA", detail: "complément indemnitaire annuel", amount: monthPay.cia }
        : null,
      monthPay.sundayCount
        ? { key: "sundays", label: `Dimanches (${sundayCountLabel(monthPay.sundayCount)})`, detail: monthPay.carryover ? `dont ${sundayCountLabel(monthPay.carryover)} reporté${s(monthPay.carryover)}` : "prime calculée", amount: monthPay.sunday }
        : null,
      monthPay.holidayCount
        ? { key: "holidays", label: `Jours fériés (${monthPay.holidayCount})`, detail: monthPay.holiday ? "compensation choisie" : "compensation à décider", amount: monthPay.holiday || null }
        : null,
      monthPay.compensatedCount
        ? { key: "compensated", label: `Fériés compensés (${monthPay.compensatedCount})`, detail: monthPay.compensated ? "compensation choisie" : "compensation à décider", amount: monthPay.compensated || null }
        : null,
      overtimeForPayMonth.totalMinutes
        ? { key: "overtime", label: "Heures supplémentaires payées", detail: minutesLabel(overtimeForPayMonth.totalMinutes), amount: overtimeForPayMonth.ready ? overtimeForPayMonth.amount : null }
        : null,
      mecenatForCurrentPayMonth.lines.length
        ? { key: "mecenat", label: "Mécénats", detail: minutesLabel(mecenatForCurrentPayMonth.totalMinutes), amount: mecenatForCurrentPayMonth.grossAmountCents / 100 }
        : null,
      monthPay.cetIndemnity
        ? { key: "cet-indemnity", label: "Indemnisation CET", detail: `${monthPay.cetIndemnityDays} jour${s(monthPay.cetIndemnityDays)} × ${euros(monthPay.cetIndemnityRate)}`, amount: monthPay.cetIndemnity }
        : null,
    ].filter((row): row is NonNullable<typeof row> => Boolean(row)),
    grossDeductions: grossDeductionRows,
    grossBeforeDeductions: monthPay.gross + monthPay.sick + monthPay.strike,
    variableAdditions: monthPay.grossVariable,
    netRatioFixed,
    netRatioVariable,
    estimatedContributions: netCalculation?.estimatedContributions ?? null,
    navigo,
    mealVoucherDeduction: netCalculation?.mealVouchers ?? 0,
    ...(mealVoucherPlan ? { mealVoucherCount: mealVoucherPlan.counts[monthPay.index], mealVoucherAgentPart: mealVoucherAgentPart(mealVoucherPlan) } : {}),
    netBeforeTax: netCalculation?.netBeforeTax ?? null,
    pasRate,
    incomeTax: netCalculation?.incomeTax ?? null,
    totalDeductions: netCalculation
      ? monthPay.sick + monthPay.strike + netCalculation.estimatedContributions + netCalculation.mealVouchers + netCalculation.incomeTax
      : null,
  };

  const variables: PayDashboardVariable[] = monthPayRows.map((row) => ({
    key: row.key,
    label: row.label,
    quantity: row.detail,
    amount: row.amount,
  }));
  // Un écart accepté : le mois prend les montants du bulletin.
  const savedPayslipVerification = payslipVerificationFor(payslipVerifications.records, payView.getFullYear(), payView.getMonth());
  const acceptedGap = savedPayslipVerification?.status === "ok" && savedPayslipVerification.gap && Math.abs(savedPayslipVerification.gap.gap) >= 0.01
    ? savedPayslipVerification.gap
    : null;
  const monthFigures = acceptedGap
    ? correctedPayMonth({ gross: monthPay.gross, net: monthNet, calculation: payCalculation, variables }, acceptedGap)
    : { gross: monthPay.gross, net: monthNet, calculation: payCalculation, variables };

  const payEstimateDetails = (
    <Suspense fallback={<DeferredSection label="la paie" />}>
    <PayEstimateDetails
      monthIndex={monthPay.index}
      year={allowances.year}
      gross={monthFigures.gross}
      grossEstimateComplete={grossEstimateComplete}
      net={monthFigures.net}
      calculation={monthFigures.calculation}
      overtime={overtimeForPayMonth}
      workQuota={workQuota}
      mecenat={mecenatForCurrentPayMonth}
      reliability={payReliability}
      onPreviousMonth={() => changePayMonth(-1)}
      onNextMonth={() => changePayMonth(1)}
      onToday={goPayToday}
    />
    </Suspense>
  );
  const payslipSectionProps: Omit<PayslipCheckSectionProps, "part"> = {
    verificationRecords: payslipVerifications.records,
    onSaveVerification: (record) => void payslipVerifications.save(record),
    onRemoveVerification: (year, month) => void payslipVerifications.remove(year, month),
    payYear,
    hasPayProfile: Boolean(payProfiles[payYear]),
    helpOpen: showPayslipHelp,
    setHelpOpen: setPayslipHelpOpen,
    missing,
    isContractuel,
    importBusy: payslipImportBusy,
    importMode: payslipImportMode,
    importError: payslipImportError,
    importResult: payslipImportResult,
    onImport: (files, importMode) => {
      // La première lecture du mois garde l'estimation d'avant ; une relecture
      // du même mois la laisse telle quelle.
      if (importMode === "verify" && estimateNow && !(payEstimateSnapshot?.year === estimateNow.year && payEstimateSnapshot.month === estimateNow.month))
        setPayEstimateSnapshot(estimateNow);
      void (importMode === "add-page" ? addPayslipPages(files) : importPayslips(files, importMode));
    },
    check: payslipCheck,
    checkError: payslipError,
    needsPeriod: payslipNeedsPeriod,
    photoPending: payslipPhotoPending,
    onFinishPhotos: () => void finishPayslipPhotos(),
    fallbackMonth: payslipFallbackMonth,
    setFallbackMonth: setPayslipFallbackMonth,
    fallbackYear: payslipFallbackYear,
    setFallbackYear: setPayslipFallbackYear,
    onApplyFallbackPeriod: applyPayslipFallbackPeriod,
    allowances,
    displayedMonth: payView.getMonth(),
    review: payslipReview,
    gapExplanation: payslipGapExplanation,
    fullName,
    signature,
    unplannedCarence: unplannedPayslipCarence,
    grossForMonth,
    baseSalary,
    ifse,
    overtime: overtimeForPayMonth,
    mecenatEntries,
    onMarkMecenatsPaidEarly,
    overtimeEarlyCandidates,
    onMarkOvertimePaidEarly,
    onDeferMecenats,
    onChangeStatus,
    workQuota,
    onChangeWorkQuota,
    onOpenHolidayChoices,
    onOpenMealVouchers,
    onOpenYear,
    onApplyPayslipValue: (field, value) => void savePayAmount(field, value),
    holidayPending: allowances.holidayPending,
    onReportMissingSundays: (year, month, missingSundays) =>
      void reportMissingSundays(year, month, missingSundays),
    nextSundayPayout: nextSundayPayoutSlot,
    sundayCarryover,
    sundayCarryoverMonth,
    sundayCarryoverYear,
    onClearSundayCarryover: () => void clearSundayCarryover(),
    rateSamples: payslipRateSamples,
    rateCalibration: payslipRateCalibration,
    sickLeaves,
    paySettingsOpen,
    setPaySettingsOpen,
    missingFields: netEstimateMissing,
    carenceDay,
    otherFixed,
    cia,
    netRatioFixed,
    netRatioVariable,
    navigo,
    mealVoucherSummary,
    pasRate,
    payDrafts,
    setPayDrafts,
    savingPay,
    onSavePayAmount: (field) => void savePayAmount(field),
    onCreatePayProfile: () => saveAnnualPayProfile({
      baseSalary,
      residenceAllowance,
      ifse,
      carenceDay,
      otherFixed,
      cia,
      ciaMonth,
      netRatioFixed,
      netRatioVariable,
      netRatioRegime: viewedPayRegime,
      navigo,
      mealVoucherDeduction,
      pasRate,
    }),
    ciaMonth,
    onSaveCiaMonth: (month) => void saveCiaMonth(month),
    onRemoveRateSample: (period) => void payActions.removePayslipRateSample(period),
  };

  // Chaque tranche de maladie ou de grève retenue sur cette paie, chiffrée.
  const strikeDeducted = new Set([
    ...strikeForCurrentPayMonth.days,
    ...strikeForCurrentPayMonth.automaticAdditionalDays,
  ]);
  const deductionSources: DeductionSourceLine[] = [
    ...(sickLeaves.byMonth[monthPay.index]?.sources ?? []).map(({ slice, amount }) => ({
      slice,
      amount: Math.round(amount * 100) / 100,
    })),
    ...strikeForCurrentPayMonth.sources.map((slice) => ({
      slice,
      amount: strikeForCurrentPayMonth.dailyDeduction === null
        ? null
        : Math.round(
            strikeForCurrentPayMonth.dailyDeduction *
              slice.dates.filter((date) => strikeDeducted.has(date)).length * 100,
          ) / 100,
    })),
  ].sort((left, right) => left.slice.from.localeCompare(right.slice.from));
  const currentPayMonth = payMonthKey(payView.getFullYear(), payView.getMonth());
  const deductionContent = (
    <>
      <DeductionSources
        payMonth={payMonthKey(payView.getFullYear(), payView.getMonth())}
        sources={deductionSources}
        onMove={(slice, month) => void moveDeduction(slice, month)}
      />
      {cetAccount && onSaveCetAccount ? (
        <CetPendingPayBanner
          account={cetAccount}
          saving={savingCet}
          currentPayMonth={currentPayMonth}
          onSave={onSaveCetAccount}
        />
      ) : null}
    </>
  );

  return {
    gross: monthFigures.gross,
    grossComplete: grossEstimateComplete,
    net: monthFigures.net,
    reliability: payReliability,
    variables: monthFigures.variables,
    calculation: monthFigures.calculation,
    allowancesPending: allowances.holidayPending,
    verification: payslipReview ? { tone: payslipReview.tone, label: payslipReview.verdict } : undefined,
    savedVerification: savedPayslipVerification?.status,
    acceptedGap: acceptedGap ? acceptedGapSummary(acceptedGap) : undefined,
    deductionContent,
    estimateContent: payEstimateDetails,
    verificationContent: (
      <Suspense fallback={<p role="status">Ouverture du contrôle du bulletin…</p>}>
        <PayslipCheckSection {...payslipSectionProps} part="verification" />
      </Suspense>
    ),
    settingsContent: (
      <Suspense fallback={null}>
        <PayslipCheckSection {...payslipSectionProps} part="settings" />
      </Suspense>
    ),
  };}
