import type { PayStatus } from "./appModel";
import { isPayMonth, payMonthKey, payMonthLabel } from "./deductionPayMonth";

/** Où envoyer les formulaires du CET : la boîte de la DRH prévue pour cela,
 *  et non une personne (indiqué par l'administrateur le 20 novembre 2026). */
export const CET_RECIPIENT = "DRH-CET@centrepompidou.fr";

export type CetCategory = "A" | "B" | "C";
export type CetEmployer = "ministry" | "public-establishment";
export type CetWorkRule =
  | "administrative"
  | "night_security"
  | "day_security"
  | "fire_12h"
  | "fire_24h"
  | "visitor_service"
  | "gtb_day"
  | "gtb_night"
  | "nurse"
  | "audiovisual_operations"
  | "visitor_service_assistant"
  | "cashier"
  | "pass_office"
  | "room_management"
  | "president_driver"
  | "part_time_90"
  | "part_time_80"
  | "part_time_70"
  | "part_time_60"
  | "part_time_50";
export type CetOperationKind =
  | "deposit"
  | "leave"
  | "indemnity"
  | "rafp"
  | "adjustment";
export type CetDepositSource = "annual" | "rtt" | "fraction";

export type CetOperation = {
  id: string;
  date: string;
  kind: CetOperationKind;
  days: number;
  source?: CetDepositSource;
  note?: string;
  /** Mois de paie (« AAAA-MM ») sur lequel une indemnisation est intégrée. */
  payMonth?: string;
};

export type CetAccount = {
  enabled: boolean;
  employer: CetEmployer;
  employerName: string;
  category: CetCategory;
  workRule: CetWorkRule;
  hasOneYearService: boolean;
  isTrainee: boolean;
  openedOn: string;
  initialBalance: number;
  /** Un solde acquis au titre du relèvement exceptionnel de 2024 peut rester
   * supérieur au plafond ordinaire de 60 jours. Il n'ouvre pas un nouveau
   * droit à alimenter au-delà de ce solde. */
  legacyCap70: boolean;
  operations: CetOperation[];
};

export type CetStoredAccount = {
  enabled?: unknown;
  employer?: unknown;
  employer_name?: unknown;
  category?: unknown;
  work_rule?: unknown;
  has_one_year_service?: unknown;
  is_trainee?: unknown;
  opened_on?: unknown;
  initial_balance?: unknown;
  legacy_cap_70?: unknown;
  operations?: unknown;
};

export const CET_INDEMNITY_RATES: Record<CetCategory, number> = {
  A: 150,
  B: 100,
  C: 83,
};
export const CET_OPTION_THRESHOLD = 15;
export const CET_ORDINARY_CAP = 60;
export const CET_MAX_ANNUAL_PROGRESSION = 10;

export type CetWorkRuleDetails = {
  label: string;
  minimumAnnualDaysTaken: number;
  maximumAnnualDeposit: number;
  maximumRttDeposit: number;
};

/** Barème transmis par le Centre Pompidou. Les jours de fractionnement
 * s'ajoutent aux maxima CA/RTT indiqués dans le tableau. */
export const CET_WORK_RULES = Object.fromEntries(
  "administrative:20,12,12;night_security:15,9,9;day_security:15,9,3;fire_12h:12,8,0;fire_24h:6,4,0;visitor_service:18,11,15;gtb_day:12,7,0;gtb_night:14,9,0;nurse:16,11,7;audiovisual_operations:16,11,4;visitor_service_assistant:18,12,10;cashier:15,9,10;pass_office:16,11,4;room_management:20,12,0;president_driver:9,6,0;part_time_90:18,11,10;part_time_80:15,10,9;part_time_70:14,8,8;part_time_60:11,8,7;part_time_50:10,6,6"
    .split(";")
    .map((e) => {
      const [k, v] = e.split(":");
      const [a, b, c] = v.split(",").map(Number);
      return [k, { label: "", minimumAnnualDaysTaken: a, maximumAnnualDeposit: b, maximumRttDeposit: c }];
    }),
) as Record<CetWorkRule, CetWorkRuleDetails>;

