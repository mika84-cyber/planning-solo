import type { Dispatch, SetStateAction } from "react";
import {
  calendarErrorMessage,
  postCalendar,
  postCalendarBatch,
  postCalendarPeriodsVerified,
} from "./calendarApi";
import { createClientId } from "./clientId";
import { saveWorkPostOptimistically } from "./workPost";
import {
  emptyEntry,
  noteLines,
  rangeKeys,
  serializeNoteItems,
  type Entries,
  type LeavePeriod,
  type SharedEntry,
  type WorkPost,
} from "./appModel";
import {
  addDays,
  dateKey,
  dayNumber,
  fromKey,
  groupConsecutive,
  halfBalanceFromApi,
  halfBalanceOf,
  localHalfBalance,
  type HalfBalance,
  type HalfMoment,
  type LeaveType,
} from "./planningLogic";
import type { usePlanningUiState } from "./usePlanningUiState";

type PlanningUiState = ReturnType<typeof usePlanningUiState>;

type PlanningEditorActionsOptions = {
  planningUi: PlanningUiState;
  entries: Entries;
  periods: LeavePeriod[];
  group: number;
  demoMode: boolean;
  setEntries: Dispatch<SetStateAction<Entries>>;
  setPeriods: Dispatch<SetStateAction<LeavePeriod[]>>;
  reloadCalendar: () => Promise<void>;
  cancelRangeSelection: () => void;
  notify: (message: string) => void;
  showSuccess: (message: string) => void;
  offerUndo: (message: string, action: () => void | Promise<void>) => void;
};

type BuildDaySaveOperationsOptions = {
  date: string;
  current: SharedEntry;
  entries: Entries;
  noteText: string;
  noteColor: string;
  noteGroupId: string;
  personalLeave: boolean;
  wish: boolean;
  holidayPay: SharedEntry["holidayPay"];
  overrides?: Partial<SharedEntry>;
  useLeaveRange: boolean;
  leaveRangeEnabled: boolean;
  leaveRangeFrom: string;
  leaveRangeTo: string;
  leaveType: LeaveType;
  halfMoment: HalfMoment;
  halfBalance: HalfBalance;
  editingPeriodId: string | null;
  periods: LeavePeriod[];
  group: number;
  nowIso: string;
};

/** Prépare atomiquement la fiche jour et son lot réseau. La fonction pure
 * centralise notamment le contrôle de concurrence et l'extension d'un congé
 * souhaité sur une plage, deux détails faciles à perdre lors d'une évolution. */
export function buildDaySaveOperations({
  date,
  current,
  entries,
  noteText,
  noteColor,
  noteGroupId,
  personalLeave,
  wish,
  holidayPay,
  overrides,
  useLeaveRange,
  leaveRangeEnabled,
  leaveRangeFrom,
  leaveRangeTo,
  leaveType,
  halfMoment,
  halfBalance,
  editingPeriodId,
  periods,
  group,
  nowIso,
}: BuildDaySaveOperationsOptions) {
  const nextEntry: SharedEntry = {
    ...current,
    noteText: noteText.trim(),
    noteColor,
    noteGroupId: "",
    leave: personalLeave,
    wish,
    holidayPay,
    ...overrides,
  };
  if (nextEntry.noteText !== current.noteText)
    nextEntry.noteUpdatedAt = nextEntry.noteText ? nowIso : "";

  const operations: Array<Record<string, unknown>> = [];
  if (noteGroupId)
    operations.push({ action: "delete-note-period", groupId: noteGroupId });
  operations.push({
    action: "save-entry",
    date,
    ...nextEntry,
    expectedUpdatedAt: current.updatedAt,
  });
  if (useLeaveRange)
    operations.push({
      action: "save-period",
      id: editingPeriodId || undefined,
      expectedUpdatedAt: editingPeriodId
        ? periods.find((period) => period.id === editingPeriodId)?.updatedAt || ""
        : "",
      from: leaveRangeFrom,
      to: leaveRangeTo,
      leaveType,
      halfMoment: leaveType === "half" ? halfMoment : undefined,
      halfBalance: leaveType === "half" ? halfBalance : undefined,
      group,
    });
  if (wish && leaveRangeEnabled && leaveRangeFrom && leaveRangeTo)
    for (const key of rangeKeys(leaveRangeFrom, leaveRangeTo))
      if (key !== date)
        operations.push({
          action: "save-entry",
          date: key,
          ...(entries[key] || emptyEntry()),
          expectedUpdatedAt: entries[key]?.updatedAt || "",
          wish: true,
        });
  return { nextEntry, operations };
}

