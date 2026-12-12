import { grandPalaisExceptionalClosure } from "./grandPalaisClosures";
import { GRAND_PALAIS_PROGRAM, grandPalaisTitleKey, type GrandPalaisProgramData } from "./grandPalaisProgramData";
import { mergeSharedGrandPalaisProgram } from "./grandPalaisProgramMerge";
import type { SharedGrandPalaisEvent } from "./grandPalaisProgramTypes";

export type OpenGalleryTone = "g34" | "g7" | "g8" | "g910" | "pde" | "nef" | "other";

export type OpenGalleryEntry = {
  venueKey: string;
  shortLabel: string;
  venueLabel: string;
  title: string;
  endsOn?: string;
  tone: OpenGalleryTone;
};

export type OpenGalleriesToday = {
  closedLabel?: string;
  items: OpenGalleryEntry[];
};

const VENUE_ORDER = [
  "galleries34",
  "gallery8",
  "gallery7",
  "gallery910",
  "other:galerie-6-1",
  "childrenPalace",
  "nef",
];

const SHORT_LABELS: Record<string, string> = {
  galleries34: "Gal 3/4",
  gallery7: "Gal 7",
  gallery8: "Gal 8",
  gallery910: "Gal 9/10",
  childrenPalace: "PDE",
  nef: "Nef",
};

const VENUE_TONES: Record<string, OpenGalleryTone> = {
  galleries34: "g34",
  gallery7: "g7",
  gallery8: "g8",
  gallery910: "g910",
  childrenPalace: "pde",
  nef: "nef",
};

const SHORT_MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

export function shortGalleryLabel(venueKey: string, venueLabel: string): string {
  return (
    SHORT_LABELS[venueKey] ??
    venueLabel
      .replace(/^Galeries\s+(\d+(?:\.\d+)?)\s+et\s+(\d+(?:\.\d+)?)$/i, "Gal $1/$2")
      .replace(/^Galeries?\s+/i, "Gal ")
  );
}

export function shortGalleryEndLabel(endsOn: string | undefined, todayKey: string): string {
  if (!endsOn) return "en cours";
  if (endsOn === todayKey) return "dernier jour";
  const month = Number(endsOn.slice(5, 7)) - 1;
  const day = Number(endsOn.slice(8, 10));
  if (month < 0 || month > 11 || !day) return "en cours";
  return `jusqu’au ${day === 1 ? "1er" : day} ${SHORT_MONTHS[month]}`;
}

/** Les galeries et espaces ouverts aujourd’hui (avec leur exposition en cours),
 *  dans l’ordre de lecture habituel. Tient compte des fermetures exceptionnelles
 *  et des mises à jour validées par la veille. */
export function openGalleriesToday(
  todayKey: string,
  approved: SharedGrandPalaisEvent[] = [],
  program: GrandPalaisProgramData = GRAND_PALAIS_PROGRAM,
): OpenGalleriesToday {
  const closure = grandPalaisExceptionalClosure(todayKey, approved);
  if (closure) return { closedLabel: closure.label, items: [] };

  const merged = approved.length ? mergeSharedGrandPalaisProgram(program, approved) : program;
  const orderedKeys = [
    ...VENUE_ORDER.filter((key) => key in merged),
    ...Object.keys(merged).filter((key) => !VENUE_ORDER.includes(key)),
  ];

  const items: OpenGalleryEntry[] = [];
  for (const venueKey of orderedKeys) {
    const venue = merged[venueKey];
    if (!venue) continue;
    const seen = new Set<string>();
    for (const entry of Object.values(venue.schedule).flatMap((entries) => entries ?? [])) {
      if (entry.uncertain) continue;
      const active =
        entry.currentlyOpen === true ||
        Boolean(entry.startsOn && entry.endsOn && entry.startsOn <= todayKey && todayKey <= entry.endsOn);
      if (!active) continue;
      const key = grandPalaisTitleKey(entry.title);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        venueKey,
        shortLabel: shortGalleryLabel(venueKey, venue.label),
        venueLabel: venue.label,
        title: entry.title,
        endsOn: entry.endsOn,
        tone: VENUE_TONES[venueKey] ?? "other",
      });
    }
  }
  return { items };
}
