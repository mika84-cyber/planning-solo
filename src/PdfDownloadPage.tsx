import { type CSSProperties, type Dispatch, type ReactNode, type SetStateAction, useEffect, useState } from "react";
import { ChoicePicker } from "./ChoicePicker";
import { GROUP_OPTIONS, YEAR_OPTIONS, workedHolidaysYearRange } from "./planningLogic";
import "./pdfDownloadPage.css";

type PdfScope = "selected" | "all" | "my-leaves" | "worked-holidays" | "ics";
type PdfDocEntry = readonly [PdfScope, string, string, string, string];

/** Couleurs des groupes, les mêmes que dans le choix du groupe. */
const GROUP_TONES: Record<number, string> = { 1: "#3069b4", 2: "#298b69", 3: "#ca772b" };

const DOC_ICONS: Record<PdfScope, ReactNode> = {
  selected: <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4m6-4v4" /></svg>,
  all: (
    <svg viewBox="0 0 24 24" className="pdf-doc-icon-groups">
      <rect x="4" y="4.5" width="16" height="4" rx="2" style={{ fill: GROUP_TONES[1] }} />
      <rect x="4" y="10" width="16" height="4" rx="2" style={{ fill: GROUP_TONES[2] }} />
      <rect x="4" y="15.5" width="16" height="4" rx="2" style={{ fill: GROUP_TONES[3] }} />
    </svg>
  ),
  "my-leaves": <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.5m0 14v2.5M2.5 12H5m14 0h2.5M5.3 5.3l1.8 1.8m9.8 9.8 1.8 1.8m0-13.4-1.8 1.8m-9.8 9.8-1.8 1.8" /></svg>,
  "worked-holidays": <svg viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5Z" /></svg>,
  ics: <svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4m6-4v4M9 15l2 2 4-4" /></svg>,
};

/** Les années d'un PDF : l'année en cours et les deux suivantes en
 *  pastilles (jamais avant la première année du calendrier), les autres dans
 *  « Plus ». */
export function pdfYears(today = new Date()) {
  const first = Math.max(YEAR_OPTIONS[0].value, today.getFullYear());
  return {
    pills: [first, first + 1, first + 2],
    more: YEAR_OPTIONS.filter((option) => option.value > first + 2),
  };
}

type PdfDownloadPageProps = {
  narrowScreen: boolean;
  year: number;
  /** Votre groupe : celui du PDF au départ, et celui de « Mon planning avec
   *  congés ». Le groupe choisi ici ne sert qu'au PDF et ne le change pas. */
  group: number;
  showSchoolVacations: boolean;
  exporting: PdfScope | null;
  onYearChange: (year: number) => void;
  onShowSchoolVacationsChange: Dispatch<SetStateAction<boolean>>;
  onExport: (scope: PdfScope, includeSchoolVacations: boolean, pdfGroup: number) => void;
};