/** Calcule les dates annulées et les segments conservés lorsqu'on annule tout
 *  ou partie d'une période de congés. */
export function buildPartialPeriodDeletion(
  period: LeavePeriod,
  datesToCancel: readonly string[] | undefined,
  group: number,
  nowIso: string,
  createId: (prefix: string) => string = createClientId,
) {
  const allDates = rangeKeys(period.from, period.to);
  const cancelSet = new Set(datesToCancel?.length ? datesToCancel : allDates);
  const cancelledDates = allDates.filter((key) => cancelSet.has(key));
  const remainingDates = allDates.filter((key) => !cancelSet.has(key));
  const replacements: LeavePeriod[] = groupConsecutive(remainingDates).map((segment) => ({
    ...period,
    id: createId("period"),
    from: segment.from,
    to: segment.to,
    legacy: false,
    updatedAt: nowIso,
  }));
  const operations: Array<Record<string, unknown>> = [
    {
      action: "delete-period",
      id: period.id,
      expectedUpdatedAt: period.updatedAt,
    },
    ...replacements.map((segment) => ({
      action: "save-period",
      id: segment.id,
      from: segment.from,
      to: segment.to,
      leaveType: period.leaveType || "annual",
      halfMoment: period.leaveType === "half" ? period.halfMoment || "" : "",
      halfBalance: period.leaveType === "half" ? halfBalanceOf(period) : undefined,
      group: period.group || group,
    })),
  ];
  return { allDates, cancelledDates, remainingDates, replacements, operations };
}

/** Calcule les opérations de suppression / découpe sur une ou plusieurs
 *  périodes touchées par les dates choisies (ex. plusieurs congés du mois). */
export function buildMultiPeriodDeletion(
  periods: readonly LeavePeriod[],
  fallbackTarget: LeavePeriod,
  datesToCancel: readonly string[] | undefined,
  group: number,
  nowIso: string,
  createId: (prefix: string) => string = createClientId,
) {
  const cancelSet = new Set(datesToCancel?.length ? datesToCancel : rangeKeys(fallbackTarget.from, fallbackTarget.to));
  const pool = periods.some((item) => item.id === fallbackTarget.id) ? periods : [...periods, fallbackTarget];
  const affectedPeriods: LeavePeriod[] = [];
  const legacyCancelledDates: string[] = [];
  const allCancelledDates = new Set<string>();
  const replacements: LeavePeriod[] = [];
  const operations: Array<Record<string, unknown>> = [];

  for (const period of pool) {
    const periodDates = rangeKeys(period.from, period.to);
    const cancelled = periodDates.filter((key) => cancelSet.has(key));
    if (!cancelled.length) continue;
    affectedPeriods.push(period);
    for (const key of cancelled) allCancelledDates.add(key);
    if (period.legacy) {
      legacyCancelledDates.push(...cancelled);
      continue;
    }
    const split = buildPartialPeriodDeletion(period, cancelled, group, nowIso, createId);
    replacements.push(...split.replacements);
    operations.push(...split.operations);
  }

  return {
    affectedPeriods,
    affectedNormalPeriods: affectedPeriods.filter((item) => !item.legacy),
    legacyCancelledDates: [...new Set(legacyCancelledDates)].sort(),
    cancelledDates: [...allCancelledDates].sort(),
    replacements,
    operations,
  };
}

