import { useEffect, useState, type ReactNode, type TouchEventHandler } from "react";
import { ChoicePicker } from "./ChoicePicker";
import { ClockTimePicker } from "./ClockTimePicker";
import { PayDashboard, type PayDashboardAcceptedGap, type PayDashboardVariable, type PayDashboardVerification } from "./PayDashboard";
import type { PayCalculationBreakdown } from "./PayEstimateDetails";
import { PAY_STATUS_OPTIONS, type PayStatus } from "./appModel";
import { WORK_QUOTA_OPTIONS, workQuotaLabel, type WorkQuota, type WorkSchedule } from "./overtime";
import { MONTHS } from "./planningLogic";

export type PayScreen = "overview" | "allowances" | "payslip" | "year" | "meal";

type PayPageProps = {
  screen: PayScreen;
  month: number;
  year: number;
  profileOpen: boolean;
  profileFocusRequested: boolean;
  settingsOpen: boolean;
  /** Absents tant que rien n’a été choisi : les calculs retiennent bien un
   *  temps plein contractuel par défaut, mais l’afficher ici ferait passer
   *  pour renseigné ce qui reste à décider. */
  workQuota?: WorkQuota;
  /** Absent tant que personne n’a saisi de plage : les champs restent vides
   *  plutôt que d’afficher une plage que l’on n’a pas choisie. */
  workSchedule?: WorkSchedule;
  status?: PayStatus;
  netEstimateComplete: boolean;
  gross: number;
  grossComplete: boolean;
  net: number | null;
  missingFields?: string[];
  onCompleteEstimate?: () => void;
  reliability: { tone: "exact" | "estimated" | "incomplete"; label: string; detail: string };
  variables: PayDashboardVariable[];
  calculation?: PayCalculationBreakdown;
  /** Fériés de l'année encore sans compensation choisie. */
  allowancesPending?: number;
  /** Comparaison avec le bulletin du mois affiché. */
  verification?: PayDashboardVerification;
  savedVerification?: "ok" | "attention";
  acceptedGap?: PayDashboardAcceptedGap;
  /** L'accueil demande d'ouvrir la vérification du bulletin. */
  verificationRequested?: boolean;
  onVerificationShown?: () => void;
  deductionContent: ReactNode;
  monthSlide: string;
  allowancesContent: ReactNode;
  estimateContent: ReactNode;
  /** L'année en un coup d'œil : net, primes, mécénats, impôt sur douze mois. */
  yearContent: ReactNode;
  /** Titres repas : valeur du titre et nombre par mois. */
  mealContent: ReactNode;
  mealVoucherSummary?: string;
  verificationContent: ReactNode;
  settingsContent: ReactNode;
  onScreenChange: (screen: PayScreen) => void;
  onOpenCet?: () => void;
  onToggleProfile: () => void;
  onProfileFocused: () => void;
  onToggleSettings: () => void;
  onWorkQuotaChange: (quota: WorkQuota) => void;
  onWorkScheduleChange: (schedule: WorkSchedule) => void;
  onStatusChange: (status: PayStatus) => void;
  onSaveProfile: () => void;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
  onToday: () => void;
  onTouchStart: TouchEventHandler<HTMLElement>;
  onTouchEnd: TouchEventHandler<HTMLElement>;
};