export function PdfDownloadPage({
  year,
  group,
  showSchoolVacations,
  exporting,
  onYearChange,
  onShowSchoolVacationsChange,
  onExport,
}: PdfDownloadPageProps) {
  const holidayYears = workedHolidaysYearRange();
  const years = pdfYears();
  // Le groupe du PDF part du vôtre et le suit s'il change ailleurs, mais le
  // choisir ici ne touche pas à votre groupe.
  const [pdfGroup, setPdfGroup] = useState(group);
  useEffect(() => setPdfGroup(group), [group]);

  const pdfDocs: readonly PdfDocEntry[] = [
    ["my-leaves", "Mon planning avec mes congés", `Groupe ${group} · vos congés et absences`, "1 p.", "#a4532f"],
    ["selected", pdfGroup === group ? "Mon planning sans congés" : `Planning du groupe ${pdfGroup}, sans congés`, `Groupe ${pdfGroup} · le cycle de travail seul`, "1 p.", GROUP_TONES[pdfGroup]],
    ["all", "Planning des 3 groupes", `Groupes 1, 2 et 3 · une page par groupe · ${year}${showSchoolVacations ? " · vacances" : ""}`, "3 p.", "#4a5a78"],
    ["worked-holidays", "Fériés travaillés par groupe", `${holidayYears.firstYear}–${holidayYears.lastYear} · pour échanger un férié entre groupes`, "1 p.", "#8a4f9e"],
  ];
  const icsDoc: PdfDocEntry = [
    "ics",
    "Mon agenda téléphone",
    `Groupe ${group} · travail, formations, congés et notes · préférer un calendrier dédié`,
    ".ics",
    "#1f6f7b",
  ];

  const renderPdfCard = ([scope, title, detail, pageCount, tone]: PdfDocEntry) => (
    <button
      key={scope}
      type="button"
      className={`pdf-doc pdf-doc-card pdf-doc-${scope}`}
      style={{ "--doc-tone": tone } as CSSProperties}
      disabled={exporting !== null}
      onClick={() => onExport(scope, scope === "worked-holidays" ? false : showSchoolVacations, pdfGroup)}
    >
      <span className="pdf-doc-top">
        <span className="pdf-doc-icon" aria-hidden="true">{DOC_ICONS[scope]}</span>
        <span className="pdf-doc-download" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19h14" /></svg>
          <span className="pdf-doc-pages">{pageCount}</span>
        </span>
      </span>
      <span className="pdf-doc-copy">
        <strong>{exporting === scope ? "Création…" : title}</strong>
        <small>{detail}</small>
      </span>
    </button>
  );

  const renderIcsBanner = ([scope, title, detail, pageCount, tone]: PdfDocEntry) => (
    <button
      key={scope}
      type="button"
      className={`pdf-doc pdf-doc-banner pdf-doc-${scope}`}
      style={{ "--doc-tone": tone } as CSSProperties}
      disabled={exporting !== null}
      onClick={() => onExport(scope, showSchoolVacations, pdfGroup)}
    >
      <span className="pdf-doc-icon" aria-hidden="true">{DOC_ICONS[scope]}</span>
      <span className="pdf-doc-copy">
        <strong>{exporting === scope ? "Création…" : title}</strong>
        <small>{detail}</small>
      </span>
      <span className="pdf-doc-download" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19h14" /></svg>
        <span className="pdf-doc-pages">{pageCount}</span>
      </span>
    </button>
  );

  return (
    <section className="pdf-download-screen" id="planning-pdf" aria-labelledby="pdf-download-title">
      <div className="native-screen-heading pdf-download-intro">
        <span className="step-label">Plannings &amp; agenda</span>
        <h2 id="pdf-download-title">Télécharger les plannings (PDF et agenda)</h2>
      </div>
      {/* Un bandeau de réglages sobre, une grille 2x2 de cartes PDF à
          liseré de couleur, puis un bandeau dédié à l'agenda téléphone. */}
      <section className="pdf-quick-settings" aria-label="Réglages du PDF">
        <div className="pdf-quick-setting pdf-quick-year">
          <span>Année</span>
          <div className="pdf-year-pills" role="group" aria-label="Année du PDF">
            {years.pills.map((value) => (
              <button
                key={value}
                type="button"
                className={year === value ? "active" : undefined}
                aria-pressed={year === value}
                onClick={() => onYearChange(value)}
              >
                {value}
              </button>
            ))}
            <ChoicePicker
              value={years.more.some((option) => option.value === year) ? year : ""}
              options={years.more}
              onChange={onYearChange}
              ariaLabel="Autre année du PDF"
              placeholder="Plus"
              className={`pdf-year-more${years.more.some((option) => option.value === year) ? " active" : ""}`}
              portal
            />
          </div>
        </div>
        <div className="pdf-quick-row">
          <div className="pdf-quick-setting pdf-quick-group">
            <span>Groupe</span>
            <div className="pdf-group-pills" role="group" aria-label="Groupe du PDF">
              {GROUP_OPTIONS.map(({ value }) => (
                <button
                  key={value}
                  type="button"
                  className={pdfGroup === value ? "active" : undefined}
                  style={{ "--pill-tone": GROUP_TONES[value] } as CSSProperties}
                  aria-pressed={pdfGroup === value}
                  aria-label={`Groupe ${value}`}
                  onClick={() => setPdfGroup(value)}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <div className="pdf-quick-setting pdf-quick-vacation">
            <button
              type="button"
              role="switch"
              className={`pdf-vac-switch${showSchoolVacations ? " active" : ""}`}
              aria-checked={showSchoolVacations}
              aria-label="Vacances scolaires sur le PDF"
              onClick={() => onShowSchoolVacationsChange((current) => !current)}
            >
              <span>Vacances</span>
              <span className="pdf-vac-track" aria-hidden="true"><i /></span>
            </button>
          </div>
        </div>
      </section>
      <section className="pdf-doc-grid" aria-label="Documents à créer">
        <div className="pdf-doc-group">
          <div className="pdf-doc-group-head">
            <h3>Plannings PDF à imprimer</h3>
            <span className="pdf-doc-group-meta pdf-doc-group-meta-accent">
              {`${year}${showSchoolVacations ? " · avec vacances" : ""}`}
            </span>
          </div>
          <div className="pdf-doc-cards">
            {pdfDocs.map(renderPdfCard)}
          </div>
        </div>
        <div className="pdf-doc-group">
          <div className="pdf-doc-group-head">
            <h3>Agenda téléphone</h3>
            <span className="pdf-doc-group-meta">Apple · Google · Outlook</span>
          </div>
          {renderIcsBanner(icsDoc)}
        </div>
      </section>
    </section>
  );
}
