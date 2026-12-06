import { describe, expect, it } from "vitest";
import {
  cetAccountFromApi,
  cetAllocateDeposit,
  cetAvailableWholeDays,
  cetBalance,
  cetDepositableDays,
  cetDepositCapacity,
  cetDepositEligibility,
  cetDepositsForYear,
  cetDepositWindow,
  cetIndemnityForPayMonth,
  cetOptionCapacity,
  cetPayMonthOptions,
  cetPendingIndemnities,
  cetSourceDepositCapacity,
  CET_WORK_RULES,
  cetYearEndSummary,
  cetBalanceError,
  emptyCetAccount,
  openedCetAccount,
  withCetOperationPayMonth,
  withPlannedCetLeave,
} from "./cet";

describe("CET", () => {
  it("calcule le solde à partir de l'historique", () => {
    const account = emptyCetAccount();
    account.initialBalance = 12;
    account.operations = [
      { id: "1", date: "2026-12-01", kind: "deposit", days: 8, source: "rtt" },
      { id: "2", date: "2027-02-01", kind: "leave", days: 3 },
      { id: "3", date: "2027-02-02", kind: "adjustment", days: -1 },
    ];
    expect(cetBalance(account)).toBe(16);
  });

  it("sépare les 15 jours conservés des jours soumis à option", () => {
    const account = emptyCetAccount();
    account.initialBalance = 22;
    account.category = "B";
    expect(cetYearEndSummary(account, "fonctionnaire")).toEqual({
      balance: 22,
      protectedDays: 15,
      optionDays: 7,
      indemnityRate: 100,
      estimatedIndemnity: 700,
      canUseRafp: true,
    });
    expect(cetYearEndSummary(account, "contractuel").canUseRafp).toBe(false);
  });

  it("respecte la progression annuelle de dix jours au-dessus du seuil", () => {
    expect(cetDepositCapacity(10)).toBe(15);
    expect(cetDepositCapacity(15)).toBe(10);
    expect(cetDepositCapacity(58)).toBe(2);
    expect(cetDepositCapacity(65)).toBe(0);
  });

  it("ne propose que des jours entiers et applique le minimum du cycle", () => {
    expect(cetAvailableWholeDays({ annual: 4.5, rtt: 2.9, fraction: -1 })).toEqual({
      annual: 4,
      rtt: 2,
      fraction: 0,
    });
    expect(cetDepositEligibility(19.5)).toEqual({ eligible: false, missingDays: 0.5 });
    expect(cetDepositEligibility(20).eligible).toBe(true);
    expect(cetDepositEligibility(17, CET_WORK_RULES.visitor_service.minimumAnnualDaysTaken)).toEqual({ eligible: false, missingDays: 1 });
    expect(cetDepositEligibility(18, CET_WORK_RULES.visitor_service.minimumAnnualDaysTaken).eligible).toBe(true);
  });

  it("limite l'alimentation à la campagne annuelle et repère la demande existante", () => {
    const account = emptyCetAccount();
    account.operations = [
      { id: "1", date: "2026-11-20", kind: "deposit", days: 4, source: "annual" },
      { id: "2", date: "2025-12-02", kind: "deposit", days: 2, source: "rtt" },
    ];
    expect(cetDepositWindow("2026-11-14").open).toBe(false);
    expect(cetDepositWindow("2026-11-15")).toEqual({ open: true, year: 2026 });
    expect(cetDepositWindow("2026-12-31").open).toBe(true);
    expect(cetDepositWindow("2027-01-01").open).toBe(false);
    expect(cetDepositsForYear(account, 2026)).toHaveLength(1);
  });

  it("protège les quinze premiers jours contre le rachat ou la RAFP", () => {
    const account = emptyCetAccount();
    account.initialBalance = 21;
    expect(cetOptionCapacity(account)).toBe(6);
  });

  it("applique les plafonds CA et RTT du cycle accueil et surveillance", () => {
    const account = emptyCetAccount();
    expect(cetSourceDepositCapacity(account, "annual", 20, "2026-11-20")).toBe(11);
    expect(cetSourceDepositCapacity(account, "rtt", 20, "2026-11-20")).toBe(15);
    account.operations = [
      { id: "1", date: "2026-11-20", kind: "deposit", days: 8, source: "annual" },
    ];
    expect(cetSourceDepositCapacity(account, "annual", 20, "2026-11-20")).toBe(3);
  });

  it("donne ce que la demande annuelle peut verser, par origine puis en tout", () => {
    const account = emptyCetAccount();
    account.initialBalance = 5;
    // Soldes entiers seulement ; 26 jours versables mais 20 admis (5 + 20 = 25).
    expect(cetDepositableDays(account, { annual: 9.5, rtt: 15, fraction: 2 }, 2026)).toEqual({ bySource: { annual: 9, rtt: 15, fraction: 2 }, total: 20 });
    // Le congé CET posé dans le planning est retiré du solde avant le calcul.
    expect(cetBalance(withPlannedCetLeave(account, 3, "2026-11-20"))).toBe(2);
    expect(withPlannedCetLeave(account, 0, "2026-11-20")).toBe(account);
    expect(cetDepositableDays(withPlannedCetLeave(account, 3, "2026-11-20"), { annual: 2, rtt: 1, fraction: 0 }, 2026)).toEqual({ bySource: { annual: 2, rtt: 1, fraction: 0 }, total: 3 });
  });

  it("répartit un versement en commençant par les RTT, puis le fractionnement et les CA", () => {
    expect(cetAllocateDeposit(8, { annual: 9, rtt: 3, fraction: 1 })).toEqual({
      rtt: 3,
      fraction: 1,
      annual: 4,
    });
    expect(cetAllocateDeposit(2, { annual: 5, rtt: 4, fraction: 2 })).toEqual({
      rtt: 2,
      fraction: 0,
      annual: 0,
    });
    expect(cetAllocateDeposit(20, { annual: 2, rtt: 1, fraction: 0 })).toEqual({
      rtt: 1,
      fraction: 0,
      annual: 2,
    });
  });
});

