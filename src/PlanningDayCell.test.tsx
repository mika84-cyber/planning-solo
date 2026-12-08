import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlanningDayCell } from "./PlanningDayCell";

const baseProps = {
  date: new Date(2026, 8, 9),
  group: 2,
  cleanupSelected: false,
  today: false,
  recoveryEntries: [],
  showLeaves: true,
  showNotes: true,
  inPendingRange: false,
  rangeSelecting: false,
  recoveryRangeSelecting: false,
  onClick: vi.fn(),
};

describe("PlanningDayCell", () => {
  it("montre en repos une journée entière posée en heures de récupération", () => {
    const recoveryEntries = [{ id: "rec", date: "2026-09-09", minutes: 465, start: "10:00", end: "17:45", updatedAt: "" }];
    const full = renderToStaticMarkup(<PlanningDayCell {...baseProps} recoveryEntries={recoveryEntries} fullDayRecoveryMinutes={465} />);
    expect(full).toContain(" recovery-day");
    expect(full).toContain("journée entière");
    const part = renderToStaticMarkup(<PlanningDayCell {...baseProps} recoveryEntries={[{ ...recoveryEntries[0], minutes: 120, end: "12:00" }]} fullDayRecoveryMinutes={465} />);
    expect(part).not.toContain(" recovery-day");
    expect(part).toContain("hourly-recovery-day");
    // Deux heures le matin : la case se coupe en deux, à gauche, avec « 2h ».
    expect(part).toContain("half-morning half-hours");
    expect(part).toContain('hourly-half-label" aria-hidden="true">2h</span>');
    // Une durée longue peut passer à la verticale sur téléphone.
    const long = renderToStaticMarkup(<PlanningDayCell {...baseProps} recoveryEntries={[{ ...recoveryEntries[0], minutes: 150, end: "12:30" }]} fullDayRecoveryMinutes={465} />);
    expect(long).toContain('hourly-half-label is-long" aria-hidden="true">2h30</span>');
    expect(part).not.toContain(">REC<");
    const afternoon = renderToStaticMarkup(<PlanningDayCell {...baseProps} recoveryEntries={[{ ...recoveryEntries[0], minutes: 180, start: "14:00", end: "17:00" }]} fullDayRecoveryMinutes={465} />);
    expect(afternoon).toContain("half-afternoon half-hours");
    expect(afternoon).toContain(">3h</span>");
  });

  it("ajoute les vacances scolaires sans remplacer les autres marqueurs", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        schoolVacation={{
          name: "Vacances de la Toussaint",
          from: "2026-10-17",
          to: "2026-11-01",
        }}
      />,
    );
    expect(html).toContain("school-vacation-day");
    expect(html).toContain("Vacances de la Toussaint");
    expect(html).toContain("vacances scolaires");
  });

  it("annonce les congés et notes partagés par Agnès sans les transformer en congé personnel", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        date={new Date(2026, 8, 10)}
        agnesLeave
        sharedNoteText="Rendez-vous partagé"
      />,
    );
    expect(html).toContain("agnes-leave-day");
    expect(html).not.toContain(" leave-day");
    expect(html).toContain("congé d’Agnès");
    expect(html).toContain("note d’Agnès");
    expect(html).toContain("agnes-leave-date");
    expect(html).not.toContain("agnes-leave-star");
    expect(html).toContain("note-band agnes-note-band");
  });

  it("partage le repère de note entre le bleu de Mika et le jaune d’Agnès", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        entry={{
          noteText: "Note de Mika", noteColor: "#3478c5", noteUpdatedAt: "v1", noteGroupId: "",
          leave: false, wish: false, holidayPay: "", closureOverride: "", updatedAt: "v1",
        }}
        sharedNoteText="Note d’Agnès"
      />,
    );
    expect(html).toContain("note-band dual-note-band");
    expect(html).toContain("note d’Agnès");
    expect(html.match(/class="note-dot"/g)).toHaveLength(2);
  });

  it("compte plusieurs notes d’un même jour par des points dans le ruban", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        entry={{
          noteText: "• Grand audition\n\n• Colis", noteColor: "#d3943d", noteUpdatedAt: "v1", noteGroupId: "",
          leave: false, wish: false, holidayPay: "", closureOverride: "", updatedAt: "v1",
        }}
      />,
    );
    expect(html).toContain("note-band mika-note-band");
    expect(html.match(/class="note-dot"/g)).toHaveLength(2);
  });

  it("conserve le tampon de fermeture et sa date accessible", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        exceptionalClosure={{ label: "Fermeture exceptionnelle" }}
      />,
    );
    expect(html).toContain("exceptional-closure-date");
    expect(html).toContain("exceptional-closure-icon.webp");
    expect(html).toContain("Fermeture exceptionnelle");
    expect(html).toContain(">9</span>");
  });

  it("garde la nature d'un congé posé un jour de fermeture", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        leavePeriod={{ id: "leave-closed", from: "2026-09-09", to: "2026-09-09", leaveType: "rtt", updatedAt: "" }}
        exceptionalClosure={{ label: "Fermeture exceptionnelle" }}
      />,
    );
    expect(html).toContain("exceptional-closure-day");
    expect(html).toContain("exceptional-closure-marker");
    expect(html).toMatch(/leave-calendar-marker leave-calendar-marker-rtt" aria-hidden="true">RTT<\/span>/);
    expect(html).toContain("RTT, Fermeture exceptionnelle");
  });

  it("conserve le bandeau de note dans une case de fermeture", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        entry={{
          noteText: "Inventaire",
          noteColor: "#d3943d",
          noteUpdatedAt: "2026-09-01T10:00:00Z",
          noteGroupId: "",
          leave: false,
          wish: false,
          holidayPay: "",
          closureOverride: "",
          updatedAt: "2026-09-01T10:00:00Z",
        }}
        exceptionalClosure={{ label: "Fermeture exceptionnelle" }}
      />,
    );
    expect(html).toContain("exceptional-closure-day");
    expect(html).toContain("note-band mika-note-band");
    expect(html).toContain("exceptional-closure-marker");
  });

  it("rend le type de congé et la note sans modifier les données", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        entry={{
          noteText: "Réunion",
          noteColor: "#d3943d",
          noteUpdatedAt: "2026-09-01T10:00:00Z",
          noteGroupId: "",
          leave: false,
          wish: false,
          holidayPay: "",
          closureOverride: "",
          updatedAt: "2026-09-01T10:00:00Z",
        }}
        leavePeriod={{
          id: "leave-1",
          from: "2026-09-09",
          to: "2026-09-09",
          leaveType: "annual",
          updatedAt: "2026-09-01T10:00:00Z",
        }}
      />,
    );
    expect(html).toContain("leave-annual");
    expect(html).toContain("leave-calendar-marker-annual");
    expect(html).toContain("has-note");
    expect(html).toContain("Note enregistrée");
  });

  it("place les flèches en haut à droite et distingue le retour travaillé", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        entry={{
          noteText: "", noteColor: "#D3943D", noteUpdatedAt: "", noteGroupId: "",
          leave: false, wish: false, holidayPay: "", closureOverride: "", updatedAt: "v2",
          exchangeId: "exchange-2026-a", exchangeRole: "return",
          exchangePartner: "Camille", exchangePartnerGroup: 1,
          exchangeOtherDate: "2026-09-01",
        }}
        exchange={{
          id: "exchange-2026-a", partnerName: "Camille", partnerGroup: 1,
          agreementDate: "2026-09-01", returnDate: "2026-09-09", updatedAt: "v2",
        }}
      />,
    );
    expect(html).toContain("exchange-day exchange-return");
    expect(html).toContain("exchange-calendar-marker");
    expect(html).toContain("/exchange-arrows.png");
    expect(html).toContain(">TRAVAIL</span>");
    expect(html).not.toContain("TRAVAIL · G1");
    expect(html).toContain("cycle groupe 1");
    expect(html).toContain("remplacement de Camille");
  });

  it("marque un férié échangé de flèches autour d’un dollar", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        date={new Date(2026, 11, 25)}
        entry={{
          noteText: "", noteColor: "#D3943D", noteUpdatedAt: "", noteGroupId: "",
          leave: false, wish: false, holidayPay: "", closureOverride: "", updatedAt: "v2",
          exchangeId: "exchange-noel", exchangeRole: "given",
          exchangePartner: "Camille", exchangePartnerGroup: 1,
          exchangeOtherDate: "2026-12-28",
        }}
        exchange={{
          id: "exchange-noel", partnerName: "Camille", partnerGroup: 1,
          agreementDate: "2026-12-25", returnDate: "2026-12-28", updatedAt: "v2",
        }}
      />,
    );
    expect(html).toContain("exchange-calendar-marker holiday-exchange");
    expect(html).toContain("/holiday-exchange.png");
  });

  it("place le pictogramme accident de travail en bas à droite", () => {
    const html = renderToStaticMarkup(
      <PlanningDayCell
        {...baseProps}
        workAccident
        leavePeriod={{
          id: "at-1",
          from: "2026-09-09",
          to: "2026-09-09",
          leaveType: "work_accident",
          updatedAt: "v1",
        }}
      />,
    );
    expect(html).toContain("work-accident-day");
    expect(html).toContain("leave-work_accident");
    expect(html).toContain("work-accident-calendar-marker");
    expect(html).toContain("/work-accident-icon.png");
    expect(html).toContain("accident de travail");
  });
});
