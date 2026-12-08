import type { Dispatch, SetStateAction } from "react";
import { ClockTimePicker } from "./ClockTimePicker";
import { euros } from "./appModel";
import { mecenatPayment, mecenatRateLabels, mecenatRatesFor, regularisationWhen } from "./mecenat";
import { minutesLabel, nextPayPeriod, overtimeRangeRecoveryPreview, type OvertimeDisposition } from "./overtime";
import { MONTHS, getDayInfo } from "./planningLogic";

type MecenatDraft = { date: string; start: string; end: string };
type MecenatCalculation = {
  dayMinutes: number;
  nightMinutes: number;
  grossAmountCents: number;
};

export function MecenatDialog({
  open,
  draft,
  setDraft,
  calculation,
  warnings = [],
  saving,
  onClose,
  onSave,
}: {
  open: boolean;
  draft: MecenatDraft;
  setDraft: Dispatch<SetStateAction<MecenatDraft>>;
  calculation: MecenatCalculation | null;
  /** Amplitude, repos de 11 h ou lundis non respectés ; l’inscription reste
   *  possible. */
  warnings?: string[];
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!open) return null;
  // Le barème du jour de la vacation : plages et taux de l'arrêté en vigueur.
  const rates = mecenatRatesFor(draft.date);
  const rateLabels = mecenatRateLabels(rates);
  // Ce que versera la paie du mois suivant, la majoration de 22 h à minuit
  // attendant sa régularisation.
  const pay = /^\d{4}-\d{2}-\d{2}$/.test(draft.date) ? nextPayPeriod(draft.date) : null;
  const payment = calculation && pay
    ? mecenatPayment({ ...draft, grossAmountCents: calculation.grossAmountCents, payYear: pay.year, payMonth: pay.month })
    : null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal-card overtime-modal mecenat-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mecenat-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Fermer">
          ×
        </button>
        <span className="step-label">Heures et mécénats</span>
        <h2 id="mecenat-title">Déclarer un mécénat</h2>
        <p>
          Indiquez les horaires : Planning Solo sépare automatiquement le taux de
          base et le taux majoré, y compris après minuit.
        </p>
        <div className="overtime-form">
          <label>
            <span>Date du mécénat</span>
            <input
              type="date"
              value={draft.date}
              onChange={(event) =>
                setDraft((current) => ({ ...current, date: event.target.value }))
              }
            />
          </label>
          <div className="overtime-time-grid">
            <ClockTimePicker label="Heure de début" value={draft.start} allowEmpty onChange={(value) => setDraft((current) => ({ ...current, start: value }))} />
            <ClockTimePicker label="Heure de fin" value={draft.end} allowEmpty onChange={(value) => setDraft((current) => ({ ...current, end: value }))} />
          </div>
          <p className="mecenat-next-month-note">
            Le paiement sera automatiquement intégré à la paie du mois suivant.
          </p>
          {warnings.length ? (
            <section className="mecenat-rule-alert" role="note" aria-live="polite">
              <strong>Ce mécénat ne respecte pas le temps de travail</strong>
              <ul>
                {warnings.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
              <small>Vous pouvez tout de même vous inscrire.</small>
            </section>
          ) : null}
          {calculation ? (
            <section className="mecenat-preview" aria-live="polite">
              <div>
                <span>{rateLabels.day}</span>
                <strong>
                  {euros(rates.dayRateCents / 100)}/h brut
                </strong>
              </div>
              <div>
                <span>{rateLabels.night}</span>
                <strong>
                  {euros(rates.nightRateCents / 100)}/h brut
                </strong>
              </div>
              <p>
                <span>Total brut</span>
                <strong>{euros(calculation.grossAmountCents / 100)}</strong>
              </p>
              <small className="mecenat-rate-source">Barème de l’{rates.source}</small>
              {payment?.pendingCents && pay ? (
                <small className="mecenat-pending-preview">
                  Sur la paie {/^[aeiou]/.test(MONTHS[pay.month]) ? "d’" : "de "}{MONTHS[pay.month]} : {euros(payment.paidCents / 100)}. Les{" "}
                  {euros(payment.pendingCents / 100)} de majoration de 22 h à minuit attendront{" "}
                  {regularisationWhen(draft.date)}.
                </small>
              ) : null}
            </section>
          ) : draft.start && draft.end ? (
            <p className="allowance-note warn">
              Les heures de début et de fin doivent être différentes.
            </p>
          ) : null}
        </div>
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            Annuler
          </button>
          <button
            className="save-button"
            type="button"
            onClick={onSave}
            disabled={saving || !calculation}
          >
            {saving ? "Enregistrement…" : "Enregistrer le mécénat"}
          </button>
        </div>
      </section>
    </div>
  );
}