export function PayPage({
  screen, month, year, profileOpen, profileFocusRequested, settingsOpen, workQuota, workSchedule, status,
  netEstimateComplete, gross, grossComplete, net,
  missingFields, onCompleteEstimate,
  reliability, variables, calculation, allowancesPending, verification, savedVerification, acceptedGap, verificationRequested, onVerificationShown,
  deductionContent, monthSlide, allowancesContent, estimateContent, yearContent, mealContent, mealVoucherSummary,
  verificationContent, settingsContent, onScreenChange, onOpenCet, onToggleProfile, onProfileFocused,
  onToggleSettings, onWorkQuotaChange, onWorkScheduleChange, onStatusChange, onPreviousMonth,
  onSaveProfile, onNextMonth, onToday, onTouchStart, onTouchEnd,
}: PayPageProps) {
  const [focusMissing, setFocusMissing] = useState(false);
  useEffect(() => {
    if (!focusMissing || !settingsOpen) return;
    const panel = document.querySelector<HTMLElement>(".pay-elements-card");
    if (panel) {
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
      panel.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }
    setFocusMissing(false);
  }, [focusMissing, settingsOpen]);
  useEffect(() => {
    if (!profileFocusRequested || screen !== "overview" || !profileOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const profile = document.getElementById("pay-profile-settings");
      profile?.scrollIntoView({ behavior: "smooth", block: "center" });
      profile?.focus({ preventScroll: true });
      onProfileFocused();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [onProfileFocused, profileFocusRequested, profileOpen, screen]);

  /* Le résumé ne nomme que ce qui a été choisi : annoncer « Temps plein ·
     Contractuel » sans que personne ne l'ait retenu donnerait le profil pour
     réglé. */
  const profileRecap = [
    workQuotaLabel(workQuota),
    PAY_STATUS_OPTIONS.find((option) => option.value === status)?.label,
  ].filter(Boolean).join(" · ") || "Quotité et statut à renseigner";

  const profileContent = (
    <section id="pay-profile-settings" tabIndex={-1} className={`pay-profile-settings${profileOpen ? " open" : ""}`} aria-labelledby="pay-profile-settings-title">
      <button type="button" className="pay-profile-summary" onClick={onToggleProfile} aria-expanded={profileOpen}>
        <span className="pay-profile-symbol" aria-hidden="true">P</span>
        <span className="pay-profile-summary-copy">
          <span className="step-label">Profil utilisé pour les calculs</span>
          <strong id="pay-profile-settings-title">Mon profil de paie</strong>
          <small>{profileRecap}</small>
        </span>
        {/* Ouvert, la flèche suffit pour replier : pas de second bouton. */}
        {profileOpen ? null : (
          <span className={`pay-profile-open-copy${netEstimateComplete ? " complete" : " missing"}`}>
            {netEstimateComplete ? "Profil complet" : "À compléter"}
          </span>
        )}
        <i aria-hidden="true">⌄</i>
      </button>
      {profileOpen ? (
        <div className="pay-profile-settings-grid">
          <label>
            <span>Quotité de travail</span>
            <ChoicePicker value={workQuota ?? ""} options={WORK_QUOTA_OPTIONS.filter(({ value }) => value !== "three_quarters" || value === workQuota).map(({ value, label }) => ({ value, label }))} onChange={onWorkQuotaChange} ariaLabel="Choisir la quotité de travail" layout="list" className="pay-profile-picker" placeholder="À renseigner" />
          </label>
          <label>
            <span>Statut</span>
            <ChoicePicker value={status ?? ""} options={PAY_STATUS_OPTIONS} onChange={onStatusChange} ariaLabel="Choisir le statut" layout="list" className="pay-profile-picker" placeholder="À renseigner" />
            <small>Calculs adaptés à votre statut</small>
          </label>
          <fieldset className="pay-work-schedule">
            <legend>Sur quelle plage horaire travaillez-vous ?</legend>
            {(["start", "end"] as Array<keyof WorkSchedule>).map((key) => <ClockTimePicker key={key} className="pay-work-time-field" pickerClassName="pay-work-time-picker" label={key === "start" ? "Heure de début" : "Heure de fin"} value={workSchedule?.[key] ?? ""} allowEmpty emptyLabel="Non renseignée" onChange={(value) => onWorkScheduleChange({ start: workSchedule?.start ?? "", end: workSchedule?.end ?? "", [key]: value })} />)}
            <small>Calculs adaptés à vos horaires</small>
          </fieldset>
          <button type="button" className="primary-action pay-profile-save" onClick={onSaveProfile}>Enregistrer le profil</button>
        </div>
      ) : null}
    </section>
  );

  return (
    <section className="pay-app-screen" aria-label="Ma paie">
      {screen === "overview" ? (
        <div className={`pay-dashboard-motion${monthSlide ? ` pay-month-${monthSlide}` : ""}`} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <PayDashboard
            key={`${year}-${month}`}
            month={month} year={year} gross={gross} grossComplete={grossComplete}
            net={net} profileRecap={profileRecap} reliability={reliability}
            missingFields={missingFields} onCompleteEstimate={() => { setFocusMissing(true); onCompleteEstimate?.(); }}
            variables={variables} calculation={calculation} allowancesPending={allowancesPending}
            verification={verification} savedVerification={savedVerification} acceptedGap={acceptedGap}
            verificationRequested={verificationRequested} onVerificationShown={onVerificationShown}
            // « Profil et réglages » déplie le profil et ses éléments d'un
            // seul geste, et les replie ensemble.
            onOpenTools={() => {
              if (!profileOpen) onToggleProfile();
              if (!settingsOpen) onToggleSettings();
            }}
            onCloseTools={() => {
              if (profileOpen) onToggleProfile();
              if (settingsOpen) onToggleSettings();
            }}
            deductionContent={deductionContent} verificationContent={verificationContent}
            profileContent={profileContent} settingsContent={settingsContent} settingsOpen={settingsOpen} profileOpen={profileOpen || profileFocusRequested}
            onPreviousMonth={onPreviousMonth} onNextMonth={onNextMonth} onToday={onToday}
            onOpenEstimateDetails={() => onScreenChange("payslip")}
            onOpenAllowances={() => onScreenChange("allowances")}
            onOpenYear={() => onScreenChange("year")}
            onOpenMealVouchers={() => onScreenChange("meal")}
            onOpenCet={onOpenCet}
            mealVoucherSummary={mealVoucherSummary}
          />
        </div>
      ) : (
        <div className="pay-detail-screen">
          <header className="pay-detail-sticky-header">
            <button className="native-back-button" type="button" onClick={() => onScreenChange("overview")} aria-label="Revenir au tableau de bord de paie"><span aria-hidden="true">←</span></button>
            <button type="button" className="pay-detail-title-button" onClick={() => onScreenChange("overview")} aria-label="Fermer cette page et revenir à Ma paie">
              <h2>{screen === "allowances" ? "Primes et jours fériés" : screen === "year" ? "L’année en un coup d’œil" : screen === "meal" ? "Titres repas" : "Détail du calcul"}</h2>
              <small>{screen === "year" ? "Net, primes, mécénats, impôt" : screen === "meal" ? "Valeur du titre, nombre par mois" : `${MONTHS[month]} ${year}`}</small>
            </button>
          </header>
          <div className={`pay-dedicated-content${screen === "allowances" ? " request-archive-content allowances" : ""}${monthSlide ? ` pay-month-${monthSlide}` : ""}`} onTouchStart={screen === "meal" ? undefined : onTouchStart} onTouchEnd={screen === "meal" ? undefined : onTouchEnd}>
            {screen === "allowances" ? allowancesContent : screen === "year" ? yearContent : screen === "meal" ? mealContent : estimateContent}
          </div>
        </div>
      )}
    </section>
  );
}
