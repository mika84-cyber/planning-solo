import type {
  Entries,
  FormProfile,
  LeavePeriod,
  ManualYearAdjustments,
  PartnerCalendarEntries,
  PartnerLeavePeriod,
  PartnerSharingStatus,
  PayProfile,
} from "./appModel";
import { validAdvanceBalanceYear } from "./annualCarryOver";
import { workPostOf } from "./appModel";
import { cetAccountFromApi } from "./cet";
import { sanitizeDeductionPayMonths } from "./deductionPayMonth";
import { sanitizePayslipVerifications } from "./payslipVerificationRecords";
import { sanitizeExpoNoticesSeen } from "./expoNoticesSeen";
import { sanitizeMealVoucherPlans } from "./mealVouchers";
import { sanitizePayslipRateSamples } from "./payslipRateSamples";
import type { MecenatEntry, MecenatSignup } from "./mecenat";
import { workQuotaFrom, type OvertimeEntry, type RecoveryUse } from "./overtime";
import { halfBalanceFromApi, type HalfMoment, type HolidayPay, type LeaveType } from "./planningLogic";

type JsonRecord = Record<string, unknown>;

const leaveTypes = new Set<LeaveType | "">([
  "annual", "rtt", "fraction", "half", "recovery", "sick", "strike",
  "cet", "other", "childcare", "exceptional", "work_accident", "",
]);
const halfMoments = new Set<HalfMoment | "">(["morning", "afternoon", ""]);
const holidayPays = new Set<HolidayPay | "">(["prime", "recovery", ""]);

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function records(value: unknown) {
  return Array.isArray(value) ? value.map(record) : [];
}

function text(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function finiteNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalFiniteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function cents(value: unknown) {
  const amount = optionalFiniteNumber(value);
  return amount === undefined ? undefined : amount / 100;
}

function payProfileFromApi(value: unknown): PayProfile {
  const raw = record(value);
  return {
    baseSalary: cents(raw.base_salary_cents),
    residenceAllowance: cents(raw.residence_allowance_cents),
    ifse: cents(raw.ifse_cents),
    carenceDay: cents(raw.carence_cents),
    otherFixed: cents(raw.other_fixed_cents),
    cia: cents(raw.cia_cents),
    ciaMonth: optionalFiniteNumber(raw.cia_month),
    netRatioFixed: cents(raw.net_ratio_fixed_bp),
    netRatioVariable: cents(raw.net_ratio_variable_bp),
    netRatioRegime:
      raw.net_ratio_regime === "pre-culture-psc" || raw.net_ratio_regime === "culture-psc"
        ? raw.net_ratio_regime
        : undefined,
    navigo: cents(raw.navigo_cents),
    mealVoucherDeduction: cents(raw.meal_voucher_deduction_cents),
    pasRate: cents(raw.pas_rate_bp),
  };
}

function manualAdjustmentsFromApi(value: unknown) {
  const result: Record<string, ManualYearAdjustments> = {};
  for (const [year, candidate] of Object.entries(record(value))) {
    if (!/^\d{4}$/.test(year)) continue;
    const raw = record(candidate);
    const nonNegative = (field: unknown) => Math.max(0, finiteNumber(field));
    result[year] = {
      annualUsed: nonNegative(raw.annual_used),
      rttUsed: nonNegative(raw.rtt_used),
      fractionUsed: nonNegative(raw.fraction_used),
      sundayLeaveJanJun: nonNegative(raw.sunday_leave_jan_jun),
      sundayLeaveJulSep: nonNegative(raw.sunday_leave_jul_sep),
      sundayLeaveOctNov: nonNegative(raw.sunday_leave_oct_nov),
      sundayLeaveDec: nonNegative(raw.sunday_leave_dec),
    };
  }
  return result;
}

function formProfileFromApi(value: unknown): FormProfile | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = record(value);
  return {
    fullName: text(raw.full_name),
    group: text(raw.group),
    signature: text(raw.signature),
    status: raw.status === "contractuel" ? "contractuel" : "fonctionnaire",
    workQuota: workQuotaFrom(raw.work_quota),
    workSchedule: (() => {
      if (!raw.work_schedule || typeof raw.work_schedule !== "object" || Array.isArray(raw.work_schedule)) return undefined;
      const schedule = record(raw.work_schedule);
      const values = [schedule.start, schedule.end];
      if (!values.every((value) => typeof value === "string" && /^\d{2}:\d{2}$/.test(value))) return undefined;
      return {
        start: String(schedule.start),
        end: String(schedule.end),
      };
    })(),
    baseSalary: cents(raw.base_salary_cents),
    residenceAllowance: cents(raw.residence_allowance_cents),
    ifse: cents(raw.ifse_cents),
    carenceDay: cents(raw.carence_cents),
    otherFixed: cents(raw.other_fixed_cents),
    cia: cents(raw.cia_cents),
    ciaMonth: optionalFiniteNumber(raw.cia_month),
    netRatioFixed: cents(raw.net_ratio_fixed_bp),
    netRatioVariable: cents(raw.net_ratio_variable_bp),
    netRatioRegime:
      raw.net_ratio_regime === "pre-culture-psc" || raw.net_ratio_regime === "culture-psc"
        ? raw.net_ratio_regime
        : undefined,
    navigo: cents(raw.navigo_cents),
    mealVoucherDeduction: cents(raw.meal_voucher_deduction_cents),
    pasRate: cents(raw.pas_rate_bp),
    sundayCarryover: optionalFiniteNumber(raw.sunday_carryover),
    sundayCarryoverYear: optionalFiniteNumber(raw.sunday_carryover_year),
    sundayCarryoverMonth: optionalFiniteNumber(raw.sunday_carryover_month),
    sundayCarryoverFromYear: optionalFiniteNumber(raw.sunday_carryover_from_year),
    sundayCarryoverFromMonth: optionalFiniteNumber(raw.sunday_carryover_from_month),
    manualAdjustments: manualAdjustmentsFromApi(raw.manual_adjustments),
    cetAccount: cetAccountFromApi(raw.cet_account),
    deductionPayMonths: sanitizeDeductionPayMonths(raw.deduction_pay_months),
    payslipVerifications: sanitizePayslipVerifications(raw.payslip_verifications),
    payslipRateSamples: sanitizePayslipRateSamples(raw.payslip_rate_samples),
    mealVoucherPlans: sanitizeMealVoucherPlans(raw.meal_voucher_plans),
    expoNoticesSeen: sanitizeExpoNoticesSeen(raw.expo_notices_seen),
  };
}

