import type { SchoolVacation, SchoolZone } from "./planningLogic";
import { SCHOOL_ZONE_OPTIONS, dateKey, fromKey, schoolVacationsForZone } from "./planningLogic";
import schoolVacationStyles from "./schoolVacations.css?inline";

if (typeof document !== "undefined" && !document.getElementById("school-vacation-styles")) {
  const style = document.createElement("style");
  style.id = "school-vacation-styles";
  style.textContent = schoolVacationStyles;
  document.head.append(style);
}

export function SchoolVacationSettings({
  visible,
  zone,
  onVisibleChange,
  onZoneChange,
  today = new Date(),
}: {
  visible: boolean;
  zone: SchoolZone;
  onVisibleChange: (visible: boolean) => void;
  onZoneChange: (zone: SchoolZone) => void;
  /** Le jour de référence de la prochaine période ; les tests le fixent. */
  today?: Date;
}) {
  /* Ligne épurée sans encadré : titre et prochaine période à gauche,
     sélecteur direct A / B / C et interrupteur à droite. */
  const next = nextSchoolVacation(zone, today);
  return (
    <section id="school-vacation-settings" className="school-vacation-settings" aria-label="Vacances scolaires">
      <div className="school-vacation-row">
        <div className="school-vacation-copy">
          <strong>Vacances scolaires</strong>
          {next ? (
            <small className="school-vacation-next">
              {next.ongoing ? "En cours" : "Prochaines"} : {vacationShortName(next.name)} · {shortDate(next.from)} – {shortDate(next.to)}
            </small>
          ) : null}
        </div>
        <div className="school-vacation-controls">
          <SchoolZonePicker zone={zone} onPick={onZoneChange} />
          <button
            className={`school-vacation-switch${visible ? " active" : ""}`}
            type="button"
            role="switch"
            aria-checked={visible}
            aria-label="Vacances scolaires affichées dans le planning"
            onClick={() => onVisibleChange(!visible)}
          >
            <span aria-hidden="true"><i /></span>
          </button>
        </div>
      </div>
    </section>
  );
}

/** Sélecteur direct A / B / C, la zone affichée mise en avant. */
export function SchoolZonePicker({ zone, onPick }: { zone: SchoolZone; onPick: (zone: SchoolZone) => void }) {
  return (
    <div className="school-zone-picker" role="group" aria-label="Zone scolaire affichée">
      {SCHOOL_ZONE_OPTIONS.map((option) => (
        <button
          type="button"
          key={option.value}
          className={zone === option.value ? "active" : ""}
          aria-label={option.label}
          aria-pressed={zone === option.value}
          onClick={() => onPick(option.value)}
        >
          {option.value}
        </button>
      ))}
    </div>
  );
}

const shortDate = (key: string) =>
  fromKey(key).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

/** La période de la zone en cours ce jour-là, sinon la prochaine ; rien
 *  passé la dernière période connue. */
export function nextSchoolVacation(zone: SchoolZone, today: Date) {
  const key = dateKey(today);
  const vacation = schoolVacationsForZone(zone).find(({ to }) => to >= key);
  return vacation ? { ...vacation, ongoing: vacation.from <= key } : null;
}

/** « Vacances de Noël » → « Noël », « Vacances d’été » → « été », « Vacances
 *  de la Toussaint » → « la Toussaint » : le mot « vacances » est déjà sur la
 *  ligne. */
export function vacationShortName(name: string) {
  return name.replace(/^Vacances (de |d’)/, "");
}

export function SchoolVacationMonthSummary({
  zone,
  vacations,
}: {
  zone: SchoolZone;
  vacations: SchoolVacation[];
}) {
  return (
    <aside className={`school-vacation-month-summary${vacations.length ? "" : " empty"}`}>
      <span className="school-vacation-swatch" aria-hidden="true" />
      <div>
        <strong>Vacances scolaires · Zone {zone}</strong>
        {vacations.length ? vacations.map((vacation) => (
          <small key={`${vacation.from}-${vacation.name}`}>
            {vacation.name} · {shortDate(vacation.from)} – {shortDate(vacation.to)}
          </small>
        )) : <small>Aucune période pendant ce mois.</small>}
      </div>
    </aside>
  );
}
