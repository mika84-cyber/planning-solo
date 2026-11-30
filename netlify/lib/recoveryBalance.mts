import {
  holidayRecoveryEntries,
  monthlyRecoveryBalance,
  overtimeRecoveryCreditMinutes,
  recoveryBalanceCovers,
  type OvertimeEntry as ClientOvertimeEntry,
  type RecoveryUse as ClientRecoveryUse,
} from "../../src/overtime.ts";
import { dateKey, fromKey, getDayInfo } from "../../src/planningLogic.ts";
import { isCalendarTombstone } from "./calendarAtomic.mts";
import { listBlobs, type CalendarEntry, type FormProfile, type OvertimeEntry, type RecoveryUse } from "./calendarShared.mts";
import type { CalendarActionContext } from "./calendar-actions/context.mts";

type BalanceContext = Pick<
  CalendarActionContext,
  "store" | "scopedKey" | "entryPrefix" | "overtimePrefix" | "recoveryUsePrefix"
>;

async function readAll<T>(context: BalanceContext, prefix: string): Promise<T[]> {
  const { blobs } = await listBlobs(context.store, prefix);
  const values: unknown[] = await Promise.all(blobs.map((blob) =>
    context.store.get(blob.key, { type: "json" })));
  // Une donnée annulée par un lot garde une pierre tombale : elle ne compte pas.
  return values.filter((value) => Boolean(value) && !isCalendarTombstone(value)) as T[];
}

function toClientOvertime(item: OvertimeEntry): ClientOvertimeEntry {
  return {
    id: item.id,
    date: item.date,
    minutes: item.minutes,
    dayMinutes: item.day_minutes,
    nightMinutes: item.night_minutes,
    disposition: item.disposition,
    inputMode: item.input_mode,
    start: item.start,
    end: item.end,
    updatedAt: item.updated_at,
  };
}

function toClientUse(item: RecoveryUse): ClientRecoveryUse {
  return {
    id: item.id,
    date: item.date,
    minutes: item.minutes,
    start: item.start,
    end: item.end,
    kind: item.kind === "training" ? "training" : undefined,
    updatedAt: item.updated_at,
  };
}

/** Le solde d'heures de récupération, calculé comme dans l'application :
 *  heures supplémentaires majorées (× 1,25 le jour, 5/3 le dimanche ou un
 *  férié, × 2 la nuit) et fériés travaillés pris en récupération (valables
 *  jusqu'au 30 avril de l'année suivante), moins les récupérations posées. */
export async function readRecoveryBalance(context: BalanceContext, fallbackGroup = 1, asOfDate = dateKey(new Date())) {
  const [profile, overtime, recoveryUses, entries] = await Promise.all([
    context.store.get(context.scopedKey("form-profile"), { type: "json" }) as Promise<FormProfile | null>,
    readAll<OvertimeEntry>(context, context.overtimePrefix),
    readAll<RecoveryUse>(context, context.recoveryUsePrefix),
    readAll<CalendarEntry>(context, context.entryPrefix),
  ]);
  const profileGroup = Number(profile?.group);
  const group = [1, 2, 3].includes(profileGroup) ? profileGroup : fallbackGroup;
  const isSundayOrHoliday = (key: string) => {
    const date = fromKey(key);
    return date.getDay() === 0 || Boolean(getDayInfo(date, group).holiday);
  };
  const creditOf = (item: OvertimeEntry) => item.disposition === "recovery"
    ? overtimeRecoveryCreditMinutes(toClientOvertime(item), isSundayOrHoliday)
    : 0;
  const holidayEarnings = holidayRecoveryEntries(
    entries
      .filter((item) => item.holiday_pay === "recovery" && Number.isInteger(item.holiday_recovery_minutes) && (item.holiday_recovery_minutes as number) > 0)
      .map((item) => ({ date: item.date, minutes: item.holiday_recovery_minutes as number })),
  );
  const earnings = [...overtime.map(toClientOvertime), ...holidayEarnings];
  const { earned } = monthlyRecoveryBalance(earnings, recoveryUses.map(toClientUse), isSundayOrHoliday, asOfDate);
  const covers = (uses: RecoveryUse[], excludeOvertimeId?: string) =>
    recoveryBalanceCovers(
      excludeOvertimeId ? earnings.filter((entry) => entry.id !== excludeOvertimeId) : earnings,
      uses.map(toClientUse),
      isSundayOrHoliday,
      asOfDate,
    );
  return { profile, recoveryUses, earned, creditOf, covers };
}
