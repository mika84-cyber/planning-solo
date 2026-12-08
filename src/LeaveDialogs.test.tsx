import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ManualAdjustmentsDialog } from "./LeaveDialogs";

describe("fenêtres de congés", () => {
  it("conserve les reprises annuelles et les quatre périodes de dimanches", () => {
    const html = renderToStaticMarkup(
      <ManualAdjustmentsDialog
        open
        year={2026}
        draft={{
          annualUsed: "0",
          rttUsed: "0",
          fractionUsed: "0",
          sundayLeaveJanJun: "0",
          sundayLeaveJulSep: "0",
          sundayLeaveOctNov: "0",
          sundayLeaveDec: "0",
        }}
        setDraft={vi.fn()}
        saving={false}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );

    expect(html).toContain("Reprise sans dates");
    expect(html).toContain("Absences déjà prises en 2026");
    expect(html).toContain("Prime de juillet");
    expect(html).toContain("Prime d’octobre");
    expect(html).toContain("Prime de décembre");
    expect(html).toContain("Prime de janvier 2027");
    expect(html).toContain('aria-label="Ajouter 0,5 jour de Congés annuels"');
    expect(html).toContain('aria-label="Ajouter 1 dimanche de janvier à juin"');
    expect(html).not.toContain("Tout remettre à 0");

    const filled = renderToStaticMarkup(
      <ManualAdjustmentsDialog
        open
        year={2026}
        draft={{
          annualUsed: "3.5",
          rttUsed: "2",
          fractionUsed: "0",
          sundayLeaveJanJun: "1",
          sundayLeaveJulSep: "1",
          sundayLeaveOctNov: "0",
          sundayLeaveDec: "0",
        }}
        setDraft={vi.fn()}
        saving={false}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    expect(filled).toContain("5,5 jours de congé");
    expect(filled).toContain("2 dimanches");
    expect(filled).toContain("Tout remettre à 0");
  });
});