const kinds = new Set<CetOperationKind>([
  "deposit",
  "leave",
  "indemnity",
  "rafp",
  "adjustment",
]);
const sources = new Set<CetDepositSource>(["annual", "rtt", "fraction"]);

/** « Non, je n’ai pas de CET » : le rappel de l’accueil se tait jusqu’à
 *  l’année suivante. L’année est retenue sur cet appareil seulement ; la
 *  réponse, elle, est enregistrée sur le compte. */
const CET_DECLINED_KEY = "planning:cet-reminder-no";
export function cetDeclinedYear() {
  try { return Number(localStorage.getItem(CET_DECLINED_KEY)) || 0; } catch { return 0; }
}
export function rememberCetDeclined(year: number) {
  try { localStorage.setItem(CET_DECLINED_KEY, String(year)); } catch { /* Tu pour cette visite seulement. */ }
}

export function emptyCetAccount(): CetAccount {
  return {
    enabled: true,
    employer: "public-establishment",
    employerName: "Centre Pompidou",
    category: "C",
    workRule: "visitor_service",
    hasOneYearService: true,
    isTrainee: false,
    openedOn: "",
    initialBalance: 0,
    legacyCap70: false,
    operations: [],
  };
}

/** Le solde officiel d'un CET, tel qu'il figure sur le relevé RH : des jours
 *  entiers, de 0 à 200. Message à afficher, ou "" s'il convient. */
export function cetBalanceError(initialBalance: number) {
  return Number.isInteger(initialBalance) && initialBalance >= 0 && initialBalance <= 200
    ? ""
    : "Indiquez un solde officiel en jours entiers, entre 0 et 200.";
}

/** Le compte d'un CET dont les droits sont déjà ouverts, suivi à partir du
 *  solde du relevé RH : agent d'accueil et de surveillance du Centre
 *  Pompidou, catégorie C. Mon CET et le rappel de l'accueil l'enregistrent
 *  de la même façon. */
export function openedCetAccount(account: CetAccount): CetAccount {
  const d = emptyCetAccount();
  return { ...account, enabled: true, employer: d.employer, employerName: d.employerName, category: d.category, workRule: d.workRule };
}

export function cetAccountFromApi(value: unknown): CetAccount | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as CetStoredAccount;
  const operations = Array.isArray(raw.operations)
    ? raw.operations.flatMap((candidate) => {
        if (!candidate || typeof candidate !== "object") return [];
        const operation = candidate as Record<string, unknown>;
        if (
          typeof operation.id !== "string" ||
          typeof operation.date !== "string" ||
          !kinds.has(operation.kind as CetOperationKind) ||
          typeof operation.days !== "number" ||
          !Number.isFinite(operation.days)
        )
          return [];
        const source = sources.has(operation.source as CetDepositSource)
          ? (operation.source as CetDepositSource)
          : undefined;
        const rawPayMonth = operation.pay_month ?? operation.payMonth;
        const payMonth = operation.kind === "indemnity" && isPayMonth(rawPayMonth) ? rawPayMonth : undefined;
        return [{
          id: operation.id,
          date: operation.date,
          kind: operation.kind as CetOperationKind,
          days: operation.days,
          source,
          note: typeof operation.note === "string" ? operation.note : undefined,
          ...(payMonth ? { payMonth } : {}),
        }];
      })
    : [];
  return {
    ...emptyCetAccount(),
    enabled: raw.enabled !== false,
    openedOn: typeof raw.opened_on === "string" ? raw.opened_on : "",
    initialBalance:
      typeof raw.initial_balance === "number" &&
      Number.isFinite(raw.initial_balance)
        ? raw.initial_balance
        : 0,
    legacyCap70: raw.legacy_cap_70 === true,
    operations,
  };
}

