import type { CSSProperties, Dispatch, SetStateAction } from "react";
import { ChoicePicker } from "./ChoicePicker";
import type { ManualYearAdjustments } from "./appModel";
import {
  HALF_MOMENT_OPTIONS,
  LEAVE_ALLOWANCES,
  TYPE_COLORS,
  TYPE_LABELS,
  s,
  type HalfMoment,
  type LeaveType,
} from "./planningLogic";

const parseDraftNumber = (raw: string) => Math.max(0, Number(raw.replace(",", ".")) || 0);
const formatDraftNumber = (value: number) => String(Math.round(value * 2) / 2);

export function ManualAdjustmentsDialog({
  open,
  year,
  draft,
  setDraft,
  saving,
  onClose,
  onSave,
}: {
  open: boolean;
  year: number;
  draft: Record<keyof ManualYearAdjustments, string>;
  setDraft: Dispatch<
    SetStateAction<Record<keyof ManualYearAdjustments, string>>
  >;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!open) return null;
  const totalDays =
    parseDraftNumber(draft.annualUsed) +
    parseDraftNumber(draft.rttUsed) +
    parseDraftNumber(draft.fractionUsed);
  const totalSundays =
    parseDraftNumber(draft.sundayLeaveJanJun) +
    parseDraftNumber(draft.sundayLeaveJulSep) +
    parseDraftNumber(draft.sundayLeaveOctNov) +
    parseDraftNumber(draft.sundayLeaveDec);
  const hasValues = totalDays > 0 || totalSundays > 0;
  const summaryParts = [
    totalDays > 0 ? `${totalDays.toLocaleString("fr-FR")} jour${s(totalDays)} de congé` : "",
    totalSundays > 0 ? `${totalSundays.toLocaleString("fr-FR")} dimanche${s(totalSundays)}` : "",
  ].filter(Boolean);

  const stepField = (key: keyof ManualYearAdjustments, delta: number, max: number) =>
    setDraft((current) => {
      const next = Math.min(max, Math.max(0, parseDraftNumber(current[key]) + delta));
      return { ...current, [key]: formatDraftNumber(next) };
    });

  const resetAll = () =>
    setDraft({
      annualUsed: "0",
      rttUsed: "0",
      fractionUsed: "0",
      sundayLeaveJanJun: "0",
      sundayLeaveJulSep: "0",
      sundayLeaveOctNov: "0",
      sundayLeaveDec: "0",
    });

  return (
    <div
      className="modal-backdrop manual-adjustments-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal-card manual-adjustments-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-adjustments-title"
      >
        <header className="manual-adjustments-head">
          <button className="modal-close" type="button" onClick={onClose} aria-label="Fermer">
            ×
          </button>
          <span className="step-label">Reprise sans dates</span>
          <h2 id="manual-adjustments-title">Absences déjà prises en {year}</h2>
          <p className="manual-adjustments-intro">
            Indiquez uniquement ce qui n’est pas déjà dans le planning : les nouvelles demandes s’y ajoutent ensuite automatiquement.
          </p>
        </header>

        <div className="manual-adjustments-body">
          {hasValues ? (
            <div className="manual-adjustments-live" role="status">
              <span>
                <strong>Repris :</strong> {summaryParts.join(" · ")}
              </span>
              <button type="button" className="manual-adjustments-reset" onClick={resetAll}>
                Tout remettre à 0
              </button>
            </div>
          ) : null}

          <section className="manual-adjustment-section">
            <div className="manual-adjustment-heading">
              <span aria-hidden="true">1</span>
              <div>
                <h3>Jours déjà pris sans date</h3>
                <p>Déduits directement de vos soldes {year}.</p>
              </div>
            </div>
            <div className="manual-leave-inputs">
              {([
                ["annualUsed", "Congés annuels", "Journées ou ½ journées", TYPE_COLORS.annual, LEAVE_ALLOWANCES.annual, 0.5],
                ["rttUsed", "RTT", "Journées entières", TYPE_COLORS.rtt, LEAVE_ALLOWANCES.rtt, 1],
                ["fractionUsed", "Fractionnement", "Journées entières", TYPE_COLORS.fraction, LEAVE_ALLOWANCES.fraction, 1],
              ] as const).map(([key, label, hint, color, allowance, step]) => {
                const value = parseDraftNumber(draft[key]);
                return (
                  <div
                    key={key}
                    className={`manual-counter-row${value > 0 ? " is-active" : ""}`}
                    style={{ "--row-accent": color } as CSSProperties}
                  >
                    <label className="manual-counter-label" htmlFor={`manual-${key}`}>
                      <strong>{label}</strong>
                      <small>{hint}</small>
                    </label>
                    <div className="manual-stepper">
                      <button
                        type="button"
                        className="manual-step-btn"
                        disabled={value <= 0}
                        aria-label={`Retirer ${step.toLocaleString("fr-FR")} jour de ${label}`}
                        onClick={() => stepField(key, -step, allowance)}
                      >
                        −
                      </button>
                      <span className="manual-number-field">
                        <input
                          id={`manual-${key}`}
                          type="number"
                          min="0"
                          max={allowance}
                          step="0.5"
                          inputMode="decimal"
                          value={draft[key]}
                          onFocus={(event) => event.currentTarget.select()}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              [key]: event.target.value,
                            }))
                          }
                        />
                        <small aria-hidden="true">j</small>
                      </span>
                      <button
                        type="button"
                        className="manual-step-btn"
                        disabled={value >= allowance}
                        aria-label={`Ajouter ${step.toLocaleString("fr-FR")} jour de ${label}`}
                        onClick={() => stepField(key, step, allowance)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="manual-adjustment-section sunday-adjustment-section">
            <div className="manual-adjustment-heading">
              <span aria-hidden="true">2</span>
              <div>
                <h3>Dimanches posés en congé</h3>
                <p>Retirés des dimanches travaillés avant le calcul de chaque prime.</p>
              </div>
            </div>
            <div className="manual-sunday-inputs">
              {([
                ["sundayLeaveJanJun", "Janvier à juin", "Prime de juillet"],
                ["sundayLeaveJulSep", "Juillet à septembre", "Prime d’octobre"],
                ["sundayLeaveOctNov", "Octobre à novembre", "Prime de décembre"],
                ["sundayLeaveDec", "Décembre", `Prime de janvier ${year + 1}`],
              ] as const).map(([key, period, pay]) => {
                const value = parseDraftNumber(draft[key]);
                return (
                  <div
                    key={key}
                    className={`manual-counter-row manual-sunday-row${value > 0 ? " is-active" : ""}`}
                  >
                    <label className="manual-sunday-period" htmlFor={`manual-${key}`}>
                      <strong>{period}</strong>
                      <small>→ {pay}</small>
                    </label>
                    <div className="manual-stepper">
                      <button
                        type="button"
                        className="manual-step-btn"
                        disabled={value <= 0}
                        aria-label={`Retirer 1 dimanche de ${period.toLowerCase()}`}
                        onClick={() => stepField(key, -1, 53)}
                      >
                        −
                      </button>
                      <span className="manual-number-field">
                        <input
                          id={`manual-${key}`}
                          type="number"
                          min="0"
                          max="53"
                          step="1"
                          inputMode="numeric"
                          value={draft[key]}
                          onFocus={(event) => event.currentTarget.select()}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              [key]: event.target.value,
                            }))
                          }
                          aria-label={`Dimanches posés de ${period.toLowerCase()}`}
                        />
                        <small aria-hidden="true">dim.</small>
                      </span>
                      <button
                        type="button"
                        className="manual-step-btn"
                        disabled={value >= 53}
                        aria-label={`Ajouter 1 dimanche de ${period.toLowerCase()}`}
                        onClick={() => stepField(key, 1, 53)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="manual-sunday-help">
              Les dimanches couverts par un congé daté dans l’application sont déjà comptés : ne les ajoutez pas ici.
            </p>
          </section>
        </div>

        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            Annuler
          </button>
          <button className="save-button" type="button" onClick={onSave} disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer et recalculer"}
          </button>
        </div>
      </section>
    </div>
  );
}

export function RangeLeaveDialog({
  open,
  leaveType,
  setLeaveType,
  halfMoment,
  setHalfMoment,
  onClose,
  onStartSelection,
}: {
  open: boolean;
  leaveType: LeaveType;
  setLeaveType: Dispatch<SetStateAction<LeaveType>>;
  halfMoment: HalfMoment;
  setHalfMoment: Dispatch<SetStateAction<HalfMoment>>;
  onClose: () => void;
  onStartSelection: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal-card range-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="range-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Fermer">
          ×
        </button>
        <span className="step-label">Mon planning</span>
        <h2 id="range-title">Ajouter une période de congés</h2>
        <p>
          Choisissez le type de congé, puis sélectionnez une ou plusieurs dates
          directement dans le calendrier.
        </p>
        {leaveType === "other" ? (
          <div className="request-option-groups manual-leave-options">
            <section className="request-option-group">
              <h3>Divers</h3>
              <div className="type-tabs">
                <button
                  type="button"
                  className="active"
                  style={{ "--type-color": TYPE_COLORS.other } as CSSProperties}
                >
                  <i />
                  {TYPE_LABELS.other}
                </button>
              </div>
              <p className="request-help">Sans effet sur la paie ni sur les soldes.</p>
            </section>
          </div>
        ) : (
          <div className="request-option-groups manual-leave-options">
            {([
              ["Congés courants", ["annual", "half", "rtt"]],
              ["Autres congés", ["fraction", "childcare", "exceptional", "cet"]],
            ] as Array<[string, LeaveType[]]>).map(([label, types]) => (
              <section className="request-option-group" key={label}>
                <h3>{label}</h3>
                <div className="type-tabs" role="group" aria-label={label}>
                  {types.map((type) => (
                    <button
                      type="button"
                      className={leaveType === type ? "active" : ""}
                      style={{ "--type-color": TYPE_COLORS[type] } as CSSProperties}
                      onClick={() => setLeaveType(type)}
                      key={type}
                    >
                      <i />
                      {TYPE_LABELS[type]}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
        {leaveType === "half" && (
          <>
            <div className="leave-type-field">
              <span>Moitié de journée</span>
              <ChoicePicker
                value={halfMoment}
                options={HALF_MOMENT_OPTIONS}
                onChange={setHalfMoment}
                ariaLabel="Choisir le matin ou l’après-midi"
                className="leave-type-picker"
              />
            </div>
          </>
        )}
        <div className="modal-actions range-create-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            Annuler
          </button>
          <button className="save-button" type="button" onClick={onStartSelection}>
            Sélectionner dans le calendrier
          </button>
        </div>
      </section>
    </div>
  );
}
