import { Fragment, useState } from "react";
import { PayMonthNav } from "./PayMonthNav";
import { SundayDetailsList } from "./SundayDetailsList";
import { HOLIDAY_PAY_OPTIONS, euros } from "./appModel";
import { minutesLabel } from "./overtime";
import {
  SUNDAY_ALLOWANCE,
  SUNDAY_TIERS,
  holidayAllowance,
  holidayPayslip,
  s,
  shortDate,
  sundayAllowance,
  sundayCountLabel,
  type HolidayPay,
} from "./planningLogic";

type HolidayAllowanceItem = {
  key: string;
  name: string;
  choice: HolidayPay | "";
};

type CancelledHolidayItem = {
  key: string;
  name: string;
};

export type PayAllowancesModel = {
  year: number;
  sundayTotal: ReturnType<typeof sundayAllowance>;
  sundayDone: number;
  sundayLeft: number;
  sundayCount: number;
  sundaysScheduledPast: number;
  /** Les dimanches travaillés de l'année, dans l'ordre. `past` distingue ceux
   *  déjà faits de ceux que le cycle programme encore. */
  sundays: Array<{ key: string; past: boolean; share: number }>;
  tier: { label: string };
  holidays: HolidayAllowanceItem[];
  cancelledHolidays: CancelledHolidayItem[];
  compensated: HolidayAllowanceItem[];
  holidayPending: number;
  monthlyTotal: number;
  /** Les paies primées de l'année, avec le report d'un dimanche manqué
   *  (« Vérifier mon bulletin ») : moins sur la paie d'origine, autant sur
   *  la suivante. */
  monthly?: Array<{
    index: number;
    carryover: number;
    reported: number;
    carriedFrom?: { year: number; month: number };
    reportedTo?: { year: number; month: number };
  }>;
};

export type AllowanceMonthPay = {
  sundayCount: number;
  sunday: number;
  holidayCount: number;
  holiday: number;
  strikeDeductedDays: number;
  strikeAutomaticDays: number;
  strikePotentialDays: number;
  /** Le CIA versé sur cette paie : zéro hors de son mois de versement. */
  cia?: number;
  /** Jours d'arrêt maladie retenus sur cette paie, et leur montant brut. */
  sickDays?: number;
  sick?: number;
};

type OvertimeForPayMonth = {
  totalMinutes: number;
  ready: boolean;
  amount: number;
  /** Les minutes déclarées au-delà des heures indemnisables du mois : elles
   *  ne sont pas payées, et la ligne le dit. */
  cappedMinutes: number;
  /** Le plafond du mois : 25 h à temps plein, ramené à la quotité sinon. */
  capMinutes: number;
};

type MecenatForPayMonth = {
  totalMinutes: number;
  grossAmountCents: number;
};

type StrikeForPayMonth = {
  totalDeduction: number | null;
};

type PayAllowancesSectionProps = {
  allowances: PayAllowancesModel;
  monthPay: AllowanceMonthPay | null;
  overtimeForPayMonth: OvertimeForPayMonth;
  mecenatForPayMonth: MecenatForPayMonth;
  strikeForPayMonth: StrikeForPayMonth;
  isContractuel: boolean;
  baseSalary: number;
  month: number;
  year: number;
  holidayChoiceEditing: string | null;
  onChangeMonth: (delta: 1 | -1) => void;
  onGoToday: () => void;
  onEditHolidayChoice: (key: string | null) => void;
  onChooseHolidayPay: (key: string, choice: HolidayPay) => void | Promise<void>;
  /** « Échanger » un férié travaillé : ouvre l'échange, ce jour déjà rempli. */
  onExchangeHoliday?: (key: string) => void;
};

