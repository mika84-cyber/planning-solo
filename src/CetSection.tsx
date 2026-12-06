import { lazy, Suspense, useMemo, useState } from "react";
import type { PayStatus } from "./appModel";
import type { CetFormKind, CetFundingRecord } from "./CetFormDialog";
import { useHelpTarget } from "./helpTargets";

// La saisie des formulaires CET ne sert qu'à l'ouverture d'un formulaire :
// elle est chargée à ce moment-là, pour alléger l'ouverture de l'application.
const CetFormDialog = lazy(() => import("./CetFormDialog").then((module) => ({ default: module.CetFormDialog })));
import { ofPayMonth } from "./deductionPayMonth";
import {
  CET_INDEMNITY_RATES,
  CET_OPERATION_LABELS,
  CET_SOURCE_LABELS,
  CET_WORK_RULES,
  cetAvailableWholeDays,
  cetBalance,
  cetBalanceError,
  cetDepositableDays,
  cetDepositEligibility,
  cetDepositsForYear,
  cetDepositWindow,
  cetOptionCapacity,
  cetPayMonthOptions,
  cetSourceDepositCapacity,
  cetYearEndSummary,
  CET_RECIPIENT,
  emptyCetAccount,
  openedCetAccount,
  rememberCetDeclined,
  withCetOperationPayMonth,
  withPlannedCetLeave,
  type CetAccount,
  type CetDepositSource,
  type CetOperationKind,
} from "./cet";

type CetSectionProps = {
  account?: CetAccount;
  status: PayStatus;
  fullName: string;
  signature: string;
  /** Année de référence de la simulation (par défaut l'année en cours). */
  year?: number;
  annualDaysTaken: number;
  plannedLeaveDays: number;
  remaining: { annual: number; rtt: number; fraction: number };
  saving: boolean;
  onSave: (account: CetAccount) => Promise<boolean>;
  onRequestLeave: () => void;
};

const frDate = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

function numberLabel(value: number) {
  return value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
}

