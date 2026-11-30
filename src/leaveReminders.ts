import { minutesLabel } from "./overtime";
import { fromKey, s } from "./planningLogic";

export type LeaveProactiveReminder = {
  id: "carry-over";
  tone: "urgent" | "warn";
  badge: string;
  badgeUnit?: string;
  kicker?: string;
  title: string;
  detail: string;
  actionLabel?: string;
  actionKind?: "leave" | "recovery";
};

type LeaveReminderInput = {
  year: number;
  todayKey: string;
  annualCarry: {
    fromPrevious: {
      year: number;
      used: number;
      remaining: number;
      fractionRemaining?: number;
      deadline: string;
    } | null;
  };
  /** Minutes de fériés en récupération de l'année précédente encore à poser avant le 30 avril. */
  holidayRecoveryMinutes?: number;
};

const fmt = (v: number) => v.toLocaleString("fr-FR");

/** Rappel proactif de report des congés (CA, fractionnement et fériés en
 *  récupération) jusqu’au 30 avril. */
export function computeLeaveProactiveReminders({
  year,
  todayKey,
  annualCarry,
  holidayRecoveryMinutes = 0,
}: LeaveReminderInput): LeaveProactiveReminder[] {
  const carry = annualCarry.fromPrevious;
  const caLeft = carry?.remaining ?? 0;
  const fracLeft = carry?.fractionRemaining ?? 0;
  const holMin = Math.max(0, Math.round(holidayRecoveryMinutes));
  if (!carry || (caLeft + fracLeft <= 0 && holMin <= 0) || todayKey < `${year}-01-01` || todayKey > carry.deadline) {
    return [];
  }
  const left = Math.max(0, Math.round((fromKey(carry.deadline).getTime() - fromKey(todayKey).getTime()) / 86_400_000));
  const parts = [
    caLeft > 0 ? `${fmt(caLeft)} CA` : "",
    fracLeft > 0 ? `${fmt(fracLeft)} fractionnement${s(fracLeft)}` : "",
    holMin > 0 ? `${minutesLabel(holMin)} férié` : "",
  ].filter(Boolean);
  return [
    {
      id: "carry-over",
      tone: left <= 15 ? "urgent" : "warn",
      badge: "30",
      badgeUnit: "avr",
      kicker: `Report ${carry.year}`,
      title: parts.join(", "),
      detail: "À poser avant le 30 avril",
      actionLabel: "Poser",
      actionKind: caLeft + fracLeft > 0 ? "leave" : "recovery",
    },
  ];
}
