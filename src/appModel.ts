import {
  addDays,
  dateKey,
  fromKey,
  getDayInfo,
  localDate,
  monthDays,
  type HalfBalance,
  type HalfMoment,
  type HolidayPay,
  type LeaveType,
  type SelectionType,
} from "./planningLogic";
import type { WorkQuota, WorkSchedule } from "./overtime";
import type { CetAccount } from "./cet";
import type { PayslipVerificationRecords } from "./payslipVerificationRecords";
import type { PayslipRateSamples } from "./payslipRateSamples";
import type { MealVoucherPlans } from "./mealVouchers";

export type ViewMode = "month" | "year";
export type RequestKind = "leave" | "recovery" | "other" | "strike" | "wish";
export type BalanceType = "annual" | "rtt" | "fraction";
export type AuthStatus = "loading" | "guest" | "invite" | "recovery" | "ready";

/** Moment d'un congé souhaité en demi-journée ; absent pour la journée. */
export type WishMoment = "morning" | "afternoon";

export type SharedEntry = {
  noteText: string;
  noteColor: string;
  noteUpdatedAt: string;
  noteGroupId: string;
  leave: boolean;
  wish: boolean;
  /** Souhait du matin ou de l'après-midi seulement. */
  wishMoment?: WishMoment;
  holidayPay: HolidayPay | "";
  /** Durée acquise au moment du choix, figée pour éviter tout recalcul
   * rétroactif lors d'un changement de quotité. */
  holidayRecoveryMinutes?: number;
  /** Correction locale d'une fermeture : `closed` l'ajoute, `open` masque
   *  une fermeture automatique du Grand Palais. */
  closureOverride: "closed" | "open" | "";
  /** Poste de la journée travaillée : vide pour les salles (par défaut),
   *  sinon l'accueil ou la billetterie. */
  workPost?: WorkPost | "";
  /** Un échange validé porte toujours ses deux journées. `given` correspond
   *  au jour de cycle cédé au collègue, `return` au jour rendu. */
  exchangeId?: string;
  exchangeRole?: "given" | "return";
  exchangePartner?: string;
  exchangePartnerGroup?: number;
  exchangeOtherDate?: string;
  /** Horaires de cette journée d'échange (« 09:15 »), repris sur la demande. */
  exchangeStart?: string;
  exchangeEnd?: string;
  /** Version serveur utilisée pour détecter une modification concurrente. */
  updatedAt: string;
};
export type WorkPost = "counter" | "ticketing";
/** Libellé et lettre de chaque poste ; l'expo (les salles) est le poste par défaut. */
/** `letter` marque la case du planning personnel, `code` celle de la
 *  semaine partagée des collègues. */
