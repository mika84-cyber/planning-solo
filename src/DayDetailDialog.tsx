import { useEffect, useState, type RefObject } from "react";
import { useConfirm } from "./confirmDialog";
import { ChoicePicker } from "./ChoicePicker";
import "./dayActionGrid.css";
import { colleagueObjectPronoun } from "./colleaguePronoun";
import { isTrainingExchange } from "./workExchange";
import { grandPalaisExceptionalClosure } from "./grandPalaisClosures";
import type { SharedGrandPalaisEvent } from "./grandPalaisProgramTypes";
import type { usePlanningUiState } from "./usePlanningUiState";
import type {
  Entries,
  LeavePeriod,
  PartnerCalendarEntries,
  SharedEntry,
  WorkPost,
  WorkExchange,
} from "./appModel";
import { HOLIDAY_PAY_OPTIONS, WORK_POSTS, euros, noteDateLabel, noteLines, serializeNoteItems } from "./appModel";
import { DayLeavePeriods } from "./DayLeavePeriods";
import { minutesLabel, type OvertimeEntry, type RecoveryUse } from "./overtime";
import {
  HALF_MOMENT_OPTIONS,
  LEAVE_TYPE_OPTIONS,
  dateKey,
  dateTimeLabel,
  fromKey,
  getDayInfo,
  holidayAllowance,
  localDate,
  longDate,
  type LeaveType,
} from "./planningLogic";

const NOTE_SHORT_DATE = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const NOTE_MONTH_TITLE = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });
const MINI_WEEKDAYS: Array<[string, string]> = [["lun", "L"], ["mar", "M"], ["mer", "M"], ["jeu", "J"], ["ven", "V"], ["sam", "S"], ["dim", "D"]];

function keyedLines(items: string[]) {
  const counts = new Map<string, number>();
  return items.map((text, index) => {
    const seen = (counts.get(text) ?? 0) + 1;
    counts.set(text, seen);
    return { key: `${text}-${seen}`, text, index };
  });
}