export function usePlanningEditorActions({
  planningUi,
  entries,
  periods,
  group,
  demoMode,
  setEntries,
  setPeriods,
  reloadCalendar: loadCalendar,
  cancelRangeSelection,
  notify,
  showSuccess: confirm,
  offerUndo,
}: PlanningEditorActionsOptions) {
  const {
    dayDate,
    setDayDate,
    noteText,
    setNoteText,
    noteColor,
    setNoteColor,
    noteGroupId,
    setNoteGroupId,
    dayLeave,
    setDayLeave,
    dayPersonalLeave,
    dayWish,
    dayLeaveType,
    setDayLeaveType,
    dayHalfMoment,
    setDayHalfMoment,
    dayHalfBalance,
    setDayHalfBalance,
    dayHolidayPay,
    leaveRangeEnabled,
    setLeaveRangeEnabled,
    leaveRangeFrom,
    setLeaveRangeFrom,
    leaveRangeTo,
    setLeaveRangeTo,
    setSavingDay,
    rangeLeaveType,
    rangeHalfMoment,
    rangeHalfBalance,
    separateDates,
    separatePeople,
    editingPeriodId,
    setEditingPeriodId,
    editingLegacyPeriod,
    deletingPeriod,
    setDeletingPeriod,
    setDeletingPeriodDate,
    setSavingRange,
  } = planningUi;

  function editDayLeavePeriod(period: LeavePeriod) {
    setEditingPeriodId(period.id);
    setDayLeave(true);
    setDayLeaveType(period.leaveType || "annual");
    setDayHalfMoment(period.halfMoment || "morning");
    setDayHalfBalance(halfBalanceOf(period));
    setLeaveRangeEnabled(true);
    setLeaveRangeFrom(period.from);
    setLeaveRangeTo(period.to);
  }
  async function saveDay(overrides?: Partial<SharedEntry>) {
    if (!dayDate) return;
    const useLeaveRange = (leaveRangeEnabled || dayLeave) && dayLeave;
    if (
      useLeaveRange &&
      (!leaveRangeFrom || !leaveRangeTo || leaveRangeTo < leaveRangeFrom)
    ) {
      notify(
        "La date de fin des congés doit être identique ou postérieure à la date de début.",
      );
      return;
    }
    if (
      useLeaveRange &&
      dayNumber(fromKey(leaveRangeTo)) -
        dayNumber(fromKey(leaveRangeFrom)) +
        1 >
        366
    ) {
      notify("Une période de congés ne peut pas dépasser 366 jours.");
      return;
    }
    const current = entries[dayDate] || emptyEntry();
    const { nextEntry, operations } = buildDaySaveOperations({
      date: dayDate,
      current,
      entries,
      noteText,
      noteColor,
      noteGroupId,
      personalLeave: dayPersonalLeave,
      wish: dayWish,
      holidayPay: dayHolidayPay,
      overrides,
      useLeaveRange,
      leaveRangeEnabled,
      leaveRangeFrom,
      leaveRangeTo,
      leaveType: dayLeaveType,
      halfMoment: dayHalfMoment,
      halfBalance: dayHalfBalance,
      editingPeriodId,
      periods,
      group,
      nowIso: new Date().toISOString(),
    });
    setSavingDay(true);
    try {
      const demo = demoMode;
      if (!demo) {
        await postCalendarBatch(operations);
        await loadCalendar();
      } else
        setEntries((currentEntries) => {
          const next = { ...currentEntries };
          applyLocalEntryNote(next, dayDate, nextEntry, noteGroupId);
          return next;
        });
      if (demo && useLeaveRange) {
        const updatedAt = new Date().toISOString();
        setPeriods((currentPeriods) => [
          ...currentPeriods.filter(
            (period) => !editingPeriodId || period.id !== editingPeriodId,
          ),
          {
            id: editingPeriodId || createClientId("period"),
            from: leaveRangeFrom,
            to: leaveRangeTo,
            leaveType: dayLeaveType,
            halfMoment: dayLeaveType === "half" ? dayHalfMoment : "",
            ...localHalfBalance(dayLeaveType, dayHalfBalance),
            group,
            updatedAt,
          } satisfies LeavePeriod,
        ]);
      }
      setEditingPeriodId(null);
      setDayDate(null);
    } catch (error) {
      notify(
        calendarErrorMessage(
          error,
          "La modification n’a pas pu être synchronisée. Réessayez.",
        ),
      );
    } finally {
      setSavingDay(false);
    }
  }

  function applyLocalEntryNote(next: Entries, date: string, nextEntry: SharedEntry, clearingGroupId: string) {
    if (clearingGroupId) {
      for (const [key, entry] of Object.entries(next)) {
        if (entry.noteGroupId !== clearingGroupId) continue;
        const cleared = { ...entry, noteText: "", noteUpdatedAt: "", noteGroupId: "" };
        if (!cleared.leave && !cleared.wish && !cleared.holidayPay && !cleared.closureOverride && !cleared.workPost)
          delete next[key];
        else next[key] = cleared;
      }
    }
    if (!nextEntry.noteText && !nextEntry.leave && !nextEntry.wish && !nextEntry.holidayPay && !nextEntry.closureOverride && !nextEntry.workPost)
      delete next[date];
    else next[date] = nextEntry;
  }

  async function saveDayNoteText(date: string, nextNoteText: string, clearGroup = false) {
    const current = entries[date] || emptyEntry();
    const trimmed = nextNoteText.trim();
    const clearingGroupId = clearGroup ? current.noteGroupId : "";
    const nextEntry: SharedEntry = {
      ...current,
      noteText: trimmed,
      noteColor: current.noteColor || noteColor,
      noteGroupId: clearingGroupId ? "" : current.noteGroupId,
      noteUpdatedAt: trimmed ? new Date().toISOString() : "",
    };
    const operations: Array<Record<string, unknown>> = clearingGroupId ? [{ action: "delete-note-period", groupId: clearingGroupId }] : [];
    operations.push({ action: "save-entry", date, ...nextEntry, expectedUpdatedAt: current.updatedAt || "" });
    setSavingDay(true);
    try {
      if (!demoMode) {
        await postCalendarBatch(operations);
        await loadCalendar();
      } else {
        setEntries((currentEntries) => {
          const next = { ...currentEntries };
          applyLocalEntryNote(next, date, nextEntry, clearingGroupId);
          return next;
        });
      }
      setNoteText(trimmed);
      if (clearingGroupId) setNoteGroupId("");
      return true;
    } catch (error) {
      notify(calendarErrorMessage(error, "La note n’a pas pu être enregistrée. Réessayez."));
      return false;
    } finally {
      setSavingDay(false);
    }
  }

  async function saveNoteAcrossDates(dates: string[], text: string) {
    const uniqueDates = [...new Set(dates)].sort();
    const trimmedNote = text.trim();
    if (!trimmedNote || !uniqueDates.length) return false;
    if (uniqueDates.length === 1) {
      const target = uniqueDates[0];
      const existing = noteLines(entries[target]?.noteText || "");
      const merged = serializeNoteItems([...existing, trimmedNote]);
      return saveDayNoteText(target, merged, false);
    }
    setSavingDay(true);
    try {
      const groupId = createClientId("note");
      const updatedAt = new Date().toISOString();
      if (!demoMode) {
        await postCalendarBatch(
          groupConsecutive(uniqueDates).map((range) => ({
            action: "save-note-period",
            groupId,
            from: range.from,
            to: range.to,
            noteText: trimmedNote,
            noteColor,
          })),
        );
        await loadCalendar();
      } else {
        setEntries((currentEntries) => {
          const next = { ...currentEntries };
          for (const date of uniqueDates) {
            const previous = next[date] || emptyEntry();
            next[date] = {
              ...previous,
              noteText: trimmedNote,
              noteColor,
              noteUpdatedAt: updatedAt,
              noteGroupId: groupId,
            };
          }
          return next;
        });
      }
      setNoteText("");
      setNoteGroupId("");
      setNoteColor("#D3943D");
      return true;
    } catch (error) {
      notify(
        calendarErrorMessage(
          error,
          "La note n’a pas pu être enregistrée. Réessayez.",
        ),
      );
      return false;
    } finally {
      setSavingDay(false);
    }
  }

  async function clearLegacyPeriod(period: LeavePeriod) {
    if (
      !demoMode
    ) {
      await postCalendar({
          action: "clear-legacy-period",
          from: period.from,
          to: period.to,
      });
    }
    setEntries((current) => {
      const next = { ...current };
      for (
        let date = fromKey(period.from);
        dateKey(date) <= period.to;
        date = addDays(date, 1)
      ) {
        const key = dateKey(date);
        const entry = next[key];
        if (!entry) continue;
        const nextEntry: SharedEntry = { ...entry, leave: false };
        if (
          !nextEntry.noteText &&
          !nextEntry.leave &&
          !nextEntry.wish &&
          !nextEntry.holidayPay
        )
          delete next[key];
        else next[key] = nextEntry;
      }
      return next;
    });
  }

  async function restoreLeavePeriods(
    restoredPeriods: LeavePeriod[],
    periodsToReplace: LeavePeriod[] = [],
  ) {
    const restoredWithIds = restoredPeriods.map((period) => ({
      ...period,
      id: createClientId("period"),
      legacy: false,
      updatedAt: new Date().toISOString(),
    }));
    try {
      if (!demoMode) {
        const operations: Array<Record<string, unknown>> = [
          ...periodsToReplace.map((replacement) => ({
            action: "delete-period",
            id: replacement.id,
            expectedUpdatedAt: replacement.updatedAt,
          })),
          ...restoredWithIds.map((period) => ({
            action: "save-period",
            id: period.id,
            from: period.from,
            to: period.to,
            leaveType: period.leaveType || "annual",
            halfMoment: period.leaveType === "half" ? period.halfMoment || "" : "",
            halfBalance: period.leaveType === "half" ? halfBalanceOf(period) : undefined,
            group: period.group || group,
          })),
        ];
        await postCalendarBatch(operations);
        await loadCalendar();
      } else {
        setPeriods((current) => [
          ...current.filter(
            (candidate) =>
              !periodsToReplace.some((replacement) => replacement.id === candidate.id),
          ),
          ...restoredWithIds,
        ].sort((a, b) => a.from.localeCompare(b.from)));
      }
      confirm(restoredPeriods.length > 1 ? "Les absences précédentes ont été rétablies." : "L’absence précédente a été rétablie.");
    } catch (error) {
      notify(
        calendarErrorMessage(
          error,
          "L’absence n’a pas pu être rétablie. Rechargez le planning puis réessayez.",
        ),
      );
    }
  }

  async function restoreLeavePeriod(
    period: LeavePeriod,
    periodsToReplace: LeavePeriod[] = [],
  ) {
    await restoreLeavePeriods([period], periodsToReplace);
  }

  async function saveSeparateLeaveDates() {
    if (!separateDates.length || !separatePeople.length) return;
    const previousPeriod = editingPeriodId
      ? periods.find((period) => period.id === editingPeriodId) || null
      : editingLegacyPeriod;
    setSavingRange(true);
    try {
      const saved: LeavePeriod[] = [];
      const demo = demoMode;
      const operations: Array<Record<string, unknown>> = [];
      const periodResultIndexes: number[] = [];
      const useFastPeriodBatch =
        !editingLegacyPeriod &&
        !editingPeriodId &&
        separatePeople.length === 1 &&
        separatePeople[0] === "leave";
      const bulkPeriods: Array<Record<string, unknown>> = [];
      for (const date of [...separateDates].sort()) {
        for (const person of separatePeople) {
          // « Divers » et « souhaité » sont des marques posées sur la journée,
          // pas des périodes enregistrées : elles s'écrivent jour par jour et
          // doivent préserver ce que porte déjà la case.
          if (person === "personal" || person === "wish") {
            if (!demo) {
              const current = entries[date];
              operations.push({
                action: "save-leaves",
                date,
                leave:
                  person === "personal" ? true : Boolean(current?.leave),
                wish: person === "wish" ? true : Boolean(current?.wish),
                expectedUpdatedAt: current?.updatedAt || "",
              });
            }
            continue;
          }
          if (!demo) {
            const periodInput = {
              action: "save-period",
              id: createClientId("period"),
              from: date,
              to: date,
              leaveType: rangeLeaveType,
              halfMoment:
                rangeLeaveType === "half" ? rangeHalfMoment : undefined,
              halfBalance:
                rangeLeaveType === "half" ? rangeHalfBalance : undefined,
              group,
            };
            if (useFastPeriodBatch) {
              const { action: _action, ...bulkPeriod } = periodInput;
              bulkPeriods.push(bulkPeriod);
            } else {
              periodResultIndexes.push(operations.length);
              operations.push(periodInput);
            }
          } else {
            saved.push({
              id: createClientId("period"),
              from: date,
              to: date,
              leaveType: rangeLeaveType,
              halfMoment: rangeLeaveType === "half" ? rangeHalfMoment : "",
              ...localHalfBalance(rangeLeaveType, rangeHalfBalance),
              group,
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
      if (!demo) {
        if (editingLegacyPeriod)
          operations.push({
            action: "clear-legacy-period",
            from: editingLegacyPeriod.from,
            to: editingLegacyPeriod.to,
          });
        else if (editingPeriodId)
          operations.push({
            action: "delete-period",
            id: editingPeriodId,
            expectedUpdatedAt:
              periods.find((period) => period.id === editingPeriodId)
                ?.updatedAt || "",
          });
        type SavedPeriodResponse = {
          period?: {
            id: string;
            from: string;
            to: string;
            leave_type?: LeaveType;
            half_moment?: HalfMoment;
            half_balance?: string;
            group?: number;
            updated_at: string;
          };
        };
        const periodResults: SavedPeriodResponse[] = [];
        if (useFastPeriodBatch) {
          const bulk = await postCalendarPeriodsVerified<
            NonNullable<SavedPeriodResponse["period"]>
          >(
            bulkPeriods as Array<
              Record<string, unknown> & { id: string; from: string; to: string }
            >,
          );
          periodResults.push(
            ...bulk.periods.map((period) => ({ period })),
          );
        } else {
          const batch = await postCalendarBatch<SavedPeriodResponse>(operations);
          periodResults.push(
            ...periodResultIndexes.map((index) => batch.results[index]),
          );
        }
        for (const result of periodResults) {
          const period = result?.period;
          if (!period) continue;
          saved.push({
            id: period.id,
            from: period.from,
            to: period.to,
            leaveType: period.leave_type || "",
            halfMoment: period.half_moment || "",
            ...halfBalanceFromApi(period),
            group: period.group,
            updatedAt: period.updated_at,
          });
        }
      } else if (editingLegacyPeriod) {
        await clearLegacyPeriod(editingLegacyPeriod);
      }
      setPeriods((current) =>
        [
          ...current.filter(
            (period) =>
              period.id !== editingPeriodId &&
              (!editingLegacyPeriod || period.id !== editingLegacyPeriod.id),
          ),
          ...saved,
        ].sort((a, b) => a.from.localeCompare(b.from)),
      );
      if (demo && (separatePeople.includes("personal") || separatePeople.includes("wish"))) {
        setEntries((current) => {
          const next = { ...current };
          for (const date of separateDates) {
            const previous = next[date] || emptyEntry();
            next[date] = {
              ...previous,
              leave: separatePeople.includes("personal") || previous.leave,
              wish: separatePeople.includes("wish") || previous.wish,
            };
          }
          return next;
        });
      }
      let refreshDelayed = false;
      if (!demo) {
        try {
          await loadCalendar();
        } catch {
          // Les périodes renvoyées par l'écriture sont déjà appliquées juste
          // au-dessus. Une relecture momentanément indisponible ne transforme
          // donc plus un enregistrement réussi en faux échec.
          refreshDelayed = true;
        }
      }
      cancelRangeSelection();
      if (previousPeriod && saved.length) {
        const replacements = [...saved];
        offerUndo("L’absence a été modifiée.", () =>
          restoreLeavePeriod(previousPeriod, replacements),
        );
      } else if (separatePeople.length === 1 && separatePeople[0] === "wish") {
        confirm(
          separateDates.length > 1
            ? `Les ${separateDates.length} congés souhaités sont ajoutés au planning.`
            : "Le congé souhaité est ajouté au planning.",
        );
      } else {
        confirm(
          refreshDelayed
            ? "Les congés sont enregistrés. La vérification distante se terminera automatiquement à la prochaine ouverture."
            : "Les congés sont enregistrés : le planning et les soldes sont à jour.",
        );
      }
    } catch (error) {
      await loadCalendar().catch(() => undefined);
      notify(
        calendarErrorMessage(
          error,
          "Les dates n’ont pas pu être synchronisées. Réessayez.",
        ),
      );
    } finally {
      setSavingRange(false);
    }
  }
  async function deleteLeavePeriod(datesToCancel?: string[]) {
    if (!deletingPeriod) return;
    const target = deletingPeriod;
    const nowIso = new Date().toISOString();
    const {
      affectedPeriods,
      affectedNormalPeriods,
      legacyCancelledDates,
      cancelledDates,
      replacements,
      operations,
    } = buildMultiPeriodDeletion(periods, target, datesToCancel, group, nowIso);
    if (!cancelledDates.length) return;
    const removedIds = new Set(affectedNormalPeriods.map((item) => item.id));
    const fullSingleTarget =
      affectedPeriods.length === 1 &&
      affectedPeriods[0].id === target.id &&
      replacements.length === 0 &&
      !target.legacy;
    setSavingRange(true);
    try {
      const batchOps: Array<Record<string, unknown>> = [
        ...operations,
        ...legacyCancelledDates.map((date) => ({
          action: "save-leaves",
          date,
          leave: false,
          wish: Boolean(entries[date]?.wish),
          expectedUpdatedAt: entries[date]?.updatedAt || "",
        })),
      ];
      if (!demoMode) {
        if (fullSingleTarget) {
          await postCalendar({ action: "delete-period", id: target.id });
        } else if (target.legacy && affectedPeriods.length === 1 && legacyCancelledDates.length === rangeKeys(target.from, target.to).length) {
          await clearLegacyPeriod(target);
        } else {
          await postCalendarBatch(batchOps);
          await loadCalendar();
        }
      }
      if (legacyCancelledDates.length) {
        setEntries((current) => {
          const next = { ...current };
          for (const key of legacyCancelledDates) {
            const entry = next[key];
            if (!entry) continue;
            const nextEntry: SharedEntry = { ...entry, leave: false };
            if (!nextEntry.noteText && !nextEntry.leave && !nextEntry.wish && !nextEntry.holidayPay)
              delete next[key];
            else next[key] = nextEntry;
          }
          return next;
        });
      }
      if (affectedNormalPeriods.length) {
        setPeriods((current) => [
          ...current.filter((period) => !removedIds.has(period.id)),
          ...replacements,
        ].sort((a, b) => a.from.localeCompare(b.from)));
      }
      setDeletingPeriod(null);
      setDeletingPeriodDate(null);
      const undoMessage = fullSingleTarget
        ? "L’absence a été supprimée."
        : cancelledDates.length === 1
          ? "La journée a été annulée."
          : `${cancelledDates.length} journées ont été annulées.`;
      offerUndo(undoMessage, () => restoreLeavePeriods(affectedPeriods, replacements));
    } catch {
      notify("La période n’a pas pu être annulée. Réessayez.");
    } finally {
      setSavingRange(false);
    }
  }

  /** Poste du jour : affiché tout de suite, fiche refermée, puis enregistré
   *  sans relire tout le calendrier. En cas d'échec, la journée revient à son
   *  état d'avant et un message l'annonce. */
  async function saveWorkPost(date: string, workPost: WorkPost | "") {
    await saveWorkPostOptimistically({
      date,
      workPost,
      entries,
      setEntries,
      closeDay: () => setDayDate(null),
      demoMode,
      post: postCalendar,
      notify: (error) => notify(calendarErrorMessage(error, "Le poste du jour n’a pas pu être enregistré. Réessayez.")),
      reload: loadCalendar,
    });
  }


  return {
    editDayLeavePeriod,
    saveDay,
    saveDayNoteText,
    saveWorkPost,
    saveNoteAcrossDates,
    saveSeparateLeaveDates,
    deleteLeavePeriod,
  };
}
