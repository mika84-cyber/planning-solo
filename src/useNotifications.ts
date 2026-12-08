import { useEffect, useEffectEvent, useState } from "react";
import type { AuthStatus } from "./appModel";

export type NotificationState = "checking" | "unsupported" | "off" | "on" | "blocked";
export type NoteReminderConfig = { enabled: boolean; hour: number };

const DEFAULT_REMINDER: NoteReminderConfig = { enabled: true, hour: 20 };

function urlBase64ToBytes(value: string) {
  const raw = atob((value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function sameApplicationServerKey(current: ArrayBuffer | null, expected: Uint8Array) {
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === expected.length && bytes.every((byte, i) => byte === expected[i]);
}

const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const postAction = (body: Record<string, unknown>) =>
  fetch("/api/notifications", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function subscriptionForKey(reg: ServiceWorkerRegistration, key: string) {
  const expected = urlBase64ToBytes(key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameApplicationServerKey(sub.options.applicationServerKey, expected)) {
    await sub.unsubscribe();
    sub = null;
  }
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: expected });
}

/** Abonne le compte relié au planning d’Agnès et règle le rappel la veille des notes. */
export function useNotifications(
  authStatus: AuthStatus,
  demoMode: boolean,
  notify: (text: string) => void,
  showSuccess: (text: string) => void = notify,
) {
  const [notificationState, setNotificationState] = useState<NotificationState>("unsupported");
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [reminder, setReminder] = useState<NoteReminderConfig>(DEFAULT_REMINDER);

  async function loadConfig() {
    const res = await fetch("/api/notifications", { cache: "no-store", credentials: "same-origin" });
    if (res.status === 403) {
      setNotificationState("unsupported");
      return null;
    }
    if (!res.ok) throw new Error();
    const data = (await res.json()) as { publicKey: string; reminder?: NoteReminderConfig };
    if (data.reminder) setReminder({ enabled: data.reminder.enabled !== false, hour: data.reminder.hour ?? 20 });
    return data;
  }

  const refresh = useEffectEvent(async () => {
    if (!pushSupported()) {
      setNotificationState("unsupported");
      return;
    }
    try {
      const cfg = await loadConfig();
      if (!cfg) return;
      if (Notification.permission === "denied") {
        setNotificationState("blocked");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        setNotificationState("off");
        return;
      }
      if (!sameApplicationServerKey(sub.options.applicationServerKey, urlBase64ToBytes(cfg.publicKey)))
        sub = await subscriptionForKey(reg, cfg.publicKey);
      if (!(await postAction({ action: "subscribe", subscription: sub.toJSON() })).ok) throw new Error();
      setNotificationState("on");
    } catch {
      setNotificationState("off");
    }
  });

  useEffect(() => {
    if (authStatus !== "ready") {
      setNotificationState("unsupported");
      return;
    }
    if (demoMode) {
      setNotificationState("on");
      return;
    }
    void refresh();
  }, [authStatus, demoMode]);

  async function enableNotifications({ silent = false }: { silent?: boolean } = {}) {
    if (demoMode) {
      setNotificationState("on");
      if (!silent) showSuccess(`Rappels activés : la veille à ${reminder.hour} h.`);
      return;
    }
    if (!pushSupported()) {
      setNotificationState("unsupported");
      if (!silent) notify("Notifications non prises en charge.");
      return;
    }
    setNotificationBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") {
        setNotificationState(perm === "denied" ? "blocked" : "off");
        if (perm === "denied" && !silent) notify("Notifications bloquées dans les réglages du navigateur.");
        return;
      }
      const cfg = await loadConfig();
      if (!cfg) return;
      const sub = await subscriptionForKey(await navigator.serviceWorker.ready, cfg.publicKey);
      if (!(await postAction({ action: "subscribe", subscription: sub.toJSON() })).ok) throw new Error();
      setNotificationState("on");
      if (!silent) showSuccess(`Rappels activés : la veille à ${cfg.reminder?.hour ?? reminder.hour} h.`);
    } catch {
      setNotificationState("off");
      if (!silent) notify("Activation impossible. Réessayez.");
    } finally {
      setNotificationBusy(false);
    }
  }

  async function updateReminder(patch: Partial<NoteReminderConfig>) {
    const next = { enabled: patch.enabled ?? reminder.enabled, hour: patch.hour ?? reminder.hour };
    if (demoMode) {
      setReminder(next);
      showSuccess(next.enabled ? `Rappel la veille à ${next.hour} h (démo).` : "Rappel en pause (démo).");
      return;
    }
    setNotificationBusy(true);
    try {
      const res = await postAction({ action: "set-reminder", ...next });
      if (!res.ok) throw new Error();
      const saved = ((await res.json()) as { reminder?: NoteReminderConfig }).reminder || next;
      setReminder(saved);
      showSuccess(saved.enabled ? `Rappel la veille à ${saved.hour} h.` : "Rappel la veille en pause.");
    } catch {
      notify("Réglage du rappel non enregistré.");
    } finally {
      setNotificationBusy(false);
    }
  }

  async function sendTestReminder() {
    if (demoMode) {
      showSuccess(`Mode démo : rappel prévu la veille à ${reminder.hour} h.`);
      return;
    }
    setNotificationBusy(true);
    try {
      const res = await postAction({ action: "test-reminder" });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error || "Test non envoyé.");
      showSuccess("Notification de test envoyée.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Test non envoyé.");
    } finally {
      setNotificationBusy(false);
    }
  }

  return { notificationState, notificationBusy, reminder, enableNotifications, updateReminder, sendTestReminder };
}