export function CetSection({
  account,
  status,
  fullName,
  signature,
  year,
  annualDaysTaken,
  plannedLeaveDays,
  remaining,
  saving,
  onSave,
  onRequestLeave,
}: CetSectionProps) {
  const [draft, setDraft] = useState<CetAccount>(() => account || emptyCetAccount());
  const [initialBalanceInput, setInitialBalanceInput] = useState(() =>
    (account?.initialBalance || "").toString(),
  );
  const [operationOpen, setOperationOpen] = useState(false);
  const [operationKind, setOperationKind] = useState<CetOperationKind>("deposit");
  const [operationSource, setOperationSource] = useState<CetDepositSource>("annual");
  const [operationDate, setOperationDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [operationDays, setOperationDays] = useState("1");
  const [operationNote, setOperationNote] = useState("");
  const [operationPayMonth, setOperationPayMonth] = useState("");
  const [payPickerId, setPayPickerId] = useState<string | null>(null);
  const [payPickerMonth, setPayPickerMonth] = useState("");
  const [error, setError] = useState("");
  const [formKind, setFormKind] = useState<CetFormKind | null>(null);
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false);

  const active = account?.enabled ? account : undefined;
  // « Je n'ai pas de CET » (la carte de l'accueil ou le bouton ci-dessous) :
  // la rubrique le dit et montre les deux suites possibles, demander
  // l'ouverture ou indiquer son solde, au lieu de ressembler à un CET jamais
  // renseigné. Le rappel de l'accueil se tait jusqu'à l'année suivante.
  const declined = account !== undefined && !account.enabled;
  // « Préparer ma demande » du rappel de l'accueil : le formulaire
  // d'alimentation s'ouvre dès que la rubrique est là ; « Pas encore :
  // demander son ouverture », la demande d'ouverture. La page Congés ouvre
  // la fenêtre de la rubrique, qui sert la demande en se montant.
  useHelpTarget((target) => {
    if (target !== "cet-funding" && target !== "cet-opening") return false;
    if (target === "cet-opening") setFormKind("opening");
    else if (active) setFormKind("funding");
    return true;
  });
  const trackedAccount = active
    ? withPlannedCetLeave(active, plannedLeaveDays, new Date().toISOString().slice(0, 10))
    : undefined;
  const summary = trackedAccount ? cetYearEndSummary(trackedAccount, status) : null;
  const activeRule = CET_WORK_RULES[(active || draft).workRule];
  const eligible = cetDepositEligibility(
    annualDaysTaken,
    activeRule.minimumAnnualDaysTaken,
  );
  const wholeDays = cetAvailableWholeDays(remaining);
  const simulationYear = year ?? new Date().getFullYear();
  const depositable = trackedAccount ? cetDepositableDays(trackedAccount, remaining, simulationYear) : null;
  const depositableBySource = depositable?.bySource ?? { annual: 0, rtt: 0, fraction: 0 };
  const maximumDepositable = depositable?.total ?? 0;
  const currentYearDeposits = active
    ? cetDepositsForYear(active, simulationYear)
    : [];
  const depositedFor = (source: CetDepositSource) =>
    currentYearDeposits
      .filter((operation) => operation.source === source)
      .reduce((total, operation) => total + operation.days, 0);
  const currentYearDepositTotal = currentYearDeposits.reduce((total, operation) => total + operation.days, 0);
  const currentYearIndemnityTotal = (active?.operations || [])
    .filter((operation) => operation.kind === "indemnity" && operation.date.startsWith(`${simulationYear}-`))
    .reduce((total, operation) => total + operation.days, 0);
  const formAnnualBalance =
    Math.max(0, Math.floor(remaining.annual + depositedFor("annual"))) +
    Math.max(0, Math.floor(remaining.fraction + depositedFor("fraction")));
  const formRttBalance = Math.max(0, Math.floor(remaining.rtt + depositedFor("rtt")));
  const formBalanceBefore = trackedAccount
    ? Math.max(0, cetBalance(trackedAccount) - currentYearDepositTotal + currentYearIndemnityTotal)
    : 0;
  const history = useMemo(
    () => [...(active?.operations || [])].sort((a, b) => b.date.localeCompare(a.date)),
    [active?.operations],
  );

  async function saveSettings() {
    const problem = cetBalanceError(draft.initialBalance);
    if (problem) {
      setError(problem);
      return;
    }
    const saved = await onSave(openedCetAccount(draft));
    if (saved) setError("");
  }

  async function disableAccount() {
    const saved = await onSave({ ...emptyCetAccount(), enabled: false });
    if (!saved) return;
    rememberCetDeclined(new Date().getFullYear());
    setDraft(emptyCetAccount());
    setInitialBalanceInput("");
    setDisableConfirmOpen(false);
    setOperationOpen(false);
    setError("");
  }

  async function addOperation() {
    if (!active) return;
    const parsed = Number(operationDays.replace(",", "."));
    if (!operationDate || !Number.isInteger(parsed) || parsed === 0 || Math.abs(parsed) > 200) {
      setError("Indiquez une date et un nombre entier de jours différent de zéro.");
      return;
    }
    if (operationKind !== "adjustment" && parsed < 0) {
      setError("Utilisez un nombre positif pour cette opération.");
      return;
    }
    if (operationKind === "deposit" && !eligible.eligible) {
      setError(`L’alimentation est bloquée tant que ${activeRule.minimumAnnualDaysTaken} jours de congés annuels n’ont pas été pris dans l’année pour ce cycle.`);
      return;
    }
    if (operationKind === "deposit") {
      const window = cetDepositWindow(operationDate);
      if (!window.open) {
        setError("L’alimentation doit être enregistrée entre le 15 novembre et le 31 décembre.");
        return;
      }
      const deposits = cetDepositsForYear(active, window.year);
      if (deposits.some((operation) => operation.date !== operationDate)) {
        setError("Une alimentation est déjà enregistrée pour cette année. La demande annuelle doit être faite en une seule fois.");
        return;
      }
      if (deposits.some((operation) => operation.source === operationSource)) {
        setError("Cette origine est déjà comprise dans l’alimentation annuelle enregistrée.");
        return;
      }
      const maximum = cetSourceDepositCapacity(
        active,
        operationSource,
        wholeDays[operationSource],
        operationDate,
      );
      if (parsed > maximum) {
        setError(`Vous pouvez enregistrer au maximum ${numberLabel(maximum)} jour${maximum > 1 ? "s" : ""} depuis cette origine.`);
        return;
      }
    }
    if ((operationKind === "indemnity" || operationKind === "rafp") && parsed > cetOptionCapacity(trackedAccount || active)) {
      setError("Les 15 premiers jours doivent rester disponibles uniquement sous forme de congés.");
      return;
    }
    if (operationKind === "rafp" && status !== "fonctionnaire") {
      setError("L’option RAFP est réservée aux fonctionnaires.");
      return;
    }
    if (operationKind === "leave" && parsed > cetBalance(trackedAccount || active)) {
      setError("Le nombre de jours demandés dépasse le solde CET suivi.");
      return;
    }
    const next: CetAccount = {
      ...active,
      operations: [
        ...active.operations,
        {
          id: `cet-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          date: operationDate,
          kind: operationKind,
          days: parsed,
          source: operationKind === "deposit" ? operationSource : undefined,
          note: operationNote.trim() || undefined,
          ...(operationKind === "indemnity" && operationPayMonth ? { payMonth: operationPayMonth } : {}),
        },
      ],
    };
    if (cetBalance(next) < 0) {
      setError("Cette opération rendrait le solde négatif.");
      return;
    }
    const saved = await onSave(next);
    if (saved) {
      setOperationOpen(false);
      setOperationDays("1");
      setOperationNote("");
      setOperationPayMonth("");
      setError("");
    }
  }

  function syncDepositDefaults(deposits = currentYearDeposits) {
    const usedSources = new Set(deposits.map((operation) => operation.source));
    const nextSource = (["annual", "rtt", "fraction"] as const).find((source) => !usedSources.has(source));
    if (nextSource) setOperationSource(nextSource);
    if (deposits[0]?.date) setOperationDate(deposits[0].date);
  }

  async function recordFunding(record: CetFundingRecord) {
    if (!active) return false;
    const nextOps = [...active.operations];
    const stamp = Date.now();
    let index = 0;
    for (const source of ["rtt", "fraction", "annual"] as const) {
      const days = record.deposits[source];
      if (days > 0) {
        nextOps.push({
          id: `cet-${stamp}-${index++}-${source}`,
          date: record.date,
          kind: "deposit",
          days,
          source,
        });
      }
    }
    if (record.indemnify > 0) {
      nextOps.push({
        id: `cet-${stamp}-${index++}-indemnity`,
        date: record.date,
        kind: "indemnity",
        days: record.indemnify,
      });
    }
    if (nextOps.length === active.operations.length) return true;
    const next: CetAccount = { ...active, operations: nextOps };
    if (cetBalance(next) < 0) return false;
    return onSave(next);
  }

  async function removeOperation(id: string) {
    if (!active) return;
    await onSave({
      ...active,
      operations: active.operations.filter((operation) => operation.id !== id),
    });
  }

  async function saveOperationPayMonth(id: string, payMonth: string | undefined) {
    if (!active) return;
    const saved = await onSave(withCetOperationPayMonth(active, id, payMonth));
    if (saved) setPayPickerId(null);
  }

  return (
    <section className="cet-section open cet-section-static" aria-labelledby="cet-title">
      <div className="cet-heading cet-heading-static">
        <span className="cet-symbol" aria-hidden="true">CET</span>
        <span>
          <span className="step-label">Compte épargne-temps</span>
          <strong id="cet-title">Mon CET</strong>
          <small>{active ? `Solde suivi : ${numberLabel(summary!.balance)} jour${summary!.balance > 1 ? "s" : ""} · alimentation du 15 novembre au 31 décembre` : declined ? "Vous avez répondu « Je n’ai pas de CET »" : "Configurez votre compte à partir de votre relevé RH"}</small>
        </span>
      </div>

      <div className="cet-content">
          {!active ? (
            <div className="cet-settings">
              {declined ? <p className="cet-declined">Pour ouvrir un CET, faites la demande d’ouverture ci-dessous. Si vous en avez déjà un, indiquez le solde de votre relevé RH : l’accueil vous dira ce que vous pouvez y verser.</p> : null}
              <div className="cet-callout">
                <p>Indiquez simplement le solde qui y figure. Vous pourrez ensuite suivre vos jours et préparer vos demandes depuis cette rubrique.</p>
              </div>
              <div className="cet-form-grid">
                <label className="wide">
                  <span>Solde officiel actuel</span>
                  <span className="cet-number-field"><input type="number" min="0" max="200" step="1" placeholder="0" value={initialBalanceInput} onChange={(event) => { const value = event.target.value; setInitialBalanceInput(value); setDraft((current) => ({ ...current, initialBalance: value === "" ? 0 : Number(value) })); }} /><i>jours</i></span>
                </label>
              </div>
              <label className="cet-checkbox">
                <input type="checkbox" checked={draft.legacyCap70} onChange={(event) => setDraft((current) => ({ ...current, legacyCap70: event.target.checked }))} />
                <span>Mon relevé comprend un solde exceptionnel acquis en 2024 au-delà de 60 jours</span>
              </label>
              {error ? <p className="cet-error" role="alert">{error}</p> : null}
              <div className="cet-actions">
                <button className="primary-action cet-opening-request-action" type="button" onClick={() => setFormKind("opening")}>Faire une demande d’ouverture</button>
                <button className="cet-rights-open-action" type="button" disabled={saving} onClick={() => void saveSettings()}>{saving ? "Enregistrement…" : "Mes droits sont déjà ouverts"}</button>
              </div>
            </div>
          ) : (
            <>
              <section className="cet-subsection cet-overview-panel">
                <div className="cet-summary-grid">
                  <div className="cet-balance-main">
                    <div className="cet-balance-top">
                      <div>
                        <span>Solde suivi</span>
                        <strong>{numberLabel(summary!.balance)} <i>jour{summary!.balance > 1 ? "s" : ""}</i></strong>
                      </div>
                      <small>à rapprocher du relevé RH</small>
                    </div>
                    {summary!.balance > 0 ? (
                      <span className="cet-split-bar" aria-hidden="true">
                        {summary!.protectedDays > 0 ? <i className="keep" style={{ flexGrow: summary!.protectedDays }} /> : null}
                        {summary!.optionDays > 0 ? <i className="opt" style={{ flexGrow: summary!.optionDays }} /> : null}
                      </span>
                    ) : null}
                  </div>
                  <div>
                    <span>En congés</span>
                    <strong>{numberLabel(summary!.protectedDays)} <i>j</i></strong>
                    <small>seuil des 15 premiers jours</small>
                  </div>
                  <div>
                    <span>Au choix</span>
                    <strong>{numberLabel(summary!.optionDays)} <i>j</i></strong>
                    <small>
                      {summary!.optionDays > 0
                        ? `${summary!.estimatedIndemnity.toLocaleString("fr-FR")} € brut (${summary!.indemnityRate} €/j)`
                        : status === "fonctionnaire"
                          ? "congés, indemnité ou RAFP"
                          : "congés ou indemnité"}
                    </small>
                  </div>
                </div>
                {plannedLeaveDays > 0 ? <p className="cet-planning-use"><strong>{plannedLeaveDays} jour{plannedLeaveDays > 1 ? "s" : ""} CET</strong> posé{plannedLeaveDays > 1 ? "s" : ""} dans le planning et déjà retiré{plannedLeaveDays > 1 ? "s" : ""} du solde suivi.</p> : null}
              </section>

              <div className="cet-deposit-preview">
                {currentYearDepositTotal > 0 ? (
                  <>
                    <div>
                      <span className="step-label">Alimentation {simulationYear}</span>
                      <h4>Enregistrée ({numberLabel(currentYearDepositTotal)} jour{currentYearDepositTotal > 1 ? "s" : ""})</h4>
                    </div>
                    <p>
                      {currentYearIndemnityTotal > 0
                        ? `Dont ${numberLabel(currentYearIndemnityTotal)} jour${currentYearIndemnityTotal > 1 ? "s" : ""} en indemnisation. Déduit de vos soldes ${simulationYear}.`
                        : `Vos jours déposés sont déduits de vos soldes ${simulationYear}.`}
                    </p>
                  </>
                ) : (
                  <>
                    <div>
                      <span className="step-label">Simulation {simulationYear}</span>
                      <h4>
                        {eligible.eligible
                          ? maximumDepositable > 0
                            ? `Jusqu’à ${maximumDepositable} jour${maximumDepositable > 1 ? "s" : ""} versable${maximumDepositable > 1 ? "s" : ""}`
                            : "Aucun jour versable"
                          : `Encore ${numberLabel(eligible.missingDays)} CA à poser`}
                      </h4>
                    </div>
                    {depositableBySource.annual > 0 || depositableBySource.rtt > 0 || depositableBySource.fraction > 0 ? (
                      <div className="cet-source-pills">
                        {depositableBySource.annual > 0 ? <span>CA <strong>{depositableBySource.annual}</strong></span> : null}
                        {depositableBySource.rtt > 0 ? <span>RTT <strong>{depositableBySource.rtt}</strong></span> : null}
                        {depositableBySource.fraction > 0 ? <span>Fractionnement <strong>{depositableBySource.fraction}</strong></span> : null}
                      </div>
                    ) : null}
                    {eligible.eligible ? (
                      <p>Vous avez pris au moins {activeRule.minimumAnnualDaysTaken} CA · maximum {maximumDepositable} jour{maximumDepositable > 1 ? "s" : ""} selon votre cycle et le plafond.</p>
                    ) : (
                      <p className="cet-warning">Il manque {numberLabel(eligible.missingDays)} jour{eligible.missingDays > 1 ? "s" : ""} de CA pris sur les {activeRule.minimumAnnualDaysTaken} requis.</p>
                    )}
                  </>
                )}
              </div>

              <section className="cet-subsection cet-management-panel">
                <div className="cet-toolbar">
                  <button className="secondary-button" type="button" onClick={onRequestLeave}>Poser un congé CET</button>
                  <button className="secondary-button" type="button" onClick={() => {
                    setError("");
                    setOperationOpen((current) => {
                      const opening = !current;
                      if (opening && operationKind === "deposit") syncDepositDefaults();
                      return opening;
                    });
                  }}>Ajouter une opération</button>
                  <button className="primary-action cet-funding-action" type="button" onClick={() => setFormKind("funding")}>Remplir alimentation / indemnisation</button>
                </div>
                {operationOpen ? (
                  <div className="cet-operation-form">
                  <label><span>Opération</span><select value={operationKind} onChange={(event) => {
                    const nextKind = event.target.value as CetOperationKind;
                    setOperationKind(nextKind);
                    if (nextKind === "deposit") syncDepositDefaults();
                  }}>{Object.entries(CET_OPERATION_LABELS).filter(([kind]) => status === "fonctionnaire" || kind !== "rafp").map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
                  {operationKind === "deposit" ? <label><span>Origine</span><select value={operationSource} onChange={(event) => setOperationSource(event.target.value as CetDepositSource)}>{Object.entries(CET_SOURCE_LABELS).map(([source, label]) => <option key={source} value={source}>{label}</option>)}</select></label> : null}
                  <label><span>Date</span><input type="date" value={operationDate} onChange={(event) => setOperationDate(event.target.value)} /></label>
                  <label><span>Nombre de jours</span><input type="number" step="1" value={operationDays} onChange={(event) => setOperationDays(event.target.value)} /></label>
                  {operationKind === "indemnity" ? (
                    <label>
                      <span>Mois de paie (si connu)</span>
                      <select value={operationPayMonth} onChange={(event) => setOperationPayMonth(event.target.value)}>
                        <option value="">Pas encore connu</option>
                        {cetPayMonthOptions(operationDate, operationPayMonth).map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {operationKind === "deposit" ? <p className="cet-operation-help">Demande annuelle unique (15 novembre – 31 décembre), aussitôt déduite de vos soldes {simulationYear}. Si plusieurs origines sont utilisées, gardez la même date.</p> : null}
                  {operationKind === "adjustment" ? <p className="cet-operation-help">Nombre positif ou négatif (ex. −3) pour corriger le solde CET sans modifier vos soldes de congés.</p> : null}
                  <label className="cet-operation-note"><span>Note (facultatif)</span><input value={operationNote} onChange={(event) => setOperationNote(event.target.value)} maxLength={120} /></label>
                  {error ? <p className="cet-error" role="alert">{error}</p> : null}
                  <button className="primary-action" type="button" disabled={saving} onClick={() => void addOperation()}>{saving ? "Enregistrement…" : "Enregistrer l’opération"}</button>
                  </div>
                ) : null}
                <p className="cet-form-note">Les formulaires reprennent exactement les modèles fournis. Après téléchargement, envoyez-les à <a href={`mailto:${CET_RECIPIENT}`}>{CET_RECIPIENT}</a>. Pour utiliser des jours CET, le bouton ci-dessus ouvre le formulaire de congé classique.</p>
              </section>

              <div className="cet-history">
                <h4>Historique{history.length ? ` · ${history.length}` : ""}</h4>
                {history.length ? history.map((op) => {
                  const ind = op.kind === "indemnity";
                  const rate = CET_INDEMNITY_RATES[active.category];
                  const opts = ind ? cetPayMonthOptions(op.date, op.payMonth) : [];
                  const open = ind && payPickerId === op.id;
                  return (
                    <article key={op.id}>
                      <span className={`cet-operation-sign ${op.kind}`}>{op.kind === "deposit" || (op.kind === "adjustment" && op.days > 0) ? "+" : "−"}</span>
                      <span>
                        <strong>{CET_OPERATION_LABELS[op.kind]}</strong>
                        <small>{frDate.format(new Date(`${op.date}T12:00:00`))}{ind ? ` · ${(Math.abs(op.days) * rate).toLocaleString("fr-FR")} € brut (${rate} €/j)` : ""}{op.source ? ` · ${CET_SOURCE_LABELS[op.source]}` : ""}{op.note ? ` · ${op.note}` : ""}</small>
                      </span>
                      <b>{numberLabel(Math.abs(op.days))} j</b>
                      <button type="button" onClick={() => void removeOperation(op.id)} disabled={saving} aria-label={`Supprimer l’opération du ${op.date}`}>×</button>
                      {ind ? <div className="cet-hp">
                        <span className={op.payMonth ? "cet-hpp ok" : "cet-hpp"}>{op.payMonth ? `✓ Sur la paie ${ofPayMonth(op.payMonth)}` : "En attente de versement"}</span>
                        <button type="button" className={op.payMonth ? "cet-hpb s" : "cet-hpb"} disabled={saving} onClick={() => { if (open) setPayPickerId(null); else { setPayPickerId(op.id); setPayPickerMonth(op.payMonth || opts[0]?.value || ""); } }}>{open ? "Fermer" : op.payMonth ? "Modifier le mois" : "+ Intégrer à une paie"}</button>
                      </div> : null}
                      {open ? <div className="cet-hpk">
                        <select aria-label="Mois de paie de l’indemnisation CET" value={payPickerMonth} onChange={(e) => setPayPickerMonth(e.target.value)}>
                          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                        <button type="button" className="cet-hpb" disabled={saving || !payPickerMonth} onClick={() => void saveOperationPayMonth(op.id, payPickerMonth)}>Valider</button>
                        {op.payMonth ? <button type="button" className="cet-hpb s" disabled={saving} onClick={() => void saveOperationPayMonth(op.id, undefined)}>Retirer</button> : null}
                      </div> : null}
                    </article>
                  );
                }) : <p>Aucune opération enregistrée. Ajoutez les mouvements figurant sur votre relevé RH.</p>}
              </div>

              <div className="cet-footer-action">
                <button className="cet-disable-trigger" type="button" onClick={() => setDisableConfirmOpen(true)}>Je n’ai pas de CET</button>
                {disableConfirmOpen ? (
                  <div className="cet-disable-confirm" role="alert">
                    <div>
                      <strong>Désactiver le suivi CET ?</strong>
                      <p>Le solde et l’historique CET seront effacés de Planning Solo. Les congés CET déjà placés dans le calendrier resteront à corriger séparément.</p>
                    </div>
                    <div>
                      <button type="button" onClick={() => setDisableConfirmOpen(false)}>Annuler</button>
                      <button className="danger" type="button" disabled={saving} onClick={() => void disableAccount()}>{saving ? "Enregistrement…" : "Confirmer : je n’ai pas de CET"}</button>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          )}
      </div>
      {formKind ? <Suspense fallback={null}><CetFormDialog
        kind={formKind}
        fullName={fullName}
        signature={signature}
        year={simulationYear}
        annualBalance={formAnnualBalance}
        rttBalance={formRttBalance}
        depositDays={currentYearDepositTotal}
        indemnifyDays={currentYearIndemnityTotal}
        balanceBefore={formBalanceBefore}
        availableBySource={depositableBySource}
        maxDepositTotal={maximumDepositable}
        depositEligible={eligible.eligible}
        hasCurrentYearDeposit={currentYearDeposits.length > 0}
        hasCurrentYearIndemnity={currentYearIndemnityTotal > 0}
        onRecordFunding={recordFunding}
        onClose={() => setFormKind(null)}
      /></Suspense> : null}
    </section>
  );
}