export const WORK_POSTS: ReadonlyArray<{ value: WorkPost | ""; label: string; letter: string; code: string }> = [
  { value: "", label: "Expo", letter: "E", code: "EX" },
  { value: "counter", label: "Accueil", letter: "A", code: "AC" },
  { value: "ticketing", label: "Billetterie", letter: "B", code: "BI" },
];
export function workPostOf(value: unknown): WorkPost | "" {
  return value === "counter" || value === "ticketing" ? value : "";
}
export type Entries = Record<string, SharedEntry>;
export type PartnerCalendarEntry = {
  noteText: string;
  noteColor: string;
  noteAuthor: "mika" | "agnes" | "";
  noteUpdatedAt: string;
  noteGroupId: string;
  agnesLeave: boolean;
};
export type PartnerCalendarEntries = Record<string, PartnerCalendarEntry>;
export type PartnerLeavePeriod = {
  id: string;
  from: string;
  to: string;
  person: "agnes" | "both";
};
export type PartnerSharingStatus = "connected" | "disabled" | "unavailable";
export type WorkExchange = {
  id: string;
  partnerName: string;
  partnerGroup: number;
  agreementDate: string;
  returnDate: string;
  /** Horaires enregistrés de chaque journée ; vides pour un échange plus
   *  ancien, le profil les propose alors. */
  agreementStart?: string;
  agreementEnd?: string;
  returnStart?: string;
  returnEnd?: string;
  updatedAt: string;
};
export type LeavePeriod = {
  id: string;
  from: string;
  to: string;
  leaveType?: LeaveType | "";
  halfMoment?: HalfMoment | "";
  /** Solde débité par une demi-journée ; absent, ce sont les congés annuels. */
  halfBalance?: HalfBalance;
  group?: number;
  updatedAt: string;
  legacy?: boolean;
};
export type PayStatus = "fonctionnaire" | "contractuel";
export type PayCalibrationRegime = "pre-culture-psc" | "culture-psc";
export type PayProfile = {
  baseSalary?: number;
  residenceAllowance?: number;
  ifse?: number;
  carenceDay?: number;
  otherFixed?: number;
  cia?: number;
  ciaMonth?: number;
  netRatioFixed?: number;
  netRatioVariable?: number;
  netRatioRegime?: PayCalibrationRegime;
  navigo?: number;
  mealVoucherDeduction?: number;
  pasRate?: number;
};
export type ManualYearAdjustments = {
  annualUsed: number;
  rttUsed: number;
  fractionUsed: number;
  sundayLeaveJanJun: number;
  sundayLeaveJulSep: number;
  sundayLeaveOctNov: number;
  sundayLeaveDec: number;
};
export type FormProfile = {
  fullName: string;
  group: string;
  signature: string;
  status?: PayStatus;
  workQuota?: WorkQuota;
  workSchedule?: WorkSchedule;
  baseSalary?: number;
  residenceAllowance?: number;
  ifse?: number;
  carenceDay?: number;
  otherFixed?: number;
  cia?: number;
  ciaMonth?: number;
  netRatioFixed?: number;
  netRatioVariable?: number;
  netRatioRegime?: PayCalibrationRegime;
  navigo?: number;
  mealVoucherDeduction?: number;
  pasRate?: number;
  sundayCarryover?: number;
  sundayCarryoverYear?: number;
  sundayCarryoverMonth?: number;
  sundayCarryoverFromYear?: number;
  sundayCarryoverFromMonth?: number;
  /** Reprise sans dates des absences antérieures à l'utilisation de l'app. */
  manualAdjustments?: Record<string, ManualYearAdjustments>;
  cetAccount?: CetAccount;
  /** Retenues maladie et grève rattachées à un autre mois de paie que celui
   *  de la règle du 10 (voir deductionPayMonth.ts). */
  deductionPayMonths?: Record<string, string>;
  /** « Tout est OK » ou anomalie signalée, bulletin par bulletin. */
  payslipVerifications?: PayslipVerificationRecords;
  /** Montants des bulletins vérifiés qui affinent les taux net avant impôt,
   *  d'une visite à l'autre (voir payslipRateSamples.ts). */
  payslipRateSamples?: PayslipRateSamples;
  /** Valeur du titre et nombre de titres par mois, année par année. */
  mealVoucherPlans?: MealVoucherPlans;
  /** Annonces d'exposition lues sur l'accueil (voir expoNoticesSeen.ts). */
  expoNoticesSeen?: string[];
};
export type SelectedDay = {
  date: string;
  type: SelectionType;
  start?: string;
  end?: string;
  /** Solde d'une demi-journée demandée, transmis tel quel au formulaire et
   *  relu à son retour. */
  halfBalance?: HalfBalance;
  /** Demi-journée sans horaires de travail renseignés : seul le moment est
   *  gardé, aucune heure n'est inventée. */
  halfMoment?: HalfMoment;
};
export type NoteListItem = {
  key: string;
  date: string;
  label: string;
  detail: string;
  kind: "leave" | "note";
  color?: string;
  author?: "mika" | "agnes";
  notes?: Array<{
    author: "mika" | "agnes";
    label: string;
  }>;
};

/** Réunit les notes de Mika et d’Agnès dans une seule carte lorsqu’elles
 * concernent le même jour. Chaque contenu reste identifié par son auteur. */
