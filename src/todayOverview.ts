import { visibleAbsencePeriod } from "./absenceReplacement";
import { workExchangeForDate } from "./workExchange";
import { minutesLabel, type RecoveryUse } from "./overtime";
import type { Entries, LeavePeriod, SelectedDay } from "./appModel";
import { WORK_POSTS, fullDayRecoveryMinutes, personalPresenceForDate, workPostOf } from "./appModel";
import {
  DAY_LABELS,
  GROUP_OPTIONS,
  coWorkingGroupsForDate,
  dateKey,
  fromKey,
  getDayInfo,
  halfBalanceOf,
  leaveTypeLabel,
  nextAttendanceDay,
  selectionRemovesAttendance,
} from "./planningLogic";

/** Ton visuel de la colonne « Aujourd’hui » selon le type d'absence (assorti au calendrier). */
function leaveToneFor(period: LeavePeriod) {
  const kind = period.leaveType === "half" ? halfBalanceOf(period) : period.leaveType || "annual";
  if (kind === "recovery") return "recovery";
  if (kind === "annual" || kind === "rtt" || kind === "fraction" || kind === "sick" || kind === "childcare" || kind === "exceptional" || kind === "strike" || kind === "other") {
    return `leave-${kind}`;
  }
  return "leave";
}

/** Accueil ou Billetterie quand un poste est choisi ; rien en salles. */
function workPostLabel(entries: Entries, key: string) {
  const post = workPostOf(entries[key]?.workPost);
  return post ? WORK_POSTS.find((item) => item.value === post)?.label ?? "" : "";
}

export type TodayOverviewInput = {
  today: Date;
  group: number;
  periods: LeavePeriod[];
  entries: Entries;
  recoveryUses: RecoveryUse[];
  selections: Record<string, SelectedDay>;
  /** Durée d'une journée de travail selon la quotité, en minutes. */
  workDayMinutes: number;
  isExceptionallyClosed: (key: string) => boolean;
  /** Horaires habituels : une récupération qui les couvre libère la journée. */
  workSchedule?: { start?: string; end?: string };
};

/** Ce que dit la carte d'accueil : la journée en cours et la prochaine
 *  journée travaillée, échanges, récupérations et fermetures compris. */