function entriesFromApi(value: unknown): Entries {
  const result: Entries = {};
  for (const raw of records(value)) {
    const date = text(raw.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const holidayPay = holidayPays.has(raw.holiday_pay as HolidayPay)
      ? (raw.holiday_pay as HolidayPay)
      : "";
    result[date] = {
      noteText: text(raw.note_text),
      noteColor: text(raw.note_color, "#D3943D"),
      noteUpdatedAt: text(raw.note_updated_at),
      noteGroupId: text(raw.note_group_id),
      leave: raw.leave === true,
      wish: raw.wish === true,
      wishMoment:
        raw.wish === true && (raw.wish_moment === "morning" || raw.wish_moment === "afternoon")
          ? raw.wish_moment
          : undefined,
      holidayPay,
      holidayRecoveryMinutes: optionalFiniteNumber(raw.holiday_recovery_minutes),
      closureOverride:
        raw.closure_override === "closed" || raw.closure_override === "open"
          ? raw.closure_override
          : "",
      workPost: workPostOf(raw.work_post),
      exchangeId: text(raw.exchange_id) || undefined,
      exchangeRole:
        raw.exchange_role === "given" || raw.exchange_role === "return"
          ? raw.exchange_role
          : undefined,
      exchangePartner: text(raw.exchange_partner) || undefined,
      exchangePartnerGroup: [1, 2, 3].includes(Number(raw.exchange_partner_group))
        ? Number(raw.exchange_partner_group)
        : undefined,
      exchangeOtherDate: /^\d{4}-\d{2}-\d{2}$/.test(text(raw.exchange_other_date))
        ? text(raw.exchange_other_date)
        : undefined,
      exchangeStart: /^\d{2}:\d{2}$/.test(text(raw.exchange_start)) ? text(raw.exchange_start) : undefined,
      exchangeEnd: /^\d{2}:\d{2}$/.test(text(raw.exchange_end)) ? text(raw.exchange_end) : undefined,
      updatedAt: text(raw.updated_at),
    };
  }
  return result;
}

function periodsFromApi(value: unknown): LeavePeriod[] {
  return records(value).flatMap((raw) => {
    const id = text(raw.id);
    const from = text(raw.from);
    const to = text(raw.to);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to))
      return [];
    const leaveType = leaveTypes.has(raw.leave_type as LeaveType)
      ? (raw.leave_type as LeaveType)
      : "";
    const halfMoment = halfMoments.has(raw.half_moment as HalfMoment)
      ? (raw.half_moment as HalfMoment)
      : "";
    const halfBalance = halfBalanceFromApi({ leave_type: leaveType, half_balance: raw.half_balance });
    const balanceYear = validAdvanceBalanceYear(from, to, leaveType, halfBalance.halfBalance, raw.balance_year);
    return [{
      id,
      from,
      to,
      leaveType,
      halfMoment,
      ...halfBalance,
      ...(balanceYear ? { balanceYear } : {}),
      group: optionalFiniteNumber(raw.group),
      updatedAt: text(raw.updated_at),
    }];
  });
}

