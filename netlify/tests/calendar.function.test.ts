import { beforeEach, describe, expect, it, vi } from "vitest";

const data = new Map<string, unknown>();
const etagFor = (key: string) => data.has(key) ? `etag:${JSON.stringify(data.get(key))}` : "";
const setStoredJson = async (
  key: string,
  value: unknown,
  options?: { onlyIfNew?: boolean; onlyIfMatch?: string },
) => {
  if (options?.onlyIfNew && data.has(key)) return { modified: false };
  if (options?.onlyIfMatch && options.onlyIfMatch !== etagFor(key)) return { modified: false };
  data.set(key, value);
  return { modified: true, etag: etagFor(key) };
};
const getStoredWithMetadata = async (key: string) => data.has(key) ? { data: data.get(key), etag: etagFor(key), metadata: {} } : null;
const store = {
  get: vi.fn(async (key: string) => data.get(key) ?? null),
  getWithMetadata: vi.fn(getStoredWithMetadata),
  setJSON: vi.fn(setStoredJson),
  set: vi.fn(async (key: string, value: unknown) => { data.set(key, value); }),
  delete: vi.fn(async (key: string) => { data.delete(key); }),
  list: vi.fn(({ prefix }: { prefix: string }) => ({
    async *[Symbol.asyncIterator]() {
      yield {
        blobs: [...data.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  })),
};

vi.mock("@netlify/identity", () => ({ getUser: vi.fn() }));
vi.mock("@netlify/blobs", () => ({ getStore: vi.fn(() => store) }));

import { getUser } from "@netlify/identity";
import calendarHandler from "../functions/calendar.mts";
import { CALENDAR_ACTIONS } from "../lib/calendar-actions/index.mts";
import { WORK_QUOTA_OPTIONS, holidayRecoveryMinutesForQuota } from "../../src/overtime.ts";
import { addDays, dateKey, fromKey, getDayInfo } from "../../src/planningLogic.ts";

const mockedGetUser = vi.mocked(getUser);
const request = (body: unknown, headers: Record<string, string> = {}) => new Request(
  "https://example.test/api/calendar",
  {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  },
);

describe("API principale du calendrier", () => {
  beforeEach(() => {
    data.clear();
    store.get.mockClear();
    store.getWithMetadata.mockReset();
    store.getWithMetadata.mockImplementation(getStoredWithMetadata);
    store.setJSON.mockReset();
    store.setJSON.mockImplementation(setStoredJson);
    store.delete.mockClear();
    store.list.mockClear();
    mockedGetUser.mockReset();
  });

  it("refuse toute lecture sans authentification", async () => {
    mockedGetUser.mockResolvedValue(null);
    const response = await calendarHandler(new Request("https://example.test/api/calendar"));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Connexion requise" });
  });

  it("refuse une écriture demandée par un autre site", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(new Request("https://example.test/api/calendar", {
      method: "POST",
      headers: { origin: "https://attacker.test", "content-type": "application/json" },
      body: JSON.stringify({ action: "save-entry", date: "2026-08-28" }),
    }));
    expect(response.status).toBe(403);
    expect(store.setJSON).not.toHaveBeenCalled();
  });

  it("renvoie le prénom et le nom du compte Netlify pour préremplir les formulaires", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "camille.durand@example.test", name: "Camille Durand" } as never);
    expect((await (await calendarHandler(new Request("https://example.test/api/calendar"))).json()).account_name).toBe("Camille Durand");
    // Sans nom enregistré sur Netlify, il se déduit de l'adresse.
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "camille.durand@example.test" } as never);
    expect((await (await calendarHandler(new Request("https://example.test/api/calendar"))).json()).account_name).toBe("Camille Durand");
  });

  it("ne renvoie que les données du compte connecté", async () => {
    data.set("user/user-a/entry/2026-08-28", {
      date: "2026-08-28",
      note_text: "Privé A",
      updated_at: "2026-08-28T10:00:00.000Z",
    });
    data.set("user/user-b/entry/2026-08-29", {
      date: "2026-08-29",
      note_text: "Privé B",
      updated_at: "2026-08-28T11:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(new Request("https://example.test/api/calendar"));
    const payload = await response.json() as { entries: Array<{ note_text: string }> };
    expect(response.status).toBe(200);
    expect(payload.entries.map((entry) => entry.note_text)).toEqual(["Privé A"]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("écrit une note uniquement sous le préfixe du compte", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-entry",
      date: "2026-08-28",
      noteText: "Une note privée",
      noteColor: "#D3943D",
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/entry/2026-08-28")).toMatchObject({
      date: "2026-08-28",
      note_text: "Une note privée",
    });
    expect([...data.keys()].some((key) => key === "entry/2026-08-28")).toBe(false);
  });

  it("garde le poste du jour (accueil, billetterie) et le retire pour revenir en salle", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const key = "user/user-a/entry/2026-09-29";
    const saved = await calendarHandler(request({ action: "save-entry", date: "2026-09-29", workPost: "counter" }));
    expect(saved.status).toBe(200);
    expect(data.get(key)).toMatchObject({ work_post: "counter" });
    // La réponse donne la nouvelle version : pas besoin de relire le calendrier.
    expect((await saved.json()).updatedAt).toBe((data.get(key) as { updated_at: string }).updated_at);
    // Une note écrite ensuite, sans poste dans la requête, ne l'efface pas.
    expect((await calendarHandler(request({ action: "save-entry", date: "2026-09-29", noteText: "Relais à midi" }))).status).toBe(200);
    expect(data.get(key)).toMatchObject({ work_post: "counter", note_text: "Relais à midi" });
    await calendarHandler(request({ action: "save-entry", date: "2026-09-29", noteText: "Relais à midi", workPost: "ticketing" }));
    expect(data.get(key)).toMatchObject({ work_post: "ticketing" });
    // Un poste inconnu est refusé : la journée revient en salle.
    await calendarHandler(request({ action: "save-entry", date: "2026-09-29", workPost: "vestiaire" }));
    expect((data.get(key) as { work_post?: string }).work_post).toBeUndefined();
    // Sans note ni poste, la journée n'a plus rien à garder.
    await calendarHandler(request({ action: "save-entry", date: "2026-09-29", workPost: "" }));
    expect((data.get(key) as { work_post?: string } | undefined)?.work_post).toBeUndefined();
  });

  it("enregistre le crédit férié de 4 h d’un mi-temps", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-entry",
      date: "2026-09-10",
      holidayPay: "recovery",
      holidayRecoveryMinutes: 240,
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/entry/2026-09-10")).toMatchObject({
      holiday_pay: "recovery",
      holiday_recovery_minutes: 240,
    });
  });

  it("détecte une modification concurrente", async () => {
    data.set("user/user-a/entry/2026-08-28", {
      date: "2026-08-28",
      note_text: "Version récente",
      updated_at: "2026-08-28T12:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-entry",
      date: "2026-08-28",
      noteText: "Ancienne modification",
      expectedUpdatedAt: "2026-08-28T11:00:00.000Z",
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "Cette journée a été modifiée sur un autre appareil",
    });
  });

  it("refuse une requête annoncée au-delà de la limite", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request(
      { action: "save-entry" },
      { "content-length": "5000001" },
    ));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "Requête trop volumineuse" });
  });

  it("expose explicitement toutes les actions prises en charge", () => {
    expect(CALENDAR_ACTIONS).toEqual([
      "save-request",
      "save-periods",
      "batch",
      "restore-backup",
      "delete-user-data",
      "archive-legacy-data",
      "save-form-profile",
      "save-mecenat",
      "delete-mecenat",
      "save-mecenat-signup",
      "delete-mecenat-signup",
      "save-overtime",
      "delete-overtime",
      "save-recovery-use",
      "delete-recovery-use",
      "save-period",
      "delete-period",
      "clear-legacy-period",
      "save-note-period",
      "delete-note-period",
      "delete-shared-partner-note",
      "save-leaves",
      "save-entry",
      "save-exchange",
      "delete-exchange",
      "list-form-sheets",
      "save-form-sheet",
    ]);
  });

  it("réserve la suppression d’une note partenaire au partage privé", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "delete-shared-partner-note",
      date: "2026-09-04",
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Partage privé indisponible" });
  });

  it("enregistre, préserve puis supprime toujours les deux dates d’un échange", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const save = await calendarHandler(request({
      action: "save-exchange",
      id: "exchange-2026-a",
      partnerName: "Camille",
      partnerGroup: 1,
      agreementDate: "2026-09-08",
      returnDate: "2026-09-01",
      agreementStart: "09:15",
      agreementEnd: "17:30",
      returnStart: "10:00",
      returnEnd: "18:00",
      expectedUpdatedAts: { "2026-09-01": "", "2026-09-08": "" },
    }));
    expect(save.status).toBe(200);
    // Chaque journée garde ses horaires, pour les retrouver à la modification.
    expect(data.get("user/user-a/entry/2026-09-08")).toMatchObject({
      exchange_id: "exchange-2026-a",
      exchange_role: "given",
      exchange_other_date: "2026-09-01",
      exchange_start: "09:15",
      exchange_end: "17:30",
    });
    expect(data.get("user/user-a/entry/2026-09-01")).toMatchObject({
      exchange_id: "exchange-2026-a",
      exchange_role: "return",
      exchange_other_date: "2026-09-08",
      exchange_start: "10:00",
      exchange_end: "18:00",
    });

    const first = data.get("user/user-a/entry/2026-09-01") as { updated_at: string };
    const second = data.get("user/user-a/entry/2026-09-08") as { updated_at: string };
    const note = await calendarHandler(request({
      action: "save-entry",
      date: "2026-09-01",
      noteText: "À confirmer avec Camille",
      noteColor: "#D3943D",
      expectedUpdatedAt: first.updated_at,
    }));
    expect(note.status).toBe(200);
    // Une note posée ensuite ne fait pas perdre les horaires.
    expect(data.get("user/user-a/entry/2026-09-01")).toMatchObject({
      note_text: "À confirmer avec Camille",
      exchange_id: "exchange-2026-a",
      exchange_start: "10:00",
      exchange_end: "18:00",
    });

    const firstWithNote = data.get("user/user-a/entry/2026-09-01") as { updated_at: string };
    const remove = await calendarHandler(request({
      action: "delete-exchange",
      id: "exchange-2026-a",
      agreementDate: "2026-09-08",
      returnDate: "2026-09-01",
      expectedUpdatedAts: {
        "2026-09-01": firstWithNote.updated_at,
        "2026-09-08": second.updated_at,
      },
    }));
    expect(remove.status).toBe(200);
    expect(data.get("user/user-a/entry/2026-09-01")).toMatchObject({
      note_text: "À confirmer avec Camille",
    });
    expect((data.get("user/user-a/entry/2026-09-01") as Record<string, unknown>).exchange_start).toBeUndefined();
    expect(data.has("user/user-a/entry/2026-09-08")).toBe(false);
  });

  it("enregistre les horaires modifiés d’un échange existant et ignore une heure mal formée", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const base = { action: "save-exchange", id: "exchange-horaires", partnerName: "Camille", partnerGroup: 1, agreementDate: "2026-09-08", returnDate: "2026-09-01" };
    const first = await calendarHandler(request({ ...base, agreementStart: "09:00", agreementEnd: "17:00", returnStart: "09:00", returnEnd: "17:00", expectedUpdatedAts: { "2026-09-01": "", "2026-09-08": "" } }));
    expect(first.status).toBe(200);
    const given = data.get("user/user-a/entry/2026-09-08") as { updated_at: string };
    const back = data.get("user/user-a/entry/2026-09-01") as { updated_at: string };
    const second = await calendarHandler(request({
      ...base,
      previousAgreementDate: "2026-09-08",
      previousReturnDate: "2026-09-01",
      agreementStart: "09:15", agreementEnd: "17:30", returnStart: "25:00", returnEnd: "18:00",
      expectedUpdatedAts: { "2026-09-08": given.updated_at, "2026-09-01": back.updated_at },
    }));
    expect(second.status).toBe(200);
    expect(data.get("user/user-a/entry/2026-09-08")).toMatchObject({ exchange_start: "09:15", exchange_end: "17:30" });
    const returned = data.get("user/user-a/entry/2026-09-01") as Record<string, unknown>;
    expect(returned.exchange_start).toBeUndefined();
    expect(returned.exchange_end).toBe("18:00");
  });

  it("enregistre un remplacement seul de férié sur sa seule date, puis le transforme en échange", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const save = await calendarHandler(request({
      action: "save-exchange",
      id: "replacement-noel",
      partnerName: "Camille",
      partnerGroup: 1,
      agreementDate: "2026-11-11",
      returnDate: "",
      expectedUpdatedAts: { "2026-11-11": "" },
    }));
    expect(save.status).toBe(200);
    const given = data.get("user/user-a/entry/2026-11-11") as Record<string, unknown>;
    expect(given).toMatchObject({ exchange_id: "replacement-noel", exchange_role: "given", exchange_partner: "Camille" });
    expect(given.exchange_other_date).toBeUndefined();

    // Un férié rendu s'ajoute ensuite : l'échange retrouve ses deux dates.
    const update = await calendarHandler(request({
      action: "save-exchange",
      id: "replacement-noel",
      partnerName: "Camille",
      partnerGroup: 1,
      agreementDate: "2026-11-11",
      returnDate: "2026-05-14",
      previousAgreementDate: "2026-11-11",
      previousReturnDate: "",
      expectedUpdatedAts: { "2026-11-11": String(given.updated_at), "2026-05-14": "" },
    }));
    expect(update.status).toBe(200);
    expect(data.get("user/user-a/entry/2026-11-11")).toMatchObject({ exchange_other_date: "2026-05-14" });
    expect(data.get("user/user-a/entry/2026-05-14")).toMatchObject({ exchange_role: "return", exchange_other_date: "2026-11-11" });
  });

  it("pose un échange sur une journée vidée comme sur une journée vierge, puis le retire", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    await calendarHandler(request({ action: "save-entry", date: "2026-11-10", noteText: "Note" }));
    await calendarHandler(request({ action: "save-entry", date: "2026-11-10", noteText: "" }));
    expect(data.get("user/user-a/entry/2026-11-10")).toEqual({ __calendar_tombstone: true });

    const save = await calendarHandler(request({
      action: "save-exchange", id: "exchange-vide", partnerName: "Alex", partnerGroup: 2,
      agreementDate: "2026-11-10", returnDate: "2026-11-20", expectedUpdatedAts: {},
    }));
    expect(save.status).toBe(200);
    const read = await (await calendarHandler(new Request("https://example.test/api/calendar"))).json() as {
      entries: Array<{ date: string; exchange_id?: string }>;
    };
    expect(read.entries.filter((entry) => entry.exchange_id === "exchange-vide").map((entry) => entry.date).sort())
      .toEqual(["2026-11-10", "2026-11-20"]);
    expect(data.get("user/user-a/entry/2026-11-10")).not.toHaveProperty("__calendar_tombstone");

    const given = data.get("user/user-a/entry/2026-11-10") as { updated_at: string };
    const returned = data.get("user/user-a/entry/2026-11-20") as { updated_at: string };
    const remove = await calendarHandler(request({
      action: "delete-exchange", id: "exchange-vide", agreementDate: "2026-11-10", returnDate: "2026-11-20",
      expectedUpdatedAts: { "2026-11-10": given.updated_at, "2026-11-20": returned.updated_at },
    }));
    expect(remove.status).toBe(200);
    expect(data.has("user/user-a/entry/2026-11-10")).toBe(false);
    expect(data.has("user/user-a/entry/2026-11-20")).toBe(false);
  });

  it("refuse une action inconnue sans toucher au stockage", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({ action: "action-inconnue" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Action inconnue" });
    expect([...data.keys()]).toEqual([
      "user/user-a/migration/legacy-import-v1",
    ]);
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("achemine une période vers son gestionnaire isolé", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-period",
      id: "period-2026-08-28",
      from: "2026-08-28",
      to: "2026-08-29",
      leaveType: "annual",
      group: 2,
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/period/period-2026-08-28")).toMatchObject({
      from: "2026-08-28",
      to: "2026-08-29",
      leave_type: "annual",
      group: 2,
    });
  });

  it("enregistre une demi-journée d’ASA ou de Divers avec son solde", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    for (const [id, halfBalance] of [["asa-half", "exceptional"], ["divers-half", "other"]] as const) {
      const response = await calendarHandler(request({
        action: "save-period", id, from: "2026-10-01", to: "2026-10-01", leaveType: "half", halfMoment: "morning", halfBalance, group: 2,
      }));
      expect(response.status).toBe(200);
      expect(data.get(`user/user-a/period/${id}`)).toMatchObject({ leave_type: "half", half_moment: "morning", half_balance: halfBalance });
    }
  });

  it("conserve un accident de travail comme catégorie distincte de la maladie", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-period",
      id: "work-accident-2026-09-09",
      from: "2026-09-09",
      to: "2026-09-11",
      leaveType: "work_accident",
      group: 2,
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/period/work-accident-2026-09-09")).toMatchObject({
      leave_type: "work_accident",
      from: "2026-09-09",
      to: "2026-09-11",
    });
  });

  it("paie un mécénat le mois suivant, ou dès son mois quand le bulletin le montre, jamais un autre mois", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const save = async (payYear?: number, payMonth?: number) => {
      const response = await calendarHandler(request({
        action: "save-mecenat", id: "mecenat-early", date: "2026-10-12", start: "19:00", end: "23:00",
        ...(payYear === undefined ? {} : { payYear, payMonth }),
      }));
      expect(response.status).toBe(200);
      return data.get("user/user-a/mecenat/mecenat-early") as { pay_year: number; pay_month: number };
    };
    expect(await save()).toMatchObject({ pay_year: 2026, pay_month: 10 });
    expect(await save(2026, 9)).toMatchObject({ pay_year: 2026, pay_month: 9 });
    expect(await save(2027, 3)).toMatchObject({ pay_year: 2026, pay_month: 10 });
  });

  it("ne garde « payées en avance » que pour des heures à payer", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const save = async (id: string, disposition: "paid" | "recovery") => {
      const response = await calendarHandler(request({
        action: "save-overtime", id, date: "2026-10-12", minutes: 120, dayMinutes: 120, nightMinutes: 0,
        disposition, inputMode: "range", start: "18:00", end: "20:00", paidEarly: true,
      }));
      expect(response.status).toBe(200);
      return data.get(`user/user-a/overtime/${id}`) as Record<string, unknown>;
    };
    expect(await save("overtime-paid", "paid")).toMatchObject({ paid_early: true });
    expect(await save("overtime-recovery", "recovery")).not.toHaveProperty("paid_early");
  });

  it("conserve les parcours CRUD après la séparation des gestionnaires", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const post = async (body: Record<string, unknown>) => {
      const response = await calendarHandler(request(body));
      expect(response.status, `${body.action} doit réussir`).toBe(200);
      return response.json();
    };

    await post({
      action: "save-form-profile",
      fullName: "Compte A",
      group: "2",
      status: "contractuel",
      workQuota: "full",
      signature: "",
    });
    await post({
      action: "save-overtime",
      id: "overtime-20260828",
      date: "2026-08-28",
      minutes: 120,
      dayMinutes: 120,
      nightMinutes: 0,
      disposition: "recovery",
      inputMode: "duration",
    });
    await post({
      action: "save-recovery-use",
      id: "recovery-20260829",
      date: "2026-08-29",
      minutes: 60,
    });
    await post({
      action: "save-mecenat",
      id: "mecenat-20260830",
      date: "2026-08-30",
      start: "19:00",
      end: "22:00",
    });
    const note = await post({
      action: "save-note-period",
      groupId: "note-group-2026",
      from: "2026-08-28",
      to: "2026-08-29",
      noteText: "Préparation",
      noteColor: "#7358d8",
    }) as { groupId: string };
    expect(note.groupId).toBe("note-group-2026");
    await post({
      action: "save-leaves",
      date: "2026-08-28",
      leave: true,
    });
    await post({
      action: "save-periods",
      periods: [{
        id: "bulk-period-2026",
        from: "2026-09-01",
        to: "2026-09-02",
        leaveType: "rtt",
        group: 2,
      }],
    });
    await post({
      action: "batch",
      operations: [
        {
          action: "save-entry",
          date: "2026-09-03",
          noteText: "Lot",
          noteColor: "#D3943D",
        },
        { action: "save-leaves", date: "2026-09-04", wish: true },
        { action: "save-leaves", date: "2026-09-05", wish: true, wishMoment: "afternoon" },
      ],
    });
    // Un souhait d'après-midi garde son moment, y compris quand une note
    // s'écrit ensuite sur la journée ; sans souhait, aucun moment ne reste.
    expect(data.get("user/user-a/entry/2026-09-05")).toMatchObject({ wish: true, wish_moment: "afternoon" });
    await post({ action: "save-entry", date: "2026-09-05", noteText: "Rappel", noteColor: "#D3943D", wish: true });
    expect(data.get("user/user-a/entry/2026-09-05")).toMatchObject({ note_text: "Rappel", wish_moment: "afternoon" });
    await post({ action: "save-entry", date: "2026-09-05", noteText: "Rappel", noteColor: "#D3943D", wish: true, wishMoment: "" });
    expect((data.get("user/user-a/entry/2026-09-05") as { wish_moment?: string }).wish_moment).toBeUndefined();
    await post({ action: "save-leaves", date: "2026-09-04", wish: false, wishMoment: "morning" });
    expect((data.get("user/user-a/entry/2026-09-04") as { wish_moment?: string } | undefined)?.wish_moment).toBeUndefined();

    expect(data.get("user/user-a/form-profile")).toMatchObject({ group: "2" });
    expect(data.get("user/user-a/recovery-use/recovery-20260829")).toMatchObject({ minutes: 60 });
    expect(data.get("user/user-a/mecenat/mecenat-20260830")).toBeTruthy();
    expect(data.get("user/user-a/entry/2026-09-03")).toMatchObject({ note_text: "Lot" });

    await post({ action: "delete-note-period", groupId: "note-group-2026" });
    await post({ action: "clear-legacy-period", from: "2026-08-28", to: "2026-08-29" });
    await post({ action: "delete-period", id: "bulk-period-2026" });
    await post({ action: "delete-recovery-use", id: "recovery-20260829" });
    await post({ action: "delete-overtime", id: "overtime-20260828" });
    await post({ action: "delete-mecenat", id: "mecenat-20260830" });
    // Une date d'inscription à un mécénat : gardée, relue, puis effacée.
    await post({ action: "save-mecenat-signup", id: "signup-20260912", date: "2026-09-12", start: "19:00", end: "22:30" });
    expect(data.get("user/user-a/mecenat-signup/signup-20260912")).toMatchObject({ date: "2026-09-12", start: "19:00", end: "22:30" });
    const readBack = await calendarHandler(new Request("https://example.test/api/calendar"));
    expect(await readBack.json()).toMatchObject({ mecenat_signups: [{ id: "signup-20260912", date: "2026-09-12", start: "19:00", end: "22:30" }] });
    // Sans horaires, ou avec des horaires mal formés, la date seule est gardée.
    await post({ action: "save-mecenat-signup", id: "signup-20260913", date: "2026-09-13", start: "soir" });
    expect(data.get("user/user-a/mecenat-signup/signup-20260913")).toEqual(expect.not.objectContaining({ start: expect.anything() }));
    await post({ action: "delete-mecenat-signup", id: "signup-20260913" });
    expect((await calendarHandler(request({ action: "save-mecenat-signup", date: "2026-13-40" }))).status).toBe(400);
    await post({ action: "delete-mecenat-signup", id: "signup-20260912" });
    expect(data.has("user/user-a/mecenat-signup/signup-20260912")).toBe(false);

    expect(data.has("user/user-a/period/bulk-period-2026")).toBe(false);
    expect(data.has("user/user-a/overtime/overtime-20260828")).toBe(false);
    expect(data.has("user/user-a/mecenat/mecenat-20260830")).toBe(false);
  });

  it("préserve les validations des actions sensibles extraites", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    for (const body of [
      { action: "save-request" },
      { action: "restore-backup", backup: null },
      { action: "delete-user-data", confirmation: "NON" },
      { action: "archive-legacy-data", confirmation: "NON" },
    ]) {
      const response = await calendarHandler(request(body));
      expect(response.status, `${body.action} doit être refusée`).toBe(400);
      expect(await response.json()).toHaveProperty("error");
    }
  });

  it("préserve une note enregistrée sur un autre appareil pendant l’échec d’un lot", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    data.set("user/user-a/entry/2026-09-04", { date: "2026-09-04", updated_at: "newer" });
    let firstWrite = true;
    store.setJSON.mockImplementation(async (key, value, options) => {
      const result = await setStoredJson(key, value, options);
      if (firstWrite && key.endsWith("2026-09-03") && result.modified) {
        firstWrite = false;
        data.set("user/user-a/entry/2026-09-20", { date: "2026-09-20", note_text: "Note autre appareil", updated_at: "concurrent" });
      }
      return result;
    });
    const response = await calendarHandler(request({ action: "batch", operations: [
      { action: "save-entry", date: "2026-09-03", noteText: "Lot" },
      { action: "save-entry", date: "2026-09-04", expectedUpdatedAt: "ancienne-version", noteText: "Échec" },
    ] }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ rolled_back: true });
    expect(data.get("user/user-a/entry/2026-09-20")).toMatchObject({ note_text: "Note autre appareil" });
  });

  it("n’annonce pas une restauration complète si la donnée du lot a changé entre-temps", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    data.set("user/user-a/entry/2026-09-04", { date: "2026-09-04", updated_at: "newer" });
    let injected = false;
    store.getWithMetadata.mockImplementation(async (key) => {
      if (!injected && key.endsWith("2026-09-04") && (data.get("user/user-a/entry/2026-09-03") as { note_text?: string } | undefined)?.note_text === "Lot") {
        injected = true;
        data.set("user/user-a/entry/2026-09-03", { date: "2026-09-03", note_text: "Version plus récente", updated_at: "concurrent" });
      }
      return getStoredWithMetadata(key);
    });
    const response = await calendarHandler(request({ action: "batch", operations: [
      { action: "save-entry", date: "2026-09-03", noteText: "Lot" },
      { action: "save-entry", date: "2026-09-04", expectedUpdatedAt: "ancienne-version", noteText: "Échec" },
    ] }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ rolled_back: false, rollback_error: expect.any(String) });
    expect(data.get("user/user-a/entry/2026-09-03")).toMatchObject({ note_text: "Version plus récente" });
  });

  it("restaure une sauvegarde vide puis efface uniquement le compte courant", async () => {
    data.set("user/user-b/entry/2026-08-30", { date: "2026-08-30" });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const restore = await calendarHandler(request({
      action: "restore-backup",
      backup: {
        version: 1,
        entries: [],
        periods: [],
        overtime_entries: [],
        recovery_uses: [],
        mecenat_entries: [],
        form_profile: null,
      },
    }));
    expect(restore.status).toBe(200);

    const remove = await calendarHandler(request({
      action: "delete-user-data",
      confirmation: "SUPPRIMER",
    }));
    expect(remove.status).toBe(200);
    // Seul le repère de migration reste, pour que rien ne soit réimporté.
    expect([...data.keys()].filter((key) => key.startsWith("user/user-a/"))).toEqual([
      "user/user-a/migration/legacy-import-v1",
    ]);
    expect(data.has("user/user-b/entry/2026-08-30")).toBe(true);
  });

  it("ne réimporte pas les anciennes données après l’effacement du compte qui les a reçues", async () => {
    data.set("entry/2026-03-02", { date: "2026-03-02", note_text: "Ancienne note", leave: false, updated_at: "2025-12-01T00:00:00.000Z" });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const read = async () => (await (await calendarHandler(new Request("https://example.test/api/calendar"))).json()) as { entries: Array<{ note_text: string }> };
    // Premier passage : le compte reçoit les anciennes données.
    expect((await read()).entries.map((entry) => entry.note_text)).toEqual(["Ancienne note"]);
    expect((await calendarHandler(request({ action: "delete-user-data", confirmation: "SUPPRIMER" }))).status).toBe(200);
    // Après l’effacement, elles ne reviennent pas.
    expect((await read()).entries).toEqual([]);
  });

  it("enregistre une demande de congé atomique avec ses identifiants stables", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-request",
      requestId: "request-annual-2026",
      requestKind: "leave",
      group: 2,
      periods: [
        { from: "2026-09-14", to: "2026-09-16", type: "annual" },
      ],
      timed: [
        { date: "2026-09-18", type: "half", start: "09:00" },
      ],
    }));
    expect(response.status).toBe(200);
    const payload = await response.json() as {
      periods: Array<{ id: string; leave_type: string; half_moment: string }>;
    };
    expect(payload.periods).toHaveLength(2);
    expect(payload.periods[0]).toMatchObject({
      id: "request-annual-2026-1",
      leave_type: "annual",
    });
    expect(payload.periods[1]).toMatchObject({
      id: "request-annual-2026-2",
      leave_type: "half",
      half_moment: "morning",
    });
    expect(data.get("user/user-a/period/request-annual-2026-1")).toBeTruthy();
    expect(data.get("user/user-a/period/request-annual-2026-2")).toBeTruthy();
  });

  it("refuse CA, RTT, fractionnement et demi-journée lorsque leur solde est nul", async () => {
    data.set("user/user-a/form-profile", {
      manual_adjustments: {
        "2026": {
          annual_used: 29,
          rtt_used: 15,
          fraction_used: 2,
          sunday_leave_jan_jun: 0,
          sunday_leave_jul_sep: 0,
          sunday_leave_oct_nov: 0,
          sunday_leave_dec: 0,
        },
      },
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const cases = [
      ["annual", "Vous n’avez plus de congés annuels disponibles."],
      ["rtt", "Vous n’avez plus de RTT disponibles."],
      ["fraction", "Vous n’avez plus de jours de fractionnement disponibles."],
    ] as const;
    for (const [type, error] of cases) {
      const response = await calendarHandler(request({
        action: "save-request",
        requestId: `request-zero-${type}`,
        requestKind: "leave",
        group: 2,
        periods: [{ from: "2026-08-11", to: "2026-08-11", type }],
        timed: [],
      }));
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error });
      expect(data.has(`user/user-a/period/request-zero-${type}-1`)).toBe(false);
    }

    const halfDay = await calendarHandler(request({
      action: "save-request",
      requestId: "request-zero-half",
      requestKind: "leave",
      group: 2,
      periods: [],
      timed: [{ date: "2026-08-11", type: "half", start: "09:00" }],
    }));
    expect(halfDay.status).toBe(409);
    expect(await halfDay.json()).toEqual({
      error: "Vous n’avez plus de congés annuels disponibles.",
    });
  });

  it("recopie un lot une seule fois vers le planning d’Agnès, et rien d’un lot annulé", async () => {
    const env: Record<string, string> = {
      PLANNING_SHARED_OWNER_EMAIL: "mika@example.test",
      PLANNING_SHARED_BRIDGE_SECRET: "secret-de-test",
    };
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal("Netlify", { env: { get: (name: string) => env[name] } });
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body || "{}")));
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }));
    try {
      mockedGetUser.mockResolvedValue({ id: "mika-id", email: "mika@example.test" } as never);
      // La fiche du jour passe toujours par un lot.
      const saved = await calendarHandler(request({
        action: "batch",
        operations: [{ action: "save-entry", date: "2026-11-02", noteText: "Dentiste", expectedUpdatedAt: "" }],
      }));
      expect(saved.status).toBe(200);
      expect(sent.filter((item) => item.action === "bridge-save-mika-note")).toHaveLength(1);
      expect(sent.filter((item) => item.action === "notify")).toHaveLength(1);
      expect(sent.filter((item) => item.action === "bridge-set-mika-away-day")).toHaveLength(1);

      // La seconde journée a changé ailleurs : le lot est annulé en entier, et
      // la note de la première ne doit ni partir ni être annoncée.
      sent.length = 0;
      const refused = await calendarHandler(request({
        action: "batch",
        operations: [
          { action: "save-entry", date: "2026-11-03", noteText: "Rendez-vous", expectedUpdatedAt: "" },
          { action: "save-entry", date: "2026-11-04", noteText: "Conflit", expectedUpdatedAt: "2020-01-01T00:00:00.000Z" },
        ],
      }));
      expect(refused.status).toBe(409);
      expect(data.get("user/mika-id/entry/2026-11-03")).toEqual({ __calendar_tombstone: true });
      expect(sent).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rattrape à l’ouverture suivante une note que le planning d’Agnès n’a pas reçue", async () => {
    const env: Record<string, string> = {
      PLANNING_SHARED_OWNER_EMAIL: "mika@example.test",
      PLANNING_SHARED_BRIDGE_SECRET: "secret-de-test",
    };
    let agnesUp = false;
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal("Netlify", { env: { get: (name: string) => env[name] } });
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
      if (!agnesUp) throw new Error("Planning d’Agnès injoignable");
      if (init?.body) sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ entries: [], periods: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-19T10:00:00Z"));
    try {
      mockedGetUser.mockResolvedValue({ id: "mika-id", email: "mika@example.test" } as never);
      // Agnès injoignable : la note de Mika s'enregistre quand même et attend.
      const saved = await calendarHandler(request({ action: "save-entry", date: "2026-11-05", noteText: "Kiné" }));
      expect(saved.status).toBe(200);
      expect(data.get("user/mika-id/entry/2026-11-05")).toMatchObject({ note_text: "Kiné" });
      expect([...data.keys()].filter((key) => key.startsWith("user/mika-id/shared-calendar-pending/"))).toHaveLength(2);

      // Plus tard, Agnès répond : l'ouverture de l'application renvoie tout.
      agnesUp = true;
      vi.setSystemTime(new Date("2026-10-19T10:05:00Z"));
      expect((await calendarHandler(new Request("https://example.test/api/calendar"))).status).toBe(200);
      expect(sent.slice(0, 2)).toEqual([
        { action: "bridge-set-mika-away-day", date: "2026-11-05", away: false },
        { action: "bridge-save-mika-note", from: "2026-11-05", to: "2026-11-05", noteText: "Kiné" },
      ]);
      expect([...data.keys()].some((key) => key.startsWith("user/mika-id/shared-calendar-pending/"))).toBe(false);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("refuse une demande plus longue que le solde restant, pas celle qui le solde exactement", async () => {
    data.set("user/user-a/form-profile", {
      manual_adjustments: {
        "2026": { annual_used: 28, rtt_used: 14, fraction_used: 0, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
      },
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const workDays: string[] = [];
    for (let date = fromKey("2026-09-01"); workDays.length < 3; date = addDays(date, 1)) {
      const info = getDayInfo(date, 2);
      if (!info.holiday && info.kind !== "off") workDays.push(dateKey(date));
    }
    const ask = (requestId: string, type: "annual" | "rtt", dates: string[]) => calendarHandler(request({
      action: "save-request",
      requestId,
      requestKind: "leave",
      group: 2,
      periods: dates.map((date) => ({ from: date, to: date, type })),
      timed: [],
    }));
    for (const [type, label] of [["rtt", "de RTT"], ["annual", "de congés annuels"]] as const) {
      const tooMany = await ask(`request-short-${type}`, type, workDays);
      expect(tooMany.status).toBe(409);
      expect(await tooMany.json()).toEqual({ error: `Solde insuffisant : il ne reste que 1 jour ${label} pour cette demande.` });
      expect(data.has(`user/user-a/period/request-short-${type}-1`)).toBe(false);
    }
    // Le dernier jour restant se pose sans difficulté.
    expect((await ask("request-last-rtt", "rtt", [workDays[0]])).status).toBe(200);
  });

  it("accorde le fractionnement 2027 selon les CA posés hors mai–octobre", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const workDays = (from: string, count: number) => {
      const days: string[] = [];
      for (let date = fromKey(from); days.length < count; date = addDays(date, 1)) {
        const info = getDayInfo(date, 2);
        if (!info.holiday && info.kind !== "off") days.push(dateKey(date));
      }
      return days;
    };
    const [target] = workDays("2027-03-01", 1);
    // 2026 soldé (CA et fractionnement) : seule la règle 2027 s'applique.
    const spent2026 = { "2026": { annual_used: 29, rtt_used: 0, fraction_used: 2, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 } };
    data.set("user/user-a/form-profile", { full_name: "", group: "2", signature: "", manual_adjustments: spent2026 });
    const askFraction = (requestId: string, date = target) => calendarHandler(request({
      action: "save-request",
      requestId,
      requestKind: "leave",
      group: 2,
      periods: [{ from: date, to: date, type: "fraction" }],
      timed: [],
    }));
    const refused = await askFraction("request-fraction-none");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "Vous n’avez plus de jours de fractionnement disponibles." });

    for (const [index, date] of workDays("2027-01-11", 4).entries()) {
      data.set(`user/user-a/period/ca-hiver-${index}`, {
        id: `ca-hiver-${index}`, from: date, to: date, leave_type: "annual", group: 2,
      });
    }
    // Agent d'accueil : 4 jours suffisent pour un jour de fractionnement.
    expect((await askFraction("request-fraction-accueil")).status).toBe(200);
    expect(data.get("user/user-a/period/request-fraction-accueil-1")).toMatchObject({ leave_type: "fraction" });
  });

  it("reporte les fractionnements de 2026 jusqu’au 30 avril 2027, déduit le CET dès 2026 et expire les fériés en mai", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const firstWorkDay = (from: string) => {
      for (let date = fromKey(from); ; date = addDays(date, 1)) {
        const info = getDayInfo(date, 2);
        if (!info.holiday && info.kind !== "off") return dateKey(date);
      }
    };
    const [mar, apr, may] = [firstWorkDay("2027-03-01"), firstWorkDay("2027-04-05"), firstWorkDay("2027-05-03")];
    // 2026 garde 1 jour de fractionnement (1 déjà utilisé), 0 CA hors saison en 2027 -> accepté en mars 2027, refusé au-delà ou en mai.
    data.set("user/user-a/form-profile", {
      full_name: "", group: "2", signature: "",
      manual_adjustments: {
        "2026": { annual_used: 24, rtt_used: 0, fraction_used: 1, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
      },
      cet_account: {
        enabled: true,
        operations: [{ id: "cet-2026", date: "2026-12-01", kind: "deposit", source: "annual", days: 5 }],
      },
    });
    const ask = (requestId: string, date: string, type: "fraction" | "annual") => calendarHandler(request({
      action: "save-request", requestId, requestKind: "leave", group: 2,
      periods: [{ from: date, to: date, type }], timed: [],
    }));
    // CET déduit dès décembre 2026 : 24 + 5 CET = 29 CA épuisés.
    expect((await ask("req-cet-dec", firstWorkDay("2026-12-10"), "annual")).status).toBe(409);
    // Fractionnement reporté de 2026 : 1 jour accepté en mars 2027, le 2e refusé, et mai refusé.
    expect((await ask("req-frac-mar", mar, "fraction")).status).toBe(200);
    expect((await ask("req-frac-apr", apr, "fraction")).status).toBe(409);
    expect((await ask("req-frac-may", may, "fraction")).status).toBe(409);

    // Férié 2026 en récupération : utilisable jusqu'au 30 avril 2027, refusé en mai 2027.
    data.set("user/user-a/entry/2026-11-11", {
      date: "2026-11-11", holiday_pay: "recovery", holiday_recovery_minutes: 495, updated_at: "2026-11-11T00:00:00Z",
    });
    const askRec = (requestId: string, date: string) => calendarHandler(request({
      action: "save-request", requestId, requestKind: "recovery", group: 2,
      periods: [], timed: [{ date, type: "recovery_hours", start: "09:15", end: "17:30" }],
    }));
    expect((await askRec("req-hol-may", may)).status).toBe(409);
    expect((await askRec("req-hol-apr", apr)).status).toBe(200);

    // Un férié 2025 (antérieur à FIRST_CARRY_YEAR) déjà récupéré après le 30 avril 2026
    // ne rend pas le solde négatif et n'empêche pas de nouvelles récupérations.
    data.set("user/user-a/entry/2025-11-11", {
      date: "2025-11-11", holiday_pay: "recovery", holiday_recovery_minutes: 495, updated_at: "2025-11-11T00:00:00Z",
    });
    data.set("user/user-a/recovery-use/rec-2026-06", {
      id: "rec-2026-06", date: "2026-06-15", minutes: 495, start: "09:15", end: "17:30", updated_at: "2026-06-15T00:00:00Z",
    });
    data.set("user/user-a/overtime/ot-2026-10", {
      id: "ot-2026-10", date: "2026-10-10", minutes: 495, day_minutes: 495, night_minutes: 0, disposition: "recovery", input_mode: "duration", updated_at: "2026-10-10T00:00:00Z",
    });
    expect((await askRec("req-after-2025-hol", firstWorkDay("2026-11-20"))).status).toBe(200);
  });

  it("prend les CA de janvier à avril sur le reste de l’année précédente", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const firstWorkDay = (from: string) => {
      for (let date = fromKey(from); ; date = addDays(date, 1)) {
        const info = getDayInfo(date, 2);
        if (!info.holiday && info.kind !== "off") return dateKey(date);
      }
    };
    const askAnnual = (requestId: string, date: string) => calendarHandler(request({
      action: "save-request", requestId, requestKind: "leave", group: 2,
      periods: [{ from: date, to: date, type: "annual" }], timed: [],
    }));
    // 2027 soldé, 2026 non : un CA en mars 2027 passe sur le reste 2026.
    data.set("user/user-a/form-profile", { full_name: "", group: "2", signature: "", manual_adjustments: {
      "2026": { annual_used: 28, rtt_used: 0, fraction_used: 0, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
      "2027": { annual_used: 29, rtt_used: 0, fraction_used: 0, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
    } });
    expect((await askAnnual("request-report-mars", firstWorkDay("2027-03-01"))).status).toBe(200);
    // Le reste 2026 est épuisé, et après le 30 avril il ne vaut plus.
    expect((await askAnnual("request-report-avril", firstWorkDay("2027-04-05"))).status).toBe(409);
    expect((await askAnnual("request-report-mai", firstWorkDay("2027-05-03"))).status).toBe(409);
  });

  it("décompte une demi-journée de RTT sur les RTT, et l’enregistre comme telle", async () => {
    // Plus aucun RTT, mais des congés annuels intacts : la demi-journée de RTT
    // doit être refusée, celle de CA acceptée.
    data.set("user/user-a/form-profile", {
      manual_adjustments: {
        "2026": {
          annual_used: 0,
          rtt_used: 15,
          fraction_used: 0,
          sunday_leave_jan_jun: 0,
          sunday_leave_jul_sep: 0,
          sunday_leave_oct_nov: 0,
          sunday_leave_dec: 0,
        },
      },
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const refused = await calendarHandler(request({
      action: "save-request",
      requestId: "request-half-rtt",
      requestKind: "leave",
      group: 2,
      periods: [],
      timed: [{ date: "2026-08-11", type: "half", start: "09:00", halfBalance: "rtt" }],
    }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "Vous n’avez plus de RTT disponibles." });

    const accepted = await calendarHandler(request({
      action: "save-request",
      requestId: "request-half-fraction",
      requestKind: "leave",
      group: 2,
      periods: [],
      timed: [{ date: "2026-08-11", type: "half", start: "13:30", halfBalance: "fraction" }],
    }));
    expect(accepted.status).toBe(200);
    expect(data.get("user/user-a/period/request-half-fraction-1")).toMatchObject({
      leave_type: "half",
      half_moment: "afternoon",
      half_balance: "fraction",
    });
  });

  it("garde, change ou efface le solde d’une demi-journée enregistrée", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const save = (body: Record<string, unknown>) => calendarHandler(request({
      action: "save-period",
      id: "half-2026-09-15",
      from: "2026-09-15",
      to: "2026-09-15",
      group: 2,
      ...body,
    }));
    const stored = () => data.get("user/user-a/period/half-2026-09-15") as Record<string, unknown>;

    await save({ leaveType: "half", halfMoment: "morning", halfBalance: "rtt" });
    expect(stored()).toMatchObject({ leave_type: "half", half_balance: "rtt" });
    // Changer seulement la moitié de journée garde le solde.
    await save({ leaveType: "half", halfMoment: "afternoon" });
    expect(stored()).toMatchObject({ half_moment: "afternoon", half_balance: "rtt" });
    // Revenir aux congés annuels efface le champ, qui n'est pas écrit pour eux.
    await save({ leaveType: "half", halfBalance: "annual" });
    expect(stored()).not.toHaveProperty("half_balance");
    // Une période qui n'est plus une demi-journée n'a plus de solde de demi-journée.
    await save({ leaveType: "half", halfBalance: "fraction" });
    await save({ leaveType: "annual" });
    expect(stored()).toMatchObject({ leave_type: "annual" });
    expect(stored()).not.toHaveProperty("half_balance");
    // Un solde inconnu est ignoré, sans faire échouer l'enregistrement.
    const odd = await save({ leaveType: "half", halfBalance: "cet" });
    expect(odd.status).toBe(200);
    expect(stored()).not.toHaveProperty("half_balance");
  });

  it("contrôle le solde avant d’enregistrer une demande de récupération", async () => {
    data.set("user/user-a/overtime/overtime-credit-2026", {
      id: "overtime-credit-2026",
      date: "2026-09-01",
      minutes: 180,
      day_minutes: 180,
      night_minutes: 0,
      disposition: "recovery",
      input_mode: "duration",
      updated_at: "2026-09-01T10:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const accepted = await calendarHandler(request({
      action: "save-request",
      requestId: "request-recovery-ok",
      requestKind: "recovery",
      group: 2,
      periods: [],
      timed: [
        {
          date: "2026-09-17",
          type: "recovery_hours",
          start: "10:00",
          end: "11:30",
        },
      ],
    }));
    expect(accepted.status).toBe(200);
    expect(data.get("user/user-a/recovery-use/request-recovery-ok-recovery-1")).toMatchObject({
      minutes: 90,
      start: "10:00",
      end: "11:30",
    });

    const refused = await calendarHandler(request({
      action: "save-request",
      requestId: "request-recovery-too-long",
      requestKind: "recovery",
      group: 2,
      periods: [
        { from: "2026-09-20", to: "2026-09-20", type: "recovery_day" },
      ],
      timed: [],
    }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "Le solde d’heures de récupération est insuffisant pour cette demande.",
    });
    expect(
      data.has("user/user-a/recovery-use/request-recovery-too-long-recovery-1"),
    ).toBe(false);
  });

  it("supprime des heures récupérées tant que le solde majoré couvre les récupérations posées", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    // Deux soirées de 4 h en semaine, créditées 5 h chacune (× 1,25).
    for (const [id, date] of [["overtime-lundi", "2026-11-02"], ["overtime-mardi", "2026-11-03"]]) {
      const saved = await calendarHandler(request({
        action: "save-overtime", id, date, minutes: 240, dayMinutes: 240, nightMinutes: 0,
        disposition: "recovery", inputMode: "range", start: "18:00", end: "22:00",
      }));
      expect(saved.status).toBe(200);
    }
    const recovery = await calendarHandler(request({
      action: "save-request", requestId: "request-recup-5h", requestKind: "recovery", group: 2, periods: [],
      timed: [{ type: "recovery_hours", date: "2026-11-10", start: "09:00", end: "14:00" }],
    }));
    expect(recovery.status).toBe(200);

    const second = await calendarHandler(request({ action: "delete-overtime", id: "overtime-mardi" }));
    expect(second.status).toBe(200);
    expect(data.has("user/user-a/overtime/overtime-mardi")).toBe(false);

    // Une récupération annulée par un lot laisse une pierre tombale, sans durée :
    // elle ne fausse pas le solde.
    data.set("user/user-a/recovery-use/recup-annulee", { __calendar_tombstone: true });
    const first = await calendarHandler(request({ action: "delete-overtime", id: "overtime-lundi" }));
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({
      error: "Cette récupération a déjà été utilisée. Annulez d’abord les récupérations posées.",
    });
    expect(data.has("user/user-a/overtime/overtime-lundi")).toBe(true);
  });

  it("enregistre une récupération couverte par le solde majoré", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    // Une soirée de 4 h en semaine, créditée 5 h.
    expect((await calendarHandler(request({
      action: "save-overtime", id: "overtime-soiree", date: "2026-11-02", minutes: 240, dayMinutes: 240, nightMinutes: 0,
      disposition: "recovery", inputMode: "range", start: "18:00", end: "22:00",
    }))).status).toBe(200);

    const saved = await calendarHandler(request({ action: "save-recovery-use", id: "recup-5h", date: "2026-11-10", minutes: 300, start: "09:00" }));
    expect(saved.status).toBe(200);
    expect(data.get("user/user-a/recovery-use/recup-5h")).toMatchObject({ minutes: 300 });
    // Une récupération annulée par un lot (pierre tombale) ne fausse pas le solde.
    data.set("user/user-a/recovery-use/recup-annulee", { __calendar_tombstone: true });
    const beyond = await calendarHandler(request({ action: "save-recovery-use", id: "recup-1min", date: "2026-11-11", minutes: 1 }));
    expect(beyond.status).toBe(409);
    expect(await beyond.json()).toEqual({ error: "Le solde de récupération est insuffisant" });
  });

  it("ne supprime pas des heures pendant qu’une récupération les consomme", async () => {
    data.set("user/user-a/overtime/overtime-credit-concurrent", {
      id: "overtime-credit-concurrent", date: "2026-09-01", minutes: 480, day_minutes: 480, night_minutes: 0,
      disposition: "recovery", input_mode: "duration", updated_at: "2026-09-01T10:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    // La suppression tarde un peu : sans verrou, la demande lirait entre-temps
    // le crédit encore présent.
    const deleteNow = store.delete.getMockImplementation();
    store.delete.mockImplementation(async (key: string) => {
      if (key.endsWith("overtime/overtime-credit-concurrent")) await new Promise((resolve) => setTimeout(resolve, 30));
      data.delete(key);
    });
    const responses = await Promise.all([
      calendarHandler(request({ action: "delete-overtime", id: "overtime-credit-concurrent" })),
      calendarHandler(request({
        action: "save-request", requestId: "request-pendant-suppression", requestKind: "recovery", group: 2,
        periods: [{ from: "2026-09-23", to: "2026-09-23", type: "recovery_day" }], timed: [],
      })),
    ]).finally(() => { if (deleteNow) store.delete.mockImplementation(deleteNow); });

    // L'une des deux attend l'autre, puis voit le solde changé et refuse.
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const recoveryKept = [...data.keys()].some((key) => key.includes("recovery-use/request-pendant-suppression"));
    expect(data.has("user/user-a/overtime/overtime-credit-concurrent")).toBe(recoveryKept);
  });

  it("n’accepte pas deux consommations simultanées du même solde", async () => {
    data.set("user/user-a/overtime/overtime-credit-concurrent", {
      id: "overtime-credit-concurrent",
      date: "2026-09-01",
      minutes: 480,
      day_minutes: 480,
      night_minutes: 0,
      disposition: "recovery",
      input_mode: "duration",
      updated_at: "2026-09-01T10:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const recoveryRequest = (id: string, date: string) => calendarHandler(request({
      action: "save-request",
      requestId: id,
      requestKind: "recovery",
      group: 2,
      periods: [{ from: date, to: date, type: "recovery_day" }],
      timed: [],
    }));

    const responses = await Promise.all([
      recoveryRequest("request-concurrent-a", "2026-09-23"),
      recoveryRequest("request-concurrent-b", "2026-09-24"),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const savedUses = [...data.keys()].filter((key) => key.includes("request-concurrent-") && key.includes("recovery-use/"));
    expect(savedUses).toHaveLength(1);
  });

  it("enregistre la durée de formation choisie manuellement", async () => {
    data.set("user/user-a/overtime/overtime-credit-2026", {
      id: "overtime-credit-2026",
      date: "2026-09-01",
      minutes: 600,
      day_minutes: 600,
      night_minutes: 0,
      disposition: "recovery",
      input_mode: "duration",
      updated_at: "2026-09-01T10:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-request",
      requestId: "request-training-invalid",
      requestKind: "recovery",
      group: 2,
      periods: [],
      timed: [{
        date: "2026-09-19",
        type: "recovery_training",
        start: "10:00",
        end: "11:00",
      }],
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/recovery-use/request-training-invalid-recovery-1")).toMatchObject({
      minutes: 60,
      kind: "training",
    });
  });

  it("restaure l’état précédent si une demande atomique échoue en cours d’écriture", async () => {
    data.set("user/user-a/migration/legacy-import-v1", { status: "no-legacy-data" });
    const previous = {
      id: "request-rollback-2026-1",
      from: "2026-09-21",
      to: "2026-09-21",
      leave_type: "rtt",
      half_moment: "",
      group: 2,
      updated_at: "2026-08-01T00:00:00.000Z",
    };
    data.set("user/user-a/period/request-rollback-2026-1", previous);
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    let periodWrites = 0;
    store.setJSON.mockImplementation(async (
      key: string,
      value: unknown,
      options?: { onlyIfNew?: boolean },
    ) => {
      if (key.startsWith("user/user-a/period/")) {
        periodWrites += 1;
        if (periodWrites === 2) throw new Error("Écriture interrompue");
      }
      return setStoredJson(key, value, options);
    });
    const response = await calendarHandler(request({
      action: "save-request",
      requestId: "request-rollback-2026",
      requestKind: "leave",
      group: 2,
      periods: [
        { from: "2026-09-21", to: "2026-09-21", type: "annual" },
        { from: "2026-09-22", to: "2026-09-22", type: "annual" },
      ],
      timed: [],
    }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "La demande n’a pas pu être enregistrée. Aucune donnée n’a été modifiée.",
    });
    expect(data.get("user/user-a/period/request-rollback-2026-1")).toEqual(previous);
    expect(data.has("user/user-a/period/request-rollback-2026-2")).toBe(false);
  });

  it("restaure toutes les familles de données après en avoir archivé l’état précédent", async () => {
    data.set("user/user-a/entry/2026-08-01", {
      date: "2026-08-01",
      note_text: "État précédent",
      note_color: "#D3943D",
      leave: false,
      updated_at: "2026-08-01T08:00:00.000Z",
    });
    data.set("user/user-a/period/old-period-2026", {
      id: "old-period-2026",
      from: "2026-08-02",
      to: "2026-08-02",
      leave_type: "annual",
      updated_at: "2026-08-01T08:00:00.000Z",
    });
    data.set("user/user-a/overtime/old-overtime-2026", { id: "old-overtime-2026" });
    data.set("user/user-a/recovery-use/old-recovery-2026", { id: "old-recovery-2026" });
    data.set("user/user-a/mecenat/old-mecenat-2026", { id: "old-mecenat-2026" });
    data.set("user/user-a/form-profile", {
      full_name: "Ancien profil",
      group: "1",
      signature: "",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "restore-backup",
      backup: {
        version: 1,
        entries: [{ date: "2026-09-01", note_text: "Restauré", leave: false }],
        periods: [{
          id: "restored-period-2026",
          from: "2026-09-02",
          to: "2026-09-03",
          leave_type: "rtt",
        }],
        overtime_entries: [{
          id: "restored-overtime-2026",
          date: "2026-09-04",
          minutes: 60,
          day_minutes: 60,
          night_minutes: 0,
          disposition: "paid",
          input_mode: "duration",
        }],
        recovery_uses: [{
          id: "restored-recovery-2026",
          date: "2026-09-05",
          minutes: 30,
        }],
        mecenat_entries: [{
          id: "restored-mecenat-2026",
          date: "2026-09-06",
          start: "19:00",
          end: "22:00",
          day_minutes: 180,
          night_minutes: 0,
          gross_amount_cents: 6870,
          pay_year: 2026,
          pay_month: 9,
        }],
        form_profile: {
          full_name: "Profil restauré",
          group: "3",
          signature: "",
          status: "fonctionnaire",
        },
      },
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/entry/2026-09-01")).toMatchObject({
      note_text: "Restauré",
    });
    expect(data.get("user/user-a/period/restored-period-2026")).toBeTruthy();
    expect(data.get("user/user-a/overtime/restored-overtime-2026")).toBeTruthy();
    expect(data.get("user/user-a/recovery-use/restored-recovery-2026")).toBeTruthy();
    expect(data.get("user/user-a/mecenat/restored-mecenat-2026")).toBeTruthy();
    expect(data.get("user/user-a/form-profile")).toMatchObject({
      full_name: "Profil restauré",
      group: "3",
    });
    const archivedKeys = [...data.keys()].filter((key) =>
      key.startsWith("user/user-a/restore-archive/"),
    );
    expect(archivedKeys.some((key) => key.endsWith("/entry/2026-08-01"))).toBe(true);
    expect(archivedKeys.some((key) => key.endsWith("/period/old-period-2026"))).toBe(true);
    expect(archivedKeys.some((key) => key.endsWith("/form-profile"))).toBe(true);
  });

  // Les durées créditées par un jour férié récupéré sont décidées dans
  // src/overtime.ts, mais le serveur les revalide avec sa propre liste. Ce
  // test relie les deux : ajouter une quotité sans mettre la liste à jour
  // échouera ici, au lieu de faire perdre le crédit en silence.
  // L'import d'un bulletin envoie tous les montants lus d'un coup. Si la
  // reconnaissance se trompe sur un seul (un taux d'imposition à 755 %, par
  // exemple), les valeurs correctes du même bulletin doivent quand même être
  // enregistrées, et la valeur déjà connue du champ douteux rester intacte.
  it("importe les montants corrects d’un bulletin et ignore la valeur aberrante", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Mika",
      group: "1",
      signature: "",
      pasRateBp: 750,
    }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ pas_rate_bp: 750 });

    const response = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Mika",
      group: "1",
      signature: "",
      baseSalaryCents: 245678,
      ifseCents: 51200,
      pasRateBp: 75500,
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ignored_values: ["taux"] });
    const profile = data.get("user/user-a/form-profile") as Record<string, unknown>;
    // Les montants correctement lus sont enregistrés…
    expect(profile).toMatchObject({ base_salary_cents: 245678, ifse_cents: 51200 });
    // …et le taux déjà connu n'est ni écrasé par la valeur aberrante, ni effacé.
    expect(profile.pas_rate_bp).toBe(750);
  });

  it("enregistre les mois de retenue déplacés et les garde quand un autre réglage change", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Mika",
      group: "1",
      signature: "",
      deductionPayMonths: {
        "sick:2024-03-20": "2024-03",
        "strike:2026-09-17": "2026-09",
        // Écartées une à une, sans faire échouer le reste :
        "annual:2026-09-18": "2026-09",
        "sick:2026-02-30": "2026-03",
        "strike:2026-09-24": "2026-13",
      },
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/form-profile")).toMatchObject({
      deduction_pay_months: {
        "sick:2024-03-20": "2024-03",
        "strike:2026-09-17": "2026-09",
      },
    });
    const stored = data.get("user/user-a/form-profile") as { deduction_pay_months: Record<string, string> };
    expect(Object.keys(stored.deduction_pay_months)).toHaveLength(2);

    // Un enregistrement qui ne renvoie pas la table (changement de groupe,
    // import d'un bulletin sans carence) ne doit pas l'effacer.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "" }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({
      group: "2",
      deduction_pay_months: { "sick:2024-03-20": "2024-03" },
    });

    // Une table vide rend toutes les retenues à la règle du 10.
    await calendarHandler(request({
      action: "save-form-profile", fullName: "Mika", group: "2", signature: "", deductionPayMonths: {},
    }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ deduction_pay_months: {} });
  });

  it("garde dans le compte les décisions prises après vérification d'un bulletin", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const ok = {
      status: "ok", year: 2026, month: 8, sourceName: "bulletin.pdf", note: "", issues: [],
      unavailableCount: 1, verifiedCount: 5, updatedAt: "2026-10-02T08:00:00.000Z",
    };
    const response = await calendarHandler(request({
      action: "save-form-profile",
      payslipVerifications: { "2026-09": ok, "2026-13": ok, "2026-10": { ...ok, status: "inconnu" } },
    }));
    expect(response.status).toBe(200);
    const stored = data.get("user/user-a/form-profile") as { payslip_verifications: Record<string, unknown> };
    expect(Object.keys(stored.payslip_verifications)).toEqual(["2026-09"]);
    expect(stored.payslip_verifications["2026-09"]).toMatchObject({ status: "ok", year: 2026, month: 8 });
    // Un autre écran qui enregistre le profil sans la table ne l'efface pas.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "" }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ group: "2", payslip_verifications: { "2026-09": { status: "ok" } } });
    // Retirer la dernière décision vide la table.
    await calendarHandler(request({ action: "save-form-profile", payslipVerifications: {} }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ payslip_verifications: {} });
  });

  it("retient sur le compte les annonces d'exposition lues, d'un appareil à l'autre", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "" }));
    const first = "opening:gallery7:2099-12-02:musee imaginaire oli";
    const second = "closing:other:galerie-6-1:2099-07-24:gilles caron j ai voulu voir";
    const response = await calendarHandler(request({
      action: "save-form-profile",
      // Un repère mal formé, un autre périmé depuis plus de deux semaines : écartés.
      expoNoticesSeen: [first, "opening:gallery7:demain:x", 12, "closing:gallery8:2020-03-21:girl adolescence mode rebellion"],
    }));
    expect(response.status).toBe(200);
    expect(data.get("user/user-a/form-profile")).toMatchObject({ group: "2", expo_notices_seen: [first] });
    // Un « Compris » venu d'un autre appareil s'ajoute, sans doublon.
    await calendarHandler(request({ action: "save-form-profile", expoNoticesSeen: [second, first] }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ expo_notices_seen: [first, second] });
    // Un autre écran qui enregistre le profil sans la liste ne l'efface pas.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "3", signature: "" }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ group: "3", expo_notices_seen: [first, second] });
    expect((await calendarHandler(request({ action: "save-form-profile", expoNoticesSeen: "tout" }))).status).toBe(400);
  });

  it("garde dans le compte les titres repas de chaque année, s'ils respectent les droits", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const counts = [18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 20, 20];
    const response = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Mika",
      group: "2",
      signature: "",
      mealVoucherPlans: {
        "2026": { faceCents: 990, counts },
        "2027": { faceCents: 800, counts },
        "2028": { faceCents: 990, counts: counts.map(() => 20) },
      },
    }));
    expect(response.status).toBe(200);
    const stored = data.get("user/user-a/form-profile") as { meal_voucher_plans: Record<string, unknown> };
    expect(stored.meal_voucher_plans).toEqual({ "2026": { faceCents: 990, counts } });
    // Un autre écran qui enregistre le profil sans eux ne les efface pas.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "", navigoCents: 6810 }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ navigo_cents: 6810, meal_voucher_plans: { "2026": { faceCents: 990 } } });
    const refused = await calendarHandler(request({ action: "save-form-profile", mealVoucherPlans: ["2026"] }));
    expect(refused.status).toBe(400);
  });

  it("efface un montant du profil quand l'application envoie null", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "", ifseCents: 41666 }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ ifse_cents: 41666 });
    await calendarHandler(request({ action: "save-form-profile", ifseCents: null }));
    expect((data.get("user/user-a/form-profile") as { ifse_cents?: number }).ifse_cents).toBeUndefined();
  });

  it("garde d'une visite à l'autre les montants des bulletins qui affinent les taux", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const september = { year: 2026, month: 8, gross: 2450, netBeforeTax: 1938.46, baseSalary: 1850, ifse: 425 };
    const response = await calendarHandler(request({
      action: "save-form-profile",
      payslipRateSamples: {
        "2026-09": { ...september, extraLines: [{ label: "Prime", amount: 40 }], pasRate: 4 },
        "2026-13": september,
        "2026-10": { ...september, gross: "beaucoup" },
      },
    }));
    expect(response.status).toBe(200);
    type Stored = { payslip_rate_samples: Record<string, Record<string, unknown>> };
    // Seuls les montants du calcul sont gardés, sous leur mois.
    expect((data.get("user/user-a/form-profile") as Stored).payslip_rate_samples).toEqual({
      "2026-09": september,
    });
    // Un autre écran qui enregistre le profil sans eux ne les efface pas.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "" }));
    // Le bulletin d'août, vérifié un autre jour, s'ajoute à celui de septembre.
    const august = { year: 2026, month: 7, gross: 2950, netBeforeTax: 2388.06, baseSalary: 1850, ifse: 425 };
    await calendarHandler(request({ action: "save-form-profile", payslipRateSamples: { "2026-08": august } }));
    expect((data.get("user/user-a/form-profile") as Stored).payslip_rate_samples).toEqual({
      "2026-08": august,
      "2026-09": september,
    });
    // Le profil relu par l'application les rend.
    const read = await calendarHandler(new Request("https://example.test/api/calendar"));
    expect(await read.json()).toMatchObject({
      form_profile: { payslip_rate_samples: { "2026-08": august, "2026-09": september } },
    });
    // Un bulletin mal lu se retire : seul son mois disparaît.
    const removed = await calendarHandler(request({ action: "save-form-profile", removePayslipRateSamples: ["2026-08"] }));
    expect(removed.status).toBe(200);
    expect((data.get("user/user-a/form-profile") as Stored).payslip_rate_samples).toEqual({ "2026-09": september });
    expect((await calendarHandler(request({ action: "save-form-profile", removePayslipRateSamples: "2026-09" }))).status).toBe(400);
  });

  it("garde la signature du téléphone quand un autre écran enregistre le profil", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const signature = "data:image/png;base64,AAAA";
    // Le formulaire du téléphone l'enregistre en l'annonçant.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature, signatureUpdate: true }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ signature, full_name: "Mika" });
    // L'ordinateur, chargé avant, change le groupe avec une copie sans signature.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "3", signature: "" }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ signature, group: "3" });
    // Sans nom envoyé, le nom enregistré reste.
    await calendarHandler(request({ action: "save-form-profile", signature: "", signatureUpdate: true }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ signature: "", full_name: "Mika", group: "3" });
  });

  it("enregistre le temps partiel à 80 % et garde la quotité devant une valeur inconnue", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "", workQuota: "four_fifths" }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ work_quota: "four_fifths" });
    // Une quotité que le serveur ne connaît pas ne remplace pas celle du profil.
    await calendarHandler(request({ action: "save-form-profile", fullName: "Mika", group: "2", signature: "", workQuota: "nine_tenths" }));
    expect(data.get("user/user-a/form-profile")).toMatchObject({ work_quota: "four_fifths" });
  });

  it("accepte la durée de récupération de jour férié de chaque quotité", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    for (const { value: quota } of WORK_QUOTA_OPTIONS) {
      const minutes = holidayRecoveryMinutesForQuota(quota);
      const response = await calendarHandler(request({
        action: "save-entry",
        date: "2026-11-11",
        holidayPay: "recovery",
        holidayRecoveryMinutes: minutes,
      }));
      expect(response.status).toBe(200);
      expect(data.get("user/user-a/entry/2026-11-11")).toMatchObject({
        holiday_pay: "recovery",
        holiday_recovery_minutes: minutes,
      });
      data.clear();
    }
  });

  it("conserve les données du compte quand la restauration échoue en cours d’écriture", async () => {
    data.set("user/user-a/entry/2026-08-01", {
      date: "2026-08-01",
      note_text: "État précédent",
      note_color: "#D3943D",
      leave: false,
      updated_at: "2026-08-01T08:00:00.000Z",
    });
    data.set("user/user-a/period/old-period-2026", {
      id: "old-period-2026",
      from: "2026-08-02",
      to: "2026-08-02",
      leave_type: "annual",
      updated_at: "2026-08-01T08:00:00.000Z",
    });
    data.set("user/user-a/form-profile", {
      full_name: "Ancien profil",
      group: "1",
      signature: "",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    // La panne survient sur la première écriture restaurée : c’est le moment
    // où l’ancien état ne doit surtout pas avoir déjà été supprimé.
    store.setJSON.mockImplementation(async (key: string, value: unknown, options?: { onlyIfNew?: boolean; onlyIfMatch?: string }) => {
      if (key === "user/user-a/entry/2026-09-01") throw new Error("Écriture refusée");
      return setStoredJson(key, value, options);
    });
    const response = await calendarHandler(request({
      action: "restore-backup",
      backup: {
        version: 1,
        entries: [{ date: "2026-09-01", note_text: "Restauré", leave: false }],
        periods: [],
        overtime_entries: [],
        recovery_uses: [],
        mecenat_entries: [],
        form_profile: null,
      },
    }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ removed: false });
    expect(data.get("user/user-a/entry/2026-08-01")).toMatchObject({
      note_text: "État précédent",
    });
    expect(data.get("user/user-a/period/old-period-2026")).toBeTruthy();
    expect(data.get("user/user-a/form-profile")).toMatchObject({
      full_name: "Ancien profil",
    });
  });

  it("valide et historise toutes les branches du profil sans effacer les champs absents", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const first = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Compte complet",
      group: "2",
      signature: "",
      status: "fonctionnaire",
      workQuota: "three_quarters",
      workSchedule: { start: "09:15", end: "19:45" },
      baseSalaryCents: 180173,
      residenceAllowanceCents: 5405,
      ifseCents: 32500,
      ciaCents: 24000,
      ciaMonth: 6,
      netRatioFixedBp: 7737,
      netRatioVariableBp: 8200,
      netRatioRegime: "culture-psc",
      manualYear: 2026,
      manualAnnualUsed: 4.5,
      manualRttUsed: 2,
      manualFractionUsed: 1,
      manualSundayLeaveJanJun: 2,
      manualSundayLeaveJulSep: 1,
      manualSundayLeaveOctNov: 0,
      manualSundayLeaveDec: 1,
      payYear: 2026,
      payMonth: 7,
      monthlyPayProfiles: [
        { year: 2026, month: 8, baseSalaryCents: 181000, residenceAllowanceCents: 5430 },
      ],
      cetAccount: {
        enabled: true,
        employer: "public-establishment",
        employerName: "Centre Pompidou",
        category: "B",
        workRule: "visitor_service",
        hasOneYearService: true,
        isTrainee: false,
        openedOn: "2025-01-02",
        initialBalance: 12,
        legacyCap70: false,
        operations: [{
          id: "cet-operation-2026",
          date: "2026-12-01",
          kind: "deposit",
          days: 3,
          source: "rtt",
          note: "Relevé RH",
        }, {
          id: "cet-indemnity-2026",
          date: "2026-12-02",
          kind: "indemnity",
          days: 5,
          payMonth: "2027-02",
        }],
      },
    }));
    expect(first.status).toBe(200);
    const stored = data.get("user/user-a/form-profile") as {
      group: string;
      status: string;
      pay_profiles: Record<string, { base_salary_cents?: number }>;
      manual_adjustments: Record<string, { annual_used: number }>;
      cet_account: { employer_name: string; operations: unknown[] };
    };
    expect(stored.pay_profiles["2026-08"].base_salary_cents).toBe(180173);
    expect(stored.pay_profiles["2026-09"].base_salary_cents).toBe(181000);
    expect(stored.manual_adjustments["2026"].annual_used).toBe(4.5);
    expect(stored.cet_account).toMatchObject({
      employer_name: "Centre Pompidou",
      operations: [
        { kind: "deposit", source: "rtt" },
        { kind: "indemnity", days: 5, pay_month: "2027-02" },
      ],
    });
    const invalidPayMonth = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Agent",
      group: "2",
      signature: "",
      cetAccount: {
        enabled: true,
        employer: "public-establishment",
        employerName: "Centre Pompidou",
        category: "C",
        workRule: "visitor_service",
        hasOneYearService: true,
        isTrainee: false,
        openedOn: "",
        initialBalance: 20,
        legacyCap70: false,
        operations: [{
          id: "cet-indemnity-bad",
          date: "2026-12-02",
          kind: "indemnity",
          days: 2,
          payMonth: "2027-13",
        }],
      },
    }));
    expect(invalidPayMonth.status).toBe(400);

    const partial = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Nom actualisé",
      signature: "",
    }));
    expect(partial.status).toBe(200);
    expect(data.get("user/user-a/form-profile")).toMatchObject({
      full_name: "Nom actualisé",
      group: "2",
      status: "fonctionnaire",
      work_quota: "three_quarters",
      work_schedule: { start: "09:15", end: "19:45" },
      cet_account: { employer_name: "Centre Pompidou" },
    });
  });

  it("accepte les horaires habituels de 7 h à 23 h 45 et les efface sur demande", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const save = (workSchedule: unknown) => calendarHandler(request({
      action: "save-form-profile",
      fullName: "Agent",
      group: "2",
      signature: "",
      workSchedule,
    }));
    // 8 h 30 – 20 h 15 : hors de l'ancienne plage de 9 h à 19 h 45.
    expect((await save({ start: "08:30", end: "20:15" })).status).toBe(200);
    expect(data.get("user/user-a/form-profile")).toMatchObject({ work_schedule: { start: "08:30", end: "20:15" } });
    // Une plage incomplète ou à l'envers reste refusée.
    expect((await save({ start: "08:30", end: "" })).status).toBe(400);
    expect((await save({ start: "17:00", end: "09:00" })).status).toBe(400);
    expect((await save({ start: "01:00", end: "02:00" })).status).toBe(400);
    // Deux champs vidés : les horaires sont effacés.
    expect((await save(null)).status).toBe(200);
    expect((data.get("user/user-a/form-profile") as { work_schedule?: unknown }).work_schedule).toBeUndefined();
  });

  it("conserve les montants des mois précédents lors d’un changement de paie daté", async () => {
    data.set("user/user-a/form-profile", {
      full_name: "Agent",
      group: "2",
      signature: "",
      status: "fonctionnaire",
      work_quota: "full",
      base_salary_cents: 200000,
      ifse_cents: 30000,
      pas_rate_bp: 500,
      pay_profiles: {
        "2026": { base_salary_cents: 200000, ifse_cents: 30000, pas_rate_bp: 500 },
      },
      updated_at: "2026-08-01T00:00:00.000Z",
    });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);

    const response = await calendarHandler(request({
      action: "save-form-profile",
      fullName: "Agent",
      group: "2",
      signature: "",
      payYear: 2026,
      payMonth: 8,
      ifseCents: 32500,
      pasRateBp: 600,
    }));

    expect(response.status).toBe(200);
    const stored = data.get("user/user-a/form-profile") as {
      pay_profiles: Record<string, { ifse_cents?: number; pas_rate_bp?: number }>;
    };
    expect(stored.pay_profiles["2026"]).toMatchObject({ ifse_cents: 30000, pas_rate_bp: 500 });
    expect(stored.pay_profiles["2026-09"]).toMatchObject({ ifse_cents: 32500, pas_rate_bp: 600 });
  });

  it("refuse les signatures, CET et rattrapages invalides sans modifier le profil", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    for (const body of [
      { action: "save-form-profile", signature: "data:image/jpeg;base64,abc", signatureUpdate: true },
      { action: "save-form-profile", signature: "", cetAccount: { employer: "invalid" } },
      { action: "save-form-profile", signature: "", manualYear: 1999 },
      { action: "save-form-profile", signature: "", deductionPayMonths: ["sick:2024-03-20"] },
      { action: "save-form-profile", signature: "", deductionPayMonths: null },
      { action: "save-form-profile", signature: "", payslipVerifications: ["2026-09"] },
      { action: "save-form-profile", signature: "", payslipVerifications: null },
      { action: "save-form-profile", signature: "", payslipRateSamples: ["2026-09"] },
      { action: "save-form-profile", signature: "", payslipRateSamples: null },
      {
        action: "save-form-profile",
        signature: "",
        manualYear: 2026,
        manualAnnualUsed: 29.5,
        manualRttUsed: 0,
        manualFractionUsed: 0,
        manualSundayLeaveJanJun: 0,
        manualSundayLeaveJulSep: 0,
        manualSundayLeaveOctNov: 0,
        manualSundayLeaveDec: 0,
      },
    ]) {
      const response = await calendarHandler(request(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toHaveProperty("error");
    }
    expect(data.has("user/user-a/form-profile")).toBe(false);
  });

  it("archive seulement les anciennes données appartenant au compte connecté", async () => {
    data.set("migration/legacy-owner-v1", {
      user_id: "user-a",
      claimed_at: "2026-08-01T00:00:00.000Z",
    });
    data.set("user/user-a/migration/legacy-import-v1", { status: "migrated" });
    data.set("entry/2026-07-01", { date: "2026-07-01", note_text: "Ancienne" });
    data.set("period/legacy-period-2026", {
      id: "legacy-period-2026",
      from: "2026-07-02",
      to: "2026-07-03",
    });
    data.set("form-profile", { full_name: "Profil ancien", group: "1" });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "archive-legacy-data",
      confirmation: "ARCHIVER",
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ archived: 3 });
    expect(data.get("user/user-a/legacy-archive-v1/entry/2026-07-01")).toBeTruthy();
    expect(data.get("user/user-a/legacy-archive-v1/period/legacy-period-2026")).toBeTruthy();
    expect(data.get("user/user-a/legacy-archive-v1/form-profile")).toBeTruthy();
    expect(data.has("entry/2026-07-01")).toBe(false);
    expect(data.has("period/legacy-period-2026")).toBe(false);
    expect(data.has("form-profile")).toBe(false);
  });

  it("interdit l’archivage historique au compte qui n’en est pas propriétaire", async () => {
    data.set("migration/legacy-owner-v1", {
      user_id: "user-b",
      claimed_at: "2026-08-01T00:00:00.000Z",
    });
    data.set("user/user-a/migration/legacy-import-v1", {
      status: "owned-by-another-user",
    });
    data.set("entry/2026-07-01", { date: "2026-07-01" });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "archive-legacy-data",
      confirmation: "ARCHIVER",
    }));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Ces données historiques ne vous appartiennent pas",
    });
    expect(data.has("entry/2026-07-01")).toBe(true);
  });

  it("rend la sauvegarde de périodes idempotente sans réécriture inutile", async () => {
    const existing = {
      id: "bulk-idempotent-2026",
      from: "2026-10-01",
      to: "2026-10-02",
      leave_type: "annual",
      half_moment: "",
      group: 2,
      updated_at: "2026-08-01T00:00:00.000Z",
    };
    data.set("user/user-a/migration/legacy-import-v1", { status: "no-legacy-data" });
    data.set("user/user-a/period/bulk-idempotent-2026", existing);
    store.setJSON.mockClear();
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const response = await calendarHandler(request({
      action: "save-periods",
      periods: [{
        id: "bulk-idempotent-2026",
        from: "2026-10-01",
        to: "2026-10-02",
        leaveType: "annual",
        group: 2,
      }],
    }));
    expect(response.status).toBe(200);
    expect(store.setJSON).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({ periods: [existing] });
  });

  it("confirme par relecture un lot écrit malgré une réponse de stockage perdue", async () => {
    data.set("user/user-a/migration/legacy-import-v1", { status: "no-legacy-data" });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    store.setJSON.mockImplementationOnce(async (key: string, value: unknown) => {
      data.set(key, value);
      throw new Error("Réponse réseau perdue");
    });
    const response = await calendarHandler(request({
      action: "save-periods",
      periods: [{
        id: "bulk-recovered-2026",
        from: "2026-10-03",
        to: "2026-10-04",
        leaveType: "rtt",
        group: 2,
      }],
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      recovered: true,
      periods: [{ id: "bulk-recovered-2026" }],
    });
  });

  it("annule intégralement un lot de périodes réellement incomplet", async () => {
    data.set("user/user-a/migration/legacy-import-v1", { status: "no-legacy-data" });
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    let periodWrites = 0;
    store.setJSON.mockImplementation(async (
      key: string,
      value: unknown,
      options?: { onlyIfNew?: boolean },
    ) => {
      if (key.startsWith("user/user-a/period/")) {
        periodWrites += 1;
        if (periodWrites === 2) throw new Error("Écriture refusée");
      }
      return setStoredJson(key, value, options);
    });
    const response = await calendarHandler(request({
      action: "save-periods",
      periods: [
        {
          id: "bulk-rollback-one-2026",
          from: "2026-10-05",
          to: "2026-10-05",
          leaveType: "annual",
          group: 2,
        },
        {
          id: "bulk-rollback-two-2026",
          from: "2026-10-06",
          to: "2026-10-06",
          leaveType: "annual",
          group: 2,
        },
      ],
    }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Les congés n’ont pas pu être enregistrés. Aucune donnée n’a été modifiée.",
    });
    expect(data.has("user/user-a/period/bulk-rollback-one-2026")).toBe(false);
    expect(data.has("user/user-a/period/bulk-rollback-two-2026")).toBe(false);
  });

  it("garde les feuilles déjà faites du formulaire sur le compte, pour tous ses appareils", async () => {
    const post = async (body: Record<string, unknown>, id = "user-a") => {
      mockedGetUser.mockResolvedValue({ id, email: `${id}@example.test` } as never);
      const response = await calendarHandler(request(body));
      return { status: response.status, body: await response.json() };
    };
    const sheet = (id: string, nom: string, extra: Record<string, unknown> = {}) => ({
      id,
      sheet: "conges",
      pages: [{ f: { nom, ca0_from: "21/12/2026", ca0_to: "", ca0_soit: "9" }, m: ["ca0_soit", "inconnu"], c: {} }],
      o: "",
      ...extra,
    });

    expect((await post({ action: "list-form-sheets" })).body).toEqual({ ok: true, form_sheets: [] });
    // Enregistrée sur le téléphone…
    const saved = await post({ action: "save-form-sheet", sheet: sheet("telephone01", "DUPONT Camille") });
    expect(saved.status).toBe(200);
    expect(saved.body.form_sheets).toHaveLength(1);
    // …relue sur l'ordinateur, sans les cases vides ni les noms inconnus.
    const listed = (await post({ action: "list-form-sheets" })).body.form_sheets;
    expect(listed[0]).toMatchObject({
      id: "telephone01",
      sheet: "conges",
      pages: [{ f: { nom: "DUPONT Camille", ca0_from: "21/12/2026", ca0_soit: "9" }, m: ["ca0_soit"], c: {} }],
    });
    // Le même contenu, imprimé puis téléchargé : une seule ligne.
    await post({ action: "save-form-sheet", sheet: sheet("ordinateur1", "DUPONT Camille") });
    const deduplicated = (await post({ action: "list-form-sheets" })).body.form_sheets;
    expect(deduplicated.map((item: { id: string }) => item.id)).toEqual(["ordinateur1"]);
    expect(deduplicated[0].created_at).toBe(listed[0].created_at);
    // Une feuille reprise puis modifiée garde sa ligne, en tête.
    await post({ action: "save-form-sheet", sheet: sheet("autrefeuil", "MARTIN Léa") });
    await post({ action: "save-form-sheet", sheet: sheet("ordinateur1", "DUPONT Camille B.") });
    const replaced = (await post({ action: "list-form-sheets" })).body.form_sheets;
    expect(replaced.map((item: { id: string }) => item.id)).toEqual(["ordinateur1", "autrefeuil"]);
    expect(replaced[0].pages[0].f.nom).toBe("DUPONT Camille B.");
    // Les vingt plus récentes seulement.
    for (let index = 0; index < 22; index += 1)
      await post({ action: "save-form-sheet", sheet: sheet(`feuille${String(index).padStart(3, "0")}`, `Nom ${index}`) });
    const limited = (await post({ action: "list-form-sheets" })).body.form_sheets;
    expect(limited).toHaveLength(20);
    expect(limited[0].id).toBe("feuille021");
    // Un autre compte ne voit rien.
    expect((await post({ action: "list-form-sheets" }, "user-b")).body.form_sheets).toEqual([]);
  });

  it("refuse une feuille du formulaire hors du cadre attendu", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    const base = { id: "feuille001", sheet: "conges", pages: [{ f: { nom: "A" }, m: [], c: {} }], o: "" };
    for (const sheet of [
      null,
      { ...base, id: "court" },
      { ...base, id: "../autre" },
      { ...base, sheet: "inconnue" },
      { ...base, pages: [] },
      { ...base, pages: Array.from({ length: 6 }, () => base.pages[0]) },
      { ...base, pages: [{ f: { "<b>": "A" }, m: [], c: {} }] },
      { ...base, pages: [{ f: { nom: { texte: "A" } }, m: [], c: {} }] },
      { ...base, pages: [{ f: { nom: "A".repeat(201) }, m: [], c: {} }] },
      { ...base, o: "x".repeat(1001) },
    ]) {
      const response = await calendarHandler(request({ action: "save-form-sheet", sheet }));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Feuille invalide" });
    }
    expect(data.has("user/user-a/form-sheets")).toBe(false);
  });

  it("retire le drapeau de congé souhaité quand save-request valide la date, sans effacer une note", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    await calendarHandler(request({ action: "save-leaves", date: "2026-10-14", wish: true, wishMoment: "morning" }));
    await calendarHandler(request({ action: "save-entry", date: "2026-10-15", noteText: "Dentiste", noteColor: "#D3943D", wish: true }));
    expect(data.get("user/user-a/entry/2026-10-14")).toMatchObject({ wish: true, wish_moment: "morning" });
    expect(data.get("user/user-a/entry/2026-10-15")).toMatchObject({ wish: true, note_text: "Dentiste" });

    const res = await calendarHandler(request({
      action: "save-request",
      requestId: "req-wish-clear-1",
      requestKind: "leave",
      group: 2,
      periods: [{ from: "2026-10-14", to: "2026-10-15", type: "rtt" }],
      timed: [],
    }));
    expect(res.status).toBe(200);
    // Date sans autre contenu : l'entrée est supprimée proprement.
    expect(data.has("user/user-a/entry/2026-10-14")).toBe(false);
    // Date avec note : wish et wish_moment disparaissent, la note reste intacte.
    expect(data.get("user/user-a/entry/2026-10-15")).toMatchObject({ wish: false, note_text: "Dentiste" });
    expect((data.get("user/user-a/entry/2026-10-15") as { wish_moment?: string }).wish_moment).toBeUndefined();
  });

  it("n’autorise un congé annuel anticipé sur l’année suivante que quand tous les compteurs de l’année sont à zéro, et le décompte sur l’année suivante", async () => {
    mockedGetUser.mockResolvedValue({ id: "user-a", email: "a@example.test" } as never);
    // Deux vrais jours travaillés du groupe 2 en décembre 2026.
    const decWorkDays: string[] = [];
    for (let day = 14; decWorkDays.length < 2 && day <= 31; day++) {
      const key = `2026-12-${String(day).padStart(2, "0")}`;
      const info = getDayInfo(fromKey(key), 2);
      if (!info.holiday && info.kind !== "off") decWorkDays.push(key);
    }
    const [day1, day2] = decWorkDays;
    // Il reste encore 1 RTT en 2026 -> refusé en 409.
    data.set("user/user-a/form-profile", {
      full_name: "Test",
      group: "2",
      signature: "",
      manual_adjustments: {
        "2026": { annual_used: 29, rtt_used: 14, fraction_used: 2, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
      },
    });
    const refused = await calendarHandler(request({
      action: "save-request",
      requestId: "req-advance-refused",
      requestKind: "leave",
      group: 2,
      periods: [{ from: day1, to: day1, type: "annual", balanceYear: 2027 }],
      timed: [],
    }));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toContain("encore des congés disponibles en 2026");

    // Tous les compteurs 2026 à zéro (29 CA, 15 RTT, 2 Fract.) et déjà 28 CA utilisés en 2027 -> il reste 1 CA en 2027.
    data.set("user/user-a/form-profile", {
      full_name: "Test",
      group: "2",
      signature: "",
      manual_adjustments: {
        "2026": { annual_used: 29, rtt_used: 15, fraction_used: 2, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
        "2027": { annual_used: 28, rtt_used: 0, fraction_used: 0, sunday_leave_jan_jun: 0, sunday_leave_jul_sep: 0, sunday_leave_oct_nov: 0, sunday_leave_dec: 0 },
      },
    });
    const ok = await calendarHandler(request({
      action: "save-request",
      requestId: "req-advance-ok-1",
      requestKind: "leave",
      group: 2,
      periods: [{ from: day1, to: day1, type: "annual", balanceYear: 2027 }],
      timed: [],
    }));
    expect(ok.status).toBe(200);
    expect(data.get("user/user-a/period/req-advance-ok-1-1")).toMatchObject({
      from: day1,
      leave_type: "annual",
      balance_year: 2027,
    });

    // Le 29e et dernier CA de 2027 est consommé : un second jour anticipé est refusé en 409.
    const overNextYear = await calendarHandler(request({
      action: "save-request",
      requestId: "req-advance-over-2",
      requestKind: "leave",
      group: 2,
      periods: [{ from: day2, to: day2, type: "annual", balanceYear: 2027 }],
      timed: [],
    }));
    expect(overNextYear.status).toBe(409);
    expect((await overNextYear.json()).error).toContain("plus de congés annuels");
  });
});
