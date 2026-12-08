import { getStore } from "@netlify/blobs";
import { currentUser } from "../lib/identityUser.mts";
import { isTrustedMutation } from "../lib/requestSecurity.mts";
import {
  forwardNotificationRequest,
  isMikaSharingAccount,
  sendSharedPlanningNotification,
} from "../lib/sharedCalendarBridge.mts";
import { json } from "../lib/calendarShared.mts";
import {
  publicNoteReminderSettings,
  readNoteReminderSettings,
  rememberMikaReminderUser,
  saveNoteReminderSettings,
  validReminderHour,
} from "../lib/noteReminders.mts";

function reminderStore() {
  return getStore({ name: "planning-solo", consistency: "strong" });
}

export default async function notifications(request: Request) {
  if (!isTrustedMutation(request))
    return json({ error: "Origine de la requête non autorisée" }, 403);
  const user = await currentUser();
  if (!user?.email) return json({ error: "Connexion requise" }, 401);
  if (!(await isMikaSharingAccount(user.email)))
    return json({ error: "Compte non autorisé" }, 403);
  if (request.method !== "GET" && request.method !== "POST")
    return json({ error: "Méthode non autorisée" }, 405);

  if (request.method === "GET") {
    const response = await forwardNotificationRequest("GET", undefined);
    if (!response) return json({ error: "Notifications indisponibles" }, 503);
    if (!response.ok) return response;
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload) return json({ error: "Notifications indisponibles" }, 503);
    let reminder = { enabled: true, hour: 20 };
    try {
      const saved = await rememberMikaReminderUser(reminderStore(), user.id || "");
      reminder = publicNoteReminderSettings(saved);
    } catch {
      // Hors environnement Blobs, on renvoie les valeurs par défaut.
    }
    return json({ ...payload, reminder });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json({ error: "Requête invalide" }, 400);

  if (body.action === "set-reminder") {
    if (body.hour !== undefined && !validReminderHour(body.hour)) {
      return json({ error: "Heure de rappel invalide (entre 7 h et 22 h)." }, 400);
    }
    const saved = await saveNoteReminderSettings(reminderStore(), {
      ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
      ...(validReminderHour(body.hour) ? { hour: body.hour } : {}),
      ...(user.id ? { userId: user.id } : {}),
    });
    return json({ ok: true, reminder: publicNoteReminderSettings(saved) });
  }

  if (body.action === "test-reminder") {
    const settings = await readNoteReminderSettings(reminderStore()).catch(() => ({
      enabled: true,
      hour: 20,
    }));
    const sent = await sendSharedPlanningNotification({
      title: "Rappel Planning Solo — test",
      body: settings.enabled
        ? `Vos rappels de veille de note fonctionnent (prévus à ${settings.hour} h).`
        : "Vos notifications push fonctionnent bien (le rappel de veille est actuellement en pause).",
      url: "https://planning-solo.netlify.app/",
      tag: "planning-note-reminder-test",
      recipients: ["mika"],
    });
    return sent
      ? json({ ok: true })
      : json({ error: "Notification de test non envoyée : vérifiez que l’appareil est bien abonné." }, 503);
  }

  if (user.id) {
    await rememberMikaReminderUser(reminderStore(), user.id).catch(() => null);
  }
  const response = await forwardNotificationRequest("POST", body);
  return response || json({ error: "Notifications indisponibles" }, 503);
}

export const config = { path: "/api/notifications" };
