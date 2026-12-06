import { type CSSProperties, Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHelpTarget } from "./helpTargets";
import { useConfirm } from "./confirmDialog";
import { getDayInfo, MONTHS } from "./planningLogic";
import { WORK_POSTS, type PersonalPresence, type WorkPost } from "./appModel";
import { ColleagueGroupsDialog, ColleagueGroupsDirectory } from "./ColleagueGroupsDirectory";
import type { ColleagueGroup } from "./colleagueGroups";
import { matchesSearch } from "./searchMatching";
import {
  getColleagueDirectory,
  getSharedColleaguePlanning,
  updateColleagueSharing,
  type ColleagueDirectory,
  type ColleagueShare,
  type SharedColleaguePlanning,
} from "./colleagueSharingApi";
import { planningFirstName, planningFirstNames } from "./colleagueNames";
import { readColleagueBoardCache, writeColleagueBoardCache } from "./colleagueBoardCache";
import "./colleaguePlanning.css";

type Props = { demoMode: boolean; initialName: string; accountId?: string; getOwnPresence?: (date: Date) => PersonalPresence; ownGroup?: number; isAdmin?: boolean };

const demoDirectory: ColleagueDirectory = {
  self: { userId: "demo-mika", displayName: "Mika", visible: true },
  canShareWithoutApproval: true,
  directory: [
    { userId: "demo-agnes", displayName: "Agnès" },
    { userId: "demo-camille", displayName: "Camille" },
    { userId: "demo-samir", displayName: "Samir" },
  ],
  incoming: [{ ownerId: "demo-agnes", viewerId: "demo-mika", ownerName: "Agnès", viewerName: "Mika", status: "accepted", createdAt: "2026-09-01", updatedAt: "2026-09-01" }],
  outgoing: [{ ownerId: "demo-mika", viewerId: "demo-agnes", ownerName: "Mika", viewerName: "Agnès", status: "accepted", createdAt: "2026-09-01", updatedAt: "2026-09-01" }],
  blocked: [],
};

/** Les groupes de la démo : des prénoms fictifs, pour ouvrir la fenêtre des
 *  groupes sans lire les vrais noms sur le serveur. */
const demoGroups: readonly ColleagueGroup[] = [
  { number: 1, members: ["Camille", "Hugo Exemple", "Léa Exemple"] },
  { number: 2, members: ["Agnès", "Mika", "Nina Exemple"] },
  { number: 3, members: ["Samir", "Jules Exemple", "Zoé Exemple"] },
];
const demoPlanning: SharedColleaguePlanning = {
  owner: { userId: "demo-agnes", displayName: "Agnès" },
  group: 2,
  days: [
    { date: "2026-09-07", status: "absence" },
    { date: "2026-09-08", status: "absence" },
    { date: "2026-09-09", status: "absence" },
    { date: "2026-09-14", status: "partial", halfMoment: "morning" },
    { date: "2026-09-21", status: "absence" },
    { date: "2026-09-29", status: "work", workPost: "counter" },
    { date: "2026-10-01", status: "work", workPost: "ticketing" },
  ],
};

/** Une fenêtre de la page des collègues. Elle reste dans la page, pour garder
 *  les styles de ses cartes, et se superpose à l'écran entier. */
function ColleagueDialog({ id, eyebrow, title, className, onClose, children }: {
  id: string;
  eyebrow: string;
  title: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={`modal-card colleague-dialog ${className}`} role="dialog" aria-modal="true" aria-labelledby={id}>
        <button className="modal-close" type="button" onClick={onClose} aria-label="Fermer">×</button>
        <span className="step-label">{eyebrow}</span>
        <h2 id={id}>{title}</h2>
        {children}
      </section>
    </div>
  );
}

const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const startOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1, 12);
const tomorrowDateFormatter = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const tomorrowTitleDateFormatter = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "2-digit", month: "2-digit" });
/** Le jour consulté dans « Qui travaille ? », compté depuis aujourd'hui. */
export const colleagueBoardDate = (offset: number, reference = new Date()) => {
  const date = new Date(reference);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date;
};
/** « Qui travaille demain ? (vendredi 18/09) », « … aujourd’hui ? … » ou,
 *  plus loin, « Qui travaille mardi 22/09 ? ». */
export function colleagueBoardTitle(offset: number, reference = new Date()) {
  const label = tomorrowTitleDateFormatter.format(colleagueBoardDate(offset, reference));
  if (offset === 0) return `Qui travaille aujourd’hui ? (${label})`;
  if (offset === 1) return `Qui travaille demain ? (${label})`;
  return `Qui travaille ${label} ?`;
}
/** On peut regarder jusqu'à deux mois devant soi. */
const BOARD_MAX_OFFSET = 60;
const BOARD_MAX_WEEK_OFFSET = 8;
/** Les semaines passées restent consultables : trois mois en arrière. */
const BOARD_MIN_WEEK_OFFSET = -13;

/** Lundi de la semaine consultée : la semaine en cours, puis les suivantes. */
export function colleagueWeekStart(weekOffset: number, reference = new Date()) {
  const monday = new Date(reference);
  monday.setHours(12, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + weekOffset * 7);
  return monday;
}

export function colleagueWeekDays(weekOffset: number, reference = new Date()) {
  const monday = colleagueWeekStart(weekOffset, reference);
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(monday);
    day.setDate(monday.getDate() + index);
    return day;
  });
}

const weekDayFormatter = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" });
/** « Semaine du 14 au 20 septembre », ou « du 28 septembre au 4 octobre ». */
export function colleagueWeekTitle(weekOffset: number, reference = new Date()) {
  const days = colleagueWeekDays(weekOffset, reference);
  const first = days[0];
  const last = days[6];
  const start = first.getMonth() === last.getMonth() ? String(first.getDate()) : weekDayFormatter.format(first);
  return `Semaine du ${start === "1" ? "1er" : start} au ${weekDayFormatter.format(last)}`;
}

/** Une lettre par statut, pour tenir sept jours sur un téléphone. */
const WEEK_STATUS_LETTERS: Record<TomorrowStatus, string> = {
  Travail: "T",
  Formation: "F",
  Repos: "R",
  Absence: "A",
  "1/2 journée · matin": "½",
  "1/2 journée · après-midi": "½",
  "Absence partielle": "½",
};
const WEEKDAY_INITIALS = ["L", "M", "M", "J", "V", "S", "D"];
/** Demi-journée : la case est coupée en deux, la partie posée en violet
 *  (à gauche le matin, à droite l'après-midi), la partie travaillée en blanc. */
const halfMomentClass = (status: TomorrowStatus) =>
  status === "1/2 journée · matin" ? " half-morning" : status === "1/2 journée · après-midi" ? " half-afternoon" : "";
/** Ce que l'on fait la moitié travaillée d'une demi-journée : une formation
 *  (selon le cycle du groupe) ou du travail, à son poste. */
export type HalfBase = { tone: "work" | "training"; post: WorkPost | "" };
export function halfDayBase(group: number, date: Date, post?: WorkPost | ""): HalfBase {
  return { tone: getDayInfo(date, group).kind === "training" ? "training" : "work", post: post || "" };
}
/** Moitié travaillée d'une demi-journée partagée. */
export function sharedPlanningHalfBase(planning: SharedColleaguePlanning, date: Date): HalfBase {
  const shared = planning.days.find((day) => day.date === dateKey(date));
  return halfDayBase(planning.group, date, shared?.status === "partial" ? shared.workPost : "");
}
/** La moitié travaillée prend la couleur de la case habituelle : vert pour
 *  l'expo, contour foncé pour l'accueil et la billetterie, jaune pour la
 *  formation ; la moitié posée reste violette. */
const halfBaseClass = (status: TomorrowStatus, base?: HalfBase) =>
  !base || !halfMomentClass(status) ? "" : ` base-${base.tone}${base.tone === "work" && base.post ? " on-post" : ""}`;
/** Initiales de la moitié travaillée (EX, AC, BI ou F), à l'endroit, l'une
 *  sous l'autre ; la moitié posée, violette, porte « 1/2 » en fraction. Les
 *  lettres d'un code sont toutes différentes : chacune sert de clé. */