export function cetBalance(account: CetAccount) {
  return account.operations.reduce((balance, operation) => {
    if (operation.kind === "deposit") return balance + operation.days;
    if (operation.kind === "adjustment") return balance + operation.days;
    return balance - operation.days;
  }, account.initialBalance);
}

export function cetYearEndSummary(
  account: CetAccount,
  status: PayStatus,
) {
  const balance = Math.max(0, cetBalance(account));
  const protectedDays = Math.min(balance, CET_OPTION_THRESHOLD);
  const optionDays = Math.max(0, balance - CET_OPTION_THRESHOLD);
  const indemnityRate = CET_INDEMNITY_RATES[account.category];
  return {
    balance,
    protectedDays,
    optionDays,
    indemnityRate,
    estimatedIndemnity: optionDays * indemnityRate,
    canUseRafp: status === "fonctionnaire",
  };
}

export function cetDepositCapacity(currentBalance: number) {
  const nonNegativeBalance = Math.max(0, currentBalance);
  const cap = Math.max(CET_ORDINARY_CAP, nonNegativeBalance);
  const roomUnderCap = Math.max(0, cap - nonNegativeBalance);
  const roomBeforeThreshold = Math.max(
    0,
    CET_OPTION_THRESHOLD - nonNegativeBalance,
  );
  return Math.min(
    roomUnderCap,
    roomBeforeThreshold + CET_MAX_ANNUAL_PROGRESSION,
  );
}

export function cetAvailableWholeDays(values: {
  annual: number;
  rtt: number;
  fraction: number;
}) {
  return {
    annual: Math.max(0, Math.floor(values.annual)),
    rtt: Math.max(0, Math.floor(values.rtt)),
    fraction: Math.max(0, Math.floor(values.fraction)),
  };
}

export function cetDepositEligibility(
  annualDaysTaken: number,
  minimumAnnualDaysTaken = 20,
) {
  return annualDaysTaken >= minimumAnnualDaysTaken
    ? { eligible: true as const, missingDays: 0 }
    : {
        eligible: false as const,
        missingDays: Math.max(0, minimumAnnualDaysTaken - annualDaysTaken),
      };
}

export function cetDepositWindow(dateKey: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return { open: false, year: 0 };
  const year = Number(match[1]);
  return {
    open: dateKey >= `${year}-11-15` && dateKey <= `${year}-12-31`,
    year,
  };
}

export function cetDepositsForYear(account: CetAccount, year: number) {
  return account.operations.filter(
    (operation) =>
      operation.kind === "deposit" && operation.date.startsWith(`${year}-`),
  );
}

export function cetSourceDepositCapacity(
  account: CetAccount,
  source: CetDepositSource,
  availableWholeDays: number,
  dateKey: string,
) {
  const { year } = cetDepositWindow(dateKey);
  const rule = CET_WORK_RULES[account.workRule];
  const sourceMaximum = source === "annual"
    ? rule.maximumAnnualDeposit
    : source === "rtt"
      ? rule.maximumRttDeposit
      : 2;
  const alreadyDeposited = year
    ? cetDepositsForYear(account, year)
        .filter((operation) => operation.source === source)
        .reduce((total, operation) => total + operation.days, 0)
    : 0;
  return Math.max(
    0,
    Math.min(
      Math.floor(availableWholeDays),
      sourceMaximum - alreadyDeposited,
      cetDepositCapacity(cetBalance(account)),
    ),
  );
}

/** Le congé CET déjà posé dans le planning, retiré du solde suivi. */
export function withPlannedCetLeave(account: CetAccount, plannedLeaveDays: number, dateKey: string): CetAccount {
  return plannedLeaveDays > 0
    ? { ...account, operations: [...account.operations, { id: "planning-cet-leave", date: dateKey, kind: "leave", days: plannedLeaveDays, note: "Congés CET du planning" }] }
    : account;
}

