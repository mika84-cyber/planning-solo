import { ChoicePicker } from "./ChoicePicker";
import { LeaveInfoCard } from "./LeaveInfoCard";
import { computeLeaveProactiveReminders, type LeaveProactiveReminder } from "./leaveReminders";
import type { BalanceType, LeavePeriod } from "./appModel";
import {
  COUNTED_ONLY_TYPES,
  TYPE_LABELS,
  YEAR_OPTIONS,
  leaveTypeLabel,
  s,
  type CountedOnlyType,
  typeLabelFor,
} from "./planningLogic";

const STOCK_SHORT_LABELS: Record<BalanceType, string> = {
  annual: "CA",
  rtt: "RTT",
  fraction: "Fract.",
};

const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function remainingRatio(balance: LeaveBalance) {
  const total = balance.used + (balance.cetUsed ?? 0) + balance.remaining;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, balance.remaining / total));
}

function countedBalanceNote(type: CountedOnlyType) {
  if (type === "cet") return "déduit du solde CET";
  if (type === "strike") return "retenue estimée dans Ma paie";
  if (type === "other") return "compté dans les jours non travaillés";
  if (type === "work_accident") return "sans carence · CA superposés recrédités";
  return null;
}

type BalanceDetail = {
  date: string;
  units: number;
  period: LeavePeriod;
};

type LeaveBalance = {
  type: BalanceType;
  allowance: number;
  manualUsed: number;
  cetUsed?: number;
  used: number;
  taken: number;
  upcoming: number;
  remaining: number;
  details: BalanceDetail[];
};

type CountedOnlyBalances = Record<
  CountedOnlyType,
  { used: number; details: BalanceDetail[] }
>;

type LeaveBalancesSectionProps = {
  year: number;
  totalRemaining: number;
  balances: LeaveBalance[];
  countedOnly: CountedOnlyBalances;
  manualSundayLeaveTotal: number;
  onYearChange: (year: number) => void;
  onSelectBalance: (type: BalanceType | CountedOnlyType) => void;
  onOpenManualAdjustments: () => void;
  reminders?: readonly LeaveProactiveReminder[];
  todayKey?: string;
  annualCarry?: {
    fromPrevious: { year: number; used: number; remaining: number; fractionRemaining?: number; deadline: string } | null;
  };
  carriedHolidayRecoveryMinutes?: number;
  offSeasonDays?: number;
  onRequestAnnualLeave?: () => void;
  onRequestRecovery?: () => void;
};

