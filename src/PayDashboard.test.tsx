import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PayDashboard } from "./PayDashboard";

const baseProps = {
  month: 9,
  year: 2026,
  gross: 2_600,
  grossComplete: true,
  net: 2_080,
  profileRecap: "Temps plein · Fonctionnaire",
  reliability: { tone: "estimated" as const, label: "Estimation", detail: "Profil annuel" },
  variables: [{ key: "sundays", label: "Dimanches (2)", quantity: "2 × 60 €", amount: 120 }],
  profileContent: <div>Mon profil de paie · toujours visible</div>,
  verificationContent: <div>Choisir le PDF</div>,
  settingsContent: <div>Réglages détaillés</div>,
  settingsOpen: false,
  onPreviousMonth: vi.fn(),
  onNextMonth: vi.fn(),
  onToday: vi.fn(),
  onOpenEstimateDetails: vi.fn(),
  onOpenAllowances: vi.fn(),
  onOpenYear: vi.fn(),
  onOpenMealVouchers: vi.fn(),
  mealVoucherSummary: "20 par mois par défaut, rien en décembre",
};

describe("PayDashboard", () => {
  it("explique les informations manquantes sans masquer une estimation complète", () => {
    const missingFields = ["traitement de base", "taux de prélèvement"];
    const html = renderToStaticMarkup(<PayDashboard {...baseProps} net={null} grossComplete={false} missingFields={missingFields} onCompleteEstimate={vi.fn()} />);
    expect(html).not.toContain("À compléter :");
    expect(html).toContain("Ajouter mon bulletin");
    expect(html).toContain("Votre estimation commence ici");
    expect(html).toContain('class="pay-import-secondary"');
    expect(html).toContain("Compléter manuellement si besoin");
    const complete = renderToStaticMarkup(<PayDashboard {...baseProps} missingFields={missingFields} />);
    expect(complete).not.toContain("Compléter manuellement si besoin");
  });
  it("présente la paie comme un bulletin simplifié", () => {
    const html = renderToStaticMarkup(<PayDashboard {...baseProps} />);
    expect(html).toContain("Octobre 2026");
    expect(html).toContain("Net estimé");
    expect(html).toMatch(/2\s080,00\s€/);
    expect(html).toContain("Les lignes de la paie");
    // Le mois en titre, une flèche de chaque côté.
    expect(html).toContain("Paie de");
    expect(html).toContain('aria-label="Mois précédent"');
    expect(html).toContain('aria-label="Mois suivant"');
    // Le mois d'abord, puis le net et les accès directs, sans volet d'actions.
    expect(html).toContain('class="pay-bulletin-month pay-bulletin-month-nav"');
    expect(html).toContain("Net estimé");
    expect(html).toContain("Primes et jours fériés");
    expect(html).toContain("Vérifier mon bulletin");
    expect(html).toContain('class="pay-bulletin-more"');
    expect(html).not.toContain("Actions utiles");
    expect(html).not.toContain("pay-dashboard-checks");
    // Le geste du mois, seul : vérifier le bulletin.
    expect(html).toContain("Vérifier le bulletin");
    expect(html).toContain("L’année en un coup d’œil");
    expect(html).not.toContain("Profil · réglages");
    // Puis cinq entrées de même facture, le profil résumé sous la sienne.
    expect(html.match(/class="pay-bulletin-shortcut"/g)).toHaveLength(5);
    expect(html).toContain('<b class="pay-bulletin-shortcut-icon meal" aria-hidden="true">');
    expect(html).toMatch(/Titres repas<\/strong><small>20 par mois par défaut, rien en décembre</);
    // Chaque entrée a sa pastille, de la couleur de son sujet.
    expect(html).toContain('<b class="pay-bulletin-shortcut-icon allowances" aria-hidden="true">');
    expect(html).toContain('<b class="pay-bulletin-shortcut-icon year" aria-hidden="true">');
    expect(html).toContain('<b class="pay-bulletin-shortcut-icon profile" aria-hidden="true">');
    expect(html).toMatch(/Profil et réglages<\/strong><small>Temps plein · Fonctionnaire</);
    expect(html).not.toContain("Affiner les valeurs manuellement");
    expect(html).toContain("Détail du calcul");
    expect(html.match(/Primes et jours fériés/g)).toHaveLength(1);
    expect(renderToStaticMarkup(<PayDashboard {...baseProps} allowancesPending={4} />)).toContain("4 fériés à décider");
    expect(html).not.toContain("Mon profil de paie · toujours visible");
    expect(html.indexOf("Net estimé")).toBeLessThan(html.indexOf("Les lignes de la paie"));
    expect(html.indexOf("Les lignes de la paie")).toBeLessThan(html.indexOf("Vérifier le bulletin"));
    expect(html.indexOf("Vérifier le bulletin")).toBeLessThan(html.indexOf("Primes et jours fériés"));
  });

  it("regroupe les lignes du calcul et ouvre le détail des primes", () => {
    const calculation = {
      grossComposition: [
        { key: "base", label: "Traitement de base", detail: "", amount: 1801.73 },
        { key: "residence", label: "Indemnité de résidence", detail: "", amount: 54.05 },
        { key: "ifse", label: "IFSE", detail: "", amount: 416.66 },
        { key: "sunday-flat", label: "Forfait mensuel de dimanches", detail: "", amount: 89.59 },
        { key: "sundays", label: "Dimanches (9)", detail: "", amount: 494.37 },
      ],
      grossDeductions: [],
      grossBeforeDeductions: 2856.4,
      variableAdditions: 494.37,
      netRatioFixed: 78.4,
      netRatioVariable: 86.2,
      estimatedContributions: 571.43,
      navigo: 0,
      mealVoucherDeduction: 0,
      netBeforeTax: 2284.97,
      pasRate: 1.7,
      incomeTax: 41.06,
      totalDeductions: 612.49,
    };
    const variables = [
      { key: "sundays", label: "Dimanches (9)", quantity: "dont 1 reporté", amount: 494.37 },
      { key: "holidays", label: "Jours fériés (1)", quantity: "compensation à décider", amount: 0 },
      { key: "overtime", label: "Heures supplémentaires (2 h 30)", quantity: "traitement de base à compléter", amount: null },
      { key: "mealVoucher", label: "Titres repas", quantity: "aucun titre en décembre", amount: 72 },
    ];
    const html = renderToStaticMarkup(<PayDashboard {...baseProps} calculation={calculation} variables={variables} />);
    expect(html).toContain("Traitement de base");
    // Les indemnités sur une ligne, chaque montant dans le détail ; le
    // forfait des dimanches rejoint les primes, comme dans le détail du calcul.
    expect(html).toContain("résidence 54,05 · IFSE 416,66");
    expect(html).toMatch(/Forfait dimanches[\s\S]*le même chaque mois[\s\S]*\+ 89,59/);
    // Chaque prime avec son détail.
    expect(html).toMatch(/Dimanches \(9\)[\s\S]*dont 1 reporté[\s\S]*\+ 494,37/);
    // Cotisations et impôt sur deux lignes, comme dans la frise.
    expect(html).toMatch(/Cotisations sociales[\s\S]*− 571,43/);
    expect(html).toMatch(/Impôt sur le revenu[\s\S]*prélèvement à la source · 1,7 %[\s\S]*− 41,06/);
    expect(html).toMatch(/Retenues<\/span><b>− 612,49/);
    // Un montant inconnu ne compte pas pour zéro : il est signalé.
    expect(html).toMatch(/Jours fériés \(1\)[\s\S]*class="pending">à décider</);
    expect(html).toMatch(/Heures supplémentaires \(2 h 30\)[\s\S]*class="pending">à vérifier</);
    expect(html).toContain("2 montants en attente");
    expect(html).toContain("Hors 2 montants en attente");
    // Un mois sans titre repas, la retenue d'un mois ordinaire apparaît barrée.
    expect(html).toMatch(/Titres repas[\s\S]*aucun titre en décembre[\s\S]*<s>− 72,00<\/s>/);
    expect(html).toContain("Fixe");
    expect(html).toContain("Primes du mois");
    expect(html).toContain("Retenues");
    // Sous chaque titre, la part du groupe dans le brut (2 600 €).
    expect(html).toMatch(/Fixe<\/span><b>2.272,44<\/b><\/p><span class="pay-bulletin-group-bar" aria-hidden="true"><i style="width:87%"><\/i>/);
    expect(html).toMatch(/Retenues<\/span><b>− 612,49<\/b><\/p><span class="pay-bulletin-group-bar" aria-hidden="true"><i style="width:24%">/);
    // L'espace des milliers est insécable : on ne l'épelle pas.
    expect(html).toMatch(/aria-label="Traitement de base : 1.801,73\. Voir le profil"/);
    // Sous chaque montant, où la ligne mène : le fixe vers le profil, les
    // primes vers leur page, chaque retenue vers son calcul ; la ligne barrée
    // ne mène nulle part.
    const goes = (label: string) => (html.match(new RegExp(`<em>${label}<i aria-hidden="true">›</i></em></span></button>`, "g")) || []).length;
    expect(goes("Voir le profil")).toBe(2);
    expect(goes("Voir les primes")).toBeGreaterThanOrEqual(3);
    expect(goes("Voir le calcul")).toBeGreaterThanOrEqual(2);
    expect(html).not.toContain("Voir le détail");
    expect(html).toMatch(/<div class="pay-bulletin-line">[\s\S]*?Titres repas[\s\S]*?<s>− 72,00<\/s>/);
    // La frise dit la part du brut qui va au net, aux cotisations, à l'impôt.
    expect(html).toMatch(/de brut<\/p>/);
    expect(html).toMatch(/<li class="net"><span>Net<\/span><b>\d+\s%<\/b>/);
    expect(html).toMatch(/<li class="contributions"><span>Cotisations<\/span><b>\d+\s%<\/b>/);
    expect(html).toMatch(/<li class="tax"><span>Impôt<\/span><b>(&lt; )?\d+\s%<\/b>/);
  });

  it("dit sous le net si l’estimation a été vérifiée avec le bulletin", () => {
    // Une simple estimation ne s'annonce pas.
    expect(renderToStaticMarkup(<PayDashboard {...baseProps} />)).not.toContain("pay-bulletin-status");
    const ok = renderToStaticMarkup(<PayDashboard {...baseProps} verification={{ tone: "ok", label: "Comparaison complète — aucun écart" }} />);
    expect(ok).toContain("Vérifiée avec le bulletin");
    const warning = renderToStaticMarkup(<PayDashboard {...baseProps} verification={{ tone: "warning", label: "2 points à vérifier" }} />);
    expect(warning).toContain("Bulletin : 2 points à vérifier");
    // La vérification est rendue d'emblée, masquée tant qu'on ne l'ouvre pas.
    expect(ok).toMatch(/id="pay-dashboard-verification"[^>]*hidden/);
  });

  it("affiche le net payé quand l’écart avec le bulletin est accepté", () => {
    const html = renderToStaticMarkup(
      <PayDashboard
        {...baseProps}
        net={2200.17}
        gross={2795.02}
        savedVerification="ok"
        verification={{ tone: "warning", label: "3 points à vérifier" }}
        acceptedGap={{ expected: 2224.24, gap: -24.07, cause: "un demi-dimanche non payé" }}
      />,
    ).replace(/[  ]/g, " ");
    expect(html).toContain("Net payé");
    expect(html).not.toContain("Net estimé");
    expect(html).toContain("sur 2 795,02 € de brut · bulletin d’octobre");
    // L'écart accepté l'emporte sur le résultat du bulletin encore ouvert.
    expect(html).toContain("Bulletin vérifié · écart accepté");
    expect(html).not.toContain("Bulletin : 3 points à vérifier");
    expect(html).toContain("Prévu 2 224,24 € · un demi-dimanche non payé (− 24,07 €).");
  });

  it("ne montre plus le bloc d'actions utiles", () => {
    const html = renderToStaticMarkup(<PayDashboard {...baseProps} />);
    expect(html).not.toContain("Actions utiles");
    expect(html).not.toContain("À vérifier");
    expect(html).not.toContain("pay-dashboard-checks");
  });

  it("conserve les intitulés et états accessibles", () => {
    const html = renderToStaticMarkup(<PayDashboard {...baseProps} settingsOpen />);
    expect(html).toContain('aria-label="Choisir le mois de paie"');
    expect(html).toContain('aria-label="Mois précédent"');
    expect(html).toContain('aria-controls="pay-dashboard-verification"');
    // Les réglages ouverts déplient profil et éléments, d'un seul geste.
    expect(html).toMatch(/aria-expanded="true" aria-controls="pay-dashboard-tools"/);
    expect(html).toContain("Mon profil de paie");
    expect(html).toContain("Réglages détaillés");
  });

  it("fait toujours totaliser 100 % aux parts de la frise de répartition", () => {
    const html = renderToStaticMarkup(
      <PayDashboard
        {...baseProps}
        gross={2370}
        net={1825.42}
        calculation={{
          grossComposition: [{ key: "base", label: "Traitement de base", detail: "", amount: 2370 }],
          grossDeductions: [],
          grossBeforeDeductions: 2370,
          variableAdditions: 0,
          netRatioFixed: 78.4,
          netRatioVariable: 86.2,
          estimatedContributions: 506,
          navigo: 0,
          mealVoucherDeduction: 0,
          netBeforeTax: 1864,
          pasRate: 1.7,
          incomeTax: 38.58,
          totalDeductions: 544.58,
        }}
      />,
    );
    const legend = html.match(/<ul class="pay-bulletin-legend"[\s\S]*?<\/ul>/)?.[0] ?? "";
    const percents = [...legend.matchAll(/<b>(\d+)\u202f%<\/b>/g)].map((match) => Number(match[1]));
    expect(percents.length).toBeGreaterThan(0);
    expect(percents.reduce((sum, value) => sum + value, 0)).toBe(100);
  });
});