/** Ce que la demande annuelle peut verser, par origine puis en tout : les
 *  soldes en jours entiers, les maxima du cycle, le plafond et la
 *  progression annuelle. Mon CET et le rappel de l'accueil le partagent. */
export function cetDepositableDays(
  account: CetAccount,
  remaining: { annual: number; rtt: number; fraction: number },
  year: number,
) {
  const whole = cetAvailableWholeDays(remaining);
  const bySource: Record<CetDepositSource, number> = { annual: 0, rtt: 0, fraction: 0 };
  for (const source of Object.keys(bySource) as CetDepositSource[])
    bySource[source] = cetSourceDepositCapacity(account, source, whole[source], `${year}-11-15`);
  return {
    bySource,
    total: Math.min(
      whole.annual + whole.rtt + whole.fraction,
      cetDepositCapacity(cetBalance(account)),
      bySource.annual + bySource.rtt + bySource.fraction,
    ),
  };
}

/** Répartit un versement sur les origines disponibles, en commençant par les
 *  RTT (non reportables au-delà du 31 décembre), puis le fractionnement et les CA. */
export function cetAllocateDeposit(
  days: number,
  available: Record<CetDepositSource, number>,
): Record<CetDepositSource, number> {
  let left = Math.max(0, Math.floor(days));
  const out: Record<CetDepositSource, number> = { annual: 0, rtt: 0, fraction: 0 };
  for (const source of ["rtt", "fraction", "annual"] as const) {
    const take = Math.min(left, Math.max(0, Math.floor(available[source])));
    out[source] = take;
    left -= take;
  }
  return out;
}

export function cetOptionCapacity(account: CetAccount) {
  return Math.max(0, cetBalance(account) - CET_OPTION_THRESHOLD);
}

export const CET_OPERATION_LABELS: Record<CetOperationKind, string> = {
  deposit: "Alimentation",
  leave: "Congé pris sur le CET",
  indemnity: "Indemnisation",
  rafp: "Versement RAFP",
  adjustment: "Correction du solde",
};

export const CET_SOURCE_LABELS: Record<CetDepositSource, string> = {
  annual: "Congés annuels",
  rtt: "RTT",
  fraction: "Fractionnement",
};

export function cetPayMonthOptions(operationDate: string, current?: string) {
  const m = /^(\d{4})-(\d{2})/.exec(operationDate);
  const base = (m ? Number(m[1]) : new Date().getFullYear()) * 12 + (m ? Number(m[2]) - 1 : new Date().getMonth());
  const mk = (value: string) => { const s = payMonthLabel(value); return { value, label: s[0].toUpperCase() + s.slice(1) }; };
  const out = Array.from({ length: 15 }, (_, i) => mk(payMonthKey(Math.floor((base + i) / 12), (base + i) % 12)));
  if (current && isPayMonth(current) && !out.some((x) => x.value === current)) out.unshift(mk(current));
  return out;
}

export function cetIndemnityForPayMonth(account: CetAccount | undefined, year: number, monthIndex: number) {
  const rate = CET_INDEMNITY_RATES[account?.category ?? "C"];
  const key = payMonthKey(year, monthIndex);
  const operations = account?.enabled ? account.operations.filter((o) => o.kind === "indemnity" && o.payMonth === key) : [];
  const days = operations.reduce((s, o) => s + o.days, 0);
  return { days, rate, amount: days * rate, operations };
}

export function cetPendingIndemnities(account: CetAccount | undefined) {
  return account?.enabled ? account.operations.filter((o) => o.kind === "indemnity" && !o.payMonth).sort((a, b) => b.date.localeCompare(a.date)) : [];
}

export function withCetOperationPayMonth(account: CetAccount, id: string, payMonth: string | undefined): CetAccount {
  const v = isPayMonth(payMonth) ? payMonth : undefined;
  return { ...account, operations: account.operations.map((o) => (o.id === id && o.kind === "indemnity" ? { ...o, payMonth: v } : o)) };
}
