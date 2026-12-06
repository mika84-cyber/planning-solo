import { useEffect, useState, type ReactNode } from "react";
import { euros } from "./appModel";
import { type HelpTarget, requestHelpTarget } from "./helpTargets";
import type { PayCalculationBreakdown, PayCalculationRow } from "./PayEstimateDetails";
import { MONTHS, s } from "./planningLogic";
import { PayMonthNav } from "./PayMonthNav";
import "./payBulletin.css";

export type PayDashboardVariable = {
  key: string;
  label: string;
  quantity: string;
  amount: number | null;
};

/** Un écart avec le bulletin accepté : le mois affiche ce qui a été payé,
 *  et rappelle ce qui était prévu. */
export type PayDashboardAcceptedGap = {
  expected?: number;
  gap: number;
  cause: string;
};

/** Résultat de la comparaison avec le bulletin du mois affiché. */
export type PayDashboardVerification = {
  tone: "ok" | "partial" | "warning" | "unknown";
  label: string;
};

type PayDashboardProps = {
  month: number;
  year: number;
  gross: number;
  grossComplete: boolean;
  net: number | null;
  /** Ce que dit le profil (quotité, statut), sous « Profil et réglages ». */
  profileRecap: string;
  missingFields?: string[];
  onCompleteEstimate?: () => void;
  reliability: {
    tone: "exact" | "estimated" | "incomplete";
    label: string;
    detail: string;
  };
  variables: PayDashboardVariable[];
  /** Les lignes du calcul (composition du brut, retenues, passage au net),
   *  les mêmes que dans « Détail du calcul ». */
  calculation?: PayCalculationBreakdown;
  /** Fériés de l'année encore sans compensation choisie. */
  allowancesPending?: number;
  /** Comparaison avec le bulletin du mois, quand un bulletin a été ajouté. */
  verification?: PayDashboardVerification;
  /** « Tout est OK » ou anomalie signalée pour ce mois, gardé dans le compte. */
  savedVerification?: "ok" | "attention";
  /** L'écart accepté du mois, quand le bulletin a été vérifié. */
  acceptedGap?: PayDashboardAcceptedGap;
  /** Demande venue d'ailleurs (l'accueil) d'ouvrir la vérification. */
  verificationRequested?: boolean;
  onVerificationShown?: () => void;
  /** Détail des retenues maladie et grève, sous les lignes. */
  deductionContent?: ReactNode;
  profileContent: ReactNode;
  verificationContent: ReactNode;
  settingsContent: ReactNode;
  settingsOpen: boolean;
  /** Le profil est déplié (ou doit être montré) : la zone du bas s'ouvre. */
  profileOpen?: boolean;
  onPreviousMonth: () => void;
  onNextMonth: () => void;
  onToday: () => void;
  onOpenEstimateDetails: () => void;
  onOpenAllowances: () => void;
  /** L'année en un coup d'œil : net, primes, mécénats, impôt sur douze mois. */
  onOpenYear?: () => void;
  /** Les titres repas : valeur du titre et nombre par mois. */
  onOpenMealVouchers?: () => void;
  /** Ouvre Mon CET depuis une ligne d'indemnisation CET. */
  onOpenCet?: () => void;
  mealVoucherSummary?: string;
  /** « Profil et réglages » s'ouvre : le profil de paie et ses éléments se
   *  déplient avec, d'un seul geste. */
  onOpenTools?: () => void;
  /** Et se referme avec lui, réglages compris. */
  onCloseTools?: () => void;
};

/** La pastille ronde de chaque entrée de « Pour aller plus loin » : son
 *  icône sur la couleur de son sujet. */
