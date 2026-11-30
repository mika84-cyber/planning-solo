import { lazy } from "react";

// Les écrans secondaires préparés au repos partagent un morceau commun
// (src/deferredScreens.ts) pour mieux se compresser ensemble sans peser sur le
// démarrage.
const deferredScreens = () => import("./deferredScreens");
export const CetSection = lazy(() =>
  deferredScreens().then(({ CetSection: Component }) => ({ default: Component })),
);
export const ColleaguePlanningPage = lazy(() =>
  import("./ColleaguePlanningPage").then(({ ColleaguePlanningPage: Component }) => ({ default: Component })),
);
export const ColleagueRequestNotice = lazy(() =>
  import("./ColleagueRequestNotice").then(({ ColleagueRequestNotice: Component }) => ({ default: Component })),
);
export const GrandPalaisProgramSection = lazy(() =>
  import("./GrandPalaisProgramSection").then(({ GrandPalaisProgramSection: Component }) => ({ default: Component })),
);
export const FeedbackMessenger = lazy(() =>
  import("./FeedbackMessenger").then(({ FeedbackMessenger: Component }) => ({ default: Component })),
);
export const FeedbackResolutionAlert = lazy(() =>
  import("./FeedbackMessenger").then(({ FeedbackResolutionAlert: Component }) => ({ default: Component })),
);
export const DocumentAnnouncementNotice = lazy(() =>
  import("./DocumentAnnouncementNotice").then(({ DocumentAnnouncementNotice: Component }) => ({ default: Component })),
);
export const AnnualPdfActions = lazy(() =>
  deferredScreens().then(({ AnnualPdfActions: Component }) => ({ default: Component })),
);
export const LeaveBalancesSection = lazy(() =>
  deferredScreens().then(({ LeaveBalancesSection: Component }) => ({ default: Component })),
);
export const LeaveManagementPage = lazy(() =>
  deferredScreens().then(({ LeaveManagementPage: Component }) => ({ default: Component })),
);
export const LongAbsenceNotice = lazy(() =>
  deferredScreens().then(({ LongAbsenceNotice: Component }) => ({ default: Component })),
);
export const PayAllowancesSection = lazy(() =>
  deferredScreens().then(({ PayAllowancesSection: Component }) => ({ default: Component })),
);
export const PayEstimateDetails = lazy(() =>
  deferredScreens().then(({ PayEstimateDetails: Component }) => ({ default: Component })),
);
// Le contrôle du bulletin ne s'affiche que dans Ma paie : il se charge avec
// elle, hors du démarrage, et il est prêt dès que la page s'ouvre.
const payslipCheckModule = () => import("./PayslipCheckSection");
export const PayPage = lazy(() => {
  // Le contrôle du bulletin est préchargé avec la page, mais ne la retarde
  // pas : il a sa propre attente, à l'endroit où il s'affiche.
  void payslipCheckModule();
  return deferredScreens().then(({ PayPage: Component }) => ({ default: Component }));
});
export const PayslipCheckSection = lazy(() =>
  payslipCheckModule().then(({ PayslipCheckSection: Component }) => ({ default: Component })),
);
export const PdfDownloadPage = lazy(() =>
  deferredScreens().then(({ PdfDownloadPage: Component }) => ({ default: Component })),
);
export const UsefulContactsSection = lazy(() =>
  import("./UsefulContactsSection").then(({ UsefulContactsSection: Component }) => ({ default: Component })),
);
export const UsefulFormsSection = lazy(() =>
  import("./UsefulFormsSection").then(({ UsefulFormsSection: Component }) => ({ default: Component })),
);
