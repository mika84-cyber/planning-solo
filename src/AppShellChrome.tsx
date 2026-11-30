import { type Dispatch, lazy, type SetStateAction, Suspense, useState } from "react";
import { AdaptiveNavigation, AppHeader } from "./AppNavigation";
import { AppleInstallNotice } from "./AppleInstallNotice";
import { PAY_STATUS_OPTIONS } from "./appModel";
import { emptyCetAccount, openedCetAccount } from "./cet";
import { CetWindowReminder } from "./CetWindowReminder";
import { readColleagueBoardCache } from "./colleagueBoardCache";
import { clearColleagueGroupsCache } from "./colleagueSharingApi";
import { HomeAdminMessage } from "./HomeAdminMessage";
import { InstallAppNotice } from "./InstallAppNotice";
import type { HelpChoice, ProfileGroup } from "./HelpSheet";
import { type HelpTarget, requestHelpTarget, useSectionRequest } from "./helpTargets";
import { usableWorkSchedule, workQuotaLabel } from "./overtime";
import { computePayAllowances } from "./payAllowances";
import { dateKey, localDate, SCHOOL_ZONE_OPTIONS } from "./planningLogic";
import { scrollWhenReady } from "./scrollWhenReady";
import { currentResolvedTheme, setThemePreference } from "./theme";
import type { useAppShellUiState } from "./useAppShellUiState";
import type { useAuthenticationActions } from "./useAuthenticationActions";
import type { useProfileAdjustmentActions } from "./useProfileAdjustmentActions";
import type { useCalendarDataState } from "./useCalendarDataState";
import type { useFeedbackMessaging } from "./useFeedbackMessaging";
import type { useInstallPrompt } from "./useInstallPrompt";
import type { usePayProfileValues } from "./usePayProfileValues";
import type { usePayUiState } from "./usePayUiState";
import type { useSectionNavigation } from "./useSectionNavigation";
import type { useShellEffects } from "./useShellEffects";
import type { useToast } from "./useToast";

const deferred = () => import("./deferredScreens");
const HelpSheet = lazy(() => deferred().then(({ HelpSheet: Component }) => ({ default: Component })));
// Les annonces d'exposition lisent le programme du Grand Palais : chargées à
// part, pour ne pas l'ajouter au démarrage.
const ExpoHomeNotices = lazy(() => import("./ExpoHomeNotices"));
const ProfileSheet = lazy(() => deferred().then(({ ProfileSheet: Component }) => ({ default: Component })));
const AdminToolsPanel = lazy(() => import('./AdminToolsPanel').then(module => ({ default: module.AdminToolsPanel })));

type Props = {
  now: Date;
  group: number;
  demoMode: boolean;
  userEmail: string;
  isProgramAdmin: boolean;
  /** Administrateur réellement connecté, aperçu invité compris. */
  actualProgramAdmin: boolean;
  /** Tant que le rôle n'est pas connu, rien de réservé aux invités ne s'affiche. */
  programAdminKnown: boolean;
  admin: {
    guestPreview: boolean;
    setGuestPreview: Dispatch<SetStateAction<boolean>>;
    adminToolsOpen: boolean;
    setAdminToolsOpen: Dispatch<SetStateAction<boolean>>;
    setAdminRevision: Dispatch<SetStateAction<number>>;
  };
  installation: ReturnType<typeof useInstallPrompt> & { enabled: boolean };
  shell: Pick<
    ReturnType<typeof useAppShellUiState>,
    | "homeSection" | "setHomeSection" | "accountMenuOpen" | "setAccountMenuOpen"
    | "checkingAppUpdate" | "appUpdateAvailable" | "appUpdatePromptOpen" | "accountMenuRef" | "accountButtonRef"
    | "setDataManagementOpen" | "setFeedbackOpen" | "setGroupChooserOpen" | "showSchoolVacations" | "schoolZone"
    | "approvedGrandPalaisUpdates"
  >;
  pay: Pick<
    ReturnType<typeof usePayUiState>,
    "payScreen" | "setPayScreen" | "setPayView" | "setPayVerificationRequested" | "setPayProfileOpen" | "setPayAdvancedOpen" | "setPayProfileFocusRequested"
  >;
  calendar: Pick<ReturnType<typeof useCalendarDataState>, "entries" | "periods" | "formProfile" | "recoveryUses" | "calendarSettled">;
  /** Ce que le rappel des fériés recalcule pour une année : salaire de base
   *  et reports de dimanches. */
  allowanceValues: Pick<
    ReturnType<typeof usePayProfileValues>,
    "baseSalary" | "sundayCarryover" | "sundayCarryoverYear" | "sundayCarryoverMonth" | "sundayCarryoverFromYear" | "sundayCarryoverFromMonth"
  >;
  feedbackMessaging: Pick<ReturnType<typeof useFeedbackMessaging>, "unreadCount">;
  notify: ReturnType<typeof useToast>["notify"];
  showSuccess: ReturnType<typeof useToast>["confirm"];
  /** Ce que la fenêtre d'aide ouvre hors des pages : les plannings PDF de
   *  l'accueil et le formulaire de demande vierge. */
  help: { openPlanningPdf: () => void; openBlankForm: () => void; requestLeave: () => void; openExchange: () => void };
  actions: Pick<ReturnType<typeof useSectionNavigation>, "navigateFromShell">
    & Pick<ReturnType<typeof useShellEffects>, "checkForAppUpdate">
    & Pick<ReturnType<typeof useAuthenticationActions>, "disconnect">
    & Pick<ReturnType<typeof useProfileAdjustmentActions>, "saveCetAccount" | "saveExpoNoticesSeen">;
  /** Vrai tant que la carte « Mise en route » reste ouverte sur l'accueil. */
  setupOpen?: boolean;
};