export function groupNoteItemsByDate(items: NoteListItem[]) {
  const grouped: NoteListItem[] = [];
  const byDate = new Map<string, NoteListItem>();
  for (const item of items) {
    if (item.kind !== "note" || !item.author) {
      grouped.push(item);
      continue;
    }
    const note = {
      author: item.author,
      label: item.label,
    };
    const current = byDate.get(item.date);
    if (current) {
      current.notes!.push(note);
      current.key = `notes-${item.date}`;
      continue;
    }
    const next = { ...item, notes: [note] };
    byDate.set(item.date, next);
    grouped.push(next);
  }
  return grouped;
}

/** Les lignes d'une note, débarrassées de leurs puces : chaque ligne écrite
 *  compte comme une note du jour, dans « Mes notes » comme sur l'accueil. */
export function noteLines(value: string) {
  return value
    .split("\n")
    .map((line) => line.replace(/^[–—\-•>]\s*/, "").trim())
    .filter(Boolean);
}

/** Les lignes d'une note telles qu'elles s'affichent : un tiret ou un point en
 *  tête de ligne devient un point rond. Le texte enregistré ne change pas, et
 *  les notes écrites avec un tiret gardent le leur. */
export function noteDisplayLines(value: string) {
  const occurrences = new Map<string, number>();
  return value.split("\n").map((line) => {
    const occurrence = (occurrences.get(line) ?? 0) + 1;
    occurrences.set(line, occurrence);
    const bullet = /^\s*[–—•-]\s+(.*)$/.exec(line);
    return { key: `${line}-${occurrence}`, bullet: Boolean(bullet), text: bullet ? bullet[1] : line };
  });
}

/** « Ajouter une note » : un point rond marque le début de l'ajout, une ligne
 *  vide le sépare du reste. Les lignes déjà écrites reçoivent le leur aussi :
 *  sans quoi la première se distinguerait des suivantes sans raison. */
export function appendNoteBullet(current: string) {
  const previous = current
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/^[•>]/.test(line) ? line : `• ${line.replace(/^[–—-]\s+/, "")}`))
    .join("\n\n");
  return `${previous}\n\n• `;
}

/** Recompose le champ texte enregistré à partir de notes distinctes. */
export function serializeNoteItems(items: string[]) {
  const clean = items
    .map((line) => line.replace(/^[–—\-•>]\s*/, "").trim())
    .filter(Boolean);
  if (!clean.length) return "";
  return clean.length === 1
    ? clean[0]
    : clean.map((line) => `• ${line}`).join("\n\n");
}