function ShortcutIcon({ tone }: { tone: "allowances" | "calculation" | "year" | "meal" | "profile" }) {
  return (
    <b className={`pay-bulletin-shortcut-icon ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 24 24">
        {tone === "allowances" ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></> : null}
        {tone === "calculation" ? <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8 7h8M8 11h2M14 11h2M8 15h2M14 15h2M8 18h8" /></> : null}
        {tone === "year" ? <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /> : null}
        {tone === "meal" ? <path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 21V3c-2.5 1.5-4 4.5-4 9h4" /> : null}
        {tone === "profile" ? <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></> : null}
      </svg>
    </b>
  );
}

const number = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const sum = (rows: PayCalculationRow[], keys: string[]) =>
  rows.filter((row) => keys.includes(row.key)).reduce((total, row) => total + (row.amount ?? 0), 0);

const INDEMNITY_NAMES: Record<string, string> = {
  residence: "résidence",
  ifse: "IFSE",
  "other-fixed": "autres",
};
const PRIME_KEYS = ["sundays", "holidays", "compensated", "cia", "overtime", "mecenat", "cet-indemnity"];
/** Les lignes du bulletin sans place dans l'estimation (rappel, retenue
 *  ponctuelle), ajoutées quand l'écart est accepté. */
const isPayslipLine = (key: string) => key.startsWith("payslip-");
/** « d’octobre », « de mars ». */
const ofMonth = (index: number) => (/^[aeiou]/.test(MONTHS[index]) ? `d’${MONTHS[index]}` : `de ${MONTHS[index]}`);
const DEDUCTION_KEYS = ["sick", "strike"];

/** Un montant encore inconnu : à vérifier (valeur manquante) ou à décider
 *  (férié dont la compensation n'est pas choisie). */
function pendingOf(item: PayDashboardVariable) {
  if (item.amount === null) return "à vérifier";
  if ((item.key === "holidays" || item.key === "compensated") && !item.amount) return "à décider";
  return "";
}

type Sign = "" | "plus" | "minus";
type BulletinLine = {
  key: string;
  label: string;
  detail?: string;
  amount: number | null;
  sign: Sign;
  pending?: string;
  /** Montant habituel qui ne s'applique pas ce mois-ci : affiché barré. */
  waived?: boolean;
  /** Où la ligne mène, et le mot qui le dit sous le montant. */
  go?: { label: string; open: () => void };
};
type BulletinGroup = {
  key: "fixed" | "variable" | "withheld";
  title: string;
  total: number;
  sign: Sign;
  lines: BulletinLine[];
};

const signed = (amount: number, sign: Sign) =>
  `${sign === "minus" ? "− " : sign === "plus" ? "+ " : ""}${number.format(Math.abs(amount))}`;

// Répartition du brut en pourcentages entiers qui tombent toujours juste à 100 %
// (méthode au plus fort reste), tout en gardant « < 1 % » pour une part infime.
function splitShareLabels(parts: ReadonlyArray<{ width: number }>, total: number): string[] {
  if (total <= 0) return parts.map(() => "0\u202f%");
  const exact = parts.map((part) => (part.width / total) * 100);
  const tiny = exact.map((value, index) => parts[index].width > 0 && value < 0.5);
  const floors = exact.map((value, index) => (tiny[index] ? 0 : Math.floor(value)));
  let remainder = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, frac: tiny[index] ? -1 : value - floors[index] }))
    .sort((left, right) => right.frac - left.frac);
  for (const item of order) {
    if (remainder <= 0 || item.frac < 0) break;
    floors[item.index] += 1;
    remainder -= 1;
  }
  return floors.map((percent, index) => `${tiny[index] ? "< 1" : percent}\u202f%`);
}

/**
 * Ma paie en bulletin simplifié : le mois, le net en grand avec l'état de
 * l'estimation, puis les lignes de la paie rangées comme sur un bulletin
 * (fixe, primes du mois, retenues). Vérifier le bulletin, le profil et les
 * réglages s'ouvrent depuis deux boutons. Les calculs ne changent pas : les
 * montants sont ceux de « Détail du calcul ».
 */
export function PayDashboard({
  month,
  year,
  gross,
  grossComplete,
  net,
  profileRecap,
  missingFields = [],
  onCompleteEstimate,
  reliability,
  variables,
  calculation,
  allowancesPending = 0,
  verification,
  savedVerification,
  acceptedGap,
  verificationRequested = false,
  onVerificationShown,
  deductionContent,
  profileContent,
  verificationContent,
  settingsContent,
  settingsOpen,
  profileOpen = false,
  onPreviousMonth,
  onNextMonth,
  onToday,
  onOpenEstimateDetails,
  onOpenAllowances,
  onOpenYear,
  onOpenMealVouchers,
  onOpenCet,
  mealVoucherSummary,
  onOpenTools,
  onCloseTools,
}: PayDashboardProps) {
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyFocus, setVerifyFocus] = useState<{ pickFile: boolean } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const showTools = toolsOpen || profileOpen || settingsOpen;
  const toggleTools = () => {
    if (showTools) {
      setToolsOpen(false);
      onCloseTools?.();
    } else {
      setToolsOpen(true);
      onOpenTools?.();
    }
  };

  // Une ligne du fixe : « Profil et réglages » se déplie et l'écran y descend.
  const [profileFocus, setProfileFocus] = useState(false);
  const openProfile = () => {
    if (!showTools) {
      setToolsOpen(true);
      onOpenTools?.();
    }
    setProfileFocus(true);
  };
  useEffect(() => {
    if (!profileFocus) return;
    document.getElementById("pay-dashboard-tools")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setProfileFocus(false);
  }, [profileFocus]);

  /* « Vérifier le bulletin » propose aussitôt le PDF ou les photos : la
     vérification ne s'affiche qu'une fois un fichier choisi. Sans champ de
     fichier (bulletin déjà conclu), elle s'ouvre pour montrer le résultat. */
  const openVerification = (pickFile = false) => {
    const input = pickFile
      ? document.querySelector<HTMLInputElement>('#pay-dashboard-verification input[type="file"]')
      : null;
    if (input) {
      input.click();
      return;
    }
    setVerifyOpen(true);
    setVerifyFocus({ pickFile: false });
  };
  // Le panneau est rendu (masqué) dès l'arrivée : une fois ouvert, on peut
  // y descendre et proposer le fichier sans attendre son chargement.
  useEffect(() => {
    if (!verifyFocus) return;
    const section = document.getElementById("pay-dashboard-verification");
    section?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (verifyFocus.pickFile) section?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
    setVerifyFocus(null);
  }, [verifyFocus]);
  // Un bulletin lu pour ce mois : son résultat s'affiche sans avoir à
  // rouvrir la vérification.
  const hasVerification = Boolean(verification);
  useEffect(() => {
    if (hasVerification) setVerifyOpen(true);
  }, [hasVerification]);
  const savedStatus = savedVerification ?? null;
  // Le mois a pris les montants du bulletin.
  const paidFigures = Boolean(acceptedGap) && savedStatus === "ok";
  // « Ajouter un bulletin de paie » depuis l'accueil.
  useEffect(() => {
    if (!verificationRequested) return;
    setVerifyOpen(true);
    setVerifyFocus({ pickFile: false });
    onVerificationShown?.();
  }, [verificationRequested, onVerificationShown]);

  const composition = calculation?.grossComposition ?? [];

  /* La frise : où va le brut. Le net (Navigo mis à part, il s'ajoute après
     coup), les cotisations, les titres repas et l'impôt font le brut. */
  const split = calculation && net !== null && grossComplete && calculation.estimatedContributions !== null && calculation.incomeTax !== null
    ? [
        { key: "net", label: "Net", amount: net, width: net - calculation.navigo },
        { key: "contributions", label: "Cotisations", amount: calculation.estimatedContributions, width: calculation.estimatedContributions },
        ...(calculation.mealVoucherDeduction
          ? [{ key: "meal", label: "Titres repas", amount: calculation.mealVoucherDeduction, width: calculation.mealVoucherDeduction }]
          : []),
        { key: "tax", label: "Impôt", amount: calculation.incomeTax, width: calculation.incomeTax },
      ].filter((part) => part.width > 0)
    : null;
  const splitTotal = split ? split.reduce((total, part) => total + part.width, 0) : 0;

  /* Où chaque ligne mène, dit en toutes lettres sous son montant : le fixe
     vient du profil, les primes ont leur page, chaque retenue s'ouvre sur son
     calcul dans « Détail du calcul » — plus un même chevron muet partout. */
  const profileLink = { label: "Voir le profil", open: openProfile };
  const allowancesLink = { label: "Voir les primes", open: onOpenAllowances };
  const calculationLink = (target: HelpTarget) => ({
    label: "Voir le calcul",
    open: () => {
      requestHelpTarget(target);
      onOpenEstimateDetails();
    },
  });

  /* Le fixe : le traitement, puis les indemnités réunies sur une ligne dont
     le détail donne chaque montant. */
  const baseRow = composition.find((row) => row.key === "base");
  const indemnityRows = composition.filter((row) => row.key in INDEMNITY_NAMES && (row.amount ?? 0) !== 0);
  const fixedLines: BulletinLine[] = [
    ...(baseRow ? [{ key: "base", label: baseRow.label, amount: baseRow.amount, sign: "" as const, pending: baseRow.amount === null ? "à compléter" : "", go: profileLink }] : []),
    ...(indemnityRows.length ? [{
      key: "indemnities",
      label: "Indemnités",
      detail: indemnityRows.map((row) => `${INDEMNITY_NAMES[row.key]} ${number.format(row.amount ?? 0)}`).join(" · "),
      amount: sum(indemnityRows, indemnityRows.map((row) => row.key)),
      sign: "" as const,
      go: profileLink,
    }] : []),
  ];

  /* Les primes du mois, chacune avec son détail (heures, report, choix du
     férié) ; un montant encore inconnu le dit au lieu de compter zéro. */
  const flatRow = composition.find((row) => row.key === "sunday-flat" && (row.amount ?? 0) !== 0);
  const primeLines: BulletinLine[] = [
    ...(flatRow ? [{ key: "sunday-flat", label: "Forfait dimanches", detail: "le même chaque mois", amount: flatRow.amount, sign: "plus" as const, go: allowancesLink }] : []),
    ...variables
      .filter((item) => PRIME_KEYS.includes(item.key) || isPayslipLine(item.key))
      .map((item) => ({
        key: item.key,
        label: item.label,
        detail: item.quantity,
        amount: item.amount,
        sign: (item.amount ?? 0) < 0 ? "minus" as const : "plus" as const,
        pending: pendingOf(item),
        // Une ligne reprise du bulletin n'a pas de page à elle.
        go: isPayslipLine(item.key)
          ? undefined
          : item.key === "cet-indemnity" && onOpenCet
            ? { label: "Mon CET", open: onOpenCet }
            : allowancesLink,
      })),
  ];

  /* Les retenues : maladie et grève, puis les cotisations, les titres
     repas et l'impôt, chacun sur sa ligne comme dans la frise ; le Navigo
     remboursé vient en déduction. Un mois sans titre repas, la retenue d'un
     mois ordinaire apparaît barrée. */
  const mealVoucher = variables.find((item) => item.key === "mealVoucher");
  const withheldLines: BulletinLine[] = [
    ...variables
      .filter((item) => DEDUCTION_KEYS.includes(item.key))
      .map((item) => ({
        key: item.key,
        label: item.label,
        detail: item.quantity,
        amount: item.amount === null ? null : Math.abs(item.amount),
        sign: "minus" as const,
        pending: pendingOf(item),
        go: calculationLink("pay-gross"),
      })),
    ...(calculation ? [
      {
        key: "contributions",
        label: "Cotisations sociales",
        detail: "retraite, CSG et CRDS",
        amount: calculation.estimatedContributions,
        sign: "minus" as const,
        pending: calculation.estimatedContributions === null ? "à compléter" : "",
        go: calculationLink("pay-contributions"),
      },
      ...(calculation.mealVoucherDeduction ? [{
        key: "meal",
        label: "Titres repas",
        detail: calculation.mealVoucherCount ? `${calculation.mealVoucherCount} titre${s(calculation.mealVoucherCount)} · votre part` : "votre part du mois",
        amount: calculation.mealVoucherDeduction,
        sign: "minus" as const,
        go: calculationLink("pay-meal-vouchers"),
      }] : []),
      {
        key: "tax",
        label: "Impôt sur le revenu",
        detail: `prélèvement à la source · ${calculation.pasRate.toLocaleString("fr-FR")} %`,
        amount: calculation.incomeTax,
        sign: "minus" as const,
        pending: calculation.incomeTax === null ? "à compléter" : "",
        go: calculationLink("pay-tax"),
      },
      ...(calculation.navigo ? [{
        key: "navigo",
        label: "Navigo remboursé",
        detail: "ajouté au net",
        amount: calculation.navigo,
        sign: "plus" as const,
        go: calculationLink("pay-navigo"),
      }] : []),
    ] : []),
    ...(mealVoucher ? [{
      key: "meal-voucher",
      label: "Titres repas",
      detail: mealVoucher.quantity,
      amount: mealVoucher.amount,
      sign: "minus" as const,
      waived: true,
    }] : []),
  ];

  // Dans les retenues, une ligne « + » (le Navigo) vient en déduction.
  const lineTotal = (lines: BulletinLine[], groupSign: Sign) =>
    lines
      .filter((line) => !line.waived)
      .reduce((total, line) => total + ((groupSign === "minus" && line.sign === "plus") || (groupSign === "plus" && line.sign === "minus") ? -1 : 1) * Math.abs(line.amount ?? 0), 0);
  const groups: BulletinGroup[] = [
    ...(fixedLines.length ? [{ key: "fixed" as const, title: "Fixe", total: lineTotal(fixedLines, ""), sign: "" as const, lines: fixedLines }] : []),
    { key: "variable", title: "Primes du mois", total: lineTotal(primeLines, "plus"), sign: "plus", lines: primeLines },
    ...(withheldLines.length ? [{ key: "withheld" as const, title: "Retenues", total: lineTotal(withheldLines, "minus"), sign: "minus" as const, lines: withheldLines }] : []),
  ];
  const pendingCount = [...primeLines, ...withheldLines].filter((line) => line.pending).length;

  const lineAmount = (line: BulletinLine) =>
    line.pending || (line.amount === null ? "à compléter" : signed(line.amount, line.sign));
  const lineAria = (line: BulletinLine) => (line.go ? `${line.label} : ${lineAmount(line)}. ${line.go.label}` : undefined);
  // La part de chaque groupe dans le brut, pour sa barre.
  const share = (total: number) => (gross > 0 ? Math.min(100, Math.round((Math.abs(total) / gross) * 100)) : 0);

  /* L'état de l'estimation, sous le net : comparée au bulletin quand il a
     été ajouté (un appui ouvre la vérification), ou incomplète ; rien pour
     une simple estimation. */
  const status = acceptedGap && savedVerification === "ok"
    ? { tone: "ok", text: "Bulletin vérifié · écart accepté" }
    : verification
    ? verification.tone === "ok"
      ? { tone: "ok", text: "Vérifiée avec le bulletin" }
      : verification.tone === "partial"
        ? { tone: "partial", text: "Vérification partielle · aucun écart" }
        : verification.tone === "warning"
          ? { tone: "alert", text: `Bulletin : ${verification.label}` }
          : { tone: "neutral", text: "Bulletin non comparable" }
    : savedStatus === "ok"
      ? { tone: "ok", text: "Bulletin vérifié · tout est OK" }
      : savedStatus === "attention"
        ? { tone: "alert", text: "Anomalie signalée sur le bulletin" }
    : reliability.tone === "incomplete"
      ? { tone: "alert", text: "Données à compléter" }
      : null;

  return (
    <div className="pay-dashboard pay-bulletin">
      <div className="pay-bulletin-layout">
        <section className="pay-bulletin-hero" aria-labelledby="pay-dashboard-title">
          {/* Le mois en tête de la carte du net : le même navigateur que sur
              les primes et le détail du calcul. */}
          <PayMonthNav month={month} year={year} onPreviousMonth={onPreviousMonth} onNextMonth={onNextMonth} onToday={onToday} titleId="pay-dashboard-title" />
          <span className="pay-bulletin-kicker">{paidFigures ? "Net payé" : "Net estimé"}</span>
          <p className={`pay-bulletin-net${net === null ? " is-missing" : ""}`}>{net === null ? "À compléter" : euros(net)}</p>
          <p className="pay-bulletin-gross">{grossComplete ? `sur ${euros(gross)} de brut${paidFigures ? ` · bulletin ${ofMonth(month)}` : ""}` : "Brut à compléter"}</p>
          {/* Une simple estimation ne s'annonce pas : la pastille ne paraît que
              s'il y a quelque chose à savoir (bulletin, données, attente). */}
          {status || pendingCount ? (
            <div className="pay-bulletin-status">
              {status && (verification || savedStatus) ? (
                <button type="button" className={`pay-bulletin-chip ${status.tone}`} onClick={() => openVerification()} aria-label={`${status.text}. Voir la vérification`}>
                  {status.text}<i aria-hidden="true">›</i>
                </button>
              ) : status ? <span className={`pay-bulletin-chip ${status.tone}`}>{status.text}</span> : null}
              {pendingCount ? <span className="pay-bulletin-chip pending">{pendingCount} montant{s(pendingCount)} en attente</span> : null}
            </div>
          ) : null}
          {/* L'écart accepté : ce qui était prévu, et pourquoi le bulletin
              diffère ; les lignes ci-dessous reprennent le bulletin. */}
          {paidFigures && acceptedGap ? (
            <p className="pay-bulletin-accepted">
              {acceptedGap.expected !== undefined ? `Prévu ${euros(acceptedGap.expected)} · ` : ""}
              {acceptedGap.cause} ({acceptedGap.gap < 0 ? "−" : "+"} {euros(Math.abs(acceptedGap.gap))}).
              <span> Les lignes ci-dessous reprennent le bulletin.</span>
            </p>
          ) : null}
          {split && splitTotal > 0 ? (
            <div className="pay-bulletin-mix">
              <div
                className="pay-bulletin-bar"
                role="img"
                aria-label={`Sur ${euros(gross)} de brut : ${split.map((part) => `${part.label.toLowerCase()} ${euros(part.amount)}`).join(", ")}`}
              >
                {split.map((part) => (
                  <span key={part.key} className={part.key} style={{ width: `${(part.width / splitTotal) * 100}%` }} />
                ))}
              </div>
              <ul className="pay-bulletin-legend" aria-hidden="true">
                {(() => {
                  const labels = splitShareLabels(split, splitTotal);
                  return split.map((part, index) => (
                    <li key={part.key} className={part.key}><span>{part.label}</span><b>{labels[index]}</b></li>
                  ));
                })()}
              </ul>
            </div>
          ) : null}
          {(net === null || !grossComplete) && missingFields.length > 0 ? <div className="pay-missing-guidance">
            <div className="pay-import-heading">
              <span className="pay-import-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5" /></svg></span>
              <div><strong>Votre estimation commence ici</strong><p>Ajoutez votre bulletin de paie. Les informations reconnues sont complétées automatiquement.</p></div>
            </div>
            <button type="button" className="primary-action" onClick={() => openVerification(true)}>Ajouter mon bulletin</button>
            <div className="pay-import-secondary">
              <button type="button" className="text-button" onClick={onCompleteEstimate}>Compléter manuellement si besoin</button>
            </div>
          </div> : null}
        </section>

        <section className="pay-bulletin-lines" aria-labelledby="pay-bulletin-lines-title">
          <h3 id="pay-bulletin-lines-title" className="pay-bulletin-kicker">Les lignes de la paie</h3>
          {groups.map((group) => (
            <div key={group.key} className={`pay-bulletin-group ${group.key}`}>
              <p className="pay-bulletin-group-head">
                <span>{group.title}</span>
                {group.lines.length && !(group.total === 0 && group.lines.some((line) => line.pending)) ? <b>{signed(group.total, group.sign)}</b> : null}
              </p>
              {/* Sous le titre, une fine barre dit la part du groupe dans le
                  brut : les proportions se voient sans lire les chiffres. */}
              {gross > 0 ? <span className="pay-bulletin-group-bar" aria-hidden="true"><i style={{ width: `${share(group.total)}%` }} /></span> : null}
              {group.lines.length ? (
                <ul className="pay-bulletin-list">
                  {group.lines.map((line) => {
                    const amount = lineAmount(line);
                    const content = (
                      <>
                        <span className="pay-bulletin-line-text">
                          <span>{line.label}</span>
                          {line.detail ? <small>{line.detail}</small> : null}
                        </span>
                        {/* Le montant et, dessous, en toutes lettres, où la ligne
                            mène : son profil, sa page de primes ou son calcul. */}
                        <span className="pay-bulletin-line-value">
                          <b className={line.pending ? "pending" : line.waived ? "waived" : line.sign}>
                            {line.waived ? <s>{amount}</s> : amount}
                          </b>
                          {line.go ? <em>{line.go.label}<i aria-hidden="true">›</i></em> : null}
                        </span>
                      </>
                    );
                    return (
                      <li key={line.key}>
                        {line.go
                          ? <button type="button" className="pay-bulletin-line" onClick={line.go.open} aria-label={lineAria(line)}>{content}</button>
                          : <div className="pay-bulletin-line">{content}</div>}
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="pay-bulletin-empty">Aucune prime sur cette paie.</p>}
            </div>
          ))}
          <p className="pay-bulletin-total">
            <span>{paidFigures ? "Net payé" : "Net estimé"}</span>
            <b>{net === null ? "à compléter" : number.format(net)}</b>
          </p>
          {pendingCount ? (
            <p className="pay-bulletin-total-note">
              Hors {pendingCount} montant{s(pendingCount)} en attente : le net peut encore changer.
            </p>
          ) : null}
          {deductionContent}
        </section>
      </div>

      {/* Le geste du mois, seul et en pleine largeur : vérifier le bulletin. */}
      <div className="pay-bulletin-actions">
        <button type="button" className={`pay-bulletin-action primary${verifyOpen ? " open" : ""}`} aria-expanded={verifyOpen} aria-controls="pay-dashboard-verification" onClick={() => (verifyOpen ? setVerifyOpen(false) : openVerification(true))}>
          Vérifier le bulletin
        </button>
      </div>

      <section
        id="pay-dashboard-verification"
        className="pay-bulletin-panel"
        aria-labelledby="pay-dashboard-verification-title"
        hidden={!verifyOpen}
        onChange={() => {
          // Un fichier vient d'être choisi : la lecture et son résultat s'affichent.
          if (verifyOpen) return;
          setVerifyOpen(true);
          setVerifyFocus({ pickFile: false });
        }}
      >
        <h3 id="pay-dashboard-verification-title">Vérifier mon bulletin</h3>
        <p>Choisissez le PDF ou la photo pour comparer ce qui était attendu avec ce qui a été versé.</p>
        {verificationContent}
      </section>

      {/* Pour aller plus loin : cinq entrées réunies dans une seule liste,
          chacune avec sa pastille de couleur. Les primes, le détail du calcul,
          l'année et les titres repas ouvrent leur page ; le profil et les
          réglages se déplient ici même, d'un seul geste. */}
      <section className="pay-bulletin-more" aria-label="Pour aller plus loin">
        <div className="pay-bulletin-links">
          <button type="button" className="pay-bulletin-shortcut" onClick={onOpenAllowances}>
            <ShortcutIcon tone="allowances" />
            <span>
              <strong>Primes et jours fériés</strong>
              <small>Dimanches, fériés, heures sup</small>
              {allowancesPending ? <em>{allowancesPending} férié{s(allowancesPending)} à décider</em> : null}
            </span>
            <i aria-hidden="true">›</i>
          </button>
          <button type="button" className="pay-bulletin-shortcut" onClick={onOpenEstimateDetails}>
            <ShortcutIcon tone="calculation" />
            <span>
              <strong>Détail du calcul</strong>
              <small>Brut, cotisations, impôt</small>
            </span>
            <i aria-hidden="true">›</i>
          </button>
          {onOpenYear ? (
            <button type="button" className="pay-bulletin-shortcut" onClick={onOpenYear}>
              <ShortcutIcon tone="year" />
              <span>
                <strong>L’année en un coup d’œil</strong>
                <small>Net, primes, mécénats, impôt · {year}</small>
              </span>
              <i aria-hidden="true">›</i>
            </button>
          ) : null}
          {onOpenMealVouchers ? (
            <button type="button" className="pay-bulletin-shortcut" onClick={onOpenMealVouchers}>
              <ShortcutIcon tone="meal" />
              <span>
                <strong>Titres repas</strong>
                <small>{mealVoucherSummary}</small>
              </span>
              <i aria-hidden="true">›</i>
            </button>
          ) : null}
          <button type="button" className={`pay-bulletin-shortcut${showTools ? " open" : ""}`} aria-expanded={showTools} aria-controls="pay-dashboard-tools" onClick={toggleTools}>
            <ShortcutIcon tone="profile" />
            <span>
              <strong>Profil et réglages</strong>
              <small>{profileRecap}</small>
            </span>
            <i aria-hidden="true">›</i>
          </button>
        </div>
      </section>

      {showTools ? (
        <div id="pay-dashboard-tools" className="pay-bulletin-footer">
          <div className="pay-dashboard-profile-slot">{profileContent}</div>
          {settingsOpen ? <div className="pay-dashboard-settings-slot">{settingsContent}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
