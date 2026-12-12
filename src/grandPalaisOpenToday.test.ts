import { describe, expect, it } from "vitest";
import { openGalleriesToday, shortGalleryEndLabel, shortGalleryLabel } from "./grandPalaisOpenToday";
import type { GrandPalaisProgramData } from "./grandPalaisProgramData";

describe("galeries ouvertes aujourd’hui", () => {
  it("abrège les noms d’espaces en pastilles courtes lisibles", () => {
    expect(shortGalleryLabel("galleries34", "Galeries 3 et 4")).toBe("Gal 3/4");
    expect(shortGalleryLabel("gallery7", "Galerie 7")).toBe("Gal 7");
    expect(shortGalleryLabel("gallery8", "Galerie 8")).toBe("Gal 8");
    expect(shortGalleryLabel("gallery910", "Galeries 9 et 10")).toBe("Gal 9/10");
    expect(shortGalleryLabel("childrenPalace", "Palais des enfants")).toBe("PDE");
    expect(shortGalleryLabel("nef", "Nef")).toBe("Nef");
    expect(shortGalleryLabel("other:galerie-6-1", "Galerie 6.1")).toBe("Gal 6.1");
  });

  it("liste les espaces ouverts dans l’ordre et dédoublonne les expos à cheval sur deux années", () => {
    const program: GrandPalaisProgramData = {
      nef: {
        label: "Nef",
        heading: "Nef",
        schedule: { 2026: [{ title: "Grand Palais de Glace", period: "", startsOn: "2026-12-12", endsOn: "2027-01-06" }] },
      },
      galleries34: {
        label: "Galeries 3 et 4",
        heading: "Galeries 3 et 4",
        schedule: {
          2026: [{ title: "Cezanne et nous", period: "", startsOn: "2026-09-23", endsOn: "2027-01-17" }],
          2027: [{ title: "Cezanne et nous", period: "", startsOn: "2026-09-23", endsOn: "2027-01-17" }],
        },
      },
      childrenPalace: {
        label: "Palais des enfants",
        heading: "Palais des enfants",
        schedule: { 2026: [{ title: "Transparence", period: "", startsOn: "2025-06-20", endsOn: "2027-03-17" }] },
      },
      gallery7: {
        label: "Galerie 7",
        heading: "Galerie 7",
        schedule: { 2026: [{ title: "Expo 7", period: "", startsOn: "2026-12-01", endsOn: "2027-01-31" }] },
      },
      gallery8: {
        label: "Galerie 8",
        heading: "Galerie 8",
        schedule: { 2026: [{ title: "Expo 8", period: "", startsOn: "2026-12-01", endsOn: "2027-01-31" }] },
      },
    };
    const result = openGalleriesToday("2026-12-15", [], program);
    expect(result.closedLabel).toBeUndefined();
    expect(result.items.map((item) => item.shortLabel)).toEqual(["Gal 3/4", "Gal 8", "Gal 7", "PDE", "Nef"]);
    expect(shortGalleryEndLabel("2027-01-17", "2026-12-15")).toBe("jusqu’au 17 janv.");
    expect(shortGalleryEndLabel("2026-12-15", "2026-12-15")).toBe("dernier jour");
  });

  it("signale une fermeture exceptionnelle au lieu d’afficher les galeries ouvertes", () => {
    const result = openGalleriesToday("2026-09-09");
    expect(result.closedLabel).toMatch(/Fermeture exceptionnelle/i);
    expect(result.items).toEqual([]);
  });
});