function noteMonthCells(monthDate: Date) {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const first = localDate(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const total = localDate(year, month + 1, 0).getDate();
  const cells: Array<{ key: string; date: Date | null }> = [];
  for (let i = 0; i < offset; i += 1) cells.push({ key: `e-${i}`, date: null });
  for (let day = 1; day <= total; day += 1) {
    const date = localDate(year, month, day);
    cells.push({ key: dateKey(date), date });
  }
  return cells;
}

/** État de la fiche jour, repris tel quel du magasin de l'écran planning. */
type DayPlanningState = Pick<
  ReturnType<typeof usePlanningUiState>,
  | "dayDate"
  | "setDayDate"
  | "dayLeave"
  | "dayPersonalLeave"
  | "dayWish"
  | "dayLeaveType"
  | "setDayLeaveType"
  | "dayHalfMoment"
  | "setDayHalfMoment"
  | "dayHolidayPay"
  | "setDayHolidayPay"
  | "setLeaveRangeFrom"
  | "setLeaveRangeTo"
  | "savingDay"
  | "setDeletingPeriod"
  | "setDeletingPeriodDate"
  | "noteText"
  | "setNoteText"
  | "noteGroupId"
>;

export type DayDetailDialogProps = {
  planning: DayPlanningState;
  quickNoteMode: boolean;
  entries: Entries;
  partnerEntries: PartnerCalendarEntries;
  dayExchange: WorkExchange | null;
  /** Votre groupe : un échange de formations se lit sur votre cycle. */
  exchangeGroup?: number;
  dayStoredPeriods: LeavePeriod[];
  dayRecoveryUses: RecoveryUse[];
  dayOvertime: OvertimeEntry[];
  dayExceptionalClosure: boolean;
  dayHolidayChoiceVisible: boolean;
  /** Jour travaillé : on peut y préciser le poste (accueil, billetterie). */
  dayWorkPostVisible?: boolean;
  baseSalary: number;
  approvedGrandPalaisUpdates: SharedGrandPalaisEvent[];
  noteEditorOpen: boolean;
  setNoteEditorOpen: (open: boolean) => void;
  noteFieldRef: RefObject<HTMLTextAreaElement | null>;
  ownNoteAuthorLabel: string;
  editWorkExchange: (exchange: WorkExchange) => void;
  openRequestChooser: (origin?: "general" | "planning", initialDate?: string) => void;
  saveWishDateDirect: (date: string, desired?: boolean) => Promise<void>;
  /** Transforme le souhait de ce jour en demande de congé, nature au choix. */
  convertWishDate: (date: string) => void;
  /** Souhaits à venir : au-delà d'un, tous se transforment d'un coup. */
  pendingWishCount: number;
  convertAllWishes: () => void;
  saveDay: (overrides?: Partial<SharedEntry>) => Promise<void>;
  saveDayNoteText: (date: string, nextNoteText: string, clearGroup?: boolean) => Promise<boolean>;
  saveNoteAcrossDates: (dates: string[], text: string) => Promise<boolean>;
  saveWorkPost: (date: string, workPost: WorkPost | "") => Promise<void>;
  beginMultipleDateSelectionFromDay: () => void;
  editDayLeavePeriod: (period: LeavePeriod) => void;
  deleteRecoveryUse: (entry: RecoveryUse) => Promise<void>;
  deleteOvertimeEntry: (entry: OvertimeEntry) => Promise<void>;
  deleteAgnesNote: (date: string) => Promise<void>;
};

/** Fiche d'une journée : congés et récupérations d'un côté, notes de l'autre. */
export function DayDetailDialog({
  planning,
  quickNoteMode,
  entries,
  partnerEntries,
  dayExchange,
  exchangeGroup = 0,
  dayStoredPeriods,
  dayRecoveryUses,
  dayOvertime,
  dayExceptionalClosure,
  dayHolidayChoiceVisible,
  dayWorkPostVisible = false,
  baseSalary,
  approvedGrandPalaisUpdates,
  noteEditorOpen,
  setNoteEditorOpen,
  noteFieldRef,
  ownNoteAuthorLabel,
  editWorkExchange,
  openRequestChooser,
  saveWishDateDirect,
  convertWishDate,
  pendingWishCount,
  convertAllWishes,
  saveDay,
  saveDayNoteText,
  saveNoteAcrossDates,
  saveWorkPost,
  beginMultipleDateSelectionFromDay,
  editDayLeavePeriod,
  deleteRecoveryUse,
  deleteOvertimeEntry,
  deleteAgnesNote,
}: DayDetailDialogProps) {
  const confirmAction = useConfirm();
  const {
    dayDate,
    setDayDate,
    dayLeave,
    dayPersonalLeave,
    dayWish,
    dayLeaveType,
    setDayLeaveType,
    dayHalfMoment,
    setDayHalfMoment,
    dayHolidayPay,
    setDayHolidayPay,
    setLeaveRangeFrom,
    setLeaveRangeTo,
    savingDay,
    setDeletingPeriod,
    setDeletingPeriodDate,
    noteGroupId,
  } = planning;
  const ownDayNote = dayDate ? entries[dayDate]?.noteText || "" : "";
  const agnesDayNote = dayDate && partnerEntries[dayDate]?.noteAuthor === "agnes" ? partnerEntries[dayDate]?.noteText || "" : "";
  const ownItems = noteLines(ownDayNote);
  const agnesItems = noteLines(agnesDayNote);
  const dayNoteCount = ownItems.length + agnesItems.length;

  const [editingNoteIndex, setEditingNoteIndex] = useState<number | null>(null);
  const [draftNote, setDraftNote] = useState("");
  const [selectedNoteDates, setSelectedNoteDates] = useState<string[]>([]);
  const [noteCalendarOpen, setNoteCalendarOpen] = useState(false);
  const [noteCalendarMonth, setNoteCalendarMonth] = useState<Date>(() => localDate(new Date().getFullYear(), new Date().getMonth(), 1));

  useEffect(() => {
    if (!dayDate) return;
    setEditingNoteIndex(null);
    setDraftNote("");
    setSelectedNoteDates([dayDate]);
    setNoteCalendarOpen(false);
    const current = fromKey(dayDate);
    setNoteCalendarMonth(localDate(current.getFullYear(), current.getMonth(), 1));
  }, [dayDate]);

  if (!dayDate) return null;

  const composerOpen = quickNoteMode || noteEditorOpen;
  const effectiveDates = selectedNoteDates.length ? selectedNoteDates : [dayDate];
  const openAddComposer = () => {
    setEditingNoteIndex(null);
    setDraftNote("");
    setSelectedNoteDates([dayDate]);
    setNoteCalendarOpen(false);
    setNoteEditorOpen(true);
    requestAnimationFrame(() => noteFieldRef.current?.focus());
  };
  const openEditComposer = (index: number) => {
    setEditingNoteIndex(index);
    setDraftNote(ownItems[index] || "");
    setSelectedNoteDates([dayDate]);
    setNoteCalendarOpen(false);
    setNoteEditorOpen(true);
    requestAnimationFrame(() => {
      const field = noteFieldRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
  };
  const deleteOwnNoteItem = async (index: number) => {
    const isLastOfPeriod = ownItems.length === 1 && Boolean(noteGroupId);
    const ok = await confirmAction({
      title: isLastOfPeriod
        ? `Supprimer votre note du ${noteDateLabel(dayDate)} sur toute sa période ?`
        : "Supprimer cette note ?",
      confirmLabel: "Supprimer",
      tone: "danger",
    });
    if (!ok) return;
    const remaining = ownItems.filter((_, itemIndex) => itemIndex !== index);
    await saveDayNoteText(dayDate, serializeNoteItems(remaining), isLastOfPeriod);
    if (editingNoteIndex === index) {
      setEditingNoteIndex(null);
      setDraftNote("");
      setNoteEditorOpen(false);
    }
  };
  const toggleNoteDate = (key: string) => {
    setSelectedNoteDates((current) => {
      const base = current.length ? current : [dayDate];
      if (base.includes(key)) {
        if (base.length <= 1) return base;
        return base.filter((item) => item !== key);
      }
      return [...base, key].sort();
    });
  };
  const submitNote = async () => {
    const cleaned = draftNote.trim();
    if (editingNoteIndex !== null) {
      const nextItems = cleaned
        ? ownItems.map((item, idx) => (idx === editingNoteIndex ? cleaned : item))
        : ownItems.filter((_, idx) => idx !== editingNoteIndex);
      const ok = await saveDayNoteText(dayDate, serializeNoteItems(nextItems), nextItems.length === 0 && Boolean(noteGroupId));
      if (ok) {
        setEditingNoteIndex(null);
        setDraftNote("");
        setNoteEditorOpen(false);
      }
      return;
    }
    if (!cleaned) return;
    const ok = await saveNoteAcrossDates(effectiveDates, cleaned);
    if (!ok) return;
    setDraftNote("");
    setNoteCalendarOpen(false);
    if (quickNoteMode || effectiveDates.length > 1) {
      setDayDate(null);
    } else {
      setNoteEditorOpen(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) =>
        event.target === event.currentTarget && setDayDate(null)
      }
    >
      <section
        className="modal-card note-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="day-title"
      >
        <button
          className="modal-close"
          type="button"
          onClick={() => setDayDate(null)}
          aria-label="Fermer"
        >
          ×
        </button>
        <span className="step-label">Mon planning</span>
        <h2 id="day-title">
          {quickNoteMode ? "Ajouter une note" : longDate(fromKey(dayDate))}
        </h2>
        {quickNoteMode ? (
          <p>
            Choisissez une date unique ou une période, puis écrivez la note
            qui apparaîtra sur le planning.
          </p>
        ) : null}
            {!quickNoteMode && dayExchange ? (
              <div className="day-exchange-summary">
                <strong>{dayExchange.returnDate ? "Échange" : "Remplacement"} avec {dayExchange.partnerName} - Groupe {dayExchange.partnerGroup}</strong>
                <span>
                  {!dayExchange.returnDate
                    ? `${dayExchange.partnerName} vous remplace ce jour, sans férié rendu.`
                    : exchangeGroup && isTrainingExchange(dayExchange, exchangeGroup)
                    ? dayDate === dayExchange.agreementDate
                      ? `${dayExchange.partnerName} suit votre formation ce jour, vous travaillez à sa place ; vous suivez la sienne le ${longDate(fromKey(dayExchange.returnDate))}.`
                      : `Vous suivez la formation de ${dayExchange.partnerName} ce jour, à sa place ; ${dayExchange.partnerName} suit la vôtre le ${longDate(fromKey(dayExchange.agreementDate))}.`
                    : dayDate === dayExchange.agreementDate
                    ? `${dayExchange.partnerName} vous remplace ce jour, vous ${colleagueObjectPronoun(dayExchange.partnerName)} remplacez le ${longDate(fromKey(dayExchange.returnDate))}.`
                    : `Vous ${colleagueObjectPronoun(dayExchange.partnerName)} remplacez ce jour, ${dayExchange.partnerName} vous remplace le ${longDate(fromKey(dayExchange.agreementDate))}.`}
                </span>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => {
                    setDayDate(null);
                    editWorkExchange(dayExchange);
                  }}
                >
                  Modifier ou supprimer {dayExchange.returnDate ? "l’échange" : "le remplacement"}
                </button>
              </div>
            ) : null}
        {/* Poste du jour : en salles par défaut ; l'accueil ou la
            billetterie se cochent, et se décochent pour revenir en salle. */}
        {/* Pendant la saisie d'une note, le poste du jour s'efface. */}
        {!quickNoteMode && !noteEditorOpen && dayWorkPostVisible ? (
          <fieldset className="day-work-post" disabled={savingDay}>
            <legend>Poste du jour <small>· en salles par défaut</small></legend>
            <div>
              {WORK_POSTS.filter((post) => post.value).map((post) => {
                const current = entries[dayDate]?.workPost === post.value;
                return (
                  <button
                    key={post.letter}
                    type="button"
                    className={current ? "active" : undefined}
                    aria-pressed={current}
                    onClick={() => void saveWorkPost(dayDate, current ? "" : post.value)}
                  >
                    <b aria-hidden="true">{post.letter}</b>
                    {post.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <div className={`day-notes-editor${!composerOpen ? " day-notes-reading" : ""}`} role="group" aria-label="Notes de la journée">
          {(dayNoteCount > 0 || composerOpen) ? <div className="day-notes-section-heading"><h3>Notes du jour</h3></div> : null}
          {keyedLines(agnesItems).map(({ key, text: line, index }) => (
            <article className="dn-card ag" key={`agnes-${key}`}>
              <i className="dn-bar" aria-hidden="true" />
              <div className="dn-main">
                <strong>Agnès</strong>
                <p>{line}</p>
              </div>
              {index === 0 ? (
                <button
                  className="dn-ico del"
                  type="button"
                  aria-label={`Supprimer la note d’Agnès du ${noteDateLabel(dayDate)}`}
                  title="Supprimer la note d’Agnès"
                  onClick={() => void deleteAgnesNote(dayDate)}
                >
                  ×
                </button>
              ) : null}
            </article>
          ))}
          {keyedLines(ownItems).map(({ key, text: line, index }) => (
            <article className={`dn-card${editingNoteIndex === index && composerOpen ? " ed" : ""}`} key={`mika-${key}`}>
              <i className="dn-bar" aria-hidden="true" />
              <button
                type="button"
                className="dn-main dn-open"
                onClick={() => openEditComposer(index)}
                aria-label={`Modifier la note de ${ownNoteAuthorLabel} : ${line}`}
              >
                <strong>{ownNoteAuthorLabel}</strong>
                <p>{line}</p>
              </button>
              <div className="dn-acts">
                <button
                  className="dn-ico"
                  type="button"
                  aria-label={`Modifier la note : ${line}`}
                  title="Modifier"
                  onClick={() => openEditComposer(index)}
                >
                  ✎
                </button>
                <button
                  className="dn-ico del"
                  type="button"
                  aria-label={`Supprimer la note : ${line}`}
                  title="Supprimer"
                  disabled={savingDay}
                  onClick={() => void deleteOwnNoteItem(index)}
                >
                  ×
                </button>
              </div>
            </article>
          ))}
          {composerOpen ? (
            <section className="dn-form">
              <div className="note-field-heading">
                <label className="field-label" htmlFor="note-text">
                  <strong>{editingNoteIndex !== null ? "Modifier la note" : "Nouvelle note"}</strong>
                  <span>{ownNoteAuthorLabel}</span>
                </label>
              </div>
              {quickNoteMode ? (
                <label className="leave-type-field note-date-direct-choice">
                  <span>Date de la note</span>
                  <input
                    type="date"
                    aria-label="Date de la note"
                    value={dayDate}
                    onChange={(event) => {
                      const date = event.target.value;
                      if (!date) return;
                      setDayDate(date);
                      setLeaveRangeFrom(date);
                      setLeaveRangeTo(date);
                      setSelectedNoteDates([date]);
                    }}
                  />
                </label>
              ) : null}
              <textarea
                id="note-text"
                ref={noteFieldRef}
                value={draftNote}
                onChange={(event) => setDraftNote(event.target.value)}
                maxLength={300}
                placeholder="Ex. Dentiste à 15 h…"
              />
              {editingNoteIndex === null ? (
                <div className="dn-dates">
                  <div className="dn-head">
                    <div>
                      <strong>
                        {effectiveDates.length > 1
                          ? `${effectiveDates.length} dates choisies`
                          : `1 date · ${NOTE_SHORT_DATE.format(fromKey(effectiveDates[0]))}`}
                      </strong>
                      <span>
                        {effectiveDates.length > 1
                          ? `${noteDateLabel(effectiveDates[0])} → ${noteDateLabel(effectiveDates[effectiveDates.length - 1])}`
                          : "Ajouter d’autres jours dans cette fenêtre"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="dn-tog"
                      aria-expanded={noteCalendarOpen}
                      onClick={() => setNoteCalendarOpen((open) => !open)}
                    >
                      {noteCalendarOpen ? "Masquer" : "Choisir le ou les jours"}
                    </button>
                  </div>
                  {noteCalendarOpen ? (
                    <div className="dn-cal" role="group" aria-label="Choisir les dates de la note">
                      <div className="dn-nav">
                        <button
                          type="button"
                          aria-label="Mois précédent"
                          onClick={() => setNoteCalendarMonth((m) => localDate(m.getFullYear(), m.getMonth() - 1, 1))}
                        >
                          ‹
                        </button>
                        <strong>{NOTE_MONTH_TITLE.format(noteCalendarMonth)}</strong>
                        <button
                          type="button"
                          aria-label="Mois suivant"
                          onClick={() => setNoteCalendarMonth((m) => localDate(m.getFullYear(), m.getMonth() + 1, 1))}
                        >
                          ›
                        </button>
                      </div>
                      <div className="dn-wk" aria-hidden="true">
                        {MINI_WEEKDAYS.map(([id, label]) => <span key={id}>{label}</span>)}
                      </div>
                      <div className="dn-grid">
                        {noteMonthCells(noteCalendarMonth).map((slot) => {
                          if (!slot.date) return <span key={slot.key} aria-hidden="true" />;
                          const info = getDayInfo(slot.date, exchangeGroup || 1);
                          const chosen = effectiveDates.includes(slot.key);
                          return (
                            <button
                              key={slot.key}
                              type="button"
                              className={`dn-day ${info.kind}${chosen ? " on" : ""}`}
                              aria-pressed={chosen}
                              aria-label={longDate(slot.date)}
                              onClick={() => toggleNoteDate(slot.key)}
                            >
                              {slot.date.getDate()}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
        {composerOpen && entries[dayDate]?.noteText && entries[dayDate].noteUpdatedAt && (
          <p className="note-meta">
            Modifiée le {dateTimeLabel(entries[dayDate].noteUpdatedAt)}
          </p>
        )}
        {/* Une seule fiche : les notes du jour en haut, puis deux grandes
            tuiles — Congé et Notes. Tous les types, récupération comprise,
            se choisissent après « Congé ». */}
        {!composerOpen ? (
          <>
            <p className="day-modal-prompt">
              Que souhaitez-vous faire pour cette journée&nbsp;?
            </p>
            <div className="day-action-grid">
              <fieldset className="leave-choices leave-choices-primary" disabled={Boolean(dayExchange)} aria-label="Congé">
              <button
                    type="button"
                    className={dayLeave ? "leave active" : "leave"}
                    onClick={() => {
                      const date = dayDate;
                      setDayDate(null);
                      openRequestChooser("planning", date);
                    }}
                  >
                    <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/><path d="m8 14 2.2 2.2L16 11"/></svg></i>
                    Congé
                    <span>{dayLeave ? "Modifier" : "Choisir"}</span>
                  </button>
              </fieldset>
              <button
                type="button"
                className="day-note-tile"
                onClick={openAddComposer}
              >
                <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 4h12v16H6z"/><path d="M9 8h6M9 12h6M9 16h4"/></svg></i>
                Notes
                <span>Ajouter une note</span>
              </button>
            </div>
            {/* Seule action hors congé : marquer la journée CLOSED à la main. */}
            <button
              type="button"
              className="day-closure-link"
              onClick={() => {
                if (!dayDate) return;
                const automaticClosure = grandPalaisExceptionalClosure(
                  dayDate,
                  approvedGrandPalaisUpdates,
                );
                void saveDay({
                  closureOverride: dayExceptionalClosure
                    ? automaticClosure
                      ? "open"
                      : ""
                    : "closed",
                });
              }}
              disabled={savingDay}
            >
              Fermeture exceptionnelle&nbsp;: {dayExceptionalClosure ? "retirer CLOSED" : "ajouter CLOSED"}
            </button>
            {entries[dayDate]?.wish &&
              !dayLeave &&
              !dayStoredPeriods.length &&
              !dayRecoveryUses.length &&
              !dayPersonalLeave && (
                <div className="wish-decision">
                  <div className="wish-decision-head">
                    <span className="wish-decision-badge">
                      <i aria-hidden="true" />
                      {entries[dayDate]?.wishMoment
                        ? `Congé souhaité ${entries[dayDate]?.wishMoment === "morning" ? "le matin" : "l’après-midi"}`
                        : "Congé souhaité"}
                    </span>
                    <p>En attente de validation · hors solde</p>
                  </div>
                  <div className="wish-decision-actions">
                    <button
                      type="button"
                      className="wish-convert-one"
                      onClick={() => convertWishDate(dayDate)}
                    >
                      Transformer en congé
                    </button>
                    {pendingWishCount > 1 ? (
                      <button
                        type="button"
                        className="wish-convert-all"
                        onClick={convertAllWishes}
                      >
                        Transformer mes {pendingWishCount} souhaits
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="wish-cancel-link"
                      onClick={() => void saveWishDateDirect(dayDate, false)}
                    >
                      Annuler le souhait
                    </button>
                  </div>
                </div>
              )}
            {dayLeave &&
              (["annual", "half", "rtt", "fraction", "childcare", "exceptional", "cet", "strike"] as LeaveType[]).includes(dayLeaveType) && (
              <div className="leave-type-field">
                <span>Type de congé</span>
                <ChoicePicker
                  value={dayLeaveType}
                  options={LEAVE_TYPE_OPTIONS.filter((option) =>
                    ["annual", "half", "rtt", "fraction", "childcare", "exceptional", "cet", "strike"].includes(option.value),
                  )}
                  onChange={setDayLeaveType}
                  ariaLabel="Sélectionner le type de congé"
                  className="leave-type-picker"
                />
              </div>
            )}
            {dayLeave &&
              dayLeaveType === "half" && (
                <>
                  <div className="leave-type-field">
                    <span>Moitié de journée</span>
                    <ChoicePicker
                      value={dayHalfMoment}
                      options={HALF_MOMENT_OPTIONS}
                      onChange={setDayHalfMoment}
                      ariaLabel="Choisir le matin ou l’après-midi"
                      className="leave-type-picker"
                    />
                  </div>
                </>
              )}
            {dayHolidayChoiceVisible && (
              <div className="leave-type-field">
                <span>Férié travaillé — compensation</span>
                <ChoicePicker
                  value={dayHolidayPay}
                  options={HOLIDAY_PAY_OPTIONS}
                  onChange={setDayHolidayPay}
                  ariaLabel="Choisir la compensation du jour férié"
                  className="leave-type-picker"
                  placeholder="À décider"
                />
                <small className="holiday-pay-hint">
                  {dayHolidayPay
                    ? `${euros(holidayAllowance(baseSalary, dayHolidayPay))}${
                        dayHolidayPay === "recovery"
                          ? " et un jour de récupération"
                          : ""
                      }`
                    : baseSalary
                      ? `Prime seule ${euros(holidayAllowance(baseSalary, "prime"))}, avec récup ${euros(holidayAllowance(baseSalary, "recovery"))}.`
                      : "Renseignez votre traitement de base pour voir les montants."}
                </small>
              </div>
            )}
            {(dayLeave || dayPersonalLeave || dayWish) && (
              <div className="leave-range-box">
                <button
                  className="separate-date-button"
                  type="button"
                  onClick={beginMultipleDateSelectionFromDay}
                >
                  <strong>Choisir plusieurs dates</strong>
                  <span>
                    Sélectionnez plusieurs jours, même dans des mois
                    différents
                  </span>
                </button>
              </div>
            )}
            <DayLeavePeriods
              periods={dayStoredPeriods}
              onEdit={editDayLeavePeriod}
              onDelete={(period) => {
                setDeletingPeriodDate(dayDate);
                setDayDate(null);
                setDeletingPeriod(period);
              }}
            />
            {([
              ["Heures supp enregistrées ce jour", dayOvertime.map((entry) => [entry.id, "Heures supp", `${minutesLabel(entry.minutes)} mises en récupération`, "Effacer les heures supp", () => deleteOvertimeEntry(entry)])],
              ["Récupérations prises ce jour", dayRecoveryUses.map((entry) => [entry.id, entry.kind === "training" ? "Formation" : "Récupération", `${minutesLabel(entry.minutes)} prises sur votre solde`, "Effacer la récupération", () => deleteRecoveryUse(entry)])],
            ] as [string, [string, string, string, string, () => Promise<void>][]][]).map(([heading, rows]) => rows.length > 0 && (
              <div key={heading} className="day-stored-periods day-recovery-details">
                <strong>{heading}</strong>
                {rows.map(([id, title, detail, label, remove]) => (
                  <article key={id}>
                    <i className="recovery" />
                    <span>
                      {title}
                      <small>{detail}</small>
                    </span>
                    <div className="period-direct-actions recovery-direct-actions">
                      <button className="period-delete-button" type="button" onClick={() => void remove()}>
                        {label}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ))}
          </>
        ) : null}
        {composerOpen ? (
        <div className="modal-actions">
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              if (quickNoteMode) {
                setDayDate(null);
                return;
              }
              setEditingNoteIndex(null);
              setDraftNote("");
              setNoteCalendarOpen(false);
              setNoteEditorOpen(false);
            }}
          >
            Annuler
          </button>
          <button
            className="save-button"
            type="button"
            onClick={() => void submitNote()}
            disabled={savingDay || (editingNoteIndex === null && !draftNote.trim())}
          >
            {savingDay
              ? "Synchronisation…"
              : editingNoteIndex === null && effectiveDates.length > 1
                ? `Enregistrer sur ${effectiveDates.length} dates`
                : "Enregistrer"}
          </button>
        </div>
        ) : null}
      </section>
    </div>
  );
}
