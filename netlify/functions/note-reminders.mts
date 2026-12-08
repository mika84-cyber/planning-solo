import { getStore } from "@netlify/blobs";
import { runNoteEveReminders } from "../lib/noteReminders.mts";
import {
  readAgnesSharedCalendar,
  sendSharedPlanningNotification,
} from "../lib/sharedCalendarBridge.mts";

/** Rappel quotidien la veille d'une note (heure réglable dans le menu du compte,
 *  20 h à Paris par défaut). Tourne chaque heure pile et n'envoie qu'à l'heure
 *  choisie, au plus une fois pour la date du lendemain. */
export default async function noteReminders() {
  const store = getStore({ name: "planning-solo", consistency: "strong" });
  const result = await runNoteEveReminders({
    store,
    readAgnes: readAgnesSharedCalendar,
    sendNotification: sendSharedPlanningNotification,
  });
  return new Response(JSON.stringify({ ok: true, ...result }), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export const config = { schedule: "0 * * * *" };
