import { emptyLeaveHours, type LeaveHoursByMoment, type LeaveMoment } from "./planningLogic";
import { useState } from "react";
import type { LeavePeriod, RequestKind, SelectedDay } from "./appModel";
import type {
  HalfBalance,
  HalfMoment,
  HolidayPay,
  LeaveType,
  MultiDatePerson,
  SelectionType,
} from "./planningLogic";

/** État des fiches jour et des sélections de congés/récupérations. */
export function usePlanningUiState() {
  const [dayDate, setDayDate] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  const [noteColor, setNoteColor] = useState("#D3943D");
  const [noteGroupId, setNoteGroupId] = useState("");
  const [dayLeave, setDayLeave] = useState(false);
  const [dayPersonalLeave, setDayPersonalLeave] = useState(false);
  const [dayWish, setDayWish] = useState(false);
  const [dayLeaveType, setDayLeaveType] = useState<LeaveType>("annual");
  const [dayHalfMoment, setDayHalfMoment] = useState<HalfMoment>("morning");
  const [dayHalfBalance, setDayHalfBalance] = useState<HalfBalance>("annual");
  const [dayHolidayPay, setDayHolidayPay] = useState<HolidayPay | "">("");
  const [leaveRangeEnabled, setLeaveRangeEnabled] = useState(false);
  const [leaveRangeFrom, setLeaveRangeFrom] = useState("");
  const [leaveRangeTo, setLeaveRangeTo] = useState("");
  const [savingDay, setSavingDay] = useState(false);
  const [rangeLeaveType, setRangeLeaveType] = useState<LeaveType>("annual");
  const [rangeHalfMoment, setRangeHalfMoment] = useState<HalfMoment>("morning");
  const [rangeHalfBalance, setRangeHalfBalance] = useState<HalfBalance>("annual");
  const [rangeSelecting, setRangeSelecting] = useState(false);
  const [separateDates, setSeparateDates] = useState<string[]>([]);
  const [separatePeople, setSeparatePeople] = useState<MultiDatePerson[]>([]);
  const [editingPeriodId, setEditingPeriodId] = useState<string | null>(null);
  const [deletingPeriod, setDeletingPeriod] = useState<LeavePeriod | null>(null);
  const [deletingPeriodDate, setDeletingPeriodDate] = useState<string | null>(null);
  const [savingRange, setSavingRange] = useState(false);
  const [requestChooser, setRequestChooser] = useState(false);
  const [requestChooserDate, setRequestChooserDate] = useState<string | null>(null);
  const [requestSeedDate, setRequestSeedDate] = useState<string | null>(null);
  /** ASA ou Divers posé depuis une case : enregistré dès la durée validée. */
  const [directDurationSave, setDirectDurationSave] = useState(false);
  const [requestKind, setRequestKind] = useState<RequestKind | null>(null);
  const [sickRequest, setSickRequest] = useState(false);
  const [savingRequest, setSavingRequest] = useState(false);
  const [activeType, setActiveType] = useState<SelectionType>("annual");
  /** Année de solde anticipée (année suivante) lorsqu'un CA est pris avec tous les compteurs à zéro. */
  const [advanceBalanceYear, setAdvanceBalanceYear] = useState<number | null>(null);
  // CA, RTT, fractionnement : journée entière, matin ou après-midi, pour les
  // dates touchées ensuite.
  const [leaveMoment, setLeaveMoment] = useState<LeaveMoment>("full");
  // Les heures posées le matin et l'après-midi, chacun les siennes.
  const [leaveHours, setLeaveHours] = useState<LeaveHoursByMoment>(emptyLeaveHours);
  const [selections, setSelections] = useState<Record<string, SelectedDay>>({});
  const [timeDate, setTimeDate] = useState<string | null>(null);
  const [timeStart, setTimeStart] = useState("09:15");
  // Gardé d'une date à l'autre : plusieurs demi-journées de RTT se posent
  // sans le rechoisir à chaque fois.
  const [timeHalfBalance, setTimeHalfBalance] = useState<HalfBalance>("annual");
  const [timeEnd, setTimeEnd] = useState("13:00");
  const [warningDate, setWarningDate] = useState<string | null>(null);

  return {
    dayDate, setDayDate, noteText, setNoteText, noteColor, setNoteColor,
    noteGroupId, setNoteGroupId,
    dayLeave, setDayLeave, dayPersonalLeave, setDayPersonalLeave, dayWish, setDayWish,
    dayLeaveType, setDayLeaveType, dayHalfMoment, setDayHalfMoment, dayHalfBalance, setDayHalfBalance,
    dayHolidayPay, setDayHolidayPay, leaveRangeEnabled, setLeaveRangeEnabled,
    leaveRangeFrom, setLeaveRangeFrom, leaveRangeTo, setLeaveRangeTo, savingDay, setSavingDay,
    rangeLeaveType, setRangeLeaveType, rangeHalfMoment, setRangeHalfMoment, rangeHalfBalance, setRangeHalfBalance,
    rangeSelecting, setRangeSelecting, separateDates, setSeparateDates,
    separatePeople, setSeparatePeople, editingPeriodId, setEditingPeriodId,
    deletingPeriod, setDeletingPeriod, deletingPeriodDate, setDeletingPeriodDate,
    savingRange, setSavingRange, requestChooser, setRequestChooser,
    requestChooserDate, setRequestChooserDate, requestSeedDate, setRequestSeedDate, directDurationSave, setDirectDurationSave,
    requestKind, setRequestKind, sickRequest, setSickRequest, savingRequest, setSavingRequest,
    activeType, setActiveType, advanceBalanceYear, setAdvanceBalanceYear, leaveMoment, setLeaveMoment, leaveHours, setLeaveHours, selections, setSelections,
    timeDate, setTimeDate,
    timeStart, setTimeStart, timeEnd, setTimeEnd, timeHalfBalance, setTimeHalfBalance, warningDate, setWarningDate,
  };
}
