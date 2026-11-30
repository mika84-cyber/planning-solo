import { createElement, lazy, type ComponentType } from "react";
import type { PayslipCheckSectionProps } from "./PayslipCheckSection";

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
// elle, hors du démarrage, et son champ fichier est déjà monté dès que la page
// s'affiche (évite qu'un clic immédiat sur « Ajouter mon bulletin » le manque).
let LoadedPayslipCheckSection: ComponentType<PayslipCheckSectionProps> | null = null;
const payslipCheckModule = () =>
  import("./PayslipCheckSection").then((module) => {
    LoadedPayslipCheckSection = module.PayslipCheckSection;
    return module;
  });
export const PayPage = lazy(async () => {
  const page = deferredScreens().then(({ PayPage: Component }) => ({ default: Component }));
  await payslipCheckModule().catch(() => {});
  return page;
});
const LazyPayslipCheckSection = lazy(() =>
  payslipCheckModule().then(({ PayslipCheckSection: Component }) => ({ default: Component })),
);
export function PayslipCheckSection(props: PayslipCheckSectionProps) {
  return LoadedPayslipCheckSection
    ? createElement(LoadedPayslipCheckSection, props)
    : createElement(LazyPayslipCheckSection, props);
}
export const PdfDownloadPage = lazy(() =>
  deferredScreens().then(({ PdfDownloadPage: Component }) => ({ default: Component })),
);
export const UsefulContactsSection = lazy(() =>
  import("./UsefulContactsSection").then(({ UsefulContactsSection: Component }) => ({ default: Component })),
);
export const UsefulFormsSection = lazy(() =>
  import("./UsefulFormsSection").then(({ UsefulFormsSection: Component }) => ({ default: Component })),
);