export function computeTodayOverview({
  today,
  group,
  periods,
  entries,
  recoveryUses,
  selections,
  workDayMinutes,
  isExceptionallyClosed,
  workSchedule,
}: TodayOverviewInput) {
  const key = dateKey(today);
  const info = getDayInfo(today, group);
  const groupsLabel = (groups: number[]) =>
    groups.length === 1
      ? `Avec le groupe ${groups[0]}`
      : groups.length > 1
        ? `Avec les groupes ${groups.join(" et ")}`
        : "Sans autre groupe programmé";
  const coWorkingLabel = groupsLabel(coWorkingGroupsForDate(today, group));
  const period = visibleAbsencePeriod(periods, key);
  const entry = entries[key];
  const todayExchange = workExchangeForDate(entries, key);
  const todayRecoveryMinutes = recoveryUses
    .filter((item) => item.date === key)
    .reduce((total, item) => total + item.minutes, 0);
  const todayExceptionalClosure = isExceptionallyClosed(key);
  // Un jour à l'accueil ou en billetterie se lit ainsi, « Travail » en salles.
  const todayPost = workPostLabel(entries, key);
  const scheduledStatus =
    info.kind === "work"
      ? todayPost || DAY_LABELS[info.kind]
      : DAY_LABELS[info.kind];
  let status = scheduledStatus;
  let tone: string = info.kind;
  if (todayExceptionalClosure && info.kind === "work") {
    status = "Fermeture exceptionnelle";
    tone = "off";
  } else if (todayExchange) {
    // Le prénom seul : la ligne tient sur une seule ligne.
    const partnerFirstName = todayExchange.partnerName.trim().split(/\s+/)[0] || todayExchange.partnerName;
    // Échange de formations : chacun suit la formation de l'autre.
    const trainingSwap = getDayInfo(fromKey(todayExchange.agreementDate), group).kind === "training";
    status = trainingSwap
      ? entry?.exchangeRole === "given"
        ? `${todayPost || "Travail"} · ${partnerFirstName} suit votre formation`
        : `Formation · à la place de ${partnerFirstName}`
      : entry?.exchangeRole === "given"
      ? `Repos · remplacé par ${partnerFirstName}`
      : `${todayPost || "Travail"} · remplacement de ${partnerFirstName}`;
    tone = "exchange";
  } else if (todayRecoveryMinutes) {
    status =
      todayRecoveryMinutes >= fullDayRecoveryMinutes(today, group, workDayMinutes, workSchedule)
        ? `Récupération · ${minutesLabel(todayRecoveryMinutes)}`
        : `${scheduledStatus} + récup. ${minutesLabel(todayRecoveryMinutes)}`;
    tone = "recovery";
  } else if (period && info.kind !== "off") {
    status =
      period.leaveType === "half"
        ? (period.halfMoment === "afternoon" ? "1/2 journée après-midi" : "1/2 journée matin")
      : period.leaveType === "other"
        ? "Divers"
        : period.leaveType === "strike"
          ? "Grève"
        : leaveTypeLabel(period.leaveType || "annual");
    tone = leaveToneFor(period);
  } else if (entry?.leave) {
    status = "Divers";
    tone = "leave-other";
  } else if (info.holiday) {
    status = `${scheduledStatus} · ${info.holiday}`;
  }

  const isUnavailable = (candidateKey: string) => {
    if (isExceptionallyClosed(candidateKey)) {
      return true;
    }
    return (entries[candidateKey]?.exchangeRole === "given" && getDayInfo(fromKey(candidateKey), group).kind !== "training") ||
      Boolean(entries[candidateKey]?.leave) ||
      Boolean(
        selections[candidateKey] &&
        selections[candidateKey].type !== "half" &&
        selectionRemovesAttendance(selections[candidateKey].type),
      ) ||
      periods.some(
        (item) =>
          item.leaveType !== "half" &&
          candidateKey >= item.from &&
          candidateKey <= item.to,
      ) ||
      personalPresenceForDate(new Date(`${candidateKey}T12:00:00`), group, periods, entries, recoveryUses, workDayMinutes, undefined, workSchedule).status === "absence";
  };
  const isExtraAttendance = (candidateKey: string) => entries[candidateKey]?.exchangeRole === "return";
  const nextWork = nextAttendanceDay(today, group, isUnavailable, 366, isExtraAttendance);
  // Le prochain férié réellement travaillé, même s'il tombe l'année suivante :
  // un férié du cycle que l'on n'a ni posé ni cédé, ou repris par échange.
  let nextWorkedHoliday: { date: Date; name: string } | null = null;
  for (let offset = 1; offset <= 400 && !nextWorkedHoliday; offset++) {
    const candidate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12);
    const candidateInfo = getDayInfo(candidate, group);
    const candidateKey = dateKey(candidate);
    if (
      candidateInfo.holiday &&
      (isExtraAttendance(candidateKey) || candidateInfo.kind === "work") &&
      !isUnavailable(candidateKey)
    )
      nextWorkedHoliday = { date: candidate, name: candidateInfo.holiday };
  }
  const nextWorkKind = nextWork ? getDayInfo(nextWork, group).kind : null;
  const nextWorkExceptionalClosure = nextWork
    ? isExceptionallyClosed(dateKey(nextWork))
    : undefined;
  const nextWorkExchange = nextWork
    ? workExchangeForDate(entries, dateKey(nextWork))
    : null;
  const nextWorkHalfLeave = nextWork
    ? periods.find((item) =>
        item.leaveType === "half" &&
        dateKey(nextWork) >= item.from &&
        dateKey(nextWork) <= item.to,
      )
    : null;
  const nextWorkHalfLeaveLabel = nextWorkHalfLeave
    ? (nextWorkHalfLeave.halfMoment === "afternoon" ? "1/2 journée après-midi" : "1/2 journée matin")
    : "";
  const nextWorkPostLabel = nextWork && !nextWorkExceptionalClosure
    ? workPostLabel(entries, dateKey(nextWork))
    : "";
  const nextWorkGroups = nextWork
    ? coWorkingGroupsForDate(nextWork, group)
    : [];
  const nextWorkGroupLabel = nextWorkExchange
    ? entries[dateKey(nextWork!)]?.exchangeRole === "return"
      ? `Remplacement de ${nextWorkExchange.partnerName}`
      : `Remplacé par ${nextWorkExchange.partnerName}`
    : nextWorkExceptionalClosure
    ? "Journée normalement prévue au cycle"
    : nextWorkGroups.length === 1
    ? `Avec le groupe ${nextWorkGroups[0]}`
    : nextWorkGroups.length > 1
      ? `Avec les groupes ${nextWorkGroups.join(" et ")}`
      : nextWorkKind === "work"
        ? "Sans autre groupe programmé"
        : "";
  const isTodayOther =
    period?.leaveType === "other" || Boolean(entry?.leave);
  // Un jour d'échange où l'on travaille à la place d'un collègue, on précise
  // aussi avec qui : les groupes présents ce jour-là.
  const exchangeWorkLabel =
    todayExchange && entry?.exchangeRole === "return" && !todayExceptionalClosure
      ? groupsLabel(
        GROUP_OPTIONS.map((option) => option.value).filter(
          (candidate) => candidate !== group && getDayInfo(today, candidate).kind === "work",
        ),
      )
      : "";

  return {
    status: isTodayOther ? "Je ne travaille pas" : status,
    tone,
    todayGroupLabel:
      exchangeWorkLabel ||
      (isTodayOther
        ? "Divers"
        : info.kind === "work" &&
      !todayExceptionalClosure &&
      !todayExchange &&
      (!period || period.leaveType === "half") &&
      !entry?.leave &&
      todayRecoveryMinutes < fullDayRecoveryMinutes(today, group, workDayMinutes, workSchedule)
        ? coWorkingLabel
        : ""),
    nextWork,
    nextWorkKind,
    nextWorkExceptionalClosure: Boolean(nextWorkExceptionalClosure),
    nextWorkGroupLabel,
    nextWorkHalfLeaveLabel,
    nextWorkPostLabel,
    nextWorkedHoliday,
  };
}