describe("le solde du relevé RH, depuis Mon CET ou le rappel de l'accueil", () => {
  it("demande des jours entiers, de 0 à 200", () => {
    expect(cetBalanceError(0)).toBe("");
    expect(cetBalanceError(200)).toBe("");
    for (const value of [-1, 201, 2.5, Number.NaN]) expect(cetBalanceError(value)).toBe("Indiquez un solde officiel en jours entiers, entre 0 et 200.");
  });

  it("ouvre le suivi du compte avec les règles de l'accueil et de la surveillance", () => {
    const disabled = { ...emptyCetAccount(), enabled: false, category: "A" as const, initialBalance: 12, legacyCap70: true };
    expect(openedCetAccount(disabled)).toEqual({ ...disabled, enabled: true, employer: "public-establishment", employerName: "Centre Pompidou", category: "C", workRule: "visitor_service" });
  });
});

describe("intégration d’une indemnisation CET sur la paie", () => {
  it("repère les indemnisations en attente et somme celles d’un mois donné", () => {
    const account = {
      ...emptyCetAccount(),
      initialBalance: 25,
      operations: [
        { id: "ind-pending", date: "2026-12-02", kind: "indemnity" as const, days: 5 },
        { id: "ind-assigned", date: "2026-11-20", kind: "indemnity" as const, days: 3, payMonth: "2027-02" },
        { id: "dep-1", date: "2026-11-20", kind: "deposit" as const, days: 4, source: "rtt" as const },
      ],
    };
    expect(cetPendingIndemnities(account).map((o) => o.id)).toEqual(["ind-pending"]);
    expect(cetIndemnityForPayMonth(account, 2027, 1)).toMatchObject({ days: 3, rate: 83, amount: 249 });
    expect(cetIndemnityForPayMonth(account, 2026, 11)).toMatchObject({ days: 0, rate: 83, amount: 0 });
    expect(cetIndemnityForPayMonth({ ...account, enabled: false }, 2027, 1).amount).toBe(0);
  });

  it("rattache puis retire un mois de paie sur une indemnisation seulement", () => {
    const account = {
      ...emptyCetAccount(),
      operations: [
        { id: "ind-1", date: "2026-12-02", kind: "indemnity" as const, days: 5 },
        { id: "leave-1", date: "2026-12-03", kind: "leave" as const, days: 1 },
      ],
    };
    const linked = withCetOperationPayMonth(account, "ind-1", "2027-03");
    expect(linked.operations[0].payMonth).toBe("2027-03");
    expect(cetPendingIndemnities(linked)).toHaveLength(0);
    expect(cetIndemnityForPayMonth(linked, 2027, 2)).toMatchObject({ days: 5, amount: 415 });
    expect(withCetOperationPayMonth(linked, "leave-1", "2027-03").operations[1].payMonth).toBeUndefined();
    const unlinked = withCetOperationPayMonth(linked, "ind-1", undefined);
    expect(unlinked.operations[0].payMonth).toBeUndefined();
    expect(cetPendingIndemnities(unlinked)).toHaveLength(1);
  });

  it("propose 15 mois à partir de la demande et conserve un mois choisi hors plage", () => {
    const opts = cetPayMonthOptions("2026-12-06");
    expect(opts).toHaveLength(15);
    expect(opts[0]).toEqual({ value: "2026-12", label: "Décembre 2026" });
    expect(opts[14]).toEqual({ value: "2028-02", label: "Février 2028" });
    const withEarlier = cetPayMonthOptions("2026-12-06", "2026-09");
    expect(withEarlier[0]).toEqual({ value: "2026-09", label: "Septembre 2026" });
  });

  it("relit pay_month depuis le serveur uniquement sur une indemnisation valide", () => {
    const parsed = cetAccountFromApi({
      enabled: true,
      initial_balance: 20,
      operations: [
        { id: "a", date: "2026-12-02", kind: "indemnity", days: 4, pay_month: "2027-01" },
        { id: "b", date: "2026-12-02", kind: "indemnity", days: 2, pay_month: "2027-13" },
        { id: "c", date: "2026-12-02", kind: "leave", days: 1, pay_month: "2027-01" },
      ],
    });
    expect(parsed?.operations[0].payMonth).toBe("2027-01");
    expect(parsed?.operations[1].payMonth).toBeUndefined();
    expect(parsed?.operations[2].payMonth).toBeUndefined();
  });
});