type OvertimeDraft = {
  date: string;
  start: string;
  end: string;
  disposition: OvertimeDisposition | "";
};

/** Ce que des heures « à payer » rapporteront, annoncé avant l'enregistrement. */
export type OvertimePayPreview = {
  ready: boolean;
  amount: number;
  payYear: number;
  payMonth: number;
  highRateMinutes: number;
  cappedMinutes: number;
  capMinutes: number;
  partTime: boolean;
  /** Sans date encore : montant d'un jour de semaine ordinaire. */
  dateless?: boolean;
};

export function OvertimeDialog({
  open,
  draft,
  setDraft,
  saving,
  group,
  payPreview = null,
  onClose,
  onSave,
}: {
  open: boolean;
  draft: OvertimeDraft;
  setDraft: Dispatch<SetStateAction<OvertimeDraft>>;
  saving: boolean;
  group: number;
  payPreview?: OvertimePayPreview | null;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!open) return null;
  const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(draft.date)
    ? new Date(`${draft.date}T12:00:00`)
    : null;
  const selectedDay = selectedDate ? getDayInfo(selectedDate, group) : null;
  const sundayOrHoliday = Boolean(
    selectedDate && (selectedDate.getDay() === 0 || selectedDay?.holiday),
  );
  /* La même règle que le calcul enregistré, appliquée à chaque jour
     réellement parcouru : une plage qui passe minuit tombe sur le lendemain,
     qui n'est pas forcément un dimanche comme la veille. */
  const dayIsSundayOrHoliday = (key: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const day = new Date(`${key}T12:00:00`);
    return day.getDay() === 0 || Boolean(getDayInfo(day, group).holiday);
  };
  const recoveryPreview = overtimeRangeRecoveryPreview(
    draft.date,
    draft.start,
    draft.end,
    dayIsSundayOrHoliday,
  );
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal-card overtime-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="overtime-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Fermer">
          ×
        </button>
        <span className="step-label">Ma paie et mes récupérations</span>
        <h2 id="overtime-title">Déclarer des heures supplémentaires</h2>
        <p>Saisissez la date et les horaires, puis choisissez leur destination.</p>
        <div className="overtime-form">
          <label>
            <span>Date</span>
            <input
              type="date"
              value={draft.date}
              onChange={(event) =>
                setDraft((current) => ({ ...current, date: event.target.value }))
              }
            />
            <small className={sundayOrHoliday ? "overtime-special-day-note" : undefined}>
              {sundayOrHoliday
                ? `Tarif dimanche/jour férié reconnu automatiquement${selectedDay?.holiday ? ` : ${selectedDay.holiday}` : ""}.`
                : "Le tarif dimanche/jour férié est appliqué automatiquement selon la date."}
            </small>
          </label>
          <div className="overtime-time-grid overtime-range-card">
            <strong className="overtime-time-title">Horaires effectués</strong>
            <ClockTimePicker label="Heure de début" value={draft.start} allowEmpty onChange={(value) => setDraft((current) => ({ ...current, start: value }))} />
            <ClockTimePicker label="Heure de fin" value={draft.end} allowEmpty onChange={(value) => setDraft((current) => ({ ...current, end: value }))} />
          </div>
          <fieldset className="overtime-choice-field disposition-choice">
            <legend>Que faire de ces heures ?</legend>
            <div className="overtime-destination-grid">
              <button
                type="button"
                className={draft.disposition === "paid" ? "active paid" : "paid"}
                onClick={() =>
                  setDraft((current) => ({ ...current, disposition: "paid" }))
                }
              >
                <strong>À payer</strong>
                <span>Ajoutées à la paie du mois suivant</span>
              </button>
              <button
                type="button"
                className={
                  draft.disposition === "recovery" ? "active recovery" : "recovery"
                }
                onClick={() =>
                  setDraft((current) => ({ ...current, disposition: "recovery" }))
                }
              >
                <strong>À récupérer</strong>
                <span>1 h travaillée = 1 h 15 · dimanche et férié 1 h 40 · nuit 2 h</span>
              </button>
            </div>
            {draft.disposition === "paid" && payPreview ? (
              <p className="overtime-recovery-preview overtime-pay-preview">
                <strong>
                  {payPreview.ready ? <b>≈ {euros(payPreview.amount)} brut</b> : <b>Montant à estimer</b>}
                  {payPreview.dateless
                    ? <span> · un jour de semaine</span>
                    : <span> · paie de {MONTHS[payPreview.payMonth]} {payPreview.payYear}</span>}
                </strong>
                <small>
                  {!payPreview.ready
                    ? "Renseignez votre traitement dans Ma paie pour estimer le montant."
                    : payPreview.partTime
                      ? "Temps partiel : payées au taux horaire d’un temps plein, sans majoration."
                      : payPreview.dateless
                      ? "Indiquez la date pour le mois de paie : un dimanche ou un jour férié est mieux payé."
                      : payPreview.highRateMinutes
                        ? `${minutesLabel(payPreview.highRateMinutes)} au-delà des 14 premières heures du mois : majorées à 1,27 au lieu de 1,25.`
                        : "Majorées à 1,25 jusqu’à 14 h dans le mois, puis à 1,27 ; dimanche, férié et nuit en plus."}
                  {payPreview.cappedMinutes && !payPreview.dateless
                    ? ` ${minutesLabel(payPreview.cappedMinutes)} au-delà du plafond de ${minutesLabel(payPreview.capMinutes)} du mois : déclarées mais non payées.`
                    : ""}
                </small>
              </p>
            ) : null}
            {draft.disposition === "recovery" && recoveryPreview ? (
              <p className="overtime-recovery-preview">
                {/* Même formulation que l'historique : c'est le gain qu'on
                    cherche, le total vient ensuite entre parenthèses. */}
                <strong>
                  {minutesLabel(recoveryPreview.workedMinutes)} travaillées
                  <span aria-hidden="true"> → </span>
                  <b>
                    {minutesLabel(
                      recoveryPreview.creditedMinutes - recoveryPreview.workedMinutes,
                    )}{" "}
                    gagnées ({minutesLabel(recoveryPreview.creditedMinutes)})
                  </b>
                </strong>
                <small>
                  Saisissez vos heures réelles : la majoration est ajoutée ici.
                </small>
              </p>
            ) : null}
          </fieldset>
        </div>
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            Annuler
          </button>
          <button className="save-button" type="button" onClick={onSave} disabled={saving}>
            {saving ? "Enregistrement…" : "Enregistrer les heures"}
          </button>
        </div>
      </section>
    </div>
  );
}