export function PayAllowancesSection({
  allowances,
  monthPay,
  overtimeForPayMonth,
  mecenatForPayMonth,
  isContractuel,
  baseSalary,
  month,
  year,
  holidayChoiceEditing,
  onChangeMonth,
  onGoToday,
  onEditHolidayChoice,
  onChooseHolidayPay,
  onExchangeHoliday,
}: PayAllowancesSectionProps) {
  const { sundayTotal } = allowances;
  /* La liste des dimanches faits est repliée par défaut : la carte reste un
     résumé, et on ne déroule les dates que si on vient les vérifier. */
  const [sundayListOpen, setSundayListOpen] = useState(false);
  const [openedPrime, setOpenedPrime] = useState("");
  /* Les fériés payés sur cette paie dont la compensation reste à choisir. */
  const holidaysToDecide = [...allowances.holidays, ...allowances.compensated].filter((item) => {
    if (item.choice) return false;
    const paid = holidayPayslip(item.key).monthIndex;
    const payYear = Number(item.key.slice(0, 4)) + (paid < Number(item.key.slice(5, 7)) - 1 ? 1 : 0);
    return paid === month && payYear === year;
  }).length;
  const variableRows: Array<{ label: string; quantity: string; amount: number | null; pendingLabel?: string }> = [
    {
      label: "Dimanches",
      quantity: monthPay?.sundayCount
        ? `${sundayCountLabel(monthPay.sundayCount)} dimanche${s(monthPay.sundayCount)} versé${s(monthPay.sundayCount)} sur cette paie`
        : "Aucun dimanche versé sur cette paie",
      amount: monthPay?.sunday || 0,
    },
    // Compté avec les primes, comme sur la page principale et dans le détail
    // du calcul : le total est le même partout.
    {
      label: "Forfait dimanches",
      quantity: "le même chaque mois, que vous travailliez des dimanches ou non",
      amount: SUNDAY_ALLOWANCE.monthlyFlat,
    },
    {
      label: "Jours fériés",
      quantity: holidaysToDecide
        ? `${holidaysToDecide} férié${s(holidaysToDecide)} à décider sur cette paie`
        : `${monthPay?.holidayCount || 0} concerné${s(monthPay?.holidayCount || 0)}`,
      // Un férié encore à décider ne vaut pas zéro : la pastille l'attend.
      amount: holidaysToDecide && !monthPay?.holiday ? null : monthPay?.holiday || 0,
      pendingLabel: "à décider",
    },
    {
      label: "Heures supplémentaires payées",
      quantity: overtimeForPayMonth.cappedMinutes
        ? `${minutesLabel(overtimeForPayMonth.totalMinutes)} déclarées · ${minutesLabel(overtimeForPayMonth.cappedMinutes)} au-delà du plafond de ${minutesLabel(overtimeForPayMonth.capMinutes)}, non payées`
        : minutesLabel(overtimeForPayMonth.totalMinutes),
      amount: overtimeForPayMonth.ready ? overtimeForPayMonth.amount : null,
    },
    {
      label: "Mécénats",
      quantity: minutesLabel(mecenatForPayMonth.totalMinutes),
      amount: mecenatForPayMonth.grossAmountCents / 100,
    },
    // Le CIA n'existe que pour un fonctionnaire : un contractuel n'a pas
    // cette pastille.
    ...(isContractuel ? [] : [{
      label: "CIA",
      quantity: monthPay?.cia
        ? "versé une fois par an, sur cette paie"
        : "versé une fois par an, sur une autre paie",
      amount: monthPay?.cia || 0,
    }]),
  ];
  const variableTotal = variableRows.reduce(
    (total, row) => total + (row.amount || 0),
    0,
  );

  /* Le montant choisi ; un clic ouvre directement les choix, sous la ligne. */
  const holidayChoice = (item: HolidayAllowanceItem) => {
    const editing = holidayChoiceEditing === item.key;
    if (!item.choice)
      return <span className="holiday-pay-pending">À décider</span>;
    return (
      <button
        type="button"
        className={`holiday-pay-amount${editing ? " editing" : ""}`}
        onClick={() => onEditHolidayChoice(editing ? null : item.key)}
        aria-expanded={editing}
        aria-label={`${euros(holidayAllowance(baseSalary, item.choice))}. ${editing ? "Garder" : "Modifier"} le choix de compensation du ${shortDate(item.key)}`}
        title={editing ? "Garder ce choix" : "Cliquer pour modifier le choix"}
      >
        {euros(holidayAllowance(baseSalary, item.choice))}
      </button>
    );
  };
  /* Les choix, en boutons : prime seule, prime + récup et, pour un férié
     travaillé, l'échange avec un collègue. Toujours visibles tant que rien
     n'est décidé, et à la demande ensuite. */
  const holidayOptions = (item: HolidayAllowanceItem, canExchange: boolean) => {
    if (item.choice && holidayChoiceEditing !== item.key) return null;
    return (
      <tr className="holiday-pay-options-row">
        <td colSpan={2}>
          <div className="holiday-pay-options" role="group" aria-label={`Compensation du ${shortDate(item.key)}`}>
            {HOLIDAY_PAY_OPTIONS.map((option) => option.value ? (
              <button
                key={option.value}
                type="button"
                className={item.choice === option.value ? "selected" : undefined}
                aria-pressed={item.choice === option.value}
                onClick={() => {
                  onEditHolidayChoice(null);
                  void onChooseHolidayPay(item.key, option.value as HolidayPay);
                }}
              >
                <span>{option.label}</span>
                {holidayAllowance(baseSalary, option.value as HolidayPay) > 0 ? <small>{euros(holidayAllowance(baseSalary, option.value as HolidayPay))}</small> : null}
              </button>
            ) : null)}
            {canExchange && onExchangeHoliday ? (
              <button type="button" className="exchange" onClick={() => { onEditHolidayChoice(null); onExchangeHoliday(item.key); }}>
                <span>Échanger</span>
                <small>avec un collègue</small>
              </button>
            ) : null}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <>
      <section className="allowance-card variable-pay-card" aria-labelledby="variable-pay-title">
        {/* Le même navigateur de mois que Ma paie ; puis une pastille par
            prime, verte si elle rapporte, grise sinon ; un appui affiche son
            détail. Le total ferme la carte. */}
        <PayMonthNav month={month} year={year} onPreviousMonth={() => onChangeMonth(-1)} onNextMonth={() => onChangeMonth(1)} onToday={onGoToday} heading="h3" titleId="variable-pay-title" />
        <div className="variable-pay-pills" role="group" aria-label="Primes de cette paie">
          {variableRows.map((row) => (
            <button
              key={row.label}
              type="button"
              className={`variable-pay-pill${row.amount === null ? " pending" : row.amount > 0 ? " positive" : row.amount < 0 ? " negative" : " zero"}`}
              aria-pressed={openedPrime === row.label}
              onClick={() => setOpenedPrime((current) => (current === row.label ? "" : row.label))}
            >
              <span>{row.label === "Heures supplémentaires payées" ? "Heures sup" : row.label === "Forfait dimanches" ? "Forfait" : row.label}</span>
              <b>{row.amount === null ? row.pendingLabel ?? "à calculer" : euros(row.amount)}</b>
            </button>
          ))}
        </div>
        {openedPrime ? (
          <p className="variable-pay-pill-detail" role="status">
            <strong>{openedPrime}</strong> · {variableRows.find((row) => row.label === openedPrime)?.quantity}
          </p>
        ) : null}
        <p className={`variable-pay-footer${variableTotal ? "" : " zero"}`}>
          <span>Total brut variable</span>
          <strong>{euros(variableTotal)}</strong>
        </p>
      </section>

      {/* Le résumé à trois cases est retiré : seuls les fériés encore à
          trancher sont signalés, juste avant leur carte. */}
      {allowances.holidayPending ? (
        <div className="allowance-summary-alert">
          <span aria-hidden="true">!</span>
          <strong>
            {allowances.holidayPending} jour{s(allowances.holidayPending)} férié{s(allowances.holidayPending)} à décider
          </strong>
          <small>Choisissez la compensation dans le détail ci-dessous.</small>
        </div>
      ) : null}

      <div className="allowance-detail-stack">
        <section className="allowance-card">
          <header>
            <span>Dimanches {allowances.year}</span>
            <strong>
              {sundayCountLabel(allowances.sundayDone)} <em>faits</em> · {sundayCountLabel(allowances.sundayLeft)}{" "}
              <em>à venir</em>
            </strong>
          </header>
          <p className="allowance-note">
            {sundayCountLabel(allowances.sundayDone)} dimanche{s(allowances.sundayDone)} effectué{s(allowances.sundayDone)} sur {allowances.sundaysScheduledPast}{" "}
            à ce jour
          </p>
          <table className="allowance-table">
            <tbody>
              {SUNDAY_TIERS.map((tier) => {
                const size = Number.isFinite(tier.to)
                  ? tier.to - tier.from + 1
                  : 0;
                const reached = Math.max(
                  0,
                  Math.min(
                    allowances.sundayDone,
                    size ? tier.to : allowances.sundayDone,
                  ) - (tier.from - 1),
                );
                const current = tier.label === allowances.tier.label;
                return (
                  <tr key={tier.label} className={current ? "current" : ""}>
                    <th scope="row">
                      Socle {tier.label}
                      {current ? <small>vous y êtes</small> : null}
                    </th>
                    <td>
                      {size ? (
                        <>
                          <span className="allowance-progress">
                            <i style={{ width: `${(reached / size) * 100}%` }} />
                          </span>
                          {reached} / {size}
                        </>
                      ) : reached}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="allowance-note">
            {sundayCountLabel(allowances.sundayCount)} dimanches sur l’année.{" "}
            {sundayTotal.unpaid
              ? `${sundayTotal.unpaid} au-delà du ${SUNDAY_ALLOWANCE.paidUntil}e : travaillés pour rien.`
              : `Plafond à ${SUNDAY_ALLOWANCE.paidUntil}, vous restez en dessous.`}
          </p>
          {/* Le détail des dimanches déjà faits se déplie ici, sous les
              socles : la carte reste un résumé tant qu'on ne le demande pas.
              Ouvert, il prolonge l'en-tête en frise chronologique par paie. */}
          {(() => {
            const sundayFlatCount = Math.min(allowances.sundayCount, SUNDAY_ALLOWANCE.flatUntil);
            const sundayPaidCount = sundayTotal.perSundayCount;
            const sundayUnpaidCount = sundayTotal.unpaid;
            return (
              <div className={`sunday-dates-panel${sundayListOpen ? " is-open" : ""}`}>
                <button
                  type="button"
                  className="allowance-overview-toggle sunday-dates-toggle"
                  aria-expanded={sundayListOpen}
                  aria-controls="sunday-done-list"
                  onClick={() => setSundayListOpen((open) => !open)}
                >
                  <span className="sunday-dates-icon" aria-hidden="true">
                    <b>{sundayCountLabel(allowances.sundayCount)}</b>
                    <i>dim.</i>
                  </span>
                  <span className="sunday-dates-copy">
                    <strong>Détails des dimanches</strong>
                    <small>
                      {allowances.sundays.length
                        ? `${sundayCountLabel(allowances.sundayDone)} fait${s(allowances.sundayDone)}${
                            allowances.sundayLeft > 0
                              ? ` · ${sundayCountLabel(allowances.sundayLeft)} à venir`
                              : ""
                          }${
                            sundayPaidCount > 0
                              ? ` · ${sundayCountLabel(sundayPaidCount)} payé${s(sundayPaidCount)}`
                              : ""
                          }`
                        : "Aucun dimanche travaillé"}
                    </small>
                    {allowances.sundayCount > 0 ? (
                      <span className="sunday-dates-bar" aria-hidden="true">
                        {sundayFlatCount > 0 ? <i className="flat" style={{ flexGrow: sundayFlatCount }} /> : null}
                        {sundayPaidCount > 0 ? <i className="paid" style={{ flexGrow: sundayPaidCount }} /> : null}
                        {sundayUnpaidCount > 0 ? <i className="unpaid" style={{ flexGrow: sundayUnpaidCount }} /> : null}
                      </span>
                    ) : null}
                  </span>
                  <em>
                    <span className="sunday-dates-action">{sundayListOpen ? "Masquer les dates" : "Voir les dates"}</span>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </em>
                </button>
                {sundayListOpen ? (
                  <SundayDetailsList allowances={allowances} onClose={() => setSundayListOpen(false)} />
                ) : null}
              </div>
            );
          })()}
        </section>

        {/* Ancre : l'accueil renvoie ici quand des fériés restent à trancher. */}
        <section className="allowance-card" id="holiday-choices">
          <header>
            <span>Jours fériés {allowances.year}</span>
            <strong>{allowances.holidays.length} <em>travaillés</em></strong>
          </header>
          {allowances.holidays.length || allowances.cancelledHolidays.length ? (
            <table className="allowance-table">
              <tbody>
                {allowances.holidays.map((item) => (
                  <Fragment key={item.key}>
                    <tr>
                      <th scope="row">
                        {item.name}
                        <small>{shortDate(item.key)} · {holidayPayslip(item.key).label}</small>
                      </th>
                      <td className={item.choice ? "" : "pending"}>
                        <div className="holiday-pay-cell">{holidayChoice(item)}</div>
                      </td>
                    </tr>
                    {holidayOptions(item, true)}
                  </Fragment>
                ))}
                {allowances.cancelledHolidays.map((item) => (
                  <tr key={`cancelled-${item.key}`} className="holiday-cancelled">
                    <th scope="row">
                      {item.name}
                      <small>{shortDate(item.key)}</small>
                    </th>
                    <td><strong>Annulé</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="allowance-note">Aucun férié travaillé cette année.</p>
          )}
        </section>

        {allowances.compensated.length > 0 && (
          <section className="allowance-card">
            <header>
              <span>Fériés compensés {allowances.year}</span>
              <strong>{allowances.compensated.length} <em>non travaillés</em></strong>
            </header>
            <table className="allowance-table">
              <tbody>
                {allowances.compensated.map((item) => (
                  <Fragment key={item.key}>
                    <tr>
                      <th scope="row">
                        {item.name}
                        <small>{shortDate(item.key)} · paie de février {allowances.year + 1}</small>
                      </th>
                      <td className={item.choice ? "" : "pending"}>
                        <div className="holiday-pay-cell">{holidayChoice(item)}</div>
                      </td>
                    </tr>
                    {holidayOptions(item, false)}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </>
  );
}