const halfBaseCode = (base: HalfBase) => (base.tone === "training" ? "F" : workPostEntry(base.post).code);
function HalfDayMarks({ status, base }: { status: TomorrowStatus; base: HalfBase }) {
  const code = halfBaseCode(base);
  const worked = <i className={`half-code${code.length === 1 ? " single" : ""}`}>{[...code].map((letter) => <b key={letter}>{letter}</b>)}</i>;
  // « 1/2 » en fraction posée debout, sur toute la hauteur de la moitié.
  const posed = <i className="half-mark"><b>1</b><span className="half-bar" /><b>2</b></i>;
  return status === "1/2 journée · matin" ? <>{posed}{worked}</> : <>{worked}{posed}</>;
}
const isReadableShare = (share: ColleagueShare) => share.status === "accepted";
type TomorrowStatus = "Travail" | "Formation" | "Repos" | "Absence" | "1/2 journée · matin" | "1/2 journée · après-midi" | "Absence partielle";

function tomorrowStatusTone(status: TomorrowStatus) {
  if (status === "Travail") return "work";
  if (status === "Formation") return "training";
  if (status === "Repos") return "rest";
  if (status.startsWith("1/2 journée") || status === "Absence partielle") return "partial";
  return "absence";
}

const halfDayStatus = (m?: "morning" | "afternoon"): TomorrowStatus =>
  m === "morning" ? "1/2 journée · matin" : m === "afternoon" ? "1/2 journée · après-midi" : "Absence partielle";

/** Statut de demain pour l'utilisateur, lu dans son propre planning. */
export function personalTomorrowStatus(presence: PersonalPresence): TomorrowStatus {
  if (presence.status === "work") return "Travail";
  if (presence.status === "training") return "Formation";
  if (presence.status === "rest") return "Repos";
  if (presence.status === "absence") return "Absence";
  return halfDayStatus(presence.halfMoment);
}

export function sharedPlanningDayStatus(planning: SharedColleaguePlanning, date: Date): TomorrowStatus {
  const shared = planning.days.find((day) => day.date === dateKey(date));
  if (shared?.status === "absence") return "Absence";
  if (shared?.status === "rest") return "Repos";
  if (shared?.status === "training") return "Formation";
  if (shared?.status === "partial") return halfDayStatus(shared.halfMoment);
  if (shared?.status === "work") return "Travail";
  const scheduled = getDayInfo(date, planning.group).kind;
  return scheduled === "off" ? "Repos" : scheduled === "training" ? "Formation" : "Travail";
}

/** Poste d'une journée travaillée partagée : accueil, billetterie, ou
 *  vide pour l'expo (les salles), le poste par défaut. */
export function sharedPlanningWorkPost(planning: SharedColleaguePlanning, date: Date): WorkPost | "" {
  const shared = planning.days.find((day) => day.date === dateKey(date));
  return shared?.status === "work" ? shared.workPost ?? "" : "";
}

/** Nuancier de la vue semaine : code, teinte, nom, nom abrégé. */
const WEEK_LEGEND = [
  ...WORK_POSTS.map((post) => [post.code, `work two-letters${post.value ? " on-post" : ""}`, post.label, post.value === "ticketing" ? "Billet." : post.label] as const),
  ["F", "training", "Formation", "Form."],
  ["R", "rest", "Repos", "Repos"],
  ["A", "absence", "Absence", "Absence"],
  ["½", "partial", "Demi-journée", "Demi-j."],
] as const;
const workPostEntry = (post: WorkPost | "" | undefined) => WORK_POSTS.find((item) => item.value === (post || "")) ?? WORK_POSTS[0];
/** « Travail · Accueil » ; l'expo, poste par défaut, reste « Travail ». */
export const statusWithPost = (status: TomorrowStatus, post?: WorkPost | "") =>
  status === "Travail" && post ? `Travail · ${workPostEntry(post).label}` : status;

/** Vue jour : où l'on travaille, « En salles », « Accueil » ou « Billetterie ». */
const DAY_POST_LABELS = { "": "En salles", counter: "Accueil", ticketing: "Billetterie" } as const;
export const dayStatusLabel = (status: TomorrowStatus, post?: WorkPost | "") =>
  status === "Travail" ? DAY_POST_LABELS[post || ""] : status;

export function sharedPlanningTomorrowSummary(planning: SharedColleaguePlanning, date: Date) {
  return { status: sharedPlanningDayStatus(planning, date), group: planning.group, post: sharedPlanningWorkPost(planning, date) };
}

export type CommonPresence = "full" | "morning" | "afternoon" | "imprecise" | null;

function presentHalves(presence: PersonalPresence): Set<"morning" | "afternoon"> | null {
  if (presence.status === "work" || presence.status === "training") return new Set(["morning", "afternoon"]);
  if (presence.status === "rest" || presence.status === "absence") return new Set();
  if (presence.halfMoment === "morning") return new Set(["afternoon"]);
  if (presence.halfMoment === "afternoon") return new Set(["morning"]);
  return null;
}

export function compareCommonPresence(own: PersonalPresence, colleague: PersonalPresence): CommonPresence {
  if (own.status === "rest" || own.status === "absence" || colleague.status === "rest" || colleague.status === "absence") return null;
  const ownParts = presentHalves(own);
  const colleagueParts = presentHalves(colleague);
  if (!ownParts || !colleagueParts) return own.status === "partial" || colleague.status === "partial" ? "imprecise" : null;
  const common = [...ownParts].filter((part) => colleagueParts.has(part));
  return common.length === 2 ? "full" : common[0] ?? null;
}

function sharedPresenceForDate(planning: SharedColleaguePlanning, date: Date): PersonalPresence {
  const shared = planning.days.find((day) => day.date === dateKey(date));
  if (shared) return shared;
  return { status: getDayInfo(date, planning.group).kind === "off" ? "rest" : getDayInfo(date, planning.group).kind === "training" ? "training" : "work" };
}

export function CommonDaysPanel({ planning, view, getOwnPresence, referenceDate = new Date() }: {
  planning: SharedColleaguePlanning;
  view: Date;
  getOwnPresence: (date: Date) => PersonalPresence;
  referenceDate?: Date;
}) {
  const days = Array.from({ length: new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate() }, (_, index) => new Date(view.getFullYear(), view.getMonth(), index + 1, 12)).flatMap((date) => {
    const common = compareCommonPresence(getOwnPresence(date), sharedPresenceForDate(planning, date));
    if (!common || dateKey(date) < dateKey(referenceDate)) return [];
    const label = common === "full" ? "Toute la journée" : common === "morning" ? "Le matin" : common === "afternoon" ? "L’après-midi" : "Présence commune possible · précision manquante";
    return [{ date, label }];
  });

  return (
    <section className="colleague-common-days" aria-live="polite">
      <header><span aria-hidden="true">◎</span><div><h3>Nos présences en commun</h3></div></header>
      {days.length > 0 ? <div>{days.map(({ date, label }) => <article key={dateKey(date)}><strong>{tomorrowDateFormatter.format(date)}</strong><span>{label}</span></article>)}</div> : <p>Aucun jour de présence commune sur cette période</p>}
    </section>
  );
}

/** Aujourd'hui ressort, le week-end se devine : deux repères de colonne. */
function weekCellClass(day: Date, index: number, todayKey: string) {
  return [dateKey(day) === todayKey ? "is-today" : "", index >= 5 ? "is-weekend" : ""].filter(Boolean).join(" ") || undefined;
}

type WeekRow = { id: string; name: string; group: number; isSelf: boolean; statusFor: (date: Date) => TomorrowStatus; postFor?: (date: Date) => WorkPost | ""; halfBaseFor?: (date: Date) => HalfBase; onOpen?: () => void };

/** La semaine en un tableau : une ligne par personne, rangée par groupe, et
 *  une case par jour avec la lettre de son statut. La colonne d'aujourd'hui
 *  est soulignée ; la légende rappelle les lettres. */