export function LeaveBalancesSection({
  year,
  totalRemaining,
  balances,
  countedOnly,
  manualSundayLeaveTotal,
  onYearChange,
  onSelectBalance,
  onOpenManualAdjustments,
  reminders,
  todayKey,
  annualCarry,
  carriedHolidayRecoveryMinutes = 0,
  onRequestAnnualLeave,
  onRequestRecovery,
}: LeaveBalancesSectionProps) {
  const effectiveReminders =
    reminders ??
    (todayKey && annualCarry
      ? computeLeaveProactiveReminders({
          year,
          todayKey,
          annualCarry,
          holidayRecoveryMinutes: carriedHolidayRecoveryMinutes,
        })
      : []);
  const otherCountedTypes: readonly CountedOnlyType[] = [
    ...COUNTED_ONLY_TYPES.filter((type) => type !== "sick" && type !== "strike" && type !== "work_accident"),
    "strike",
    "work_accident",
  ];
  const countedBalanceButton = (type: CountedOnlyType) => {
    const used = countedOnly[type].used;
    const note = countedBalanceNote(type);
    return (
      <button
        type="button"
        key={type}
        className={`${type} leave-balance-tracked${used === 0 ? " is-zero" : ""}`}
        onClick={() => onSelectBalance(type)}
        aria-label={`Afficher le détail de ${TYPE_LABELS[type]} — ${used.toLocaleString("fr-FR")} pris`}
      >
        <span className="leave-balance-copy">
          <span>{typeLabelFor(type, used)}</span>
          {note ? <small>{note}</small> : null}
        </span>
        <strong>
          {used.toLocaleString("fr-FR")}
          <i>pris</i>
        </strong>
      </button>
    );
  };
  return (
    <section className="leave-balances-direct" aria-labelledby="leave-balances-title">
      <div className="leave-balances-heading">
        <div>
          <span className="step-label">Soldes disponibles</span>
          <h3 id="leave-balances-title">Mes soldes de congés</h3>
        </div>
        <div className="leave-year-tools">
          <label>
            <span>Année</span>
            <ChoicePicker
              value={year}
              options={YEAR_OPTIONS}
              onChange={onYearChange}
              ariaLabel="Choisir l’année des absences"
              className="leave-year-picker"
            />
          </label>
          <strong>{totalRemaining.toLocaleString("fr-FR")} jour{s(totalRemaining)} restant{s(totalRemaining)}</strong>
        </div>
      </div>
      <div className="request-archive-content direct-balances-content">
        <LeaveInfoCard />
        {effectiveReminders.length > 0 ? (
          <section className="leave-reminders" aria-label="Rappels d’échéances de congés">
            {effectiveReminders.map((item) => (
              <div key={item.id} className={`leave-reminder tone-${item.tone}`}>
                <span className="leave-reminder-badge" aria-hidden="true">
                  <b>{item.badge}</b>
                  <i>{item.badgeUnit ?? "j"}</i>
                </span>
                <div className="leave-reminder-copy">
                  {item.kicker ? <span className="leave-reminder-kicker">{item.kicker}</span> : null}
                  <strong>{item.title}</strong>
                  <small>{item.detail}</small>
                </div>
                {item.actionLabel && (item.actionKind === "recovery" ? onRequestRecovery || onRequestAnnualLeave : onRequestAnnualLeave) ? (
                  <button
                    type="button"
                    className="leave-reminder-action"
                    aria-label={item.actionKind === "recovery" ? "Poser une récupération" : "Poser des CA"}
                    onClick={item.actionKind === "recovery" ? (onRequestRecovery || onRequestAnnualLeave) : onRequestAnnualLeave}
                  >
                    {item.actionLabel}
                  </button>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        <div className="leave-balance-grid">
          <h4 className="leave-balance-subhead">
            <span>Soldes à poser</span>
          </h4>
          {balances.map((balance) => {
            const ratio = remainingRatio(balance);
            return (
              <button
                type="button"
                key={balance.type}
                className={`${balance.type} leave-balance-stock${balance.remaining === 0 ? " is-empty" : ""}`}
                onClick={() => onSelectBalance(balance.type)}
                aria-label={`Afficher le détail de ${leaveTypeLabel(balance.type)} — ${balance.remaining.toLocaleString("fr-FR")} jour${s(balance.remaining)} restant${s(balance.remaining)}`}
              >
                <span className="leave-balance-stock-label">
                  <span className="leave-balance-name-full">{typeLabelFor(balance.type, balance.remaining)}</span>
                  <span className="leave-balance-name-short" aria-hidden="true">{STOCK_SHORT_LABELS[balance.type]}</span>
                </span>
                <span className="leave-balance-ring">
                  <svg viewBox="0 0 58 58" aria-hidden="true">
                    <circle className="ring-track" cx="29" cy="29" r={RING_RADIUS} />
                    {ratio > 0 ? (
                      <circle
                        className="ring-fill"
                        cx="29"
                        cy="29"
                        r={RING_RADIUS}
                        strokeDasharray={`${(ratio * RING_CIRCUMFERENCE).toFixed(1)} ${RING_CIRCUMFERENCE.toFixed(1)}`}
                      />
                    ) : null}
                  </svg>
                  <strong>
                    {balance.remaining.toLocaleString("fr-FR")}
                    <i> restant{s(balance.remaining)}</i>
                  </strong>
                </span>
                <small className="leave-balance-detail">
                  <span>{balance.taken.toLocaleString("fr-FR")} déjà pris</span>
                  <i> · </i>
                  <span>{balance.upcoming.toLocaleString("fr-FR")} à venir</span>
                </small>
                {balance.manualUsed > 0 ? (
                  <small className="manual-balance-note">
                    dont {balance.manualUsed.toLocaleString("fr-FR")} sans date
                  </small>
                ) : null}
                {(balance.cetUsed ?? 0) > 0 ? (
                  <small className="manual-balance-note">
                    {(balance.cetUsed ?? 0).toLocaleString("fr-FR")} versé{s(balance.cetUsed ?? 0)} au CET
                  </small>
                ) : null}
              </button>
            );
          })}
          <h4 className="leave-balance-subhead leave-balance-subhead-tracked">
            <span>Autres absences</span>
          </h4>
          {countedBalanceButton("sick")}
          {/* Les sept suivis d'absences en mini-tuiles compactes à la suite. */}
          {otherCountedTypes.map(countedBalanceButton)}
        </div>
        <button
          className="manual-adjustments-trigger"
          type="button"
          onClick={onOpenManualAdjustments}
        >
          <span className="manual-adjustments-icon" aria-hidden="true">
            ↺
          </span>
          <span className="manual-adjustments-copy">
            <strong>Reprendre mes absences précédentes</strong>
            <small>Ajouter un historique sans renseigner chaque date</small>
          </span>
          <span className="manual-adjustments-summary">
            {(() => {
              const manualDays = balances.reduce((total, item) => total + item.manualUsed, 0);
              const parts = [
                manualDays > 0 ? `${manualDays.toLocaleString("fr-FR")} j` : "",
                manualSundayLeaveTotal > 0 ? `${manualSundayLeaveTotal} dimanche${s(manualSundayLeaveTotal)}` : "",
              ].filter(Boolean);
              return parts.length ? parts.join(" · ") : "Configurer";
            })()}
            <i aria-hidden="true">{"\u202f"}›</i>
          </span>
        </button>
      </div>
    </section>
  );
}
