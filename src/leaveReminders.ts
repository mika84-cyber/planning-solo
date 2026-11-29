import { usesFractionRule } from "./fractionRules";
import { fromKey, s } from "./planningLogic";

export type LeaveProactiveReminder = {
  id: "carry-over" | "fraction";
  tone: "urgent" | "warn" | "info" | "ok";
  title: string;
  detail: string;
  progress?: { value: number; max: number };
  actionLabel?: string;
};

type LeaveReminderInput = {
  year: number;
  todayKey: string;
  annualCarry: {
    fromPrevious: { year: number; used: number; remaining: number; deadline: string } | null;
  };
  offSeasonDays: number;
  annualRemaining: number;
};

const fmt = (v: number) => v.toLocaleString("fr-FR");

/** Rappels proactifs de congés pour l’année affichée : report du 30 avril et
 *  paliers de fractionnement (à partir de 2027). */
export function computeLeaveProactiveReminders({
  year,
  todayKey,
  annualCarry,
  offSeasonDays,
  annualRemaining,
}: LeaveReminderInput): LeaveProactiveReminder[] {
  const out: LeaveProactiveReminder[] = [];
  const carry = annualCarry.fromPrevious;
  if (carry && carry.remaining > 0 && todayKey >= `${year}-01-01` && todayKey <= carry.deadline) {
    const left = Math.max(0, Math.round((fromKey(carry.deadline).getTime() - fromKey(todayKey).getTime()) / 86_400_000));
    const n = carry.remaining;
    out.push({
      id: "carry-over",
      tone: left <= 15 ? "urgent" : "warn",
      title: `${fmt(n)} jour${s(n)} reporté${s(n)} de ${carry.year} à poser avant le 30 avril`,
      detail: left === 0
        ? "Dernier jour aujourd’hui pour consommer ce reliquat de CA."
        : `Il reste ${left} jour${s(left)} avant l’échéance (consommés automatiquement en premier).`,
      actionLabel: "Poser des CA",
    });
  }

  const isPastYear = year < Number(todayKey.slice(0, 4));
  if (usesFractionRule(year) && offSeasonDays > 0) {
    const max = offSeasonDays >= 4 ? 7 : 4;
    const missing = Math.round((max - offSeasonDays) * 2) / 2;
    if (offSeasonDays >= 7 || (offSeasonDays >= 4 && (isPastYear || annualRemaining < missing))) {
      const gained = offSeasonDays >= 7 ? 2 : 1;
      out.push({
        id: "fraction",
        tone: "ok",
        title: `${gained} jour${s(gained)} de fractionnement acquis`,
        detail: `${fmt(offSeasonDays)} j de CA posés hors mai–octobre en ${year}.`,
        progress: { value: max, max },
      });
    } else if (!isPastYear && annualRemaining >= missing) {
      out.push({
        id: "fraction",
        tone: "info",
        title: offSeasonDays >= 4
          ? "1 jour de fractionnement acquis"
          : `Fractionnement : plus que ${fmt(missing)} j pour +1 jour`,
        detail: offSeasonDays >= 4
          ? `Plus que ${fmt(missing)} j de CA hors mai–octobre pour débloquer le 2e jour.`
          : `${fmt(offSeasonDays)} / 4 j de CA posés hors mai–octobre en ${year}.`,
        progress: { value: offSeasonDays, max },
        actionLabel: "Poser des CA",
      });
    }
  }

  return out;
}
