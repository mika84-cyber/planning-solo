import { useEffect, useState, type CSSProperties, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { noteLines, type NoteListItem } from "./appModel";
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
  onChooseGroup: () => void;
  onOpenNextWork: (date: Date) => void;
  onOpenLeave: () => void;
  onAddNote: () => void;
};

export function HomeDashboard({
  now,
  group,
  hasConfiguredGroup,
  today,
  totalLeaveRemaining,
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
  onAddNote,
}: HomeDashboardProps) {
  const [notesOpen, setNotesOpen] = useState(false);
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

  const chevron = (
    <svg className="today-block-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
  );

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
        <div className="today-overview-heading">
          <div>
            <span className="step-label">En un coup d’œil</span>
            <h2 id="today-title">Aujourd’hui</h2>
            <small>{longDate(now)}</small>
          </div>
          <button
            className={hasConfiguredGroup ? "soft-detail-button group-heading-action" : "primary-action add-action group-heading-action"}
            type="button"
            onClick={onChooseGroup}
            aria-label={
              hasConfiguredGroup
                ? `Je suis groupe ${group}. Modifier mon groupe`
                : "Choisir mon groupe"
            }
          >
            {groupActionLabel}
          </button>
        </div>
        {/* Quatre blocs au même format : la journée d'abord, puis les trois
            compteurs. En lignes sur téléphone, en cartes sur ordinateur. */}
        <div className="today-blocks">
          <article className={`today-block today-status tone-${today.tone}`}>
            <span className="today-block-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="8" />
                <path d="M12 7v5l3 2" />
              </svg>
            </span>
            <span className="today-block-label">Aujourd’hui</span>
            <strong>{today.status}</strong>
            {today.todayGroupLabel ? <small className="today-block-note">{today.todayGroupLabel}</small> : null}
          </article>
          <button
            className="today-block today-next-work"
            type="button"
            disabled={!today.nextWork}
            onClick={() => today.nextWork && onOpenNextWork(today.nextWork)}
          >
            <span className="today-block-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M6 3v3m12-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z" />
                <path d="m9 14 2 2 4-4" />
              </svg>
            </span>
            <span className="today-block-label">Prochain jour travaillé</span>
            <strong className={nextWorkIsDate ? "is-date" : undefined}>
              {nextWorkLabel}
              {nextWorkDetail ? <span className="today-value-detail">{nextWorkDetail}</span> : null}
            </strong>
            {today.nextWorkGroupLabel ? <small className="today-block-note">{today.nextWorkGroupLabel}</small> : null}
            {today.nextWork ? chevron : null}
          </button>
          <button
            className="today-block today-leave-balance"
            type="button"
            onClick={onOpenLeave}
            aria-label={`Congés restants${otherLeaveYear ? ` en ${leaveYear}` : ""} : ${totalLeaveRemaining.toLocaleString("fr-FR")} jours. Afficher le détail des soldes.`}
          >
            <span className="today-block-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                {/* Le même soleil sur la mer que la rubrique Congés du dock. */}
                <path d="M12 3.5v1.5M5.6 6.6l1.1 1.1M18.4 6.6l-1.1 1.1M3 13h2m14 0h2M8 13a4 4 0 0 1 8 0M3 17.5c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1" />
              </svg>
            </span>
            <span className="today-block-label">Congés restants</span>
            <strong>{totalLeaveRemaining.toLocaleString("fr-FR")} jour{Math.abs(totalLeaveRemaining) > 1 ? "s" : ""}</strong>
            <small className="today-block-note">{otherLeaveYear ? `en ${leaveYear}` : "à poser"}</small>
            {chevron}
          </button>
          {today.nextWorkedHoliday ? (
            <button
              className="today-block today-next-holiday"
              type="button"
              onClick={() => today.nextWorkedHoliday && onOpenNextWork(today.nextWorkedHoliday.date)}
            >
              <span className="today-block-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  {/* Une étoile : le jour férié sort de l'ordinaire. */}
                  <path d="m12 4 2.3 4.9 5.2.6-3.9 3.6 1.1 5.2L12 15.7l-4.7 2.6 1.1-5.2-3.9-3.6 5.2-.6Z" />
                </svg>
              </span>
              <span className="today-block-label">Prochain férié travaillé</span>
              <strong className="is-date">{holidayDateLabel(today.nextWorkedHoliday.date, now)}</strong>
              <small className="today-block-note">{today.nextWorkedHoliday.name}</small>
              {chevron}
            </button>
          ) : null}
          {nextExtraWork ? (
          <button
            className="today-block today-next-extra"
            type="button"
            onClick={onOpenLeave}
            aria-label={`${nextExtraWork.kind === "overtime" ? "Prochaine heure sup" : "Prochain mécénat"} : ${extraWorkDate(nextExtraWork.date, now)}, ${extraWorkHours(nextExtraWork)}. Afficher les heures et mécénats.`}
          >
            <span className="today-block-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                {/* Une horloge et un plus : du temps en plus du planning. */}
                <circle cx="11" cy="12" r="7.5" />
                <path d="M11 8v4l2.5 1.5M18.5 3.5v5m-2.5-2.5h5" />
              </svg>
            </span>
            <span className="today-block-label">{nextExtraWork.kind === "overtime" ? "Prochaine heure sup" : "Prochain mécénat"}</span>
            <strong className="is-date">{extraWorkDate(nextExtraWork.date, now)}</strong>
            <small className="today-block-note">{extraWorkHours(nextExtraWork)}</small>
            {chevron}
          </button>
          ) : null}
          {nextNote ? (
            <button
              className="today-block today-next-note"
              type="button"
              onClick={() => onOpenNextWork(new Date(`${nextNote.date}T12:00:00`))}
              aria-label={`${nextNoteMore ? "Prochaines notes" : "Prochaine note"} : ${extraWorkDate(nextNote.date, now)}, ${nextNoteLines.join(", ") || nextNoteFirst}. Afficher ce jour.`}
            >
              <span className="today-block-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  {/* Une feuille au coin corné : la note du planning. */}
                  <path d="M6 3.5h8.5L19 8v12.5H6Z" />
                  <path d="M14.5 3.5V8H19M9 12.5h6.5M9 16h4.5" />
                </svg>
              </span>
              <span className="today-block-label">Prochaine note</span>
              <strong className="is-date">{extraWorkDate(nextNote.date, now)}</strong>
              <small className="today-block-note today-note-text">
                <span className="today-note-first">{nextNoteFirst}</span>
                {nextNoteMore ? (
                  <span className="today-note-more">+{nextNoteMore}</span>
                ) : null}
              </small>
              {chevron}
            </button>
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
              <span>
                <span className="step-label">À ne pas oublier</span>
                <span className="home-notes-title">Mes notes</span>
              </span>
              <b aria-hidden="true">⌄</b>
            </button>
          </h2>
          <button className="home-add-note" type="button" onClick={onAddNote}>Ajouter une note</button>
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
