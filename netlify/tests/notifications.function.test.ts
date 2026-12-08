import { beforeEach, describe, expect, it, vi } from "vitest";

const storeData = new Map<string, unknown>();

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  isMikaSharingAccount: vi.fn(),
  forwardNotificationRequest: vi.fn(),
  sendSharedPlanningNotification: vi.fn(),
  getStore: vi.fn(),
}));

vi.mock("@netlify/blobs", () => ({ getStore: mocks.getStore }));
vi.mock("@netlify/identity", () => ({ getUser: mocks.getUser }));
vi.mock("../lib/sharedCalendarBridge.mts", () => ({
  isMikaSharingAccount: mocks.isMikaSharingAccount,
  forwardNotificationRequest: mocks.forwardNotificationRequest,
  sendSharedPlanningNotification: mocks.sendSharedPlanningNotification,
}));

import handler from "../functions/notifications.mts";

const request = (method = "GET", body?: string, origin = "https://planning-solo.netlify.app") => new Request(
  "https://planning-solo.netlify.app/api/notifications",
  { method, headers: { origin, ...(body ? { "content-type": "application/json" } : {}) }, body },
);

describe("fonction de notifications privées", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storeData.clear();
    mocks.getStore.mockReturnValue({
      get: vi.fn(async (key: string) => (storeData.has(key) ? storeData.get(key) : null)),
      setJSON: vi.fn(async (key: string, value: unknown) => {
        storeData.set(key, value);
        return { modified: true };
      }),
    });
    mocks.getUser.mockResolvedValue({ id: "mika-1", email: "admin@example.test" });
    mocks.isMikaSharingAccount.mockResolvedValue(true);
    mocks.forwardNotificationRequest.mockResolvedValue(
      new Response(JSON.stringify({ publicKey: "vapid-test", notifications: [] }), { status: 200 }),
    );
    mocks.sendSharedPlanningNotification.mockResolvedValue(true);
  });

  it("refuse les origines tierces et les personnes non connectées", async () => {
    expect((await handler(request("POST", JSON.stringify({ action: "dismiss" }), "https://attaque.example"))).status).toBe(403);
    mocks.getUser.mockResolvedValueOnce(null);
    expect((await handler(request())).status).toBe(401);
  });

  it("réserve la route au compte administrateur et aux méthodes prévues", async () => {
    mocks.isMikaSharingAccount.mockResolvedValueOnce(false);
    expect((await handler(request())).status).toBe(403);
    expect((await handler(request("DELETE"))).status).toBe(405);
  });

  it("transmet les lectures et écritures valides au pont privé et retourne le réglage de rappel", async () => {
    const getRes = await handler(request());
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({
      publicKey: "vapid-test",
      notifications: [],
      reminder: { enabled: true, hour: 20 },
    });
    expect(mocks.forwardNotificationRequest).toHaveBeenCalledWith("GET", undefined);
    expect((await handler(request("POST", JSON.stringify({ action: "dismiss", id: "notice-1" })))).status).toBe(200);
    expect(mocks.forwardNotificationRequest).toHaveBeenLastCalledWith("POST", { action: "dismiss", id: "notice-1" });
  });

  it("enregistre l’heure et l’état du rappel la veille, et envoie une notification de test", async () => {
    const bad = await handler(request("POST", JSON.stringify({ action: "set-reminder", hour: 3 })));
    expect(bad.status).toBe(400);

    const saved = await handler(request("POST", JSON.stringify({ action: "set-reminder", enabled: true, hour: 19 })));
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ ok: true, reminder: { enabled: true, hour: 19 } });

    const tested = await handler(request("POST", JSON.stringify({ action: "test-reminder" })));
    expect(tested.status).toBe(200);
    expect(mocks.sendSharedPlanningNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Rappel Planning Solo — test",
        body: expect.stringContaining("19 h"),
        recipients: ["mika"],
      }),
    );
  });

  it("rejette un JSON invalide et signale un pont indisponible", async () => {
    expect((await handler(request("POST", "{"))).status).toBe(400);
    mocks.forwardNotificationRequest.mockResolvedValueOnce(null);
    expect((await handler(request())).status).toBe(503);
  });
});