const NOTE_MONTHS = ["janv", "févr", "mars", "avr", "mai", "juin", "juil", "août", "sept", "oct", "nov", "déc"];
export function noteDateLabel(key: string) {
  const date = fromKey(key);
  return `${date.getDate()} ${NOTE_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export const HOLIDAY_PAY_OPTIONS: Array<{
  value: HolidayPay | "";
  label: string;
}> = [
  { value: "prime", label: "Prime seule" },
  { value: "recovery", label: "Prime + récup" },
];

export const PAY_STATUS_OPTIONS: Array<{
  value: PayStatus;
  label: string;
}> = [
  { value: "contractuel", label: "Contractuel" },
  { value: "fonctionnaire", label: "Fonctionnaire" },
];

const EUROS = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
});

export function euros(value: number) {
  return EUROS.format(value);
}

export function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function dayCountLabel(value: number) {
  return Number.isInteger(value)
    ? String(value)
    : value.toFixed(1).replace(".", ",");
}

export function notePeriodFor(
  entries: Entries,
  key: string,
  entry: SharedEntry,
) {
  if (!entry.noteGroupId) return { from: key, to: key };
  const groupKeys = Object.entries(entries)
    .filter(([, candidate]) => candidate.noteGroupId === entry.noteGroupId)
    .map(([date]) => date)
    .sort();
  return groupKeys.length
    ? { from: groupKeys[0], to: groupKeys.at(-1)! }
    : { from: key, to: key };
}

export function emptyEntry(): SharedEntry {
  return {
    noteText: "",
    noteColor: "#D3943D",
    noteUpdatedAt: "",
    noteGroupId: "",
    leave: false,
    wish: false,
    holidayPay: "",
    closureOverride: "",
    updatedAt: "",
  };
}

export function rangeKeys(from: string, to: string) {
  const keys: string[] = [];
  let cursor = fromKey(from);
  const last = fromKey(to);
  for (let guard = 0; cursor <= last && guard < 400; guard++) {
    keys.push(dateKey(cursor));
    cursor = addDays(cursor, 1);
  }
  return keys;
}

export type PersonalPresence = {
  status: "work" | "training" | "rest" | "absence" | "partial";
  halfMoment?: HalfMoment;
  absentMinutes?: number;
  /** Journée travaillée hors expo : accueil ou billetterie. */
  workPost?: WorkPost;
};

/** Durée effective de présence : une formation dure 6 h, ou 3 h à mi-temps. */
export function attendanceDayMinutes(date: Date, group: number, workDayMinutes = 480) {
  return getDayInfo(date, group).kind === "training"
    ? (workDayMinutes <= 225 ? 180 : 360)
    : workDayMinutes;
}

/** Durée de récupération qui libère toute la journée : celle de la
 *  quotité, ou celle des horaires habituels quand ils sont plus courts — une
 *  collègue qui travaille de 10 h à 17 h 45 et pose ces heures-là est en
 *  repos toute la journée. Une formation garde sa propre durée. */
export function fullDayRecoveryMinutes(
  date: Date,
  group: number,
  workDayMinutes = 8 * 60,
  workSchedule?: { start?: string; end?: string },
) {
  const attendance = attendanceDayMinutes(date, group, workDayMinutes);
  if (getDayInfo(date, group).kind === "training") return attendance;
  const [startHour, startMinute] = (workSchedule?.start || "").split(":").map(Number);
  const [endHour, endMinute] = (workSchedule?.end || "").split(":").map(Number);
  const span = (endHour * 60 + endMinute) - (startHour * 60 + startMinute);
  return Number.isFinite(span) && span > 0 ? Math.min(attendance, span) : attendance;
}

/** Règle commune de présence utilisée par le planning personnel, ses
 * compteurs et le partage anonymisé. Aucun motif d'absence n'en sort. */
export function personalPresenceForDate(
  date: Date,
  group: number,
  periods: LeavePeriod[],
  entries: Entries,
  recoveryUses: Array<{ date: string; minutes: number; start?: string; end?: string }> = [],
  workDayMinutes = 8 * 60,
  isExceptionallyClosed: (date: string) => boolean = () => false,
  workSchedule?: { start?: string; end?: string },
): PersonalPresence {
  const key = dateKey(date);
  const scheduled = getDayInfo(date, group).kind;
  const fullDayMinutes = fullDayRecoveryMinutes(date, group, workDayMinutes, workSchedule);
  workDayMinutes = attendanceDayMinutes(date, group, workDayMinutes);
  const entry = entries[key];
  if (isExceptionallyClosed(key)) return { status: "absence" };
  // Le poste (accueil, billetterie) accompagne une journée travaillée.
  const work: PersonalPresence = entry?.workPost ? { status: "work", workPost: entry.workPost } : { status: "work" };
  if (entry?.exchangeRole === "return") return work;
  // Formation cédée : vous travaillez à la place du collègue.
  if (entry?.exchangeRole === "given") return scheduled === "training" ? work : { status: "absence" };
  if (scheduled === "off") return { status: "rest" };
  const dayPeriods = periods.filter((item) => key >= item.from && key <= item.to);
  if (dayPeriods.some((item) => item.leaveType !== "half") || entry?.leave) return { status: "absence" };
  const dayRecovery = recoveryUses.filter((item) => item.date === key);
  const recoveredMinutes = dayRecovery.reduce((total, item) => total + item.minutes, 0);
  const halfPeriods = dayPeriods.filter((item) => item.leaveType === "half");
  const halfMoments = new Set<HalfMoment>(halfPeriods
    .map((item) => item.halfMoment)
    .filter((moment): moment is HalfMoment => moment === "morning" || moment === "afternoon"));
  const halfLeaveMinutes = halfMoments.size >= 2
    ? workDayMinutes
    : halfPeriods.length > 0
      ? workDayMinutes / 2
      : 0;
  const absentMinutes = Math.min(workDayMinutes, halfLeaveMinutes + recoveredMinutes);
  if (halfLeaveMinutes + recoveredMinutes >= fullDayMinutes) return { status: "absence" };
  if (absentMinutes > 0) {
    const recoveryMoments = new Set<HalfMoment>();
    let allRecoveryTimesAreLocated = dayRecovery.length > 0;
    for (const recovery of dayRecovery) {
      if (recovery.end && recovery.end <= "13:30") recoveryMoments.add("morning");
      else if (recovery.start && recovery.start >= "13:00") recoveryMoments.add("afternoon");
      else allRecoveryTimesAreLocated = false;
    }
    const recoveryMoment = recoveredMinutes >= workDayMinutes / 2
      && allRecoveryTimesAreLocated
      && recoveryMoments.size === 1
      ? [...recoveryMoments][0]
      : undefined;
    const halfMoment = recoveredMinutes === 0 && halfMoments.size === 1
      ? [...halfMoments][0]
      : halfLeaveMinutes === 0
        ? recoveryMoment
        : undefined;
    // La moitié travaillée garde son poste (accueil, billetterie), comme une
    // journée entière : le planning partagé la colore en conséquence.
    return { status: "partial", halfMoment, absentMinutes, ...(entry?.workPost ? { workPost: entry.workPost } : {}) };
  }
  return scheduled === "training" ? { status: "training" } : work;
}

/** La présence montrée aux collègues dans le planning partagé : quelques
 *  heures de récupération (moins d'une demi-journée) n'y apparaissent pas, la
 *  journée reste travaillée. Une demi-journée, de congé ou de récupération,
 *  reste « 1/2 » et une journée entière une absence. Même règle pour votre
 *  propre ligne (calculée ici) et pour celle que voient les collègues
 *  (calculée par le serveur). */
export function presenceShownToColleagues(
  date: Date,
  group: number,
  periods: LeavePeriod[],
  entries: Entries,
  recoveryUses: Array<{ date: string; minutes: number; start?: string; end?: string }> = [],
  workDayMinutes = 8 * 60,
  isExceptionallyClosed: (date: string) => boolean = () => false,
  workSchedule?: { start?: string; end?: string },
): PersonalPresence {
  const presence = personalPresenceForDate(date, group, periods, entries, recoveryUses, workDayMinutes, isExceptionallyClosed, workSchedule);
  if (presence.status !== "partial") return presence;
  // Un jour de formation garde la règle d'avant : quelques heures de
  // récupération s'y affichent « 1/2 ».
  if (getDayInfo(date, group).kind === "training") return presence;
  const key = dateKey(date);
  const halfLeave = periods.some((period) => period.leaveType === "half" && key >= period.from && key <= period.to);
  const recovered = recoveryUses.filter((item) => item.date === key).reduce((total, item) => total + item.minutes, 0);
  if (halfLeave || recovered >= workDayMinutes / 2) return presence;
  return personalPresenceForDate(date, group, periods, entries, [], workDayMinutes, isExceptionallyClosed, workSchedule);
}

export function workedDayCount(
  year: number,
  firstMonth: number,
  lastMonth: number,
  group: number,
  periods: LeavePeriod[],
  entries: Entries,
  recoveryUses: Array<{ date: string; minutes: number }> = [],
  workDayMinutes = 8 * 60,
  isExceptionallyClosed: (date: string) => boolean = () => false,
  exchangeRoleFor: (date: string) => "given" | "return" | "" = () => "",
) {
  let scheduled = 0;
  let onLeave = 0;
  let exceptionallyClosed = 0;
  let exchangedGiven = 0;
  let exchangedReturned = 0;
  for (let month = firstMonth; month <= lastMonth; month++)
    for (let day = 1; day <= monthDays(year, month); day++) {
      const date = localDate(year, month, day);
      const key = dateKey(date);
      const kind = getDayInfo(date, group).kind;
      const closureScheduled = isExceptionallyClosed(key);
      const presence = personalPresenceForDate(
        date, group, periods, entries, recoveryUses, workDayMinutes,
        isExceptionallyClosed,
      );
      if (kind !== "work" && kind !== "training") {
        if (!closureScheduled && exchangeRoleFor(key) === "return") exchangedReturned++;
        continue;
      }
      scheduled++;
      if (closureScheduled) {
        exceptionallyClosed++;
        continue;
      }
      if (exchangeRoleFor(key) === "given" && kind !== "training") {
        exchangedGiven++;
        continue;
      }
      if (presence.status === "absence") onLeave += 1;
      else if (presence.status === "partial")
        onLeave += Math.min(1, (presence.absentMinutes || attendanceDayMinutes(date, group, workDayMinutes) / 2) / attendanceDayMinutes(date, group, workDayMinutes));
    }
  return {
    scheduled,
    onLeave,
    exceptionallyClosed,
    exchangedGiven,
    exchangedReturned,
    worked: scheduled - onLeave - exceptionallyClosed - exchangedGiven + exchangedReturned,
  };
}

/** Journées de travail encore prévues entre deux dates incluses. Toutes les
 * absences enregistrées conservent leur nature, mais produisent ici le même
 * effet : elles retirent la journée (ou la fraction de journée) du travail
 * restant. */
export function workedDayCountBetween(
  firstDate: Date,
  lastDate: Date,
  group: number,
  periods: LeavePeriod[],
  entries: Entries,
  recoveryUses: Array<{ date: string; minutes: number }> = [],
  workDayMinutes = 8 * 60,
  isExceptionallyClosed: (date: string) => boolean = () => false,
  exchangeRoleFor: (date: string) => "given" | "return" | "" = () => "",
) {
  let scheduled = 0;
  let onLeave = 0;
  let exceptionallyClosed = 0;
  let exchangedGiven = 0;
  let exchangedReturned = 0;
  let date = localDate(firstDate.getFullYear(), firstDate.getMonth(), firstDate.getDate());
  const last = localDate(lastDate.getFullYear(), lastDate.getMonth(), lastDate.getDate());
  for (let guard = 0; date <= last && guard < 400; guard++, date = addDays(date, 1)) {
    const key = dateKey(date);
    const kind = getDayInfo(date, group).kind;
    const closureScheduled = isExceptionallyClosed(key);
    const presence = personalPresenceForDate(
      date, group, periods, entries, recoveryUses, workDayMinutes,
      isExceptionallyClosed,
    );
    if (kind !== "work" && kind !== "training") {
      if (!closureScheduled && exchangeRoleFor(key) === "return") exchangedReturned++;
      continue;
    }
    scheduled++;
    if (closureScheduled) {
      exceptionallyClosed++;
      continue;
    }
    if (exchangeRoleFor(key) === "given" && kind !== "training") {
      exchangedGiven++;
      continue;
    }
    if (presence.status === "absence") onLeave += 1;
    else if (presence.status === "partial")
      onLeave += Math.min(1, (presence.absentMinutes || attendanceDayMinutes(date, group, workDayMinutes) / 2) / attendanceDayMinutes(date, group, workDayMinutes));
  }
  return {
    scheduled,
    onLeave,
    exceptionallyClosed,
    exchangedGiven,
    exchangedReturned,
    worked: scheduled - onLeave - exceptionallyClosed - exchangedGiven + exchangedReturned,
  };
}
