import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useNotifications } from "./useNotifications";

type NoteReminderButtonProps = {
  demoMode: boolean;
  notify: (text: string) => void;
  showSuccess?: (text: string) => void;
  menuSlot?: HTMLElement | null;
};

export default function NoteReminderButton({ demoMode, notify, showSuccess, menuSlot }: NoteReminderButtonProps) {
  const { notificationState, notificationBusy, reminder, enableNotifications, updateReminder, sendTestReminder } =
    useNotifications("ready", demoMode, notify, showSuccess);
  const started = useRef(false);

  useEffect(() => {
    if (demoMode || notificationState !== "off" || notificationBusy || started.current) return;
    const activate = () => {
      if (started.current) return;
      started.current = true;
      void enableNotifications({ silent: true });
    };
    if (Notification.permission === "granted") {
      activate();
      return;
    }
    window.addEventListener("pointerdown", activate, { once: true, capture: true });
    window.addEventListener("keydown", activate, { once: true, capture: true });
    return () => {
      window.removeEventListener("pointerdown", activate, { capture: true });
      window.removeEventListener("keydown", activate, { capture: true });
    };
  }, [demoMode, enableNotifications, notificationBusy, notificationState]);

  if (!menuSlot || notificationState === "unsupported") return null;

  const active = notificationState === "on" && reminder.enabled;
  const sub = notificationState === "blocked"
    ? "Bloqué dans le navigateur"
    : notificationState === "off"
      ? "Toucher pour activer"
      : reminder.enabled
        ? `La veille à ${reminder.hour} h`
        : "En pause";

  return createPortal(
    <>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={active}
        className={`account-menu-theme${active ? " active" : ""}`}
        disabled={notificationBusy}
        onClick={() => {
          if (notificationState === "blocked") notify("Autorisez les notifications dans le navigateur.");
          else if (notificationState === "off") void enableNotifications();
          else void updateReminder({ enabled: !reminder.enabled });
        }}
      >
        <span className="account-menu-theme-copy">
          <strong>Rappel veille de note</strong>
          <small>{sub}</small>
        </span>
        <span className="account-menu-switch" aria-hidden="true"><i /></span>
      </button>
      {active ? (
        <div className="ar-bar" role="group" aria-label="Heure et essai du rappel">
          <div className="ar-step">
            <span>Heure</span>
            <button type="button" role="menuitem" aria-label="Heure précédente" disabled={notificationBusy || reminder.hour <= 7} onClick={() => void updateReminder({ hour: reminder.hour - 1 })}>−</button>
            <b>{reminder.hour} h</b>
            <button type="button" role="menuitem" aria-label="Heure suivante" disabled={notificationBusy || reminder.hour >= 22} onClick={() => void updateReminder({ hour: reminder.hour + 1 })}>+</button>
          </div>
          <button type="button" role="menuitem" disabled={notificationBusy} onClick={() => void sendTestReminder()}>Tester</button>
        </div>
      ) : null}
    </>,
    menuSlot,
  );
}
