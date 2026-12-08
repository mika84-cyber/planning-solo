import { useRef, useState } from "react";
import type { OvertimeDisposition } from "./overtime";

export type OvertimeDraft = {
  date: string;
  start: string;
  end: string;
  /** Vide tant que « À payer » ou « À récupérer » n'est pas choisi. */
  disposition: OvertimeDisposition | "";
};

/** Le champ basis dit ce que contient la saisie : « credited », un solde déjà
 *  constitué qu'on reprend tel quel, ou « worked », des heures travaillées
 *  que l'application doit encore majorer. */
export type SolidarityDraft = {
  hours: string;
  minutes: string;
  basis: "credited" | "worked";
};

export type MecenatDraft = { date: string; start: string; end: string };

/** État des dialogues heures supplémentaires et mécénats. */
export function useWorkTimeUiState() {
  const [overtimeDialogOpen, setOvertimeDialogOpen] = useState(false);
  const [solidarityDialogOpen, setSolidarityDialogOpen] = useState(false);
  const [overtimeHistoryOpen, setOvertimeHistoryOpen] = useState(false);
  const [mecenatDialogOpen, setMecenatDialogOpen] = useState(false);
  const [mecenatHistoryOpen, setMecenatHistoryOpen] = useState(false);
  const [mecenatSignupsOpen, setMecenatSignupsOpen] = useState(false);
  const [savingMecenat, setSavingMecenat] = useState(false);
  const [savingOvertime, setSavingOvertime] = useState(false);
  // Rien n'est prérempli : date, horaires et destination se choisissent.
  const [overtimeDraft, setOvertimeDraft] = useState<OvertimeDraft>({ date: "", start: "", end: "", disposition: "" });
  const [solidarityDraft, setSolidarityDraft] = useState<SolidarityDraft>({ hours: "", minutes: "0", basis: "credited" });
  // Rien n'est prérempli : date et horaires se saisissent à chaque mécénat.
  const [mecenatDraft, setMecenatDraft] = useState<MecenatDraft>({ date: "", start: "", end: "" });
  const overtimeSaveInFlightRef = useRef(false);
  const mecenatSaveInFlightRef = useRef(false);
  const lastOvertimeSubmissionRef = useRef({ key: "", at: 0 });
  const lastMecenatSubmissionRef = useRef({ key: "", at: 0 });
  // La date d'inscription retenue : une fois le mécénat déclaré, elle s'efface.
  const retainedSignupRef = useRef<string | null>(null);

  return {
    overtimeDialogOpen, setOvertimeDialogOpen, solidarityDialogOpen, setSolidarityDialogOpen,
    overtimeHistoryOpen, setOvertimeHistoryOpen, mecenatDialogOpen, setMecenatDialogOpen,
    mecenatHistoryOpen, setMecenatHistoryOpen, mecenatSignupsOpen, setMecenatSignupsOpen, savingMecenat, setSavingMecenat,
    savingOvertime, setSavingOvertime, overtimeDraft, setOvertimeDraft,
    solidarityDraft, setSolidarityDraft,
    mecenatDraft, setMecenatDraft, overtimeSaveInFlightRef, mecenatSaveInFlightRef,
    lastOvertimeSubmissionRef, lastMecenatSubmissionRef, retainedSignupRef,
  };
}
