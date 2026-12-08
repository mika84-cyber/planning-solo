import { CalendarCleanupPanel } from "./CalendarCleanup";
import { SchoolVacationSettings } from "./SchoolVacationUi";
import { dayCountLabel } from "./appModel";
import {
  type SchoolZone,
  leaveTypeLabel,
  multiDatePersonLabel,
  s,
  type LeaveType,
  type MultiDatePerson,
} from "./planningLogic";


type WorkedDaySummary = {
  worked: number;
  scheduled: number;
  onLeave: number;
  exceptionallyClosed: number;
  exchangedGiven: number;
  exchangedReturned: number;
};

/** Le mois affiché, ce qu'il reste d'ici au 31 décembre, et l'année de ce
 *  reste (celle d'aujourd'hui, quel que soit le mois affiché). */
type WorkedDaysData = {
  month: WorkedDaySummary;
  remaining: WorkedDaySummary;
  /** L'année affichée dans le calendrier, et sa place par rapport à
   *  aujourd'hui : le reste de l'année en cours, une année entière sinon. */
  year: number;
  tense?: "now" | "future" | "past";
};

type PlanningCommandCenterProps = {
  isHome: boolean;
  workedDays: WorkedDaysData;
  showSchoolVacations: boolean;
  schoolZone: SchoolZone;
  onShowSchoolVacationsChange: (visible: boolean) => void;
  onSchoolZoneChange: (zone: SchoolZone) => void;
  rangeSelecting: boolean;
  separatePeople: MultiDatePerson[];
  rangeLeaveType: LeaveType;
  separateDates: string[];
  savingRange: boolean;
  onCancelRange: () => void;
  onSaveRange: () => void;
  calendarDeleteMode: boolean;
  calendarDeleteDates: string[];
  deletingMultipleDates: boolean;
  onCancelCleanup: () => void;
  onDeleteAbsences: () => void;
  onDeleteNotes: () => void;
  onExportPdf?: () => void;
  exportingPdf?: boolean;
};

export function PlanningCommandCenter({
  isHome,
  workedDays,
  showSchoolVacations,
  schoolZone,
  onShowSchoolVacationsChange,
  onSchoolZoneChange,
  rangeSelecting,
  separatePeople,
  rangeLeaveType,
  separateDates,
  savingRange,
  onCancelRange,
  onSaveRange,
  calendarDeleteMode,
  calendarDeleteDates,
  deletingMultipleDates,
  onCancelCleanup,
  onDeleteAbsences,
  onDeleteNotes,
  onExportPdf,
  exportingPdf = false,
}: PlanningCommandCenterProps) {
  const reglagesDuPlanning = (
    <>
          {/* Le mois, l'année et le retour à aujourd'hui se changent en tête
              du calendrier (MonthNavigation) : la barre de période qui les
              doublait ici a disparu le 9 novembre 2026. */}
          <section className="controls" aria-label="Repères du mois">
            {/* Trois chiffres à même la carte : les jours travaillés du mois
                affiché, ses jours d'absence (toutes les absences posées :
                congés de tous types, Divers, grève, maladie, récupérations,
                demi-journées comprises ; c'est `onLeave`, tiré de
                personalPresenceForDate), puis les jours de travail restants
                dans l'année affichée (depuis le 11 novembre 2026 : l'année
                entière pour une autre que l'année en cours, « travaillés »
                pour une année passée). Jusqu'au 9 novembre 2026, ce dernier
                compte vivait dans un volet déplié sous une pilule. */}
            <ul className="worked-days">
              <li className="worked-days-month">
                <span className="worked-days-kicker">Ce mois</span>
                <b>{dayCountLabel(workedDays.month.worked)}</b>
                <small>travaillé{s(workedDays.month.worked)}</small>
              </li>
              <li className="worked-days-leave">
                <span className="worked-days-kicker">Absence{s(workedDays.month.onLeave)}</span>
                <b>{dayCountLabel(workedDays.month.onLeave)}</b>
                <small>ce mois</small>
              </li>
              <li className="worked-days-year">
                <span className="worked-days-kicker">{workedDays.year}</span>
                <b>{dayCountLabel(workedDays.remaining.worked)}</b>
                <small>{workedDays.tense === "past"
                  ? `travaillé${s(workedDays.remaining.worked)}`
                  : workedDays.tense === "future"
                    ? "de travail"
                    : `restant${s(workedDays.remaining.worked)}`}</small>
              </li>
            </ul>
          </section>
        {/* Réglage d'affichage du planning : il vit ici faute d'une rubrique
            de réglages où le loger. */}
        <SchoolVacationSettings
          visible={showSchoolVacations}
          zone={schoolZone}
          onVisibleChange={onShowSchoolVacationsChange}
          onZoneChange={onSchoolZoneChange}
        />
    </>
  );
  return (
    <section className="planning-command-section" aria-label="Commandes du planning">
      {isHome ? (
        <section className="home-planning-heading" aria-labelledby="home-planning-title">
          <div className="home-content-heading">
            <div>
              <span className="step-label">Calendrier</span>
              <h2 id="home-planning-title">Mon planning</h2>
            </div>
            {/* Une flèche (dessinée en CSS) dit que le bouton ouvre un choix. */}
            {onExportPdf ? <button type="button" className="soft-detail-button planning-export-pdf" aria-haspopup="dialog" disabled={exportingPdf} onClick={onExportPdf}>{exportingPdf ? "Création…" : "Choisir un planning"}</button> : null}
          </div>
        </section>
      ) : null}

      {/* Les trois chiffres du mois et les vacances scolaires sont posés à
          même la page, sans volet à déplier. */}
      <div className="planning-settings-body">{reglagesDuPlanning}</div>

      {rangeSelecting ? (
        <section className="range-selection-panel leave" id="range-selection-panel">
          <div>
            <span className="step-label">
              Choix des dates · {separatePeople.map(multiDatePersonLabel).join(" et ")}
              {separatePeople.includes("leave") && ` · ${leaveTypeLabel(rangeLeaveType)}`}
            </span>
            <h2>
              {`${separateDates.length} ${separateDates.length > 1 ? "dates sélectionnées" : "date sélectionnée"}`}
            </h2>
            <p>
              Changez de mois si nécessaire et touchez chaque date pour l’ajouter ou la retirer.
            </p>
          </div>
          <div className="range-selection-actions">
            <button className="secondary-button" type="button" onClick={onCancelRange}>Annuler</button>
            <button
              className="save-button"
              type="button"
              onClick={onSaveRange}
              disabled={!separateDates.length || savingRange}
            >
              {savingRange ? "Synchronisation…" : "Enregistrer toutes les dates"}
            </button>
          </div>
        </section>
      ) : null}

      {calendarDeleteMode ? (
        <CalendarCleanupPanel
          selectedCount={calendarDeleteDates.length}
          busy={deletingMultipleDates}
          onCancel={onCancelCleanup}
          onDeleteAbsences={onDeleteAbsences}
          onDeleteNotes={onDeleteNotes}
        />
      ) : null}

    </section>
  );
}
