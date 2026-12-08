import { useEffect, useMemo, useState, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { noteLines, type NoteListItem } from "./appModel";
import { ChoicePicker } from "./ChoicePicker";
import { openGalleriesToday, shortGalleryEndLabel } from "./grandPalaisOpenToday";
import type { SharedGrandPalaisEvent } from "./grandPalaisProgramTypes";
import { NotesPanelContent } from "./PlanningView";
import "./sharedNotes.css";
import "./homeOverview.css";
import {
  compactWeekdayDate,
  nextWorkDayLabel,
  longDate,
} from "./planningLogic";

export type TodayDashboardData = {
  tone: string;
  status: string;
  todayGroupLabel?: string;
  nextWork: Date | null;
  nextWorkExceptionalClosure?: boolean;
  nextWorkKind?: string | null;
  nextWorkGroupLabel?: string;
  nextWorkHalfLeaveLabel?: string;
  /** Accueil ou Billetterie, quand un poste est choisi ce jour-là. */
  nextWorkPostLabel?: string;
  /** Prochain férié travaillé, même l'année suivante. */
  nextWorkedHoliday?: { date: Date; name: string } | null;
};

/** « Ven 25/12 », et l'année quand le férié tombe l'année suivante. */
export function holidayDateLabel(date: Date, now: Date) {
  const label = compactWeekdayDate(date);
  return date.getFullYear() === now.getFullYear() ? label : `${label}/${date.getFullYear()}`;
}

/** « 25/12 », ou « 16/05/27 » sans nom du jour quand le férié est l'année suivante. */
function shortHolidayDate(date: Date, now: Date) {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return date.getFullYear() === now.getFullYear()
    ? `${dd}/${mm}`
    : `${dd}/${mm}/${String(date.getFullYear()).slice(-2)}`;
}

/** « Aujourd’hui », « Demain » ou « Jeu 15/10 ». */
function extraWorkDate(key: string, now: Date) {
  const date = new Date(`${key}T12:00:00`);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  if (days === 0) return "Aujourd’hui";
  return days === 1 ? "Demain" : holidayDateLabel(date, now);
}

/** « 19 h – 23 h », « 18 h 30 – 21 h ». */
function extraWorkHours(item: { start: string; end: string }) {
  const clock = (value: string) => value.replace(/^0(?=\d)/, "").replace(":00", " h").replace(":", " h ");
  return `${clock(item.start)} – ${clock(item.end)}`;
}

/** Une étape de « Pour bien démarrer » : faite, elle est cochée dans la
 *  frise ; à faire, elle passe dans la carte de l'étape suivante, dont le
 *  bouton mène à l'écran où elle se règle. */
export type HomeSetupItem = {
  id: string;
  title: string;
  detail: string;
  done: boolean;
  onAction: () => void;
  /** Son nom dans la frise : « Groupe », « Fériés »… */
  short?: string;
  /** Le verbe de son bouton : « Choisir », « Renseigner »… */
  action?: string;
};

/** Le pictogramme de chaque étape, dans la carte de l'étape suivante. */
const SETUP_ICONS: Record<string, ReactNode> = {
  "planning-group": <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.5 19c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5M16 5.3a3 3 0 0 1 0 5.4M17.5 14.6c1.6.5 2.6 1.9 3 4.4" />,
  "pay-profile": <><rect x="5" y="3" width="14" height="18" rx="2.5" /><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5v3M8.5 18.5h.01M12 18.5h.01" /></>,
  "holiday-choice": <path d="m12 3.8 2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8Z" />,
  "payslip-upload": <><path d="M7 3h7l4 4v14H7Z" /><path d="M14 3v4h4M10 12h5M10 16h5" /></>,
};
const SETUP_CHECK = <svg viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7" /></svg>;

type HomeDashboardProps = {
  now: Date;
  group: number;
  hasConfiguredGroup: boolean;
  today: TodayDashboardData;
  totalLeaveRemaining: number;
  /** Jours reportés de l'année précédente encore à poser avant le 30 avril. */
  carriedLeaveRemaining?: number;
  carryUrgent?: boolean;
  /** L'année de ces congés restants, celle choisie dans le calendrier. */
  leaveYear?: number;
  /** Le prochain mécénat ou les prochaines heures sup, à partir d'aujourd'hui. */
  nextExtraWork: { kind: "mecenat" | "overtime"; date: string; start: string; end: string } | null;
  setupItems: HomeSetupItem[];
  setupDismissKey: string;
  onSetupChange?: (open: boolean) => void;
  hasAnyNote: boolean;
  noteQuery: string;
  onNoteQueryChange: Dispatch<SetStateAction<string>>;
  noteSearchResults: NoteListItem[];
  upcoming: NoteListItem[];
  renderNoteItems: (items: NoteListItem[], searching?: boolean) => ReactNode;
  onChooseGroup: (group: number) => void;
  onOpenNextWork: (date: Date) => void;
  onOpenLeave: () => void;
  onOpenProgram?: () => void;
  approvedGrandPalaisUpdates?: SharedGrandPalaisEvent[];
  onAddNote: () => void;
};

export function HomeDashboard({
  now,
  group,
  hasConfiguredGroup,
  today,
  totalLeaveRemaining,
  carriedLeaveRemaining = 0,
  carryUrgent = false,
  leaveYear = now.getFullYear(),
  nextExtraWork,
  setupItems,
  setupDismissKey,
  onSetupChange,
  hasAnyNote,
  noteQuery,
  onNoteQueryChange,
  noteSearchResults,
  upcoming,
  renderNoteItems,
  onChooseGroup,
  onOpenNextWork,
  onOpenLeave,
  onOpenProgram,
  approvedGrandPalaisUpdates,
  onAddNote,
}: HomeDashboardProps) {
  const [notesOpen, setNotesOpen] = useState(false);
  const [galleriesOpen, setGalleriesOpen] = useState(false);
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const openGalleries = useMemo(
    () => openGalleriesToday(todayKey, approvedGrandPalaisUpdates),
    [todayKey, approvedGrandPalaisUpdates],
  );
  const openGalleryPills = useMemo(
    () => openGalleries.items.filter((item, index, list) => list.findIndex((other) => other.venueKey === item.venueKey) === index),
    [openGalleries.items],
  );
  /** La prochaine note, la mienne ou celle d’Agnès, si loin soit-elle : le
   *  mois suivant aussi. */
  const nextNote = upcoming.find((item) => item.kind === "note") ?? null;
  /* Chaque ligne d’une note compte comme une note du jour, les miennes puis
     celles d’Agnès : la première se lit, les autres se comptent (« +2 »). */
  const nextNoteLines = nextNote
    ? (nextNote.notes?.map((note) => note.label) ?? [nextNote.label]).flatMap(noteLines)
    : [];
  const nextNoteFirst = nextNoteLines[0] ?? nextNote?.label ?? "";
  const nextNoteMore = Math.max(0, nextNoteLines.length - 1);
  const [dismissedSetupItems, setDismissedSetupItems] = useState<string[]>(() => {
    try {
      if (typeof localStorage === "undefined") return [];
      const saved = JSON.parse(localStorage.getItem(setupDismissKey) || "[]");
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  });
  /* Toutes les étapes restent dans la frise : cochées une fois faites,
     marquées d'un tiret si on a choisi de ne pas les remplir. La carte montre
     l'étape suivante, ou celle touchée dans la frise (une étape écartée s'y
     reprend). La mise en route disparaît quand chacune est faite ou écartée. */
  const skippedSetup = (item: HomeSetupItem) => !item.done && dismissedSetupItems.includes(item.id);
  const setupHandled = setupItems.filter((item) => item.done || skippedSetup(item)).length;
  const setupVisible = setupHandled < setupItems.length;
  useEffect(() => { onSetupChange?.(setupVisible); }, [setupVisible, onSetupChange]);
  const [selectedSetup, setSelectedSetup] = useState<string | null>(null);
  const setupCurrent = setupItems.find((item) => item.id === selectedSetup && !item.done)
    ?? setupItems.find((item) => !item.done && !skippedSetup(item));
  const setupCurrentSkipped = setupCurrent ? skippedSetup(setupCurrent) : false;
  const setSkipped = (id: string, skipped: boolean) => {
    setDismissedSetupItems((current) => {
      const next = skipped ? [...new Set([...current, id])] : current.filter((item) => item !== id);
      try {
        if (typeof localStorage !== "undefined")
          localStorage.setItem(setupDismissKey, JSON.stringify(next));
      } catch {
        // Navigation privée ou stockage saturé : l'étape reste écartée pour la session.
      }
      return next;
    });
  };
  const groupActionLabel = hasConfiguredGroup
    ? `Je suis groupe ${group}`
    : "Choisir mon groupe";
  // Une autre année que l'année en cours, choisie dans le calendrier : les
  // congés restants le disent à la place de « à poser ».
  const otherLeaveYear = leaveYear !== now.getFullYear();
  // « Demain » se lit en toutes lettres ; une date, plus longue, s'écrit un
  // peu plus petit pour tenir sur la ligne.
  const nextWorkIsDate = Boolean(today.nextWork) && nextWorkDayLabel(today.nextWork!) !== "Demain";
  const nextWorkLabel = today.nextWork ? nextWorkDayLabel(today.nextWork) : "Aucun à venir";
  // Formation, fermeture ou demi-journée posée : sur une seconde ligne sous la
  // date, sans tiret qui resterait seul en bout de ligne.
  const nextWorkDetail = today.nextWork
    ? [
        today.nextWorkPostLabel || "",
        today.nextWorkExceptionalClosure
          ? "Fermeture exceptionnelle"
          : today.nextWorkKind === "training"
            ? "Formation"
            : "",
        today.nextWorkHalfLeaveLabel || "",
      ].filter(Boolean).join(" · ")
    : "";
  const nextWorkNote = [nextWorkDetail, today.nextWorkGroupLabel].filter(Boolean).join(" · ");

  const blockIcon = (d: string) => (
    <span className="today-block-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d={d} /></svg></span>
  );
  const shortTodayDate = `${now.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }).replace(/^(\S+?)\.? /, (_, w: string) => `${w[0].toUpperCase()}${w.slice(1)} `)}`;
  const halfMatch = /^(1\/2 journée) (matin|après-midi)$/.exec(today.status);
  const statusHeadline = halfMatch ? halfMatch[1] : today.status;
  const statusMoment = halfMatch?.[2] ?? "";
  const longestStatusWord = Math.max(0, ...statusHeadline.split(/\s+/).map((word) => word.length));
  const statusSizeClass =
    statusHeadline.length > 10 || longestStatusWord >= 11
      ? "is-long"
      : statusHeadline.length >= 8 || longestStatusWord >= 8
        ? "is-medium"
        : undefined;

  return (
    <>
      {setupVisible && setupCurrent ? (
        <section className="home-setup-alert home-setup-checklist" aria-labelledby="home-setup-title">
          <header>
            <div>
              <span className="step-label">Pour bien démarrer</span>
              <h2 id="home-setup-title">Mise en route</h2>
            </div>
            <div
              className="home-setup-ring"
              role="progressbar"
              aria-label="Étapes terminées"
              aria-valuemin={0}
              aria-valuemax={setupItems.length}
              aria-valuenow={setupHandled}
              aria-valuetext={`${setupHandled} sur ${setupItems.length}`}
              style={{ "--done": `${(setupHandled / setupItems.length) * 100}%` } as CSSProperties}
            >
              <b>{setupHandled}</b>
              <small>sur {setupItems.length}</small>
            </div>
          </header>
          {/* La frise : chaque étape à faire se touche pour passer dans la carte. */}
          <ol className="home-setup-steps">
            {setupItems.map((item, index) => {
              const skipped = skippedSetup(item);
              const current = item.id === setupCurrent.id;
              const mark = <span className="home-setup-mark" aria-hidden="true">{item.done ? SETUP_CHECK : skipped ? "–" : index + 1}</span>;
              const name = <small aria-hidden="true">{item.short || item.title}</small>;
              return (
                <li key={item.id} className={[item.done ? "done" : "", skipped ? "skipped" : "", current ? "current" : ""].filter(Boolean).join(" ") || undefined}>
                  {item.done ? (
                    <>{mark}{name}<span className="home-setup-hidden">{item.title} : {item.detail} · Fait</span></>
                  ) : (
                    <button
                      className="home-setup-step"
                      type="button"
                      aria-label={`${item.title} : ${skipped ? "Pas maintenant" : item.detail}`}
                      aria-current={current ? "step" : undefined}
                      onClick={() => setSelectedSetup(item.id)}
                    >
                      {mark}{name}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          <div className={`home-setup-next${setupCurrentSkipped ? " skipped" : ""}`} aria-live="polite">
            <span className="home-setup-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{SETUP_ICONS[setupCurrent.id] ?? SETUP_ICONS["holiday-choice"]}</svg></span>
            <span className="home-setup-text">
              <span className="home-setup-kicker">Étape {setupItems.indexOf(setupCurrent) + 1} · {setupCurrentSkipped ? "pas maintenant" : "à faire"}</span>
              <strong>{setupCurrent.title}</strong>
              <small>{setupCurrent.detail}</small>
            </span>
            <button
              className="home-setup-go"
              type="button"
              onClick={setupCurrent.onAction}
              aria-label={`${setupCurrent.action || "Commencer"} : ${setupCurrent.title}`}
            >
              {setupCurrent.action || "Commencer"}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
            </button>
          </div>
          {/* Le même bouton écarte l'étape, ou la reprend : le clavier y reste. */}
          <div className="home-setup-later">
            <button
              className="home-setup-skip"
              type="button"
              onClick={() => {
                setSkipped(setupCurrent.id, !setupCurrentSkipped);
                if (!setupCurrentSkipped) setSelectedSetup(null);
              }}
              aria-label={setupCurrentSkipped ? `Reprendre : ${setupCurrent.title}` : `Ne pas remplir : ${setupCurrent.title}`}
            >
              {setupCurrentSkipped ? "Reprendre" : "Pas maintenant"}
            </button>
          </div>
          {/* Un conseil, pas une étape : rien à cocher. */}
          <p className="home-setup-tip">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3Z" /></svg>
            <span><b>Conseil :</b> enregistrez tous vos congés de l’année, déjà pris comme à venir. L’application en a besoin pour calculer la prime des dimanches et le détail de vos soldes.</span>
          </p>
        </section>
      ) : null}

      <section className="today-overview" aria-labelledby="today-title">
        <div className={`today-overview-heading today-status tone-${today.tone}`}>
          <span className={`today-watermark${now.getDate() < 10 ? " is-single" : ""}`} aria-hidden="true">{now.getDate()}</span>
          <div className="today-date-head">
            <h2 id="today-title" className="today-heading-date">
              Aujourd’hui
              <span className="home-setup-hidden"> — {longDate(now)}</span>
            </h2>
            <span className="today-date-short" aria-hidden="true">{shortTodayDate}</span>
          </div>
          <div className="today-status-copy">
            <div className="today-status-line">
              <strong className={statusSizeClass}>
                {statusHeadline}
                {statusMoment ? <> <span className="today-status-moment">{statusMoment}</span></> : null}
              </strong>
              {today.todayGroupLabel ? <small>{today.todayGroupLabel}</small> : null}
            </div>
            <span className="today-status-rule" aria-hidden="true" />
          </div>
          <ChoicePicker<number>
            value={hasConfiguredGroup ? group : ""}
            options={[1, 2, 3].map((v) => ({ value: v, label: `Groupe ${v}` }))}
            onChange={onChooseGroup}
            ariaLabel={
              hasConfiguredGroup
                ? `Je suis groupe ${group}. Modifier mon groupe`
                : "Choisir mon groupe"
            }
            triggerLabel={groupActionLabel}
            layout="list"
            portal
            className="group-heading-picker"
            triggerClassName={hasConfiguredGroup ? "soft-detail-button group-heading-action" : "primary-action add-action group-heading-action"}
          />
        </div>
        {/* Colonne droite : Prochain travail, Congés restants, mécénat/heures sup,
            puis Prochain férié travaillé juste au-dessus de Prochaine note. */}
        <div className="today-blocks">
          <button
            className="today-block today-metric today-next-work"
            type="button"
            disabled={!today.nextWork}
            onClick={() => today.nextWork && onOpenNextWork(today.nextWork)}
          >
            {blockIcon("M8 3v4M16 3v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z")}
            <span className="today-block-label">Prochain travail</span>
            <strong className={nextWorkIsDate ? "is-date" : undefined}>{nextWorkLabel}</strong>
            {nextWorkNote ? <small className="today-block-note">{nextWorkNote}</small> : null}
          </button>
          <button
            className="today-block today-metric today-leave-balance"
            type="button"
            onClick={onOpenLeave}
            aria-label={`Congés restants${otherLeaveYear ? ` en ${leaveYear}` : ""} : ${totalLeaveRemaining.toLocaleString("fr-FR")} jours${!otherLeaveYear && carriedLeaveRemaining > 0 ? `, dont ${carriedLeaveRemaining.toLocaleString("fr-FR")} avant le 30 avril` : ""}. Afficher le détail des soldes.`}
          >
            {blockIcon("M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4")}
            <span className="today-block-label">Congés restants</span>
            <strong>{totalLeaveRemaining.toLocaleString("fr-FR")} jour{Math.abs(totalLeaveRemaining) > 1 ? "s" : ""}</strong>
            <small className={`today-block-note${!otherLeaveYear && carriedLeaveRemaining > 0 ? ` today-carry-hint${carryUrgent ? " is-urgent" : ""}` : ""}`}>
              {otherLeaveYear
                ? `en ${leaveYear}`
                : carriedLeaveRemaining > 0
                  ? `dont ${carriedLeaveRemaining.toLocaleString("fr-FR")} avant le 30 avr.`
                  : "à poser"}
            </small>
          </button>
          {nextExtraWork ? (
          <button
            className="today-block today-reminder today-next-extra"
            type="button"
            onClick={onOpenLeave}
            aria-label={`${nextExtraWork.kind === "overtime" ? "Prochaine heure sup" : "Prochain mécénat"} : ${extraWorkDate(nextExtraWork.date, now)}, ${extraWorkHours(nextExtraWork)}. Afficher les heures et mécénats.`}
          >
            {blockIcon("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2")}
            <span className="today-block-label">{nextExtraWork.kind === "overtime" ? "Prochaine heure sup" : "Prochain mécénat"}</span>
            <strong className="is-date">{extraWorkDate(nextExtraWork.date, now)}</strong>
            <small className="today-block-note">{extraWorkHours(nextExtraWork)}</small>
          </button>
          ) : null}
          {today.nextWorkedHoliday ? (
            <button
              className="today-block today-reminder today-next-holiday"
              type="button"
              onClick={() => today.nextWorkedHoliday && onOpenNextWork(today.nextWorkedHoliday.date)}
            >
              {blockIcon("M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.3 6.8 19.1l1-5.8-4.3-4.1 5.9-.9Z")}
              <span className="today-block-label">Prochain férié travaillé</span>
              <strong className="is-date">le {shortHolidayDate(today.nextWorkedHoliday.date, now)}</strong>
              <small className="today-block-note">{today.nextWorkedHoliday.name}</small>
            </button>
          ) : null}
          <button
            className={`today-block today-reminder today-next-note${nextNote ? "" : " is-empty"}`}
            type="button"
            onClick={() => (nextNote ? onOpenNextWork(new Date(`${nextNote.date}T12:00:00`)) : onAddNote())}
            aria-label={
              nextNote
                ? `${nextNoteMore ? "Prochaines notes" : "Prochaine note"} : ${extraWorkDate(nextNote.date, now)}, ${nextNoteLines.join(", ") || nextNoteFirst}. Afficher ce jour.`
                : "Prochaine note : aucune. Ajouter une note."
            }
          >
            {blockIcon("M5 4h14v12l-4 4H5ZM9 9h6M9 13h4")}
            <span className="today-block-label">Prochaine note</span>
            <strong className={nextNote && extraWorkDate(nextNote.date, now) === "Aujourd’hui" ? "is-date is-today" : "is-date"}>{nextNote ? extraWorkDate(nextNote.date, now) : "Aucune"}</strong>
            <small className={`today-block-note${nextNote ? " today-note-text" : ""}`}>
              {nextNote ? (
                <>
                  <span className="today-note-first">{nextNoteFirst}</span>
                  {nextNoteMore ? (
                    <span className="today-note-more">+{nextNoteMore}</span>
                  ) : null}
                </>
              ) : (
                "Ajouter une note"
              )}
            </small>
          </button>
        </div>
        {/* Bandeau plein cadre des galeries ouvertes aujourd’hui : complet d’un
            coup d’œil, dépliable sur place pour lire chaque exposition en cours. */}
        <div className={`today-galleries${galleriesOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="today-galleries-toggle"
            aria-expanded={openGalleryPills.length ? galleriesOpen : undefined}
            aria-controls={openGalleryPills.length ? "today-galleries-drawer" : undefined}
            onClick={() => (openGalleryPills.length ? setGalleriesOpen((open) => !open) : onOpenProgram?.())}
          >
            <span className="today-galleries-head">
              <span className={`today-galleries-title${openGalleryPills.length ? "" : " is-closed"}`}>
                <i className="today-galleries-dot" aria-hidden="true" />
                {openGalleryPills.length
                  ? "Ouvert aujourd’hui"
                  : openGalleries.closedLabel
                    ? "Fermeture exceptionnelle"
                    : "Aucune galerie ouverte"}
              </span>
              <span className="today-galleries-meta">
                {openGalleryPills.length
                  ? galleriesOpen
                    ? "Masquer"
                    : `${openGalleryPills.length} espace${openGalleryPills.length > 1 ? "s" : ""}`
                  : "Programme"}
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={openGalleryPills.length ? "m6 9 6 6 6-6" : "m9 18 6-6-6-6"} />
                </svg>
              </span>
            </span>
            {openGalleryPills.length ? (
              <span className="today-galleries-chips">
                {openGalleryPills.map((venue) => (
                  <span key={venue.venueKey} className={`gp-pill tone-${venue.tone}`}>
                    {venue.venueLabel.replace(" et ", "/")}
                  </span>
                ))}
              </span>
            ) : null}
          </button>
          {galleriesOpen && openGalleries.items.length ? (
            <div id="today-galleries-drawer" className="today-galleries-drawer">
              <ul>
                {openGalleries.items.map((item) => (
                  <li key={`${item.venueKey}-${item.title}`}>
                    <span className={`gp-pill tone-${item.tone}`}>{item.shortLabel}</span>
                    <strong>{item.title}</strong>
                    <small>{shortGalleryEndLabel(item.endsOn, todayKey)}</small>
                  </li>
                ))}
              </ul>
              {onOpenProgram ? (
                <button type="button" className="today-galleries-program" onClick={onOpenProgram}>
                  <span>Voir tout le programme et les tarifs</span>
                  <span aria-hidden="true">›</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      <section className="home-notes-section" aria-labelledby="home-notes-title">
        {/* L'en-tête porte le bouton d'ajout, juste avant la flèche : on peut
            écrire une note sans déplier la liste. Les deux boutons partagent
            la même case de grille, l'ajout posé par-dessus le côté droit. */}
        <div className="home-notes-header">
          <h2 id="home-notes-title" className="home-notes-heading">
            <button
              className="home-notes-toggle"
              type="button"
              aria-expanded={notesOpen}
              aria-controls="home-notes-content"
              onClick={() => setNotesOpen((open) => !open)}
            >
              <span className="home-notes-badge" aria-hidden="true">
                <strong>{upcoming.length}</strong>
                <i>{upcoming.length > 1 ? "notes" : "note"}</i>
              </span>
              <span className="home-notes-copy">
                <span className="home-notes-title">Mes notes</span>
                <small className="home-notes-sub">
                  {nextNote
                    ? `Prochaine : ${extraWorkDate(nextNote.date, now).replace(/^(Aujourd’hui|Demain)$/, (w) => w.toLowerCase())}`
                    : hasAnyNote
                      ? "Aucune note à venir"
                      : "Aucune note"}
                </small>
              </span>
              <b aria-hidden="true">⌄</b>
            </button>
          </h2>
          <button className="home-add-note" type="button" aria-label="Ajouter une note" onClick={onAddNote}>+ Ajouter</button>
        </div>
        {notesOpen ? (
          <div id="home-notes-content" className="home-notes-content">
            <NotesPanelContent
              hasAnyNote={hasAnyNote}
              query={noteQuery}
              onQueryChange={onNoteQueryChange}
              searchResults={noteSearchResults}
              upcoming={upcoming}
              renderItems={renderNoteItems}
            />
          </div>
        ) : null}
      </section>
    </>
  );
}