function partnerEntriesFromApi(value: unknown): PartnerCalendarEntries {
  const result: PartnerCalendarEntries = {};
  for (const raw of records(value)) {
    const date = text(raw.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    result[date] = {
      noteText: text(raw.note_text),
      noteColor: text(raw.note_color, "#7358d8"),
      // Le planning d'Agnès est le sien : une note sans auteur enregistré (les
      // plus anciennes) est d'elle ; seule une note signée Mika reste à lui.
      noteAuthor:
        raw.note_author === "mika"
          ? "mika"
          : raw.note_author === "agnes" || text(raw.note_text)
            ? "agnes"
            : "",
      noteUpdatedAt: text(raw.note_updated_at),
      noteGroupId: text(raw.note_group_id),
      agnesLeave: raw.agnes_leave === true,
    };
  }
  return result;
}

function partnerPeriodsFromApi(value: unknown): PartnerLeavePeriod[] {
  return records(value).flatMap((raw) => {
    const id = text(raw.id);
    const from = text(raw.from);
    const to = text(raw.to);
    const person = raw.person === "agnes" || raw.person === "both" ? raw.person : "";
    return id && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && person
      ? [{ id, from, to, person }]
      : [];
  });
}

function overtimeFromApi(value: unknown): OvertimeEntry[] {
  return records(value).flatMap((raw) => {
    const id = text(raw.id);
    const date = text(raw.date);
    if (!id || !date) return [];
    return [{
      id,
      date,
      minutes: finiteNumber(raw.minutes),
      dayMinutes: finiteNumber(raw.day_minutes),
      nightMinutes: finiteNumber(raw.night_minutes),
      disposition: raw.disposition === "paid" ? "paid" : "recovery",
      inputMode: raw.input_mode === "range" ? "range" : "duration",
      start: text(raw.start) || undefined,
      end: text(raw.end) || undefined,
      ...(raw.disposition === "paid" && raw.paid_early === true ? { paidEarly: true } : {}),
      updatedAt: text(raw.updated_at),
    }];
  });
}

function recoveryUsesFromApi(value: unknown): RecoveryUse[] {
  return records(value).flatMap((raw) => {
    const id = text(raw.id);
    const date = text(raw.date);
    if (!id || !date) return [];
    return [{
      id,
      date,
      minutes: finiteNumber(raw.minutes),
      start: text(raw.start) || undefined,
      end: text(raw.end) || undefined,
      kind: raw.kind === "training" ? "training" : undefined,
      updatedAt: text(raw.updated_at),
    }];
  });
}

function mecenatFromApi(value: unknown): MecenatEntry[] {
  return records(value).flatMap((raw) => {
    const id = text(raw.id);
    const date = text(raw.date);
    if (!id || !date) return [];
    return [{
      id,
      date,
      start: text(raw.start),
      end: text(raw.end),
      dayMinutes: finiteNumber(raw.day_minutes),
      nightMinutes: finiteNumber(raw.night_minutes),
      grossAmountCents: finiteNumber(raw.gross_amount_cents),
      payYear: finiteNumber(raw.pay_year),
      payMonth: finiteNumber(raw.pay_month),
      updatedAt: text(raw.updated_at),
    }];
  });
}

function mecenatSignupsFromApi(value: unknown): MecenatSignup[] {
  return records(value).flatMap((raw) => {
    const id = text(raw.id);
    const date = text(raw.date);
    return id && /^\d{4}-\d{2}-\d{2}$/.test(date) ? [{ id, date, start: text(raw.start), end: text(raw.end), updatedAt: text(raw.updated_at) }] : [];
  });
}

export type CalendarSnapshot = {
  email: string;
  entries: Entries;
  periods: LeavePeriod[];
  formProfile: FormProfile | null;
  payProfiles: Record<string, PayProfile>;
  overtimeEntries: OvertimeEntry[];
  recoveryUses: RecoveryUse[];
  mecenatEntries: MecenatEntry[];
  mecenatSignups: MecenatSignup[];
  partnerEntries: PartnerCalendarEntries;
  partnerPeriods: PartnerLeavePeriod[];
  partnerSharingStatus: PartnerSharingStatus;
};

/** Transforme la réponse réseau non fiable en données métier strictes. Les
 * lignes incomplètes sont ignorées plutôt que de contaminer l’état React. */
export function parseCalendarSnapshot(value: unknown): CalendarSnapshot {
  const raw = record(value);
  const rawProfile = record(raw.form_profile);
  const sharedCalendar = record(raw.shared_calendar);
  const payProfiles = Object.fromEntries(
    Object.entries(record(rawProfile.pay_profiles)).map(([year, profile]) => [
      year,
      payProfileFromApi(profile),
    ]),
  );
  return {
    email: text(raw.email, "Compte connecté"),
    entries: entriesFromApi(raw.entries),
    periods: periodsFromApi(raw.periods),
    formProfile: formProfileFromApi(raw.form_profile),
    payProfiles,
    overtimeEntries: overtimeFromApi(raw.overtime_entries),
    recoveryUses: recoveryUsesFromApi(raw.recovery_uses),
    mecenatEntries: mecenatFromApi(raw.mecenat_entries),
    mecenatSignups: mecenatSignupsFromApi(raw.mecenat_signups),
    partnerEntries: partnerEntriesFromApi(sharedCalendar.entries),
    partnerPeriods: partnerPeriodsFromApi(sharedCalendar.periods),
    partnerSharingStatus:
      sharedCalendar.status === "connected" ||
      sharedCalendar.status === "unavailable"
        ? sharedCalendar.status
        : "disabled",
  };
}