/**
 * La coque de l'application : en-tête et menu du compte, navigation,
 * propositions d'installation, aperçu invité et outils de
 * l'administrateur, rappels des jours fériés et du CET. Les états et les actions restent
 * dans App.tsx ; ce composant les relie aux éléments communs à tous les écrans.
 */
export function AppShellChrome({
  now, group, demoMode, userEmail, isProgramAdmin, actualProgramAdmin, programAdminKnown,
  admin, installation, shell, pay, calendar, allowanceValues, feedbackMessaging, notify, showSuccess, help, actions, setupOpen = false,
}: Props) {
  const { guestPreview, setGuestPreview, adminToolsOpen, setAdminToolsOpen, setAdminRevision } = admin;
  const { enabled: installationEnabled, installPrompt, installApp } = installation;
  const {
    homeSection, setHomeSection, accountMenuOpen, setAccountMenuOpen,
    checkingAppUpdate, appUpdateAvailable, appUpdatePromptOpen, accountMenuRef, accountButtonRef,
    setDataManagementOpen, setFeedbackOpen, setGroupChooserOpen, showSchoolVacations, schoolZone,
    approvedGrandPalaisUpdates,
  } = shell;
  const { payScreen, setPayScreen, setPayView } = pay;
  const { entries, periods, formProfile, recoveryUses, calendarSettled } = calendar;
  const {
    baseSalary, sundayCarryover, sundayCarryoverYear, sundayCarryoverMonth, sundayCarryoverFromYear, sundayCarryoverFromMonth,
  } = allowanceValues;
  const { navigateFromShell, checkForAppUpdate, disconnect } = actions;
  const [helpOpen, setHelpOpen] = useState(false);
  // Un écran renvoie vers un autre : Titres repas de Ma paie vers Docs, et retour.
  useSectionRequest((section) => {
    navigateFromShell(section === "meal" ? "pay" : section);
    if (section === "meal") setPayScreen("meal");
    window.scrollTo({ top: 0, behavior: "auto" });
  });
  // « Mon profil » : la fiche des réglages, ouverte depuis le menu du compte.
  const [profileOpen, setProfileOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const statusLabel = PAY_STATUS_OPTIONS.find((option) => option.value === formProfile?.status)?.label;
  const zoneLabel = SCHOOL_ZONE_OPTIONS.find((option) => option.value === schoolZone)?.label ?? "";
  /** Chaque réglage avec sa valeur ; une ligne referme la fiche et ouvre le
   *  réglage là où il existe déjà. */
  const profileColumns = (): ProfileGroup[][] => {
    const close = (open: () => void) => () => { setProfileOpen(false); open(); };
    const openPayProfile = close(() => {
      navigateFromShell("pay");
      setPayScreen("overview");
      pay.setPayProfileOpen(true);
      pay.setPayAdvancedOpen(false);
      pay.setPayProfileFocusRequested(true);
    });
    const schedule = usableWorkSchedule(formProfile?.workSchedule);
    const hour = (value: string) => value.replace(":", " h ");
    const self = demoMode ? null : readColleagueBoardCache(userEmail)?.directory.self;
    return [
      [
        { key: "docs", title: "Mon travail", rows: [
          { icon: "team", title: "Groupe de planning", value: `Groupe ${group}`, onOpen: close(() => setGroupChooserOpen(true)) },
          {
            icon: "form", title: "Statut et quotité", onOpen: openPayProfile,
            value: [statusLabel, workQuotaLabel(formProfile?.workQuota)].filter(Boolean).join(" · ") || "À renseigner",
          },
          { icon: "clock", title: "Horaires habituels", value: schedule ? `${hour(schedule.start)} – ${hour(schedule.end)}` : "À renseigner", onOpen: openPayProfile },
        ] },
        { key: "expo", title: "Mon planning", rows: [
          {
            icon: "leave", title: "Vacances scolaires", value: `${zoneLabel} · ${showSchoolVacations ? "affichées dans le planning" : "masquées"}`,
            onOpen: close(() => { navigateFromShell("home"); scrollWhenReady("school-vacation-settings"); }),
          },
        ] },
      ],
      [
        { key: "pay", title: "Mes collègues", rows: [
          {
            icon: "share", title: "Nom dans l’annuaire",
            value: self?.displayName ? `${self.displayName} · ${self.visible ? "visible" : "masqué"}` : "Visible ou masqué, à régler dans Collègues",
            onOpen: close(() => { navigateFromShell("colleagues"); requestHelpTarget("colleague-settings"); }),
          },
        ] },
        { key: "declare", title: "Application", rows: [
          // Le mode sombre bascule sur place : la fiche reste ouverte.
          { icon: "sun", title: "Mode sombre", value: dark ? "Activé" : "Désactivé", onOpen: () => { setThemePreference(dark ? "light" : "dark"); setDark(!dark); } },
          { icon: "download", title: "Mes données", value: "Sauvegarder, reprendre, effacer", onOpen: close(() => setDataManagementOpen(true)) },
        ] },
      ],
    ];
  };
  // Chaque question de la fenêtre d'aide : la page, puis l'onglet ou la
  // sous-page que l'écran visé ouvre de lui-même (helpTargets).
  const chooseHelp = (choice: HelpChoice) => {
    setHelpOpen(false);
    const open = (section: Parameters<typeof navigateFromShell>[0], target?: HelpTarget) => {
      navigateFromShell(section);
      window.scrollTo({ top: 0, behavior: "auto" });
      if (target) requestHelpTarget(target);
    };
    const openPay = (screen: "allowances" | "payslip" | "meal" | "overview") => {
      open("pay");
      setPayScreen(screen);
    };
    switch (choice) {
      case "phone": return open("pdf", "contacts");
      case "radio": return open("pdf", "radio-codes");
      case "form": return open("pdf", "forms");
      case "work-accident": return open("pdf", "work-accident");
      case "expo-dates": return open("program", "program-space");
      case "expo-folder": return open("pdf", "expo-folder");
      case "interexpo": return open("program", "program-interexpo");
      case "allowances": return openPay("allowances");
      case "pay-detail": return openPay("payslip");
      case "meal-vouchers": return openPay("meal");
      case "payslip-check":
        openPay("overview");
        pay.setPayVerificationRequested(true);
        return;
      case "overtime-mecenat": return open("leave", "overtime-mecenat");
      case "cet": return open("leave", "cet");
      case "planning-pdf":
        open("home");
        help.openPlanningPdf();
        return;
      case "request-form": return help.openBlankForm();
      case "share-planning": return open("colleagues", "colleague-share");
      case "colleague-groups": return open("colleagues", "colleague-groups");
      case "request-leave":
        open("home");
        help.requestLeave();
        return;
      case "exchange":
        open("home");
        help.openExchange();
        return;
      default: {
        // Une question ajoutée à la fenêtre d'aide sans chemin ici ne compile pas.
        const unhandled: never = choice;
        return unhandled;
      }
    }
  };
  // Rappel du CET : Congés › Mon CET, avec ou sans le formulaire
  // d'alimentation. En démo, « ?date-cet=2026-12-26 » le montre à une autre
  // date que celle du jour.
  const openCet = (target: HelpTarget) => {
    navigateFromShell("leave");
    window.scrollTo({ top: 0, behavior: "auto" });
    requestHelpTarget(target);
  };
  const demoCetDay = demoMode && typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("date-cet") : null;
  const cetReminderDay = demoCetDay && /^\d{4}-\d{2}-\d{2}$/.test(demoCetDay) ? demoCetDay : dateKey(now);
  // Les annonces d'exposition, dans une fenêtre à l'ouverture de l'accueil.
  // En démo, « ?date-expo=2026-12-01 » montre celles d'un autre jour. Sur le
  // serveur des parcours e2e, la fenêtre ne s'ouvre que si le parcours la
  // demande (ce réglage, ou « planning:e2e-expo-notices ») : elle couvrirait
  // sinon l'accueil de tous les parcours, et seulement certains jours.
  const demoExpoDay = demoMode && typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("date-expo") : null;
  const expoNoticeDay = demoExpoDay && /^\d{4}-\d{2}-\d{2}$/.test(demoExpoDay) ? demoExpoDay : dateKey(now);
  const expoNoticesMuted = import.meta.env.VITE_E2E_DEMO === "true" && !demoExpoDay
    && localStorage.getItem("planning:e2e-expo-notices") !== "1";
  // La fenêtre attend ce que le serveur sait : les annonces déjà lues depuis
  // un autre appareil (`calendarSettled`) et le programme validé dans la
  // veille (`programAdminKnown` : sa lecture a abouti ou échoué). Ouverte sur
  // la copie gardée, elle se refermait seule une seconde plus tard.
  const expoNoticesReady = calendarSettled && programAdminKnown && !expoNoticesMuted;
  return (
    <>
      <AppHeader
        onOpenAdminTools={isProgramAdmin ? () => { setAccountMenuOpen(false); setAdminToolsOpen(true); } : undefined}
        homeSection={homeSection}
        payScreen={payScreen}
        userEmail={userEmail}
        fullName={formProfile?.fullName || ""}
        accountMenuOpen={accountMenuOpen}
        checkingAppUpdate={checkingAppUpdate}
        appUpdateAvailable={appUpdateAvailable}
        updateCallVisible={appUpdateAvailable && !appUpdatePromptOpen}
        demoMode={demoMode}
        unreadFeedbackCount={isProgramAdmin ? feedbackMessaging.unreadCount : 0}
        notify={notify}
        showSuccess={showSuccess}
        accountMenuRef={accountMenuRef}
        accountButtonRef={accountButtonRef}
        onToggleAccount={() => setAccountMenuOpen((current) => !current)}
        onDisconnect={() => {
          setAccountMenuOpen(false);
          void disconnect();
        }}
        onCheckForUpdate={() => void checkForAppUpdate()}
        onOpenDataManagement={() => {
          setAccountMenuOpen(false);
          setDataManagementOpen(true);
        }}
        install={demoMode || installPrompt ? {
          available: Boolean(installationEnabled && installPrompt),
          onInstall: () => {
            setAccountMenuOpen(false);
            void installApp();
          },
        } : undefined}
        onOpenFeedback={isProgramAdmin ? () => {
          setAccountMenuOpen(false);
          setFeedbackOpen(true);
        } : undefined}
        onOpenHelp={() => {
          setAccountMenuOpen(false);
          setHelpOpen(true);
        }}
        profile={{
          summary: [`Groupe ${group}`, statusLabel, zoneLabel].filter(Boolean).join(" · "),
          onOpen: () => {
            setAccountMenuOpen(false);
            setDark(currentResolvedTheme() === "dark");
            setProfileOpen(true);
          },
        }}
      />
      {profileOpen ? (
        <Suspense fallback={null}>
          <ProfileSheet section={homeSection} columns={profileColumns()} onClose={() => setProfileOpen(false)} />
        </Suspense>
      ) : null}
      {helpOpen ? (
        <Suspense fallback={null}>
          <HelpSheet today={dateKey(now)} section={homeSection} onChoose={chooseHelp} onClose={() => setHelpOpen(false)} />
        </Suspense>
      ) : null}
      <AdaptiveNavigation
        homeSection={homeSection}
        onNavigate={(section) => navigateFromShell(section)}
      />
      {/* Placé après la navigation : la marche à suivre s'affiche quelle que
          soit la rubrique ouverte au lancement. */}
      <AppleInstallNotice enabled={installationEnabled} />
      {/* Les invités dont le navigateur sait installer l'application, et qui
          ne l'ont pas encore fait, se la voient proposer d'un geste. */}
      <InstallAppNotice
        available={Boolean(installationEnabled && installPrompt && programAdminKnown && !isProgramAdmin)}
        onInstall={() => void installApp()}
      />
      {actualProgramAdmin && guestPreview && <div className="admin-preview-banner" role="status">Aperçu invité · Vos données<button type="button" onClick={() => setGuestPreview(false)}>Quitter l’aperçu</button></div>}
      {isProgramAdmin && adminToolsOpen && <Suspense fallback={<p role="status">Ouverture des outils…</p>}><AdminToolsPanel demoMode={demoMode} onClose={() => setAdminToolsOpen(false)} onPreview={() => { setAdminToolsOpen(false); setGuestPreview(true); }} onChanged={() => { clearColleagueGroupsCache(); setAdminRevision(value => value + 1); }} /></Suspense>}
      {homeSection === 'home' && <HomeAdminMessage
        demoMode={demoMode}
        hideHolidayReminder={isProgramAdmin}
        holidayChoicesPending={(year) => {
          // Les fériés de l'année du rappel encore sans prime ni récup choisie.
          const yearAllowances = computePayAllowances({
            year, today: now, entries, periods, group, baseSalary,
            manualAdjustments: formProfile?.manualAdjustments,
            sundayCarryover, sundayCarryoverYear, sundayCarryoverMonth,
            sundayCarryoverFromYear, sundayCarryoverFromMonth, recoveryUses,
          });
          return { worked: yearAllowances.holidayPending, compensated: yearAllowances.compensated.filter((item) => !item.choice).length };
        }}
        onOpenHolidayChoices={(year) => {
          setHomeSection("pay");
          setPayView(localDate(year, 0, 1));
          setPayScreen("allowances");
          scrollWhenReady("holiday-choices");
        }}
      />}
      {/* Après la fenêtre de mise à jour, jamais par-dessus. */}
      {homeSection === "home" && !appUpdatePromptOpen && expoNoticesReady && <Suspense fallback={null}><ExpoHomeNotices
        todayKey={expoNoticeDay}
        storageKey={`planning:expo-notices-seen-v1:${demoMode ? "demo" : userEmail.trim().toLowerCase()}`}
        approved={approvedGrandPalaisUpdates}
        accountSeen={!demoMode && formProfile ? formProfile.expoNoticesSeen ?? [] : undefined}
        onSeen={actions.saveExpoNoticesSeen}
      /></Suspense>}
      {homeSection === "home" && <CetWindowReminder
        todayKey={cetReminderDay}
        account={formProfile?.cetAccount}
        periods={periods}
        group={group}
        manualAdjustments={formProfile?.manualAdjustments}
        defer={setupOpen}
        onPrepare={() => openCet("cet-funding")}
        onOpenCet={() => openCet("cet")}
        onRequestOpening={() => openCet("cet-opening")}
        onRequestLeave={() => help.requestLeave()}
        onSaveBalance={(initialBalance, legacyCap70) => actions.saveCetAccount(openedCetAccount({ ...emptyCetAccount(), initialBalance, legacyCap70 }))}
        onNoCet={() => void actions.saveCetAccount({ ...emptyCetAccount(), enabled: false }).then((saved) => {
          if (saved) showSuccess(`C’est noté : ce rappel reviendra le 15 novembre ${Number(cetReminderDay.slice(0, 4)) + 1}. Pour ouvrir un CET : Congés › Mon CET.`);
        })}
      />}
    </>
  );
}