type SolidarityDraft = {
  hours: string;
  minutes: string;
  basis: "credited" | "worked";
};

export function SolidarityHoursDialog({
  open,
  draft,
  setDraft,
  saving,
  onClose,
  onSave,
}: {
  open: boolean;
  draft: SolidarityDraft;
  setDraft: Dispatch<SetStateAction<SolidarityDraft>>;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="modal-card overtime-modal solidarity-hours-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="solidarity-hours-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Fermer">
          ×
        </button>
        <span className="step-label">Solde de récupération</span>
        <h2 id="solidarity-hours-title">Ajouter des heures manuellement</h2>
        <p>Le total accumulé au fil des années, ajouté à votre solde.</p>
        {/* Un seul cas : le solde déjà calculé, majoration comprise. Le
            saisir en heures brutes le ferait compter sans sa majoration. */}
        <p className="solidarity-hours-explain">
          Indiquez le nombre d’heures <b>déjà calculé, majoration comprise</b> : par
          exemple, 3 h faites en journée comptent pour 3 h 45. Il est ajouté
          tel quel à votre solde.
        </p>
        <div className="overtime-form overtime-duration-grid solidarity-duration-grid">
          <label>
            <span>Heures</span>
            <input
              type="number"
              min="0"
              max="10000"
              step="0.25"
              inputMode="decimal"
              value={draft.hours}
              onChange={(event) =>
                setDraft((current) => ({ ...current, hours: event.target.value }))
              }
              autoFocus
            />
          </label>
          <label>
            <span>Minutes</span>
            <input
              type="number"
              min="0"
              max="59"
              step="5"
              inputMode="numeric"
              value={draft.minutes}
              onChange={(event) =>
                setDraft((current) => ({ ...current, minutes: event.target.value }))
              }
            />
          </label>
        </div>
        <p className="solidarity-hours-note">
          Ajouté tel quel, sans nouvelle majoration. Supprimable ensuite dans l’historique.
        </p>
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onClose}>
            Annuler
          </button>
          <button className="save-button" type="button" onClick={onSave} disabled={saving}>
            {saving ? "Enregistrement…" : "Ajouter au solde"}
          </button>
        </div>
      </section>
    </div>
  );
}