export function ColleagueWeekTable({ days, rows, referenceDate = new Date() }: { days: Date[]; rows: WeekRow[]; referenceDate?: Date }) {
  const todayKey = dateKey(referenceDate);
  return (
    <div className="colleague-week">
      <div className="colleague-week-shell" role="region" aria-label="Disponibilités de la semaine" tabIndex={0}>
        {/* Le titre du tableau reste lu par les lecteurs d'écran, sans s'afficher. */}
        <table className="colleague-week-table" aria-label="Disponibilités de la semaine, par groupe">
          <tbody>
            {([1, 2, 3] as const).map((group) => {
              const groupRows = rows.filter((row) => row.group === group);
              if (!groupRows.length) return null;
              return <Fragment key={group}>
                {/* Les jours se lisent sur la ligne de chaque groupe présent. */}
                <tr className={`colleague-tomorrow-group group-${group}`}>
                  <th scope="rowgroup"><span className="colleague-tomorrow-group-label">Groupe {group}</span></th>
                  {days.map((day, index) => (
                    <th scope="col" key={dateKey(day)} className={["colleague-week-day", weekCellClass(day, index, todayKey)].filter(Boolean).join(" ")} aria-label={tomorrowDateFormatter.format(day)}>
                      <span aria-hidden="true">{WEEKDAY_INITIALS[index]}</span>
                      <b aria-hidden="true">{day.getDate()}</b>
                    </th>
                  ))}
                </tr>
                {groupRows.map((row) => (
                  <tr key={row.id} className={row.isSelf ? "is-self" : ""}>
                    <th scope="row">{row.onOpen ? <button type="button" className="colleague-row-open" onClick={row.onOpen} aria-label={`Voir le planning de ${row.name}`}>{row.name}</button> : row.name}</th>
                    {days.map((day, index) => {
                      const status = row.statusFor(day);
                      // Une journée travaillée dit son poste : EX (expo), AC ou BI.
                      const post = status === "Travail" ? row.postFor?.(day) || "" : "";
                      const label = statusWithPost(status, post);
                      const halfBase = halfMomentClass(status) ? row.halfBaseFor?.(day) : undefined;
                      return (
                        <td key={dateKey(day)} className={weekCellClass(day, index, todayKey)}>
                          <span className={`colleague-week-cell ${tomorrowStatusTone(status)}${status === "Travail" ? ` two-letters${post ? " on-post" : ""}` : ""}${halfMomentClass(status)}${halfBaseClass(status, halfBase)}${halfBase ? " half-marked" : ""}`} title={label}>
                            <span aria-hidden="true">{halfBase ? <HalfDayMarks status={status} base={halfBase} /> : status === "Travail" ? workPostEntry(post).code : WEEK_STATUS_LETTERS[status]}</span>
                            <span className="colleague-week-sr">{label}</span>
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>;
            })}
          </tbody>
        </table>
      </div>
      {/* Légende en nuancier : les sept couleurs accolées sur une seule ligne,
          leur nom en dessous, abrégé sur les écrans étroits. */}
      <ul className="colleague-week-legend" aria-label="Légende">
        {WEEK_LEGEND.map(([code, tone, label, short]) => (
          <li key={code}>
            {tone === "partial" ? (
              // La lavande des demi-journées, avec « 1/2 » en fraction comme dans le tableau.
              <span className="colleague-week-cell partial half-marked legend-half" aria-hidden="true">
                <span aria-hidden="true"><i className="half-mark"><b>1</b><span className="half-bar" /><b>2</b></i></span>
              </span>
            ) : (
              <span className={`colleague-week-cell ${tone}`} aria-hidden="true">{code}</span>
            )}
            <small><span className="legend-full">{label}</span><span className="legend-short" aria-hidden="true">{short}</span></small>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MONTH_WEEKDAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"] as const;
const PREV_ICON = <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 5-5 5 5 5" /></svg>;
const NEXT_ICON = <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m7.5 5 5 5-5 5" /></svg>;
const TARGET_ICON = <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><circle cx="10" cy="10" r="2.4" fill="currentColor" /></svg>;

const monthGridCells = (view: Date) => {
  const offset = (startOfMonth(view).getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(view.getFullYear(), view.getMonth(), i - offset + 1, 12));
};

/** « Août 2026 » : titre du tableau en mode Mois. */
export const colleagueMonthTitle = (month: Date) => {
  const label = MONTHS[month.getMonth()];
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} ${month.getFullYear()}`;
};

/** Compte les absences d’un mois (jours et périodes continues, repos du cycle compris). */
export function monthAbsenceStats(
  items: ReadonlyArray<{ date: string; status: string }>,
  group: number,
  year: number,
  month: number,
) {
  const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
  const dates = items
    .filter((i) => i.date.startsWith(prefix) && (i.status === "absence" || i.status === "partial"))
    .sort((a, b) => a.date.localeCompare(b.date));
  let periods = 0;
  let totalDays = 0;
  let lastFull = 0;
  for (const item of dates) {
    const partial = item.status === "partial";
    totalDays += partial ? 0.5 : 1;
    if (partial) { periods += 1; lastFull = 0; continue; }
    const cur = new Date(`${item.date}T12:00:00`).getTime();
    const gap = lastFull ? Math.round((cur - lastFull) / 864e5) : 0;
    let bridge = gap >= 1 && gap <= 3;
    for (let s = 1; s < gap && bridge; s += 1) if (getDayInfo(new Date(lastFull + s * 864e5), group).kind !== "off") bridge = false;
    if (!bridge) periods += 1;
    lastFull = cur;
  }
  return { periods, totalDays };
}

export type MonthBoardPerson = { id: string; name: string; group: number; isSelf?: boolean; planning: SharedColleaguePlanning };
const monthLabel = (p: MonthBoardPerson) => (p.isSelf ? "Moi" : p.name);
const PERSON_COLORS = ["#c8325f", "#1d6ec2", "#7b3eb8", "#147d5a", "#bf580a", "#0c7888", "#b82828", "#4453c4", "#4d7c16", "#a82285", "#8c521e", "#2e6094"] as const;
export const monthPersonColor = (index: number) => PERSON_COLORS[index] ?? `hsl(${Math.round((index * 137.508) % 360)} 68% 38%)`;

/** Onglet « Mois » : 1 collègue → calendrier complet (1A), plusieurs → barres colorées (2A). */
export function ColleagueMonthBoard({
  month, people, selectedIds, onToggle, onSelectAll, ownGroup, referenceDate = new Date(),
}: {
  month: Date; people: readonly MonthBoardPerson[]; selectedIds: readonly string[];
  onToggle: (id: string) => void; onSelectAll: () => void; ownGroup?: number; referenceDate?: Date;
}) {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const prefix = `${year}-${String(monthIndex + 1).padStart(2, "0")}-`;
  const sorted = [...people].sort((a, b) => a.group - b.group || Number(Boolean(a.isSelf)) - Number(Boolean(b.isSelf)) || a.name.localeCompare(b.name, "fr"));
  const colorById = new Map(sorted.map((p, i) => [p.id, monthPersonColor(i)]));
  const chosen = sorted.filter((p) => selectedIds.includes(p.id));
  const others = sorted.filter((p) => !p.isSelf);
  const allChosen = others.length > 1 && others.every((p) => selectedIds.includes(p.id));
  const todayKey = dateKey(referenceDate);
  const baseGroup = ownGroup ?? sorted.find((p) => p.isSelf)?.group ?? chosen[0]?.group ?? 1;

  const perPerson = chosen.length > 1
    ? chosen.map((person) => {
        const byDate = new Map<string, { status: "absence" | "partial"; halfMoment?: "morning" | "afternoon" }>();
        for (const day of person.planning.days) {
          if (day.date.startsWith(prefix) && (day.status === "absence" || day.status === "partial")) {
            byDate.set(day.date, { status: day.status, halfMoment: day.halfMoment });
          }
        }
        return { person, byDate, color: colorById.get(person.id) ?? monthPersonColor(0) };
      })
    : [];

  const defaultFocus = perPerson.flatMap((e) => [...e.byDate.keys()]).sort()[0] || (todayKey.startsWith(prefix) ? todayKey : `${prefix}01`);
  const [focusedDate, setFocusedDate] = useState(defaultFocus);
  const activeDate = focusedDate.startsWith(prefix) ? focusedDate : defaultFocus;
  const cells = monthGridCells(month);
  const visible = cells[35].getMonth() === monthIndex ? 42 : 35;
  const focusedItems = perPerson
    .map((e) => ({ ...e, hit: e.byDate.get(activeDate) }))
    .filter((e): e is typeof e & { hit: NonNullable<typeof e.hit> } => Boolean(e.hit));
  const singleStats = chosen.length === 1 ? monthAbsenceStats(chosen[0].planning.days, chosen[0].group, year, monthIndex) : null;

  return (
    <div className="cm-b">
      <div className="cm-gs" role="group" aria-label="Choisir un ou plusieurs collègues">
        {([1, 2, 3] as const).map((group) => {
          const members = sorted.filter((p) => p.group === group);
          if (!members.length) return null;
          return (
            <div className="cm-g" key={group}>
              <span className="cm-gl"><b className={`group-${group}`} aria-hidden="true">{group}</b>Groupe {group}</span>
              <div className="cm-p">
                {members.map((person) => {
                  const active = selectedIds.includes(person.id);
                  return <button key={person.id} type="button" className={`cm-ch${active ? " active" : ""}`} style={{ "--c": colorById.get(person.id) } as CSSProperties} aria-pressed={active} onClick={() => onToggle(person.id)}><i aria-hidden="true" />{monthLabel(person)}</button>;
                })}
              </div>
            </div>
          );
        })}
        {others.length > 1 ? <div className="cm-p"><button type="button" className={`cm-ch all${allChosen ? " active" : ""}`} aria-pressed={allChosen} onClick={onSelectAll}>Tous</button></div> : null}
      </div>

      {!chosen.length ? (
        <p className="cm-em">Sélectionnez un ou plusieurs collègues ci-dessus.</p>
      ) : chosen.length === 1 && singleStats ? (
        <>
          <div className="cm-s">
            <span><strong>{monthLabel(chosen[0])}</strong> · Groupe {chosen[0].group}</span>
            <span className="cm-bg">{singleStats.totalDays > 0 ? `${singleStats.periods} période${singleStats.periods > 1 ? "s" : ""} · ${singleStats.totalDays.toLocaleString("fr-FR")} j d’absence` : "Aucune absence"}</span>
          </div>
          <MonthGrid planning={chosen[0].planning} view={month} trim />
        </>
      ) : (
        <>
          <div className="colleague-calendar" role="group" aria-label={`Absences comparées, ${colleagueMonthTitle(month)}`}>
            {MONTH_WEEKDAYS.map((day) => <strong className="colleague-weekday" key={day}>{day}</strong>)}
            {cells.slice(0, visible).map((date) => {
              const key = dateKey(date);
              if (date.getMonth() !== monthIndex) return <div key={key} className="colleague-day outside" aria-hidden="true" />;
              const kind = getDayInfo(date, baseGroup).kind;
              const hits = perPerson.filter((e) => e.byDate.has(key));
              const isToday = key === todayKey;
              const isSelected = key === activeDate;
              return (
                <button
                  key={key}
                  type="button"
                  className={`colleague-day cm-c ${kind}${isToday ? " today" : ""}${isSelected ? " is-selected" : ""}`}
                  aria-pressed={isSelected}
                  aria-label={`${tomorrowDateFormatter.format(date)}${hits.length ? ` : ${hits.map((h) => monthLabel(h.person)).join(", ")}` : ", aucune absence"}`}
                  onClick={() => setFocusedDate(key)}
                >
                  {isToday ? <i className="colleague-today-dot" aria-hidden="true" /> : null}
                  <span>{date.getDate()}</span>
                  {hits.length ? <span className="cm-bars" aria-hidden="true">{hits.map((h) => <i key={h.person.id} style={{ "--c": h.color } as CSSProperties} className={h.byDate.get(key)?.status === "partial" ? "is-half" : undefined} />)}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="cm-d" aria-live="polite">
            <div className="cm-dh">
              <span>{tomorrowDateFormatter.format(new Date(`${activeDate}T12:00:00`)).replace(/^./, (c) => c.toUpperCase())}</span>
              <small>{focusedItems.length ? `${focusedItems.length} absent${focusedItems.length > 1 ? "s" : ""}` : "Aucune absence"}</small>
            </div>
            {focusedItems.length ? focusedItems.map(({ person, color, hit }) => (
              <div className="cm-dr" key={person.id}>
                <span><strong className="cm-tag" style={{ "--c": color } as CSSProperties}>{monthLabel(person)}</strong> · Gr. {person.group}</span>
                {hit.status === "partial" ? <small>{hit.halfMoment === "morning" ? "½ j matin" : hit.halfMoment === "afternoon" ? "½ j après-midi" : "½ journée"}</small> : null}
              </div>
            )) : <p className="cm-em">Aucune absence ce jour.</p>}
          </div>
        </>
      )}

      <p className="colleague-privacy-reminder">Les absences sont volontairement affichées sans leur motif.</p>
    </div>
  );
}

function MonthGrid({ planning, view, trim = false }: { planning: SharedColleaguePlanning; view: Date; trim?: boolean }) {
  const cells = monthGridCells(view);
  const visible = trim && cells[35].getMonth() !== view.getMonth() ? 35 : 42;
  const sharedDay = (key: string) => planning.days.find((day) => day.date === key);
  return (
    <div className="colleague-calendar" role="group" aria-label={`Planning de ${planning.owner.displayName}, ${colleagueMonthTitle(view)}`}>
      {MONTH_WEEKDAYS.map((day) => <strong className="colleague-weekday" key={day}>{day}</strong>)}
      {cells.slice(0, visible).map((date) => {
        const key = dateKey(date);
        const currentMonth = date.getMonth() === view.getMonth();
        if (!currentMonth) return <div key={key} className="colleague-day outside" aria-hidden="true" />;
        const today = key === dateKey(new Date());
        const info = getDayInfo(date, planning.group);
        const shared = sharedDay(key);
        const onLeave = shared?.status === "absence";
        const partial = shared?.status === "partial";
        const kind = shared?.status === "rest" ? "off" : shared?.status === "training" ? "training" : shared?.status === "work" ? "work" : info.kind;
        const halfClass = partial ? ` half-${shared.halfMoment || "unknown"}` : "";
        const absenceLabel = partial
          ? shared.halfMoment === "morning"
            ? "1/2 journée · matin"
            : shared.halfMoment === "afternoon"
              ? "1/2 journée · après-midi"
              : "1/2 journée"
          : "Absent";
        return (
          <div key={key} className={`colleague-day ${kind}${onLeave ? " absent" : ""}${halfClass}${today ? " today" : ""}`} aria-current={today ? "date" : undefined}>
            {today ? <i className="colleague-today-dot" aria-hidden="true" /> : null}
            <span>{date.getDate()}</span>
            {onLeave || partial ? <small>{absenceLabel}</small> : <small>{kind === "work" ? "Travail" : kind === "training" ? "Formation" : "Repos"}</small>}
          </div>
        );
      })}
    </div>
  );
}

export function ColleaguePlanningPage({ demoMode, initialName, accountId = "", getOwnPresence, ownGroup, isAdmin = false }: Props) {
  // Le dernier état connu s'affiche d'emblée ; la lecture du serveur le met à
  // jour ensuite sans vider le tableau.
  const [cached] = useState(() => demoMode ? null : readColleagueBoardCache(accountId));
  const [data, setData] = useState<ColleagueDirectory | null>(demoMode ? demoDirectory : cached?.directory ?? null);
  const [name, setName] = useState(initialName || (demoMode ? demoDirectory.self.displayName : cached?.directory.self.displayName ?? ""));
  const [query, setQuery] = useState("");
  const [directoryLoading, setDirectoryLoading] = useState(!demoMode && !cached);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<SharedColleaguePlanning | null>(null);
  const [view, setView] = useState(() => startOfMonth(new Date()));
  const [receivedPlannings, setReceivedPlannings] = useState<Record<string, SharedColleaguePlanning>>(() => cached?.plannings ?? {});
  const [planningRefresh, setPlanningRefresh] = useState(0);
  const directoryRead = useRef(false);
  const planningsRef = useRef(receivedPlannings);
  planningsRef.current = receivedPlannings;
  const [boardOffset, setBoardOffset] = useState(1);
  // La semaine s'ouvre d'abord : on y voit d'un coup qui est là les prochains jours.
  const [boardMode, setBoardMode] = useState<"day" | "week" | "month">("week");
  const [boardMonth, setBoardMonth] = useState(() => startOfMonth(new Date()));
  const [monthSelectedIds, setMonthSelectedIds] = useState<string[]>([]);
  // « Plannings reçus » se replie par défaut ; son état survit à l'ouverture
  // d'un planning puis au retour à la liste.
  const [receivedOpen, setReceivedOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // « Partager mon planning » et « Les 3 groupes de collègues » depuis
  // « Liste des raccourcis » : leur fenêtre s'ouvre directement.
  useHelpTarget((target) => {
    if (target === "colleague-share") setShareOpen(true);
    else if (target === "colleague-groups") setGroupsOpen(true);
    // Depuis « Mon profil » : les réglages du partage, sauf s'ils sont déjà
    // affichés dans la page (première visite, nom pas encore inscrit).
    else if (target === "colleague-settings") setSettingsOpen(true);
    else return false;
    return true;
  });
  const [weekOffset, setWeekOffset] = useState(0);
  const [tomorrowFailed, setTomorrowFailed] = useState<string[]>([]);
  const [tomorrowAttempt, setTomorrowAttempt] = useState(0);
  const [commonDaysOpen, setCommonDaysOpen] = useState(false);
  // Première visite : l'aide et le profil sont visibles d'emblée. Ensuite, une
  // fois inscrit, ils se rangent dans « Réglages du partage ».
  const [firstVisit] = useState(() => {
    if (typeof window === "undefined") return true;
    try { return window.localStorage.getItem("planning:colleague-guide-seen") !== "1"; } catch { return true; }
  });

  useEffect(() => {
    try { window.localStorage.setItem("planning:colleague-guide-seen", "1"); } catch {}
  }, []);

  const refresh = useCallback(async () => {
    if (demoMode) {
      setDirectoryLoading(false);
      return;
    }
    try {
      const next = await getColleagueDirectory();
      setData(next);
      // La première lecture suffit à charger les plannings ; les suivantes les relisent.
      if (directoryRead.current) setPlanningRefresh((value) => value + 1);
      directoryRead.current = true;
      setName((current) => current || next.self.displayName);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Le partage est indisponible.");
    } finally { setDirectoryLoading(false); }
  }, [demoMode]);

  useEffect(() => { void refresh(); }, [refresh]);
  // Le dernier état connu est gardé : inutile de tout relire chaque minute.
  // On relit au retour sur l'application (au plus une fois par minute) et
  // après un enregistrement réussi, ce qui épargne batterie et données.
  useEffect(() => {
    if (demoMode) return;
    let lastRead = Date.now();
    const update = () => {
      lastRead = Date.now();
      void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRead > 60_000) update();
    };
    const onSync = (event: Event) => {
      if ((event as CustomEvent<{ status?: string }>).detail?.status === "saved") update();
    };
    window.addEventListener("calendar-sync", onSync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("calendar-sync", onSync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [demoMode, refresh]);

  const mutate = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      if (demoMode) {
        if (payload.action === "set-profile" && data) {
          const displayName = String(payload.displayName || "").trim();
          setData({ ...data, self: { ...data.self, displayName, visible: payload.visible === true } });
        } else if (payload.action === "disable-sharing" && data) {
          setData({ ...data, self: { ...data.self, visible: false }, incoming: [], outgoing: [] });
          setSelected(null);
        } else if (payload.action === "block-person" && data) {
          const person = data.directory.find((item) => item.userId === payload.userId);
          if (person) setData({ ...data, directory: data.directory.filter((item) => item.userId !== person.userId), blocked: [...data.blocked, person] });
        } else if (payload.action === "unblock-person" && data) {
          const person = data.blocked.find((item) => item.userId === payload.userId);
          if (person) setData({ ...data, blocked: data.blocked.filter((item) => item.userId !== person.userId), directory: [...data.directory, person].sort((a, b) => a.displayName.localeCompare(b.displayName, "fr")) });
        } else if (payload.action === "share" && data) {
          const colleague = data.directory.find((item) => item.userId === payload.viewerId);
          if (colleague) setData({ ...data, outgoing: [...data.outgoing.filter((share) => share.viewerId !== colleague.userId), {
            ownerId: data.self.userId, viewerId: colleague.userId, ownerName: data.self.displayName,
            viewerName: colleague.displayName, status: "pending", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          }] });
        } else if (payload.action === "remove-access" && data) {
          setData({ ...data, incoming: data.incoming.filter((share) => share.ownerId !== payload.ownerId) });
          if (selected?.owner.userId === payload.ownerId) setSelected(null);
        } else if (payload.action === "revoke" && data) {
          setData({ ...data, outgoing: data.outgoing.filter((share) => share.viewerId !== payload.viewerId) });
        }
      } else setData(await updateColleagueSharing(payload));
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "L’action n’a pas pu être enregistrée.");
    } finally { setBusy(false); }
  };

  const confirmAction = useConfirm();
  const confirmMutation = (message: string, payload: Record<string, unknown>) => {
    void confirmAction(message).then((ok) => { if (ok) void mutate(payload); });
  };

  const openPlanning = async (ownerId: string) => {
    setBusy(true);
    try {
      const planning = demoMode ? demoPlanning : await getSharedColleaguePlanning(ownerId);
      setSelected(planning);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Ce planning est indisponible.");
    } finally { setBusy(false); }
  };

  // Depuis le tableau, le planning déjà lu s'ouvre aussitôt sur le mois regardé.
  const openFromBoard = (ownerId: string, date: Date) => {
    setView(startOfMonth(date));
    const known = receivedPlannings[ownerId];
    if (known) setSelected(known);
    else void openPlanning(ownerId);
  };

  const directory = useMemo(() => {
    if (!data) return [];
    const sharedIds = new Set(data.outgoing.map((share) => share.viewerId));
    return data.directory
      .filter((item) => matchesSearch(item.displayName, query))
      .sort((first, second) => {
        const sharingPriority = Number(sharedIds.has(second.userId)) - Number(sharedIds.has(first.userId));
        return sharingPriority || first.displayName.localeCompare(second.displayName, "fr");
      });
  }, [data, query]);
  const received = useMemo(() => data?.incoming.filter(isReadableShare) || [], [data?.incoming]);
  const savedName = data?.self.displayName || "";
  const nameChanged = name.trim() !== savedName;
  // L'utilisateur figure aussi dans « Qui travaille demain ? », dans son groupe.
  const boardDate = colleagueBoardDate(boardOffset);
  const tomorrowSummaries: Record<string, { status: TomorrowStatus; group: number; post: WorkPost | "" }> = Object.fromEntries(
    Object.entries(receivedPlannings).map(([ownerId, planning]) => [ownerId, sharedPlanningTomorrowSummary(planning, boardDate)]),
  );
  const selfPresence = getOwnPresence ? getOwnPresence(boardDate) : null;
  const selfTomorrow = selfPresence && ownGroup ? { status: personalTomorrowStatus(selfPresence), group: ownGroup, post: selfPresence.workPost ?? ("" as const) } : null;
  const selfName = data?.self.displayName || name.trim() || "Vous";
  // Dans les plannings, le prénom ou le surnom suffit : le premier mot du nom
  // public, avec l'initiale du nom si deux collègues partagent le prénom.
  const shortNames = planningFirstNames([
    { id: "self", name: selfName },
    ...received.map((share) => ({ id: share.ownerId, name: share.ownerName })),
  ]);

  // Les plannings déjà affichés restent en place pendant leur relecture : le
  // tableau ne se vide plus à chaque rafraîchissement de l'annuaire.
  const receivedKey = received.map((share) => share.ownerId).join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: receivedKey résume `received` ; tomorrowAttempt et planningRefresh relancent les lectures.
  useEffect(() => {
    setTomorrowFailed([]);
    const ids = new Set(received.map((share) => share.ownerId));
    setReceivedPlannings((current) => Object.fromEntries(Object.entries(current).filter(([ownerId]) => ids.has(ownerId))));
    if (!received.length) return;
    let cancelled = false;
    for (const share of received) void (async () => {
      try {
        const planning = demoMode ? demoPlanning : await getSharedColleaguePlanning(share.ownerId);
        if (!cancelled) setReceivedPlannings((current) => ({ ...current, [share.ownerId]: planning }));
      } catch {
        // Un planning déjà connu reste affiché ; seul un planning jamais lu est signalé.
        if (!cancelled && !planningsRef.current[share.ownerId]) setTomorrowFailed((failed) => [...failed, share.ownerId]);
      }
    })();
    return () => { cancelled = true; };
  }, [demoMode, receivedKey, tomorrowAttempt, planningRefresh]);

  useEffect(() => {
    if (demoMode || !data) return;
    writeColleagueBoardCache(accountId, { directory: data, plannings: receivedPlannings });
  }, [accountId, data, demoMode, receivedPlannings]);

  useEffect(() => {
    if (selected) window.scrollTo({ top: 0, behavior: "smooth" });
  }, [selected]);

  if (selected) return (
    <section className="colleague-sharing-page">
      {error ? <p className="colleague-error" role="alert">{error}</p> : null}
      <section className="colleague-card colleague-planning-view">
        <div className="colleague-planning-heading"><div><p className="eyebrow">Planning partagé</p><h2>{planningFirstName(selected.owner.displayName)}</h2></div><button className="secondary" type="button" onClick={() => setSelected(null)}>Retour à mes collègues</button></div>
        <div className="colleague-month-nav"><button className="period-step" type="button" aria-label="Mois précédent" onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1, 12))}>{PREV_ICON}</button><strong><span>{MONTHS[view.getMonth()]}</span><i aria-hidden="true" /><span>{view.getFullYear()}</span></strong><button className="period-step" type="button" aria-label="Mois suivant" onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1, 12))}>{NEXT_ICON}</button></div>
        {/* Seuls les jours en commun : le planning annuel du collègue, absences
            comprises, ne se télécharge plus. */}
        {getOwnPresence ? <section className={`colleague-planning-tools${commonDaysOpen ? " is-comparing" : ""}`} aria-label="Outils du planning partagé">
          <div className="colleague-planning-tools-heading"><span>Outils du mois</span><small>{MONTHS[view.getMonth()]} {view.getFullYear()}</small></div>
          <div className="colleague-planning-tool-actions">
            <button className={`colleague-planning-tool common${commonDaysOpen ? " active" : ""}`} type="button" aria-expanded={commonDaysOpen} onClick={() => setCommonDaysOpen((current) => !current)}><span className="colleague-planning-tool-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm8-1a3 3 0 1 0 0-6M2 20c0-3.3 2.7-6 6-6s6 2.7 6 6m1-6c3.3 0 6 2.2 6 5" /></svg></span><span><strong>Nos jours en commun</strong><small>Comparer nos présences</small></span></button>
          </div>
        </section> : null}
        {commonDaysOpen && getOwnPresence ? <CommonDaysPanel planning={selected} view={view} getOwnPresence={getOwnPresence} /> : null}
        <MonthGrid planning={selected} view={view} />
        <p className="colleague-privacy-reminder">Les absences sont volontairement affichées sans leur motif.</p>
      </section>
    </section>
  );

  // Une fois inscrit, l'aide et le profil ne servent plus qu'à l'occasion :
  // ils rejoignent la liste de ce qu'on ouvre rarement.
  const settingsCollapsed = Boolean(data?.self.visible && !firstVisit);
  const howItWorksCard = (
      <section className="colleague-card colleague-how-it-works" aria-labelledby="colleague-how-title">
        {/* Les trois étapes restent toujours affichées : rien à déplier. */}
        <header className="colleague-how-header">
          <p className="eyebrow" id="colleague-how-title">Comment ça marche</p>
        </header>
        <ol id="colleague-how-content">
          <li><span>1</span><p><strong>Avant de vous inscrire</strong><small>Consultez les noms de l’annuaire et bloquez discrètement une personne si nécessaire.</small></p></li>
          <li><span>2</span><p><strong>Envoyez une invitation</strong><small>Le collègue est prévenu par e-mail et dans l’application, puis choisit d’accepter ou de refuser.</small></p></li>
          <li><span>3</span><p><strong>Gardez le contrôle</strong><small>Le destinataire peut supprimer son accès et vous pouvez arrêter la diffusion à tout moment.</small></p></li>
        </ol>
      </section>
  );
  const toggleVisibility = (label: string) => confirmMutation(
    data?.self.visible
      ? "Masquer votre nom dans l’annuaire ? Vos collègues ne pourront plus vous trouver."
      : `Rendre « ${label} » visible dans l’annuaire ?`,
    { action: "set-profile", displayName: label, visible: !data?.self.visible },
  );
  const profileCard = (
      <section className="colleague-card colleague-profile-card">
        <header className="colleague-profile-card-heading">
          <div><p className="eyebrow">Votre nom dans l’annuaire</p><h3>Être trouvé par mes collègues</h3></div>
          <button
            type="button"
            className={`colleague-directory-visibility${data?.self.visible ? " is-visible" : " is-hidden"}`}
            disabled={busy || !data || name.trim().length < 2}
            aria-pressed={data?.self.visible === true}
            aria-label={data?.self.visible ? "Masquer mon nom dans l’annuaire" : "Afficher mon nom dans l’annuaire"}
            onClick={() => toggleVisibility(name.trim())}
          >
            <i aria-hidden="true" />{data?.self.visible ? "Visible" : "Masqué"}
          </button>
        </header>
        <div className="colleague-profile-row">
          <label className="colleague-profile-field"><span>Nom affiché dans l’annuaire</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} /></label>
          <div className="colleague-profile-actions">
            <button className="colleague-profile-save" type="button" disabled={busy || name.trim().length < 2 || Boolean(data?.self.visible && !nameChanged)} onClick={() => confirmMutation(`Confirmer le nom « ${name.trim()} » dans l’annuaire ?`, { action: "set-profile", displayName: name, visible: true })}>
              {data?.self.visible ? "Modifier" : "Enregistrer"}
            </button>
            {data?.self.visible && !data.canShareWithoutApproval ? <button className="secondary" type="button" disabled={busy} onClick={() => confirmMutation("Confirmer le refus de tous les partages de planning ?", { action: "disable-sharing" })}>Refuser le partage</button> : null}
          </div>
        </div>
        <p className="colleague-profile-privacy"><span aria-hidden="true">✓</span><small>{data?.self.visible ? "Votre nom est visible dans l’annuaire. " : "Votre nom est actuellement masqué. "}Votre adresse e-mail n’est jamais affichée.</small></p>
      </section>
  );
  const settingsCards = <>{howItWorksCard}{profileCard}</>;
  // Le nom sous lequel les collègues vous trouvent, lisible dès l'arrivée.
  const directoryName = data?.self.displayName || name.trim();
  const boardVisible = Boolean(data?.self.visible && received.length);
  const directoryCount = data?.directory.length || 0;
  const now = new Date();
  const isCurrentBoardMonth = boardMonth.getFullYear() === now.getFullYear() && boardMonth.getMonth() === now.getMonth();

  const monthPeople: MonthBoardPerson[] = boardMode !== "month" ? [] : [
    ...received.filter((s) => receivedPlannings[s.ownerId]).map((s) => ({
      id: s.ownerId, name: shortNames[s.ownerId], group: receivedPlannings[s.ownerId].group, planning: receivedPlannings[s.ownerId],
    })),
    ...(getOwnPresence && ownGroup ? [{
      id: "self", name: shortNames.self, group: ownGroup, isSelf: true,
      planning: {
        owner: { userId: "self", displayName: shortNames.self }, group: ownGroup,
        days: Array.from({ length: new Date(boardMonth.getFullYear(), boardMonth.getMonth() + 1, 0, 12).getDate() }, (_, i) => {
          const d = new Date(boardMonth.getFullYear(), boardMonth.getMonth(), i + 1, 12);
          return { date: dateKey(d), ...getOwnPresence(d) };
        }),
      },
    }] : []),
  ];
  const validIds = new Set(monthPeople.map((p) => p.id));
  const effectiveMonthSelectedIds = monthSelectedIds.filter((id) => validIds.has(id));
  const toggleMonthPerson = (id: string) => setMonthSelectedIds(effectiveMonthSelectedIds.includes(id)
    ? effectiveMonthSelectedIds.filter((i) => i !== id)
    : [...effectiveMonthSelectedIds, id]);
  const selectAllMonthColleagues = () => {
    const ids = monthPeople.filter((p) => !p.isSelf).map((p) => p.id);
    setMonthSelectedIds(ids.every((id) => effectiveMonthSelectedIds.includes(id)) ? [] : ids);
  };
  const returnBtn = boardMode === "day" && boardOffset !== 0
    ? { label: "Aujourd’hui", aria: "Revenir à aujourd’hui", onClick: () => setBoardOffset(0) }
    : boardMode === "week" && weekOffset !== 0
      ? { label: "Cette semaine", aria: "Revenir à cette semaine", onClick: () => setWeekOffset(0) }
      : boardMode === "month" && !isCurrentBoardMonth
        ? { label: "Ce mois-ci", aria: "Revenir à ce mois-ci", onClick: () => setBoardMonth(startOfMonth(new Date())) }
        : null;
  const stepCfg = boardMode === "day"
    ? { prev: "Jour précédent", next: "Jour suivant", noPrev: boardOffset <= 0, noNext: boardOffset >= BOARD_MAX_OFFSET, onPrev: () => setBoardOffset((v) => Math.max(0, v - 1)), onNext: () => setBoardOffset((v) => Math.min(BOARD_MAX_OFFSET, v + 1)) }
    : boardMode === "week"
      ? { prev: "Semaine précédente", next: "Semaine suivante", noPrev: weekOffset <= BOARD_MIN_WEEK_OFFSET, noNext: weekOffset >= BOARD_MAX_WEEK_OFFSET, onPrev: () => setWeekOffset((v) => Math.max(BOARD_MIN_WEEK_OFFSET, v - 1)), onNext: () => setWeekOffset((v) => Math.min(BOARD_MAX_WEEK_OFFSET, v + 1)) }
      : { prev: "Mois précédent", next: "Mois suivant", noPrev: false, noNext: false, onPrev: () => setBoardMonth((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1, 12)), onNext: () => setBoardMonth((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1, 12)) };

  return (
    <section className={`colleague-sharing-page${boardVisible ? " has-board" : ""}`}>
      {error ? <p className="colleague-error" role="alert">{error}</p> : null}

      <header className={`colleague-sharing-intro colleague-share-disclosure${settingsCollapsed ? " is-compact" : ""}`}>
        <p className="eyebrow">Partage privé</p>
        <h2>Planning des collègues</h2>
        <div className="colleague-intro-body">
          <div className="colleague-identity">
            <span className="colleague-identity-avatar" aria-hidden="true">{directoryName.charAt(0).toLocaleUpperCase("fr") || "?"}</span>
            <span className="colleague-identity-copy">
              <small>Votre nom dans l’annuaire</small>
              <span className="colleague-identity-name">
                <strong>{directoryName || "Nom à choisir"}</strong>
              </span>
            </span>
            {/* Visibilité et réglages, côte à côte : à droite sur grand écran,
                sur une ligne pleine largeur sous le nom sur téléphone. */}
            <span className="colleague-identity-actions">
              {/* La pastille est aussi l'interrupteur : un clic masque votre nom
                  de l'annuaire, un autre le rend de nouveau visible. */}
              {data ? <button
                type="button"
                className={`colleague-identity-status${data.self.visible ? " is-visible" : ""}`}
                disabled={busy || directoryName.length < 2}
                aria-label={data.self.visible ? "Visible dans l’annuaire : masquer mon nom" : "Masqué dans l’annuaire : afficher mon nom"}
                title={data.self.visible ? "Masquer mon nom dans l’annuaire" : "Afficher mon nom dans l’annuaire"}
                onClick={() => toggleVisibility(directoryName)}
              >
                {data.self.visible ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg> : null}
                {data.self.visible ? "Visible" : "Masqué"}
              </button> : null}
              {/* Une fois inscrit, les réglages s'ouvrent d'ici ; avant, ils sont
                  affichés dans la page. */}
              {settingsCollapsed ? <button className="colleague-identity-edit" type="button" aria-haspopup="dialog" aria-label="Modifier mon nom dans l’annuaire" onClick={() => setSettingsOpen(true)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                <span className="colleague-identity-edit-text">Modifier</span>
              </button> : null}
            </span>
          </div>
          <p>Vous ne partagez que vos jours de présence et d’absence : vos notes, votre paie et le reste restent privés.</p>
        </div>
      </header>

      {/* Ce qui sert chaque jour vient en premier : qui travaille, jour par jour. */}
      {boardVisible ? <section className="colleague-card colleague-tomorrow colleague-day-board" aria-labelledby="colleague-tomorrow-title">
        <header className="colleague-tomorrow-heading">
          <div>
            <p className="eyebrow">En un coup d’œil</p>
            <h4 id="colleague-tomorrow-title">{boardMode === "day" ? colleagueBoardTitle(boardOffset) : boardMode === "week" ? colleagueWeekTitle(weekOffset) : colleagueMonthTitle(boardMonth)}</h4>
            {returnBtn ? (
              <button className="colleague-today-step" type="button" aria-label={returnBtn.aria} title={returnBtn.aria} onClick={returnBtn.onClick}>
                {TARGET_ICON}
                {returnBtn.label}
              </button>
            ) : null}
          </div>
          <div className="colleague-day-steps">
            <button className="period-step" type="button" aria-label={stepCfg.prev} disabled={stepCfg.noPrev} onClick={stepCfg.onPrev}>{PREV_ICON}</button>
            <button className="period-step" type="button" aria-label={stepCfg.next} disabled={stepCfg.noNext} onClick={stepCfg.onNext}>{NEXT_ICON}</button>
          </div>
        </header>
        {/* Un jour pour savoir qui est là ; une semaine pour préparer un échange ;
            un mois libre pour voir les congés d'un ou plusieurs collègues. */}
        <div className="colleague-board-toolbar">
          {/* Une pastille glisse d'un choix à l'autre. */}
          <div className="colleague-board-mode" role="group" aria-label="Affichage" data-mode={boardMode}>
            <button type="button" className={boardMode === "day" ? "active" : ""} aria-pressed={boardMode === "day"} onClick={() => setBoardMode("day")}>Jour</button>
            <button type="button" className={boardMode === "week" ? "active" : ""} aria-pressed={boardMode === "week"} onClick={() => setBoardMode("week")}>Semaine</button>
            <button type="button" className={boardMode === "month" ? "active" : ""} aria-pressed={boardMode === "month"} onClick={() => setBoardMode("month")}>Mois</button>
          </div>
          <button className="colleague-groups-open" type="button" aria-haspopup="dialog" onClick={() => setGroupsOpen(true)}>
            <span className="colleague-groups-open-label">Liste des 3 groupes</span>
            <span className="colleague-groups-open-badges" aria-hidden="true"><b className="group-1">1</b><b className="group-2">2</b><b className="group-3">3</b></span>
          </button>
        </div>
        {received.some((share) => !tomorrowSummaries[share.ownerId] && !tomorrowFailed.includes(share.ownerId)) ? <div className="colleague-tomorrow-pending" role="status"><span className="colleague-loading-spinner" aria-hidden="true" /> Analyse des plannings en cours…</div> : null}
        {boardMode === "month" ? <ColleagueMonthBoard
          month={boardMonth}
          people={monthPeople}
          selectedIds={effectiveMonthSelectedIds}
          onToggle={toggleMonthPerson}
          onSelectAll={selectAllMonthColleagues}
          ownGroup={ownGroup}
        /> : boardMode === "week" ? <ColleagueWeekTable
          days={colleagueWeekDays(weekOffset)}
          rows={[
            ...(getOwnPresence && ownGroup ? [{ id: "self", name: shortNames.self, group: ownGroup, isSelf: true, statusFor: (date: Date) => personalTomorrowStatus(getOwnPresence(date)), postFor: (date: Date) => getOwnPresence(date).workPost ?? "", halfBaseFor: (date: Date) => halfDayBase(ownGroup, date, getOwnPresence(date).workPost) }] : []),
            ...received.filter((share) => receivedPlannings[share.ownerId]).map((share) => ({
              id: share.ownerId,
              name: shortNames[share.ownerId],
              group: receivedPlannings[share.ownerId].group,
              isSelf: false,
              statusFor: (date: Date) => sharedPlanningDayStatus(receivedPlannings[share.ownerId], date),
              postFor: (date: Date) => sharedPlanningWorkPost(receivedPlannings[share.ownerId], date),
              halfBaseFor: (date: Date) => sharedPlanningHalfBase(receivedPlannings[share.ownerId], date),
              onOpen: () => openFromBoard(share.ownerId, colleagueWeekDays(weekOffset)[0]),
            })),
          ]}
        /> : <>
        {/* Sur téléphone le tableau défile : il doit pouvoir recevoir le focus pour défiler au clavier. */}
        <div className="colleague-tomorrow-table-shell" role="region" aria-label="Disponibilités du jour choisi" tabIndex={0}>
          <table className="colleague-tomorrow-table">
            <caption className="colleague-tomorrow-caption">Disponibilités des collègues par groupe</caption>
            <thead>
              <tr>
                <th scope="col">Collègue</th>
                <th scope="col">Disponibilité</th>
              </tr>
            </thead>
            <tbody>
              {([1, 2, 3] as const).map((group) => {
                const groupShares = received.filter((share) => tomorrowSummaries[share.ownerId]?.group === group);
                const selfHere = selfTomorrow?.group === group;
                const groupCount = groupShares.length + (selfHere ? 1 : 0);
                if (!groupCount) return null;
                return <Fragment key={group}>
                  <tr className={`colleague-tomorrow-group group-${group}`}><th scope="rowgroup" colSpan={2}><span className="colleague-tomorrow-group-label"><b aria-hidden="true">{group}</b>Groupe {group}</span><small>{groupCount} collègue{groupCount > 1 ? "s" : ""}</small></th></tr>
                  {selfHere && selfTomorrow ? <tr className={`colleague-tomorrow-row is-self status-${tomorrowStatusTone(selfTomorrow.status)}`}><td><strong>{shortNames.self}</strong></td><td><span className={`colleague-tomorrow-status ${tomorrowStatusTone(selfTomorrow.status)}${selfTomorrow.status === "Travail" && selfTomorrow.post ? " on-post" : ""}`}><i aria-hidden="true" />{dayStatusLabel(selfTomorrow.status, selfTomorrow.post)}</span></td></tr> : null}
                  {groupShares.map((share) => {
                    const summary = tomorrowSummaries[share.ownerId]!;
                    return <tr className={`colleague-tomorrow-row status-${tomorrowStatusTone(summary.status)}`} key={share.ownerId}>
                      <td><strong><button type="button" className="colleague-row-open" onClick={() => openFromBoard(share.ownerId, boardDate)} aria-label={`Voir le planning de ${shortNames[share.ownerId]}`}>{shortNames[share.ownerId]}</button></strong></td>
                      <td><span className={`colleague-tomorrow-status ${tomorrowStatusTone(summary.status)}${summary.status === "Travail" && summary.post ? " on-post" : ""}`}><i aria-hidden="true" />{dayStatusLabel(summary.status, summary.post)}</span></td>
                    </tr>;
                  })}
                </Fragment>;
              })}
            </tbody>
          </table>
        </div>
        </>}
        {tomorrowFailed.length > 0 ? (
          <div className="colleague-tomorrow-error">
            <p role="status">Planning indisponible : {received.filter((share) => tomorrowFailed.includes(share.ownerId)).map((share) => shortNames[share.ownerId]).join(", ")}.</p>
            <button type="button" onClick={() => setTomorrowAttempt((value) => value + 1)}>Réessayer</button>
          </div>
        ) : null}
      </section> : null}

      {/* À la première visite, ou tant qu'on n'est pas inscrit, l'aide et le
          profil restent dépliés, juste sous ce qui sert chaque jour. */}
      {/* Sur grand écran, ce qui accompagne le tableau forme une colonne à sa
          droite ; ailleurs, cette colonne s'efface et tout reste empilé. */}
      <div className="colleague-side">
      {settingsCollapsed ? null : settingsCards}

      <button className="colleague-card colleague-share-open" type="button" aria-haspopup="dialog" onClick={() => setShareOpen(true)}>
        <span className="colleague-share-open-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M10 14 21 3M21 3l-6.5 18-3.5-7-7-3.5z" /></svg>
        </span>
        <span className="colleague-share-open-copy">
          <strong>Partager mon planning</strong>
          <small>{directoryCount} collègue{directoryCount > 1 ? "s" : ""} disponible{directoryCount > 1 ? "s" : ""} dans l’annuaire</small>
        </span>
        <svg className="colleague-share-open-go" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
      </button>

      <details className="colleague-card colleague-received-card" aria-busy={directoryLoading} open={receivedOpen} onToggle={(event) => setReceivedOpen(event.currentTarget.open)}>
        <summary className="colleague-received-heading">
          <div><p className="eyebrow">Accès reçus</p><h3>Plannings reçus</h3></div>
          <span title={`${received.length} planning${received.length > 1 ? "s" : ""} reçu${received.length > 1 ? "s" : ""}`}>{directoryLoading ? "…" : received.length}</span>
          <svg className="colleague-received-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </summary>
        <p className="colleague-received-intro">Ouvrez le planning complet d’un collègue.</p>
        {directoryLoading ? <div className="colleague-received-loading" role="status"><span className="colleague-loading-spinner" aria-hidden="true" /><span>Actualisation de vos plannings partagés…</span></div> : data?.self.visible ? <>
          <div className="colleague-list">
            {received.map((share) => <div className="colleague-received-person" key={share.ownerId}><span className="colleague-received-avatar" aria-hidden="true">{share.ownerName.charAt(0).toLocaleUpperCase("fr")}</span><span className="colleague-received-copy"><strong>{share.ownerName}</strong><small>Planning partagé avec vous</small></span><div className="colleague-inline-actions"><button type="button" disabled={busy} onClick={() => void openPlanning(share.ownerId)}>Voir</button><button className="secondary compact" type="button" disabled={busy} onClick={() => confirmMutation(`Supprimer votre accès au planning de ${share.ownerName} ?`, { action: "remove-access", ownerId: share.ownerId })}>Supprimer l’accès</button></div></div>)}
            {!received.length ? <p>Aucun planning partagé pour le moment.</p> : null}
          </div>
        </> : <p>Inscrivez-vous dans l’annuaire pour consulter les plannings reçus.</p>}
      </details>

      {/* Sans le tableau « Qui travaille ? », les groupes restent ici. */}
      {!demoMode && !boardVisible ? <section className="colleague-card colleague-more-list" aria-label="Équipe">
        <ColleagueGroupsDirectory groups={data?.groups} isAdmin={isAdmin} />
      </section> : null}

      {data?.blocked.length ? <section className="colleague-card"><p className="eyebrow">Noms bloqués</p><h3>Gérer mes blocages</h3><p>Ces personnes ne peuvent pas vous trouver ni vous envoyer leur planning.</p><div className="colleague-list">{data.blocked.map((person) => <div key={person.userId}><strong>{person.displayName}</strong><button className="secondary" type="button" disabled={busy} onClick={() => confirmMutation(`Débloquer ${person.displayName} ?`, { action: "unblock-person", userId: person.userId })}>Débloquer</button></div>)}</div></section> : null}
      </div>

      {settingsOpen && settingsCollapsed ? <ColleagueDialog id="colleague-settings-title" eyebrow="Partage privé" title="Réglages du partage" className="colleague-settings-dialog" onClose={() => setSettingsOpen(false)}>
        {error ? <p className="colleague-error" role="alert">{error}</p> : null}
        {profileCard}
        {howItWorksCard}
      </ColleagueDialog> : null}
      {/* Ouverte par « Liste des 3 groupes » du tableau, ou depuis « Liste des
          raccourcis » même quand le tableau n'est pas affiché. */}
      {groupsOpen ? <ColleagueGroupsDialog
        groups={demoMode ? demoGroups : data?.groups}
        isAdmin={isAdmin && !demoMode}
        onClose={() => setGroupsOpen(false)}
      /> : null}
      {shareOpen ? <ColleagueDialog id="colleague-share-title" eyebrow="Annuaire" title="Partager mon planning" className="colleague-share-dialog" onClose={() => setShareOpen(false)}>
        {error ? <p className="colleague-error" role="alert">{error}</p> : null}
        <div className="colleague-share-content">
          <h3>Choisir un collègue</h3>
          <p>Envoyez votre planning au collègue de votre choix. Il sera prévenu par e-mail et dans l’application.</p>
          <p className="colleague-directory-help"><strong>Annuaire : {data?.directory.length || 0} collègue{(data?.directory.length || 0) > 1 ? "s" : ""}</strong><br />Seuls les noms sont affichés.</p>
          {!data?.self.visible ? <p className="colleague-registration-note">Inscrivez-vous plus haut pour envoyer ou consulter un planning. Vous pouvez déjà bloquer un nom.</p> : null}
          <input className="colleague-search" type="search" aria-label="Rechercher un collègue" placeholder="Rechercher un nom…" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className="colleague-list">
          {directory.map((person) => {
            const existing = data?.outgoing.find((share) => share.viewerId === person.userId);
            return (
              <div className={`colleague-person-row${data?.self.visible ? " is-registered" : ""}`} key={person.userId}>
                <span className="colleague-person-name">
                  <span aria-hidden="true">{person.displayName.charAt(0).toLocaleUpperCase("fr")}</span>
                  <strong>{person.displayName}</strong>
                </span>
                <div className={`colleague-directory-actions${existing ? " has-shared-planning" : ""}`}>
                  {data?.self.visible ? existing ? (
                    <>
                      <span className="colleague-shared-status">Planning partagé</span>
                      <button className="compact colleague-stop-sharing" type="button" disabled={busy} onClick={() => confirmMutation(`Arrêter la diffusion de votre planning à ${person.displayName} ?`, { action: "revoke", viewerId: person.userId })}>Arrêter la diffusion</button>
                    </>
                  ) : (
                    <button className="colleague-invite" type="button" disabled={busy} onClick={() => confirmMutation(`Envoyer votre planning à ${person.displayName} ?`, { action: "share", viewerId: person.userId })}>Envoyer</button>
                  ) : null}
                  <button className="compact colleague-block" type="button" disabled={busy} onClick={() => confirmMutation(`Bloquer ${person.displayName} ? Cette personne ne pourra plus vous trouver ni partager son planning avec vous.`, { action: "block-person", userId: person.userId })}>Bloquer</button>
                </div>
              </div>
            );
          })}
          {data && !directory.length ? <p>Aucun collègue ne correspond à cette recherche.</p> : null}
          </div>
        </div>
      </ColleagueDialog> : null}
    </section>
  );
}
