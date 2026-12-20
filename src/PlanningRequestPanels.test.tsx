import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RequestChooserDialog, WishConversionDialog, wishChoiceType, wishConversionSummary } from "./PlanningRequestPanels";

describe("transformation des congés souhaités", () => {
  it("résume les natures choisies et compte les lignes laissées vides comme gardées", () => {
    expect(wishConversionSummary({ a: "annual", b: "rtt", c: "annual", d: "fraction", e: "cet" })).toBe("2 CA · 1 RTT · 1 FRA · 1 CET");
    expect(wishConversionSummary({ a: "annual", b: undefined, c: undefined })).toBe("1 CA · 2 gardés en souhait");
    expect(wishConversionSummary({ a: "half:morning", b: "half:afternoon", c: "cet" })).toBe("2 demi-journée · 1 CET");
    // Un souhait du matin : demi-journée en CA, journée entière en RTT.
    expect(wishConversionSummary({ a: "annual", b: "rtt" }, 2, { a: "morning", b: "morning" })).toBe("1 RTT · 1 demi-journée CA");
  });

  it("donne à chaque nature la couleur de son type", () => {
    expect(wishChoiceType("half:afternoon")).toBe("half");
    expect(wishChoiceType("exceptional")).toBe("exceptional");
    expect(wishChoiceType("childcare")).toBe("childcare");
  });

  it("part de lignes vides ; « Autre » propose les demi-journées, le CET et l’annulation", () => {
    const html = renderToStaticMarkup(
      <WishConversionDialog dates={["2026-10-22", "2026-10-23"]} onClose={() => {}} onContinue={() => {}} />,
    );
    expect(html).toContain("Transformer 2 souhaits");
    expect(html.match(/<li class="kept">/g)).toHaveLength(2);
    expect(html).toContain("Une ligne laissée vide reste un souhait");
    expect(html).toContain("Choisissez au moins une nature");
    expect(html).not.toContain("Garder");
    for (const label of ["Demi-journée · matin", "Demi-journée · après-midi", "CET", "Annuler le souhait"])
      expect(html).toContain(label);
    expect(html).not.toContain("Jour exceptionnel");
    expect(html).not.toContain("Garde d’enfant");
  });

  it("n’offre que l’annulation à un souhait déjà d’un matin ou d’un après-midi", () => {
    const html = renderToStaticMarkup(
      <WishConversionDialog dates={["2026-10-22"]} moments={{ "2026-10-22": "morning" }} onClose={() => {}} onContinue={() => {}} />,
    );
    expect(html).toContain("Annuler le souhait");
    expect(html).not.toContain("Demi-journée · matin");
  });

  it("affiche le solde CA, RTT et fractionnement dans le bandeau de soldes", () => {
    const html = renderToStaticMarkup(
      <WishConversionDialog
        dates={["2027-05-15", "2027-06-05"]}
        balancesByYear={{ 2027: { annual: 25, rtt: 9, fraction: 2 } }}
        onClose={() => {}}
        onContinue={() => {}}
      />,
    );
    expect(html).toContain("25\u00A0j");
    expect(html).toContain("9\u00A0j");
    expect(html).toContain("2\u00A0j");
    expect(html).toContain("Soldes 2027");
  });
});

describe("fenêtre « Que voulez-vous poser ? »", () => {
  it("propose la durée d’un CA sous sa ligne, d’un toucher", () => {
    const onChoose = vi.fn();
    const html = renderToStaticMarkup(
      <RequestChooserDialog open requestChooserDate={null} onClose={vi.fn()} onChoose={onChoose} />,
    );
    expect(html).toMatch(/<strong>Congés annuels<\/strong>[\s\S]*?<div class="request-choice-moments leave-choice-annual" role="group" aria-label="Durée du CA"><button type="button">Journée<\/button><button type="button">Matin<\/button><button type="button">Après-midi<\/button><\/div>[\s\S]*?<strong>RTT<\/strong>/);
    // RTT et fractionnement se posent en journée : pas de durée sous eux.
    expect(html.match(/request-choice-moments/g)).toHaveLength(1);
  });

  it("range Divers et Congé souhaité parmi les absences et repères, même depuis Poser un congé", () => {
    const html = renderToStaticMarkup(
      <RequestChooserDialog open requestChooserDate={null} onClose={vi.fn()} onChoose={vi.fn()} />,
    );
    const family = html.indexOf('<h3 id="request-family-absence">Absences et repères</h3>');
    const divers = html.indexOf('<button type="button" class="request-choice-row leave-choice-other"><i aria-hidden="true"></i><strong>Divers</strong><span>Jour non travaillé</span></button>');
    const wish = html.indexOf('<button type="button" class="request-choice-row leave-choice-wish"><i aria-hidden="true"></i><strong>Congé souhaité</strong><span>Sans solde</span></button>');
    expect(family).toBeGreaterThan(-1);
    expect(divers).toBeGreaterThan(family);
    expect(wish).toBeGreaterThan(family);
  });

  it("propose le congé annuel anticipé sur l’année suivante uniquement quand tous les compteurs sont à zéro", () => {
    const withRemaining = renderToStaticMarkup(
      <RequestChooserDialog
        open
        requestChooserDate={null}
        balances={{ year: 2026, otherYear: false, leave: { annual: 0, rtt: 1, fraction: 0 }, recoveryMinutes: 0, cetDays: null }}
        onClose={vi.fn()}
        onChoose={vi.fn()}
      />,
    );
    expect(withRemaining).not.toContain("anticipé");

    const allZero = renderToStaticMarkup(
      <RequestChooserDialog
        open
        requestChooserDate={null}
        balances={{ year: 2026, otherYear: false, leave: { annual: 0, rtt: 0, fraction: 0 }, nextYearAnnual: 29, recoveryMinutes: 0, cetDays: null }}
        onClose={vi.fn()}
        onChoose={vi.fn()}
      />,
    );
    expect(allZero).toContain("<strong>Congés annuels 2027 (anticipé)</strong>");
    expect(allZero).toContain("29 jours restants en 2027");
  });
});
