import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  addDays,
  coWorkingGroupsForDate,
  nextWorkDayLabel,
  dateKey,
  getDayInfo,
  localDate,
  longDate,
  monthDays,
  nextAttendanceDay,
} from "../src/planningLogic";
import { workedDayCount } from "../src/appModel";
import { GRAND_PALAIS_EXCEPTIONAL_CLOSURES } from "../src/grandPalaisClosures";

/** Un jour travaillé ordinaire du groupe : ni férié, ni fermeture
 *  exceptionnelle. Les scénarios qui partent d'aujourd'hui ne dépendent
 *  ainsi pas de la date où ils tournent. */
const CLOSED_DATES = new Set(GRAND_PALAIS_EXCEPTIONAL_CLOSURES.map((closure) => closure.date));
function isPlainWorkDay(date: Date, group: number) {
  const info = getDayInfo(date, group);
  return info.kind === "work" && !info.holiday && !CLOSED_DATES.has(dateKey(date));
}

/* Les horaires des deux journées d'un échange : ils remplissent la demande. */
async function setExchangeHours(dialog: Locator) {
  for (const name of ["Horaires de la journée de votre cycle", "Horaires de la journée de son cycle"]) {
    const hours = dialog.getByRole("group", { name });
    await hours.getByLabel("De — heures").selectOption("10");
    await hours.getByLabel("À — heures").selectOption("18");
  }
}

/* Les plannings PDF s'ouvrent depuis le calendrier de l'accueil. */
async function openPlanningPdf(page: Page) {
  await goToSection(page, "home");
  await page.locator(".planning-export-pdf").click();
  await expect(page.getByRole("dialog", { name: "Plannings PDF" })).toBeVisible();
}
async function closePlanningPdf(page: Page) {
  await page.getByRole("dialog", { name: "Plannings PDF" }).getByRole("button", { name: "Fermer" }).click();
}

/** Date de référence des scénarios écrits sur le mois d'octobre 2026 de la
 *  démo : le 1er du mois travaillé, une formation dans le mois, des dimanches
 *  payés sur la paie du mois, des journées déjà passées. Certains mois n'ont
 *  rien de cela (novembre 2026 : la Toussaint le 1er, la formation du groupe 2
 *  absorbée par l'Armistice) ; ces scénarios fixent donc leur horloge. */
const OCTOBER_REFERENCE = new Date("2026-10-30T12:00:00");

async function prepareDemo(page: Page, withCurrentLeave = false) {
  await page.addInitScript((seedLeave) => {
    localStorage.setItem("planning:e2e-demo-enabled", "1");
    localStorage.setItem("planning:guide-seen-v1:demo", "1");
    if (!seedLeave) return;
    const now = new Date();
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: "e2e-current-leave",
        requestKind: "leave",
        group: 2,
        periods: [{ from: date, to: date, type: "annual" }],
        timed: [],
      }),
    );
  }, withCurrentLeave);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  // La police d'affichage est auto-hébergée et déclarée « swap » : le texte
  // s'affiche d'abord dans une police de secours, puis change de largeur
  // quand Fraunces arrive. Les lignes se replient alors, puis se déplient.
  // Mesurer une position avant ce basculement, c'est lire une mise en page
  // qui n'existera plus une fraction de seconde après.
  await page.evaluate(() => document.fonts.ready);
}

/** Le nombre de jours travaillés du mois, lu à même la page : le compte
 *  est posé sous le mois, sans rien à déplier. */
/** Largeur du repère terracotta des grands blocs : 5 px, affiné à 3 px sur
 *  téléphone où les cartes occupent toute la largeur de l'écran. */
/** Épaisseur du contour des chapitres. Le liseré terracotta a disparu : un
 *  chapitre se repère à son en-tête teinté, son cadre garde un filet fin. */
function accentSpine(_page: Page) {
  return "1px";
}

const CHAPTER_TINT = "rgb(248, 235, 224)";
// Les projets qui émulent un téléphone : Pixel 7 sous Chromium, iPhone 14 sous WebKit.
const PHONE_PROJECTS = new Set(["mobile", "iphone"]);

/** Répond à la question posée dans l'application (la fenêtre de confirmation
 *  qui a remplacé la boîte du navigateur) : le second bouton accepte. */
async function answerConfirm(page: Page, accept = true, expectedText?: string | RegExp) {
  const modal = page.locator(".confirm-modal");
  await expect(modal).toBeVisible();
  if (expectedText) await expect(modal).toContainText(expectedText);
  await modal.locator(".modal-actions button").nth(accept ? 1 : 0).click();
  await expect(modal).toHaveCount(0);
}

/** Une photo jugée peu nette s'analyse quand même ; sinon on attend `next`. */
async function analyseAnyway(page: Page, next: Locator) {
  // Plus aucun avertissement ne s'interpose avant la lecture d'une photo.
  await expect(next).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("alertdialog", { name: "La lecture risque d’être moins fiable" })).toHaveCount(0);
}

async function workedDaysOnHome(page: Page) {
  const resume = await page.locator(".worked-days-month b").first().innerText();
  return Number(resume.match(/[\d,.]+/)![0].replace(",", "."));
}

/** Ouvre la fenêtre d'une rubrique de Congés (heures, mécénats, Mon CET), si
 *  elle ne l'est pas déjà. */
async function openLeaveTool(page: Page, label: string) {
  const toolWindow = page.locator(".leave-tool-window");
  if (await toolWindow.count()) return;
  await page.locator(".leave-tool-tile").filter({ hasText: label.startsWith("Heures") ? "Heures supp" : label }).click();
  await expect(toolWindow).toBeVisible();
}

/** Referme la fenêtre de rubrique par « Retour », jusqu'au menu des tuiles. */
async function closeLeaveTool(page: Page) {
  const toolWindow = page.locator(".leave-tool-window");
  await toolWindow.locator(".leave-tool-back").click();
  await expect(toolWindow).toHaveCount(0);
}

async function setClockTime(scope: Locator, label: string, value: string) {
  const [hour, minute] = value.split(":").map(Number);
  await scope.getByLabel(`${label} — heures`).selectOption(String(hour));
  await scope.getByLabel(`${label} — minutes`).selectOption(String(minute));
}

test('remplacer un document et restaurer sa version sur Z Fold ouvert', async ({ page }) => {
  await prepareDemo(page);
  await openUsefulResource(page, 'Formulaires');
  await page.getByRole('button', { name: /Formulaire SAP/ }).click();
  const row = page.locator('.useful-form-download-card').filter({ hasText: 'Demande de congés' });
  const original = await row.locator('a').getAttribute('href');
  await row.getByRole('button', { name: 'Modifier Demande de congés', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifier le document' });
  await dialog.getByLabel('Nouveau fichier PDF').setInputFiles({ name: 'consignes-actualisees.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nNouvelle version test') });
  await dialog.getByRole('button', { name: 'Remplacer le fichier', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Document remplacé');
  await expect(row.locator('strong')).toHaveText('Demande de congés');
  const href = await row.locator('a').getAttribute('href');
  expect(await page.evaluate(async link => (await fetch(link!)).text(), href)).toContain('Nouvelle version test');
  await dialog.locator('summary').filter({ hasText: 'Versions précédentes' }).click();
  await dialog.getByRole('button', { name: 'Restaurer cette version' }).first().click();
  await expect(dialog.getByRole('status')).toContainText('Version restaurée');
  await expect(row.locator('a')).toHaveAttribute('href', original!);
  await expect(dialog).toBeInViewport();
});

test('outils administrateur et aperçu invité sur Z Fold ouvert', async ({ page }, testInfo) => {
  await prepareDemo(page);
  await page.locator('.account-button').click();
  await page.getByRole('menuitem', { name: 'Outils administrateur' }).click();
  const panel = page.getByRole('dialog', { name: 'Outils administrateur' });
  await expect(panel).toBeVisible();
  // Tous les volets sont repliés à l'ouverture.
  await expect(panel.locator('details')).toHaveCount(6);
  await expect(panel.locator('details[open]')).toHaveCount(0);
  await panel.locator('summary').filter({ hasText: 'Message temporaire sur l’accueil' }).click();
  await panel.getByLabel('Message', { exact: true }).fill('Organisation de demain : rendez-vous à 9 heures.');
  await panel.getByLabel('Afficher jusqu’au').fill('2030-01-01T12:00');
  await panel.getByRole('button', { name: 'Enregistrer le message' }).click();
  await expect(panel.getByRole('status')).toContainText('simulée');
  await panel.locator('summary').filter({ hasText: 'Composition des groupes' }).click();
  // Plus de liste « Choisir un collègue » : le nom est proposé dès les premières lettres.
  await expect(panel.getByRole('option', { name: 'Choisir un collègue' })).toHaveCount(0);
  const memberSearch = panel.getByRole('combobox', { name: 'Rechercher un collègue' });
  await memberSearch.fill('Cam');
  await panel.getByRole('option', { name: /Camille Exemple/ }).click();
  await expect(memberSearch).toHaveValue('Camille Exemple');
  await expect(panel.locator('.admin-member-selected')).toContainText('Camille Exemple · Groupe 1');
  await panel.getByLabel('Nouveau groupe').selectOption('3');
  await panel.getByRole('button', { name: 'Déplacer le collègue' }).click();
  await expect(panel.getByText('Groupe 1 : 0 · Groupe 2 : 1 · Groupe 3 : 1', { exact: true })).toBeVisible();
  // Chaque manipulation réussie s'annonce dans un bandeau visible au bas de la fenêtre.
  await expect(panel.locator('.admin-toast.is-success')).toContainText('Camille Exemple déplacé·e dans le groupe 3');
  await expect(panel.locator('.admin-toast')).toBeInViewport();
  await memberSearch.fill('ale');
  await panel.getByRole('option', { name: /Alex Exemple/ }).click();
  page.once('dialog', dialog => dialog.accept());
  await panel.getByRole('button', { name: 'Retirer des groupes' }).click();
  await expect(panel.getByText('Groupe 1 : 0 · Groupe 2 : 0 · Groupe 3 : 1', { exact: true })).toBeVisible();
  await expect(panel.locator('.admin-toast.is-success')).toContainText('Alex Exemple retiré·e des trois groupes');
  // Chaque alerte se retire manuellement depuis sa croix.
  await panel.locator('summary').filter({ hasText: 'Suivi des alertes (1)' }).click();
  await panel.getByRole('button', { name: 'Effacer l’alerte Consignes exposition' }).click();
  await expect(panel.locator('.admin-toast.is-success')).toContainText('Alerte effacée du suivi');
  await expect(panel.locator('summary').filter({ hasText: 'Suivi des alertes (0)' })).toBeVisible();
  await page.screenshot({ path: `previews/admin-tools-${testInfo.project.name}.png` });
  await panel.getByRole('button', { name: 'Voir comme un invité' }).click();
  await expect(panel).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Quitter l’aperçu' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Information de l’équipe' })).toContainText('rendez-vous à 9 heures');
  await openUsefulResource(page, 'Formulaires');
  await page.getByRole('button', { name: /Formulaire SAP/ }).click();
  await expect(page.locator('.document-share-button')).toHaveCount(0);
  await expect(page.locator('.document-edit-button')).toHaveCount(0);
  await page.locator('.account-button').click();
  await expect(page.getByRole('menuitem', { name: 'Outils administrateur' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Quitter l’aperçu' }).click();
  await page.locator('.account-button').click();
  await page.getByRole('menuitem', { name: 'Outils administrateur' }).click();
  await panel.locator('summary').filter({ hasText: 'Message temporaire sur l’accueil' }).click();
  await panel.getByRole('button', { name: 'Retirer le message' }).click();
  await panel.getByRole('button', { name: 'Fermer les outils administrateur' }).click();
  await goToSection(page, "home");
  await expect(page.getByRole('complementary', { name: 'Information de l’équipe' })).toHaveCount(0);
});

test('le rappel des jours fériés part des outils administrateur et mène les invités à leurs choix', async ({ page }) => {
  const year = new Date().getFullYear() + 1;
  await prepareDemo(page);
  // Rien sur l'accueil tant que le rappel n'est pas envoyé.
  await expect(page.getByRole('complementary', { name: `Jours fériés ${year}` })).toHaveCount(0);
  await page.locator('.account-button').click();
  await page.getByRole('menuitem', { name: 'Outils administrateur' }).click();
  const panel = page.getByRole('dialog', { name: 'Outils administrateur' });
  await panel.locator('summary').filter({ hasText: 'Rappel des jours fériés' }).click();
  await expect(panel.getByLabel('Année')).toHaveValue(String(year));
  await panel.getByRole('button', { name: `Envoyer le rappel ${year}` }).click();
  await answerConfirm(page, true, `Envoyer le rappel des jours fériés ${year} ?`);
  await expect(panel.locator('.admin-toast.is-success')).toContainText(`Rappel des jours fériés ${year} envoyé`);
  // L'administrateur ne le reçoit pas ; un invité le voit sur son accueil.
  await panel.getByRole('button', { name: 'Voir comme un invité' }).click();
  const reminder = page.getByRole('complementary', { name: `Jours fériés ${year}` });
  await expect(reminder).toContainText('pour que l’application puisse calculer vos primes');
  // Fériés travaillés et compensés sont comptés séparément.
  await expect(reminder).toContainText(/À choisir : \d+ férié(s)? travaillé/);
  await reminder.getByRole('button', { name: `Choisir mes jours fériés ${year}` }).click();
  await expect(page.locator('#holiday-choices')).toContainText(`Jours fériés ${year}`);
  await expect(page.locator('#holiday-choices')).toBeInViewport();
});

/** Ouvre le menu du compte : il garde aussi Mes données, l'installation et,
 *  pour l'administrateur, la messagerie interne. */
async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: /^Compte/ }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/** Les libellés de la navigation principale changent avec la largeur de
 *  l'écran : « Docs » sur téléphone contre « Documents » sur ordinateur,
 *  « Expos » contre « Programme ». Les deux sont acceptés ici pour qu'un
 *  parcours s'écrive une seule fois et vaille sur les trois appareils. */
const SECTION_BUTTONS = {
  home: /^Accueil$/,
  leave: /^Congés$/,
  pay: /^Ma paie$/,
  documents: /^(Docs|Documents)$/,
  program: /^(Expos|Programme)$/,
  colleagues: /^Collègues$/,
} as const;

/** La navigation principale est un dock fixé en bas de l'écran : les six
 *  rubriques y sont toujours visibles. */
async function sectionDock(page: Page) {
  const tabs = page.locator('nav[aria-label="Navigation principale"]:visible');
  await expect(tabs.getByRole("button")).toHaveCount(6);
  return tabs;
}

/** Vérifie la barre du mois : titre à gauche et capsule (‹ Aujourd’hui ›) à
 *  droite sur la même ligne, sans déborder de la barre. */
async function monthNavAligned(page: Page) {
  return page.evaluate(() => {
    const nav = document.querySelector(".month-card-nav")!.getBoundingClientRect();
    const title = document.querySelector(".month-card-nav .choice-picker-trigger")!.getBoundingClientRect();
    const controls = document.querySelector(".month-card-nav .month-card-controls")!.getBoundingClientRect();
    const [previous, next] = [...document.querySelectorAll(".month-card-nav .period-step")].map((node) => node.getBoundingClientRect());
    const today = document.querySelector(".month-card-nav .month-nav-today")!.getBoundingClientRect();
    return {
      sameRow: Math.abs((title.top + title.bottom) / 2 - (controls.top + controls.bottom) / 2) <= 4,
      titleBeforeControls: title.right <= controls.left + 1,
      controlsOrder: previous.right <= today.left + 1 && today.right <= next.left + 1,
      fitsWidth: controls.right <= nav.right + 1 && title.left >= nav.left - 1,
    };
  });
}

/** Le panneau du mois (année, douze mois, Aujourd’hui), ouvert depuis le
 *  titre en tête du calendrier : seul endroit où l’on change de période
 *  depuis le 9 novembre 2026. */
const MONTH_PANEL = { name: "Mois et année du calendrier" };
async function openMonthPanel(page: Page) {
  await page.locator(".month-card-nav").getByRole("button", { name: "Mois du calendrier" }).click();
  return page.getByRole("dialog", MONTH_PANEL);
}

/** Choisit un mois de l’année affichée dans le panneau du mois. */
async function pickCalendarMonth(page: Page, name: string) {
  const panel = await openMonthPanel(page);
  await panel.getByRole("listbox", { name: "Mois du calendrier" }).getByRole("option", { name, exact: true }).click();
}

/** Revient au mois d’aujourd’hui par le bouton intégré sous le titre du mois. */
async function goToCurrentMonth(page: Page) {
  await page.locator(".month-card-nav").getByRole("button", { name: "Aujourd’hui" }).click();
}

/** Touche une journée travaillée du mois (la première par défaut) pour une
 *  demande en cours. Le panneau de la demande se charge à la demande, puis
 *  la page défile en douceur jusqu’au calendrier, et un réglage au-dessus du
 *  planning peut encore le décaler : on attend le panneau et la fin du
 *  défilement, sans quoi le toucher peut tomber à côté de la case (vu sur
 *  iPhone dans la suite complète, les 9 et 10 novembre 2026). */
async function pickWorkDay(page: Page, index = 0) {
  const panel = page.locator("#request-panel");
  await expect(panel).toBeVisible();
  const day = panel.locator(".day.work").nth(index);
  await day.scrollIntoViewIfNeeded();
  await day.click();
}

async function chooseRequestType(request: Locator, name: string | RegExp) {
  await request.getByRole("button", { name: "Choisir le type d’absence" }).click();
  await request.getByRole("menuitemradio", { name }).click();
}

async function chooseRequestDuration(request: Locator, name: string | RegExp) {
  await request.getByRole("button", { name: /Durée du congé|Mode de récupération/ }).click();
  await request.getByRole("menuitemradio", { name }).click();
}

async function openRequestDetail(request: Locator) {
  const region = request.getByRole("region", { name: "Résumé avant validation" });
  if (!(await region.count())) await request.locator(".lrw-detail-toggle").click();
  return region;
}

async function saveRequestPlanningOnly(request: Locator) {
  const toggle = request.getByRole("switch", { name: /Préparer le formulaire PDF/ });
  if ((await toggle.count()) && (await toggle.getAttribute("aria-checked")) === "true") {
    await toggle.click();
  }
  await request.locator(".lrw-cta").click();
}

async function saveRequestWithForm(request: Locator) {
  const toggle = request.getByRole("switch", { name: /Préparer le formulaire PDF/ });
  if ((await toggle.count()) && (await toggle.getAttribute("aria-checked")) !== "true") {
    await toggle.click();
  }
  await request.locator(".lrw-cta").click();
}

/** Ouvre une rubrique par le dock, seul chemin vers les pages. */
async function goToSection(page: Page, section: keyof typeof SECTION_BUTTONS) {
  // La barre du bas est sous la fenêtre d'une rubrique de Congés : « Retour »
  // d'abord, comme du doigt.
  while (await page.locator(".leave-tool-window").count()) {
    await page.locator(".leave-tool-window .leave-tool-back").click();
    await page.waitForTimeout(150);
  }
  const tabs = await sectionDock(page);
  await tabs.getByRole("button", { name: SECTION_BUTTONS[section] }).click();
}

/** Les actions secondaires de la fiche jour — souhait, maladie, grève, CET,
 *  fermeture exceptionnelle — sont repliées derrière un volet « Autres »
 *  pour désencombrer la fiche. Il faut le déplier avant d'y cliquer. */
/** La bordure commune des cartes est définie une fois, par la variable
 *  --border-card. La lire plutôt que de recopier sa valeur évite de casser
 *  ces tests au prochain ajustement visuel. */
/** Lit une couleur de la palette plutôt que de recopier sa valeur : ces
 *  contrôles survivent ainsi à un ajustement visuel. */
async function cssToken(page: Page, name: string) {
  return page.evaluate(
    (token) =>
      getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}

/** Convertit un jeton hexadécimal en notation rgb(), telle que la renvoie
 *  toHaveCSS. */
async function cssTokenRgb(page: Page, name: string) {
  const value = await cssToken(page, name);
  const hex = value.replace('#', '');
  const n = Number.parseInt(hex, 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

async function cardBorderColor(page: Page) {
  return cssTokenRgb(page, "--border-card");
}

/** Depuis la fiche d'une case, « Congé » ouvre le choix de tous les types. */
async function openDayLeaveChooser(dialog: Locator) {
  await dialog.locator(".leave-choices-primary > .leave").click();
  const chooser = dialog.page().getByRole("dialog", { name: "Poser un congé" });
  await expect(chooser).toBeVisible();
  return chooser;
}

/** Zone des soldes : toutes les briques y sont visibles d'emblée, sans volet. */
async function openOtherLeaveBalances(page: Page) {
  const balances = page.locator(".leave-balances-direct .direct-balances-content");
  await expect(balances.locator(":scope > .leave-balance-grid > button.strike")).toBeVisible();
  return balances;
}

test("les expositions basculent automatiquement à 00h05 heure de Paris", async ({ page }) => {
  await page.clock.install({ time: new Date('2026-09-22T22:04:00Z') });
  await prepareDemo(page);
  await goToSection(page, "program");
  const starting = page.locator('.grand-palais-program-panel article[data-venue="galleries34"]');
  await expect(starting).toHaveCount(0);
  await page.clock.fastForward(60_000);
  await expect(starting).not.toHaveCount(0);
  await expect(starting.first()).toHaveAttribute('data-status', 'En cours');
});

test("le coup d’œil donne le prochain férié travaillé, même l’année suivante, et l’ouvre", async ({ page }) => {
  // En fin d'année, le groupe 2 ne travaille aucun férié avant le printemps.
  await page.clock.setFixedTime(new Date("2026-12-28T10:00:00"));
  await prepareDemo(page);
  const holiday = page.locator(".today-next-holiday");
  await expect(holiday).toContainText("Prochain férié travaillé");
  await expect(holiday).toContainText("le 16/05/27");
  await expect(holiday).toContainText("Dimanche de Pentecôte");
  // Vérifier aussi sur les largeurs mobiles 401–418 px que « Dimanche de Pentecôte » n’est pas coupé.
  const holidayName = holiday.locator(".today-block-note");
  for (const width of [401, 410, 418]) {
    await page.setViewportSize({ width, height: 844 });
    const clipped = await holidayName.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(clipped, `Nom du férié coupé à ${width} px`).toBe(false);
  }
  await holiday.click();
  await expect(page.getByRole("dialog")).toContainText("16 mai 2027");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("les cartes intérieures restent légères avec des bordures visibles et une ombre douce", async ({ page }, testInfo) => {
  await prepareDemo(page);
  const card = page.locator(".today-blocks");
  // « En un coup d'œil » (Panneau scindé) : colonne gauche teintée à la couleur
  // du jour, colonne droite empilant les repères séparés par un filet fin.
  await expect(card).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const [statusBox, nextWorkBox, leaveBox] = await Promise.all([
    page.locator(".today-status").boundingBox(),
    page.locator(".today-next-work").boundingBox(),
    page.locator(".today-leave-balance").boundingBox(),
  ]);
  expect(statusBox && nextWorkBox && leaveBox).toBeTruthy();
  if ((page.viewportSize()?.width || 0) > 720) {
    expect(nextWorkBox!.x).toBeGreaterThanOrEqual(statusBox!.x + statusBox!.width - 1);
  } else {
    expect(nextWorkBox!.y).toBeGreaterThanOrEqual(statusBox!.y + statusBox!.height - 1);
  }
  expect(leaveBox!.y).toBeGreaterThanOrEqual(nextWorkBox!.y + nextWorkBox!.height - 1);
  expect(Math.abs(nextWorkBox!.width - leaveBox!.width)).toBeLessThanOrEqual(2);
  await expect(page.locator(".today-leave-balance")).toHaveCSS("border-top-width", "1px");
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/light-cards-${testInfo.project.name}.png` });
  await goToSection(page, "pay");
  // Dans l'estimation, le guide d'import est blanc, délimité par le filet sombre des encadrés.
  const guidance = page.locator('.pay-bulletin-hero .pay-missing-guidance');
  await expect(guidance).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(guidance).toHaveCSS('background-image', 'none');
  await expect(guidance).toHaveCSS('border-top-width', '1px');
  await expect(guidance).toHaveCSS('border-top-color', await cssTokenRgb(page, '--border-card'));
  await guidance.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/light-pay-${testInfo.project.name}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("toutes les rubriques utilisent des cartes blanches, des contours fins et des en-têtes teintés", async ({ page }) => {
  await prepareDemo(page);

  const expectWhiteCard = async (selector: string, leftWidth = "1px") => {
    const card = page.locator(selector).first();
    await expect(card).toBeVisible();
    await expect(card).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(card).toHaveCSS("background-image", "none");
    await expect(card).toHaveCSS("border-left-width", leftWidth);
    if (leftWidth !== "1px") {
      // Repère de rubrique : le même angle terracotta à gauche et en haut.
      await expect(card).toHaveCSS("border-left-color", await cssTokenRgb(page, "--accent"));
      await expect(card).toHaveCSS("border-top-width", leftWidth);
      await expect(card).toHaveCSS("border-top-color", await cssTokenRgb(page, "--accent"));
    } else {
      await expect(card).toHaveCSS("border-top-width", "1px");
    }
  };

  await expectWhiteCard(".today-overview", accentSpine(page));

  await goToSection(page, "leave");
  await expectWhiteCard(".leave-balances-direct", accentSpine(page));
  await expectWhiteCard(".leave-tools-area", accentSpine(page));

  await goToSection(page, "pay");
  // Le bulletin simplifié : le net (le mois en tête) et les lignes sur des
  // cartes blanches au contour fin.
  await expect(page.locator(".pay-bulletin-hero .pay-bulletin-month")).toBeVisible();
  await expectWhiteCard(".pay-bulletin-hero");
  await expectWhiteCard(".pay-bulletin-lines");
  await expect(page.locator(".pay-bulletin-shortcut")).toHaveCount(5);
  // La vérification (repliée jusqu'au choix d'un bulletin) reste sur blanc.
  await expect(page.locator(".pay-bulletin-panel")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.getByRole("button", { name: "Profil et réglages" }).click();
  const payProfile = page.locator(".pay-dashboard-profile-slot .pay-profile-settings");
  await expect(payProfile).toHaveCSS("border-top-color", await cssTokenRgb(page, "--border-card"));
  // Ouvert d'emblée, le profil a son en-tête teinté ; replié, il redevient blanc.
  await expect(payProfile.locator(".pay-profile-summary")).toHaveCSS("background-color", CHAPTER_TINT);
  await payProfile.locator(".pay-profile-summary").click();
  await expect(payProfile.locator(".pay-profile-summary")).not.toHaveCSS("background-color", CHAPTER_TINT);
  await payProfile.locator(".pay-profile-summary").click();
  await expect(payProfile.locator(".pay-profile-summary")).toHaveCSS("background-color", CHAPTER_TINT);
  const profileOutline = await cssTokenRgb(page, "--border-card");
  const profilePicker = payProfile.locator(".pay-profile-picker .choice-picker-trigger").first();
  await expect(profilePicker).toHaveCSS("border-top-color", profileOutline);
  await expect(profilePicker).toHaveCSS("border-top-width", "1px");
  await expect(payProfile.locator(".pay-work-schedule")).toHaveCSS("border-top-color", profileOutline);
  await expect(payProfile.locator(".pay-work-schedule")).toHaveCSS("border-top-width", "1px");
  await expect(payProfile.locator(".pay-work-time-picker").first()).toHaveCSS("border-top-color", profileOutline);
  await expect(payProfile.locator(".pay-work-time-picker").first()).toHaveCSS("border-top-width", "1px");
  const payslipChoice = page.locator(".payslip-file-drop").first();
  await expect(payslipChoice).toHaveCSS("border-top-width", "1px");
  await expect(payslipChoice).toHaveCSS("background-color", await cssTokenRgb(page, "--action-primary"));
  await expect(payslipChoice).toHaveCSS("color", "rgb(255, 255, 255)");

  await openPlanningPdf(page);
  // Bandeau de réglages sobre et cinq exports (4 PDF + agenda .ics) chacun à sa couleur.
  await expect(page.locator(".pdf-quick-settings")).toBeVisible();
  const docTones = await page.locator(".pdf-doc-download").evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).color));
  expect(new Set(docTones).size).toBe(5);
  await closePlanningPdf(page);

  await openUsefulResource(page, "Formulaires");
  await expectWhiteCard(".useful-forms-screen.useful-forms-root", accentSpine(page));
  // Les dossiers, accident de travail compris, sont des lignes au gabarit de
  // la page Documents : liseré à leur couleur et léger dégradé.
  await expect(page.locator(".resource-folder-row").first()).toHaveCSS("background-image", /linear-gradient/);
  await expect(page.locator(".resource-folder-row")).toHaveCount(4);
  await expect(page.locator(".resource-accident-card")).toBeVisible();
  await openUsefulResource(page, "Contacts");
  await expectWhiteCard(".useful-contacts-screen.useful-contacts-root", accentSpine(page));
  await expect(page.locator(".resource-folder-list > button").first()).toHaveCSS("background-image", /linear-gradient/);
  // Quatre annuaires depuis l'arrivée des codes urgences radio.
  await expect(page.locator(".resource-folder-list > button")).toHaveCount(4);

  await goToSection(page, "program");
  // Un chapitre réduit à son titre est teinté en entier ; les autres portent
  // leur titre sur une bande teintée qui touche les bords du cadre.
  await expect(page.locator(".grand-palais-program-intro")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".grand-palais-program-intro")).toHaveCSS("border-left-width", "1px");
  await expectWhiteCard(".grand-palais-program-panel", accentSpine(page));
  // « En ce moment » se passe de commentaire sous son titre : on vérifie la
  // bande teintée et son texte sur « À venir », qui en garde un.
  await page.getByRole("tab", { name: "À venir" }).click();
  const expoHeading = page.locator(".grand-palais-program-panel > .useful-expo-schedule-heading").first();
  await expect(expoHeading).toHaveCSS("background-color", CHAPTER_TINT);
  await expect(expoHeading.locator("> p")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const [expoPanelBox, expoHeadingBox] = await Promise.all([
    page.locator(".grand-palais-program-panel").first().boundingBox(),
    expoHeading.boundingBox(),
  ]);
  expect(Math.abs(expoHeadingBox!.x - expoPanelBox!.x - 1)).toBeLessThanOrEqual(1);
  expect(Math.abs(expoHeadingBox!.y - expoPanelBox!.y - 1)).toBeLessThanOrEqual(1);
  expect(Math.abs(expoHeadingBox!.width - (expoPanelBox!.width - 2))).toBeLessThanOrEqual(1);

  await goToSection(page, "colleagues");
  await expect(page.locator(".colleague-sharing-intro")).toHaveCSS("background-color", CHAPTER_TINT);
  // Sous le titre teinté, votre nom dans l'annuaire et la présentation sont sur blanc.
  await expect(page.locator(".colleague-sharing-intro > .colleague-intro-body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".colleague-identity")).toContainText("Mika");
  await expectWhiteCard(".colleague-profile-card", accentSpine(page));
  const howItWorks = page.locator(".colleague-how-it-works");
  // Sous l'en-tête teinté, le contenu de « Comment ça marche » est sur blanc.
  await expect(howItWorks).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".colleague-profile-card")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(howItWorks).toHaveCSS("background-image", "none");
  await expect(howItWorks).toHaveCSS("border-top-width", accentSpine(page));
  await expect(howItWorks).toHaveCSS("border-left-width", accentSpine(page));
  await expect(howItWorks.locator(".colleague-how-header > .eyebrow")).toHaveCSS("border-left-width", "0px");
  await expect(page.locator(".colleague-profile-card")).toHaveCSS("box-shadow", "none");
  await expect(page.locator(".colleague-how-it-works")).toHaveCSS("box-shadow", "none");
  expect(await page.locator(".colleague-profile-card").evaluate((node) => getComputedStyle(node, "::before").display)).toBe("none");
});

test("Ma paie utilise une surface blanche sans changer la disposition", async ({ page }, testInfo) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  // Le mois est en tête de la carte du net, elle-même blanche.
  await expect(page.locator('.pay-bulletin-hero')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.pay-bulletin-hero')).toHaveCSS('background-image', 'none');
  await expect(page.locator('.pay-bulletin-hero .pay-bulletin-month')).toBeVisible();
  // La démo n'a pas de montant : cette ligne mesurait donc « À compléter »,
  // pas une somme. Une absence se lit désormais en gris discret, pour ne pas
  // être prise pour une estimation réelle.
  await expect(page.locator('.pay-bulletin-net.is-missing')).toHaveCSS(
    'color',
    await cssTokenRgb(page, '--muted'),
  );
  await page.locator('.pay-bulletin-hero').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/coherent-pay-${testInfo.project.name}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("le 9 septembre reste lisible et les rubriques utilisent le fond commun", async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date(2026, 8, 9, 12));
  await prepareDemo(page);
  const date = page.locator('.day.today .exceptional-closure-date').first();
  await expect(date).toHaveText('9');
  await expect(date).toHaveCSS('text-shadow', 'none');
  await expect(date).toHaveCSS('border-radius', '50%');
  await date.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/structured-calendar-${testInfo.project.name}.png` });
  const overview = page.locator('.today-overview').first();
  await expect(overview).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(overview).toHaveCSS('background-image', 'none');
  await overview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/structured-home-${testInfo.project.name}.png` });
  await goToSection(page, "leave");
  await expect(page.locator('.leave-balances-direct')).toBeVisible();
  await page.locator('.leave-balances-direct').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/structured-leave-${testInfo.project.name}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("le mode d’emploi n’est plus proposé", async ({ page }) => {
  await prepareDemo(page);
  const navigation = await sectionDock(page);
  await expect(navigation.getByRole("button", { name: /Mode d’emploi/ })).toHaveCount(0);
  await expect((await openAccountMenu(page)).getByRole("menuitem", { name: /Mode d’emploi/ })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Planning Solo, simplement" })).toHaveCount(0);
});

test("les pages et la navigation suivent exactement la largeur de leur en-tête", async ({ page }) => {
  await prepareDemo(page);
  for (const width of [320, 412, 900, 1440, 1920]) {
    await page.setViewportSize({ width, height: 950 });
    // Sur chaque largeur, le mois et la capsule de navigation tiennent sur une ligne.
    await goToSection(page, "home");
    await expect.poll(() => monthNavAligned(page)).toEqual({
      sameRow: true,
      titleBeforeControls: true,
      controlsOrder: true,
      fitsWidth: true,
    });
    const navigation = page.locator('nav[aria-label="Navigation principale"]:visible');
    for (const [section, selector] of [["colleagues", ".colleague-sharing-page"], ["pay", ".pay-app-screen"]] as const) {
      await goToSection(page, section);
      await expect(page.locator(selector)).toBeVisible();
      const header = (await page.locator(".top-header").boundingBox())!;
      const box = (await page.locator(selector).boundingBox())!;
      expect(Math.abs(box.x - header.x)).toBeLessThan(1);
      expect(Math.abs(box.width - header.width)).toBeLessThan(1);
      // Le dock, lui, reste posé dans l'écran sans le déborder.
      const dockBox = (await navigation.boundingBox())!;
      expect(dockBox.x).toBeGreaterThanOrEqual(0);
      expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  }
});

test("mon planning et ses réglages partagent un seul cadre et l’export conserve les congés", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  const planning = page.locator(".planning-workspace-shell.framed .planning-command-section");
  await expect(planning).toBeVisible();
  await expect(planning.getByRole("heading", { name: "Mon planning" })).toBeVisible();
  // Trois chiffres à même la page, juste sous l'en-tête : les jours
  // travaillés et d'absence du mois, puis les jours de travail restants dans
  // l'année (le volet a disparu le 9 novembre 2026). Le même jour, la
  // période et « Aujourd'hui » ont quitté cette carte (ils doublaient la
  // barre du mois en tête du calendrier, qui porte désormais le panneau du
  // mois).
  await expect(page.locator("details.planning-settings-disclosure")).toHaveCount(0);
  await expect(planning.locator(".controls")).toBeVisible();
  await expect(planning.locator(".planning-settings-body > :first-child")).toHaveClass(/controls/);
  await expect(planning.getByRole("button", { name: "Mois précédent" })).toHaveCount(0);
  await expect(planning.getByRole("button", { name: "Aujourd’hui" })).toHaveCount(0);
  await expect(planning.locator(".worked-days li")).toHaveCount(3);
  await expect(planning.locator(".worked-days-month")).toContainText("travaillé");
  await expect(planning.locator(".worked-days-leave")).toContainText("Absence");
  await expect(planning.locator(".worked-days-year")).toContainText(/20\d{2}/);
  await expect(planning.locator(".worked-days-year")).toContainText(/restants?/);
  await expect(planning.locator(".worked-days-trigger")).toHaveCount(0);
  // Sous l'interrupteur des vacances, la période en cours ou la prochaine.
  await expect(planning.locator(".school-vacation-next")).toContainText(/^(Prochaines|En cours) : /);
  await expect(planning).toHaveCSS("border-left-width", accentSpine(page));
  await expect(planning).toHaveCSS("border-left-color", await cssTokenRgb(page, "--border-card"));
  await expect(planning).toHaveCSS("border-bottom-width", accentSpine(page));
  await expect(planning).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(planning).toHaveCSS("background-image", "none");
  await expect(page.getByRole("button", { name: "Poser un congé" })).toHaveCSS(
    "background-color",
    "rgb(152, 84, 56)",
  );
  // Trois mini-cartes alignées côte à côte : le premier chiffre en terracotta.
  await expect(planning.locator(".worked-days-month b")).toHaveCSS("color", "rgb(154, 74, 46)");
  const [monthBox, leaveBox, yearBox] = await Promise.all([
    planning.locator(".worked-days-month").boundingBox(),
    planning.locator(".worked-days-leave").boundingBox(),
    planning.locator(".worked-days-year").boundingBox(),
  ]);
  expect(Math.abs(monthBox!.y - leaveBox!.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(leaveBox!.y - yearBox!.y)).toBeLessThanOrEqual(2);
  expect(leaveBox!.x).toBeGreaterThan(monthBox!.x + monthBox!.width);
  expect(yearBox!.x).toBeGreaterThan(leaveBox!.x + leaveBox!.width);
  await expect(page.locator(".month-card-nav").getByRole("button", { name: "Aujourd’hui" })).toBeVisible();
  const monthPanel = await openMonthPanel(page);
  await expect(monthPanel.getByRole("button", { name: "Aujourd’hui" })).toHaveCount(0);
  await expect(monthPanel.getByRole("button", { name: "Année suivante" })).toBeVisible();
  await expect(monthPanel.getByRole("listbox", { name: "Mois du calendrier" }).getByRole("option")).toHaveCount(12);
  await page.keyboard.press("Escape");
  await expect(monthPanel).toHaveCount(0);
  const trainingDay = page.locator(".month-card .day.training").first();
  await expect(trainingDay).toHaveCSS("background-color", "rgb(180, 180, 180)");
  await expect(trainingDay).toHaveCSS("background-image", "none");
  await expect(page.locator(".month-card")).toBeVisible();
  await expect(page.getByRole("button", { name: "Poser un congé" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Faire un échange" })).toBeVisible();
  await planning.getByRole("button", { name: "Choisir un planning" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("dialog", { name: "Plannings PDF" }).getByRole("button", { name: /^Mon planning avec mes congés/ }).click();
  expect((await downloadPromise).suggestedFilename()).toBe("planning-2026-groupe-2-avec-conges.pdf");
});

test("changer d’année dans le calendrier change le compte de l’année et les congés restants de l’accueil", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  const yearCard = page.locator(".planning-workspace-shell.framed .worked-days-year");
  const leave = page.locator(".today-leave-balance");
  await expect(yearCard.locator(".worked-days-kicker")).toHaveText("2026");
  await expect(yearCard.locator("small")).toHaveText(/^restants?$/);
  await expect(leave.locator(".today-block-note")).toHaveText("à poser");
  const thisYear = await leave.locator("strong").textContent();

  // Une année à venir : l'année entière, et ses congés.
  const panel = await openMonthPanel(page);
  await panel.getByRole("button", { name: "Année suivante" }).click();
  await expect(yearCard.locator(".worked-days-kicker")).toHaveText("2027");
  await expect(yearCard.locator("small")).toHaveText("de travail");
  await expect(leave.locator(".today-block-note")).toHaveText("en 2027");
  await expect(leave).toHaveAccessibleName(/^Congés restants en 2027 : /);
  // Une année passée : ses jours travaillés.
  await panel.getByRole("button", { name: "Année précédente" }).click();
  await panel.getByRole("button", { name: "Année précédente" }).click();
  await expect(yearCard.locator(".worked-days-kicker")).toHaveText("2025");
  await expect(yearCard.locator("small")).toHaveText(/^travaillés?$/);
  await expect(leave.locator(".today-block-note")).toHaveText("en 2025");
  // Retour à aujourd'hui : les chiffres de l'année en cours reviennent.
  await page.keyboard.press("Escape");
  await goToCurrentMonth(page);
  await expect(yearCard.locator(".worked-days-kicker")).toHaveText("2026");
  await expect(yearCard.locator("small")).toHaveText(/^restants?$/);
  await expect(leave.locator(".today-block-note")).toHaveText("à poser");
  await expect(leave.locator("strong")).toHaveText(thisYear!);
});

test("les rubriques de congés forment un menu de trois tuiles et s’ouvrent en fenêtre sur tous les écrans", async ({ page }) => {
  await prepareDemo(page);
  if (page.viewportSize()!.width <= 720 || page.viewportSize()!.width >= 1280) {
    await expect(page.getByRole("button", { name: "Compte" })).toBeVisible();
    // Plus de menu ☰ : le dock mène aux pages.
    await expect(page.getByRole("button", { name: "Ouvrir le menu principal" })).toHaveCount(0);
  }
  // Le dock, sur tous les écrans : une capsule sombre en bas de l'écran.
  // Chaque rubrique montre son nom ; la rubrique en cours se marque d'une
  // pastille claire, derrière l'icône sur téléphone, derrière tout sur
  // ordinateur.
  const dock = await sectionDock(page);
  const choices = dock.getByRole("button");
  await expect(choices.locator(":scope > span")).toHaveText(["Accueil", "Congés", "Ma paie", "Docs", "Expos", "Collègues"]);
  await expect(choices.first()).toHaveAttribute("aria-current", "page");
  const phone = (page.viewportSize()?.width ?? 1280) <= 720;
  await expect(phone ? choices.first().locator("svg") : choices.first()).toHaveCSS("background-color", "rgb(255, 253, 249)");
  await expect(choices.nth(1)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  for (const index of [0, 1, 5])
    expect(await choices.nth(index).locator("span").evaluate((node) => node.getBoundingClientRect().width)).toBeGreaterThan(20);
  const dockBoxes = await choices.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()));
  expect(dockBoxes.every((box) => box.width >= 38 && box.height >= 44)).toBe(true);
  expect(new Set(dockBoxes.map((box) => Math.round(box.y))).size).toBe(1);
  const viewportHeight = page.viewportSize()!.height;
  await page.evaluate(() => window.scrollTo(0, 1600));
  await expect.poll(async () => {
    const box = (await dock.boundingBox())!;
    return viewportHeight - (box.y + box.height);
  }).toBeLessThanOrEqual(24);
  await page.evaluate(() => window.scrollTo(0, 0));
  await goToSection(page, "leave");
  const tools = page.locator("button.leave-tool-tile");
  await expect(tools).toHaveCount(3);
  await expect(page.locator(".leave-tool-window")).toHaveCount(0);
  await expect(page.locator(".leave-tool-tile i")).toHaveCount(0);
  const toolIllustrations = page.locator(".leave-tool-illustration img");
  await expect(toolIllustrations).toHaveCount(3);
  await expect.poll(() => toolIllustrations.evaluateAll((images) => images.every((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(await toolIllustrations.evaluateAll((images) => images.map((image) => new URL((image as HTMLImageElement).src).pathname))).toEqual([
    "/leave-tools/leave-tool-overtime.webp",
    "/leave-tools/leave-tool-mecenat.webp",
    "/leave-tools/leave-tool-cet.webp",
  ]);
  // La boîte de l'image reste posée dans son cadre. Sur téléphone, un léger
  // zoom rapproche les dessins du bord : il ne compte pas ici, puisque le
  // cadre rogne et que les marges des images sont transparentes.
  expect(await toolIllustrations.evaluateAll((images) => images.every((image) => {
    const img = image as HTMLImageElement;
    const frame = img.parentElement!;
    return img.offsetLeft >= -1 && img.offsetTop >= -1
      && img.offsetLeft + img.offsetWidth <= frame.clientWidth + 1
      && img.offsetTop + img.offsetHeight <= frame.clientHeight + 1;
  }))).toBe(true);
  expect(await page.locator(".leave-tool-copy").evaluateAll((copies) => copies.every((copy) => getComputedStyle(copy).textAlign === "center"))).toBe(true);
  expect(await page.locator(".leave-tool-illustration").evaluateAll((frames) => frames.every((frame) => {
    const summary = frame.closest(".leave-tool-tile")!.getBoundingClientRect();
    return frame.getBoundingClientRect().height >= summary.height * 0.36;
  }))).toBe(true);
  expect(await page.locator(".leave-tool-copy").evaluateAll((copies) => copies.every((copy) => {
    const box = copy.getBoundingClientRect();
    return copy.scrollWidth <= Math.ceil(box.width) && copy.scrollHeight <= Math.ceil(box.height);
  }))).toBe(true);
  expect(await page.locator(".leave-tool-copy").evaluateAll((copies) => copies.every((copy) => {
    const title = copy.querySelector("strong")!;
    return getComputedStyle(title).fontFamily.includes("Georgia")
      && !copy.querySelector("small");
  }))).toBe(true);
  const titleCenters = await page.locator(".leave-tool-copy strong").evaluateAll((titles) => titles.map((title) => {
    const box = title.getBoundingClientRect();
    return box.top + box.height / 2;
  }));
  expect(Math.max(...titleCenters) - Math.min(...titleCenters)).toBeLessThan(2);
  const boxes = await tools.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(new Set(boxes.map((box) => Math.round(box.y))).size).toBe(1);
  expect(Math.max(...boxes.map((box) => box.width)) - Math.min(...boxes.map((box) => box.width))).toBeLessThan(2);
  // Une tuile ouvre sa rubrique dans une fenêtre, la main sur « Retour » ;
  // « Retour » ramène au menu, la main sur la tuile touchée.
  await tools.first().click();
  const overtime = page.getByRole("dialog", { name: "Heures supplémentaires et récupérations" });
  await expect(overtime).toBeVisible();
  await expect(overtime.getByRole("button", { name: "Retour" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Une fenêtre ouverte depuis la rubrique passe par-dessus ; Échap ne referme
  // qu'elle, et la main revient au bouton qui l'a ouverte, pas à « Retour ».
  const declare = overtime.getByRole("button", { name: "Déclarer des heures sup" });
  await declare.click();
  const declaration = page.getByRole("dialog", { name: "Déclarer des heures supplémentaires" });
  await expect(declaration).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(declaration).toHaveCount(0);
  await expect(overtime).toBeVisible();
  await expect(declare).toBeFocused();
  await overtime.getByRole("button", { name: "Retour" }).click();
  await expect(overtime).toHaveCount(0);
  await expect(tools.first()).toBeFocused();
  // Échap referme aussi la fenêtre.
  await tools.nth(1).click();
  const mecenat = page.getByRole("dialog", { name: "Mécénats" });
  await expect(mecenat).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mecenat).toHaveCount(0);
  // Le bouton Retour du téléphone la referme, sans quitter Congés.
  await tools.nth(2).click();
  const cet = page.getByRole("dialog", { name: "Mon CET" });
  await expect(cet).toBeVisible();
  await page.goBack();
  await expect(cet).toHaveCount(0);
  await expect(page.locator(".top-header h1")).toHaveText("Congés et récupérations");
  await expect(tools).toHaveCount(3);
  const closedAgain = await tools.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(new Set(closedAgain.map((box) => Math.round(box.y))).size).toBe(1);
});

test("les congés reportables au 30 avril se lisent en une phrase, sans séparateur orphelin", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await page.locator(".leave-info-card > summary").click();
  const tags = page.getByRole("list", { name: "Congés reportables" }).getByRole("listitem");
  await expect(tags).toHaveText(["Congés annuels", "Jours de fractionnement", "Fériés en récupération"]);
  // Depuis le 8 novembre 2026, plus d'empilement ni de point médian : les trois
  // éléments coulent dans la même phrase, « Congés annuels, jours de
  // fractionnement et fériés en récupération » ; la virgule et le « et » sont
  // portés par le CSS, collés au mot qui précède, si bien qu'aucune ligne ne
  // peut commencer par un séparateur seul.
  const flow = await tags.evaluateAll((items) => items.map((item) => {
    const rects = Array.from(item.getClientRects(), (rect) => ({ top: Math.round(rect.top), left: Math.round(rect.left) }));
    return {
      display: getComputedStyle(item).display,
      transform: getComputedStyle(item).textTransform,
      separator: getComputedStyle(item, "::before").content,
      first: rects[0],
      last: rects[rects.length - 1],
    };
  }));
  expect(flow.map((item) => item.display)).toEqual(["inline", "inline", "inline"]);
  expect(flow.map((item) => item.transform)).toEqual(["none", "lowercase", "lowercase"]);
  expect(flow.map((item) => item.separator)).toEqual(["none", "\", \"", "\" et \""]);
  // La virgule qui ouvre le deuxième élément reste sur la ligne du premier.
  expect(flow[1].first.top).toBe(flow[0].last.top);
  // Lorsque la phrase passe à la ligne, elle le fait devant un mot (« et »,
  // « fériés »…), jamais plus bas que trois lignes sur les écrans testés.
  const list = page.getByRole("list", { name: "Congés reportables" });
  const metrics = await list.evaluate((node) => ({ height: node.getBoundingClientRect().height, lineHeight: Number.parseFloat(getComputedStyle(node).lineHeight) }));
  expect(metrics.height).toBeLessThanOrEqual(metrics.lineHeight * 3 + 1);
});

test("toutes les briques de congés tiennent dans une grille équilibrée, sans volet", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await expect(page.locator(".other-leave-balances")).toHaveCount(0);
  const cards = page.locator(".direct-balances-content > .leave-balance-grid > button");
  await expect(cards).toHaveCount(10);
  // Trois soldes à poser alignés en tête (3 colonnes), puis les sept suivis
  // d'absences en mini-tuiles compactes (2 colonnes).
  await expect(cards.nth(0)).toHaveClass(/annual/);
  await expect(cards.nth(3)).toHaveClass(/sick/);
  const rows = (boxes: DOMRect[]) => boxes.map((box) => box.top).sort((a, b) => a - b)
    .reduce<number[]>((found, top) => (found.length && top - found[found.length - 1] <= 2 ? found : [...found, top]), []);
  const layout = await cards.evaluateAll((nodes) => ({
    boxes: nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect),
    containerWidth: nodes[0]?.parentElement?.getBoundingClientRect().width || 0,
  }));
  const stockBoxes = layout.boxes.slice(0, 3);
  const trackedBoxes = layout.boxes.slice(3);
  expect(rows(stockBoxes)).toHaveLength(1);
  expect(rows(trackedBoxes)).toHaveLength(4);
  const stockWidths = stockBoxes.map((box) => box.width);
  const trackedPairWidths = trackedBoxes.slice(0, 6).map((box) => box.width);
  expect(Math.max(...stockWidths) - Math.min(...stockWidths)).toBeLessThanOrEqual(2);
  expect(Math.max(...trackedPairWidths) - Math.min(...trackedPairWidths)).toBeLessThanOrEqual(2);
  expect(Math.max(...trackedPairWidths)).toBeLessThan(layout.containerWidth * 0.6);
  expect(trackedBoxes[6].width).toBeGreaterThan(layout.containerWidth * 0.95);
  // « Reprendre mes absences précédentes » suit la grille, sur toute sa largeur.
  const previousAbsencesButton = page.locator(".direct-balances-content > .manual-adjustments-trigger");
  await expect(previousAbsencesButton).toBeVisible();
  await expect(async () => {
    const [buttonBox, gridBox] = await Promise.all([
      previousAbsencesButton.boundingBox(),
      page.locator(".direct-balances-content > .leave-balance-grid").boundingBox(),
    ]);
    expect(buttonBox?.height).toBeLessThanOrEqual(96);
    expect(buttonBox!.width).toBeGreaterThan(gridBox!.width * 0.9);
    expect(buttonBox!.y).toBeGreaterThanOrEqual(gridBox!.y + gridBox!.height);
  }).toPass({ timeout: 10_000 });
});

test("la barre complète tient sur un Z Fold fermé", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Simulation dédiée au téléphone étroit");
  await page.setViewportSize({ width: 344, height: 882 });
  await prepareDemo(page);
  const navigation = await sectionDock(page);
  const choices = navigation.getByRole("button");
  await expect(choices.locator(":scope > span")).toHaveText(["Accueil", "Congés", "Ma paie", "Docs", "Expos", "Collègues"]);
  // Mesures relues jusqu'à la fin des animations du dock : sous la charge de
  // la suite complète, une lecture unique tombait parfois en pleine transition.
  await expect.poll(() => choices.evaluateAll((buttons) => buttons.every((button) => {
    const box = button.getBoundingClientRect();
    return box.width >= 38 && box.x >= 0 && box.right <= 344;
  }))).toBe(true);
  // Même le nom le plus long, une fois étiré, tient dans l'écran le plus étroit.
  await navigation.getByRole("button", { name: SECTION_BUTTONS.colleagues }).click();
  await expect(page.locator(".top-header h1")).toContainText("Planning partagé");
  await expect.poll(async () => {
    const box = (await navigation.boundingBox())!;
    return box.x >= 0 && box.x + box.width <= 344;
  }).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await navigation.getByRole("button", { name: SECTION_BUTTONS.documents }).click();
  await expect(page.locator(".top-header h1")).toContainText("Documents et contacts");
  await expect(navigation.getByRole("button", { name: SECTION_BUTTONS.documents })).toHaveAttribute("aria-current", "page");
  // Le nom d'une tuile garde un interlignage supérieur à son corps : les
  // accents ne sont pas rognés, même sur l'écran le plus étroit.
  const progLabel = navigation.getByRole("button", { name: SECTION_BUTTONS.program }).locator("span");
  const progTypography = await progLabel.evaluate((node) => {
    const style = getComputedStyle(node);
    return { fontSize: Number.parseFloat(style.fontSize), lineHeight: Number.parseFloat(style.lineHeight) };
  });
  expect(progTypography.lineHeight).toBeGreaterThan(progTypography.fontSize);
});

async function prepareFutureTrainingAbsenceDemo(
  page: Page,
  absence: "leave" | "recovery" = "leave",
) {
  const now = new Date();
  const searchStart = now < localDate(2026, 8, 27) ? localDate(2026, 8, 27) : now;
  const group = 2;
  const training = Array.from({ length: 366 }, (_, index) => addDays(searchStart, index + 1))
    .find((date) => getDayInfo(date, group).kind === "training");
  if (!training) throw new Error("Aucune formation future trouvée dans le cycle");
  const referenceDate = addDays(training, -1);
  const trainingKey = dateKey(training);
  const expectedNext = nextAttendanceDay(
    referenceDate,
    group,
    (candidateKey) => candidateKey === trainingKey,
  );
  if (!expectedNext) throw new Error("Aucun jour travaillé après la formation");
  await page.clock.setFixedTime(referenceDate);
  await page.addInitScript(({ periodDate, absence }) => {
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: `e2e-training-covered-by-${absence}`,
        requestKind: absence,
        group: 2,
        profile: { workQuota: "full" },
        periods: absence === "leave"
          ? [{ from: periodDate, to: periodDate, type: "annual" }]
          : [],
        timed: absence === "recovery"
          ? [{ date: periodDate, type: "recovery_training", start: "10:00", end: "16:00" }]
          : [],
      }),
    );
  }, { periodDate: trainingKey, absence });
  await prepareDemo(page);
  await expect(page.locator(".deferred-section-loading")).toHaveCount(0);
  return expectedNext;
}

async function prepareStrikeDemo(page: Page) {
  await page.addInitScript(() => {
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    localStorage.setItem("planning:e2e-demo-enabled", "1");
    localStorage.setItem("planning:guide-seen-v1:demo", "1");
    localStorage.setItem(
      "planning:e2e-pay-profile",
      JSON.stringify({
        fullName: "",
        group: "2",
        signature: "",
        status: "fonctionnaire",
        workQuota: "full",
        baseSalary: 1801.73,
        residenceAllowance: 54.05,
        ifse: 416.66,
        carenceDay: 75,
        otherFixed: 54.05,
        pasRate: 1.7,
      }),
    );
    localStorage.setItem(
      "planning:e2e-pay-profiles",
      JSON.stringify({
        [monthKey]: { baseSalary: 1801.73, residenceAllowance: 54.05 },
      }),
    );
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
}

async function prepareCompletePayDemo(page: Page, withSundayCarryover = true) {
  await page.addInitScript((seedCarryover) => {
    const profile = {
      fullName: "",
      group: "2",
      signature: "",
      status: "fonctionnaire",
      workQuota: "full",
      baseSalary: 1801.73,
      residenceAllowance: 54.05,
      ifse: 416.66,
      carenceDay: 75,
      otherFixed: 54.05,
      pasRate: 1.7,
      netRatioFixed: 78.4,
      netRatioVariable: 86.2,
      netRatioRegime: "culture-psc",
      manualAdjustments: {
        "2026": {
          annualUsed: 0,
          rttUsed: 0,
          fractionUsed: 0,
          sundayLeaveJanJun: 0,
          sundayLeaveJulSep: 2,
          sundayLeaveOctNov: 0,
          sundayLeaveDec: 0,
        },
      },
      ...(seedCarryover
        ? {
            sundayCarryover: 1,
            sundayCarryoverYear: 2026,
            sundayCarryoverMonth: 9,
            sundayCarryoverFromYear: 2026,
            sundayCarryoverFromMonth: 6,
          }
        : {}),
    };
    localStorage.setItem("planning:e2e-pay-profile", JSON.stringify(profile));
    localStorage.setItem("planning:e2e-pay-profiles", JSON.stringify({ "2026": profile }));
  }, withSundayCarryover);
  await prepareDemo(page);
}

function currentMonthStrikeScenario(kind: "annual" | "rest", now = new Date()) {
  const group = 2;
  const dates = Array.from(
    { length: new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() },
    (_, index) => localDate(now.getFullYear(), now.getMonth(), index + 1),
  );
  // La fenêtre Grève sépare les journées déjà prises de celles à venir : les
  // deux grèves doivent tomber du même côté d’aujourd’hui pour être comptées
  // ensemble, quel que soit le jour où le test tourne.
  const today = dateKey(now);
  const match = dates.flatMap((date) =>
    Array.from({ length: 6 }, (_, index) => index + 2).map((gap) => ({ date, gap })),
  ).find(({ date, gap }) => {
    const end = addDays(date, gap);
    if (end.getMonth() !== now.getMonth()) return false;
    if (!(dateKey(end) < today || dateKey(date) > today)) return false;
    if (!isPlainWorkDay(date, group) || !isPlainWorkDay(end, group))
      return false;
    const between = Array.from({ length: gap - 1 }, (_, index) => addDays(date, index + 1));
    // Des CA posés uniquement sur des repos ne sont pas décomptés : il faut au
    // moins un jour travaillé entre les grèves pour qu’ils apparaissent au solde.
    return kind === "rest"
      ? between.every((day) => getDayInfo(day, group).kind === "off")
      : gap >= 5 &&
          between.some((day) => {
            const info = getDayInfo(day, group);
            return !info.holiday && info.kind !== "off";
          });
  });
  if (!match) throw new Error(`Aucun couple de grèves du même côté d’aujourd’hui ce mois-ci (${kind})`);
  const first = dateKey(match.date);
  const last = dateKey(addDays(match.date, match.gap));
  return {
    first,
    last,
    periods: [
      { from: first, to: first, type: "strike" },
      ...(kind === "annual"
        ? [{
            from: dateKey(addDays(match.date, 1)),
            to: dateKey(addDays(match.date, match.gap - 1)),
            type: "annual",
          }]
        : []),
      { from: last, to: last, type: "strike" },
    ],
  };
}

async function prepareStrikeContinuityDemo(page: Page, kind: "annual" | "rest", now?: Date) {
  const scenario = currentMonthStrikeScenario(kind, now);
  await page.addInitScript((periods) => {
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: `e2e-strike-continuity-${Date.now()}`,
        requestKind: "leave",
        group: 2,
        periods,
        timed: [],
      }),
    );
  }, scenario.periods);
  await prepareStrikeDemo(page);
  return scenario;
}

async function openUsefulResource(page: Page, name: "Formulaires" | "Contacts") {
  await goToSection(page, "documents");
  await expect(page.getByRole("tab", { name: /^Formulaires/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /^Contacts/ })).toBeVisible();
  await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
}

test("les documents s’ouvrent directement sur les formulaires, Contacts à côté, sur petit écran et Z Fold ouvert", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "documents");
  // Pas d'écran d'entrée : les dossiers de formulaires sont là d'emblée.
  await expect(page.getByRole("tabpanel", { name: "Formulaires" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Formulaire SAP/ })).toBeVisible();
  await expect(page.getByText("Choisir une rubrique")).toHaveCount(0);
  // Deux tuiles côte à côte (choix de l'administrateur parmi quatre
  // propositions, le 22 novembre 2026) : la tuile choisie en couleur pleine,
  // écrite en blanc, l'autre blanche ; chacune avec son dessin.
  const formsTab = page.getByRole("tab", { name: /^Formulaires/ });
  const contactsTab = page.getByRole("tab", { name: /^Contacts/ });
  await expect(formsTab).toHaveCSS("background-color", "rgb(152, 84, 56)");
  await expect(formsTab.locator("strong")).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(contactsTab).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".useful-resource-tab-mark svg")).toHaveCount(2);
  await expect(page.locator(".useful-resource-tab-art")).toHaveCount(0);
  const tabs = await page.locator(".useful-resource-tab").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(Math.abs(tabs[0].y - tabs[1].y)).toBeLessThan(2);
  expect(Math.abs(tabs[0].height - tabs[1].height)).toBeLessThan(1);
  // Chaque tuile dit ce qu'elle contient : le nombre de documents est la
  // somme de ceux des dossiers.
  const rowTotal = (word: string) => page.locator(".useful-resource-panel .resource-folder-row").evaluateAll(
    (rows, pattern) => rows.reduce((sum, row) => sum + Number(((row as HTMLElement).innerText.match(new RegExp(pattern)) ?? [0, 0])[1]), 0),
    `(\\d+) ${word}`,
  );
  const documents = await rowTotal("documents?");
  expect(documents).toBeGreaterThan(0);
  await expect(formsTab.locator("small")).toHaveText(`${documents} documents`);
  await expect(formsTab).toHaveAccessibleName(`Formulaires, ${documents} documents`);
  await expect(page.locator(".resource-folder-list > button i")).toHaveCount(0);
  await page.getByRole("button", { name: /Formulaire Expo/ }).click();
  await expect(page.locator(".useful-forms-folder-header")).toHaveCSS("background-image", "none");
  await page.getByRole("button", { name: "Revenir aux dossiers de formulaires" }).click();
  await page.getByRole("tab", { name: "Contacts" }).click();
  await expect(page.getByRole("tabpanel", { name: "Contacts" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Contacts Pompidou/ })).toBeVisible();
  // Contacts choisi : sa tuile en ocre plein, Formulaires redevenue blanche ;
  // son nombre est la somme des contacts des deux annuaires, et celui des
  // documents est gardé.
  await expect(contactsTab).toHaveCSS("background-color", "rgb(122, 97, 37)");
  await expect(formsTab).toHaveCSS("background-color", "rgb(255, 255, 255)");
  const contacts = await rowTotal("contacts?");
  expect(contacts).toBeGreaterThan(0);
  await expect(contactsTab.locator("small")).toHaveText(`${contacts} contacts`);
  await expect(formsTab.locator("small")).toHaveText(`${documents} documents`);
  // Aucun libellé coupé, même sur petit écran.
  expect(await page.locator(".useful-resource-tab-copy :is(strong, small)").evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).length)).toBe(0);
});

async function swipeMainSection(page: Page, fromX: number, toX: number) {
  const shell = page.locator(".app-shell");
  const touch = (clientX: number) => ({
    identifier: 1,
    clientX,
    clientY: 420,
    pageX: clientX,
    pageY: 420,
    screenX: clientX,
    screenY: 420,
  });
  await shell.dispatchEvent("touchstart", {
    touches: [touch(fromX)],
    changedTouches: [touch(fromX)],
  });
  await shell.dispatchEvent("touchend", {
    touches: [],
    changedTouches: [touch(toX)],
  });
}

test("le partage de planning reste lisible et privé sur tous les écrans", async ({ page }, testInfo) => {
  // Les absences de démo d'Agnès sont datées de septembre 2026.
  await page.clock.setFixedTime(new Date("2026-09-01T12:00:00"));
  await page.setViewportSize(PHONE_PROJECTS.has(testInfo.project.name) ? { width: 344, height: 882 } : { width: 1280, height: 900 });
  await prepareDemo(page);
  const referenceHeaderHeight = (await page.locator('.top-header:visible').boundingBox())!.height;
  await goToSection(page, "colleagues");

  await expect(page.locator(".deferred-section-loading")).toHaveCount(0);
  const sharingIntro = page.locator(".colleague-sharing-intro");
  await expect(sharingIntro.getByRole("heading", { name: "Planning des collègues" })).toBeVisible();
  await expect(sharingIntro.getByText("Partage privé", { exact: true })).toBeVisible();
  await expect(sharingIntro).toHaveCSS("border-left-width", accentSpine(page));
  await expect(sharingIntro).toHaveCSS("background-color", CHAPTER_TINT);
  await expect(sharingIntro).toHaveCSS("background-image", "none");
  await expect(page.getByText("Votre adresse e-mail n’est jamais affichée.")).toBeVisible();
  await expect(page.locator(".colleague-groups-directory")).toHaveCount(0);
  await expect(page.locator(".colleague-profile-card")).toBeVisible();
  const [profileNameBox, profileSaveBox] = await Promise.all([
    page.locator(".colleague-profile-field input").boundingBox(),
    page.locator(".colleague-profile-save").boundingBox(),
  ]);
  expect(profileNameBox).not.toBeNull();
  expect(profileSaveBox).not.toBeNull();
  if ((page.viewportSize()?.width ?? 1000) <= 700) {
    expect(Math.abs(profileNameBox!.y - profileSaveBox!.y)).toBeLessThanOrEqual(2);
    expect(profileSaveBox!.x).toBeGreaterThan(profileNameBox!.x);
  }
  const directoryVisibility = page.getByRole("button", { name: "Masquer mon nom dans l’annuaire" });
  await expect(directoryVisibility).toContainText("Visible");
  await directoryVisibility.click();
  await answerConfirm(page);
  await expect(page.getByRole("button", { name: "Afficher mon nom dans l’annuaire" })).toContainText("Masqué");
  await page.getByRole("button", { name: "Afficher mon nom dans l’annuaire" }).click();
  await answerConfirm(page);
  await expect(page.getByRole("button", { name: "Masquer mon nom dans l’annuaire" })).toContainText("Visible");
  const profileRow = page.locator(".colleague-profile-row");
  await expect(profileRow).toHaveCSS("border-top-width", "0px");
  await expect(profileRow).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(profileRow.locator("input")).toHaveCSS("border-top-width", "1px");
  await expect(profileRow.locator("input")).toHaveCSS("border-top-color", await cssTokenRgb(page, "--border-card"));
  const howItWorksTitle = page.getByText("Comment ça marche", { exact: true });
  await expect(howItWorksTitle).toBeVisible();
  await expect(page.locator(".colleague-how-it-works")).toHaveCSS("border-top-width", accentSpine(page));
  await expect(page.locator(".colleague-how-it-works")).toHaveCSS("background-image", "none");
  expect(parseFloat(await howItWorksTitle.evaluate((node) => getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(12.7);
  await expect(page.getByText(/Consultez les noms de l’annuaire et bloquez discrètement/)).toBeVisible();
  // L'en-tête bicolore : plus d'illustration, le titre centré dans la hauteur.
  await expect(page.locator(".top-header-colleagues .colleague-header-illustration")).toHaveCount(0);
  // La page s'ouvre sur la semaine ; on passe à la vue d'un jour.
  await expect(page.locator(".colleague-week-table")).toBeVisible();
  await page.locator(".colleague-board-mode").getByRole("button", { name: "Jour", exact: true }).click();
  const tomorrowPreview = page.locator(".colleague-tomorrow-table");
  await expect(page.locator(".colleague-tomorrow-heading").getByRole("heading", { name: /^Qui travaille demain \? \([a-zéû]+ \d{2}\/\d{2}\)$/ })).toBeVisible();
  await expect(tomorrowPreview.locator(".colleague-tomorrow-group.group-2 th")).toHaveCSS("background-color", "rgb(255, 243, 227)");
  await expect(tomorrowPreview.locator(".colleague-tomorrow-group.group-1, .colleague-tomorrow-group.group-3")).toHaveCount(0);
  await expect(tomorrowPreview.locator(".colleague-tomorrow-row").last().locator("td").first()).toHaveCSS("border-bottom-width", "0px");
  await expect(page.locator(".top-header-colleagues")).toHaveCSS("background-image", /linear-gradient/);
  await expect(page.locator(".top-header-colleagues .top-header-title h1")).toHaveText("Planning partagé");
  const [colleagueHeaderBox, colleagueTitleBox, colleagueAccountBox] = await Promise.all([
    page.locator(".top-header-colleagues").boundingBox(),
    page.locator(".top-header-colleagues .top-header-title").boundingBox(),
    page.locator(".top-header-colleagues .account-button").boundingBox(),
  ]);
  expect(Math.abs(colleagueHeaderBox!.height - referenceHeaderHeight), JSON.stringify({ referenceHeaderHeight, colleagueHeaderHeight: colleagueHeaderBox!.height })).toBeLessThanOrEqual(1);
  expect(colleagueTitleBox!.x - colleagueHeaderBox!.x).toBeLessThan(24);
  // Le titre est centré dans la hauteur de l'en-tête (à quelques pixels près).
  const titleMiddle = colleagueTitleBox!.y + colleagueTitleBox!.height / 2;
  const headerMiddle = colleagueHeaderBox!.y + colleagueHeaderBox!.height / 2;
  expect(Math.abs(titleMiddle - headerMiddle)).toBeLessThan(16);
  expect(colleagueHeaderBox!.x + colleagueHeaderBox!.width - colleagueAccountBox!.x - colleagueAccountBox!.width).toBeLessThan(26);
  expect(colleagueAccountBox!.y - colleagueHeaderBox!.y).toBeLessThan(30);
  await page.locator(".top-header-colleagues").screenshot({ path: `previews/colleague-header-${testInfo.project.name}.png` });
  await expect(page.getByRole("button", { name: "Compte" })).toBeVisible();
  await expect(page.locator(".top-header-colleagues .header-update-button")).toBeVisible();
  const shareMenu = page.getByRole("button", { name: /Partager mon planning/ });
  await expect(shareMenu).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choisir un collègue" })).toHaveCount(0);
  await shareMenu.click();
  const shareDialog = page.getByRole("dialog", { name: "Partager mon planning" });
  await expect(shareDialog).toBeVisible();
  const chooseCard = shareDialog.getByRole("heading", { name: "Choisir un collègue" }).locator("xpath=..");
  await expect(chooseCard.getByText("Agnès", { exact: true })).toBeVisible();
  await expect(chooseCard.getByText(/Envoyez votre planning au collègue de votre choix/)).toBeVisible();
  await expect(chooseCard.getByText(/Annuaire : 3 collègues/)).toBeVisible();
  await expect(chooseCard.getByRole("button", { name: "Bloquer" })).toHaveCount(3);
  await expect(chooseCard.getByRole("button", { name: "Envoyer", exact: true })).toHaveCount(2);
  await expect(chooseCard.locator(".colleague-person-row").first()).toContainText("Agnès");
  const agnesSharedRow = chooseCard.locator(".colleague-person-row").filter({ hasText: "Agnès" });
  await expect(agnesSharedRow.getByText("Planning partagé", { exact: true })).toBeVisible();
  await expect(agnesSharedRow).toHaveCSS("border-top-color", await cssTokenRgb(page, "--border-soft"));
  // « Voir » vit dans « Plannings reçus », replié par défaut.
  await expect(page.getByRole("button", { name: "Voir", exact: true, includeHidden: true })).toHaveCount(1);
  const samirRow = chooseCard.locator(".colleague-person-row").filter({ hasText: "Samir" });
  await samirRow.getByRole("button", { name: "Bloquer" }).click();
  await answerConfirm(page, false, "Bloquer Samir");
  await expect(page.getByRole("heading", { name: "Gérer mes blocages" })).toHaveCount(0);
  await samirRow.getByRole("button", { name: "Bloquer" }).click();
  await answerConfirm(page);
  await expect(page.getByRole("heading", { name: "Gérer mes blocages" })).toBeVisible();
  // Les blocages se gèrent dans la page : on referme la fenêtre pour débloquer.
  await shareDialog.getByRole("button", { name: "Fermer" }).click();
  await expect(shareDialog).toHaveCount(0);
  await expect(shareMenu).toBeFocused();
  await page.getByRole("button", { name: "Débloquer" }).click();
  await answerConfirm(page);
  await expect(page.getByRole("button", { name: "Modifier", exact: true })).toBeDisabled();
  await shareMenu.click();
  await expect(shareDialog).toBeVisible();
  const camilleRow = chooseCard.locator(".colleague-person-row").filter({ hasText: "Camille" });
  await camilleRow.getByRole("button", { name: "Envoyer", exact: true }).click();
  await answerConfirm(page, true, "Envoyer votre planning à Camille");
  const sharedRow = chooseCard.locator(".colleague-person-row").filter({ hasText: "Camille" });
  await expect(sharedRow.getByText("Planning partagé", { exact: true })).toBeVisible();
  await expect(sharedRow.getByRole("button", { name: "Arrêter la diffusion" })).toBeVisible();
  await expect(sharedRow.getByRole("button", { name: "Bloquer" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(shareDialog).toHaveCount(0);

  const receivedCard = page.locator(".colleague-received-card");
  // « Plannings reçus » est replié par défaut : on l'ouvre pour voir la liste.
  await expect(receivedCard).not.toHaveAttribute("open", "");
  await receivedCard.locator("summary").click();
  await expect(receivedCard.locator(".colleague-received-person").first()).toHaveCSS("border-left-color", await cardBorderColor(page));
  await expect(receivedCard.locator(".colleague-received-avatar").first()).toBeVisible();
  // « Qui travaille ? » ouvre la page, avant les réglages et l'annuaire.
  const dayBoard = page.locator(".colleague-day-board");
  await dayBoard.getByRole("button", { name: "Jour", exact: true }).click();
  await expect(dayBoard.getByRole("heading", { name: /^Qui travaille demain \? \([a-zéû]+ \d{2}\/\d{2}\)$/ })).toBeVisible();
  await expect(dayBoard.locator(".colleague-tomorrow-heading small")).toHaveCount(0);
  // Sur grand écran, l'aide ouvre la colonne à droite du tableau, à la même hauteur.
  expect((await dayBoard.boundingBox())!.y).toBeLessThanOrEqual((await page.locator(".colleague-how-it-works").boundingBox())!.y + 1);
  const tomorrowTable = dayBoard.locator(".colleague-tomorrow-table");
  await expect(tomorrowTable).toContainText(/Groupe 2.*Agnès.*(En salles|Accueil|Billetterie|Formation|Repos|Absence|1\/2 journée|Absence partielle)/);
  await expect(tomorrowTable.locator(".colleague-tomorrow-group.group-2")).toContainText("Groupe 2");
  // L'utilisateur figure dans la liste, dans son propre groupe.
  await expect(tomorrowTable.locator(".colleague-tomorrow-status")).toHaveCount(2);
  const selfRow = tomorrowTable.locator(".colleague-tomorrow-group.group-2 ~ .colleague-tomorrow-row.is-self");
  await expect(selfRow).toHaveCount(1);
  await expect(selfRow).not.toContainText("(vous)");
  // Deux flèches violettes font défiler les jours, sans remonter avant aujourd'hui.
  await expect(dayBoard.getByRole("button", { name: "Jour suivant" })).toHaveCSS("background-color", "rgb(114, 85, 173)");
  await dayBoard.getByRole("button", { name: "Jour suivant" }).click();
  await expect(dayBoard.getByRole("heading", { name: /^Qui travaille [a-zéû]+ \d{2}\/\d{2} \?$/ })).toBeVisible();
  await expect(tomorrowTable.locator(".colleague-tomorrow-status")).toHaveCount(2);
  const previousDay = dayBoard.getByRole("button", { name: "Jour précédent" });
  await previousDay.click();
  await previousDay.click();
  await expect(dayBoard.getByRole("heading", { name: /^Qui travaille aujourd’hui \? \([a-zéû]+ \d{2}\/\d{2}\)$/ })).toBeVisible();
  await expect(previousDay).toBeDisabled();
  // Vue semaine : une ligne par personne, sept cases lettrées, aujourd’hui souligné.
  await dayBoard.getByRole("button", { name: "Semaine", exact: true }).click();
  await expect(dayBoard.getByRole("heading", { name: /^Semaine du \d+( [a-zéû]+)? au \d+ [a-zéû]+$/ })).toBeVisible();
  const weekTable = dayBoard.locator(".colleague-week-table");
  // Les jours s'affichent sur la ligne du groupe : sept en-têtes par groupe présent.
  await expect(weekTable.locator(".colleague-tomorrow-group th.colleague-week-day")).toHaveCount(7);
  await expect(weekTable.locator(".colleague-tomorrow-group th.is-today")).toHaveCount(1);
  // La colonne du jour n'est teintée que sur les affectations, pas sur la date.
  await expect(weekTable.locator(".colleague-tomorrow-group th.is-today").first()).not.toHaveCSS("background-color", "rgb(152, 84, 56)");
  await expect(weekTable.locator("td.is-today").first()).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(weekTable.locator("tbody th[scope=row]")).toHaveText(["Mika", "Agnès"]);
  await expect(weekTable.locator("tbody .colleague-week-cell")).toHaveCount(14);
  expect(await dayBoard.locator(".colleague-week-shell").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  // Les semaines passées se consultent aussi ; « Revenir à cette semaine »
  // y ramène, et n'apparaît qu'en dehors d'elle.
  const today = dayBoard.getByRole("button", { name: "Revenir à cette semaine" });
  await expect(today).toHaveCount(0);
  const firstWeekTitle = await dayBoard.locator("#colleague-tomorrow-title").innerText();
  await dayBoard.getByRole("button", { name: "Semaine précédente" }).click();
  await expect(dayBoard.locator("#colleague-tomorrow-title")).not.toHaveText(firstWeekTitle);
  await expect(weekTable.locator(".colleague-tomorrow-group th.is-today")).toHaveCount(0);
  await today.click();
  await expect(dayBoard.locator("#colleague-tomorrow-title")).toHaveText(firstWeekTitle);
  await expect(today).toHaveCount(0);
  await dayBoard.getByRole("button", { name: "Semaine suivante" }).click();
  await expect(dayBoard.locator("#colleague-tomorrow-title")).not.toHaveText(firstWeekTitle);
  await expect(weekTable.locator(".colleague-tomorrow-group th.is-today")).toHaveCount(0);
  // Le nom d'un collègue ouvre son planning du mois ; le retour ramène au tableau.
  await weekTable.getByRole("button", { name: "Voir le planning de Agnès" }).click();
  await expect(page.getByRole("heading", { name: "Agnès", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retour à mes collègues" }).click();
  await expect(dayBoard.locator(".colleague-week-table")).toBeVisible();
  await dayBoard.getByRole("button", { name: "Jour", exact: true }).click();
  await expect(dayBoard.locator(".colleague-tomorrow-table")).toBeVisible();
  await receivedCard.getByRole("button", { name: "Voir" }).click();
  await expect(page.getByRole("heading", { name: "Agnès", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choisir un collègue" })).toHaveCount(0);
  await expect(page.getByText("Absent").first()).toBeVisible();
  await expect(page.getByText("1/2 journée · matin")).toBeVisible();
  await expect(page.locator(".colleague-day.absent").first()).toHaveCSS("background-color", "rgb(239, 171, 184)");
  await expect(page.locator(".colleague-day.half-morning")).toHaveCSS("border-top-color", "rgb(189, 73, 97)");
  await expect(page.locator(".colleague-day.outside")).toHaveCount(12);
  await expect(page.locator(".colleague-day.outside").first()).toHaveText("");
  await expect(page.locator('.colleague-day[aria-current="date"]')).toHaveCount(1);
  await expect(page.locator('.colleague-day[aria-current="date"] .colleague-today-dot')).toBeVisible();
  await expect(page.getByText("Les absences sont volontairement affichées sans leur motif.")).toBeVisible();
  // Le mois du planning partagé suit le style du vôtre : capitales espacées et flèches violettes.
  await expect(page.locator(".colleague-month-nav strong")).toHaveCSS("text-transform", "uppercase");
  await expect(page.locator(".colleague-month-nav").getByRole("button", { name: "Mois suivant" })).toHaveCSS("background-color", "rgb(114, 85, 173)");
  await expect(page.getByRole("button", { name: "Télécharger le mois" })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  const [desktopTools, desktopCalendar] = await Promise.all([
    page.locator(".colleague-planning-tools").boundingBox(),
    page.locator(".colleague-calendar").boundingBox(),
  ]);
  expect(Math.abs(desktopTools!.width - desktopCalendar!.width)).toBeLessThan(2);
  await page.setViewportSize({ width: 344, height: 882 });
  // Le planning annuel d'un collègue, absences comprises, ne se télécharge
  // plus : seuls les jours en commun restent proposés.
  await expect(page.getByRole("button", { name: "Télécharger en PDF" })).toHaveCount(0);
  await expect(page.locator(".colleague-planning-tool")).toHaveCount(1);
  await page.getByRole("button", { name: "Retour à mes collègues" }).click();
  await receivedCard.getByRole("button", { name: "Supprimer l’accès" }).click();
  await answerConfirm(page);
  await expect(receivedCard.getByText("Aucun planning partagé pour le moment.")).toBeVisible();
  await shareMenu.click();
  await sharedRow.getByRole("button", { name: "Arrêter la diffusion" }).click();
  await answerConfirm(page);
  await expect(sharedRow.getByRole("button", { name: "Envoyer", exact: true })).toBeVisible();
  await expect(sharedRow.getByText("Planning partagé", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(shareDialog).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 646, height: 904 });
  const intermediateHeader = await page.locator(".top-header-colleagues").boundingBox();
  const intermediateTitle = await page.locator(".top-header-colleagues .top-header-title").boundingBox();
  const intermediateMenu = await page.locator(".top-header-colleagues .account-button").boundingBox();
  // Le titre tient dans l'en-tête, les boutons aussi.
  expect(intermediateTitle!.y + intermediateTitle!.height).toBeLessThanOrEqual(intermediateHeader!.y + intermediateHeader!.height);
  expect(intermediateMenu!.x + intermediateMenu!.width).toBeLessThanOrEqual(intermediateHeader!.x + intermediateHeader!.width);
  const titleCover = await page.evaluate(() => {
    // Le défilement doux de la page laisserait l’en-tête hors de l’écran au moment de la mesure.
    window.scrollTo({ top: 0, behavior: "instant" });
    const title = document.querySelector(".top-header-colleagues .top-header-title h1")!.getBoundingClientRect();
    const hit = document.elementFromPoint(title.left + 4, title.top + title.height / 2);
    return { onTop: Boolean(hit?.closest(".top-header-title")), element: hit ? `${hit.tagName}.${hit.className}` : "aucun" };
  });
  expect(titleCover.onTop, titleCover.element).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 900, height: 1000 });
  const openScreenHeader = await page.locator(".top-header-colleagues").boundingBox();
  const openScreenMenu = await page.locator(".top-header-colleagues .account-button").boundingBox();
  expect(openScreenHeader!.height).toBeLessThanOrEqual(240);
  expect(openScreenHeader!.x + openScreenHeader!.width - openScreenMenu!.x - openScreenMenu!.width).toBeLessThan(90);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 });
  // « Partager mon planning » puis les plannings reçus s'empilent, de même largeur.
  const [shareWideBox, receivedWideBox] = await Promise.all([
    page.locator(".colleague-share-open").boundingBox(),
    page.locator(".colleague-received-card").boundingBox(),
  ]);
  expect(Math.abs(receivedWideBox!.width - shareWideBox!.width)).toBeLessThanOrEqual(1);
  expect(receivedWideBox!.y).toBeGreaterThan(shareWideBox!.y + shareWideBox!.height);
  const desktopHeader = await page.locator(".top-header-colleagues").boundingBox();
  expect(desktopHeader!.height).toBeLessThanOrEqual(240);
  await goToSection(page, "home");
  const desktopReferenceHeader = await page.locator('.top-header:visible').boundingBox();
  expect(Math.abs(desktopHeader!.height - desktopReferenceHeader!.height), JSON.stringify({ desktopReferenceHeight: desktopReferenceHeader!.height, colleagueHeight: desktopHeader!.height })).toBeLessThanOrEqual(1);
});

test("l’aide au partage reste dépliée, puis les réglages s’ouvrent depuis le nom en tête de page", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "colleagues");

  // « Comment ça marche » n'a plus de bouton : ses trois étapes sont toujours affichées.
  await expect(page.locator(".colleague-how-toggle")).toHaveCount(0);
  await expect(page.getByText(/Consultez les noms de l’annuaire et bloquez discrètement/)).toBeVisible();
  await expect(page.locator(".colleague-settings-disclosure")).toHaveCount(0);

  await goToSection(page, "home");
  await goToSection(page, "colleagues");

  // Une fois inscrit, votre nom reste en tête de page, en bandeau compact d'une ligne ;
  // l'aide et le profil s'ouvrent dans une fenêtre, depuis « Modifier ».
  const compactIntro = page.locator(".colleague-sharing-intro");
  await expect(compactIntro).toHaveClass(/is-compact/);
  expect((await compactIntro.boundingBox())!.height).toBeLessThan(80);
  const identity = page.locator(".colleague-identity");
  await expect(identity).toContainText("Votre nom dans l’annuaire");
  await expect(identity).toContainText("Mika");
  await expect(identity.locator(".colleague-identity-status")).toHaveText("Visible");
  // La pastille « Visible » est aussi l'interrupteur : elle masque le nom de
  // l'annuaire, puis le rend de nouveau visible.
  await identity.getByRole("button", { name: "Visible dans l’annuaire : masquer mon nom" }).click();
  await answerConfirm(page, true, "Masquer votre nom dans l’annuaire");
  await expect(identity.locator(".colleague-identity-status")).toHaveText("Masqué");
  await identity.getByRole("button", { name: "Masqué dans l’annuaire : afficher mon nom" }).click();
  await answerConfirm(page, true, "Rendre « Mika » visible dans l’annuaire");
  await expect(identity.locator(".colleague-identity-status")).toHaveText("Visible");
  await expect(page.locator(".colleague-settings-disclosure")).toHaveCount(0);
  await expect(page.locator(".colleague-profile-card")).toHaveCount(0);
  const edit = page.getByRole("button", { name: "Modifier mon nom dans l’annuaire" });
  await edit.click();
  const settings = page.getByRole("dialog", { name: "Réglages du partage" });
  await expect(settings.locator(".colleague-profile-card")).toBeVisible();
  await expect(settings.locator(".colleague-profile-field input")).toHaveValue("Mika");
  await expect(settings.getByText(/Consultez les noms de l’annuaire et bloquez discrètement/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await expect(edit).toBeFocused();
  // Le tableau précède « Partager mon planning » : dessous sur téléphone, à
  // sa droite sur grand écran ; l'ancienne liste repliée a disparu.
  const [boardBox, shareBox] = await Promise.all([
    page.locator(".colleague-day-board").boundingBox(),
    page.locator(".colleague-share-open").boundingBox(),
  ]);
  if ((page.viewportSize()?.width || 0) >= 1100) {
    expect(shareBox!.x).toBeGreaterThan(boardBox!.x + boardBox!.width);
    expect(Math.abs(shareBox!.y - boardBox!.y)).toBeLessThanOrEqual(1);
  } else {
    expect(shareBox!.y).toBeGreaterThan(boardBox!.y + boardBox!.height);
  }
  await expect(page.locator(".colleague-more-list")).toHaveCount(0);
});

test("un échange proposé par un collègue s’accepte d’un geste et s’inscrit dans le planning", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("planning:e2e-demo-enabled", "1");
    localStorage.setItem("planning:guide-seen-v1:demo", "1");
  });
  await page.goto("/?demo-exchange-request=1");
  const dialog = page.getByRole("dialog", { name: "Camille Durand vous propose un échange" });
  // \p{L} et non \w : la date suit le jour où le parcours tourne, et \w ne
  // reconnaît pas le « é » de « décembre », « février » ou « août ».
  await expect(dialog).toContainText(/Vous travaillez à sa place le \p{L}+ \d+ \p{L}+ 2\d{3}, de 10 h à 18 h\./u);
  await expect(dialog).toContainText("Camille Durand vous remplace le");
  await dialog.getByRole("button", { name: "Accepter", exact: true }).click();
  await expect(dialog).toBeHidden();
  // L'échange est dans le planning, sans rien ressaisir.
  await expect(page.getByRole("heading", { name: "Mes échanges" })).toBeVisible();
  const card = page.locator(".work-exchange-list article").first();
  await expect(card.locator("header")).toContainText("Camille DurandGroupe 1");
  await expect(card.locator("li.exchange-return p")).toContainText("Vous la remplacez");
  await expect(card.locator("li.exchange-given p")).toContainText("Camille Durand vous remplace");
  // La carte occupe toute la largeur de l'encadré, même sur grand écran.
  const listBox = await page.locator(".work-exchange-list").first().boundingBox();
  const cardBox = await card.boundingBox();
  expect(Math.abs(cardBox!.width - listBox!.width)).toBeLessThan(1);
});

test("une invitation acceptée propose le partage en retour", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("planning:e2e-demo-enabled", "1");
    localStorage.setItem("planning:guide-seen-v1:demo", "1");
  });
  await page.goto("/?demo-share-invitation=1");
  await expect(page.getByRole("dialog", { name: /Agnès souhaite partager son planning/ })).toBeVisible();

  await page.getByRole("button", { name: "Accepter", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /Partager aussi votre planning avec Agnès/ })).toBeVisible();
  await page.getByRole("button", { name: "Partager en retour" }).click();
  await expect(page.getByRole("dialog", { name: "Votre planning a bien été envoyé" })).toBeVisible();
  await expect(page.getByText("Agnès pourra désormais consulter votre planning.")).toBeVisible();
  await page.getByRole("button", { name: "Terminer" }).click();
  // Le titre de la rubrique, pas n'importe quel titre : « Planning des
  // collègues » est aussi le titre de la carte d'introduction, et les deux
  // coexistent une fois la section posée.
  await expect(page.locator(".top-header h1")).toHaveText("Planning partagé");
});

test("une demi-journée reste le prochain jour travaillé et y est précisée", async ({ page }) => {
  const nextWork = nextAttendanceDay(new Date(), 2, (key) => GRAND_PALAIS_EXCEPTIONAL_CLOSURES.some((item) => item.date === key));
  if (!nextWork) throw new Error("Aucun prochain jour travaillé trouvé");
  const nextWorkKey = dateKey(nextWork);
  await page.addInitScript((date) => {
    localStorage.setItem("planning:demo-completed-request-v1", JSON.stringify({
      requestId: "e2e-next-work-half-day",
      requestKind: "leave",
      group: 2,
      profile: { workQuota: "full" },
      periods: [],
      timed: [{ type: "half", date, start: "09:00", end: "13:30" }],
    }));
  }, nextWorkKey);
  await prepareDemo(page);

  const nextWorkKind = getDayInfo(nextWork, 2).kind;
  const closureLabel = nextWorkKind === "training" ? "Formation · " : "";
  const coGroups = coWorkingGroupsForDate(nextWork, 2);
  const groupLabel = coGroups.length === 1
    ? ` · Avec le groupe ${coGroups[0]}`
    : coGroups.length > 1
      ? ` · Avec les groupes ${coGroups.join(" et ")}`
      : nextWorkKind === "work"
        ? " · Sans autre groupe programmé"
        : "";
  // La date en bas à droite et le détail à gauche.
  await expect(page.locator(".today-next-work strong")).toHaveText(nextWorkDayLabel(nextWork));
  await expect(page.locator(".today-next-work .today-block-note")).toHaveText(`${closureLabel}1/2 journée matin${groupLabel}`);
});

test("Aujourd’hui conserve le groupe pendant la demi-journée travaillée", async ({ page }) => {
  const searchStart = localDate(2026, 8, 1);
  const workDay = Array.from({ length: 40 }, (_, index) => addDays(searchStart, index))
    .find((date) => isPlainWorkDay(date, 2) && coWorkingGroupsForDate(date, 2).length > 0);
  if (!workDay) throw new Error("Aucune journée commune trouvée");
  const colleagueGroup = coWorkingGroupsForDate(workDay, 2)[0];
  await page.clock.setFixedTime(workDay);
  await page.addInitScript((date) => {
    localStorage.setItem("planning:demo-completed-request-v1", JSON.stringify({
      requestId: "e2e-today-half-day",
      requestKind: "leave",
      group: 2,
      profile: { workQuota: "full" },
      periods: [],
      timed: [{ type: "half", date, start: "13:30", end: "20:30" }],
    }));
  }, dateKey(workDay));
  await prepareDemo(page);
  await expect(page.locator(".today-status strong")).toContainText("1/2 journée après-midi");
  await expect(page.locator(".today-status small")).toHaveText(`Avec le groupe ${colleagueGroup}`);
});

test("l’accueil met en avant l’étape suivante de la mise en route ; la frise en choisit une autre, et chaque étape se refuse ou se reprend", async ({ page }) => {
  await prepareDemo(page);
  const year = new Date().getFullYear();
  const setup = page.locator(".home-setup-checklist");
  await expect(setup).toHaveCount(1);
  await expect(setup.getByRole("heading", { name: "Mise en route" })).toBeVisible();
  const ring = setup.getByRole("progressbar", { name: "Étapes terminées" });
  await expect(ring).toHaveAttribute("aria-valuetext", /^\d sur 4$/);
  // La frise garde les quatre étapes, dans l'ordre.
  await expect(setup.locator(".home-setup-steps li")).toHaveCount(4);
  await expect(setup.locator(".home-setup-steps li").first()).toContainText("Groupe");
  await expect(setup.locator(".home-setup-steps")).toContainText(/Groupe.*Profil.*Fériés.*Bulletin/);
  // L'alerte ambre disait la même chose à un autre endroit : elle a disparu.
  await expect(page.locator(".important-alert")).toHaveCount(0);
  await expect(setup).toHaveCSS("margin-top", "12px");
  // La carte montre l'étape à faire ; la frise en met une autre à sa place.
  const next = setup.locator(".home-setup-next");
  const holidayStep = setup.getByRole("button", { name: new RegExp(`^Jours fériés ${year} : \\d+ à choisir$`) });
  await holidayStep.click();
  await expect(next).toContainText(`Jours fériés ${year}`);
  await expect(next).toContainText(/\d+ à choisir/);
  await expect(holidayStep).toHaveAttribute("aria-current", "step");
  // Écartée, l'étape prend un tiret dans la frise et la carte passe à la
  // suivante ; touchée de nouveau, elle se reprend.
  await setup.getByRole("button", { name: `Ne pas remplir : Jours fériés ${year}` }).click();
  await expect(setup.locator(".home-setup-steps li.skipped")).toContainText("Fériés");
  await expect(next).not.toContainText(`Jours fériés ${year}`);
  await setup.getByRole("button", { name: `Jours fériés ${year} : Pas maintenant` }).click();
  await expect(next).toContainText("Étape 3 · pas maintenant");
  // Au clavier, la main reste sur le bouton, qui redevient « Pas maintenant ».
  await setup.getByRole("button", { name: `Reprendre : Jours fériés ${year}` }).focus();
  await page.keyboard.press("Enter");
  await expect(setup.getByRole("button", { name: `Ne pas remplir : Jours fériés ${year}` })).toBeFocused();
  await expect(setup.locator(".home-setup-steps li.skipped")).toHaveCount(0);
  // Toutes écartées l'une après l'autre : la mise en route disparaît.
  for (let step = 0; step < 4; step += 1) {
    const decline = setup.getByRole("button", { name: /^Ne pas remplir : / });
    if (await decline.count()) await decline.click();
  }
  await expect(setup).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  await expect(page.locator(".home-setup-checklist")).toHaveCount(0);
});

test("« Bulletin de paie » ouvre la vérification repliée de Ma paie", async ({ page }) => {
  await prepareDemo(page);
  const setup = page.locator(".home-setup-checklist");
  await setup.getByRole("button", { name: /^Bulletin de paie : / }).click();
  await setup.getByRole("button", { name: "Ajouter : Bulletin de paie" }).click();
  await expect(page.locator(".top-header h1")).toHaveText("Ma paie");
  // La vérification est repliée d'ordinaire : l'invitation l'ouvre et y mène.
  await expect(page.getByRole("button", { name: "Vérifier le bulletin" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "Vérifier mon bulletin" })).toBeInViewport();
});

test("la quotité propose trois choix sans 3/4 temps, et la mise en route ramène à l’accueil une fois chaque étape renseignée", async ({ page }) => {
  await prepareDemo(page);
  const year = new Date().getFullYear();
  const setup = page.locator(".home-setup-checklist");
  await setup.getByRole("button", { name: /^Profil de calcul : / }).click();
  await setup.getByRole("button", { name: "Renseigner : Profil de calcul" }).click();
  await expect(page.locator(".top-header h1")).toHaveText("Ma paie");

  const profile = page.locator("#pay-profile-settings");
  await profile.getByRole("button", { name: "Choisir la quotité de travail" }).click();
  const quotaOptions = page.locator(".choice-picker-menu [role='option']");
  await expect(quotaOptions).toHaveText(["Temps plein", "Temps partiel 80 %", "Mi-temps"]);
  await page.getByRole("option", { name: "Temps partiel 80 %" }).click();

  await profile.getByRole("button", { name: "Choisir le statut" }).click();
  await page.getByRole("option", { name: "Fonctionnaire" }).click();
  await profile.getByRole("button", { name: "Enregistrer le profil" }).click();

  // Retour direct sur l'accueil avec les étapes restantes à renseigner.
  await expect(page.locator(".top-header h1")).toHaveText("Accueil");
  await expect(setup).toBeVisible();
  await expect(setup.getByRole("progressbar", { name: "Étapes terminées" })).toHaveAttribute("aria-valuetext", "2 sur 4");
  await expect(setup.locator(".home-setup-steps li.done").filter({ hasText: "Profil" })).toHaveCount(1);

  // Même retour automatique une fois tous les jours fériés de l'année choisis.
  await setup.getByRole("button", { name: new RegExp(`^Jours fériés ${year} : `) }).click();
  await setup.getByRole("button", { name: new RegExp(`^Choisir : Jours fériés ${year}$`) }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Primes et jours fériés");
  const holidaySection = page.locator("#holiday-choices");
  const pendingCount = await holidaySection.locator(".holiday-pay-options").count();
  expect(pendingCount).toBeGreaterThan(0);
  for (let i = 0; i < pendingCount; i += 1) {
    await holidaySection.locator(".holiday-pay-options").first().locator("button").first().click();
  }
  await expect(page.locator(".top-header h1")).toHaveText("Accueil");
  await expect(setup).toBeVisible();
  await expect(setup.getByRole("progressbar", { name: "Étapes terminées" })).toHaveAttribute("aria-valuetext", "3 sur 4");
  await expect(setup.locator(".home-setup-steps li.done")).toHaveCount(3);
});

test("sans horaires enregistrés, les heures d’une récupération restent à saisir", async ({ page }) => {
  await prepareDemo(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Récupération/ }).click();
  await chooseRequestDuration(page.locator("#request-panel"), /En heures/);
  await pickWorkDay(page);

  // Mieux vaut une saisie à faire qu'une heure inventée qu'on oublierait de
  // corriger : les champs restent vides tant que le profil n'en donne pas.
  const hours = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await expect(hours.getByLabel("Heure de début — heures")).toHaveValue("");
  await expect(hours.getByLabel("Heure de fin — heures")).toHaveValue("");
});

test("une ligne inconnue du bulletin demande si elle est fixe ou ponctuelle", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  // Un bulletin PDF minimal : ses fragments de texte, ligne par ligne.
  const tokens = [
    "Juin 2026",
    "1.00", "300.00", "Traitement de Base", "1855.88", "1855.88",
    "1.00", "455.10", "Prime nouvelle", "40.00", "40.00",
    "CUMUL BRUT", "1895.88",
  ];
  const pdf = ["%PDF-1.4", "stream", ...tokens.map((token) => `(${token}) Tj`), "endstream", "%%EOF"].join("\n");
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "bulletin-juin.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf, "latin1") });
  // La question se pose dans l'application, avec ses deux réponses nommées.
  const question = page.getByRole("alertdialog", { name: "Une ligne que l’application ne connaît pas" });
  await expect(question).toContainText("« Prime nouvelle » : 40,00");
  await question.getByRole("button", { name: "Élément fixe" }).click();
  await expect(page.getByText(/Prime nouvelle \(40,00\s€, ajoutée aux autres éléments fixes\)/)).toBeVisible();
});

test("une page s'ajoute après coup au bulletin déjà vérifié", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  const pdf = (tokens: string[]) => Buffer.from(["%PDF-1.4", "stream", ...tokens.map((token) => `(${token}) Tj`), "endstream", "%%EOF"].join("\n"), "latin1");
  page.on("dialog", (dialog) => void dialog.dismiss());
  // Première page : le traitement et le cumul brut.
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "page-1.pdf", mimeType: "application/pdf", buffer: pdf(["Juin 2026", "1.00", "300.00", "Traitement de Base", "1855.88", "1855.88", "CUMUL BRUT", "1855.88"]) });
  const addPage = page.locator(".payslip-add-page");
  await expect(addPage).toContainText("Ajouter une page");
  await expect(page.locator(".payslip-read-values")).not.toContainText("net avant impôt");
  // Seconde page, ajoutée après coup : le net rejoint la même lecture.
  await addPage.locator("input").setInputFiles({ name: "page-2.pdf", mimeType: "application/pdf", buffer: pdf(["Juin 2026", "NET A PAYER AVANT IMPOT", "1500.00"]) });
  await expect(page.locator(".payslip-read-values")).toContainText("1 500,00");
  await expect(page.locator(".payslip-read-values")).toContainText("1 855,88");
});

test("deux bulletins vérifiés à deux visites différentes affinent les taux net", async ({ page }) => {
  // Un vrai compte (hors démo), resté connecté ; le serveur est simulé et
  // garde le profil de paie d'une visite à l'autre, comme le ferait le compte.
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ sub: "u-taux", email: "agent@example.test", exp })}.signature`;
  await page.addInitScript(({ accessToken, expiresAt }) => {
    localStorage.setItem("gotrue.user", JSON.stringify({
      id: "u-taux",
      email: "agent@example.test",
      url: `${location.origin}/.netlify/identity`,
      audience: "",
      token: { access_token: accessToken, token_type: "bearer", expires_in: 3600, refresh_token: "r1", expires_at: expiresAt * 1000 },
    }));
    localStorage.setItem("planning:install-notice-dismissed-v1", "1");
    document.cookie = `nf_jwt=${accessToken}; path=/`;
  }, { accessToken: token, expiresAt: exp });
  let profile: Record<string, unknown> = { full_name: "", group: "2", signature: "", status: "fonctionnaire", work_quota: "full" };
  const profileSaves: Array<Record<string, unknown>> = [];
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: { error: "Indisponible" } }));
  await page.route("**/api/calendar", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.fulfill({ json: { email: "agent@example.test", entries: [], form_profile: profile } });
      return;
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    if (body.action === "save-form-profile") {
      profileSaves.push(body);
      const samples = body.payslipRateSamples as Record<string, unknown> | undefined;
      if (samples)
        profile = { ...profile, payslip_rate_samples: { ...(profile.payslip_rate_samples as object | undefined), ...samples } };
      const removed = body.removePayslipRateSamples as string[] | undefined;
      if (removed)
        profile = { ...profile, payslip_rate_samples: Object.fromEntries(Object.entries(profile.payslip_rate_samples as object).filter(([period]) => !removed.includes(period))) };
    }
    await route.fulfill({ json: { ok: true, form_profile: profile } });
  });
  page.on("dialog", (dialog) => void dialog.dismiss());
  // Un bulletin PDF minimal : le traitement, le cumul brut et le net avant
  // impôt. Les primes (cumul brut moins traitement) diffèrent d'un mois à
  // l'autre : 444,12 € en septembre, 744,12 € en juillet.
  const payslip = (month: string, gross: string, net: string) => Buffer.from([
    "%PDF-1.4", "stream",
    ...[month, "1.00", "300.00", "Traitement de Base", "1855.88", "1855.88", "CUMUL BRUT", gross, "NET A PAYER AVANT IMPOT", net]
      .map((token) => `(${token}) Tj`),
    "endstream", "%%EOF",
  ].join("\n"), "latin1");
  // Les champs repris ne se listent plus : les taux se lisent dans ce que
  // la lecture envoie au compte, puis dans « Profil et réglages ».
  const lastSave = () => profileSaves.at(-1) ?? {};

  // Première visite : septembre seul. Ses montants sont gardés dans le
  // compte, et les deux taux de départ (79,41 % et 89,92 %) se calent déjà
  // ensemble sur son net : 1 800 € pour 1 873,11 € attendus, soit −3,9 %.
  await page.goto("/");
  await goToSection(page, "pay");
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "bulletin-septembre.pdf", mimeType: "application/pdf", buffer: payslip("Septembre 2026", "2300.00", "1800.00") });
  await expect(page.locator(".payslip-read-values")).toContainText(/net avant impôt 1.800,00.€/);
  await expect.poll(() => lastSave().netRatioFixedBp).toBe(7631);
  const hint = page.getByRole("region", { name: "Pour un net encore plus juste" });
  await expect(hint).toContainText("calés sur ce seul bulletin");
  await expect(hint).toContainText("lors d’une prochaine visite");
  expect(profileSaves.at(-1)?.payslipRateSamples).toEqual({
    "2026-09": { year: 2026, month: 8, gross: 2300, netBeforeTax: 1800, baseSalary: 1855.88 },
  });
  expect(profileSaves.at(-1)).toMatchObject({ netRatioFixedBp: 7631, netRatioVariableBp: 8641, netRatioRegime: "culture-psc" });

  // Seconde visite, après rechargement : juillet s'ajoute à septembre, gardé
  // dans le compte, et ses primes différentes séparent enfin les deux taux.
  await page.reload();
  await goToSection(page, "pay");
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "bulletin-juillet.pdf", mimeType: "application/pdf", buffer: payslip("Juillet 2026", "2600.00", "2040.00") });
  await expect.poll(() => lastSave().netRatioFixedBp).toBe(7784);
  expect(profileSaves.at(-1)).toMatchObject({ netRatioFixedBp: 7784, netRatioVariableBp: 8000, netRatioRegime: "culture-psc" });
  await expect(page.getByRole("region", { name: "Pour un net encore plus juste" })).toHaveCount(0);

  // Un bulletin mal lu, rangé sous août : son net ne ressemble à rien. Il
  // est gardé, mais écarté du calcul : les taux ne bougent pas.
  const savesBeforeAugust = profileSaves.length;
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "bulletin-aout.pdf", mimeType: "application/pdf", buffer: payslip("Août 2026", "2300.00", "1300.00") });
  await expect.poll(() => profileSaves.length).toBeGreaterThan(savesBeforeAugust);
  expect(profileSaves.at(-1)).toMatchObject({ netRatioFixedBp: 7784, netRatioVariableBp: 8000 });
  // Le profil montre les bulletins qui calent les taux ; celui d'août se retire.
  await page.locator(".pay-bulletin-shortcut", { hasText: "Profil et réglages" }).click();
  const elements = page.locator(".pay-elements-card");
  if ((await elements.locator(".payslip-rate-samples").count()) === 0)
    await elements.getByRole("button", { name: /^(Voir|À compléter)$/ }).click();
  const samplesList = page.getByRole("region", { name: "Bulletins qui calent vos taux" });
  await expect(samplesList.locator("li")).toHaveCount(3);
  await expect(samplesList).toContainText("Précision constatée sur 2 bulletins");
  await expect(samplesList).toContainText("1 bulletin écarté : il ne concorde pas avec les autres.");
  await expect(samplesList.locator("li.rejected")).toContainText("Août 2026");
  await expect(samplesList.locator("li.rejected")).toContainText(/−\d+ % vs taux du statut · écarté/);
  await samplesList.getByRole("button", { name: "Retirer le bulletin de août 2026" }).click();
  await page.getByRole("alertdialog", { name: "Retirer le bulletin de août 2026 ?" }).getByRole("button", { name: "Retirer" }).click();
  await expect(samplesList.locator("li")).toHaveCount(2);
  await expect(samplesList).not.toContainText("Août 2026");
  expect(profileSaves.at(-1)).toMatchObject({ removePayslipRateSamples: ["2026-08"], netRatioFixedBp: 7784, netRatioVariableBp: 8000 });
});

/** Une photo de bulletin dessinée : les lignes données, en grand, sur une
 *  feuille blanche assez grande pour ne pas être jugée « trop petite ». */
async function payslipPhoto(page: Page, lines: string[]) {
  const base64 = await page.evaluate((text) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2100;
    canvas.height = 2800;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "700 72px Arial";
    text.forEach((line, index) => context.fillText(line, 120, 220 + index * 210));
    return canvas.toDataURL("image/png").split(",")[1];
  }, lines);
  return { name: `IMG_${lines.length}.png`, mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
}

test("un bulletin photographié se lit page après page, et ne conclut qu’une fois entier", async ({ page }) => {
  test.setTimeout(180_000);
  await prepareDemo(page);
  await goToSection(page, "pay");
  // Les valeurs lues se confirment dans une fenêtre de l'application.
  const photoValues = page.getByRole("alertdialog", { name: "Valeurs lues sur la photo" });
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  // Le bouton photo ouvre l'appareil ; il annonce la page 1.
  const camera = page.locator(".payslip-guide-step").first().locator(".payslip-photo-drop input");
  await expect(camera).toHaveAttribute("capture", "environment");
  await expect(page.locator(".payslip-guide-step").first()).toContainText("Un bulletin fait deux pages");
  await camera.setInputFiles(await payslipPhoto(page, ["BULLETIN DE PAIE", "Septembre 2026", "Traitement de Base 1 855,88", "IFSE 415,00", "CUMUL BRUT 2 962,07"]));
  // Page 1 lue : la période et le brut s'affichent, la page 2 est attendue,
  // et rien n'a encore été demandé ni conclu.
  const nextPage = page.getByRole("status", { name: "Page 2 du bulletin" });
  await analyseAnyway(page, nextPage);
  await expect(nextPage).toContainText("Rubriques lues · il manque la page du net", { timeout: 90_000 });
  await expect(page.locator(".payslip-detected-period")).toContainText("septembre 2026");
  await expect(page.locator(".payslip-read-values")).toContainText("2 962,07 €");
  await expect(page.getByRole("region", { name: "Que voulez-vous faire ?" })).toHaveCount(0);
  await expect(photoValues).toHaveCount(0);
  // Page 2 : le net rejoint la lecture, les valeurs sont confirmées une
  // seule fois, et la vérification se conclut.
  await nextPage.locator(".payslip-photo-drop input").setInputFiles(await payslipPhoto(page, ["Septembre 2026", "NET A PAYER AVANT IMPOT 2 311,42"]));
  await analyseAnyway(page, photoValues);
  await expect(photoValues).toBeVisible({ timeout: 90_000 });
  // Les espaces de « 1 855,88 € » sont insécables : on ne les épelle pas.
  await expect(photoValues).toContainText(/Traitement de base : 1.855,88.€/);
  await photoValues.getByRole("button", { name: "Enregistrer dans mon profil" }).click();
  await expect(page.getByRole("region", { name: "Que voulez-vous faire ?" })).toBeVisible({ timeout: 30_000 });
  await expect(nextPage).toHaveCount(0);
  await expect(photoValues).toHaveCount(0);
  await expect(page.locator(".payslip-read-values")).toContainText("2 962,07 €");
  await expect(page.locator(".payslip-read-values")).toContainText("2 311,42 €");
});

/** Une photo de bulletin entier, comme une feuille bien cadrée : le mois,
 *  les rubriques en colonnes (code et libellé, base, taux, montant), puis au
 *  pied les totaux et la case du net. */
async function payslipSheetPhoto(page: Page, month: string, rows: Array<[string, string[]]>, footer: { totals: string[]; net: string }) {
  const base64 = await page.evaluate(({ month, rows, footer }) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2100;
    canvas.height = 2800;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "700 46px Arial";
    context.fillText(month, 1400, 160);
    context.font = "38px Arial";
    const columns = [1330, 1570, 1810, 2010];
    const numbers = (values: string[], y: number, from = 0) => values.forEach((value, index) => {
      context.fillText(value, columns[from + index] - context.measureText(value).width, y);
    });
    rows.forEach(([label, values], index) => {
      const y = 300 + index * 68;
      context.fillText(label, 110, y);
      // Un total seul (« CUMUL BRUT ») s'écrit dans la colonne « A payer ».
      numbers(values, y, values.length === 1 ? 2 : 0);
    });
    const bottom = 300 + rows.length * 68 + 90;
    numbers(footer.totals, bottom, 2);
    context.font = "700 40px Arial";
    context.fillText("NET A PAYER AVANT IMPOT", 1280, bottom + 120);
    context.font = "38px Arial";
    context.fillText("EN EUROS", 1300, bottom + 190);
    context.font = "700 40px Arial";
    context.fillText(footer.net, 1760, bottom + 190);
    return canvas.toDataURL("image/png").split(",")[1];
  }, { month, rows, footer });
  return { name: "bulletin.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") };
}

test("une photo que le calcul prouve s’enregistre sans rien demander, et le bulletin est contrôlé", async ({ page }) => {
  test.setTimeout(180_000);
  await prepareDemo(page);
  await goToSection(page, "pay");
  // Le profil, ouvert pour y lire la quotité après la lecture du bulletin.
  await page.getByRole("button", { name: "Profil et réglages" }).click();
  const payProfile = page.locator(".pay-dashboard-profile-slot .pay-profile-settings");
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  // Le premier bloc dit ce que fait chaque bouton, et que rien n'est envoyé.
  const choose = page.locator(".payslip-guide-step").first();
  await expect(choose).toContainText("dans n’importe quel ordre");
  await expect(choose).toContainText("rien n’est envoyé");
  await expect(choose.locator(".payslip-file-drop")).toContainText("Choisir des photos ou un PDF");
  await expect(choose.locator(".payslip-photo-drop")).toContainText("Prendre le bulletin en photo");
  // Le bulletin d'une contractuelle à 80 % : brut 2 466,52 €, 519,03 € de
  // cotisations, 68,10 € de Navigo, 99,00 € de titres repas, net 1 916,59 €.
  await choose.locator(".payslip-file-drop input").setInputFiles(await payslipSheetPhoto(page, "Octobre 2026", [
    ["300.00 Traitement de Base", ["2500.00", "0.85714", "2142.85"]],
    ["308.00 Indemnité de Résidence", ["2142.85", "3.00", "64.29"]],
    ["454.02 Indem trav dominical régulier", ["89.59", "1.00", "89.59"]],
    ["639.54 Aide employeur options MGEN", ["5.00", "1.00", "5.00"]],
    ["CUMUL BRUT", ["2301.73"]],
    ["674.00 Cotisation vieillesse", ["2301.73", "6.90", "158.82"]],
    ["675.00 Cotis vieillesse déplafonnée", ["2301.73", "0.40", "9.21"]],
    ["751.00 Cotisation IRCANTEC Tranche A", ["2301.73", "2.80", "64.45"]],
    ["794.28 MGEN part individuelle forfaitaire", ["67.02", "20.00", "13.40"]],
    ["794.29 MGEN part individuelle solidaire", ["2301.73", "0.70", "16.11"]],
    ["797.00 C.S.G. Déductible", ["2294.96", "6.80", "156.06"]],
    ["798.00 Remboursement Dette Sociale", ["2294.96", "0.50", "11.47"]],
    ["799.00 Cont. Sociale généralisée", ["2294.96", "2.40", "55.08"]],
    ["823.22 Forfait Navigo TZ mensuel", ["68.10", "1.00", "68.10"]],
    ["870.02 Titres repas carte", ["4.95", "20.00", "-99.00"]],
    ["884.70 PAS prélèvement à la source", ["1917.19", "0.00", "0.00"]],
  ], { totals: ["2270.83", "484.60"], net: "1786.23" }));
  // La lecture se prouve : le brut est la somme des lignes, le net se
  // retrouve au centime. Aucune fenêtre ne s'ouvre, ni avant ni après.
  const audit = page.getByRole("list", { name: "Contrôle du bulletin" });
  await expect(audit).toBeVisible({ timeout: 120_000 });
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.locator(".payslip-detected-period")).toContainText("octobre 2026");
  await expect(page.locator(".payslip-read-values")).toContainText(/brut 2.301,73.€ · net avant impôt 1.786,23.€/);
  await expect(audit).toContainText("Lecture vérifiée par le calcul");
  await expect(audit).toContainText(/Le net se retrouve au centime : brut − 484,60.€ de cotisations \+ 68,10.€ remboursés − 99,00.€ de titres repas\./);
  await expect(audit).toContainText("Cotisations aux taux légaux");
  await expect(audit).toContainText(/vieillesse 6,90.% \+ 0,40.% · IRCANTEC 2,80.% · CSG 6,80.% \+ 2,40.% · CRDS 0,50.%/);
  await expect(audit).toContainText("Indemnité de résidence : 3 % du traitement");
  await expect(audit).toContainText("Temps partiel à 80 %");
  // Le profil n'avait pas de quotité : il prend d'office celle du bulletin
  // (payé aux 6/7, soit 80 %), et rien n'est à proposer.
  await expect(payProfile.getByRole("button", { name: "Choisir la quotité de travail" })).toContainText("Temps partiel 80 %");
  await expect(page.getByRole("button", { name: /Passer ma quotité/ })).toHaveCount(0);
  // Les montants du bulletin sont dans le profil, sans confirmation.
  await expect(page.getByRole("region", { name: "Que voulez-vous faire ?" })).toBeVisible();
  // Et les prochaines paies se voient mois par mois.
  await page.getByRole("button", { name: "Voir mes prochaines paies" }).click();
  await expect(page.getByRole("heading", { name: "L’année en un coup d’œil" })).toBeVisible();
});

test("devant un écart du bulletin, le geste qui l’explique est proposé : passer en fonctionnaire", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  // Le profil se dit contractuel…
  await page.getByRole("button", { name: "Profil et réglages" }).click();
  const payProfile = page.locator(".pay-dashboard-profile-slot .pay-profile-settings");
  await payProfile.getByRole("button", { name: "Choisir le statut" }).click();
  await page.getByRole("option", { name: "Contractuel" }).click();
  await expect(payProfile.getByRole("button", { name: "Choisir le statut" })).toContainText("Contractuel");
  // … et le bulletin porte une IFSE (avec le forfait des dimanches, que
  // l'estimation attend chaque mois).
  const tokens = [
    "Septembre 2026",
    "1.00", "300.00", "Traitement de Base", "1855.88", "1855.88",
    "1.00", "454.02", "Indem trav dominical régulier", "89.59", "89.59",
    "0.00", "641.28", "IFSE", "416.66", "416.66",
    "CUMUL BRUT", "2362.13",
    "NET A PAYER AVANT IMPOT", "1870.00",
  ];
  const pdf = ["%PDF-1.4", "stream", ...tokens.map((token) => `(${token}) Tj`), "endstream", "%%EOF"].join("\n");
  page.on("dialog", (dialog) => void dialog.dismiss());
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "bulletin-septembre.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf, "latin1") });
  const choices = page.getByRole("region", { name: "D’où vient l’écart" });
  await expect(choices).toContainText("IFSE ou CIA sur le bulletin");
  await expect(choices).toContainText("Un contractuel n’en perçoit pas");
  await choices.getByRole("button", { name: "Passer mon statut en Fonctionnaire" }).click();
  // Le statut change ; l'IFSE, que le profil contractuel n'avait pas
  // retenue, devient à son tour un écart avec son geste : l'enregistrer.
  await expect(payProfile.getByRole("button", { name: "Choisir le statut" })).toContainText("Fonctionnaire");
  await expect(choices).not.toContainText("IFSE ou CIA sur le bulletin");
  await expect(choices).toContainText("IFSE : 416,66 € de plus que prévu");
  await choices.getByRole("button", { name: "Enregistrer 416,66 € dans le profil" }).click();
  // Plus aucune ligne en cause : l'IFSE suit le bulletin.
  await expect(page.locator(".payslip-gap-result")).toBeVisible();
  await expect(page.locator(".payslip-gap-result")).not.toContainText("IFSE");
});

test("relire un bulletin mal lu retire le report de dimanches que la première lecture avait provoqué", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await goToSection(page, "pay");
  page.on("dialog", (dialog) => void dialog.dismiss());
  const pdf = (tokens: string[]) => Buffer.from(["%PDF-1.4", "stream", ...tokens.map((token) => `(${token}) Tj`), "endstream", "%%EOF"].join("\n"), "latin1");
  const october = ["Octobre 2026", "1.00", "300.00", "Traitement de Base", "1855.88", "1855.88"];
  const footer = ["CUMUL BRUT", "2600.00", "NET A PAYER AVANT IMPOT", "2100.00"];
  const adjustment = page.locator(".payslip-import-adjustment");
  // Première lecture, sans la ligne des dimanches : la paie d'octobre les
  // attendait, ils sont reportés sur décembre.
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "octobre.pdf", mimeType: "application/pdf", buffer: pdf([...october, ...footer]) });
  await expect(adjustment).toContainText(/dimanches? non payés? retirés? automatiquement du net d’octobre et reportés? sur décembre/);
  const reported = Number(/(\d+) dimanche/.exec(await adjustment.innerText())![1]);
  expect(reported).toBeGreaterThan(0);
  // Le mois n'en attend plus aucun : aucun dimanche n'est en cause.
  const result = page.locator(".payslip-gap-result");
  await expect(result).toBeVisible();
  await expect(result).not.toContainText("dimanche");
  // Relu, le bulletin paie bien ces dimanches : le report disparaît, et le
  // mois les attend de nouveau, payés.
  await page.locator(".payslip-file-drop input").setInputFiles({ name: "octobre-relu.pdf", mimeType: "application/pdf", buffer: pdf([
    ...october, "Indemnité trav. dom > 10 dim", "54.93", (reported * 54.93).toFixed(2), ...footer,
  ]) });
  await expect(adjustment).toContainText(`Le report de ${reported} dimanche${reported > 1 ? "s" : ""} d’octobre vers décembre, venu d’une lecture précédente, est retiré : ce bulletin les paie.`);
  // Face à l'estimation d'avant la relecture, ces dimanches sont en plus ;
  // la ligne dit qu'ils sont déjà pris en compte.
  await expect(result.locator("li").filter({ hasText: "dimanche" })).toContainText("report retiré : ce bulletin les paie");
});

test("une seule photo, déclarée complète, se vérifie telle quelle", async ({ page }) => {
  test.setTimeout(150_000);
  await prepareDemo(page);
  await goToSection(page, "pay");
  const photoValues = page.getByRole("alertdialog", { name: "Valeurs lues sur la photo" });
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await page.locator(".payslip-file-drop input").setInputFiles(await payslipPhoto(page, ["BULLETIN DE PAIE", "Septembre 2026", "Traitement de Base 1 855,88", "CUMUL BRUT 2 962,07"]));
  const nextPage = page.getByRole("status", { name: "Page 2 du bulletin" });
  await analyseAnyway(page, nextPage);
  await expect(nextPage).toBeVisible({ timeout: 90_000 });
  await nextPage.getByRole("button", { name: "Il n’y a pas d’autre page" }).click();
  await expect(photoValues).toBeVisible({ timeout: 30_000 });
  await photoValues.getByRole("button", { name: "Enregistrer dans mon profil" }).click();
  await expect(page.getByRole("region", { name: "Que voulez-vous faire ?" })).toBeVisible({ timeout: 30_000 });
  await expect(nextPage).toHaveCount(0);
  await expect(photoValues).toHaveCount(0);
});

test("une photo de bulletin est reconnue localement", async ({ page }) => {
  test.setTimeout(120_000);
  await prepareDemo(page);
  await goToSection(page, "pay");

  const imageBase64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1800;
    canvas.height = 1300;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "700 58px Arial";
    [
      "BULLETIN DE PAIE",
      "Septembre 2026",
      "Traitement de Base 1 855,88",
      "IFSE 415,00",
      "CUMUL BRUT 2 962,07",
      "NET A PAYER AVANT IMPOT 2 311,42",
    ].forEach((line, index) => context.fillText(line, 90, 150 + index * 170));
    return canvas.toDataURL("image/png").split(",")[1];
  });

  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  const photoInput = page.locator(".payslip-file-drop input");
  await expect(photoInput).toHaveAttribute("accept", /image\/jpeg/);
  await expect(photoInput).toHaveAttribute("multiple", "");
  await expect(page.getByText(/choisissez les 2 photos ensemble/)).toHaveCount(0);
  await photoInput.setInputFiles({
    name: "bulletin-photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(imageBase64, "base64"),
  });
  // Aucun avertissement avant la lecture. Cette photo ne porte pas les
  // rubriques qui permettraient de la prouver par le calcul : les valeurs
  // lues se confirment dans la fenêtre de l'application.
  const photoValues = page.getByRole("alertdialog", { name: "Valeurs lues sur la photo" });
  await expect(photoValues).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("alertdialog", { name: "La lecture risque d’être moins fiable" })).toHaveCount(0);
  await expect(photoValues).toContainText("Le calcul n’a pas pu confirmer cette lecture. Comparez ces valeurs à votre bulletin");
  await photoValues.getByRole("button", { name: "Enregistrer dans mon profil" }).click();

  await expect(page.locator(".payslip-detected-period")).toContainText("septembre 2026", { timeout: 90_000 });
  await expect(page.locator(".payslip-read-values")).toContainText("2 962,07 €");
  const payMonthNavigation = page.locator(".pay-bulletin-month");
  await payMonthNavigation.getByRole("button", { name: "Mois suivant" }).click();
  await expect(page.locator("#pay-dashboard-title")).toHaveText("Octobre 2026");
  await expect(page.locator(".payslip-detected-period")).toHaveCount(0);
  await expect(page.locator(".payslip-read-values")).toHaveCount(0);
  await expect(page.getByText(/champs remplis : Traitement de base/)).toHaveCount(0);
  await payMonthNavigation.getByRole("button", { name: "Mois précédent" }).click();
  await expect(page.locator("#pay-dashboard-title")).toHaveText("Septembre 2026");
  await expect(page.locator(".payslip-detected-period")).toContainText("septembre 2026");
  const decision = page.getByRole("region", { name: "Que voulez-vous faire ?" });
  await decision.getByRole("button", { name: /^(C’est normal : corriger ma paie|Tout est juste : valider)/ }).click();
  const greenCheck = page.getByRole("button", { name: "Revoir la vérification de septembre 2026" });
  await expect(greenCheck).toBeVisible();
  await expect(page.locator(".payslip-gap-result")).toHaveCount(0);
  await expect(page.locator(".payslip-detected-period")).toHaveCount(0);

  // « C'est une erreur » : l'anomalie est gardée et le courrier s'ouvre.
  await greenCheck.click();
  await decision.getByRole("button", { name: /^(C’est une erreur|Signaler une anomalie) : proposition de courrier/ }).click();
  const letter = page.getByRole("dialog", { name: "Écrire à ma hiérarchie" });
  await expect(letter).toBeVisible();
  await expect(letter.getByLabel("Destinataire")).toHaveValue("Service des ressources humaines");
  await expect(letter.getByRole("article", { name: "Aperçu du courrier" })).toContainText("Objet : écart sur mon bulletin de paie de septembre 2026");
  await letter.getByLabel("Un mot de votre part (facultatif)").fill("Merci de votre retour.");
  const paper = letter.getByRole("article", { name: "Aperçu du courrier" });
  await expect(paper).toContainText("Merci de votre retour.");
  // Le texte se réécrit, mot compris, et part tel quel.
  await letter.getByRole("button", { name: "Modifier le texte" }).click();
  const text = letter.getByRole("textbox", { name: "Texte du courrier" });
  await expect(text).toHaveValue(/Merci de votre retour\./);
  await text.fill(`${await text.inputValue()}\n\nJe joins l’état de service.`);
  await letter.getByRole("button", { name: "Voir le courrier" }).click();
  await expect(paper).toContainText("Je joins l’état de service.");
  const download = page.waitForEvent("download");
  await letter.getByRole("button", { name: "Télécharger le PDF" }).click();
  expect((await download).suggestedFilename()).toBe("courrier-bulletin-2026-09.pdf");
  await letter.getByRole("button", { name: "Fermer" }).click();
  await expect(letter).toHaveCount(0);
  // Le courrier se rouvre depuis l'anomalie gardée, avec le mot écrit.
  const savedAttention = page.getByRole("region", { name: "Résultat du bulletin signalé" });
  await expect(savedAttention.getByRole("img", { name: "Anomalie signalée pour septembre 2026" })).toHaveText("✓");
  const anomalyDetails = savedAttention.locator(".payslip-anomaly-details");
  await expect(anomalyDetails).not.toHaveAttribute("open", "");
  await anomalyDetails.locator("summary").click();
  await expect(anomalyDetails).toContainText("Votre mot : Merci de votre retour.");
  await anomalyDetails.getByRole("button", { name: "Voir le courrier" }).click();
  await expect(paper).toContainText("Je joins l’état de service.");
  await expect(letter.getByRole("button", { name: "Revenir au texte proposé" })).toBeVisible();
});

test("les commandes de l’en-tête reçoivent le toucher sur chaque page, malgré le titre", async ({ page }) => {
  await prepareDemo(page);
  // Le titre s'étend sur toute la largeur de l'en-tête : un essai de clic
  // (sans cliquer) vérifie que rien ne recouvre la mise à jour ni le compte.
  for (const section of ["home", "leave", "pay", "documents", "program", "colleagues"] as const) {
    await goToSection(page, section);
    await expect(page.locator(".top-header")).toBeVisible();
    await page.getByRole("button", { name: /Vérifier les mises à jour|Faire la mise à jour/ }).click({ trial: true });
    await page.getByRole("button", { name: "Compte" }).click({ trial: true });
  }
});

test("menu, contact administrateur, paie et PDF restent accessibles", async ({ page }) => {
  await prepareDemo(page);
  await expect(page.locator(".deferred-section-loading")).toHaveCount(0);
  const headerHeight = () => page.locator(".top-header").evaluate((node) => node.getBoundingClientRect().height);
  const expectHeaderWidth = async (locator: ReturnType<typeof page.locator>) => {
    const [headerBox, categoryBox] = await Promise.all([
      page.locator(".top-header").boundingBox(),
      locator.boundingBox(),
    ]);
    expect(headerBox).not.toBeNull();
    expect(categoryBox).not.toBeNull();
    expect(Math.abs(categoryBox!.x - headerBox!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(categoryBox!.width - headerBox!.width)).toBeLessThanOrEqual(1);
  };
  const homeHeaderHeight = await headerHeight();
  await expect(page.locator(".top-header .header-update-button")).toHaveAttribute("aria-label", "Vérifier les mises à jour");
  const accountButton = page.getByRole("button", { name: "Compte" });
  await accountButton.click();
  // La recherche de mise à jour n'est pas dans le menu du compte : elle vit
  // dans l'en-tête.
  await expect(page.locator(".account-menu-identity")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Se déconnecter" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Vérifier les mises à jour" })).toHaveCount(0);
  const accountPanelBox = await page.getByRole("menu").boundingBox();
  const headerBoxWithMenu = await page.locator(".top-header").boundingBox();
  expect(accountPanelBox!.y + accountPanelBox!.height).toBeGreaterThan(headerBoxWithMenu!.y + headerBoxWithMenu!.height);
  expect(await page.getByRole("menu").evaluate((node) => getComputedStyle(node.closest(".top-header")!).overflow)).toBe("visible");
  // Les outils de l'ancien menu ☰ ont rejoint le compte : Mes données et,
  // pour l'administrateur, la messagerie interne.
  const accountMenu = page.getByRole("menu");
  await expect(accountMenu.getByRole("menuitem", { name: "Mes données" })).toBeVisible();
  const adminContact = accountMenu.getByRole("menuitem", { name: /^Messagerie interne/ });
  await expect(adminContact).toBeVisible();
  await expect(adminContact).toHaveCSS("background-image", "none");
  await expect(accountMenu.getByRole("menuitem", { name: /Mode d’emploi/ })).toHaveCount(0);
  await accountButton.click();
  await expect(page.getByRole("button", { name: "Ouvrir le menu principal" })).toHaveCount(0);

  await goToSection(page, "leave");
  await expect(page.locator(".top-header h1")).toHaveText("Congés et récupérations");
  // L'en-tête bicolore : deux aplats, plus d'œuvre derrière le titre.
  const leaveHeader = page.locator(".top-header-leave");
  expect(await leaveHeader.evaluate((header) => getComputedStyle(header).backgroundImage)).toContain("linear-gradient");
  expect(await leaveHeader.evaluate((header) => getComputedStyle(header, "::before").display)).toBe("none");
  expect(Math.abs((await headerHeight()) - homeHeaderHeight)).toBeLessThan(0.5);
  await expect(page.getByRole("heading", { name: "Gérer mes récupérations et demandes" })).toHaveCount(0);
  const leaveTools = page.locator(".leave-tools-area");
  const leavePrimaryAction = page.locator(".leave-primary-action-bar");
  await expectHeaderWidth(leavePrimaryAction);
  const leavePrimaryButton = leavePrimaryAction.getByRole("button", { name: /Poser un congé/ });
  await expect(leavePrimaryButton).toBeVisible();
  await expect(leavePrimaryButton).toHaveClass(/planning-leave-action/);
  await expectHeaderWidth(page.locator(".leave-balances-direct"));
  const [primaryActionBox, balancesBox] = await Promise.all([
    leavePrimaryAction.boundingBox(),
    page.locator(".leave-balances-direct").boundingBox(),
  ]);
  expect(primaryActionBox).not.toBeNull();
  expect(balancesBox).not.toBeNull();
  expect(balancesBox!.y - primaryActionBox!.y - primaryActionBox!.height).toBeGreaterThanOrEqual(13);
  await expectHeaderWidth(leaveTools);
  await expect(leaveTools).toHaveCSS("border-top-width", accentSpine(page));
  const toolTiles = leaveTools.locator(".leave-secondary-grid > .leave-tool-tile");
  await expect(toolTiles).toHaveCount(3);
  for (const index of [0, 1, 2]) await expect(toolTiles.nth(index)).toHaveCSS("border-left-width", "1px");
  // Chaque tuile ouvre sa rubrique dans une fenêtre, où elle n'a pas de cadre
  // propre ; « Retour » ramène au menu.
  const toolWindow = page.locator(".leave-tool-window");
  await toolTiles.nth(0).click();
  await expect(toolWindow.locator(".overtime-balance-card")).toBeVisible();
  await expect(toolWindow.locator(".overtime-balance-card")).toHaveCSS("border-top-width", "0px");
  await closeLeaveTool(page);
  await toolTiles.nth(1).click();
  await expect(toolWindow.locator(".mecenat-balance-card")).toBeVisible();
  await expect(toolWindow.locator(".mecenat-balance-card")).toHaveCSS("border-top-width", "0px");
  await closeLeaveTool(page);
  await toolTiles.nth(2).click();
  await expect(toolWindow.locator(".cet-section-static")).toBeVisible();
  await closeLeaveTool(page);

  await goToSection(page, "pay");
  const payScreen = page.getByRole("region", { name: "Ma paie", exact: true });
  await expect(payScreen).toBeVisible();
  await expect(payScreen).toHaveCSS("animation-name", "none");
  await expect(page.locator(".deferred-section-loading")).toHaveCount(0);
  await expectHeaderWidth(payScreen);
  const payHeader = page.locator(".top-header-pay");
  await expect(payHeader.locator(".notification-button")).toHaveCount(0);
  // L'en-tête bicolore ; le titre est légèrement descendu, au milieu.
  expect(await payHeader.evaluate((header) => getComputedStyle(header).backgroundImage)).toContain("linear-gradient");
  expect(await payHeader.evaluate((header) => getComputedStyle(header, "::before").display)).toBe("none");
  const titleTransform = await payHeader.locator(".top-header-title").evaluate((node) => getComputedStyle(node).transform);
  // Sur téléphone, le titre se pose sous les commandes, sans décalage.
  if ((page.viewportSize()?.width ?? 1000) <= 600) expect(titleTransform).toBe("none");
  else expect(titleTransform).not.toBe("none");
  expect(await payScreen.evaluate((node) => getComputedStyle(node).backgroundImage)).not.toContain("pay-art.jpg");
  await expect(payScreen.locator(".pay-bulletin-month h2")).toHaveText(new RegExp(`^[a-zûéèàôîç]+ ${new Date().getFullYear()}$`, "i"));
  await expect(payScreen.locator(".pay-bulletin-hero").getByText("Net estimé", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "À vérifier" })).toHaveCount(0);
  await expect(payScreen.locator(".pay-dashboard-checks")).toHaveCount(0);
  await expect(payScreen.locator(".pay-allowances-shortcut")).toHaveCount(0);
  const allowancesLink = page.getByRole("button", { name: /^Primes et jours fériés/ });
  await expect(allowancesLink).toBeVisible();
  const allowancesLinkPadding = await allowancesLink.evaluate((node) => getComputedStyle(node).paddingLeft);
  expect(Number.parseFloat(allowancesLinkPadding)).toBeGreaterThanOrEqual(12);
  await expect(page.getByRole("button", { name: /^Détail du calcul/ })).toBeVisible();
  await expect(payScreen.locator(".pay-bulletin-hero")).toHaveCSS("border-left-width", "1px");
  // Vérification, profil et réglages restent repliés derrière deux boutons.
  await expect(page.getByRole("heading", { name: "Vérifier mon bulletin" })).toBeHidden();
  // « Vérifier le bulletin » propose aussitôt le PDF ou les photos, sans
  // fenêtre intermédiaire : la vérification ne paraît qu'avec un fichier.
  const payslipChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Vérifier le bulletin" }).click();
  await payslipChooser;
  await expect(page.getByRole("heading", { name: "Vérifier mon bulletin" })).toBeHidden();
  // « Profil · réglages » déplie d'emblée le profil de paie.
  await page.getByRole("button", { name: "Profil et réglages" }).click();
  const profileSummary = payScreen.locator(".pay-profile-summary");
  await expect(profileSummary).toBeVisible();
  await expect(profileSummary.locator(".pay-profile-symbol")).toBeVisible();
  await expect(profileSummary).toHaveAttribute("aria-expanded", "true");
  await expect(payScreen.locator(".pay-profile-settings-grid")).toBeVisible();
  await profileSummary.click();
  await expect(profileSummary).toHaveAttribute("aria-expanded", "false");
  await expect(payScreen.locator(".pay-profile-open-copy")).toHaveText(/Profil complet|À compléter/);
  // Les éléments de paie suivent le profil, sans volet de plus à ouvrir.
  await expect(payScreen.locator(".pay-elements-card")).toBeVisible();
  await expect(payScreen.getByRole("button", { name: /Affiner les valeurs manuellement/ })).toHaveCount(0);
  await expect(payScreen.getByRole("button", { name: /déclarer.*heures supplémentaires/i })).toHaveCount(0);
  if ((page.viewportSize()?.width ?? 1000) <= 720) {
    const dashboardWidth = await payScreen.locator(".pay-dashboard").evaluate((node) => node.getBoundingClientRect().width);
    expect(dashboardWidth).toBeLessThanOrEqual(page.viewportSize()!.width);
    // Le mois au centre, une flèche de chaque côté.
    const [previousBox, monthTitleBox, nextBox, monthCardBox] = await Promise.all([
      payScreen.locator(".pay-bulletin-month").getByRole("button", { name: "Mois précédent" }).boundingBox(),
      payScreen.locator(".pay-bulletin-month h2").boundingBox(),
      payScreen.locator(".pay-bulletin-month").getByRole("button", { name: "Mois suivant" }).boundingBox(),
      payScreen.locator(".pay-bulletin-month").boundingBox(),
    ]);
    expect(previousBox!.x + previousBox!.width).toBeLessThan(monthTitleBox!.x);
    expect(nextBox!.x).toBeGreaterThan(monthTitleBox!.x + monthTitleBox!.width);
    expect(monthCardBox!.height).toBeLessThanOrEqual(120);
  }
  expect(Math.abs((await headerHeight()) - homeHeaderHeight)).toBeLessThan(0.5);

  await openPlanningPdf(page);
  await expect(page.getByRole("heading", { name: "Télécharger les plannings (PDF et agenda)" })).toBeVisible();
  const pdfScreen = page.locator(".pdf-download-screen");
  expect(await pdfScreen.evaluate((node) => getComputedStyle(node).backgroundImage)).not.toContain("pdf-art.jpg");
  await expect(pdfScreen).toHaveCSS("border-top-color", await cssTokenRgb(page, "--border-card"));
  await expect(pdfScreen.locator("> .native-screen-heading")).toHaveCSS("background-image", /linear-gradient/);
  // Plus d’étapes numérotées : bandeau de réglages, grille 2×2 des PDF et bandeau Agenda.
  await expect(pdfScreen.locator(".pdf-step-number")).toHaveCount(0);
  await expect(pdfScreen.locator(".pdf-quick-setting")).toHaveCount(3);
  await expect(pdfScreen.locator(".pdf-doc-group h3")).toHaveText(["Plannings PDF à imprimer", "Agenda téléphone"]);
  await expect(pdfScreen.locator(".pdf-doc")).toHaveCount(5);
  const vacationSwitch = pdfScreen.getByRole("switch", { name: "Vacances scolaires sur le PDF" });
  await expect(vacationSwitch).toHaveAttribute("aria-checked", "false");
  await vacationSwitch.click();
  await expect(vacationSwitch).toHaveAttribute("aria-checked", "true");
  await expect(pdfScreen.locator(".pdf-doc-group-meta-accent")).toContainText("avec vacances");
  await vacationSwitch.click();
  await expect(vacationSwitch).toHaveAttribute("aria-checked", "false");
  await expect(pdfScreen).not.toContainText("Pour faciliter les échanges sur jours fériés");
  // Les quatre PDF en grille 2×2, puis le bandeau dédié de l’agenda téléphone.
  await expect(pdfScreen.locator(".pdf-doc strong")).toHaveText([
    "Mon planning avec mes congés",
    "Mon planning sans congés",
    "Planning des 3 groupes",
    "Fériés travaillés par groupe",
    "Mon agenda téléphone",
  ]);
  const icsDownload = page.waitForEvent("download");
  await pdfScreen.getByRole("button", { name: /^Mon agenda téléphone/ }).click();
  expect((await icsDownload).suggestedFilename()).toMatch(/^planning-\d{4}-groupe-2\.ics$/);
  await expect(pdfScreen.getByRole("button", { name: /^Mon planning sans congés/ })).toContainText("Groupe 2 · le cycle de travail seul");
  // Le groupe se choisit d'un toucher parmi trois pastilles. Il ne sert qu'au
  // PDF : votre planning avec congés reste celui du groupe 2.
  const groupPills = pdfScreen.getByRole("group", { name: "Groupe du PDF" });
  await expect(groupPills.getByRole("button")).toHaveText(["1", "2", "3"]);
  await expect(groupPills.getByRole("button", { name: "Groupe 2" })).toHaveAttribute("aria-pressed", "true");
  await groupPills.getByRole("button", { name: "Groupe 3" }).click();
  await expect(groupPills.getByRole("button", { name: "Groupe 3" })).toHaveAttribute("aria-pressed", "true");
  await expect(pdfScreen.locator(".pdf-doc-selected strong")).toHaveText("Planning du groupe 3, sans congés");
  await expect(pdfScreen.locator(".pdf-doc-selected")).toContainText("Groupe 3 · le cycle de travail seul");
  // La carte du groupe prend la couleur du groupe choisi (orange pour le 3).
  await expect(pdfScreen.locator(".pdf-doc-selected .pdf-doc-download")).toHaveCSS("color", "rgb(202, 119, 43)");
  await expect(pdfScreen.getByRole("button", { name: /^Mon planning avec mes congés/ })).toContainText("Groupe 2 · vos congés et absences");
  await groupPills.getByRole("button", { name: "Groupe 2" }).click();
  await expect(pdfScreen.getByRole("button", { name: /^Mon planning sans congés/ })).toBeVisible();
  // L'année se choisit en pastilles, comme le groupe : trois années à partir
  // de l'année en cours, la choisie en plein.
  const yearPills = pdfScreen.getByRole("group", { name: "Année du PDF" });
  const firstPdfYear = Math.max(2026, new Date().getFullYear());
  await expect(yearPills.locator(":scope > button")).toHaveText([String(firstPdfYear), String(firstPdfYear + 1), String(firstPdfYear + 2)]);
  await expect(yearPills.getByRole("button", { name: "Autre année du PDF" })).toHaveText("Plus");
  await expect(yearPills.getByRole("button", { name: String(firstPdfYear) })).toHaveAttribute("aria-pressed", "true");
  await yearPills.getByRole("button", { name: String(firstPdfYear + 1) }).click();
  await expect(yearPills.getByRole("button", { name: String(firstPdfYear + 1) })).toHaveAttribute("aria-pressed", "true");
  await expect(pdfScreen.locator(".pdf-doc-group-meta-accent")).toHaveText(new RegExp(`^${firstPdfYear + 1}`));
  // Au-delà, « Plus » ouvre la liste des années suivantes.
  await yearPills.getByRole("button", { name: "Autre année du PDF" }).click();
  await page.getByRole("listbox", { name: "Autre année du PDF" }).getByRole("option", { name: String(firstPdfYear + 4) }).click();
  await expect(yearPills.getByRole("button", { name: "Autre année du PDF" })).toHaveText(String(firstPdfYear + 4));
  await expect(pdfScreen.locator(".pdf-doc-group-meta-accent")).toHaveText(new RegExp(`^${firstPdfYear + 4}`));
  await yearPills.getByRole("button", { name: String(firstPdfYear) }).click();
  await expect(yearPills.getByRole("button", { name: String(firstPdfYear) })).toHaveAttribute("aria-pressed", "true");
  // Six années à partir de l’année en cours.
  const holidayFirstYear = Math.max(2026, new Date().getFullYear());
  await expect(pdfScreen.getByRole("button", { name: /^Fériés travaillés par groupe/ })).toContainText(`${holidayFirstYear}–${holidayFirstYear + 5} · pour échanger un férié entre groupes`);
  // Les 4 PDF forment une grille 2×2 équilibrée, suivie du bandeau Agenda
  // pleine largeur ; aucun débordement.
  const docBoxes = await pdfScreen.locator(".pdf-doc").evaluateAll((docs) => docs.map((doc) => doc.getBoundingClientRect().toJSON()));
  expect(Math.abs(docBoxes[0].y - docBoxes[1].y)).toBeLessThanOrEqual(2);
  expect(docBoxes[1].x).toBeGreaterThan(docBoxes[0].x + docBoxes[0].width - 1);
  expect(docBoxes[2].y).toBeGreaterThan(docBoxes[0].y + docBoxes[0].height - 1);
  expect(Math.abs(docBoxes[2].y - docBoxes[3].y)).toBeLessThanOrEqual(2);
  expect(docBoxes[3].x).toBeGreaterThan(docBoxes[2].x + docBoxes[2].width - 1);
  expect(docBoxes[4].y).toBeGreaterThan(docBoxes[2].y + docBoxes[2].height - 1);
  expect(docBoxes[4].width).toBeGreaterThan(docBoxes[0].width * 1.5);
  const settingBoxes = await pdfScreen.locator(".pdf-quick-setting").evaluateAll((tiles) => tiles.map((tile) => tile.getBoundingClientRect().toJSON()));
  if ((page.viewportSize()?.width || 0) <= 720) {
    expect(settingBoxes[1].y).toBeGreaterThan(settingBoxes[0].y + settingBoxes[0].height - 1);
    expect(Math.abs(settingBoxes[1].y + settingBoxes[1].height / 2 - (settingBoxes[2].y + settingBoxes[2].height / 2))).toBeLessThanOrEqual(2);
  } else {
    expect(Math.abs(settingBoxes[0].y + settingBoxes[0].height / 2 - (settingBoxes[2].y + settingBoxes[2].height / 2))).toBeLessThanOrEqual(2);
  }
  expect(await pdfScreen.evaluate((screen) => screen.scrollWidth <= screen.clientWidth + 1)).toBe(true);
  expect(Math.abs((await headerHeight()) - homeHeaderHeight)).toBeLessThan(0.5);
});

test("la messagerie interne reste privée, compacte et utilisable avec une photo", async ({ page }) => {
  await prepareDemo(page);
  await expect(page.locator(".top-header").getByRole("status", { name: "1 message non lu" })).toHaveText("1");
  await (await openAccountMenu(page)).getByRole("menuitem", { name: /^Messagerie interne/ }).click();

  await expect(page.getByRole("heading", { name: "Messages reçus" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Camille Dupont" })).toBeVisible();
  await expect(page.locator(".feedback-message-detail").getByText("Ce message d’exemple montre")).toBeVisible();
  await page.locator(".feedback-message-list button").first().click();
  const adminActions = page.locator(".feedback-admin-actions");
  await expect(adminActions.locator("button")).toHaveText(["Marquer comme résolu", "Envoyer la réponse", "Effacer"]);
  const actionBoxes = await adminActions.locator("button").evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    return { left: box.left, top: box.top };
  }));
  expect(Math.max(...actionBoxes.map(({ top }) => top)) - Math.min(...actionBoxes.map(({ top }) => top))).toBeLessThan(2);
  expect(actionBoxes[0].left).toBeLessThan(actionBoxes[1].left);
  expect(actionBoxes[1].left).toBeLessThan(actionBoxes[2].left);
  await page.getByPlaceholder("Écrivez le message qui apparaîtra sur son compte…").fill("Merci, cette amélioration sera ajoutée.");
  await page.getByRole("button", { name: "Envoyer la réponse" }).click();
  await expect(page.getByRole("region", { name: "Réponses déjà envoyées" }).getByText("Merci, cette amélioration sera ajoutée.")).toBeVisible();
  await page.getByRole("button", { name: "Marquer comme résolu" }).click();
  await answerConfirm(page, true, "Marquer ce message comme résolu ?");
  await expect(page.getByText("✓ Résolu")).toBeVisible();
  await expect(page.getByText("Envoyer un retour")).toHaveCount(0);
  await page.getByRole("button", { name: "Effacer", exact: true }).click();
  await answerConfirm(page, true, "Effacer définitivement ce message ?");
  await expect(page.getByText("Aucun message pour le moment.")).toBeVisible();

  await page.goto("/?local-test=1&preview-feedback-role=user&feedback=compose");
  await expect(page.getByRole("heading", { name: "Une idée à partager ?" })).toBeVisible();
  await expect(page.getByLabel("Nom affiché")).toHaveCount(0);
  await expect(page.getByText("Aucun nom à saisir")).toHaveCount(0);
  await expect(page.getByText("De quoi s’agit-il ?")).toHaveCount(0);
  await page.getByPlaceholder("Expliquez votre idée ou ce qui s’est passé…").fill("Le bouton de test ne répond plus sur mobile.");
  await page.getByLabel("Rester anonyme").check();
  await page.locator('.feedback-photo-field input[type="file"]').setInputFiles("public/favicon-48.png");
  await expect(page.getByAltText("Photo jointe")).toBeVisible();
  await page.getByRole("button", { name: "Envoyer le message" }).click();
  await expect(page.getByRole("heading", { name: "Merci, votre message est bien arrivé." })).toBeVisible();
  await expect(page.getByText("Une alerte apparaîtra dans l’application")).toBeVisible();
  await page.getByRole("button", { name: "Terminer" }).click();
  const userMenu = await openAccountMenu(page);
  await expect(userMenu.getByRole("menuitem", { name: /Écrire à l’administrateur/ })).toHaveCount(0);
  await expect(userMenu.getByRole("menuitem", { name: /Messagerie interne/ })).toHaveCount(0);
  await expect(userMenu.getByText("Aide rapide", { exact: true })).toHaveCount(0);

  await page.goto("/?local-test=1&preview-feedback-role=user&demo-feedback-reply=1");
  const privateReply = page.getByRole("alertdialog", { name: "Vous avez reçu une réponse" });
  await expect(privateReply).toBeVisible();
  await expect(privateReply.getByText("Merci pour votre message.")).toBeVisible();
  const replyBox = await privateReply.boundingBox();
  const viewport = page.viewportSize()!;
  expect(Math.abs((replyBox!.x + replyBox!.width / 2) - viewport.width / 2)).toBeLessThan(8);
  expect(Math.abs((replyBox!.y + replyBox!.height / 2) - viewport.height / 2)).toBeLessThan(2);
});

test("le mode sombre désactivé ne revient pas en ouvrant une autre rubrique", async ({ page }) => {
  await prepareDemo(page);
  const accountButton = page.getByRole("button", { name: /^Compte/ });
  const themeSwitch = page.getByRole("menuitemcheckbox", { name: /Mode sombre/ });
  await accountButton.click();
  await themeSwitch.click();
  await expect(page.locator("#planning-dark-theme")).toHaveCount(1);
  await themeSwitch.click();
  await expect(themeSwitch).toHaveAttribute("aria-checked", "false");
  await accountButton.click();
  await expect(page.locator("#planning-dark-theme")).toHaveCount(0);

  // Chaque rubrique chargée à la demande apporte sa propre feuille de style :
  // aucune ne doit ranimer la conversion sombre.
  for (const section of ["pay", "colleagues", "documents", "program", "leave"] as const) {
    await goToSection(page, section);
    await page.waitForTimeout(300);
    await expect(page.locator("#planning-dark-theme")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  }
  const bodyLuminance = await page.evaluate(() => {
    const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  });
  expect(bodyLuminance).toBeGreaterThan(0.8);
});

test("le mode sombre s’applique à toute l’application et se mémorise", async ({ page }) => {
  await prepareDemo(page);
  // Un seul interrupteur, dans le menu du compte.
  const accountButton = page.getByRole("button", { name: /^Compte/ });
  await accountButton.click();
  const themeSwitch = page.getByRole("menuitemcheckbox", { name: /Mode sombre/ });
  await expect(themeSwitch).toHaveAttribute("aria-checked", "false");
  await themeSwitch.click();
  await expect(themeSwitch).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  // La feuille sombre est dérivée des styles chargés à la volée : on attend
  // qu'elle soit posée avant de mesurer les couleurs.
  await expect(page.locator("#planning-dark-theme")).toHaveCount(1);
  await accountButton.click();

  const luminance = (rgb: string) => {
    const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  const colorsOf = (selector: string) => page.locator(selector).first().evaluate((node) => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, color: style.color };
  });
  // Fond de page et cartes sombres, textes clairs, sur plusieurs rubriques.
  expect(luminance(await page.evaluate(() => getComputedStyle(document.body).backgroundColor))).toBeLessThan(0.1);
  const overview = await colorsOf(".today-overview");
  expect(luminance(overview.background)).toBeLessThan(0.15);
  expect(luminance((await colorsOf(".today-overview-heading h2")).color)).toBeGreaterThan(0.7);
  // Dans le calendrier, un jour travaillé se distingue nettement d’un jour de repos.
  const work = await colorsOf(".calendar-grid .day.work:not(.leave-day)");
  const off = await colorsOf(".calendar-grid .day.off");
  expect(luminance(work.background) - luminance(off.background)).toBeGreaterThan(0.08);
  // Les couleurs qui disent quelque chose gardent leur teinte : un jour de congé
  // reste vif, et les cases de la vue semaine aussi.
  const leaveBackground = await page.locator(".calendar-grid").evaluate((grid) => {
    const probe = document.createElement("div");
    probe.className = "day leave-day leave-annual";
    grid.append(probe);
    const background = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return background;
  });
  expect(luminance(leaveBackground)).toBeGreaterThan(0.4);
  await goToSection(page, "colleagues");
  await page.locator(".colleague-board-mode").getByRole("button", { name: "Semaine", exact: true }).click();
  const weekCell = await colorsOf(".colleague-week-cell.work");
  expect(luminance(weekCell.background)).toBeGreaterThan(0.4);
  expect(luminance(weekCell.color)).toBeLessThan(0.4);
  // AC et BI gardent leur case inversée vert profond + encadré vert clair (non écrasée par .work).
  const onPostCell = await page.locator(".colleague-week-table").evaluate((table) => {
    const probe = document.createElement("span");
    probe.className = "colleague-week-cell work two-letters on-post";
    table.append(probe);
    const style = getComputedStyle(probe);
    const result = { background: style.backgroundColor, color: style.color, borderColor: style.borderTopColor, borderWidth: style.borderTopWidth };
    probe.remove();
    return result;
  });
  expect(luminance(onPostCell.background)).toBeLessThan(0.32);
  expect(luminance(onPostCell.color)).toBeGreaterThan(0.6);
  expect(luminance(onPostCell.borderColor)).toBeGreaterThan(0.4);
  expect(onPostCell.borderWidth).toBe("2px");
  // En vue Jour sombre, les pastilles quittent le fond clair et Accueil/Billetterie gardent leur encadré vert.
  const dayPills = await page.locator(".colleague-week-table").evaluate((table) => {
    const measure = (cls: string) => {
      const probe = document.createElement("span");
      probe.className = cls;
      table.append(probe);
      const style = getComputedStyle(probe);
      const result = { background: style.backgroundColor, color: style.color, borderColor: style.borderTopColor, borderWidth: style.borderTopWidth };
      probe.remove();
      return result;
    };
    return { work: measure("colleague-tomorrow-status work"), onPost: measure("colleague-tomorrow-status work on-post") };
  });
  expect(luminance(dayPills.work.background)).toBeLessThan(0.25);
  expect(luminance(dayPills.onPost.borderColor)).toBeGreaterThan(0.4);
  expect(dayPills.onPost.borderWidth).toBe("2px");
  await goToSection(page, "home");
  for (const section of ["leave", "pay", "program", "colleagues"] as const) {
    await goToSection(page, section);
    const chapter = page.locator(".leave-balances-direct, .pay-bulletin-hero, .grand-palais-program-panel, .colleague-received-card").first();
    await expect(chapter).toBeVisible();
    expect(luminance(await chapter.evaluate((node) => getComputedStyle(node).backgroundColor))).toBeLessThan(0.15);
  }

  // Le choix survit au rechargement, puis « Clair » rend l’apparence d’origine.
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /^Compte/ }).click();
  await page.getByRole("menuitemcheckbox", { name: /Mode sombre/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("#planning-dark-theme")).toHaveCount(0);
});

test("le menu du compte garde Mes données, l’installation et la messagerie", async ({ page }) => {
  await prepareDemo(page);

  const accountMenu = await openAccountMenu(page);
  await expect(accountMenu.getByRole("menuitem")).toHaveText([
    "−",
    "+",
    "Tester",
    /^Mon profil/,
    "Mes données",
    /^Installer l’application/,
    /^Messagerie interne/,
    "Outils administrateur",
    "Se déconnecter",
  ]);
  // La démo n'a pas de navigateur qui sache installer : l'entrée attend.
  await expect(accountMenu.getByRole("menuitem", { name: /Installer l’application/ })).toBeDisabled();

  await accountMenu.getByRole("menuitem", { name: "Mes données" }).click();
  const dataDialog = page.getByRole("dialog", { name: "Mes données" });
  await expect(dataDialog.getByText("Tout est enregistré automatiquement.")).toBeVisible();
  await expect(dataDialog.getByRole("button", { name: /Sauvegarder une copie/ })).toBeVisible();
  await expect(dataDialog.getByRole("button", { name: /Reprendre une copie/ })).toBeVisible();
});
test("le planning avec congés se génère avec les catégories d’absence", async ({ page }) => {
  const year = new Date().getFullYear();
  await page.addInitScript((targetYear) => {
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: "e2e-pdf-all-absences",
        requestKind: "leave",
        group: 2,
        periods: [
          { from: `${targetYear}-01-02`, to: `${targetYear}-01-02`, type: "annual" },
          { from: `${targetYear}-01-03`, to: `${targetYear}-01-03`, type: "strike" },
          { from: `${targetYear}-01-04`, to: `${targetYear}-01-04`, type: "cet" },
          { from: `${targetYear}-01-05`, to: `${targetYear}-01-05`, type: "other" },
        ],
        timed: [],
      }),
    );
  }, year);
  await prepareDemo(page);
  await openPlanningPdf(page);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Mon planning avec mes congés/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(
    `planning-${year}-groupe-2-avec-conges.pdf`,
  );
  await expect(page.getByRole("dialog", { name: "Que souhaitez-vous faire ?" })).toHaveCount(0);
  const holidaysDownloadPromise = page.waitForEvent("download");
  const firstHolidayYear = Math.max(2026, new Date().getFullYear());
  await page.getByRole("button", { name: /^Fériés travaillés par groupe/ }).click();
  const holidaysDownload = await holidaysDownloadPromise;
  expect(holidaysDownload.suggestedFilename()).toBe(`feries-travailles-${firstHolidayYear}-${firstHolidayYear + 5}.pdf`);
});

test("les formulaires utiles conservent leurs dossiers, leur ordre et leur téléchargement", async ({ page }) => {
  // Pendant l'exposition Cézanne : son audioguide est sur sa fiche, dans Programme GP.
  await page.clock.setFixedTime(new Date("2026-09-28T12:00:00"));
  await prepareDemo(page);
  const homeHeaderBox = (await page.locator(".top-header").boundingBox())!;
  await openUsefulResource(page, "Formulaires");

  await expect(page.locator(".top-header h1")).toHaveText("Documents et contacts");
  const formsHeader = page.locator(".top-header-pdf");
  await expect(formsHeader).toBeVisible();
  await expect(formsHeader).toHaveCSS("position", "relative");
  // L'en-tête bicolore : deux aplats de couleur, plus d'image derrière le titre.
  expect(await formsHeader.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain("linear-gradient");
  const formsHeaderBox = (await formsHeader.boundingBox())!;
  const resourceTabsBox = (await page.locator(".has-active-resource .useful-resource-tabs").boundingBox())!;
  expect(Math.abs(resourceTabsBox.width - formsHeaderBox.width)).toBeLessThanOrEqual(1);
  const formsScreenBox = (await page.locator(".useful-forms-screen").boundingBox())!;
  await expect(page.locator(".useful-forms-screen.useful-forms-root")).toHaveCSS("border-left-width", accentSpine(page));
  const resourcesScreenBox = (await page.locator(".useful-resources-screen").boundingBox())!;
  await expect(page.locator(".useful-forms-screen .useful-resource-search")).toHaveCount(0);
  const folderBoxes = await page.locator(".resource-folder-row").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(folderBoxes.length).toBe(4);
  // Liste : un dossier par ligne, tous à la même largeur, l'un sous l'autre.
  for (let index = 1; index < folderBoxes.length; index++) {
    expect(folderBoxes[index].y).toBeGreaterThan(folderBoxes[index - 1].y + folderBoxes[index - 1].height - 1);
    expect(Math.abs(folderBoxes[index].width - folderBoxes[0].width)).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(resourcesScreenBox.x - formsHeaderBox.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(resourcesScreenBox.width - formsHeaderBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(formsScreenBox.width - resourcesScreenBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(formsHeaderBox.height - homeHeaderBox.height)).toBeLessThan(0.5);
  expect(Math.abs(formsHeaderBox.width - homeHeaderBox.width)).toBeLessThan(0.5);
  // La hauteur commune des en-têtes : 150 px sur téléphone (l'étiquette en
  // haut, le titre centré dans la colonne de gauche, sur deux lignes s'il est
  // long), 176 en grand pour laisser un titre de deux lignes au-dessus de
  // « Liste des raccourcis ».
  expect(Math.abs(formsHeaderBox.height - ((page.viewportSize()?.width ?? 1000) <= 600 ? 150 : 176))).toBeLessThan(0.5);
  await expect(formsHeader.locator(".header-update-button")).toHaveCount(1);
  if ((page.viewportSize()?.width ?? 1000) <= 720) {
    // Le même corps de titre sur toutes les pages, sur deux lignes au besoin.
    expect(parseFloat(await formsHeader.locator("h1").evaluate((node) => getComputedStyle(node).fontSize))).toBeLessThanOrEqual(37);
  } else {
    const firstFolderBox = (await page.locator(".resource-folder-row").nth(0).boundingBox())!;
    expect(firstFolderBox.width).toBeGreaterThan(400);
  }
  const folders = page.locator(".resource-folder-list > button");
  await expect(folders).toHaveText([
    /Formulaire Expo/,
    /Formulaire SAP.*3 documents/,
    /Formulaire Brantôme.*8 documents/,
    /Titres repas : retrait.*Information pratique/,
  ]);
  // L'accident de travail, à part, sous la liste.
  const accident = page.locator(".resource-accident-card");
  await expect(accident).toContainText("Déclarer un accident de travail");
  await expect(accident).toContainText("Déclarer");
  // Comme les annuaires de contacts, chaque dossier montre son titre, son
  // nombre et une courte description ; l'accident de travail garde son logo.
  await expect(folders.nth(3).locator("small")).toHaveText("Information pratique");
  await expect(accident.locator(".resource-accident-icon svg")).toBeVisible();

  await folders.nth(0).click();
  await expect(page.getByRole("heading", { name: "Formulaire Expo" })).toBeVisible();
  await expect(page.locator(".useful-forms-folder-screen")).not.toContainText("Hilma Af Klint");
  await expect(page.locator(".useful-audioguide-card")).toHaveCount(0);
  const formsBackArea = page.getByRole("button", { name: "Revenir aux dossiers de formulaires" });
  const [formsBackBox, folderHeaderBox] = await Promise.all([
    formsBackArea.boundingBox(),
    page.locator(".useful-forms-folder-header").boundingBox(),
  ]);
  expect(formsBackBox).not.toBeNull();
  expect(folderHeaderBox).not.toBeNull();
  expect(Math.abs(formsBackBox!.width - folderHeaderBox!.width)).toBeLessThanOrEqual(1);
  const [formsArrowBox, formsTitleBox] = await Promise.all([
    formsBackArea.locator(".section-back-arrow").boundingBox(),
    page.getByRole("heading", { name: "Formulaire Expo" }).boundingBox(),
  ]);
  expect(formsArrowBox).not.toBeNull();
  expect(formsTitleBox).not.toBeNull();
  expect(formsArrowBox!.x + formsArrowBox!.width).toBeLessThanOrEqual(formsTitleBox!.x);
  await formsBackArea.click({ position: { x: formsBackBox!.width - 16, y: formsBackBox!.height / 2 } });

  await page.getByRole("button", { name: /Formulaire SAP/ }).click();
  const sapLinks = page.locator(".useful-form-download-list a");
  await expect(sapLinks).toHaveCount(3);
  await expect(sapLinks.first()).toHaveAttribute("download", "");
  await expect(sapLinks).toHaveText(["Télécharger", "Télécharger", "Télécharger"]);
  const downloadIconBox = (await sapLinks.first().boundingBox())!;
  // 44 px : la cible tactile minimale recommandée, portée à cette taille
  // par usefulDocumentAdmin.css. Vérifier le plancher plutôt qu'une valeur
  // exacte laisse la place à un bouton plus grand, jamais plus petit.
  expect(downloadIconBox.width).toBeGreaterThanOrEqual(44);
  expect(downloadIconBox.height).toBeGreaterThanOrEqual(44);
  // Une fiche par document, la même pour tous les comptes : une icône, le
  // rang et le format au-dessus du titre, le téléchargement réduit à son
  // icône, un liseré et un fond à la couleur du dossier.
  await expect(sapLinks.first().locator(".useful-form-download-label")).toHaveCSS("width", "1px");
  await expect(page.locator(".useful-form-file-icon")).toHaveCount(3);
  await expect(page.locator(".useful-form-file-copy > small:first-child")).toHaveText(["1. PDF", "2. PDF", "3. PDF"]);
  const firstCard = page.locator(".useful-form-download-card").first();
  await expect(firstCard).toHaveCSS("border-left-width", "6px");
  await expect(firstCard).not.toHaveCSS("background-image", "none");
  await expect(page.locator(".useful-form-file-copy strong")).toHaveText([
    "Demande de congés",
    "Demande de récupérations",
    "Demande d’annulation de congés",
  ]);
  // Une demande d'absence : « Télécharger » propose d'abord le formulaire de
  // l'appli ; le PDF vierge reste à un toucher.
  await sapLinks.first().click();
  const reminder = page.getByRole("dialog", { name: "Et si vous la remplissiez dans l’appli ?" });
  await expect(reminder.getByRole("link", { name: /Remplir dans l’appli/ })).toHaveAttribute("href", "/formulaire/index.html?feuille=conges");
  const downloadPromise = page.waitForEvent("download");
  await reminder.getByRole("button", { name: /Télécharger le PDF vierge/ }).click();
  expect((await downloadPromise).suggestedFilename()).toBe("demande-conges.pdf");
  await expect(reminder).toHaveCount(0);
  await expect(page.locator(".useful-form-download-error")).toHaveCount(0);
  await page.getByRole("button", { name: "Revenir aux dossiers de formulaires" }).click();

  await page.getByRole("button", { name: /Formulaire Brantôme/ }).click();
  await expect(page.locator(".useful-form-download-list a[download]")).toHaveCount(8);
  await expect(page.locator(".useful-form-file-copy strong")).toHaveText([
    "Formulaire de changement de coordonnées",
    "Changement de coordonnées bancaires",
    "Demande de carte de restauration BIMPLI",
    "Procuration pour le retrait des titres repas",
    "Demande de Carte Culture A",
    "Formulaire d’adhésion carte POP",
    "CET - Demande d’ouverture",
    "CET - Alimentation et indemnisation",
  ]);
  // La carte POP indique où renvoyer le formulaire rempli.
  await expect(page.getByRole("link", { name: "collectivites@centrepompidou.fr" }))
    .toHaveAttribute("href", "mailto:collectivites@centrepompidou.fr");
  await page.getByRole("button", { name: "Revenir aux dossiers de formulaires" }).click();
  await page.getByRole("button", { name: /Titres repas : retrait/ }).click();
  await expect(page.getByRole("heading", { name: "Titres repas : retrait" })).toBeVisible();
  await expect(page.locator(".useful-form-information-image img")).toHaveAttribute(
    "src",
    "/useful-forms/horaires-tickets-repas-fast.webp",
  );
  await expect(page.locator(".useful-form-download-list")).toHaveCount(0);
});

test("un invité voit les mêmes fiches que l’administrateur, sans ses options", async ({ page }) => {
  // Du 20 au 22 novembre 2026, les comptes invités ont vu un sommaire
  // numéroté ; l'administrateur a ensuite demandé pour eux « la même
  // présentation » que son compte, « sans les options administrateur ».
  await prepareDemo(page);
  // Ce qui fait l'allure d'une fiche, relevé sur le compte ouvert.
  const look = () => page.locator(".useful-form-download-list").evaluate((list) => {
    const read = (node: Element | null, names: string[]) => {
      const style = getComputedStyle(node!);
      return names.map((name) => style.getPropertyValue(name));
    };
    const card = list.querySelector(":scope > .useful-form-download-card")!;
    return {
      list: read(list, ["row-gap"]),
      card: read(card, ["border-left-width", "border-left-color", "border-top-width", "border-top-color", "border-top-left-radius", "padding-top", "padding-left", "background-image", "box-shadow"]),
      icon: read(card.querySelector(".useful-form-file-icon"), ["width", "height", "border-top-left-radius", "background-color", "color"]),
      rank: read(card.querySelector(".useful-form-file-copy > small"), ["font-size", "font-weight", "letter-spacing", "color"]),
      title: read(card.querySelector("strong"), ["font-size", "font-weight", "color"]),
      link: read(card.querySelector(":scope > a"), ["width", "height", "border-top-left-radius", "background-color", "color"]),
    };
  });
  await openUsefulResource(page, "Formulaires");
  await page.getByRole("button", { name: /Formulaire SAP/ }).click();
  await expect(page.locator(".document-share-button")).toHaveCount(3);
  const adminLook = await look();

  await page.goto("/?local-test=1&preview-feedback-role=user");
  await openUsefulResource(page, "Formulaires");
  // Un document à renvoyer par courriel le dit sous son titre, comme sur le
  // compte de l'administrateur.
  await page.getByRole("button", { name: /Formulaire Brantôme/ }).click();
  const mailCard = page.locator(".useful-form-download-card").filter({ hasText: "Formulaire d’adhésion carte POP" });
  await expect(mailCard.locator("small").first()).toHaveText("6. PDF");
  await expect(mailCard.locator(".useful-form-send-to")).toHaveText("À envoyer à collectivites@centrepompidou.fr");
  await expect(mailCard.getByRole("link", { name: "collectivites@centrepompidou.fr" })).toHaveAttribute("href", "mailto:collectivites@centrepompidou.fr");
  await page.getByRole("button", { name: "Revenir aux dossiers de formulaires" }).click();

  await page.getByRole("button", { name: /Formulaire SAP/ }).click();
  const cards = page.locator(".useful-form-download-list > .useful-form-download-card");
  await expect(cards).toHaveCount(3);
  // Les options de l'administrateur n'y sont pas : ni l'ajout d'un document,
  // ni « Modifier », ni le partage.
  await expect(page.locator(".useful-document-admin-panel")).toHaveCount(0);
  await expect(page.locator(".document-edit-button")).toHaveCount(0);
  await expect(page.locator(".document-share-button")).toHaveCount(0);
  // La fiche est la sienne : une icône, le rang et le format au-dessus du
  // titre, un liseré et un fond à la couleur du dossier, les mêmes valeurs.
  await expect(page.locator(".useful-form-file-icon")).toHaveCount(3);
  await expect(page.locator(".useful-form-file-copy > small:first-child")).toHaveText(["1. PDF", "2. PDF", "3. PDF"]);
  const card = cards.first();
  await expect(card).toHaveCSS("border-left-width", "6px");
  await expect(card).not.toHaveCSS("background-image", "none");
  expect(await look()).toEqual(adminLook);
  // L'icône, le titre, puis le téléchargement, côte à côte dans la fiche.
  const link = card.getByRole("link", { name: "Télécharger Demande de congés" });
  const [cardBox, iconBox, titleBox, linkBox] = await Promise.all([
    card.boundingBox(),
    card.locator(".useful-form-file-icon").boundingBox(),
    card.locator("strong").boundingBox(),
    link.boundingBox(),
  ]);
  expect(iconBox!.x + iconBox!.width).toBeLessThanOrEqual(titleBox!.x);
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(linkBox!.x + 1);
  expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);
  // Le téléchargement : un bouton plein réduit à son icône, assez grand pour
  // le doigt, et qui garde son nom pour les lecteurs d'écran.
  await expect(link.locator(".useful-form-download-label")).toHaveCSS("width", "1px");
  await expect(link).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(link).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(linkBox!.width).toBeGreaterThanOrEqual(44);
  expect(linkBox!.height).toBeGreaterThanOrEqual(44);
  // Seul le bouton télécharge : un toucher sur le titre ne déclenche rien
  // (relevé sur l'instant, une vérification qui attend ne prouverait rien).
  const reminder = page.getByRole("dialog", { name: "Et si vous la remplissiez dans l’appli ?" });
  await card.locator("strong").click();
  await page.waitForTimeout(250);
  expect(await reminder.count()).toBe(0);
  await link.click();
  await expect(reminder).toBeVisible();
});

test("l’administrateur partage un document et l’alerte invitée ouvre la bonne rubrique", async ({ page }) => {
  // Long parcours (ajout, renommage, suppression, partage, puis deux
  // ouvertures en invité) : 48 à 50 s seul sur l'iPhone, trop près des 60 s
  // par défaut dès que la machine est chargée.
  test.setTimeout(120_000);
  await prepareDemo(page);
  await openUsefulResource(page, "Formulaires");
  await expect(page.locator(".useful-document-admin-panel")).toHaveCount(0);
  await page.getByRole("button", { name: /Formulaire SAP/ }).click();
  const uploadPanel = page.locator('.useful-document-admin-panel');
  const [folderHeaderBox, uploadPanelBox, documentListBox] = await Promise.all([
    page.locator('.useful-forms-folder-header').boundingBox(),
    uploadPanel.boundingBox(),
    page.locator('.useful-form-download-list').boundingBox(),
  ]);
  expect(Math.abs(uploadPanelBox!.x - documentListBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(uploadPanelBox!.width - documentListBox!.width)).toBeLessThanOrEqual(1);
  expect(uploadPanelBox!.y - (folderHeaderBox!.y + folderHeaderBox!.height)).toBeGreaterThanOrEqual(16);
  await uploadPanel.locator('summary').click();
  await uploadPanel.getByLabel('Titre du document').fill('Nouveau formulaire SAP');
  await uploadPanel.getByLabel('Fichier PDF ou DOCX').setInputFiles('public/useful-forms/demande-conges.pdf');
  await uploadPanel.getByRole('button', { name: 'Ajouter le document', exact: true }).click();
  await expect(uploadPanel.getByRole('status')).toContainText('Aucun e-mail envoyé');
  await expect(page.getByRole('button', { name: 'Partager Nouveau formulaire SAP', exact: true })).toBeVisible();
  await uploadPanel.locator('summary').click();
  await page.getByRole('button', { name: 'Modifier Nouveau formulaire SAP', exact: true }).click();
  const editDialog = page.getByRole('dialog', { name: 'Modifier le document' });
  await editDialog.getByLabel('Titre du document').fill('Formulaire SAP corrigé');
  await editDialog.getByRole('button', { name: 'Enregistrer le titre' }).click();
  await expect(page.getByRole('button', { name: 'Partager Formulaire SAP corrigé', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Modifier Formulaire SAP corrigé', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Supprimer le document', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Annuler', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Supprimer le document', exact: true }).click();
  await editDialog.getByRole('button', { name: 'Confirmer la suppression' }).click();
  await expect(page.getByRole('button', { name: 'Partager Formulaire SAP corrigé', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Partager Demande de congés', exact: true }).click();
  const share = page.getByRole('dialog', { name: 'Partager un document' });
  await share.getByLabel('Choisir un ou plusieurs comptes').check();
  await expect(share.getByRole('button', { name: 'Simuler le partage' })).toBeDisabled();
  await share.getByLabel('Camille Exemple').check();
  await share.getByLabel('Message de la popup').fill('Voici les nouvelles consignes, bonne lecture !');
  await page.screenshot({ path: `previews/document-share-${page.viewportSize()!.width}.png` });
  await share.getByRole('button', { name: 'Simuler le partage' }).click();
  await expect(share.getByRole('status')).toContainText('aucun e-mail');
  await share.getByRole('button', { name: 'Terminer' }).click();
  await page.getByRole('button', { name: 'Revenir aux dossiers de formulaires' }).click();
  await page.getByRole('button', { name: /Formulaire SAP/ }).click();
  await expect(page.getByRole('button', { name: 'Partager Demande de congés', exact: true })).toBeVisible();
  const documentRow = page.locator('.useful-form-download-card').first();
  const downloadBox = (await documentRow.locator('a').boundingBox())!;
  const shareBox = (await documentRow.locator('.document-share-button').boundingBox())!;
  expect(Math.abs(downloadBox.y - shareBox.y)).toBeLessThanOrEqual(1);
  expect(shareBox.x).toBeGreaterThan(downloadBox.x + downloadBox.width);

  await page.goto("/?local-test=1&preview-feedback-role=user&demo-document-alert=1");
  const alert = page.getByRole("alertdialog", { name: "Consignes de la nouvelle exposition" });
  await expect(alert).toBeVisible();
  const box = await alert.boundingBox();
  const viewport = page.viewportSize()!;
  expect(Math.abs(box!.x + box!.width / 2 - viewport.width / 2)).toBeLessThan(8);
  expect(Math.abs(box!.y + box!.height / 2 - viewport.height / 2)).toBeLessThan(3);
  const directDownload = page.waitForEvent('download');
  await alert.getByRole("button", { name: "Télécharger maintenant" }).click();
  // WebKit sous Linux (la CI) remplace les espaces du nom par « _ ».
  expect((await directDownload).suggestedFilename().replaceAll("_", " ")).toBe('Consignes de la nouvelle exposition.pdf');
  await expect(alert).toHaveCount(0);
  await page.goto("/?local-test=1&preview-feedback-role=user&demo-document-alert=1");
  const laterAlert = page.getByRole("alertdialog", { name: "Consignes de la nouvelle exposition" });
  await laterAlert.getByRole('button', { name: 'Voir plus tard' }).click();
  await expect(laterAlert).toHaveCount(0);
  await expect(page.locator('.today-overview')).toBeVisible();
  await openUsefulResource(page, "Formulaires");
  await page.getByRole('button', { name: /Formulaire SAP/ }).click();
  await expect(page.locator('.document-share-button')).toHaveCount(0);
  await expect(page.locator('.document-edit-button')).toHaveCount(0);
  await expect(page.locator('.useful-document-admin-panel')).toHaveCount(0);
});

test("l’administrateur peut afficher un message collectif sans envoyer d’e-mail", async ({ page }) => {
  await prepareDemo(page);
  await (await openAccountMenu(page)).getByRole("menuitem", { name: /^Messagerie interne/ }).click();
  const broadcast = page.locator(".feedback-broadcast:not(.feedback-broadcast-history)");
  await expect(broadcast.getByText("Popup dans l’application uniquement · aucun e-mail")).toBeVisible();
  await broadcast.locator("summary").click();
  await broadcast.getByLabel("Message collectif").fill("Le nouveau planning est disponible.");
  // Par défaut, le message part à tout le monde ; on peut aussi choisir les comptes.
  const everyone = broadcast.getByRole("checkbox", { name: /Tout le monde/ });
  await expect(everyone).toBeChecked();
  await everyone.uncheck();
  const firstGuest = broadcast.locator(".feedback-recipient-list input").first();
  await expect(broadcast.locator(".feedback-recipient-list label")).not.toHaveCount(0);
  await firstGuest.check();
  await expect(broadcast.getByRole("button", { name: "Envoyer à 1 compte" })).toBeEnabled();
  await everyone.check();
  await broadcast.getByRole("button", { name: "Afficher le message à tous" }).click();
  await expect(broadcast.getByText("Aperçu local : le message n’a été envoyé à aucun compte.")).toBeVisible();
  // Les invités apparaissent par leurs prénom et nom, jamais par leur adresse.
  await expect(broadcast.locator(".feedback-recipients")).not.toContainText("@");
  // L'historique des envois : qui a vu chaque message, et quand.
  const history = page.locator(".feedback-broadcast-history");
  await history.locator(":scope > summary").click();
  const firstSent = history.locator(".feedback-history-item").first();
  await expect(firstSent).toContainText("Vu par 2/3");
  await firstSent.locator("summary").click();
  await expect(firstSent.locator("li.seen")).toHaveCount(2);
  await expect(firstSent.locator("li.pending")).toContainText("Pas encore vu");
  await expect(firstSent).toContainText(/Vu le \d/);
  await expect(history).not.toContainText("@");
  // Le message se relit en entier et se corrige.
  await expect(firstSent.locator(".feedback-history-full p")).toContainText("accueil ou à la billetterie");
  await firstSent.getByRole("button", { name: "Modifier" }).click();
  await firstSent.getByRole("textbox").fill("Nouveauté corrigée : indiquez votre poste du jour.");
  await expect(firstSent.getByRole("checkbox", { name: "Le réafficher aussi à ceux qui l’ont déjà vu" })).not.toBeChecked();
  await firstSent.getByRole("button", { name: "Enregistrer" }).click();
  await expect(firstSent.locator(".feedback-history-full p")).toHaveText("Nouveauté corrigée : indiquez votre poste du jour.");
  await expect(firstSent).toContainText("Modifié le");
  await expect(history.locator("[role=status]")).toHaveCount(1);

  await page.goto("/?local-test=1&preview-feedback-role=user&demo-feedback-broadcast=1");
  const popup = page.getByRole("alertdialog", { name: "Message de Mika" });
  await expect(popup).toContainText("Une information importante vient d’être publiée");
  const box = await popup.boundingBox();
  const viewport = page.viewportSize()!;
  expect(Math.abs(box!.x + box!.width / 2 - viewport.width / 2)).toBeLessThan(8);
  expect(Math.abs(box!.y + box!.height / 2 - viewport.height / 2)).toBeLessThan(3);
  await popup.getByRole("button", { name: "D’accord" }).click();
  await expect(popup).toHaveCount(0);
});

test("« Mon profil » réunit les réglages dans le menu du compte et ouvre chacun", async ({ page }) => {
  await prepareDemo(page);
  const openProfile = async () => {
    await (await openAccountMenu(page)).getByRole("menuitem", { name: /^Mon profil/ }).click();
    const sheet = page.getByRole("dialog", { name: "Mon profil" });
    await expect(sheet).toBeVisible();
    return sheet;
  };
  // L'entrée du menu résume le profil ; la fiche donne chaque réglage et sa valeur.
  // Le statut s'y ajoute une fois renseigné : la démo des tests n'en a pas.
  await expect((await openAccountMenu(page)).getByRole("menuitem", { name: /^Mon profil/ })).toHaveText(/^Mon profilGroupe 2 · (Fonctionnaire · |Contractuel · )?Zone C$/);
  await page.keyboard.press("Escape");
  let sheet = await openProfile();
  await expect(sheet.getByRole("list")).toHaveCount(4);
  await expect(sheet.getByRole("button", { name: /^Groupe de planning/ })).toContainText("Groupe 2");
  await expect(sheet.getByRole("button", { name: /^Statut et quotité/ })).toContainText(/À renseigner|Fonctionnaire|Contractuel|Temps/);
  await expect(sheet.getByRole("button", { name: /^Vacances scolaires/ })).toContainText("Zone C");
  // Le groupe : la fenêtre qui existe déjà, sans quitter la page.
  await sheet.getByRole("button", { name: /^Groupe de planning/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Choisir mon groupe" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Le statut : Ma paie, profil déplié.
  sheet = await openProfile();
  await sheet.getByRole("button", { name: /^Statut et quotité/ }).click();
  await expect(page.locator(".top-header h1")).toHaveText("Ma paie");
  await expect(page.locator(".pay-profile-summary")).toHaveAttribute("aria-expanded", "true");
  // La zone scolaire : l'accueil, descendu jusqu'au réglage.
  sheet = await openProfile();
  await sheet.getByRole("button", { name: /^Vacances scolaires/ }).click();
  await expect(page.locator(".top-header h1")).toHaveText("Accueil");
  await expect(page.locator("#school-vacation-settings")).toBeInViewport();
  // Le mode sombre bascule sur place, la fiche reste ouverte.
  sheet = await openProfile();
  const darkRow = sheet.getByRole("button", { name: /^Mode sombre/ });
  const before = await page.evaluate(() => document.documentElement.dataset.theme === "dark");
  await darkRow.click();
  await expect(darkRow).toContainText(before ? "Désactivé" : "Activé");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme === "dark")).toBe(!before);
  await darkRow.click();
  await expect(darkRow).toContainText(before ? "Activé" : "Désactivé");
  await sheet.getByRole("button", { name: "Fermer" }).click();
  await expect(sheet).toHaveCount(0);
});

test("les titres repas de Ma paie et ceux de Docs renvoient l’un à l’autre", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-shortcut", { hasText: "Titres repas" }).click();
  const mealTitle = page.locator(".pay-detail-sticky-header h2");
  await expect(mealTitle).toHaveText("Titres repas");
  const links = page.locator(".meal-vouchers-links");
  await expect(links.getByRole("button")).toHaveText([/^Horaires de retrait/, /^Formulaires/, /^Contact titres repas.*01 44 78 41 48/]);
  // Chaque ligne mène à Docs ; la flèche ← ramène à Titres repas, comme le
  // bouton Retour du téléphone.
  await links.getByRole("button", { name: /^Contact titres repas/ }).click();
  await expect(page.locator(".top-header h1")).toHaveText("Documents et contacts");
  await expect(page.getByRole("link", { name: /^Appeler Tickets restaurants au 01 44 78 41 48/ })).toBeVisible();
  await page.getByRole("button", { name: "Revenir aux titres repas" }).click();
  await expect(mealTitle).toHaveText("Titres repas");
  await links.getByRole("button", { name: /^Formulaires/ }).click();
  await expect(page.getByRole("heading", { name: "Formulaire Brantôme" })).toBeVisible();
  await expect(page.getByText("Procuration pour le retrait des titres repas")).toBeVisible();
  await page.getByRole("button", { name: "Revenir aux titres repas" }).click();
  await expect(mealTitle).toHaveText("Titres repas");
  await links.getByRole("button", { name: /^Horaires de retrait/ }).click();
  await expect(page.getByRole("heading", { name: "Titres repas : retrait" })).toBeVisible();
  // Le dossier mène aussi aux formulaires, et sa flèche ramène toujours à Ma paie.
  await page.getByRole("button", { name: "dossier Formulaire Brantôme ›" }).click();
  await expect(page.getByRole("heading", { name: "Formulaire Brantôme" })).toBeVisible();
  await page.getByRole("button", { name: "Revenir aux titres repas" }).click();
  await expect(mealTitle).toHaveText("Titres repas");
  // Ouvert directement dans Docs, le dossier garde sa flèche vers la liste.
  await goToSection(page, "documents");
  await page.getByRole("button", { name: /Titres repas : retrait/ }).click();
  await expect(page.getByRole("button", { name: "Revenir aux dossiers de formulaires" })).toBeVisible();
  await page.getByRole("button", { name: "régler dans Ma paie ›" }).click();
  await expect(page.locator(".top-header h1")).toHaveText("Ma paie");
  await expect(mealTitle).toHaveText("Titres repas");
});

test("les documents d’un dossier portent tous la couleur du dossier", async ({ page }) => {
  await prepareDemo(page);
  // Jusqu'au 12 novembre 2026 : six teintes en boucle, sans signification.
  // Tous les comptes lisent la couleur du dossier sur le liseré de chaque
  // fiche et, en plus foncé (78 % de la couleur, le reste de noir), sur le
  // bouton de téléchargement.
  for (const address of ["/?local-test=1", "/?local-test=1&preview-feedback-role=user"]) {
    await page.goto(address);
    await openUsefulResource(page, "Formulaires");
    for (const [folder, tone] of [["Formulaire SAP", "rgb(83, 104, 168)"], ["Formulaire Brantôme", "rgb(63, 122, 79)"]] as const) {
      await page.getByRole("button", { name: new RegExp(folder) }).click();
      for (const [marks, property, shade] of [
        [".useful-form-download-list > .useful-form-download-card", "borderLeftColor", "100%"],
        [".useful-form-download-list > .useful-form-download-card > a", "backgroundColor", "78%"],
      ] as const) {
        const nodes = page.locator(marks);
        await expect(nodes.first()).toBeVisible();
        const colors = await nodes.evaluateAll((items, name) => items.map((item) => getComputedStyle(item)[name]), property);
        expect(colors.length).toBeGreaterThan(1);
        // La couleur attendue, calculée par le navigateur lui-même.
        const expected = shade === "100%" ? tone : await page.evaluate(([color, share]) => {
          const probe = document.body.appendChild(document.createElement("span"));
          probe.style.backgroundColor = `color-mix(in srgb, ${color} ${share}, #000)`;
          const value = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return value;
        }, [tone, shade] as const);
        expect(new Set(colors)).toEqual(new Set([expected]));
      }
      await page.getByRole("button", { name: "Revenir aux dossiers de formulaires" }).click();
    }
  }
  // En mode sombre : Expo violet, SAP bleu, Brantôme vert sauge et Titres repas
  // orange ambré éclairci.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const sageGreen = "rgb(109, 168, 125)";
  const warmAmber = "rgb(207, 143, 72)";
  await expect(page.locator('.resource-folder-row[data-folder="expo"]')).toHaveCSS("box-shadow", /^rgb\(154, 90, 134\) 4px 0px 0px 0px inset/);
  await expect(page.locator('.resource-folder-row[data-folder="brantome"]')).toHaveCSS("box-shadow", new RegExp(`^${sageGreen.replace(/[()]/g, "\\$&")} 4px 0px 0px 0px inset`));
  await expect(page.locator('.resource-folder-row[data-folder="tickets"]')).toHaveCSS("box-shadow", new RegExp(`^${warmAmber.replace(/[()]/g, "\\$&")} 4px 0px 0px 0px inset`));
  await page.getByRole("button", { name: /Formulaire Brantôme/ }).click();
  await expect(page.locator(".useful-form-download-list > .useful-form-download-card").first()).toHaveCSS("border-left-color", sageGreen);
  // Le SAP garde sa couleur.
  await page.getByRole("button", { name: "Revenir aux dossiers de formulaires" }).click();
  await page.getByRole("button", { name: /Formulaire SAP/ }).click();
  await expect(page.locator(".useful-form-download-list > .useful-form-download-card").first()).toHaveCSS("border-left-color", "rgb(83, 104, 168)");
});

test("les flèches de dépliage sont des chevrons dessinés, pas la lettre « v »", async ({ page }) => {
  await prepareDemo(page);
  const drawn = async (selector: string) => page.locator(selector).first().evaluate((node) => {
    const mark = getComputedStyle(node, "::before");
    return { text: getComputedStyle(node).fontSize, width: mark.width, border: mark.borderBottomWidth };
  });
  expect(await drawn(".home-notes-toggle > b")).toEqual({ text: "0px", width: "7px", border: "2px" });
  await goToSection(page, "leave");
  expect(await drawn(".request-archive-caret")).toEqual({ text: "0px", width: "7px", border: "2px" });
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-shortcut", { hasText: "Profil et réglages" }).click();
  await expect(page.locator(".pay-profile-summary > i")).toBeVisible();
  expect(await drawn(".pay-profile-summary > i")).toEqual({ text: "0px", width: "7px", border: "2px" });
});

test("la recherche d’un document dit quand rien ne correspond, et garde une seule icône", async ({ page }) => {
  await prepareDemo(page);
  await openUsefulResource(page, "Formulaires");
  const search = page.getByLabel("Rechercher un document");
  // Champ vide : la loupe. Du texte : la croix du navigateur prend sa place
  // (le 11 novembre 2026, elles se superposaient).
  await expect(search).toHaveCSS("background-image", /svg/);
  await search.fill("zzz");
  await expect(search).toHaveCSS("background-image", "none");
  await expect(page.getByRole("button", { name: /Formulaire SAP/ })).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: "Aucun document ne porte ce nom." })).toBeVisible();
  await search.fill("sap");
  await expect(page.getByRole("button", { name: /Formulaire SAP/ })).toBeVisible();
  await expect(page.getByText("Aucun document ne porte ce nom.")).toHaveCount(0);
});

test("sur un petit écran en grande police, le bouton de l’audioguide reste dans sa carte", async ({ page }) => {
  await prepareDemo(page);
  await page.setViewportSize({ width: 344, height: 740 });
  await goToSection(page, "program");
  await page.addStyleTag({ content: "html { font-size: 125% !important; }" });
  const link = page.locator(".expo-audioguide-body > a").first();
  await expect(link).toBeVisible();
  const [linkBox, cardBox] = await Promise.all([link.boundingBox(), page.locator(".expo-audioguide-card").first().boundingBox()]);
  // Sur une ligne, « Ouvrir l’audioguide » dépassait le bord droit de la carte.
  expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width);
  // Avec une police système plus large (celle de Linux, imitée ici par
  // Verdana), « Code d’accès » élargissait la colonne et poussait le bouton
  // hors de la carte : le code passe dessous.
  await page.addStyleTag({ content: ".expo-audioguide-card, .expo-audioguide-card * { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }" });
  const [wideLink, wideCard] = await Promise.all([link.boundingBox(), page.locator(".expo-audioguide-card").first().boundingBox()]);
  expect(wideLink!.x + wideLink!.width).toBeLessThanOrEqual(wideCard!.x + wideCard!.width);
  // Sa zone de toucher fait au moins 36 px de haut, même si le bouton en fait moins.
  const zone = await link.evaluate((node) => parseFloat(getComputedStyle(node, "::after").height));
  expect(zone).toBeGreaterThanOrEqual(36);
});

test("un long message de Mika se lit en entier et se ferme sur un petit écran", async ({ page }) => {
  // Le 10 novembre 2026, une collègue ne pouvait plus ouvrir l'application :
  // avec un long message et une grande police, « D’accord » sortait de
  // l'écran et la fenêtre ne défilait pas.
  await prepareDemo(page);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("/?local-test=1&preview-feedback-role=user&demo-feedback-broadcast=1");
  const popup = page.getByRole("alertdialog", { name: "Message de Mika" });
  await expect(popup).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 125% !important; }" });
  await popup.locator("small").evaluate((node) => {
    node.textContent = Array.from({ length: 12 }, (_, index) =>
      `Paragraphe ${index + 1} : une nouveauté de l’application, expliquée en quelques lignes.`).join("\n\n");
  });

  const box = await popup.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(640);
  // Le texte défile dans sa colonne ; le bouton reste entièrement visible.
  const text = popup.locator("div").first();
  expect(await text.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  const ok = popup.getByRole("button", { name: "D’accord" });
  await expect(ok).toBeInViewport({ ratio: 1 });
  await ok.click();
  await expect(popup).toHaveCount(0);
});

test("la déclaration d’accident réunit les démarches et marque le planning sans carence", async ({ page }, testInfo) => {
  const now = new Date();
  // Le RTT doit tomber un jour travaillé après les CA (J à J+2). Le cycle peut
  // enchaîner quatre repos : on cherche jusqu'à J+10, et la période d'accident
  // s'allonge au besoin pour le contenir, quel que soit le jour du test.
  const rttWorkDate = Array.from({ length: 8 }, (_, index) => addDays(now, index + 3))
    .find((date) => isPlainWorkDay(date, 2));
  if (!rttWorkDate) throw new Error("Aucun jour RTT ouvré trouvé dans la période d’accident");
  await page.addInitScript(({ rttKey }) => {
    const from = new Date();
    const to = new Date(from);
    to.setDate(to.getDate() + 6);
    const annualTo = new Date(from);
    annualTo.setDate(annualTo.getDate() + 2);
    const key = (date: Date) => [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: "e2e-leave-replaced-by-work-accident",
        requestKind: "leave",
        group: 2,
        periods: [
          { from: key(from), to: key(annualTo), type: "annual" },
          { from: rttKey, to: rttKey, type: "rtt" },
        ],
        timed: [],
      }),
    );
  }, { rttKey: dateKey(rttWorkDate) });
  await prepareDemo(page);
  await openUsefulResource(page, "Formulaires");

  const accidentButton = page.getByRole("button", { name: /Déclarer un accident de travail/ });
  await expect(accidentButton).toBeVisible();
  const formsRoot = page.locator(".useful-forms-root");
  await expect(formsRoot.getByRole("button", { name: /Déclarer un accident de travail/ })).toHaveCount(1);
  const [buttonBox, rootBox] = await Promise.all([
    accidentButton.boundingBox(),
    formsRoot.boundingBox(),
  ]);
  expect(buttonBox).not.toBeNull();
  expect(rootBox).not.toBeNull();
  expect(buttonBox!.x).toBeGreaterThan(rootBox!.x);
  expect(buttonBox!.width).toBeLessThan(rootBox!.width);
  expect(buttonBox!.y + buttonBox!.height).toBeLessThanOrEqual(rootBox!.y + rootBox!.height);
  await accidentButton.click();

  await expect(page.getByRole("heading", { name: "Déclarer un accident de travail" })).toBeVisible();
  await expect(page.locator(".work-accident-header-symbol")).toHaveCount(0);
  const accidentBackArea = page.getByRole("button", { name: "Revenir aux formulaires utiles" });
  const [accidentBackBox, accidentHeaderBox] = await Promise.all([
    accidentBackArea.boundingBox(),
    page.locator(".work-accident-header").boundingBox(),
  ]);
  expect(accidentBackBox).not.toBeNull();
  expect(accidentHeaderBox).not.toBeNull();
  expect(Math.abs(accidentBackBox!.width - accidentHeaderBox!.width)).toBeLessThanOrEqual(1);
  await accidentBackArea.click({ position: { x: accidentBackBox!.width - 16, y: accidentBackBox!.height / 2 } });
  await page.getByRole("button", { name: /Déclarer un accident de travail/ }).click();
  await expect(page.getByText("Aucun jour de carence")).toBeVisible();
  const [documentsBox, urgentBox] = await Promise.all([
    page.locator(".work-accident-primary-documents").boundingBox(),
    page.locator(".work-accident-urgent").boundingBox(),
  ]);
  expect(documentsBox).not.toBeNull();
  expect(urgentBox).not.toBeNull();
  expect(documentsBox!.y + documentsBox!.height).toBeLessThanOrEqual(urgentBox!.y);
  await expect(page.locator(".work-accident-status button")).toHaveText(["Contractuel", "Fonctionnaire"]);
  await expect(page.getByRole("link", { name: /Prévenir les secouristes sur site ou à défaut les urgences/ })).toBeVisible();
  const contactCard = page.getByRole("link", { name: /Service médical de prévention/ });
  const [contactCopyBox, contactActionBox] = await Promise.all([
    contactCard.locator(":scope > span").boundingBox(),
    contactCard.locator(":scope > b").boundingBox(),
  ]);
  expect(contactCopyBox).not.toBeNull();
  expect(contactActionBox).not.toBeNull();
  expect(contactActionBox!.y).toBeGreaterThanOrEqual(contactCopyBox!.y + contactCopyBox!.height);
  expect(await page.locator(".work-accident-contacts a").evaluateAll((cards) => cards.every((card) => card.scrollWidth <= card.clientWidth + 1))).toBe(true);
  await page.getByRole("button", { name: "Fonctionnaire", exact: true }).click();
  await expect(page.getByText(/CITIS.*congé pour invalidité temporaire imputable au service/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /PC Sécurité · bâtiment central/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /réserves Paris-Nord/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Service médical de prévention/ })).toHaveAttribute(
    "href",
    "mailto:servicemedical@centrepompidou.fr",
  );
  await page.getByRole("button", { name: "Contractuel", exact: true }).click();
  await expect(page.getByText(/feuille de prise en charge disponible dans l’application/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Déclaration d’accident de travail ou de trajet/ })).toHaveAttribute(
    "href",
    "/useful-forms/declaration-accident-contractuel.pdf",
  );

  const today = new Date();
  const todayKey = dateKey(today);
  const periodEnd = new Date(Math.max(addDays(today, 6).getTime(), rttWorkDate.getTime()));
  if (PHONE_PROJECTS.has(testInfo.project.name)) {
    await expect(page.locator(".work-accident-date-input > span")).toHaveText(["jj/mm/aaaa", "jj/mm/aaaa"]);
    await expect(page.locator(".work-accident-date-input > span").first()).toBeVisible();
  }
  await page.getByLabel("Date de l’accident ou premier jour").fill(todayKey);
  await page.getByLabel("Dernier jour concerné").fill(dateKey(periodEnd));
  await page.getByRole("button", { name: "Marquer ces dates dans le planning" }).click();
  await expect(page.getByText(/congés annuels remplacés ont été recrédités/i)).toBeVisible();
  await expect(page.getByText(/Périodes enregistrées/)).toBeVisible();

  await goToSection(page, "home");
  await goToCurrentMonth(page);
  const todayCell = page.getByRole("button", { name: new RegExp(longDate(today), "i") });
  const workAccidentMarker = todayCell.locator(".work-accident-calendar-marker");
  await expect(workAccidentMarker).toBeVisible();
  await expect(todayCell).toHaveAttribute("aria-label", /accident de travail/);
  await expect(todayCell).toHaveCSS("border-top-color", "rgb(0, 0, 0)");
  if (PHONE_PROJECTS.has(testInfo.project.name)) {
    await expect(workAccidentMarker).toHaveCSS("right", "-8px");
    await expect(workAccidentMarker).toHaveCSS("bottom", "-2px");
    // Mesure réessayée : sous charge parallèle, la grille du calendrier
    // n'a pas toujours fini de se poser au premier relevé.
    await expect(async () => {
      const [todayCellBox, workAccidentMarkerBox] = await Promise.all([
        todayCell.boundingBox(),
        workAccidentMarker.boundingBox(),
      ]);
      expect(todayCellBox).not.toBeNull();
      expect(workAccidentMarkerBox).not.toBeNull();
      expect(todayCellBox!.x + todayCellBox!.width - (workAccidentMarkerBox!.x + workAccidentMarkerBox!.width)).toBeLessThanOrEqual(3);
      expect(todayCellBox!.y + todayCellBox!.height - (workAccidentMarkerBox!.y + workAccidentMarkerBox!.height)).toBeLessThanOrEqual(3);
    }).toPass();
  } else {
    await expect(workAccidentMarker).toHaveCSS("right", "-12px");
    await expect(workAccidentMarker).toHaveCSS("bottom", "-3px");
  }

  await goToSection(page, "leave");
  const otherBalances = await openOtherLeaveBalances(page);
  const workAccidentBalance = page.getByRole("button", { name: /Afficher le détail de Accident de travail/ });
  await expect(workAccidentBalance).toBeVisible();
  await expect(workAccidentBalance).toContainText(/sans carence · CA superposés recrédités/);
  await expect(page.getByRole("button", { name: /Afficher le détail de Congés annuels/ })).toContainText(/0 déjà pris/);
  await expect(page.getByRole("button", { name: /Afficher le détail de RTT/ })).toContainText(/1 à venir/);
  const strikeBalance = page.getByRole("button", { name: /Afficher le détail de Grève/ });
  const balancesGrid = otherBalances.locator(":scope > .leave-balance-grid");
  await page.evaluate(() => document.fonts.ready);
  const [workAccidentBox, strikeBox, balancesGridBox] = await Promise.all([
    workAccidentBalance.boundingBox(),
    strikeBalance.boundingBox(),
    balancesGrid.boundingBox(),
  ]);
  expect(workAccidentBox).not.toBeNull();
  expect(strikeBox).not.toBeNull();
  expect(balancesGridBox).not.toBeNull();
  expect(workAccidentBox!.width).toBeGreaterThan(balancesGridBox!.width * 0.95);
  expect(strikeBox!.width).toBeGreaterThan(balancesGridBox!.width * 0.4);
});

test("Z Fold ouvert : la déclaration d’accident reste lisible sans débordement", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "z-fold", "Scénario réservé au viewport Z Fold ouvert");
  await prepareDemo(page);
  await openUsefulResource(page, "Formulaires");
  await page.getByRole("button", { name: /Déclarer un accident de travail/ }).click();
  await expect(page.locator(".work-accident-screen")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(900);
  const statusButtons = page.locator(".work-accident-status button");
  await expect(statusButtons).toHaveCount(2);
  const boxes = await statusButtons.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON()));
  expect(Math.abs(boxes[0].width - boxes[1].width)).toBeLessThanOrEqual(1);
  await goToSection(page, "leave");
  const otherBalances = await openOtherLeaveBalances(page);
  const balanceGrid = otherBalances.locator(":scope > .leave-balance-grid");
  const strikeBalance = page.getByRole("button", { name: /Afficher le détail de Grève/ });
  const workAccidentBalance = page.getByRole("button", { name: /Afficher le détail de Accident de travail/ });
  const [balanceGridBox, workAccidentBox, strikeBox] = await Promise.all([
    balanceGrid.boundingBox(),
    workAccidentBalance.boundingBox(),
    strikeBalance.boundingBox(),
  ]);
  expect(balanceGridBox).not.toBeNull();
  expect(workAccidentBox).not.toBeNull();
  expect(workAccidentBox!.width).toBeGreaterThan(balanceGridBox!.width * 0.95);
  expect(strikeBox!.width).toBeGreaterThan(balanceGridBox!.width * 0.4);
});

test("la programmation GP suit l’ordre demandé et range tous les espaces au même niveau", async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date("2026-08-28T12:00:00"));
  await prepareDemo(page);
  await goToSection(page, "program");

  await expect(page.locator(".top-header h1")).toHaveText("Programme GP");

  // « En ce moment » se lit toujours dans le même ordre d'espaces : les
  // quatre grands, la Nef, puis tous les autres, quelles que soient les dates.
  await page.getByRole("tab", { name: "En ce moment", exact: true }).click();
  const openVenues = await page.locator(".useful-expo-timeline .expo-card").evaluateAll((cards) =>
    cards.map((card) => card.getAttribute("data-venue") ?? ""),
  );
  const rank = (venue: string) => {
    const primary = ["galleries34", "gallery8", "gallery7", "childrenPalace"].indexOf(venue);
    return primary === -1 ? (venue === "nef" ? 4 : 5) : primary;
  };
  expect(openVenues.length).toBeGreaterThan(0);
  expect(openVenues.map(rank)).toEqual([...openVenues.map(rank)].sort((left, right) => left - right));
  await expect(page.locator(".useful-expo-timeline .expo-month-heading")).toHaveCount(0);
  if (testInfo.project.name === "mobile") {
    await expect(page.locator(".section-dock")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ouvrir le menu principal" })).toHaveCount(0);
  }
  const [programHeaderBox, programScreenBox] = await Promise.all([
    page.locator(".top-header-program").boundingBox(),
    page.locator(".grand-palais-program-screen").boundingBox(),
  ]);
  expect(programHeaderBox).not.toBeNull();
  expect(programScreenBox).not.toBeNull();
  expect(Math.abs(programHeaderBox!.x - programScreenBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(programHeaderBox!.width - programScreenBox!.width)).toBeLessThanOrEqual(1);
  const programHeaderImage = await page.locator(".top-header-program").evaluate((node) =>
    getComputedStyle(node).backgroundImage,
  );
  expect(programHeaderImage).toContain("linear-gradient");
  const programPanelBorders = await page.locator(".grand-palais-program-panel").evaluate((node) => {
    const style = getComputedStyle(node);
    return { left: style.borderLeftWidth, top: style.borderTopWidth };
  });
  expect(programPanelBorders.left).toBe(accentSpine(page));
  expect(programPanelBorders.top).toBe(accentSpine(page));
  await expect(page.locator('.grand-palais-program-panel')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.grand-palais-program-panel')).toHaveCSS('background-image', 'none');
  await page.locator('.grand-palais-program-panel').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/expos-blue-panel-${testInfo.project.name}.png` });
  await expect(page.locator(".grand-palais-program-intro")).toHaveCSS("border-left-width", accentSpine(page));
  await expect(page.getByRole("tab", { name: "En ce moment", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "À venir" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Inter-expos" })).toBeVisible();
  const overviewVenueColors = await page.locator(".grand-palais-program-panel article[data-venue]").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
  expect(new Set(overviewVenueColors).size).toBeGreaterThan(1);
  await page.getByRole("tab", { name: "Par espace" }).click();
  await expect(page.locator(".grand-palais-venue-navigation")).toHaveCSS("border-left-width", accentSpine(page));
  await expect(page.getByText("Expos en cours et à venir", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Programmation prévisionnelle/)).toHaveCount(0);
  await expect(page.locator(".grand-palais-program-panel .useful-expo-timeline-mark").first()).toBeHidden();
  const choices = page.locator(".grand-palais-primary-picker > button");
  // Une liste blanche, sans liseré (l'administrateur les a fait retirer le
  // 22 novembre 2026) : la couleur de chaque espace est dans la case de
  // gauche, qui porte son nombre d'expositions ; seul l'espace ouvert prend
  // sa teinte, un contour à sa couleur et une case pleine (bleu des
  // Galeries 3 et 4).
  await expect(choices.first().locator("b")).toHaveCSS("background-color", "rgb(50, 111, 168)");
  await expect(choices.first().locator("b")).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(choices.first()).toHaveCSS("border-left-color", "rgb(50, 111, 168)");
  expect(new Set(await choices.locator("b").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor))).size).toBe(6);
  const edges = await choices.evaluateAll((nodes) => nodes.map((node) => {
    const style = getComputedStyle(node);
    return { left: style.borderLeftWidth, top: style.borderTopWidth, color: style.borderLeftColor };
  }));
  for (const edge of edges) expect(edge.left).toBe(edge.top);
  expect(new Set(edges.slice(1).map((edge) => edge.color)).size).toBe(1);
  // La case est à gauche du nom, et assez grande pour se lire.
  const [tileBox, nameBox] = await Promise.all([choices.nth(1).locator("b").boundingBox(), choices.nth(1).locator("> span").boundingBox()]);
  expect(tileBox!.x + tileBox!.width).toBeLessThanOrEqual(nameBox!.x);
  expect(tileBox!.width).toBeGreaterThanOrEqual(40);
  const rowBackgrounds = await choices.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
  expect(rowBackgrounds[0]).not.toBe(rowBackgrounds[1]);
  expect(new Set(rowBackgrounds.slice(1)).size).toBe(1);
  // Tous les espaces au même niveau : les quatre grands, puis la Nef et les
  // Galeries 9 et 10, sans choix « Autres » (choix de l'administrateur parmi
  // huit propositions, le 22 novembre 2026).
  expect(await choices.evaluateAll((buttons) => buttons.map((button) => button.querySelector("span")!.firstChild!.textContent))).toEqual([
    "Galeries 3 et 4", "Galerie 8", "Galerie 7", "Palais des enfants", "Nef", "Galeries 9 et 10",
  ]);
  // Chaque ligne dit ce qu'on y voit : l'exposition en cours et le temps
  // qu'il lui reste, sinon la prochaine avec son délai, dans une pastille.
  await expect(choices.locator("small")).toHaveText(Array.from({ length: 6 }, () => /^(En ce moment : .+|Prochaine : .+ (dans .+|demain|aujourd’hui|à confirmer))$/));
  const childrenPalace = choices.filter({ hasText: "Palais des enfants" });
  await expect(childrenPalace.locator("small > span")).toHaveText("En ce moment : Transparence");
  await expect(childrenPalace.locator("small > i")).toHaveText("encore ~1 an");
  await expect(childrenPalace.locator("small em")).toHaveCSS("color", "rgb(37, 104, 74)");
  await expect(childrenPalace).toHaveAccessibleName("Palais des enfants, 1 exposition au programme. En ce moment : Transparence, encore ~1 an");
  // Sur une ligne « Prochaine », un titre long se coupe, jamais le délai.
  const upcoming = choices.filter({ has: page.locator('small em[data-kind="next"]') }).first();
  await expect(upcoming.locator("small em")).toHaveCSS("color", "rgb(39, 93, 136)");
  const [delayBox, lineBox] = await Promise.all([upcoming.locator("small i").boundingBox(), upcoming.locator("small").boundingBox()]);
  expect(delayBox!.x + delayBox!.width).toBeLessThanOrEqual(lineBox!.x + lineBox!.width + 1);
  expect(await upcoming.locator("small i").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  const choiceBoxes = await choices.evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().toJSON()),
  );
  // Une ligne par espace, l'une sous l'autre sur téléphone ; deux colonnes
  // sur ordinateur.
  const columns = (page.viewportSize()?.width ?? 0) > 720 ? 2 : 1;
  for (let index = 1; index < choiceBoxes.length; index++) {
    if (index % columns) expect(Math.round(choiceBoxes[index].y)).toBe(Math.round(choiceBoxes[index - 1].y));
    else expect(choiceBoxes[index].y).toBeGreaterThanOrEqual(choiceBoxes[index - columns].y + choiceBoxes[index - columns].height - 1);
  }
  await page.mouse.move(0, 0);
  await page.locator('.grand-palais-venue-navigation').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `previews/coherent-expos-${testInfo.project.name}.png` });
  // Une exposition à venir affiche son compte à rebours plutôt que « Prochainement ».
  await expect(page.locator(".useful-expo-timeline article").first()).toHaveAttribute("data-status", "Prochainement");
  await expect(page.locator(".useful-expo-timeline article").first().locator(".expo-card-status em")).toHaveText(/^Dans [0-9]+ jours$|^Demain$/);

  await page.getByRole("tab", { name: /Galerie 8/ }).click();
  // Choisir un espace mène directement à ses expositions, en haut de l'écran.
  // (Jusqu'en haut, sauf si la page est trop courte pour défiler davantage.)
  await expect.poll(() => page.locator(".grand-palais-venue-panel").evaluate((node) =>
    node.getBoundingClientRect().top < 80 || Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 2)).toBe(true);
  await expect(page.locator('.useful-expo-timeline article[data-status="En cours"]').first()).toBeVisible();
  const gallery8CardColors = await page.locator(".useful-expo-timeline article").evaluateAll((nodes) => nodes.map((node) => {
    const style = getComputedStyle(node);
    return `${style.backgroundColor}|${style.borderTopColor}|${style.borderLeftColor}`;
  }));
  expect(new Set(gallery8CardColors).size).toBe(1);
  const gallery8StatusBackgrounds = await page.locator(".useful-expo-timeline article .expo-card-status em").evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
  expect(new Set(gallery8StatusBackgrounds).size).toBe(1);
  const exhibitionBorder = await page.locator('.useful-expo-timeline article[data-status="En cours"]').evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      top: style.borderTopWidth,
      right: style.borderRightWidth,
      bottom: style.borderBottomWidth,
      left: style.borderLeftWidth,
      background: style.backgroundColor,
    };
  });
  expect([exhibitionBorder.top, exhibitionBorder.right, exhibitionBorder.bottom]).toEqual(["1px", "1px", "1px"]);
  expect(exhibitionBorder.left).toBe("5px");
  expect(exhibitionBorder.background).toBe("rgb(233, 221, 247)");
  await expect(page.locator('.useful-expo-timeline article[data-status="En cours"]')).toContainText("Hilma af Klint");
  const officialLink = page.getByRole("link", { name: "Voir sur le site du Grand Palais" }).first();
  await expect(officialLink).toHaveCSS("border-top-style", "solid");
  await expect(officialLink).toHaveCSS("border-radius", "999px");
  await expect(officialLink).toHaveCSS("text-decoration-line", "none");
  await expect(page.locator('.useful-expo-timeline article[data-status="En cours"] .expo-card-status em')).toHaveText("En cours");
  await expect(page.locator(".grand-palais-venue-panel")).toContainText("Girls - Adolescence, mode et rébellion");
  await expect(page.locator(".grand-palais-venue-panel")).not.toContainText("Programmé");
  await page.getByRole("tab", { name: /Galerie 7/ }).click();
  await expect(page.locator(".grand-palais-venue-panel")).toContainText("Le Musée Imaginaire d’Oli");
  await page.getByRole("tab", { name: /Palais des enfants/ }).click();
  await expect(page.locator(".grand-palais-venue-panel")).toContainText("Transparence");

  // La Nef et les Galeries 9 et 10 se choisissent comme les autres espaces.
  const nefTab = page.getByRole("tab", { name: /^Nef,/ });
  await expect(page.getByRole("tab", { name: /^Galeries 9 et 10,/ })).toBeVisible();
  await nefTab.click();
  await expect(nefTab).toHaveAttribute("aria-selected", "true");
  // L'espace choisi prend sa teinte claire, une case pleine et un contour de
  // la même couleur (une fois les transitions finies).
  await expect(nefTab.locator("b")).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect(nefTab).not.toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect.poll(() => nefTab.evaluate((node) => getComputedStyle(node).borderTopColor === getComputedStyle(node.querySelector("b")!).backgroundColor)).toBe(true);
  // Les années se suivent en liste, chacune avec ses expositions.
  const nefYear = (year: number) => page.getByRole("region", { name: `Nef - ${year}` });
  await expect(nefYear(2026).locator("article")).toHaveCount(8);
  await expect(page.locator(".grand-palais-venue-panel")).not.toContainText("Grand Palais d’été");
  await expect(nefYear(2028)).toContainText("Art Basel Paris");
  await expect(nefYear(2028)).not.toContainText(/montage/i);
  await expect(nefYear(2029)).toContainText("Du 17 au 21 octobre 2029");
  await expect(page.locator(".expo-year-heading").first()).toContainText("2026");

  await page.getByRole("tab", { name: /^Galeries 9 et 10,/ }).click();
  await expect(page.locator(".grand-palais-venue-panel")).toContainText("Leandro Erlich");
  await expect(page.locator(".grand-palais-venue-panel")).toContainText("Mika Ninagawa");
  // Peter Doig n'y est plus : le calendrier du 6 novembre 2026 le place aux
  // Galeries 3 et 4, après Jean Arp & Sophie Taeuber-Arp.
  await expect(page.locator(".grand-palais-venue-panel")).not.toContainText("Peter Doig");
  await expect(page.locator(".grand-palais-venue-panel .expo-year-group")).toHaveCount(1);
  await page.getByRole("tab", { name: /^Galeries 3 et 4,/ }).click();
  const galleries34Year = (year: number) => page.getByRole("region", { name: `Galeries 3 et 4 - ${year}` });
  await expect(galleries34Year(2028).locator("article strong")).toHaveText(["Yves Klein", "Dalí"]);
  await expect(galleries34Year(2028).locator("article").filter({ hasText: "Dalí" })).toContainText("Du 19 septembre 2028 au 7 ou 14 janvier 2029");
  await expect(galleries34Year(2029).locator("article strong")).toHaveText(["Jean Arp & Sophie Taeuber-Arp", "Peter Doig"]);
  await expect(galleries34Year(2029).locator("article").filter({ hasText: "Peter Doig" })).toContainText("Du 2 octobre 2029 à fin janvier ou début février 2030");
  await expect(galleries34Year(2030)).toHaveCount(0);

  await page.getByRole("tab", { name: "Inter-expos" }).click();
  await expect(page.getByRole("heading", { name: "Périodes d’inter-expos" })).toBeVisible();
  // Plus de phrase de décompte sous le titre : la liste parle d'elle-même.
  await expect(page.locator(".grand-palais-interexpo-panel")).not.toContainText("où aucune exposition n’est ouverte");
  // Chaque programmation établie dans les trois galeries se termine par la
  // coupure qui la suit, dates en avant.
  const firstProgramme = page.locator(".grand-palais-interexpo-list > *").first();
  await expect(firstProgramme).toHaveClass(/grand-palais-interexpo-open/);
  await expect(firstProgramme).toContainText("Jusqu’au 30 août");
  await expect(firstProgramme).toContainText("Galerie 8");
  const firstInterexpo = firstProgramme.locator(".grand-palais-interexpo-cut");
  await expect(firstInterexpo.locator(".grand-palais-interexpo-length")).toHaveText("23 jours de fermeture");
  await expect(firstInterexpo.locator(".grand-palais-interexpo-cut-range")).toHaveText("Du 31 août au 22 septembre 2026");
  const firstInterexpoStatus = await firstInterexpo.getAttribute("data-status");
  expect(["En cours", "À venir"]).toContain(firstInterexpoStatus);
  await expect(firstInterexpo.locator("em")).toHaveText(firstInterexpoStatus!);
  // La recherche porte sur toute la programmation : elle reste offerte ici.
  await expect(page.getByLabel("Rechercher une exposition")).toHaveCount(1);
  await expect(page.locator(".grand-palais-interexpo-list")).not.toContainText("Nef");
  // Après la dernière coupure, la programmation connue suit, sans coupure.
  const lastProgramme = page.locator(".grand-palais-interexpo-list > *").last();
  await expect(lastProgramme).toHaveClass(/grand-palais-interexpo-open/);
  await expect(lastProgramme.locator(".grand-palais-interexpo-cut")).toHaveCount(0);
  await expect(lastProgramme).toContainText("Peter Doig");
  // Le premier du mois s'écrit « 1er », et une date longue (« au 18 septembre
  // 2028 ») passe son année à la ligne plutôt que de mordre sur le nombre de
  // jours de fermeture.
  await expect(page.locator(".grand-palais-interexpo-cut-range").filter({ hasText: "octobre 2029" })).toHaveText("Du 30 juillet au 1er octobre 2029");
  await expect(page.locator(".grand-palais-interexpo-cut-range").filter({ hasText: "septembre 2028" })).toHaveText("Du 17 juillet au 18 septembre 2028");
  const overlapping = await page.locator(".grand-palais-interexpo-cut").evaluateAll((cuts) => cuts.filter((cut) => {
    const text = document.createRange();
    text.selectNodeContents(cut.querySelector(".grand-palais-interexpo-cut-range")!);
    const right = Math.max(...[...text.getClientRects()].map((rect) => rect.right));
    return right > cut.querySelector(".grand-palais-interexpo-length")!.getBoundingClientRect().left;
  }).map((cut) => cut.querySelector(".grand-palais-interexpo-cut-range")!.textContent));
  expect(overlapping).toEqual([]);
});

test("les vues des Expos forment une bande de couleurs, la vue choisie en plein", async ({ page }) => {
  // Choix de l'administrateur parmi douze propositions, le 22 novembre 2026 ;
  // auparavant, des intercalaires de classeur posés sur la carte.
  await prepareDemo(page);
  await goToSection(page, "program");
  const tabs = page.getByRole("tablist", { name: "Vue de la programmation" });
  // La recherche est au-dessus de la bande.
  const [searchBox, tabsBox] = await Promise.all([page.getByLabel("Rechercher une exposition").boundingBox(), tabs.boundingBox()]);
  expect(searchBox!.y + searchBox!.height).toBeLessThan(tabsBox!.y);
  const tones: Record<string, string> = {
    "En ce moment": "rgb(47, 122, 82)",
    "À venir": "rgb(47, 106, 149)",
    "Par espace": "rgb(133, 99, 26)",
    "Inter-expos": "rgb(138, 61, 34)",
  };
  const pointOf = (name: string) => tabs.getByRole("tab", { name }).evaluate((node) => {
    const style = getComputedStyle(node, "::after");
    return { content: style.content, color: style.backgroundColor };
  });
  for (const [name, tone] of Object.entries(tones)) {
    const tab = tabs.getByRole("tab", { name });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    // La vue choisie prend sa couleur pleine (une fois sa transition finie),
    // s'écrit en blanc, et une pointe à sa couleur la relie à la carte.
    await expect(tab).toHaveCSS("background-color", tone);
    await expect(tab).toHaveCSS("color", "rgb(255, 255, 255)");
    expect(await pointOf(name)).toEqual({ content: '""', color: tone });
    // La bande est détachée de la carte qu'elle commande : la pointe, qui
    // dépasse de moins de 10 px, ne la touche pas.
    const [tabBox, cardBox] = await Promise.all([tab.boundingBox(), page.locator(".grand-palais-view-tools + *").boundingBox()]);
    expect(cardBox!.y - (tabBox!.y + tabBox!.height)).toBeGreaterThan(12);
    // Les autres cases restent en teinte pâle, sans pointe.
    for (const other of Object.keys(tones).filter((item) => item !== name)) {
      await expect(tabs.getByRole("tab", { name: other })).not.toHaveCSS("background-color", tones[other]);
      expect((await pointOf(other)).content).toBe("none");
    }
  }
  // Les quatre cases ont la même hauteur, quel que soit le libellé.
  const heights = await tabs.getByRole("tab").evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
});

test("pendant le choix des dates, le bouton d’enregistrement reste toujours accessible même sur un petit écran", async ({ page }) => {
  // Écran peu haut, comme un petit téléphone : la fenêtre compacte garde le bouton Enregistrer à l'écran.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 });
  await page.clock.setFixedTime(new Date("2026-09-29T12:00:00"));
  await prepareDemo(page);
  await pickCalendarMonth(page, "octobre");
  await page.getByRole("button", { name: "Poser un congé" }).first().click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  const request = page.locator("#request-panel");
  const cta = request.locator(".lrw-cta");
  const workDays = request.locator(".day.work");
  await expect(cta).toBeDisabled();
  await workDays.last().click();
  await workDays.nth(-2).click();
  await expect(request.locator(".lrw-detail-toggle")).toContainText("2 dates choisies");
  await expect(cta).toBeInViewport({ ratio: 0.9 });
  await expect(cta).toBeEnabled();
});

test("plusieurs congés souhaités se posent d’un coup puis se transforment en congés au choix", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-29T12:00:00"));
  await prepareDemo(page);
  await pickCalendarMonth(page, "octobre");
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  const dayDialog = page.locator(".day-modal, [role=dialog]").filter({ hasText: "Que souhaitez-vous faire pour cette journée" });
  const workDays = page.locator(".calendar-grid .day.work");
  const pick = async (index: number) => {
    const day = workDays.nth(index);
    await day.evaluate((cell) => cell.scrollIntoView({ block: "center" }));
    await day.click();
  };

  // « Poser un congé » propose Congé souhaité comme les autres types de congés,
  // sans « Transformer mes souhaits » tant qu’on ne part pas d’un souhait.
  await page.getByRole("button", { name: "Poser un congé" }).first().click();
  await expect(chooser.getByRole("button", { name: /Congé souhaité/ })).toBeVisible();
  await expect(chooser.getByRole("button", { name: /Transformer mes souhaits/ })).toHaveCount(0);
  await chooser.getByRole("button", { name: /Congé souhaité/ }).click();

  const wishRequest = page.locator("#request-panel");
  await expect(wishRequest.getByRole("heading", { name: "Congé souhaité" })).toBeVisible();
  await expect(wishRequest.locator(".lrw-pdf-switch")).toHaveCount(0);
  const reqDays = wishRequest.locator(".lrw-days .lrw-day.work");
  for (const index of [-1, -2, -3]) await reqDays.nth(index).click();
  await expect(wishRequest.locator(".lrw-detail-toggle")).toContainText("3 dates choisies");
  await wishRequest.locator(".lrw-cta").click();
  await expect(page.locator(".calendar-grid .day.wish-day")).toHaveCount(3);

  // Une case qui n’est pas souhaitée ne propose pas de transformer les souhaits.
  await pick(-4);
  await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  await expect(chooser.getByRole("button", { name: /Transformer mes souhaits/ })).toHaveCount(0);
  await chooser.getByRole("button", { name: "Fermer" }).click();

  // Chaque souhait reçoit sa nature dans une liste. Les lignes partent vides :
  // une ligne laissée vide reste un souhait. « Tout en » règle tout d’un geste.
  const openWishDay = async () => {
    const day = page.locator(".calendar-grid .day.wish-day").first();
    await day.evaluate((cell) => cell.scrollIntoView({ block: "center" }));
    await day.click();
    await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  };
  await openWishDay();
  await chooser.getByRole("button", { name: /Transformer mes souhaits\s*3/ }).click();
  const conversion = page.getByRole("dialog", { name: "Transformer 3 souhaits" });
  const rows = conversion.locator(".wish-conversion-list li");
  const summary = conversion.locator(".wish-conversion-summary");
  await expect(rows).toHaveCount(3);
  await expect(summary).toHaveText("Aucune nature choisie : tout reste en souhait.");
  await expect(conversion.getByRole("button", { name: "Choisissez au moins une nature" })).toBeDisabled();
  await conversion.getByRole("button", { name: "Tout en RTT" }).click();
  await expect(summary).toHaveText("3 RTT");
  await conversion.getByRole("button", { name: "Tout en CA" }).click();
  await expect(summary).toHaveText("3 CA");
  // Retoucher la nature choisie vide la ligne : la date reste un souhait.
  await rows.first().getByRole("button", { name: /^CA/ }).click();
  await rows.last().getByRole("button", { name: /^RTT/ }).click();
  await expect(summary).toHaveText("1 CA · 1 RTT · 1 gardé en souhait");
  await conversion.getByRole("button", { name: "Continuer avec 2 congés" }).click();
  const request = page.locator("#request-panel");
  await expect(request.locator(".lrw-detail-toggle")).toContainText("2 dates choisies");
  const detail = await openRequestDetail(request);
  await expect(detail).toContainText("RTT");
  await expect(detail).toContainText("CA");
  await saveRequestPlanningOnly(request);

  // Ces deux souhaits deviennent des congés ; le troisième reste souhaité.
  await expect(page.locator(".calendar-grid .day.wish-day")).toHaveCount(1);
  await expect(page.locator(".calendar-grid .day.leave-day")).toHaveCount(2);
  await openWishDay();
  await expect(chooser.getByRole("button", { name: /Transformer mes souhaits\s*1/ })).toBeVisible();
  // Dans « Autre », le dernier souhait s'annule au lieu d'être transformé.
  await chooser.getByRole("button", { name: /Transformer mes souhaits\s*1/ }).click();
  const lastConversion = page.getByRole("dialog", { name: "Transformer ce souhait" });
  await lastConversion.getByLabel(/^Autre nature/).selectOption("cancel");
  await expect(lastConversion.locator(".wish-conversion-summary")).toHaveText("1 souhait annulé");
  await lastConversion.getByRole("button", { name: "Annuler ce souhait" }).click();
  await expect(page.locator(".calendar-grid .day.wish-day")).toHaveCount(0);
});

test("aucun écran ne déborde à droite sur un petit téléphone, même avec la police agrandie", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Un seul petit écran suffit.");
  // 360 px de large : un Android courant. La police agrandie (réglage
  // d'accessibilité) est imitée en grossissant la racine de 25 %.
  await page.setViewportSize({ width: 360, height: 800 });
  await prepareDemo(page);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const back = page.getByRole("button", { name: "Revenir au tableau de bord de paie" });
  const screens: Array<[string, () => Promise<void>]> = [
    ["Expos · Inter-expos", async () => { await goToSection(page, "program"); await page.getByRole("tab", { name: "Inter-expos" }).click(); }],
    ["Congés", async () => goToSection(page, "leave")],
    ["Collègues", async () => goToSection(page, "colleagues")],
    ["Docs · Contacts", async () => { await goToSection(page, "documents"); await page.getByRole("tab", { name: "Contacts" }).click(); }],
    ["Ma paie · L’année", async () => {
      await goToSection(page, "pay");
      if (await back.count()) await back.click();
      await page.locator(".pay-bulletin-shortcut", { hasText: "L’année" }).click();
    }],
  ];
  for (const scale of ["100%", "125%"]) {
    await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, scale);
    for (const [name, open] of screens) {
      await open();
      await expect.poll(overflow, { message: `${name} déborde à droite (police ${scale})` }).toBe(0);
    }
  }
  // Le tableau de l'année tient sans défiler à police normale ; agrandie, il
  // défile dans son cadre sans élargir la page.
  await page.evaluate(() => { document.documentElement.style.fontSize = "100%"; });
  await expect.poll(() => page.evaluate(() => {
    const shell = document.querySelector(".pay-year-table-shell")!;
    return shell.scrollWidth - shell.clientWidth;
  })).toBe(0);
});

test("le mois, son panneau et ses flèches se lisent en tête du calendrier, pendant une demande aussi", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-09T12:00:00"));
  await prepareDemo(page);
  // Depuis le 9 novembre 2026, la barre du mois est toujours en tête du
  // calendrier et c'est le seul endroit où l'on change de période : le titre
  // ouvre le panneau du mois (l'année et ses flèches, les douze mois,
  // Aujourd'hui), ses flèches l'encadrent ; la carte Mon planning n'a plus de
  // barre de période.
  const nav = page.locator(".month-card-nav");
  const title = nav.locator(".month-card-title");
  await expect(nav).toBeVisible();
  await expect(title).toHaveText(/^novembre 2026$/i);
  // Attendre que l'accueil au-dessus du planning soit chargé avant de mesurer
  // la stabilité de la barre de navigation entre 6 semaines et 5 semaines.
  await expect(page.locator(".today-overview")).toBeVisible();
  const measureCalendarLayout = () => page.evaluate(() => {
    const controls = document.querySelector(".month-card-nav .month-card-controls")!.getBoundingClientRect();
    const grid = document.querySelector(".month-card .calendar-grid")!.getBoundingClientRect();
    return {
      x: controls.left,
      y: controls.top + window.scrollY,
      gridHeight: grid.height,
      docHeight: document.documentElement.scrollHeight,
    };
  });
  const novLayout = await measureCalendarLayout();
  await nav.getByRole("button", { name: "Mois suivant" }).click();
  await expect(title).toHaveText(/^décembre 2026$/i);
  const decLayout = await measureCalendarLayout();
  expect(Math.abs(decLayout.x - novLayout.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(decLayout.y - novLayout.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(decLayout.gridHeight - novLayout.gridHeight)).toBeLessThanOrEqual(1);
  expect(Math.abs(decLayout.docHeight - novLayout.docHeight)).toBeLessThanOrEqual(1);
  await nav.getByRole("button", { name: "Aujourd’hui" }).click();
  await expect(title).toHaveText(/^novembre 2026$/i);
  await expect(page.locator(".calendar-toolbar")).toHaveCount(0);
  const panel = page.getByRole("dialog", MONTH_PANEL);
  const months = panel.getByRole("listbox", { name: "Mois du calendrier" }).getByRole("option");
  const monthOption = (name: string) => months.filter({ hasText: new RegExp(`^${name}$`) });
  await openMonthPanel(page);
  await expect(months).toHaveCount(12);
  // Le mois affiché est plein ; l'année change tout de suite, sans fermer le
  // panneau ; un mois choisi le ferme.
  await expect(monthOption("novembre")).toHaveAttribute("aria-selected", "true");
  await panel.getByRole("button", { name: "Année suivante" }).click();
  await expect(title).toHaveText(/^novembre 2027$/i);
  await expect(panel).toBeVisible();
  await monthOption("mars").click();
  await expect(title).toHaveText(/^mars 2027$/i);
  await expect(panel).toHaveCount(0);
  // Loin du mois en cours, celui d'aujourd'hui est cerclé, dans son année.
  await openMonthPanel(page);
  await expect(monthOption("mars")).toHaveAttribute("aria-selected", "true");
  await expect(monthOption("novembre")).not.toHaveClass(/today-month/);
  await panel.getByRole("button", { name: "Année précédente" }).click();
  await expect(title).toHaveText(/^mars 2026$/i);
  await expect(monthOption("novembre")).toHaveClass(/today-month/);
  // « Aujourd'hui » n'est plus dans le panneau mais directement sous le mois.
  await expect(panel.getByRole("button", { name: "Aujourd’hui" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await nav.getByRole("button", { name: "Aujourd’hui" }).click();
  await expect(title).toHaveText(/^novembre 2026$/i);
  await pickCalendarMonth(page, "mars");
  await expect(title).toHaveText(/^mars 2026$/i);
  await page.getByRole("button", { name: "Poser un congé" }).first().click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  const request = page.locator("#request-panel");
  await expect(request).toBeInViewport();
  const reqNav = request.locator(".month-card-nav");
  const reqTitle = reqNav.locator(".month-card-title");
  await expect(reqNav).toBeVisible();
  await reqNav.getByRole("button", { name: "Mois suivant" }).click();
  await expect(reqTitle).toHaveText(/^avril 2026$/i);
  await reqNav.getByRole("button", { name: "Mois précédent" }).click();
  await expect(reqTitle).toHaveText(/^mars 2026$/i);
  // La demande fermée, la barre du mois reste en tête du calendrier.
  await request.getByRole("button", { name: "Fermer" }).click();
  await expect(nav).toBeVisible();
  await expect(title).toHaveText(/^mars 2026$/i);
});

test("un congé de l’année suivante se pose à l’avance sur le solde de cette année-là", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-04T12:00:00"));
  await prepareDemo(page);
  await page.getByRole("button", { name: "Poser un congé" }).first().click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  const request = page.locator("#request-panel");
  for (let step = 0; step < 3; step += 1) await request.locator(".month-card-nav").getByRole("button", { name: "Mois suivant" }).click();
  await expect(request.locator(".month-card-title")).toHaveText(/^janvier 2027$/i);
  const day = request.locator(".day.work").first();
  await expect(day).toHaveAttribute("aria-label", /janvier 2027/);
  await day.click();
  // Le solde repart au 1er janvier : la date compte sur le solde de 2027.
  await expect(request.getByRole("button", { name: "Choisir le type d’absence" })).toContainText(/reste \d+\s*j/);
  await expect(request.locator(".lrw-alert")).toHaveCount(0);
  await expect(request.locator(".lrw-cta")).toBeEnabled();
});

test("depuis une case du planning, les souhaits se posent et se transforment par le même parcours", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-29T12:00:00"));
  await prepareDemo(page);
  await pickCalendarMonth(page, "octobre");
  const workDays = page.locator(".calendar-grid .day.work");
  const openDay = async (index: number) => {
    const day = workDays.nth(index);
    await day.evaluate((cell) => cell.scrollIntoView({ block: "center" }));
    await day.click();
  };
  const dayDialog = page.locator(".day-modal, [role=dialog]").filter({ hasText: "Que souhaitez-vous faire pour cette journée" });
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });

  // La case touchée ouvre la fiche, puis « Congé » : Congé souhaité ouvre la
  // même fenêtre de demande que les autres congés, avec la date pré-sélectionnée.
  await openDay(-1);
  await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  await chooser.getByRole("button", { name: /Congé souhaité/ }).click();
  const wishPanel = page.locator("#request-panel");
  await expect(wishPanel.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  await wishPanel.locator(".lrw-days .lrw-day.work").nth(-2).click();
  await expect(wishPanel.locator(".lrw-detail-toggle")).toContainText("2 dates choisies");
  await wishPanel.locator(".lrw-cta").click();
  await expect(page.locator(".calendar-grid .day.wish-day")).toHaveCount(2);

  // La fiche d’un jour souhaité le transforme en congé, nature au choix ;
  // elle propose aussi de transformer tous les souhaits d’un coup.
  await openDay(-1);
  await expect(page.getByRole("button", { name: "Transformer mes 2 souhaits" })).toBeVisible();
  await page.getByRole("button", { name: "Transformer en congé" }).click();
  const conversion = page.getByRole("dialog", { name: "Transformer ce souhait" });
  await conversion.locator(".wish-conversion-list li").getByRole("button", { name: /^RTT/ }).click();
  await conversion.getByRole("button", { name: "Continuer" }).click();
  const request = page.locator("#request-panel");
  await expect(request.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  const detail = await openRequestDetail(request);
  await expect(detail).toContainText("RTT");
  await saveRequestPlanningOnly(request);
  await expect(page.locator(".calendar-grid .day.wish-day")).toHaveCount(1);

  // Une case dont le souhait a été validé ne redemande plus quoi faire du souhait
  // et ne propose plus « Transformer mes souhaits » ; seule une case encore souhaitée le fait.
  await openDay(-3);
  await expect(dayDialog.locator(".wish-decision")).toHaveCount(0);
  await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  await expect(chooser.getByRole("button", { name: /Transformer mes souhaits/ })).toHaveCount(0);
  await chooser.getByRole("button", { name: "Fermer" }).click();
  const wishDay = page.locator(".calendar-grid .day.wish-day").first();
  await wishDay.evaluate((cell) => cell.scrollIntoView({ block: "center" }));
  await wishDay.click();
  await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  await expect(chooser.getByRole("button", { name: /Transformer mes souhaits\s*1/ })).toBeVisible();
});

test("un congé souhaité se pose aussi le matin ou l’après-midi et se transforme en demi-journée", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-29T12:00:00"));
  await prepareDemo(page);
  await pickCalendarMonth(page, "octobre");
  const workDays = page.locator(".calendar-grid .day.work");
  const pick = async (index: number) => {
    const day = workDays.nth(index);
    await day.evaluate((cell) => cell.scrollIntoView({ block: "center" }));
    await day.click();
  };
  const dayDialog = page.locator(".day-modal, [role=dialog]").filter({ hasText: "Que souhaitez-vous faire pour cette journée" });

  // Depuis une case : la fenêtre Congé souhaité ouvre le jour touché en journée,
  // puis « Matin » s'applique à la date seule et aux dates touchées ensuite.
  await pick(-1);
  await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /Congé souhaité/ }).click();
  const panel = page.locator("#request-panel");
  const reqDays = panel.locator(".lrw-days .lrw-day.work");
  const durationBtn = panel.getByRole("button", { name: "Durée du congé" });
  await expect(durationBtn).toContainText("Journée");
  // « Matin » s’applique aussi à la date de départ, déjà choisie.
  await durationBtn.click();
  await panel.getByRole("menuitemradio", { name: /^Matin/ }).click();
  await expect(reqDays.nth(-1)).toHaveClass(/is-half half-morning/);
  await reqDays.nth(-2).click();
  await expect(reqDays.nth(-2)).toHaveClass(/is-half half-morning/);
  // Une date déjà choisie, touchée avec un autre moment, en change.
  await durationBtn.click();
  await panel.getByRole("menuitemradio", { name: /^Après-midi/ }).click();
  await reqDays.nth(-1).click();
  await expect(reqDays.nth(-1)).toHaveClass(/is-half half-afternoon/);
  await expect(panel.locator(".lrw-detail-toggle")).toContainText("2 dates choisies");
  await expect(panel.locator(".lrw-cta")).toContainText("Enregistrer · 1 jour");
  await panel.locator(".lrw-cta").click();
  await expect(workDays.nth(-2)).toHaveClass(/wish-day wish-morning/);
  await expect(workDays.nth(-1)).toHaveClass(/wish-day wish-afternoon/);
  await expect(workDays.nth(-1)).toHaveAttribute("aria-label", /congé souhaité l’après-midi/);

  // Transformé en RTT, qui ne se pose pas en demi-journée, le souhait du
  // matin devient une journée entière.
  await pick(-2);
  await expect(page.locator(".wish-decision")).toContainText("Congé souhaité le matin");
  await page.getByRole("button", { name: "Transformer en congé" }).click();
  const conversion = page.getByRole("dialog", { name: "Transformer ce souhait" });
  await expect(conversion.locator(".wish-conversion-date small")).toHaveText("matin");
  // Déjà d'un matin, il ne se recoupe pas en demi-journée : « Autre »
  // ne propose que son annulation.
  await expect(conversion.getByRole("combobox").locator("option")).toHaveText(["Autre", "Annuler le souhait"]);
  await conversion.locator(".wish-conversion-list li").getByRole("button", { name: /^RTT/ }).click();
  await expect(conversion.locator(".wish-conversion-summary")).toHaveText("1 RTT");
  await conversion.getByRole("button", { name: "Continuer" }).click();
  const request = page.locator("#request-panel");
  const detail = await openRequestDetail(request);
  await expect(detail).toContainText("RTT");
  await expect(detail).not.toContainText(/demi-journée/i);
  await saveRequestPlanningOnly(request);
  await expect(workDays.nth(-2)).toHaveAttribute("aria-label", /RTT/);
  await expect(workDays.nth(-2)).not.toHaveAttribute("aria-label", /Demi-journée/);
  await expect(workDays.nth(-2)).not.toHaveClass(/wish-day/);
});

test("un jour exceptionnel se pose en journée entière, un Divers aussi en demi-journée", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-29T12:00:00"));
  await prepareDemo(page);
  await pickCalendarMonth(page, "octobre");
  const day = (label: RegExp) => page.getByRole("button", { name: label }).first();

  // ASA : toujours en journée entière, la date se choisit sans demander de durée.
  await page.getByRole("button", { name: "Poser un congé" }).first().click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  const panel = page.locator("#request-panel");
  await chooseRequestType(panel, /Jour exceptionnel/);
  await panel.getByRole("button", { name: /^jeudi 1 octobre 2026/i }).click();
  const duration = page.locator(".time-modal");
  await expect(duration).toHaveCount(0);
  const detail = await openRequestDetail(panel);
  await expect(detail).toContainText("Jour exceptionnel");
  await expect(detail).not.toContainText("demi-journée");
  await saveRequestPlanningOnly(panel);
  await expect(day(/^jeudi 1 octobre 2026/i)).not.toHaveAttribute("aria-label", /Demi-journée/);

  // Divers l'après-midi.
  await page.getByRole("button", { name: "Poser un congé" }).first().click();
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  await chooser.getByRole("button", { name: /^Divers/ }).click();
  await panel.getByRole("button", { name: /^vendredi 2 octobre 2026/i }).click();
  await duration.getByRole("radio", { name: /L’après-midi/ }).click();
  await duration.getByRole("button", { name: "Valider" }).click();
  await panel.locator(".lrw-cta").click();
  await expect(day(/^vendredi 2 octobre 2026/i)).toHaveAttribute("aria-label", /Demi-journée après-midi · Divers/);
  // La moitié posée garde le jaune de Divers en journée entière.
  expect(await day(/^vendredi 2 octobre 2026/i).evaluate((cell) => getComputedStyle(cell, "::after").backgroundColor)).toBe("rgb(243, 216, 132)");

  // Depuis une case : la fiche du jour mène au même choix de durée, et la
  // validation enregistre aussitôt, sans autre bouton.
  await day(/^mardi 6 octobre 2026/i).click();
  await (await openDayLeaveChooser(page.getByRole("dialog"))).getByRole("button", { name: /^Divers/ }).click();
  await expect(duration.getByRole("heading", { name: "Journée ou demi-journée ?" })).toBeVisible();
  await duration.getByRole("radio", { name: /Le matin/ }).click();
  await duration.getByRole("button", { name: "Valider" }).click();
  await expect(page.locator("#request-panel")).toHaveCount(0);
  await expect(day(/^mardi 6 octobre 2026/i)).toHaveAttribute("aria-label", /Demi-journée matin · Divers/);
  // Fermer la fenêtre de durée n'enregistre rien.
  await day(/^mercredi 7 octobre 2026/i).click();
  await (await openDayLeaveChooser(page.getByRole("dialog"))).getByRole("button", { name: /^Divers/ }).click();
  await duration.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator("#request-panel")).toHaveCount(0);
  await expect(day(/^mercredi 7 octobre 2026/i)).not.toHaveAttribute("aria-label", /Divers/);
});

test("le poste du jour se choisit dans la fiche et se lit dans la semaine des collègues", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-28T12:00:00"));
  await prepareDemo(page);
  // Premier jour travaillé du groupe 2 à partir du 29 septembre, hors férié et fermeture.
  const closures = new Set(GRAND_PALAIS_EXCEPTIONAL_CLOSURES.map((closure) => closure.date));
  let day = localDate(2026, 8, 29);
  while (getDayInfo(day, 2).kind !== "work" || getDayInfo(day, 2).holiday || closures.has(dateKey(day))) day = addDays(day, 1);
  const cell = () => page.locator(".month-card .day").filter({ has: page.locator(".date-number", { hasText: new RegExp(`^${day.getDate()}$`) }) }).first();
  if (day.getMonth() !== 8) await pickCalendarMonth(page, "octobre");
  await page.getByRole("button", { name: new RegExp(`^${longDate(day)}`, "i") }).first().click();
  const dialog = page.getByRole("dialog");
  const posts = dialog.locator(".day-work-post");
  await expect(posts).toContainText("en salles par défaut");
  await expect(posts.getByRole("button")).toHaveText([/Accueil/, /Billetterie/]);
  await posts.getByRole("button", { name: /Accueil/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(cell().locator(".work-post-marker")).toHaveText("A");
  // Décocher l'accueil ramène en salle : plus de lettre.
  await cell().click();
  await expect(page.getByRole("dialog").locator(".day-work-post button[aria-pressed=\"true\"]")).toHaveText(/Accueil/);
  await page.getByRole("dialog").getByRole("button", { name: /Billetterie/ }).click();
  await expect(cell().locator(".work-post-marker")).toHaveText("B");

  await goToSection(page, "colleagues");
  const week = page.locator(".colleague-week-table");
  await expect(week).toBeVisible();
  await expect(week.locator(".is-self .colleague-week-cell[title=\"Travail · Billetterie\"]")).toHaveCount(1);
  await expect(page.locator(".colleague-week-legend")).toContainText("Accueil");
});

test("l’accueil affiche le poste choisi aujourd’hui et au prochain jour travaillé", async ({ page }) => {
  // Deux jours travaillés de suite du groupe 2 en octobre, hors férié et fermeture.
  const closures = new Set(GRAND_PALAIS_EXCEPTIONAL_CLOSURES.map((closure) => closure.date));
  const plain = (date: Date) => getDayInfo(date, 2).kind === "work" && !getDayInfo(date, 2).holiday && !closures.has(dateKey(date));
  let day = localDate(2026, 9, 5);
  while (!plain(day) || !plain(addDays(day, 1))) day = addDays(day, 1);
  const next = addDays(day, 1);
  await page.clock.setFixedTime(new Date(`${dateKey(day)}T12:00:00`));
  await prepareDemo(page);
  await expect(page.locator(".today-status")).toContainText("Travail");
  for (const [date, post] of [[day, /Accueil/], [next, /Billetterie/]] as const) {
    await page.getByRole("button", { name: new RegExp(`^${longDate(date)}`, "i") }).first().click();
    await page.getByRole("dialog").locator(".day-work-post").getByRole("button", { name: post }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(page.locator(".today-status strong")).toHaveText("Accueil");
  await expect(page.locator(".today-next-work .today-block-note")).toContainText("Billetterie");
});

test("le tampon de fermeture conserve la date lisible sur ordinateur et téléphone", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await pickCalendarMonth(page, "septembre");

  const markers = page.locator(".month-card .exceptional-closure-marker");
  await expect(markers).toHaveCount(3);
  await expect(markers.first()).toHaveAttribute("src", "/exceptional-closure-icon.webp");
  const firstClosedDay = page.getByRole("button", { name: /mercredi 9 septembre 2026.*Fermeture exceptionnelle du Grand Palais/i });
  await expect(firstClosedDay).toBeVisible();
  const visibleDate = firstClosedDay.locator(".exceptional-closure-date");
  await expect(visibleDate).toHaveText("9");
  await expect(visibleDate).toBeVisible();
  await expect(visibleDate).toHaveCSS("border-top-style", "none");
  await expect(visibleDate).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await firstClosedDay.click();
  const closedDayDialog = page.getByRole("dialog", { name: /mercredi 9 septembre 2026/i });
  // Le champ ne s'ouvre qu'à la demande, par la tuile « Notes ».
  await expect(closedDayDialog.locator("textarea")).toHaveCount(0);
  await closedDayDialog.getByRole("button", { name: "Ajouter une note" }).click();
  await closedDayDialog.locator("textarea").fill("Inventaire après fermeture");
  await closedDayDialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(firstClosedDay).toHaveClass(/exceptional-closure-day/);
  const closedNoteBand = firstClosedDay.locator(".note-band");
  await expect(closedNoteBand).toBeVisible();
  await expect(closedNoteBand).toHaveCSS("z-index", "9");
  const [closedDayBox, closedNoteBandBox] = await Promise.all([
    firstClosedDay.boundingBox(),
    closedNoteBand.boundingBox(),
  ]);
  expect(closedDayBox).not.toBeNull();
  expect(closedNoteBandBox).not.toBeNull();
  expect(closedNoteBandBox!.x).toBeGreaterThan(closedDayBox!.x);
  expect(closedNoteBandBox!.x + closedNoteBandBox!.width).toBeLessThan(closedDayBox!.x + closedDayBox!.width);
  await expect(page.getByRole("button", { name: /jeudi 10 septembre 2026.*Fermeture exceptionnelle du Grand Palais/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /samedi 26 septembre 2026.*Fermeture exceptionnelle du Grand Palais/i })).toBeVisible();
  const [dayBox, markerBox] = await Promise.all([firstClosedDay.boundingBox(), markers.first().boundingBox()]);
  expect(dayBox).not.toBeNull();
  expect(markerBox).not.toBeNull();
  expect(Math.abs(dayBox!.width - markerBox!.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(dayBox!.height - markerBox!.height)).toBeLessThanOrEqual(2);
});

test("une galerie d’« Ouvert aujourd’hui » affiche sa programmation", async ({ page }) => {
  // Le 28 août 2026, une grande galerie et un autre espace sont ouverts.
  await page.clock.setFixedTime(new Date("2026-08-28T12:00:00"));
  await prepareDemo(page);
  await goToSection(page, "program");
  const chips = page.locator(".grand-palais-summary-list button");
  await expect(chips.first()).toBeVisible();
  const labels = await chips.allInnerTexts();
  expect(labels).toContain("Galeries 9 et 10");
  expect(labels.length).toBeGreaterThan(1);
  const search = page.getByPlaceholder("Titre de l’exposition");
  for (const label of [labels[0], "Galeries 9 et 10"]) {
    // Une recherche en cours ne cache pas la programmation demandée.
    await search.fill("Exposition");
    await page.getByRole("button", { name: `Voir la programmation : ${label}` }).click();
    await expect(page.getByRole("tab", { name: "Par espace" })).toHaveAttribute("aria-selected", "true");
    await expect(search).toHaveValue("");
    const panel = page.getByRole("region", { name: `Programmation ${label}` });
    await expect(panel.getByRole("heading", { level: 3 })).toHaveText(label);
    await expect(panel).toBeInViewport();
    await page.getByRole("tab", { name: "En ce moment", exact: true }).click();
  }
});

test("les notes d’une journée s’affichent en cartes séparées, se modifient, se suppriment directement et se posent sur plusieurs dates", async ({ page }) => {
  await prepareDemo(page);
  const free = page.locator(".calendar-grid .day.work:not(.has-note)").last();
  const dayName = (await free.getAttribute("aria-label"))!.split(",")[0];
  const cell = page.locator(`.calendar-grid .day[aria-label^="${dayName},"]`);
  const dialog = page.getByRole("dialog", { name: new RegExp(dayName, "i") });
  const open = async () => {
    await cell.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await cell.click();
    await expect(dialog).toBeVisible();
  };

  // Une note écrite avec un trait devient une carte propre sans tiret superflu.
  await open();
  await dialog.getByRole("button", { name: "Ajouter une note" }).click();
  await dialog.locator("#note-text").fill("– Psy 11h45");
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
  const cards = dialog.locator(".dn-card:not(.ag)");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Psy 11h45");
  await expect(cards.first()).not.toContainText("–");

  // Un second ajout crée une deuxième carte et affiche 2 points blancs sur le ruban de la case.
  await dialog.getByRole("button", { name: "Ajouter une note" }).click();
  await dialog.locator("#note-text").fill("Mécénat 18h30 / 22h30");
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1)).toContainText("Mécénat 18h30 / 22h30");
  await dialog.getByRole("button", { name: "Fermer" }).click();
  await expect(cell.locator(".note-band .note-dot")).toHaveCount(2);

  // Modifier une carte précise, puis supprimer l’autre directement après confirmation.
  await open();
  await cards.first().getByRole("button", { name: /Modifier la note :/ }).click();
  await dialog.locator("#note-text").fill("Psy 12h00");
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(cards.first()).toContainText("Psy 12h00");
  await cards.nth(1).getByRole("button", { name: /Supprimer la note :/ }).click();
  await answerConfirm(page, true, "Supprimer cette note");
  await expect(cards).toHaveCount(1);

  // Sélecteur multi-dates intégré directement dans la fenêtre.
  await dialog.getByRole("button", { name: "Ajouter une note" }).click();
  await dialog.locator("#note-text").fill("Note multi-dates");
  await dialog.getByRole("button", { name: "Choisir le ou les jours" }).click();
  await dialog.locator(".dn-day.work:not(.on)").first().click();
  await dialog.getByRole("button", { name: "Enregistrer sur 2 dates" }).click();
  await expect(dialog).toBeHidden();
});

test("un congé posé un jour de fermeture garde sa nature par-dessus le tampon", async ({ page }) => {
  // Le 24 octobre 2026, fermeture exceptionnelle, un congé annuel posé ce jour-là.
  await page.clock.setFixedTime(new Date("2026-10-24T09:00:00"));
  await prepareDemo(page, true);
  const closedLeaveDay = page.locator(".month-card .day.today.exceptional-closure-day.leave-annual");
  await expect(closedLeaveDay).toBeVisible();
  const marker = closedLeaveDay.locator(".leave-calendar-marker");
  await expect(marker).toHaveText("CA");
  await expect(marker).toHaveCSS("z-index", "9");
  // La pastille passe au-dessus du tampon (les deux ignorent le pointeur,
  // d'où une comparaison des plans plutôt qu'un elementFromPoint).
  await expect(closedLeaveDay.locator(".exceptional-closure-marker")).toHaveCSS("z-index", "7");
  await marker.scrollIntoViewIfNeeded();
  await expect(marker).toBeVisible();
});

test("les vacances scolaires restent facultatives et respectent la zone choisie", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await page.addInitScript(() => {
    localStorage.setItem("planning:school-vacations-v1", "1");
    localStorage.setItem("planning:school-zone-v1", "C");
  });
  await prepareDemo(page);
  const vacationSwitch = page.getByRole("switch", { name: /Vacances scolaires/ });
  await expect(vacationSwitch).toHaveAttribute("aria-checked", "true");
  // Sélecteur direct A / B / C sur la ligne : la zone C est active en un appui.
  await expect(page.getByRole("button", { name: "Zone C", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Zone A", exact: true })).toHaveAttribute("aria-pressed", "false");
  // Le réglage suit le compteur des jours travaillés dans la carte.
  const [counterBox, settingsBox] = await Promise.all([
    page.locator(".planning-command-section .worked-days").boundingBox(),
    page.locator(".school-vacation-settings").boundingBox(),
  ]);
  expect(counterBox).not.toBeNull();
  expect(settingsBox).not.toBeNull();
  expect(settingsBox!.y).toBeGreaterThanOrEqual(counterBox!.y + counterBox!.height);
  await pickCalendarMonth(page, "octobre");
  await expect(page.locator(".school-vacation-month-summary")).toContainText("Vacances de la Toussaint");
  await expect(page.locator(".month-card .school-vacation-day")).toHaveCount(15);
  // Une barre violette à gauche de la case, de la couleur de l’interrupteur.
  expect(await page.locator(".month-card .school-vacation-day.work").first().evaluate((cell) => getComputedStyle(cell, "::before").backgroundColor)).toBe("rgb(116, 70, 214)");
  const vacationDay = page.getByRole("button", { name: /mardi 20 octobre 2026.*vacances scolaires/i });
  await vacationDay.click();
  const vacationDialog = page.getByRole("dialog", { name: /mardi 20 octobre 2026/i });
  await vacationDialog.getByRole("button", { name: /Fermeture exceptionnelle.*Ajouter CLOSED/i }).click();
  const closedVacationDay = page.getByRole("button", {
    name: /mardi 20 octobre 2026.*Fermeture exceptionnelle ajoutée manuellement.*vacances scolaires/i,
  });
  const [closedDayBox, closedMarkerBox] = await Promise.all([
    closedVacationDay.boundingBox(),
    closedVacationDay.locator(".exceptional-closure-marker").boundingBox(),
  ]);
  expect(closedDayBox).not.toBeNull();
  expect(closedMarkerBox).not.toBeNull();
  // La fermeture laisse voir, à gauche, la barre violette des vacances.
  expect(closedMarkerBox!.x).toBeGreaterThan(closedDayBox!.x + 4);
  expect(await closedVacationDay.evaluate((cell) => getComputedStyle(cell, "::before").left)).toBe("0px");
  // Changer de zone directement en un appui sur « A ».
  await page.getByRole("button", { name: "Zone A", exact: true }).click();
  await expect(page.getByRole("button", { name: "Zone A", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Zone C", exact: true })).toHaveAttribute("aria-pressed", "false");
  await vacationSwitch.click();
  await expect(page.locator(".school-vacation-month-summary")).toHaveCount(0);
  await expect(page.locator(".month-card .school-vacation-day")).toHaveCount(0);
});

test("les sigles de congé restent lisibles à côté de l’encadré d’Agnès sur écran fermé", async ({ page }) => {
  await prepareDemo(page);
  await page.setViewportSize({ width: 344, height: 900 });
  const day = page.locator(".month-card .day").first();
  await day.evaluate((node) => {
    node.classList.add("agnes-leave-day", "leave-day", "leave-annual");
    node.querySelector(".date-number, .holiday-date")?.classList.add("agnes-leave-date");
    const marker = document.createElement("span");
    marker.className = "leave-calendar-marker leave-calendar-marker-annual";
    marker.textContent = "CA";
    node.append(marker);
  });
  const marker = day.locator(".leave-calendar-marker-annual");
  const date = day.locator(".agnes-leave-date");
  await expect(marker).toBeVisible();
  // Le sigle garde sa taille habituelle ; c'est le numéro encadré de rouge qui
  // remonte pour lui laisser la place, sans chevauchement.
  await expect(marker).toHaveCSS("font-size", "10px");
  const [markerBox, dateBox, dayBox] = await Promise.all([marker.boundingBox(), date.boundingBox(), day.boundingBox()]);
  expect(markerBox).not.toBeNull();
  expect(dateBox).not.toBeNull();
  expect(dayBox).not.toBeNull();
  expect(markerBox!.y).toBeGreaterThanOrEqual(dateBox!.y + dateBox!.height + 2);
  expect(dateBox!.y).toBeGreaterThanOrEqual(dayBox!.y);
  const closedRightGap = dayBox!.x + dayBox!.width - markerBox!.x - markerBox!.width;
  const closedBottomGap = dayBox!.y + dayBox!.height - markerBox!.y - markerBox!.height;
  expect(closedRightGap).toBeGreaterThanOrEqual(3);
  expect(closedRightGap).toBeLessThanOrEqual(7);
  expect(closedBottomGap).toBeGreaterThanOrEqual(3);
  expect(closedBottomGap).toBeLessThanOrEqual(7);

  await page.setViewportSize({ width: 900, height: 1000 });
  const [wideMarkerBox, wideDayBox] = await Promise.all([marker.boundingBox(), day.boundingBox()]);
  expect(wideMarkerBox).not.toBeNull();
  expect(wideDayBox).not.toBeNull();
  expect(wideDayBox!.x + wideDayBox!.width - wideMarkerBox!.x - wideMarkerBox!.width).toBeGreaterThanOrEqual(4);
  expect(wideDayBox!.y + wideDayBox!.height - wideMarkerBox!.y - wideMarkerBox!.height).toBeGreaterThanOrEqual(4);
});

test("une fermeture exceptionnelle peut être ajoutée puis retirée manuellement", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await pickCalendarMonth(page, "septembre");

  const day = page.getByRole("button", { name: /vendredi 11 septembre 2026/i });
  await day.click();
  const dialog = page.getByRole("dialog", { name: /vendredi 11 septembre 2026/i });
  await dialog.getByRole("button", { name: /Fermeture exceptionnelle.*Ajouter CLOSED/i }).click();

  const manuallyClosed = page.getByRole("button", {
    name: /vendredi 11 septembre 2026.*Fermeture exceptionnelle ajoutée manuellement/i,
  });
  await expect(manuallyClosed.locator(".exceptional-closure-marker")).toBeVisible();
  await expect(manuallyClosed.locator(".exceptional-closure-date")).toHaveText("11");

  await manuallyClosed.click();
  const reopenedDialog = page.getByRole("dialog", { name: /vendredi 11 septembre 2026/i });
  await reopenedDialog.getByRole("button", { name: /Fermeture exceptionnelle.*Retirer CLOSED/i }).click();
  await expect(day.locator(".exceptional-closure-marker")).toHaveCount(0);
});

test("une modification repérée par la veille montre l’ancien et le nouveau tarif", async ({ page }) => {
  const before = { id: "event-glace", title: "Grand Palais de Glace", startDate: "2026-12-06", endDate: "2027-01-04", url: "https://www.grandpalais.fr/fr/programme/glace", venueKey: "nef", venueLabel: "Nef", prices: [{ group: "Session du matin", label: "Plein tarif", amount: 15 }] };
  const after = { ...before, endDate: "2027-01-11", prices: [{ group: "Session du matin", label: "Plein tarif", amount: 17 }] };
  await page.route("**/api/gp-program", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    approved: [before],
    pending: [{ id: "proposal-glace", kind: "changed", detectedAt: "2026-10-25T00:02:00.000Z", previous: before, next: after }],
    isAdmin: true,
    lastCheckedAt: "2026-10-25T00:02:00.000Z",
  }) }));
  await prepareDemo(page);
  await goToSection(page, "program");
  const changes = page.getByRole("list", { name: "Ce qui a changé" });
  await expect(changes.locator("li")).toHaveCount(2);
  await expect(changes.locator("li").first()).toContainText("Fin");
  await expect(changes.locator("li").first()).toContainText("4 janvier 2027→11 janvier 2027");
  await expect(changes.locator("li").last()).toContainText("Session du matin · Plein tarif");
  await expect(changes.locator("li").last().locator("s")).toHaveText("15 €");
  await expect(changes.locator("li").last()).toContainText("17 €");
});

test("une soirée d’ouverture validée s’ajoute à son exposition sans la remplacer, cas de Girls", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00"));
  const soiree = {
    id: "soiree-girls",
    title: "Soirée d'ouverture ! Exposition \"Girls. Adolescence, mode, rébellion\"",
    startDate: "2026-12-11",
    endDate: "2026-12-11",
    url: "https://www.grandpalais.fr/fr/programme/soiree-douverture-exposition-girls-adolescence-mode-rebellion",
    venueKey: "gallery8",
    venueLabel: "Galerie 8",
    prices: [{ label: "Gratuit", amount: 0 }],
  };
  await page.route("**/api/gp-program", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    approved: [soiree],
    pending: [],
    isAdmin: false,
    sitePrices: [{ title: soiree.title, url: soiree.url, startDate: soiree.startDate, endDate: soiree.endDate, prices: soiree.prices }],
  }) }));
  await prepareDemo(page);
  await goToSection(page, "program");
  await page.getByRole("tab", { name: "Par espace" }).click();
  await page.getByRole("tab", { name: /Galerie 8/ }).click();
  const cards = page.locator(".grand-palais-venue-panel .useful-expo-timeline article");
  // L'exposition garde sa carte et son tarif ; la soirée a la sienne.
  await expect(cards.filter({ hasText: "Girls - Adolescence, mode et rébellion" })).toHaveCount(1);
  await expect(cards.filter({ hasText: "Girls - Adolescence, mode et rébellion" })).toContainText(/15\s*€/);
  await expect(cards.filter({ hasText: "Soirée d'ouverture !" })).toHaveCount(1);
});

test("le compte administrateur peut valider seul une mise à jour du Grand Palais", async ({ page }) => {
  const event = {
    id: "event-salon",
    title: "Exposition du Salon",
    startDate: "2027-02-01",
    endDate: "2027-05-01",
    url: "https://www.grandpalais.fr/fr/programme/exposition-salon",
    venueKey: "other:salon-honneur",
    venueLabel: "Salon d’honneur",
  };
  let accepted = false;
  await page.route("**/api/gp-program", async (route) => {
    if (route.request().method() === "POST") accepted = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        approved: accepted ? [event] : [],
        pending: accepted ? [] : [{
          id: "proposal-salon",
          kind: "new",
          detectedAt: "2026-08-28T06:00:00.000Z",
          next: event,
        }],
        isAdmin: true,
        lastCheckedAt: "2026-08-28T06:00:00.000Z",
      }),
    });
  });
  await prepareDemo(page);
  await goToSection(page, "program");
  await expect(page.getByRole("heading", { name: "Mises à jour détectées" })).toBeVisible();
  await expect(page.locator(".grand-palais-admin-alerts:not(.grand-palais-check-panel)")).toContainText("Exposition du Salon");
  await page.getByRole("button", { name: "Accepter", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mises à jour détectées" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Par espace" }).click();
  await expect(page.getByRole("tab", { name: /^Salon d’honneur,/ })).toBeVisible();
});

test("une exposition dont la page a été renommée reste affichée après le retrait de l’ancienne page", async ({ page }) => {
  // Cas du 29 octobre 2026 : nouvelle page validée, puis retrait de
  // l'ancienne. Les titres se contiennent, les dates sont les mêmes : le
  // retrait effaçait aussi la nouvelle fiche, et la Galerie 6.1 disparaissait.
  const renamed = {
    id: "gilles-caron-jai-voulu-voir",
    title: "Gilles Caron. J'ai voulu voir",
    startDate: "2027-03-16",
    endDate: "2027-07-24",
    url: "https://www.grandpalais.fr/fr/programme/gilles-caron-jai-voulu-voir",
    venueKey: "other:galerie-6-1",
    venueLabel: "Galerie 6.1",
  };
  const withdrawn = { ...renamed, id: "gilles-caron", title: "Gilles Caron", url: "https://www.grandpalais.fr/fr/programme/gilles-caron", deleted: true };
  await page.route("**/api/gp-program", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ approved: [renamed, withdrawn], pending: [], isAdmin: false }),
  }));
  await prepareDemo(page);
  await goToSection(page, "program");
  await page.getByRole("tab", { name: "Par espace" }).click();
  await page.getByRole("tab", { name: /^Galerie 6\.1,/ }).click();
  await expect(page.locator(".grand-palais-program-screen")).toContainText("Gilles Caron. J'ai voulu voir");
});

test("le Grand Palais de Glace n’a qu’une carte, avec ses trois grilles, sa gratuité et son site de billetterie", async ({ page }) => {
  // Une mise à jour acceptée sous un autre titre et un jour de décalage,
  // sans tarif : la veille l'avait proposée comme une nouveauté.
  await page.route("**/api/gp-program", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        approved: [{
          id: "glaces",
          title: "Le Grand Palais des Glaces",
          startDate: "2026-12-13",
          endDate: "2027-01-06",
          url: "https://www.grandpalais.fr/fr/programme/le-grand-palais-des-glaces",
          venueKey: "nef",
          venueLabel: "Nef",
          approvedAt: "2026-10-20T20:00:00.000Z",
        }],
        pending: [],
        isAdmin: false,
        lastCheckedAt: "2026-10-20T22:05:00.000Z",
      }),
    });
  });
  await page.clock.setFixedTime(new Date("2026-11-20T12:00:00"));
  await prepareDemo(page);
  await goToSection(page, "program");
  await page.getByRole("tab", { name: "Par espace" }).click();
  await page.getByRole("tab", { name: /^Nef,/ }).click();
  const nef2026 = page.getByRole("region", { name: "Nef - 2026" });
  const glace = nef2026.locator("article").filter({ hasText: /Grand Palais de(?:s)? Glace/ });
  await expect(glace).toHaveCount(1);
  await expect(glace).toContainText("Du 13 décembre 2026 au 6 janvier 2027");
  // Les trois grilles de la fiche officielle, dans l'ordre, les horaires des
  // sessions à côté de leur nom, puis la gratuité.
  await expect(glace.locator(".expo-price-group")).toHaveText(["Session du matin 10h – 13h", "Session de l’après-midi 14h – 19h", "Nocturne"]);
  await expect(glace.locator(".expo-price-hours")).toHaveText(["10h – 13h", "14h – 19h"]);
  await expect(glace.locator(".expo-price dl").nth(1)).toContainText(/Adultes\s*32 €/);
  await expect(glace.locator(".expo-price dl").nth(2)).toContainText(/De minuit à 2h\s*27 €/);
  await expect(glace.locator(".expo-price dl").nth(3)).toContainText(/Moins de 3 ans\s*Gratuit/);
  await expect(glace.locator(".expo-price-note")).toHaveText("Location des patins à glace incluse (tailles 25 à 50)");
  const booking = glace.getByRole("link", { name: "Billetterie sur legrandpalaisdeglace.fr" });
  await expect(booking).toHaveAttribute("href", "https://legrandpalaisdeglace.fr/billetterie/");
  await expect(booking).toHaveAttribute("target", "_blank");
  await expect(glace.getByRole("link", { name: "Voir sur le site du Grand Palais" })).toBeVisible();
  // Le nom d'une grille prend la teinte de l'espace, sans encadré.
  await expect(glace.locator(".expo-price-group").first()).toHaveCSS("color", "rgb(53, 116, 90)");
  // Sur grand écran, les infos (et les liens dessous) à gauche, les tarifs à
  // droite ; le côté le plus court se centre en hauteur face à l'autre. Sur
  // téléphone, les tarifs sous les infos, les liens à la fin.
  // Les trois boîtes sont relevées d'un seul coup : relevées l'une après
  // l'autre pendant que la page finissait de se placer, elles se
  // contredisaient de quelques pixels (échec au premier essai en CI, les 20
  // et 21 novembre 2026, réussi au second).
  const [glaceInfo, glacePrice, glaceLinks] = await glace.evaluate((card) =>
    [".expo-card-info", ".expo-price", ".expo-card-links"].map((selector) => {
      const box = card.querySelector(selector)!.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    }),
  );
  if ((page.viewportSize()?.width ?? 0) >= 1000) {
    expect(glacePrice!.x).toBeGreaterThan(glaceInfo!.x + glaceInfo!.width);
    expect(Math.abs(glaceLinks!.x - glaceInfo!.x)).toBeLessThanOrEqual(1);
    const leftMiddle = (glaceInfo!.y + glaceLinks!.y + glaceLinks!.height) / 2;
    expect(Math.abs(leftMiddle - (glacePrice!.y + glacePrice!.height / 2))).toBeLessThanOrEqual(3);
  } else {
    expect(glacePrice!.y).toBeGreaterThan(glaceInfo!.y + glaceInfo!.height - 1);
    expect(glaceLinks!.y).toBeGreaterThan(glacePrice!.y + glacePrice!.height - 1);
  }
  // Adopt AI : les tarifs relevés sur son site d'inscription, et le lien vers lui.
  const adoptAi = nef2026.locator("article").filter({ hasText: "Adopt AI" });
  await expect(adoptAi.locator(".expo-price")).toContainText(/Accès 2 jours\s*510 €/);
  await expect(adoptAi.locator(".expo-price-note")).toHaveText("Tarifs « Last Chance », TTC ; ensuite 690 € les 2 jours, 500 € la journée");
  await expect(adoptAi.getByRole("link", { name: "Billetterie sur adoptai.artefact.com" }))
    .toHaveAttribute("href", "https://adoptai.artefact.com/content/inscription");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Les galeries d'exposition ne montrent que les tarifs payants.
  await page.getByRole("tab", { name: /Galeries 3 et 4/ }).click();
  const cezanne = page.locator(".grand-palais-venue-panel article").filter({ hasText: "Cezanne et nous" }).first();
  await expect(cezanne.locator(".expo-price")).toContainText("Billet Liberté");
  await expect(cezanne.locator(".expo-price")).not.toContainText("Gratuit");
});

test("l’audioguide Cézanne s’ouvre depuis la fiche de l’exposition, avec son code et son QR code", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-09-28T12:00:00"));
  await prepareDemo(page);
  await goToSection(page, "program");
  const guide = page.locator(".expo-card").filter({ hasText: "Cezanne et nous" }).first().locator(".expo-audioguide");
  await expect(guide).toContainText("1622");
  // Le QR code reste visible en vignette ; un toucher l’agrandit.
  await expect(guide.locator(".expo-audioguide-qr img")).toBeVisible();
  // La durée de l’exposition se lit en texte (« Encore … »), sans barre de progression.
  await expect(page.locator(".expo-card .expo-progress")).toHaveCount(0);
  const guideLink = guide.getByRole("link", { name: "Ouvrir l’audioguide" });
  await expect(guideLink).toHaveAttribute("href", "https://audioguide.grandpalais.fr/bypass");
  await expect(guideLink).toHaveAttribute("target", "_blank");
  await guide.getByRole("button", { name: "Afficher le QR code" }).click();
  await expect(guide.getByRole("img", { name: /QR code de l’audioguide/ })).toBeVisible();
  await guide.getByRole("button", { name: "Masquer le QR code" }).click();
  await expect(guide.locator("figure")).toHaveCount(0);
});

test("les codes urgences radio s’ouvrent depuis Contacts utiles et se retrouvent par la recherche", async ({ page }) => {
  await prepareDemo(page);
  await openUsefulResource(page, "Contacts");
  const contactsRoot = page.locator(".useful-contacts-screen.useful-contacts-root");
  await contactsRoot.getByRole("button", { name: /Codes urgences radio/ }).click();
  await expect(page.getByRole("heading", { name: "Codes urgences radio" })).toBeVisible();
  const codes = page.locator(".radio-code-list li");
  await expect(codes).toHaveCount(10);
  await expect(codes.first()).toHaveText(/FOX\s*Alerte Feu/);
  await expect(codes.last()).toHaveText(/SIERRA\s*Risque d’atteinte à la Structure du bâtiment/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Revenir aux contacts utiles" }).click();
  await page.getByLabel("Rechercher une personne ou un service").fill("bombe");
  await expect(page.locator(".radio-code-list li")).toHaveText([/BRAVO\s*Alerte à la Bombe/]);
});

test("les contacts utiles sont classés, directement appelables et harmonisés sur Z Fold ouvert", async ({ page }) => {
  await prepareDemo(page);
  await openUsefulResource(page, "Contacts");

  const contactHeader = page.locator(".top-header");
  const resourcesScreen = page.locator(".useful-resources-screen");
  const contactsRoot = page.locator(".useful-contacts-screen.useful-contacts-root");
  await expect(contactsRoot).toBeVisible();
  // Pompidou, GP‑RMN, visiteurs et codes urgences radio.
  await expect(contactsRoot.locator(".resource-folder-list > button")).toHaveCount(4);
  await expect(contactsRoot.locator('input[type="search"]')).toHaveCSS('background-image', /svg/);
  await expect(contactsRoot.locator('input[type="search"]')).toHaveCSS('background-position', /14px/);
  await expect(contactsRoot.locator(".useful-resource-search")).toHaveCount(0);
  await expect(contactsRoot).toHaveCSS("border-left-width", accentSpine(page));
  await expect(contactsRoot.locator(".resource-folder-list > button i")).toHaveCount(0);
  const [contactHeaderBox, resourcesScreenBox, contactsRootBox] = await Promise.all([
    contactHeader.boundingBox(),
    resourcesScreen.boundingBox(),
    contactsRoot.boundingBox(),
  ]);
  expect(Math.abs(resourcesScreenBox!.x - contactHeaderBox!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(resourcesScreenBox!.width - contactHeaderBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(contactsRootBox!.width - resourcesScreenBox!.width)).toBeLessThanOrEqual(1);
  if ((page.viewportSize()?.width ?? 1000) > 900) {
    const [introBox, directoryBox] = await Promise.all([
      contactsRoot.locator(":scope > .native-screen-heading").boundingBox(),
      contactsRoot.locator(":scope > .resource-folder-stack").boundingBox(),
    ]);
    expect(introBox).not.toBeNull();
    expect(directoryBox).not.toBeNull();
    expect(introBox!.x + introBox!.width).toBeLessThan(directoryBox!.x);
  }
  await expect(contactHeader.locator("h1")).toHaveText("Documents et contacts");
  await expect(contactHeader).toHaveClass(/top-header-pdf/);
  expect(await contactHeader.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain("linear-gradient");
  await page.getByRole("button", { name: /Contacts Pompidou/ }).click();
  await expect(page.getByRole("heading", { name: "Contacts Pompidou" })).toBeVisible();
  await expect(page.locator(".useful-contacts-screen.useful-contacts-root")).toHaveCount(0);
  const categoryButtons = page.locator(".useful-contact-category-grid > button");
  await expect(categoryButtons).toHaveCount(6);
  const categoryColors = await categoryButtons.evaluateAll((buttons) => buttons.map((button) => ({
    background: getComputedStyle(button).backgroundImage,
    border: getComputedStyle(button).borderLeftColor,
  })));
  expect(new Set(categoryColors.map((color) => color.background)).size).toBeGreaterThanOrEqual(4);
  expect(new Set(categoryColors.map((color) => color.border)).size).toBe(6);
  await page.getByRole("button", { name: /^RAS/ }).click();
  await expect(page.locator(".useful-contact-card")).toHaveCount(12);
  await expect(page.getByText("Maarten Averink")).toBeVisible();
  const contactCard = page.locator('.useful-contact-card').first();
  await expect(contactCard).toHaveCSS('box-shadow', 'none');
  const contactTools = contactCard.locator('.useful-contact-card-tools');
  await expect(contactTools).toBeVisible();
  const contactActions = contactCard.locator('.useful-contact-actions');
  const editButton = contactTools.locator('.contact-admin-edit');
  await expect(editButton).toBeVisible();
  // Toutes les boîtes sont relevées ensemble et réessayées : mesurer la carte
  // avant l'apparition du bouton d'administration et ses actions après
  // comparait deux états différents de la même carte.
  await expect(async () => {
    const carte = (await contactCard.boundingBox())!;
    const outils = (await contactTools.boundingBox())!;
    const actions = (await contactActions.boundingBox())!;
    const edit = (await editButton.boundingBox())!;
    if ((page.viewportSize()?.width ?? 0) > 720) {
      expect(outils.x - carte.x).toBeLessThan(40);
      // La refonte a déplacé ce bloc : il n'est plus ancré au bas de la carte.
      // Plutôt que de figer une position dont l'intention n'est pas
      // documentée, on vérifie ce qui doit rester vrai : il tient dedans.
      expect(outils.y).toBeGreaterThanOrEqual(carte.y - 1);
      expect(outils.y + outils.height).toBeLessThanOrEqual(carte.y + carte.height + 1);
      expect(actions.x).toBeGreaterThan(outils.x + outils.width);
    } else {
      expect(edit.y).toBeGreaterThanOrEqual(carte.y - 1);
      expect(edit.y + edit.height).toBeLessThanOrEqual(carte.y + carte.height + 1);
    }
  }).toPass();
  const rasGroupMail = page.getByRole("link", { name: "Envoyer un e-mail à toute l’équipe des RAS" });
  await expect(rasGroupMail).toBeVisible();
  const rasGroupMailHref = await rasGroupMail.getAttribute("href");
  expect(rasGroupMailHref?.startsWith("mailto:")).toBe(true);
  expect(rasGroupMailHref?.slice("mailto:".length).split(",")).toHaveLength(12);
  expect(rasGroupMailHref).toContain("maarten.averink@centrepompidou.fr");
  await expect(page.getByRole("link", { name: /^Appeler.*06 21 68 83 08/i })).toHaveAttribute(
    "href",
    "tel:+33621688308",
  );
  await expect(page.getByRole("link", { name: /SMS.*06 21 68 83 08/i })).toHaveAttribute(
    "href",
    "sms:+33621688308",
  );
  await expect(page.getByRole("link", { name: /Écrire à Maarten Averink avec l.application de messagerie/i })).toHaveAttribute(
    "href",
    "mailto:maarten.averink@centrepompidou.fr",
  );
  await expect(page.getByRole("link", { name: /^Appeler Alice Toumine/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Envoyer un SMS à Alice Toumine/i })).toHaveAttribute(
    "href",
    "sms:+33763731643",
  );

  const contactsBackArea = page.getByRole("button", { name: "Revenir aux contacts Pompidou" });
  const [contactsBackBox, contactsHeaderBox] = await Promise.all([
    contactsBackArea.boundingBox(),
    page.locator(".useful-contacts-subheader").boundingBox(),
  ]);
  expect(contactsBackBox).not.toBeNull();
  expect(contactsHeaderBox).not.toBeNull();
  expect(contactsBackBox!.width).toBeGreaterThanOrEqual(44);
  expect(contactsBackBox!.width).toBeLessThanOrEqual(50);
  expect(Math.abs(contactsBackBox!.y + contactsBackBox!.height / 2 - (contactsHeaderBox!.y + contactsHeaderBox!.height / 2))).toBeLessThanOrEqual(2);
  await contactsBackArea.click();
  await page.getByRole("button", { name: /Bureau administratif/ }).click();
  await expect(page.getByRole("link", { name: /Écrire à Mail générique Aurélia, Esther et Agnès/i })).toHaveAttribute(
    "href",
    "mailto:absenceSAP@gmail.com",
  );
  await expect(page.locator(".useful-contact-list .useful-contact-card").last()).toContainText(
    "Mail générique Aurélia, Esther et Agnès",
  );
  await expect(page.getByRole("link", { name: /^Appeler John Lorenc au 01 44 78 49 19/i })).toHaveAttribute(
    "href",
    "tel:+33144784919",
  );
  await expect(page.getByRole("link", { name: /^Appeler John Lorenc au 06 14 31 96 95/i })).toHaveAttribute("href", "tel:+33614319695");
  await expect(page.getByRole("link", { name: /^Envoyer un SMS à John Lorenc au 06 14 31 96 95/i })).toHaveAttribute("href", "sms:+33614319695");
  const johnCard = page.locator('.useful-contact-card').filter({ hasText: 'John Lorenc' });
  const identityBox = (await johnCard.locator('.useful-contact-identity').boundingBox())!;
  const emailBox = (await johnCard.locator('.useful-contact-email').boundingBox())!;
  if ((page.viewportSize()?.width ?? 1000) <= 720) expect(emailBox.y - (identityBox.y + identityBox.height)).toBeLessThanOrEqual(12);
  await page.getByRole('button', { name: '＋ Ajouter un contact' }).click();
  const contactDialog = page.getByRole('dialog', { name: 'Ajouter un contact' });
  await contactDialog.getByLabel('Nom').fill('Contact démo');
  await contactDialog.getByLabel('Adresse e-mail').fill('contact.demo@example.test');
  await contactDialog.getByLabel('Portable').fill('0611223344');
  await contactDialog.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Contact démo', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Modifier Contact démo' }).click();
  const editContact = page.getByRole('dialog', { name: 'Modifier le contact' });
  await editContact.getByLabel('Nom').fill('Contact corrigé');
  await editContact.getByRole('button', { name: 'Enregistrer', exact: true }).click();
  await expect(page.getByText('Contact corrigé', { exact: true })).toBeVisible();
  await expect(page.locator('a[href="sms:+33144784919"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Revenir aux contacts Pompidou" }).click();
  await page.getByRole("button", { name: /Tickets restaurants/ }).click();
  await expect(page.getByRole("link", { name: /^Appeler Tickets restaurants au 01 44 78 41 48/i })).toHaveAttribute(
    "href",
    "tel:+33144784148",
  );
  await page.getByRole("button", { name: "Revenir aux contacts Pompidou" }).click();
  await page.getByRole("button", { name: /Ressources humaines/ }).click();
  await expect(page.getByRole("link", { name: /Écrire à Adresse générique avec l.application de messagerie/i })).toHaveAttribute(
    "href",
    "mailto:administration.RH@centrepompidou.fr",
  );
  await page.getByRole("button", { name: "Revenir aux contacts Pompidou" }).click();
  await page.getByRole("button", { name: "Revenir aux contacts utiles" }).click();
  await page.getByRole("button", { name: /Contacts GP‑RMN/ }).click();
  // Un chapitre par thème, dans cet ordre, une carte par contact.
  await expect(page.locator(".contact-theme-head h3")).toHaveText(["Urgences", "Encadrement", "Hall", "Rotonde", "Visiteurs"]);
  await expect(page.getByRole("region", { name: "Urgences" }).locator(".useful-contact-title strong")).toHaveText(["Sûreté", "Sécurité"]);
  await expect(page.getByRole("region", { name: "Hall" }).locator(".useful-contact-title strong")).toHaveText(["Information", "Accueil groupes", "Billetterie"]);
  await expect(page.getByRole("link", { name: "Appeler Information Hall au 01 44 13 17 64" })).toHaveAttribute("href", "tel:+33144131764");
  const surete = page.locator(".contact-theme-row").filter({ hasText: "Malveillance, altercation" });
  await expect(surete.locator(".useful-contact-title")).toHaveText("Sûretéradio, Canal 2");
  await expect(surete.getByRole("link", { name: /^Appeler Sûreté au 01 44 13 17 50/ })).toHaveAttribute("href", "tel:+33144131750");
  await expect(page.locator(".contact-theme-row").filter({ hasText: "Accident, incendie" }).locator(".useful-contact-radio")).toHaveText("radio, Canal 3");
  // Depuis le 9 novembre 2026, le numéro est une barre d'appel : sous le nom,
  // sur toute la largeur de la carte, 40 px de haut, sans en déborder.
  const [sureteRow, sureteNumber, sureteName, sureteChannel] = await Promise.all([
    surete.boundingBox(),
    surete.locator(".contact-theme-number").boundingBox(),
    surete.locator(".useful-contact-title strong").boundingBox(),
    surete.locator(".useful-contact-radio").boundingBox(),
  ]);
  expect(sureteNumber!.x + sureteNumber!.width).toBeLessThanOrEqual(sureteRow!.x + sureteRow!.width);
  expect(sureteNumber!.y).toBeGreaterThanOrEqual(sureteName!.y + sureteName!.height - 1);
  expect(sureteNumber!.width).toBeGreaterThan(sureteRow!.width * 0.8);
  expect(sureteNumber!.height).toBeGreaterThanOrEqual(40);
  // La pastille du canal est sur la ligne du nom.
  expect(Math.abs((sureteName!.y + sureteName!.height / 2) - (sureteChannel!.y + sureteChannel!.height / 2))).toBeLessThan(6);
  expect(sureteChannel!.x).toBeGreaterThan(sureteName!.x + sureteName!.width);
  // Les titres tiennent sur une ligne, deux au plus quand la place manque,
  // même à côté du bouton ✎ (avant, chaque mot passait à la ligne).
  const measureTitleLines = () => page.locator(".useful-contact-title").evaluateAll((titles) => titles.map((title) => ({
    name: title.querySelector("strong")?.textContent,
    lines: Math.round(title.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(title).lineHeight)),
  })));
  const titleLines = await measureTitleLines();
  expect(titleLines.filter((title) => title.lines > 2)).toEqual([]);
  expect(titleLines.find((title) => title.name === "Superviseur PC")?.lines).toBe(1);
  // Avec une police plus large (celle du serveur Linux, où « Responsables
  // accueil et caisses » passait sur trois lignes) et agrandie à 125 %, un
  // nom long reste sur deux lignes au plus : ses numéros passent dessous.
  const widerFont = await page.addStyleTag({ content: ".contact-theme-panels, .contact-theme-panels * { font-family: Verdana, 'DejaVu Sans', sans-serif !important; } .contact-theme-panels .useful-contact-title { font-size: 17.5px !important; }" });
  expect((await measureTitleLines()).filter((title) => title.lines > 2)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await widerFont.evaluate((node) => node.remove());
  await expect(page.getByRole("link", { name: /^Appeler Superviseur PC au 06 11 79 38 83/ })).toHaveAttribute("href", "tel:+33611793883");
  await expect(page.getByText("Superviseur expositions")).toBeVisible();
  // Ni SMS pour les portables des responsables et des superviseurs.
  await expect(page.getByRole("region", { name: "Encadrement" }).getByRole("link", { name: /^Envoyer un SMS/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Écrire à Réclamations visiteurs/ })).toHaveAttribute("href", "mailto:contact@grandpalaisrmn.fr");
  // Pour les visiteurs : les QR codes de réclamation et d'objet perdu.
  await page.getByRole("button", { name: "Revenir aux contacts utiles" }).click();
  await page.getByRole("button", { name: /Pour les visiteurs/ }).click();
  await expect(page.getByRole("heading", { name: "Pour les visiteurs" })).toBeVisible();
  const claim = page.locator(".useful-qr-link-card").filter({ hasText: "Réclamation service client" });
  await expect(claim.getByRole("link", { name: "Ouvrir le formulaire" })).toHaveAttribute("href", "https://l.ead.me/bg72nl");
  await claim.getByRole("button", { name: "Afficher le QR code" }).click();
  await expect(claim.getByRole("img", { name: "QR code : Réclamation service client" })).toBeVisible();
  const lost = page.locator(".useful-qr-link-card").filter({ hasText: "Objet perdu" });
  await expect(lost.getByRole("link", { name: "Ouvrir le formulaire" })).toHaveAttribute("href", "https://l.ead.me/bg72lH");
});

test("un échange exige et modifie toujours ses deux journées ensemble", async ({ page }) => {
  const now = new Date();
  const dates = Array.from(
    { length: monthDays(now.getFullYear(), now.getMonth()) },
    (_, index) => localDate(now.getFullYear(), now.getMonth(), index + 1),
  );
  const returned = dates.find((date) =>
    getDayInfo(date, 2).kind === "off" && isPlainWorkDay(date, 1));
  const agreement = dates.find((date) => returned && date > returned &&
    isPlainWorkDay(date, 2) && getDayInfo(date, 1).kind === "off");
  if (!agreement || !returned) throw new Error("Aucun échange complet trouvé dans le mois de test");

  await prepareDemo(page);
  await page.getByRole("button", { name: "Faire un échange" }).click();
  await page.getByPlaceholder("Prénom et/ou nom").fill("Camille");
  await page.getByRole("button", { name: "Valider l’échange" }).click();
  await expect(page.getByRole("alert")).toContainText("deux dates");
  // Le collègue choisi, le calendrier de vos journées possibles est déjà ouvert.
  const myCycle = page.getByRole("region", { name: "Cycle de travail du groupe 2" });
  await expect(myCycle).toBeVisible();
  await expect(myCycle.getByLabel("Légende du groupe 2")).toContainText("TravailReposFormation");
  expect(await myCycle.locator(".exchange-cycle-day.selectable").count()).toBeGreaterThan(0);
  await expect(myCycle.locator(".exchange-cycle-day.off").first()).toHaveCSS("background-color", "rgb(44, 38, 33)");
  // Vos mercredis de formation se cèdent (case blanche) ; les autres jours de
  // formation gardent leur gris.
  const trainingDays = myCycle.locator(".exchange-cycle-day.training:not(.selectable)");
  if (await trainingDays.count())
    await expect(trainingDays.first()).toHaveCSS("background-color", "rgb(180, 180, 180)");
  const myTrainings = myCycle.locator(".exchange-cycle-day.training.selectable");
  if (await myTrainings.count())
    await expect(myTrainings.first()).toHaveCSS("background-color", "rgb(255, 255, 255)");
  expect(await myCycle.locator(".exchange-cycle-unavailable").count()).toBeGreaterThan(0);
  await expect(myCycle.locator(".exchange-cycle-day.off .exchange-cycle-unavailable")).toHaveCount(0);
  await expect(myCycle.locator(".exchange-cycle-day.training .exchange-cycle-unavailable")).toHaveCount(0);
  await expect(myCycle.locator(".exchange-cycle-day.incompatible .exchange-cycle-unavailable").first()).toHaveCSS("inset", "0px");
  // En mode sombre, les couleurs du planning : jour possible beige, repos
  // noir, jour impossible éteint ; aucun des trois ne se confond.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(myCycle.locator(".exchange-cycle-day.selectable").first()).toHaveCSS("background-color", "rgb(236, 226, 205)");
  await expect(myCycle.locator(".exchange-cycle-day.off").first()).toHaveCSS("background-color", "rgb(10, 8, 7)");
  await expect(myCycle.locator(".exchange-cycle-day.incompatible").first()).toHaveCSS("background-color", "rgb(109, 101, 91)");
  await expect(myCycle.locator(".work-exchange-cycle-legend .work")).toHaveCSS("background-color", "rgb(236, 226, 205)");
  await page.emulateMedia({ colorScheme: "light" });
  await myCycle.locator(`[data-date="${dateKey(agreement)}"]`).click();
  // Votre journée choisie, celui de votre collègue s'ouvre à son tour.
  const partnerCycle = page.getByRole("region", { name: "Cycle de travail du groupe 1" });
  await expect(partnerCycle).toBeVisible();
  await expect(partnerCycle.getByLabel("Légende du groupe 1")).toContainText("TravailReposFormation");
  await partnerCycle.locator(`[data-date="${dateKey(returned)}"]`).click();
  const exchangeDialog = page.getByRole("dialog", { name: "Faire un échange" });
  await page.getByRole("button", { name: "Valider l’échange" }).click();
  await expect(page.getByRole("alert")).toContainText("horaires");
  await setExchangeHours(exchangeDialog);
  await page.getByRole("button", { name: "Valider l’échange" }).click();

  // La demande d'échange s'ouvre, remplie. Le repos le plus proche est celui
  // de Camille : elle passe en première ligne.
  await expect(page).toHaveURL(/\/formulaire\/index\.html/);
  const formDate = (date: Date) => date.toLocaleDateString("fr-FR");
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  await expect(page.locator("#sheet")).toHaveValue("2");
  await expect(field("Prénom - Nom du collègue")).toHaveValue("Camille");
  await expect(field("Je souhaite être en repos le")).toHaveValue(formDate(returned));
  await expect(field("Et être planifié en échange le")).toHaveValue(formDate(agreement));
  await expect(field("Mes horaires le jour de l’échange — de (heure)")).toHaveValue("10h00");
  await expect(field("Horaires du collègue — à (heure)")).toHaveValue("18h00");
  const [nameBox, colleagueBox] = await Promise.all([field("Prénom - Nom").boundingBox(), field("Prénom - Nom du collègue").boundingBox()]);
  expect(colleagueBox!.y).toBeLessThan(nameBox!.y);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();

  await expect(page.locator(".day.exchange-given")).toHaveCount(1);
  await expect(page.locator(".day.exchange-return")).toHaveCount(1);
  // Le jour cédé devient un vrai repos (fond sombre), le jour repris un jour
  // travaillé (fond clair) ; tous deux gardent le filet turquoise de l'échange.
  await expect(page.locator(".day.exchange-given")).toHaveCSS("border-top-color", "rgb(91, 134, 160)");
  await expect(page.locator(".day.exchange-given")).toHaveCSS("background-image", /rgb\(44, 38, 33\)/);
  await expect(page.locator(".day.exchange-return")).toHaveCSS("border-top-color", "rgb(91, 134, 160)");
  await expect(page.locator(".day.exchange-given .exchange-calendar-marker")).toHaveAttribute("src", "/exchange-arrows.png");
  await expect(page.locator(".day.exchange-given .exchange-calendar-label")).toHaveText("OFF");
  await expect(page.locator(".day.exchange-return .exchange-calendar-label")).toHaveText("TRAVAIL");
  await page.setViewportSize({ width: 344, height: 900 });
  const narrowExchangeCell = page.locator(".day.exchange-return");
  const [narrowCellBox, narrowDateBox, narrowLabelBox, narrowMarkerBox] = await Promise.all([
    narrowExchangeCell.boundingBox(),
    narrowExchangeCell.locator(".date-number, .holiday-date").boundingBox(),
    narrowExchangeCell.locator(".exchange-calendar-label").boundingBox(),
    narrowExchangeCell.locator(".exchange-calendar-marker").boundingBox(),
  ]);
  expect(narrowCellBox).not.toBeNull();
  expect(narrowDateBox).not.toBeNull();
  expect(narrowLabelBox).not.toBeNull();
  expect(narrowMarkerBox).not.toBeNull();
  // Repère discret, posé dans le coin supérieur droit : assez petit pour
  // laisser la date respirer, assez grand pour rester reconnaissable.
  expect(narrowMarkerBox!.width).toBeGreaterThanOrEqual(12);
  expect(narrowMarkerBox!.width).toBeLessThanOrEqual(18);
  await expect(narrowExchangeCell.locator(".exchange-calendar-marker")).toHaveCSS("border-top-width", "0px");
  await expect(narrowExchangeCell.locator(".exchange-calendar-marker")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(narrowCellBox!.x + narrowCellBox!.width - (narrowMarkerBox!.x + narrowMarkerBox!.width)).toBeLessThanOrEqual(5);
  // Un jour avec note, le repère descend sous elle ; la démo place ses notes
  // autour d'aujourd'hui, et elles tombent parfois sur le jour repris.
  const dayWithNote = await narrowExchangeCell.evaluate((cell) => cell.classList.contains("has-note"));
  expect(narrowMarkerBox!.y - narrowCellBox!.y).toBeLessThanOrEqual(dayWithNote ? 11 : 5);
  expect(narrowCellBox!.y + narrowCellBox!.height - (narrowLabelBox!.y + narrowLabelBox!.height)).toBeLessThanOrEqual(4);
  expect(Math.abs((narrowDateBox!.y + narrowDateBox!.height / 2) - (narrowCellBox!.y + narrowCellBox!.height / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs((narrowDateBox!.x + narrowDateBox!.width / 2) - (narrowCellBox!.x + narrowCellBox!.width / 2))).toBeLessThanOrEqual(1);
  expect(narrowLabelBox!.x + narrowLabelBox!.width).toBeLessThanOrEqual(narrowCellBox!.x + narrowCellBox!.width - 2);
  await expect(page.getByRole("heading", { name: "Mes échanges" })).toBeVisible();
  await expect(page.locator(".work-exchange-list article header")).toContainText("CamilleGroupe 1");
  await expect(page.locator(".work-exchange-list article li p")).toHaveText([
    `Vous la remplacez le ${longDate(returned)}`,
    `Camille vous remplace le ${longDate(agreement)}`,
  ]);

  await page.locator(".day.exchange-given").click();
  await expect(page.getByText("Échange avec Camille - Groupe 1")).toBeVisible();
  await expect(page.getByText(new RegExp(`Camille vous remplace ce jour, vous la remplacez le ${longDate(returned)}`))).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Fermer" }).click();
  await page.locator(".day.exchange-return").click();
  await expect(page.getByText(new RegExp(`Vous la remplacez ce jour, Camille vous remplace le ${longDate(agreement)}`))).toBeVisible();
  await page.getByRole("button", { name: "Modifier ou supprimer l’échange" }).click();
  // Les horaires saisis à la création sont retrouvés, pas ceux du profil.
  const editDialog = page.getByRole("dialog", { name: "Modifier l’échange" });
  const myHours = editDialog.getByRole("group", { name: "Horaires de la journée de votre cycle" });
  await expect(myHours.getByLabel("De — heures")).toHaveValue("10");
  await expect(editDialog.getByRole("group", { name: "Horaires de la journée de son cycle" }).getByLabel("À — heures")).toHaveValue("18");
  // Une modification s'enregistre sans rouvrir la demande à remplir.
  const fillForm = editDialog.getByRole("switch", { name: "Remplir la demande ensuite" });
  await expect(fillForm).not.toBeChecked();
  await myHours.getByLabel("De — heures").selectOption("9");
  await myHours.getByLabel("De — minutes").selectOption("15");
  await editDialog.getByRole("button", { name: "Enregistrer les modifications" }).click();
  await expect(editDialog).toBeHidden();
  await expect(page).not.toHaveURL(/\/formulaire\//);
  await page.locator(".day.exchange-given").click();
  await page.getByRole("button", { name: "Modifier ou supprimer l’échange" }).click();
  await expect(myHours.getByLabel("De — heures")).toHaveValue("9");
  await expect(myHours.getByLabel("De — minutes")).toHaveValue("15");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Supprimer l’échange" }).click();
  await expect(page.locator(".day.exchange-day")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Mes échanges" })).toHaveCount(0);
});

test("un mercredi de formation s’échange, depuis l’onglet Journée, contre un mercredi de formation du collègue", async ({ page }) => {
  const now = new Date();
  const days = Array.from({ length: 60 }, (_, index) => localDate(now.getFullYear(), now.getMonth(), index + 1));
  const mine = days.find((date) => getDayInfo(date, 2).kind === "training" && isPlainWorkDay(date, 1));
  if (!mine) throw new Error("Aucun mercredi de formation du groupe 2 trouvé");
  await prepareDemo(page);
  await page.getByRole("button", { name: "Faire un échange" }).click();
  const dialog = page.getByRole("dialog", { name: "Faire un échange" });
  await dialog.getByPlaceholder("Prénom et/ou nom").fill("Camille");
  const myCycle = page.getByRole("region", { name: "Cycle de travail du groupe 2" });
  while (!(await myCycle.locator(`[data-date="${dateKey(mine)}"]`).count()))
    await myCycle.getByRole("button", { name: "Mois suivant" }).click();
  await myCycle.locator(`[data-date="${dateKey(mine)}"]`).click();
  // Un mercredi : l'avertissement ; le collègue travaille ce jour-là.
  await expect(dialog.locator(".xch-warning")).toContainText("uniquement contre un mercredi de formation");
  await expect(dialog.locator(".xch-steps")).toContainText("Au travail ce jour-là");
  const partnerCycle = page.getByRole("region", { name: /Cycle de travail du groupe [13]/ });
  const choices = await partnerCycle.locator(".exchange-cycle-day.selectable").evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.date || ""));
  // Seuls ses mercredis de formation sont proposés.
  for (const key of choices) expect(new Date(`${key}T12:00:00`).getDay()).toBe(3);
});

test("l’onglet Jour férié explique le remplacement et prépare les deux feuilles d’un échange de fériés", async ({ page }, testInfo) => {
  await prepareDemo(page);
  await page.getByRole("button", { name: "Faire un échange" }).click();
  const dialog = page.getByRole("dialog", { name: "Faire un échange" });
  await expect(dialog.getByRole("tab", { name: "Journée" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("tab", { name: "Jour férié" }).click();
  // Un férié se cède par une demande de remplacement : deux feuilles pour un échange.
  await expect(dialog.locator(".xch-sheet")).toContainText("2 demandes de remplacement");
  await expect(dialog.locator(".xch-sheet")).toContainText("Vous signerez deux feuilles");
  await expect(dialog.getByRole("switch", { name: "Remplacement seul, sans férié rendu" })).not.toBeChecked();
  await dialog.getByPlaceholder("Prénom et/ou nom").fill("Camille");
  const give = dialog.getByRole("radiogroup", { name: "Choisir le férié que vous cédez" });
  if (!(await give.getByRole("radio").count())) return; // aucun férié où le groupe de Camille est en repos
  await give.getByRole("radio").first().click();
  const back = dialog.getByRole("radiogroup", { name: "Choisir le férié du cycle du collègue" });
  const returns = back.getByRole("radio");
  if (!(await returns.count())) return; // aucun férié à rendre cette année-là
  await returns.first().click();
  await setExchangeHours(dialog);
  await dialog.getByRole("button", { name: "Valider l’échange" }).click();

  // La demande de remplacement s'ouvre sur la feuille 1 : votre férié.
  await expect(page).toHaveURL(/\/formulaire\/index\.html/);
  await expect(page.locator("#bg")).toHaveAttribute("src", /form-bg-5\.png/);
  const field = (name: string) => page.getByRole("textbox", { name, exact: true });
  const sheets = page.getByRole("group", { name: "Feuilles de l’échange de fériés" });
  await expect(sheets.getByRole("button", { name: "Feuille 1 · votre férié" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Première ligne du formulaire" })).toBeHidden();
  await expect(field("Prénom - Nom du collègue")).toHaveValue("Camille");
  const mine = await field("Je souhaite être en repos le (jour férié)").inputValue();
  expect(mine).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  await expect(field("Le collègue sera planifié le")).toHaveValue(mine);
  await expect(field("Mes horaires ce jour-là — de (heure)")).toHaveValue("10h00");
  const nameTop = (await field("Prénom - Nom").boundingBox())!.y;

  // Feuille 2 : le férié du collègue, vous en seconde ligne.
  await sheets.getByRole("button", { name: "Feuille 2 · son férié" }).click();
  await expect(sheets.getByRole("button", { name: "Feuille 2 · son férié" })).toHaveAttribute("aria-pressed", "true");
  const his = await field("Je souhaite être en repos le (jour férié)").inputValue();
  expect(his).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  expect(his).not.toBe(mine);
  await expect(field("Le collègue sera planifié le")).toHaveValue(his);
  expect((await field("Prénom - Nom").boundingBox())!.y).toBeGreaterThan(nameTop);
  // Retour à la feuille 1.
  await sheets.getByRole("button", { name: "Feuille 1 · votre férié" }).click();
  await expect(field("Je souhaite être en repos le (jour férié)")).toHaveValue(mine);

  // Votre signature, posée sur la feuille 1, figure aussi sur la feuille 2.
  await page.locator("#sig").dispatchEvent("pointerdown");
  await expect(page.locator("#sigModal")).toHaveClass(/on/);
  if (await page.locator("#sigTypedName").isVisible()) {
    if (!(await page.locator("#sigTypedName").inputValue())) await page.locator("#sigTypedName").fill("Mika Test");
  } else {
    const pad = (await page.locator("#sigBig").boundingBox())!;
    await page.mouse.move(pad.x + 20, pad.y + pad.height / 2);
    await page.mouse.down();
    await page.mouse.move(pad.x + pad.width - 20, pad.y + pad.height / 2, { steps: 5 });
    await page.mouse.up();
  }
  await page.locator("#sigModalOk").click();
  if (await page.locator("#sigSaveNo").isVisible().catch(() => false)) await page.locator("#sigSaveNo").click();
  await expect(page.locator("#sig")).toHaveClass(/has/);
  await sheets.getByRole("button", { name: "Feuille 2 · son férié" }).click();
  await expect(page.locator("#sig")).toHaveClass(/has/);

  // Le PDF contient les deux feuilles, chacune avec sa signature.
  if (testInfo.project.name !== "ordinateur") return;
  page.on("dialog", (dialog) => dialog.accept());
  const download = page.waitForEvent("download");
  await page.locator("#btnPdf").click();
  const pdfFile = await download;
  if (process.env.FORM_PDF_OUT) await pdfFile.saveAs(process.env.FORM_PDF_OUT);
  const bytes = readFileSync((await pdfFile.path())!);
  const images = await page.evaluate(async (base64) => {
    const lib = (window as unknown as { PDFLib: { PDFDocument: { load: (b: Uint8Array) => Promise<{ getPages: () => Array<{ node: { Resources: () => { lookup: (n: unknown) => { keys: () => unknown[] } | undefined } | undefined } }> }> }; PDFName: { of: (n: string) => unknown } } }).PDFLib;
    const doc = await lib.PDFDocument.load(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    return doc.getPages().map((pdfPage) => pdfPage.node.Resources()?.lookup(lib.PDFName.of("XObject"))?.keys().length ?? 0);
  }, bytes.toString("base64"));
  expect(images).toHaveLength(2);
  // Le fond de la feuille et la signature, sur chaque page.
  for (const count of images) expect(count).toBeGreaterThanOrEqual(2);
});

test("dans l’onglet Jour férié, le collègue d’abord, puis seulement les fériés adaptés à son groupe", async ({ page }) => {
  await prepareDemo(page);
  await page.getByRole("button", { name: "Faire un échange" }).click();
  const dialog = page.getByRole("dialog", { name: "Faire un échange" });
  await dialog.getByRole("tab", { name: "Jour férié" }).click();
  // Avant le collègue, aucune date : on ne sait pas encore qui peut remplacer.
  await expect(dialog.getByText("Choisissez d’abord votre collègue.")).toHaveCount(2);
  const give = dialog.getByRole("radiogroup", { name: "Choisir le férié que vous cédez" }).getByRole("radio");
  const back = dialog.getByRole("radiogroup", { name: "Choisir le férié du cycle du collègue" }).getByRole("radio");
  await expect(give).toHaveCount(0);

  /** Vos fériés travaillés de l'année qui vient où le groupe donné est en repos. */
  const expected = (partnerGroup: number) => Array.from({ length: 366 }, (_, index) => addDays(new Date(), index))
    .filter((date) => getDayInfo(date, 2).holiday && getDayInfo(date, 2).kind === "work" && getDayInfo(date, partnerGroup).kind === "off")
    .map((date) => getDayInfo(date, 2).holiday);
  await dialog.getByPlaceholder("Prénom et/ou nom").fill("Camille");
  await dialog.getByRole("option", { name: /Camille Durand/ }).click();
  await expect(give.locator("strong")).toHaveText(expected(1));
  // Un autre groupe : la liste suit.
  await dialog.getByRole("radiogroup", { name: "Choisir le groupe du collègue" }).getByRole("radio", { name: "Groupe 3" }).click();
  await expect(give.locator("strong")).toHaveText(expected(3));
  if (!(await give.count())) return;
  await give.first().click();
  await expect(give.first()).toHaveAttribute("aria-checked", "true");
  // Ses fériés, où vous le remplacez, sont déjà là.
  if (!(await back.count())) return;
  await back.first().click();
  await expect(dialog.locator(".xch-recap")).toContainText("Camille Durand vous remplace le");
  await expect(dialog.locator(".xch-recap")).toContainText("Vous remplacez Camille Durand le");
});

test("un férié peut être simplement remplacé, sans férié rendu ni seconde feuille", async ({ page }) => {
  await prepareDemo(page);
  await page.getByRole("button", { name: "Faire un échange" }).click();
  const dialog = page.getByRole("dialog", { name: "Faire un échange" });
  await dialog.getByRole("tab", { name: "Jour férié" }).click();
  await dialog.getByRole("switch", { name: "Remplacement seul, sans férié rendu" }).check();
  const replacement = dialog;
  await expect(replacement.locator(".xch-sheet")).toContainText("1 demande de remplacement");
  // Pas de férié rendu : l'étape « Son férié » disparaît.
  await expect(replacement.getByText("Son férié", { exact: true })).toHaveCount(0);
  await replacement.getByPlaceholder("Prénom et/ou nom").fill("Camille");
  const give = replacement.getByRole("radiogroup", { name: "Choisir le férié que vous cédez" });
  const first = give.getByRole("radio").first();
  const holidayName = (await first.locator("strong").textContent())!.trim();
  await first.click();
  const hours = replacement.getByRole("group", { name: "Horaires de la journée de votre cycle" });
  await hours.getByLabel("De — heures").selectOption("10");
  await hours.getByLabel("À — heures").selectOption("18");
  await replacement.getByRole("button", { name: "Valider le remplacement" }).click();

  // Une seule feuille active : pas de seconde feuille tant qu’on n’en ajoute pas.
  await expect(page).toHaveURL(/\/formulaire\/index\.html/);
  await expect(page.locator("#bg")).toHaveAttribute("src", /form-bg-5\.png/);
  await expect(page.locator("#feriePart2Wrap")).toBeHidden();
  await expect(page.locator("#btnAddFerieReturn")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Prénom - Nom du collègue", exact: true })).toHaveValue("Camille");
  await expect(page.getByRole("textbox", { name: "Horaires du collègue — de (heure)", exact: true })).toHaveValue("10h00");

  // Dans le planning : le férié remplacé, sans journée rendue.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Mes échanges" })).toBeVisible();
  await expect(page.locator(".work-exchange-list article li p")).toHaveText([new RegExp(`Camille vous remplace : ${holidayName}`)]);
  await page.getByRole("button", { name: "Modifier le remplacement avec Camille" }).click();
  const edit = page.getByRole("dialog", { name: "Modifier le remplacement" });
  await expect(edit.getByRole("switch", { name: "Remplacement seul, sans férié rendu" })).toBeChecked();
  page.once("dialog", (dialog) => dialog.accept());
  await edit.getByRole("button", { name: "Supprimer le remplacement" }).click();
  await expect(page.getByRole("heading", { name: "Mes échanges" })).toHaveCount(0);
});

test("l’en-tête et les années sont confortables", async ({ page }, testInfo) => {
  await prepareDemo(page);
  // Les rubriques chargées à la demande déplacent le contenu en arrivant :
  // les mesures attendent qu'elles soient toutes en place.
  await expect(page.locator(".deferred-section-loading")).toHaveCount(0);
  const header = page.locator(".top-header");
  const update = page.locator(".top-header .header-update-button");
  const account = page.getByRole("button", { name: "Compte" });

  await expect(header).toBeVisible();
  // L'en-tête bicolore, sans cadre : ses deux aplats suffisent à le détacher.
  await expect(header).toHaveCSS("background-image", /linear-gradient/);
  await expect(header).toHaveCSS("border-top-width", "0px");
  await expect(account).toHaveCSS("border-top-color", await cardBorderColor(page));
  await expect(page.locator(".section-dock")).toBeVisible();
  await expect(update).toBeVisible();
  await expect(page.locator(".today-overview")).toHaveCSS("border-top-color", await cssTokenRgb(page, "--border-card"));
  await expect(page.locator(".today-overview-heading")).toHaveCSS("background-image", /linear-gradient/);
  const todayHeadingBox = await page.locator(".today-overview-heading").boundingBox();
  const headerBox = await header.boundingBox();
  const todayOverviewBox = await page.locator(".today-overview").boundingBox();
  const groupAction = page.locator(".today-overview-heading .group-heading-action");
  const groupActionBox = await groupAction.boundingBox();
  expect(headerBox).not.toBeNull();
  expect(todayOverviewBox).not.toBeNull();
  expect(todayHeadingBox).not.toBeNull();
  expect(groupActionBox).not.toBeNull();
  const viewportWidth = page.viewportSize()?.width || 0;
  if (testInfo.project.name === "ordinateur") {
    const deleteButtonBox = await page.locator(".calendar-bulk-delete-below").boundingBox();
    const calendarSectionBox = await page.locator(".planning-calendar-section").boundingBox();
    const calendarGridBox = await page.locator(".month-card .calendar-grid").boundingBox();
    expect(deleteButtonBox).not.toBeNull();
    expect(calendarSectionBox).not.toBeNull();
    expect(calendarGridBox).not.toBeNull();
    expect(deleteButtonBox!.width).toBeGreaterThan(calendarSectionBox!.width * 0.95);
    await expect.poll(async () => {
      const [button, grid] = await Promise.all([page.locator(".calendar-bulk-delete-below").boundingBox(), page.locator(".month-card .calendar-grid").boundingBox()]);
      return button && grid ? button.y >= grid.y + grid.height : false;
    }).toBe(true);
  }
  // Ni barre de période ni « Aujourd'hui » dans la carte : le mois se change
  // en tête du calendrier.
  await expect(page.locator(".calendar-toolbar")).toHaveCount(0);
  await expect(page.locator(".planning-group-choice")).toHaveCount(0);
  expect(headerBox!.width).toBeLessThanOrEqual(viewportWidth - 12);
  expect(headerBox!.width / viewportWidth).toBeGreaterThan(
    viewportWidth >= 1200 ? 0.93 : 0.85,
  );
  // Le bouton de groupe reste ancré dans la colonne gauche teintée.
  expect(groupActionBox!.x).toBeGreaterThanOrEqual(todayHeadingBox!.x - 1);
  expect(groupActionBox!.x + groupActionBox!.width).toBeLessThanOrEqual(todayHeadingBox!.x + todayHeadingBox!.width + 1);
  expect(groupActionBox!.y + groupActionBox!.height).toBeLessThanOrEqual(todayHeadingBox!.y + todayHeadingBox!.height + 1);
  await expect(groupAction).toContainText(/Choisir mon groupe|Je suis groupe [123]/);
  // « Travail restant » a laissé la place au prochain mécénat ou heures sup.
  await expect(page.locator(".today-remaining-work")).toHaveCount(0);
  // La ligne n'apparaît que si un mécénat ou des heures sup sont prévus.
  const nextExtraCard = page.locator(".today-next-extra");
  if (await nextExtraCard.count()) await expect(nextExtraCard).toContainText(/Prochain mécénat|Prochaine heure sup/i);
  if (viewportWidth > 720) {
    await expect(page.locator(".home-notes-section")).toHaveCSS("border-left-width", accentSpine(page));
  }
  const [statusBox, nextWorkBox, leaveBox] = await Promise.all([
    page.locator(".today-status").boundingBox(),
    page.locator(".today-next-work").boundingBox(),
    page.locator(".today-leave-balance").boundingBox(),
  ]);
  expect(statusBox).not.toBeNull();
  expect(nextWorkBox).not.toBeNull();
  expect(leaveBox).not.toBeNull();
  // Grand écran : panneau scindé ; téléphone : bandeau Aujourd'hui plein cadre
  // au-dessus d'une liste pleine largeur à icônes colorées et pilules (sans flèche à droite).
  if (viewportWidth > 720) {
    expect(nextWorkBox!.x).toBeGreaterThanOrEqual(statusBox!.x + statusBox!.width - 1);
  } else {
    expect(statusBox!.width).toBeGreaterThanOrEqual(todayOverviewBox!.width - 32);
    expect(nextWorkBox!.y).toBeGreaterThanOrEqual(statusBox!.y + statusBox!.height - 1);
  }
  expect(leaveBox!.y).toBeGreaterThanOrEqual(nextWorkBox!.y + nextWorkBox!.height - 1);
  expect(Math.abs(nextWorkBox!.width - leaveBox!.width)).toBeLessThanOrEqual(2);
  await expect(page.locator(".today-block-go")).toHaveCount(0);
  await expect(page.locator(".today-block-ico")).toHaveCount(await page.locator(".today-blocks > .today-block").count());
  if (viewportWidth <= 720) {
    await expect(page.locator(".today-overview")).toHaveCSS("border-left-width", accentSpine(page));
    await expect(page.locator(".planning-workspace-shell.framed")).toHaveCSS("border-top-width", "0px");
    await expect(page.locator(".planning-workspace-shell.framed")).toHaveCSS("border-left-width", "0px");
    // Un seul liseré d'accent par rubrique. Le calendrier suit immédiatement
    // le poste de commande : il garde un filet uniforme, sans second liseré,
    // et les blocs imbriqués n'en portent aucun.
    await expect(page.locator(".planning-command-section")).toHaveCSS("border-left-width", accentSpine(page));
    const calendrier = page.locator(".planning-calendar-section");
    await expect(calendrier).toHaveCSS("border-left-width", accentSpine(page));
    await expect(calendrier).toHaveCSS("border-top-width", accentSpine(page));
    await expect(page.locator(".home-planning-heading")).toHaveCSS("border-left-width", "0px");
    await expect(page.locator(".planning-workspace-shell.framed .controls")).toHaveCSS("border-left-width", "0px");
    const cleanupButtonBox = await page.locator(".calendar-bulk-delete-below").boundingBox();
    expect(cleanupButtonBox).not.toBeNull();
    expect(cleanupButtonBox!.width).toBeGreaterThan(page.viewportSize()!.width * 0.8);
  }
  await expect(page.locator(".calendar-bulk-delete-below")).toHaveCSS("border-top-color", await cardBorderColor(page));
  await expect(page.locator(".calendar-bulk-delete-below")).toHaveCSS("border-top-width", "2px");
  await expect(page.locator(".today-next-work strong")).toHaveText(
    /^(?:Demain|[a-zà-ÿ]+ \d{2}\/\d{2})(?:Formation|Fermeture exceptionnelle)?$/i,
  );
  if ((page.viewportSize()?.width || 0) >= 1200) {
    expect(Math.abs(headerBox!.x - todayOverviewBox!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(headerBox!.width - todayOverviewBox!.width)).toBeLessThanOrEqual(1);
  }
  // La bascule Mois / Année a disparu avec la vue annuelle : le planning
  // n’affiche plus qu’un mois, et ses commandes sont posées auprès de lui.
  const planningBox = await page.locator(".planning-command-section").boundingBox();
  expect(planningBox).not.toBeNull();
  expect(planningBox!.y).toBeGreaterThan(todayOverviewBox!.y);

  // Les années se parcourent dans le panneau du mois, en tête du calendrier :
  // une flèche de chaque côté de l'année, qui agit tout de suite.
  const nav = page.locator(".month-card-nav");
  const title = nav.locator(".month-card-title");
  const shownYear = Number((await title.textContent())!.trim().slice(-4));
  const monthPanel = await openMonthPanel(page);
  await expect(monthPanel.locator(".month-period-year strong")).toHaveText(String(shownYear));
  await monthPanel.getByRole("button", { name: "Année suivante" }).click();
  await expect(title).toHaveText(new RegExp(`${shownYear + 1}$`));
  await expect(monthPanel).toBeVisible();
  await monthPanel.getByRole("button", { name: "Année précédente" }).click();
  await expect(title).toHaveText(new RegExp(`${shownYear}$`));
  await page.keyboard.press("Escape");
  await expect(monthPanel).toHaveCount(0);
  const leaveActionBox = await page.locator(".planning-leave-panel .planning-leave-action").boundingBox();
  const exchangeActionBox = await page.locator(".planning-leave-panel .planning-exchange-action").boundingBox();
  const leavePanelBox = await page.locator(".planning-leave-panel").boundingBox();
  const monthNavBox = await nav.boundingBox();
  const monthCardBox = await page.locator(".month-card").boundingBox();
  expect(leaveActionBox).not.toBeNull();
  expect(exchangeActionBox).not.toBeNull();
  expect(leavePanelBox).not.toBeNull();
  expect(monthNavBox).not.toBeNull();
  expect(monthCardBox).not.toBeNull();
  // Le titre du mois est à gauche et la capsule (‹ Aujourd’hui ›) à droite
  // sur la même ligne, avec son chevron qui dit qu'il s'ouvre.
  expect(await monthNavAligned(page)).toEqual({
    sameRow: true,
    titleBeforeControls: true,
    controlsOrder: true,
    fitsWidth: true,
  });
  await expect(nav.locator(".choice-picker-trigger svg")).toBeVisible();
  // Les deux actions précèdent la barre du mois, qui ouvre le calendrier.
  expect(monthNavBox!.y).toBeGreaterThanOrEqual(leaveActionBox!.y + leaveActionBox!.height - 1);
  expect(leavePanelBox!.y + leavePanelBox!.height).toBeLessThan(monthCardBox!.y);
  expect(Math.abs(leaveActionBox!.width - exchangeActionBox!.width)).toBeLessThanOrEqual(2);
  expect(exchangeActionBox!.x + exchangeActionBox!.width).toBeLessThanOrEqual(
    leavePanelBox!.x + leavePanelBox!.width,
  );
  await expect(page.getByRole("region", { name: "Outils du planning" })).toHaveCount(0);
});

test("un congé posé sur une formation retire cette date du prochain jour travaillé", async ({ page }) => {
  const expectedNext = await prepareFutureTrainingAbsenceDemo(page);
  const nextWork = page.locator(".today-next-work strong");

  await expect(nextWork).toHaveText(nextWorkDayLabel(expectedNext));
  // La case de la formation prend la couleur du congé, et ne reste pas grise,
  // en mode clair comme en mode sombre.
  await expect(page.locator(".calendar-grid .day").first()).toBeVisible();
  const coveredTraining = page.locator(".calendar-grid .day.training.leave-day.leave-annual");
  if (!(await coveredTraining.count())) await page.getByRole("button", { name: "Mois suivant" }).first().click();
  await expect(coveredTraining).toHaveCSS("background-color", "rgb(108, 189, 240)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(coveredTraining).toHaveCSS("background-color", "rgb(108, 189, 240)");
});

test("une formation posée en récupération est retirée du prochain jour travaillé", async ({ page }) => {
  const expectedNext = await prepareFutureTrainingAbsenceDemo(page, "recovery");

  await expect(page.locator(".today-next-work strong")).toHaveText(
    nextWorkDayLabel(expectedNext),
  );
});

test("une fermeture exceptionnelle retire la présence et le prochain jour reste réellement travaillé", async ({ page }) => {
  const group = 2;
  const closure = GRAND_PALAIS_EXCEPTIONAL_CLOSURES
    .map((item) => ({ ...item, value: new Date(`${item.date}T12:00:00`) }))
    .find((item) => getDayInfo(item.value, group).kind === "work");
  if (!closure) throw new Error("Aucune fermeture exceptionnelle ne tombe sur le cycle du groupe 2");

  await page.addInitScript((fixedTime) => {
    const NativeDate = Date;
    const fixedTimestamp = new NativeDate(fixedTime).getTime();
    class FixedDate extends NativeDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        super(...(args.length ? args : [fixedTimestamp]));
      }

      static now() {
        return fixedTimestamp;
      }
    }
    Object.defineProperty(window, "Date", { value: FixedDate });
  }, addDays(closure.value, -1).toISOString());
  await prepareDemo(page);

  await expect(page.locator(".today-next-work strong")).not.toContainText(
    "Fermeture exceptionnelle",
  );

  const monthCount = workedDayCount(
    closure.value.getFullYear(),
    closure.value.getMonth(),
    closure.value.getMonth(),
    group,
    [],
    {},
    [],
    480,
    (key) => GRAND_PALAIS_EXCEPTIONAL_CLOSURES.some((item) => item.date === key),
  );
  expect(monthCount.exceptionallyClosed).toBe(3);
  // Les fermetures exceptionnelles sont déduites du compte du mois affiché
  // sur la case du calendrier.
  expect(await workedDaysOnHome(page)).toBe(monthCount.worked);
});

test("les menus déroulants restent entièrement visibles sur téléphone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Contrôle spécifique aux écrans tactiles");
  await prepareDemo(page);

  const assertVisibleMenus = async () => {
    const triggers = page.locator(".choice-picker-trigger:visible");
    await expect(triggers.first()).toBeVisible();
    const triggerCount = await triggers.count();
    expect(triggerCount).toBeGreaterThan(0);
    for (let index = 0; index < triggerCount; index += 1) {
      const trigger = triggers.nth(index);
      await trigger.scrollIntoViewIfNeeded();
      await trigger.click();
      // Le menu lui-même, liste nue ou panneau du mois (un dialogue qui
      // contient sa liste) : c'est lui qui est fixé dans la fenêtre.
      const menu = page.locator(".choice-picker-menu").last();
      await expect(menu).toBeVisible();
      await expect(menu).toHaveCSS("position", "fixed");
      const box = await menu.boundingBox();
      const viewport = page.viewportSize();
      expect(box).not.toBeNull();
      expect(viewport).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(8);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width - 8);
      expect(box!.y).toBeGreaterThanOrEqual(8);
      expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height - 8);
      await page.keyboard.press("Escape");
    }
  };

  await assertVisibleMenus();

  // Dans les plannings PDF, les années en pastilles et « Plus » tiennent
  // entières dans leur tuile.
  await openPlanningPdf(page);
  const [yearTile, yearPillsBox] = await Promise.all([
    page.locator(".pdf-download-screen .pdf-quick-year").boundingBox(),
    page.locator(".pdf-download-screen .pdf-year-pills").boundingBox(),
  ]);
  expect(yearPillsBox!.x + yearPillsBox!.width).toBeLessThanOrEqual(yearTile!.x + yearTile!.width);
  await closePlanningPdf(page);

  await goToSection(page, "leave");
  await assertVisibleMenus();

  await page.setViewportSize({ width: 984, height: 1092 });
  await goToSection(page, "home");
  await assertVisibleMenus();
});

test("le formulaire de demande s’ouvre directement depuis Congés et récupérations", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  const actions = page.locator(".leave-primary-action-bar");
  const leaveButton = actions.getByRole("button", { name: "Poser un congé" });
  const formButton = actions.getByRole("button", { name: "Formulaire vierge" });
  await expect(formButton).toBeVisible();
  const [leaveBox, formBox] = await Promise.all([leaveButton.boundingBox(), formButton.boundingBox()]);
  // À côté de « Poser un congé », de même largeur et sur une seule ligne,
  // sur téléphone comme sur grand écran.
  expect(Math.abs(formBox!.y - leaveBox!.y)).toBeLessThan(1);
  expect(Math.abs(formBox!.width - leaveBox!.width)).toBeLessThan(1);
  expect(Math.abs(formBox!.height - leaveBox!.height)).toBeLessThan(1);
  await formButton.click();
  // Le formulaire vierge s'ouvre sur la demande de congés.
  await expect(page).toHaveURL(/\/formulaire\/index\.html\?feuille=conges$/);
  await expect(page.locator("#sheet option:checked")).toHaveText("Demande de congés");
});

test("télécharger une demande d’absence rappelle le formulaire de l’appli, qui s’ouvre sur la bonne feuille", async ({ page }) => {
  await prepareDemo(page);
  await openUsefulResource(page, "Formulaires");
  await page.getByRole("button", { name: /Formulaire SAP/ }).click();
  await page.getByRole("link", { name: "Télécharger Demande de récupérations" }).click();
  const reminder = page.getByRole("dialog", { name: "Et si vous la remplissiez dans l’appli ?" });
  await expect(reminder).toBeVisible();
  await expect(reminder).toBeInViewport();
  await expect(reminder.locator(".step-label")).toHaveText("Demande de récupérations");
  // Échap referme le rappel sans rien télécharger.
  await page.keyboard.press("Escape");
  await expect(reminder).toHaveCount(0);
  await page.getByRole("link", { name: "Télécharger Demande de récupérations" }).click();
  // La fenêtre tient dans l'écran, sans défilement horizontal.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await reminder.getByRole("link", { name: /Remplir dans l’appli/ }).click();
  await expect(page).toHaveURL(/\/formulaire\/index\.html\?feuille=recup$/);
  await expect(page.locator("#sheet option:checked")).toHaveText("Demande de récupérations");
});

test("le balayage mobile navigue entre toutes les rubriques", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Le geste tactile est réservé au téléphone");
  await prepareDemo(page);

  await swipeMainSection(page, 340, 40);
  await expect(page.locator(".top-header h1")).toHaveText("Congés et récupérations");
  await swipeMainSection(page, 340, 40);
  await expect(page.locator(".top-header h1")).toHaveText("Ma paie");
  const payMonth = page.locator(".pay-bulletin-month");
  const payMonthBefore = await payMonth.locator("h2").textContent();
  const monthTouch = (clientX: number) => ({ identifier: 2, clientX, clientY: 360, pageX: clientX, pageY: 360, screenX: clientX, screenY: 360 });
  const paySwipeZone = page.locator(".pay-dashboard-motion");
  await paySwipeZone.dispatchEvent("touchstart", { touches: [monthTouch(340)], changedTouches: [monthTouch(340)] });
  await paySwipeZone.dispatchEvent("touchend", { touches: [], changedTouches: [monthTouch(40)] });
  await expect(payMonth.locator("h2")).not.toHaveText(payMonthBefore || "");
  await expect(page.locator(".top-header h1")).toHaveText("Ma paie");
  await swipeMainSection(page, 340, 40);
  await expect(page.locator(".top-header h1")).toHaveText("Documents et contacts");
  await swipeMainSection(page, 340, 40);
  await expect(page.locator(".top-header h1")).toHaveText("Programme GP");
  await swipeMainSection(page, 340, 40);
  await expect(page.locator(".top-header h1")).toHaveText("Planning partagé");
  await swipeMainSection(page, 40, 340);
  await expect(page.locator(".top-header h1")).toHaveText("Programme GP");
});

test("le balayage du calendrier mobile change seulement de mois", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Le geste tactile est réservé au téléphone");
  await prepareDemo(page);

  const monthPicker = page.locator(".month-card-title");
  const initialMonth = (await monthPicker.textContent())?.trim() || "";
  expect(initialMonth).not.toBe("");
  const calendar = page.locator(".month-card");
  const touch = (clientX: number) => ({
    identifier: 1,
    clientX,
    clientY: 420,
    pageX: clientX,
    pageY: 420,
    screenX: clientX,
    screenY: 420,
  });
  await calendar.dispatchEvent("touchstart", {
    touches: [touch(340)],
    changedTouches: [touch(340)],
  });
  await calendar.dispatchEvent("touchend", {
    touches: [],
    changedTouches: [touch(40)],
  });

  await expect(monthPicker).not.toHaveText(initialMonth);
  await expect(page.locator(".top-header h1")).toHaveText("Accueil");
});

test("le Z Fold ouvert garde un grand en-tête et le balayage tactile", async ({ page }, testInfo) => {
  test.skip(
    !["mobile", "z-fold"].includes(testInfo.project.name),
    "Ce contrôle nécessite une interface tactile",
  );
  await page.setViewportSize({ width: 900, height: 1000 });
  await prepareDemo(page);

  const foldNavigation = await sectionDock(page);
  expect((await foldNavigation.boundingBox())!.height).toBeGreaterThanOrEqual(50);
  await expect(foldNavigation.getByRole("button", { name: SECTION_BUTTONS.home })).toHaveClass(/active/);

  // La même hauteur que sur les autres écrans larges.
  const headerBox = await page.locator(".top-header").boundingBox();
  expect(headerBox?.height ?? 0).toBeGreaterThanOrEqual(150);
  // Les alignements sont relus jusqu'à ce que la mise en page se stabilise :
  // sur cet écran large, la grille bouge encore quand on mesure trop tôt.
  await expect(async () => {
    const [
      foldMonthBox,
      foldYearBox,
      foldStatusBox,
      foldNextWorkBox,
      foldLeaveBox,
    ] = await Promise.all([
        page.locator(".month-card-nav .choice-picker-trigger > span").first().boundingBox(),
        page.locator(".month-card-nav .month-card-year").boundingBox(),
        page.locator(".today-status").boundingBox(),
        page.locator(".today-next-work").boundingBox(),
        page.locator(".today-leave-balance").boundingBox(),
  ]);
    // Le mois et l’année forment un seul titre, le mois juste avant l’année.
    expect(foldMonthBox!.x + foldMonthBox!.width).toBeLessThanOrEqual(foldYearBox!.x + 1);
    // Déplié, le Fold garde le panneau scindé : statut à gauche, repères empilés à droite.
    expect(foldNextWorkBox!.x).toBeGreaterThanOrEqual(foldStatusBox!.x + foldStatusBox!.width - 1);
    expect(foldLeaveBox!.y).toBeGreaterThanOrEqual(foldNextWorkBox!.y + foldNextWorkBox!.height - 1);
    expect(Math.abs(foldNextWorkBox!.width - foldLeaveBox!.width)).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 10_000 });
  await swipeMainSection(page, 760, 120);
  await expect(page.locator(".top-header h1")).toHaveText("Congés et récupérations");
  await openOtherLeaveBalances(page);
  // Même précaution que plus haut : l'arrivée sur la page réorganise encore
  // la grille, et une mesure prise pendant ce mouvement lit des positions
  // qui n'existent plus une fraction de seconde après.
  await expect(async () => {
    const [otherBox, strikeBox, cetBox] = await Promise.all([
      page.locator(".leave-balance-grid button.other").boundingBox(),
      page.locator(".leave-balance-grid button.strike").boundingBox(),
      page.locator(".leave-balance-grid button.cet").boundingBox(),
    ]);
    expect(Math.abs(cetBox!.y - strikeBox!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(otherBox!.width - strikeBox!.width)).toBeLessThanOrEqual(2);
    expect(cetBox!.x).toBeLessThan(strikeBox!.x);
    expect(strikeBox!.y).toBeGreaterThan(otherBox!.y + otherBox!.height);
  }).toPass({ timeout: 10_000 });

  await goToSection(page, "documents");
  const formsHeader = page.locator(".top-header-pdf");
  const formsHeaderBox = (await formsHeader.boundingBox())!;
  expect(formsHeaderBox.x).toBeGreaterThanOrEqual(0);
  expect(formsHeaderBox.x + formsHeaderBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // L'en-tête bicolore, sans image derrière le titre.
  expect(await formsHeader.evaluate((node) => getComputedStyle(node).backgroundImage)).toContain("linear-gradient");
});

test("le paramètre de démonstration ne donne plus accès à l’application", async ({ page }) => {
  await page.goto("/?demo=1");
  await expect(page.getByRole("heading", { name: "Votre planning" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Se connecter" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toHaveCount(0);
});

test("la connexion propose de rester connecté et retient le choix", async ({ page }) => {
  await page.goto("/");
  const remember = page.getByRole("checkbox", { name: "Rester connecté sur cet appareil" });
  await expect(remember).toBeChecked();
  await remember.uncheck();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Rester connecté sur cet appareil" })).not.toBeChecked();
});

test("un compte invité peut demander un nouveau mot de passe", async ({ page }) => {
  let requestedEmail = "";
  await page.route("**/api/password-recovery", async (route) => {
    const body = route.request().postDataJSON() as { email?: string };
    requestedEmail = body.email || "";
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  await page.goto("/");
  await page.getByLabel("Adresse e-mail").fill("Invite@Example.test");
  await page.getByRole("button", { name: "Mot de passe oublié ?" }).click();
  await expect(page.getByRole("status")).toContainText("un e-mail vient d’être envoyé");
  expect(requestedEmail).toBe("invite@example.test");
});

test("une panne des notifications ne bloque pas l’ouverture de l’application", async ({ page, context }) => {
  await context.grantPermissions(["notifications"]);
  await page.route("**/api/notifications", (route) => route.fulfill({
    status: 503,
    contentType: "application/json",
    body: JSON.stringify({ error: "Notifications indisponibles" }),
  }));

  await prepareDemo(page);
  await page.waitForTimeout(300);

  await expect(page.getByRole("dialog", { name: "Impossible de continuer" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
});

test("le compte avertit lorsqu’une nouvelle version est disponible", async ({ page }) => {
  await prepareDemo(page);
  await page.evaluate(() => localStorage.setItem("planning:update-no-auto-reload", "conservé"));
  await page.evaluate(() => window.dispatchEvent(new Event("planning-app-update-available")));

  const updateDialog = page.getByRole("alertdialog", { name: "Une mise à jour est disponible" });
  await expect(updateDialog).toBeVisible();
  await expect(updateDialog).toContainText("La mise à jour automatique n’a pas pu se charger correctement");
  const updateNowButton = updateDialog.getByRole("button", { name: "Mettre à jour maintenant" });
  await expect(updateNowButton).toBeVisible();
  await expect(updateNowButton).toHaveCSS("background-color", "rgb(197, 47, 66)");
  await expect(updateNowButton).toHaveCSS("color", "rgb(255, 255, 255)");
  await page.waitForTimeout(500);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("planning:update-no-auto-reload"))).toBe("conservé");
  await updateDialog.getByRole("button", { name: "Plus tard" }).click();

  const account = page.getByRole("button", { name: "Compte — mise à jour disponible" });
  await expect(account).toHaveClass(/update-available/);
  // Une seule pastille signale la mise à jour : celle de l'icône ↻.
  await expect(account.locator(".account-update-dot")).toHaveCount(0);
  const checkUpdateButton = page.locator(".top-header").getByRole("button", { name: "Installer la mise à jour" });
  await expect(checkUpdateButton).toHaveClass(/update-available/);
  await expect(checkUpdateButton.locator(".header-update-dot")).toBeVisible();
  await account.click();
  const updateAlert = page.locator(".account-update-alert");
  await expect(updateAlert).toContainText("Une mise à jour est disponible");
  await expect(updateAlert).toContainText("Touchez l’icône ↻");
});

test("le CET se configure et conserve un historique cohérent", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mon CET");

  const cet = page.locator(".cet-section.cet-section-static");
  await expect(cet).toBeVisible();
  await expect(cet).toHaveClass(/open/);
  await expect(cet).toContainText("Compte épargne-temps");
  await expect(cet).toContainText("Configurez votre compte à partir de votre relevé RH");
  await expect(cet.locator(".cet-heading")).not.toHaveAttribute("aria-expanded");
  await expect(page.locator(".cet-section")).not.toContainText(
    "Planning Solo vous aide à suivre et simuler votre CET",
  );
  await expect(page.locator(".cet-heading strong")).toHaveCSS("font-size", "18.4px");
  await expect(page.getByLabel("Date d’ouverture (facultatif)")).toHaveCount(0);
  const openingRequest = page.getByRole("button", { name: "Faire une demande d’ouverture" });
  await expect(openingRequest).toHaveCSS("background-color", await cssTokenRgb(page, "--action-primary"));
  await expect(openingRequest).toHaveCSS("color", "rgb(255, 255, 255)");
  await openingRequest.click();
  const openingForm = page.getByRole("dialog", { name: "Ouvrir mon compte épargne-temps" });
  await openingForm.getByLabel("Nom", { exact: true }).fill("Martin");
  await openingForm.getByLabel("Prénom", { exact: true }).fill("Agnès");
  await expect(openingForm.getByLabel(/Direction, service/)).toHaveValue(
    "Direction des publics - Service de l'accueil des publics",
  );
  await openingForm.getByLabel("Groupe / catégorie").selectOption("Groupe 1");
  const openingDownload = page.waitForEvent("download");
  await openingForm.getByRole("button", { name: "Télécharger le formulaire rempli" }).click();
  const openingPdf = await openingDownload;
  expect(openingPdf.suggestedFilename()).toBe("demande-ouverture-cet-perenne.pdf");
  await openingForm.getByRole("button", { name: "Fermer" }).click();
  await expect(page.getByLabel("Établissement", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Catégorie")).toHaveCount(0);
  await expect(page.getByLabel("Cycle ou rythme de travail")).toHaveCount(0);
  const officialBalance = page.getByLabel("Solde officiel actuel");
  await expect(officialBalance).toHaveValue("");
  await expect(officialBalance).toHaveAttribute("placeholder", "0");
  await officialBalance.fill("0");
  await expect(officialBalance).toHaveValue("0");
  await officialBalance.press("Control+A");
  await officialBalance.press("Backspace");
  await expect(officialBalance).toHaveValue("");
  await officialBalance.fill("18");
  const existingRights = page.getByRole("button", { name: "Mes droits sont déjà ouverts" });
  // Second choix à côté de « Faire une demande d’ouverture » : en contour, plus en rouille.
  await expect(existingRights).toHaveCSS("background-color", await cssTokenRgb(page, "--surface-high"));
  await expect(existingRights).toHaveCSS("color", await cssTokenRgb(page, "--text"));
  await existingRights.click();

  await expect(page.locator(".cet-balance-main")).toContainText("18");
  await expect(page.locator(".cet-summary-grid")).toContainText("249 €");
  // Les phrases de la simulation et de l'historique vide occupent toute la
  // largeur de leur encart. Jusqu'au 17 novembre 2026, une règle de grille à
  // deux colonnes les affichait en morceaux, ou sur une moitié de la largeur.
  for (const sentence of [page.locator(".cet-deposit-preview > p"), page.locator(".cet-history > p")]) {
    await expect(sentence).toHaveCSS("display", "block");
    expect(await sentence.evaluate((node) => {
      const box = getComputedStyle(node.parentElement!);
      return node.getBoundingClientRect().width / (node.parentElement!.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight));
    })).toBeGreaterThan(0.99);
  }
  const management = page.locator(".cet-management-panel");
  const leaveAction = management.getByRole("button", { name: "Poser un congé CET" });
  const operationAction = management.getByRole("button", { name: "Ajouter une opération" });
  const fundingAction = management.getByRole("button", { name: "Remplir alimentation / indemnisation" });
  await expect(management.getByRole("button", { name: "Paramètres" })).toHaveCount(0);
  const [leaveBox, operationBox, fundingBox] = await Promise.all([
    leaveAction.boundingBox(),
    operationAction.boundingBox(),
    fundingAction.boundingBox(),
  ]);
  expect(Math.abs(leaveBox!.width - operationBox!.width)).toBeLessThan(1);
  expect(Math.abs(leaveBox!.y - operationBox!.y)).toBeLessThan(1);
  expect(fundingBox!.width).toBeGreaterThan(leaveBox!.width * 1.8);
  await expect(leaveAction).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(leaveAction).toHaveCSS("color", "rgb(44, 38, 33)");
  await expect(operationAction).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(operationAction).toHaveCSS("color", "rgb(44, 38, 33)");
  await expect(fundingAction).toHaveCSS("background-color", await cssTokenRgb(page, "--action-primary"));
  await fundingAction.click();
  const fundingForm = page.getByRole("dialog", { name: "Alimenter ou indemniser mon CET" });
  await expect(fundingForm.getByRole("alert")).toContainText("ne peut être envoyé qu’entre le 15 novembre et le 31 décembre");
  await fundingForm.getByRole("button", { name: "Aide au remplissage" }).click();
  await expect(fundingForm.getByRole("heading", { name: "Que faut-il inscrire ?" })).toBeVisible();
  await expect(fundingForm.getByRole("button", { name: "Accepter l’aide" })).toHaveCount(0);
  await expect(fundingForm.getByRole("button", { name: "Ignorer" })).toHaveCount(0);
  await expect(fundingForm.locator("#cet-form-help")).not.toContainText("Groupe / catégorie");
  await expect(fundingForm.locator("#cet-form-help")).not.toContainText("Date de la demande");
  await expect(fundingForm.locator("#cet-form-help")).toContainText("du total après alimentation");
  await expect(fundingForm.locator("#cet-form-help")).not.toContainText("Exemple");
  await expect(fundingForm.locator("#cet-form-help")).toContainText("Jours à indemniser");
  await expect(fundingForm.locator("#cet-form-help")).toContainText("jours conservés + jours indemnisés");
  await fundingForm.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: "Ajouter une opération" }).click();
  await page.getByLabel("Opération").selectOption("leave");
  await page.getByLabel("Nombre de jours").fill("2");
  await page.getByRole("button", { name: "Enregistrer l’opération" }).click();
  await expect(page.locator(".cet-balance-main")).toContainText("16");
  await expect(page.locator(".cet-history")).toContainText("Congé pris sur le CET");
  await expect(page.locator(".cet-section")).not.toContainText("Règles FPE");
  await page.getByRole("button", { name: "Je n’ai pas de CET" }).click();
  const disableConfirmation = page.locator(".cet-disable-confirm");
  await expect(disableConfirmation).toContainText("Désactiver le suivi CET ?");
  await disableConfirmation.getByRole("button", { name: "Confirmer : je n’ai pas de CET" }).click();
  // La réponse se voit, avec le chemin du retour : le solde à indiquer.
  await expect(page.locator(".cet-heading")).toContainText("Vous avez répondu « Je n’ai pas de CET »");
  await expect(page.locator(".cet-declined")).toContainText("Pour ouvrir un CET, faites la demande d’ouverture ci-dessous.");
  await expect(page.locator(".cet-summary-grid")).toHaveCount(0);
});

test("un solde manuel supérieur à 24 heures est bien enregistré", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");

  await page.getByRole("button", { name: "Ajouter des heures manuellement" }).click();
  const dialog = page.getByRole("dialog", { name: "Ajouter des heures manuellement" });
  await dialog.getByLabel("Heures").fill("72");
  await dialog.getByRole("button", { name: "Ajouter au solde" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText("72 h disponibles")).toBeVisible();
  await page.getByLabel("Heures supplémentaires et récupérations")
    .getByRole("button", { name: "Voir l’historique" })
    .click();
  const manualRow = page.locator(".overtime-history .history-row").filter({ hasText: "Ajout manuel" });
  await expect(manualRow).toContainText("Solde repris, majoration comprise");
  await expect(manualRow.locator(".history-value")).toHaveText("+ 72 h");
});

test("les heures supplémentaires du dimanche sont acceptées et reconnues", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Déclarer des heures sup" }).click();
  const dialog = page.getByRole("dialog", { name: "Déclarer des heures supplémentaires" });
  // Rien n'est prérempli : ni date, ni horaires, ni destination.
  await expect(dialog.getByLabel("Date")).toHaveValue("");
  await expect(dialog.getByLabel("Heure de début — heures")).toHaveValue("");
  await expect(dialog.locator(".overtime-destination-grid .active")).toHaveCount(0);
  await dialog.getByLabel("Date").fill("2026-05-10");
  await expect(dialog).toContainText("Tarif dimanche/jour férié reconnu automatiquement");
  await setClockTime(dialog, "Heure de début", "10:00");
  await setClockTime(dialog, "Heure de fin", "12:30");
  await dialog.getByRole("button", { name: "À payer" }).click();
  // « À payer » annonce le mois de paie avant l'enregistrement.
  await expect(dialog.locator(".overtime-pay-preview")).toContainText("paie de juin 2026");
  await dialog.getByRole("button", { name: "Enregistrer les heures" }).click();

  await expect(dialog).toBeHidden();
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByLabel("Heures supplémentaires et récupérations")
    .getByRole("button", { name: "Voir l’historique" })
    .click();
  const paidRow = page.locator(".overtime-history .history-row.tone-paid");
  // Payées ou récupérées se distinguent par leur étiquette.
  await expect(paidRow.locator(".history-badge.paid")).toHaveText(/À payer|Payées/);
  await expect(paidRow.locator(".history-value")).toHaveText("2 h 30");
});

test("avec un profil de paie, « À payer » annonce le montant brut et le reporte sur la carte des heures", async ({ page }) => {
  // Un jour de semaine ordinaire à venir : tarif de jour, payé le mois suivant.
  let day = addDays(new Date(), 1);
  while (day.getDay() === 0 || day.getDay() === 6 || getDayInfo(day, 2).holiday) day = addDays(day, 1);
  const payMonth = new Date(day.getFullYear(), day.getMonth() + 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });

  await prepareCompletePayDemo(page, false);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Déclarer des heures sup" }).click();
  const dialog = page.getByRole("dialog", { name: "Déclarer des heures supplémentaires" });
  // Les horaires d'abord : le montant s'annonce déjà, pour un jour de semaine.
  await setClockTime(dialog, "Heure de début", "18:00");
  await setClockTime(dialog, "Heure de fin", "20:00");
  await dialog.getByRole("button", { name: "À payer" }).click();
  // (1 801,73 + 54,05) × 12 / 1 820 = 12,24 €/h ; 2 h majorées à 1,25 = 30,59 €.
  const preview = dialog.locator(".overtime-pay-preview");
  await expect(preview).toContainText(/≈ 30,59\s€ brut · un jour de semaine/);
  await expect(preview).toContainText("Indiquez la date pour le mois de paie");
  await dialog.getByLabel("Date").fill(dateKey(day));
  await expect(preview).toContainText(/≈ 30,59\s€ brut/);
  await expect(preview).toContainText(`paie de ${payMonth}`);
  await expect(preview).toContainText("Majorées à 1,25 jusqu’à 14 h dans le mois");
  await dialog.getByRole("button", { name: "Enregistrer les heures" }).click();
  await expect(dialog).toBeHidden();

  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  const card = page.getByRole("region", { name: /Heures supplémentaires et récupérations/ });
  await expect(card.locator(".overtime-balance-summary-primary")).toContainText(/2 h[\s\S]*≈ 30,59\s€ brut/);
});

test("une heure supplémentaire de jour crédite 1 h 15 en récupération", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Déclarer des heures sup" }).click();
  const dialog = page.getByRole("dialog", { name: "Déclarer des heures supplémentaires" });
  await dialog.getByLabel("Date").fill("2026-05-11");
  await setClockTime(dialog, "Heure de début", "10:00");
  await setClockTime(dialog, "Heure de fin", "11:00");
  await dialog.getByRole("button", { name: "À récupérer" }).click();
  await dialog.getByRole("button", { name: "Enregistrer les heures" }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText("1 h 15 disponibles")).toBeVisible();
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByLabel("Heures supplémentaires et récupérations")
    .getByRole("button", { name: "Voir l’historique" })
    .click();
  // Le temps travaillé et le crédit obtenu se lisent sur la même ligne.
  await expect(page.locator(".overtime-history")).toContainText("1 h travaillées → 15 min gagnées (1 h 15)");
});

test("les heures supp en récupération s’effacent depuis la fiche du jour", async ({ page }) => {
  const day = new Date();
  const dayName = day.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Déclarer des heures sup" }).click();
  const dialog = page.getByRole("dialog", { name: "Déclarer des heures supplémentaires" });
  await dialog.getByLabel("Date").fill(dateKey(day));
  await setClockTime(dialog, "Heure de début", "18:00");
  await setClockTime(dialog, "Heure de fin", "20:00");
  await dialog.getByRole("button", { name: "À récupérer" }).click();
  await dialog.getByRole("button", { name: "Enregistrer les heures" }).click();
  await expect(dialog).toBeHidden();

  await goToSection(page, "home");
  await page.getByRole("button", { name: new RegExp(`^${dayName}`) }).first().click();
  const dayDialog = page.getByRole("dialog", { name: /\d{4}/ });
  await expect(dayDialog).toContainText("Heures supp enregistrées ce jour");
  await expect(dayDialog).toContainText("2 h mises en récupération");
  await dayDialog.getByRole("button", { name: "Effacer les heures supp" }).click();
  await page.getByRole("alertdialog", { name: "Supprimer cette déclaration d’heures supplémentaires ?" }).getByRole("button", { name: "Supprimer" }).click();
  await expect(page.getByText("Heures supp enregistrées ce jour")).toHaveCount(0);
});

test("une formation utilise le bon nombre d’heures et apparaît en REC", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");

  await page.getByRole("button", { name: "Ajouter des heures manuellement" }).click();
  const balanceDialog = page.getByRole("dialog", { name: "Ajouter des heures manuellement" });
  await balanceDialog.getByLabel("Heures").fill("10");
  await balanceDialog.getByRole("button", { name: "Ajouter au solde" }).click();
  // Sur iPhone, attendre la fermeture complète du fond de fenêtre avant « Retour ».
  await expect(balanceDialog).toHaveCount(0);

  await goToSection(page, "home");
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Récupération/ })
    .click();
  const recoveryPanel = page.locator("#request-panel");
  await chooseRequestDuration(recoveryPanel, /formation/i);
  await recoveryPanel.locator(".day").first().click();
  const trainingHours = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await setClockTime(trainingHours, "Heure de début", "10:00");
  await setClockTime(trainingHours, "Heure de fin", "16:00");
  await trainingHours.getByRole("button", { name: "Valider les horaires" }).click();
  await saveRequestPlanningOnly(recoveryPanel);

  const recoveryDay = page.getByRole("button", { name: /formation en récupération de 6 h/i });
  await expect(recoveryDay).toHaveCSS("background-color", "rgb(243, 179, 166)");
  await expect(recoveryDay).toHaveCSS("border-color", "rgb(0, 0, 0)");
  const recoveryLabel = recoveryDay.getByText("REC", { exact: true });
  await expect(recoveryLabel).toBeVisible();
  await expect(recoveryLabel).toHaveCSS("border-top-width", "0px");
  await expect(recoveryLabel).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(recoveryLabel).toHaveCSS("color", "rgb(17, 17, 17)");
  await recoveryDay.click();
  const dayDialog = page.getByRole("dialog", { name: /2026/ });
  await expect(dayDialog.locator(".day-recovery-details")).toContainText("Formation");
  await expect(dayDialog.locator(".day-recovery-details")).toContainText("6 h prises sur votre solde");
  const deleteButton = dayDialog.getByRole("button", { name: "Effacer la récupération" });
  await expect(deleteButton).toBeVisible();
  const deleteButtonBox = await deleteButton.boundingBox();
  expect(deleteButtonBox?.width ?? 0).toBeGreaterThan(180);

  await deleteButton.click();
  await answerConfirm(page, true, "Annuler cette utilisation de récupération ?");
  await expect(page.locator(".training-recovery-day")).toHaveCount(0);
});

test("les horaires du profil préremplissent une récupération", async ({ page }) => {
  await prepareDemo(page);
  const setup = page.locator(".home-setup-checklist");
  await setup.getByRole("button", { name: /^Profil de calcul : / }).click();
  await setup.getByRole("button", { name: "Renseigner : Profil de calcul" }).click();
  const profile = page.locator("#pay-profile-settings");
  await expect(profile).toBeInViewport();
  await expect(profile).toBeFocused();
  const startHour = page.getByLabel("Heure de début — heures");
  const startMinute = page.getByLabel("Heure de début — minutes");
  const profileTypography = await profile.evaluate((node) => {
    const style = (selector: string) => getComputedStyle(node.querySelector(selector)!);
    const quotaLabel = style(".pay-profile-settings-grid > label > span");
    const scheduleLegend = style(".pay-work-schedule legend");
    const hourLabel = style(".pay-work-time-field > span");
    const quotaValue = style(".pay-profile-picker .choice-picker-trigger");
    const hourValue = getComputedStyle(node.querySelector(".pay-work-time-picker select")!);
    return {
      labels: [quotaLabel, scheduleLegend, hourLabel].map((item) => [item.fontFamily, item.fontSize, item.fontWeight]),
      values: [quotaValue, hourValue].map((item) => [item.fontFamily, item.fontSize, item.fontWeight]),
    };
  });
  expect(new Set(profileTypography.labels.map((item) => item.join("|"))).size).toBe(1);
  expect(new Set(profileTypography.values.map((item) => item.join("|"))).size).toBe(1);
  // « Non renseignée » ouvre la liste : tant qu'aucune heure n'est prise, le
  // profil n'en affiche aucune, et les minutes n'apparaissent pas encore.
  await expect(startHour.locator("option")).toHaveText(["Non renseignée", "7 h", "8 h", "9 h", "10 h", "11 h", "12 h", "13 h", "14 h", "15 h", "16 h", "17 h", "18 h", "19 h", "20 h", "21 h", "22 h", "23 h", "0 h", "1 h", "2 h"]);
  await expect(startHour).toHaveValue("");
  await expect(startMinute).toHaveCount(0);
  if ((page.viewportSize()?.width ?? 1000) <= 720) {
    const profileFields = page.locator(".pay-profile-settings-grid > label");
    const [quotaBox, statusBox] = await Promise.all([
      profileFields.nth(0).boundingBox(),
      profileFields.nth(1).boundingBox(),
    ]);
    expect(statusBox!.y - quotaBox!.y - quotaBox!.height).toBeLessThanOrEqual(10);
  }
  await startHour.selectOption("10");
  await startMinute.selectOption("00");
  await page.getByLabel("Heure de fin — heures").selectOption("18");
  await page.getByLabel("Heure de fin — minutes").selectOption("00");
  const saveProfile = profile.getByRole("button", { name: "Enregistrer le profil" });
  await expect(saveProfile).toBeVisible();
  await saveProfile.click();

  await goToSection(page, "home");
  await expect(page.locator(".planning-leave-panel .planning-leave-action")).toBeVisible();
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Récupération/ }).click();
  await chooseRequestDuration(page.locator("#request-panel"), /En heures/);
  await pickWorkDay(page);

  const hours = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await expect(hours.getByLabel("Heure de début — heures")).toHaveValue("10");
  await expect(hours.getByLabel("Heure de fin — heures")).toHaveValue("18");
  await expect(hours).toContainText("Ces horaires seront repris automatiquement dans le formulaire.");
});

/** Midi d'un jour travaillé ordinaire du groupe 2, début octobre 2026 : le mois
 *  affiché garde des jours travaillés à venir, même quand la suite tourne en
 *  fin de mois sur des jours de repos (29 au 31 octobre). */
async function fixClockOnWorkDay(page: Page) {
  const closures = new Set(GRAND_PALAIS_EXCEPTIONAL_CLOSURES.map((closure) => closure.date));
  let day = localDate(2026, 9, 5);
  while (getDayInfo(day, 2).kind !== "work" || getDayInfo(day, 2).holiday || closures.has(dateKey(day))) day = addDays(day, 1);
  await page.clock.setFixedTime(new Date(`${dateKey(day)}T12:00:00`));
}

test("Divers est explicite et le résumé apparaît avant validation", async ({ page }) => {
  await fixClockOnWorkDay(page);
  await prepareDemo(page);
  const initialWorked = await workedDaysOnHome(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();

  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  const other = chooser.getByRole("button", { name: /Divers/ });
  await expect(other).not.toContainText("Grève, décharge syndicale, fermeture exceptionnelle");
  await expect(other.locator(".other-choice-dot")).toHaveCount(0);
  await other.click();

  const panel = page.locator("#request-panel");
  await expect(panel.getByRole("heading", { name: "Dates Divers" })).toBeVisible();
  await panel.locator(":is(.day.today.work, .day.today ~ .day.work)").first().click();
  // La durée se choisit à la date : journée entière par défaut.
  await page.locator(".time-modal").getByRole("button", { name: "Valider" }).click();
  await expect(panel.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  await panel.locator(".lrw-cta").click();
  await expect(page.locator(".month-card .day.leave-other")).toHaveCSS(
    "background-color",
    "rgb(243, 216, 132)",
  );
  const workedAfterOther = await workedDaysOnHome(page);
  expect(workedAfterOther).toBe(initialWorked - 1);

  await goToSection(page, "leave");
  await expect(page.locator(".leave-balance-grid button.other")).toContainText(/1\s*pris/);
});

test("Divers indique que je ne travaille pas aujourd’hui", async ({ page }) => {
  await page.addInitScript(() => {
    const now = new Date();
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: "e2e-current-other",
        requestKind: "leave",
        group: 2,
        periods: [{ from: date, to: date, type: "other" }],
        timed: [],
      }),
    );
  });
  await prepareDemo(page);

  await expect(page.locator(".today-status")).toContainText("Je ne travaille pas");
});

test("un férié couvert par une absence est annulé et retiré de la paie", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await page.addInitScript(() => {
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: "e2e-cancelled-worked-holiday",
        requestKind: "leave",
        group: 2,
        periods: [{ from: "2026-08-15", to: "2026-08-15", type: "sick" }],
        timed: [],
      }),
    );
  });
  await prepareDemo(page);
  await goToSection(page, "pay");
  await page.getByRole("button", { name: /Primes et jours fériés/ }).click();

  const cancelledHoliday = page.locator(".allowance-table tr.holiday-cancelled");
  await expect(cancelledHoliday).toContainText("Assomption");
  await expect(cancelledHoliday).toContainText("Annulé");
  const holidayCard = page.locator(".allowance-card").filter({ hasText: "Jours fériés 2026" });
  await expect(holidayCard.locator("tr:not(.holiday-cancelled)").filter({ hasText: "Assomption" }))
    .toHaveCount(0);
});

test("une grève met à jour le planning, les jours travaillés et la paie", async ({ page }) => {
  await fixClockOnWorkDay(page);
  await prepareStrikeDemo(page);
  const initialWorked = await workedDaysOnHome(page);

  await page.locator(".planning-leave-panel .planning-leave-action").click();
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  await chooser.getByRole("button", { name: /^Grève/ }).click();
  const panel = page.locator("#request-panel");
  await expect(panel.getByRole("heading", { name: "Journée de grève" })).toBeVisible();
  await expect(panel).toContainText("l’ajouter immédiatement au planning");
  await expect(page.getByRole("button", { name: /Enregistrer la grève/ })).toHaveCount(0);
  const strikeDay = panel.locator(":is(.day.today.work, .day.today ~ .day.work)").first();
  const strikeDate = await strikeDay.getAttribute("aria-label");
  await strikeDay.click();
  await expect(panel).toHaveCount(0);

  const markedStrike = page.locator(".month-card .day.leave-strike");
  await expect(markedStrike).toHaveCount(1);
  await expect(markedStrike).toHaveCSS("background-color", "rgb(242, 139, 130)");
  await expect(markedStrike).toHaveCSS("border-top-color", "rgb(0, 0, 0)");
  await expect(markedStrike).toHaveCSS("border-right-color", "rgb(0, 0, 0)");
  await expect(markedStrike).toHaveCSS("border-bottom-color", "rgb(0, 0, 0)");
  await expect(markedStrike).toHaveCSS("border-left-color", "rgb(0, 0, 0)");
  await expect(markedStrike).toHaveCSS("outline-color", "rgb(0, 0, 0)");
  await expect(markedStrike).toHaveCSS("outline-style", "solid");
  await expect(markedStrike.locator(".leave-calendar-marker-strike")).toHaveText("✊");
  const [strikeDayBox, strikeMarkerBox] = await Promise.all([
    markedStrike.boundingBox(),
    markedStrike.locator(".leave-calendar-marker-strike").boundingBox(),
  ]);
  expect(strikeMarkerBox!.height / strikeDayBox!.height).toBeGreaterThan(0.12);
  expect(strikeMarkerBox!.height / strikeDayBox!.height).toBeLessThan(0.3);
  if ((page.viewportSize()?.width ?? 1000) <= 720) {
    expect(strikeDayBox!.x + strikeDayBox!.width - strikeMarkerBox!.x - strikeMarkerBox!.width).toBeLessThanOrEqual(4);
    expect(strikeDayBox!.y + strikeDayBox!.height - strikeMarkerBox!.y - strikeMarkerBox!.height).toBeLessThanOrEqual(4);
  }
  await expect(markedStrike).toHaveAttribute("aria-label", /Grève/);
  expect(await markedStrike.getAttribute("aria-label")).toContain(strikeDate!.split(", Travail")[0]);
  const workedAfterStrike = await workedDaysOnHome(page);
  expect(workedAfterStrike).toBe(initialWorked - 1);

  await goToSection(page, "leave");
  const otherBalances = await openOtherLeaveBalances(page);
  const otherGrid = otherBalances.locator(":scope > .leave-balance-grid");
  const strikeCard = otherGrid.locator("button.strike");
  await expect(strikeCard).toContainText(/1\s*pris/);
  await expect(strikeCard).toContainText("retenue estimée dans Ma paie");
  await expect(page.locator(".leave-balance-grid button.annual")).toContainText("0 déjà pris");
  await page.evaluate(() => document.fonts.ready);
  if ((page.viewportSize()?.width ?? 1000) <= 720) {
    await expect.poll(async () => {
      const [strikeBox, cetBox] = await Promise.all([
        strikeCard.boundingBox(),
        otherGrid.locator("button.cet").boundingBox(),
      ]);
      return strikeBox && cetBox ? Math.abs(strikeBox.y - cetBox.y) : Number.POSITIVE_INFINITY;
    }).toBeLessThanOrEqual(2);
  }
  // Les quatre mesures sont reprises ensemble : les relever une à une après
  // l'attente laissait passer un état intermédiaire de la grille.
  await expect(async () => {
    const [balanceGridBox, strikeCardBox, otherCardBox, cetCardBox] = await Promise.all([
      otherGrid.boundingBox(),
      strikeCard.boundingBox(),
      otherGrid.locator("button.other").boundingBox(),
      otherGrid.locator("button.cet").boundingBox(),
    ]);
    expect(Math.abs(strikeCardBox!.y - cetCardBox!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(strikeCardBox!.width - cetCardBox!.width)).toBeLessThanOrEqual(2);
    expect(strikeCardBox!.width).toBeGreaterThan(balanceGridBox!.width * 0.4);
    expect(Math.abs(strikeCardBox!.height - cetCardBox!.height)).toBeLessThanOrEqual(2);
    expect(otherCardBox!.y).toBeLessThan(strikeCardBox!.y);
  }).toPass();
  await strikeCard.click();
  const strikeBalanceDialog = page.getByRole("dialog", { name: "Grève" });
  await expect(strikeBalanceDialog).toContainText("aucun congé déduit");
  const strikeMonth = strikeBalanceDialog.locator(".balance-detail-month").filter({ hasText: "1 jour" }).first();
  await strikeMonth.locator("summary").click();
  await expect(strikeMonth).toContainText("Retenue estimée : −61,86");
  await strikeMonth.locator(".balance-detail-open").click();
  const dayDialog = page.getByRole("dialog", { name: /2026/ });
  await expect(dayDialog.locator(".day-stored-periods")).toContainText("Grève");
  await dayDialog.getByRole("button", { name: "Fermer" }).click();

  await goToSection(page, "pay");
  await page.getByRole("button", { name: /^Détail du calcul/ }).click();
  // La retenue est dans le calcul du brut, première étape de la cascade.
  const grossStep = page.locator(".pay-calculation-totals .pay-total-group > ol > li").first();
  const strikePayRow = page.locator(".pay-calculation-totals .pay-total-explain li").filter({ hasText: "Grève (1 journée retenue)" });
  // La règle du 10 peut renvoyer la retenue sur la paie suivante selon le jour.
  await expect(async () => {
    if ((await grossStep.getAttribute("class")) !== "open") await grossStep.getByRole("button").click();
    if (!(await strikePayRow.count())) await page.getByRole("button", { name: "Mois suivant" }).click();
    await expect(strikePayRow).toHaveCount(1, { timeout: 1500 });
  }).toPass({ timeout: 10_000 });
  await expect(strikePayRow).toContainText(/−\s?61,86/);
  await expect(strikePayRow).toContainText("retenue au 1/30");

  await goToSection(page, "leave");
  const reopenedOtherBalances = await openOtherLeaveBalances(page);
  await reopenedOtherBalances.locator("button.strike").click();
  const deleteMonth = page.getByRole("dialog", { name: "Grève" })
    .locator(".balance-detail-month").filter({ hasText: "1 jour" }).first();
  await deleteMonth.locator("summary").click();
  await deleteMonth.locator(".balance-detail-open").click();
  await page.getByRole("dialog", { name: /2026/ })
    .getByRole("button", { name: "Supprimer la grève" })
    .click();
  await page.getByRole("alertdialog", { name: "Supprimer cette journée de grève ?" })
    .getByRole("button", { name: "Supprimer la grève" })
    .click();
  await expect(reopenedOtherBalances.locator("button.strike")).toContainText(/0\s*pris/);

  await goToSection(page, "pay");
  await page.getByRole("button", { name: /^Détail du calcul/ }).click();
  await page.locator(".pay-calculation-totals .pay-total-group > ol > li").first().getByRole("button").click();
  await expect(page.locator(".pay-calculation-totals .pay-total-explain li").filter({ hasText: /^Grève/ })).toHaveCount(0);
});

test("une grève se pose depuis une case par « Congé »", async ({ page }) => {
  await prepareStrikeDemo(page);
  await page.locator(".month-card .day.work").first().click();
  const dayDialog = page.getByRole("dialog", { name: /\d{4}/ });
  await (await openDayLeaveChooser(dayDialog)).getByRole("button", { name: /^Grève/ }).click();
  await expect(page.getByRole("dialog", { name: "Poser un congé" })).toHaveCount(0);
  await expect(page.locator("#request-panel")).toHaveCount(0);
  const savedStrike = page.locator(".month-card .day.leave-strike");
  await expect(savedStrike).toHaveCount(1);
  await expect(savedStrike).toHaveCSS("background-color", "rgb(242, 139, 130)");
  await expect(savedStrike).toHaveCSS("outline-color", "rgb(0, 0, 0)");
});

test("une absence qui déborde après le 10 est retenue sur la paie suivante, et se déplace", async ({ page }) => {
  const now = new Date();
  const day = (date: number) => dateKey(localDate(now.getFullYear(), now.getMonth(), date));
  const strikeDate = Array.from({ length: 12 }, (_, index) =>
    localDate(now.getFullYear(), now.getMonth(), 15 + index),
  ).find((date) => date.getMonth() === now.getMonth() && isPlainWorkDay(date, 2))!;
  await page.addInitScript((periods) => {
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: `e2e-retenues-${Date.now()}`,
        requestKind: "leave",
        group: 2,
        periods,
        timed: [],
      }),
    );
  }, [
    { from: day(2), to: day(4), type: "sick" },
    { from: day(8), to: day(14), type: "sick" },
    { from: dateKey(strikeDate), to: dateKey(strikeDate), type: "strike" },
  ]);
  await prepareStrikeDemo(page);
  await goToSection(page, "pay");

  // Paie du mois : seul l'arrêt fini avant le 10 y est retenu.
  const sources = page.locator(".deduction-sources");
  await expect(sources).toContainText(/Arrêt maladie du 2 au 4 /);
  await expect(sources).toContainText("Retenue le mois même");
  await expect(sources).not.toContainText(/du 8 au 14/);
  await expect(sources.locator("li").filter({ hasText: "Grève" })).toHaveCount(0);

  // Paie suivante : l'arrêt à cheval sur le 10, en entier, et la grève.
  await page.getByRole("button", { name: "Mois suivant" }).click();
  await expect(sources).toContainText(/Arrêt maladie du 8 au 14 /);
  const strike = sources.locator("li").filter({ hasText: "Grève" });
  await expect(strike).toContainText("Retenue sur la paie suivante");
  await expect(strike).toContainText("61,86");

  // Le bulletin l'a retenue le mois même : on la ramène, puis on annule.
  await strike.getByRole("button", { name: /^Déplacer sur la paie/ }).click();
  await expect(sources.locator("li").filter({ hasText: "Grève" })).toHaveCount(0);
  await page.getByRole("button", { name: "Mois précédent" }).click();
  const moved = sources.locator("li").filter({ hasText: "Grève" });
  await expect(moved).toContainText("Retenue déplacée sur cette paie");
  await moved.getByRole("button", { name: "Revenir à la règle du 10" }).click();
  await expect(sources.locator("li").filter({ hasText: "Grève" })).toHaveCount(0);
});

test("des CA validés entre deux grèves restent exclus de la retenue", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  const scenario = await prepareStrikeContinuityDemo(page, "annual", OCTOBER_REFERENCE);
  await goToSection(page, "leave");
  await (await openOtherLeaveBalances(page)).locator("button.strike").click();
  const strikeDialog = page.getByRole("dialog", { name: "Grève" });
  const month = strikeDialog.locator(".balance-detail-month").filter({ hasText: "2 jours" }).first();
  await month.locator("summary").click();
  await expect(month.locator(".strike-protected-break")).toContainText("CA validés → non concernés");
  await expect(month.locator(".strike-continuity-warning")).toHaveCount(0);
  await expect(month.locator(".strike-continuity-details footer")).toContainText("Total retenue estimée sur 2 journées");
  await expect(month.locator(".strike-continuity-details footer")).toContainText("123,72 € brut");
  await expect(page.locator(".leave-balance-grid button.annual")).toContainText(
    scenario.last < dateKey(OCTOBER_REFERENCE) ? /[1-9]\d* déjà pris/ : /[1-9]\d* à venir/,
  );
});

test("des repos noirs entre deux grèves sont inclus automatiquement dans la retenue", async ({ page }) => {
  // Les deux grèves doivent être passées pour que la retenue soit confirmée.
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  const scenario = await prepareStrikeContinuityDemo(page, "rest", OCTOBER_REFERENCE);
  const intermediateCount = Math.round(
    (new Date(`${scenario.last}T12:00:00`).getTime() - new Date(`${scenario.first}T12:00:00`).getTime()) /
      86400000,
  ) - 1;
  await goToSection(page, "leave");
  await (await openOtherLeaveBalances(page)).locator("button.strike").click();
  const strikeDialog = page.getByRole("dialog", { name: "Grève" });
  const month = strikeDialog.locator(".balance-detail-month").filter({ hasText: "2 jours" }).first();
  await month.locator("summary").click();
  await expect(month.locator(".strike-confirmed-continuity")).toContainText(
    "repos noirs inclus dans la retenue",
  );
  await expect(month.locator(".strike-confirmed-continuity")).toContainText(
    "reste « repos du cycle » dans le planning",
  );
  await expect(month.locator(".strike-continuity-warning")).toHaveCount(0);
  await expect(month.locator(".strike-continuity-details footer")).toContainText(
    `${intermediateCount} repos noir${intermediateCount > 1 ? "s" : ""}`,
  );
  const retainedDays = intermediateCount + 2;
  const expectedDeduction = (61.86 * retainedDays).toFixed(2).replace(".", ",");
  await expect(month.locator(".strike-continuity-details footer")).toContainText(
    `Total retenue estimée sur ${retainedDays} journée${retainedDays > 1 ? "s" : ""}`,
  );
  await expect(month.locator(".strike-continuity-details footer")).toContainText(
    `${expectedDeduction} € brut`,
  );

  await strikeDialog.locator(".modal-actions").getByRole("button", { name: "Fermer" }).click();
  await goToSection(page, "pay");
  // La paie est arrêtée vers le 10 : des grèves qui finissent après sont
  // retenues sur la paie du mois suivant.
  if (Number(scenario.last.slice(8, 10)) > 10)
    await page.getByRole("button", { name: "Mois suivant" }).click();
  await page.getByRole("button", { name: /^Détail du calcul/ }).click();
  // La retenue est dans le calcul du brut, première étape de la cascade.
  await page.locator(".pay-calculation-totals .pay-total-group > ol > li").first().getByRole("button").click();
  const strikePayRow = page.locator(".pay-calculation-totals .pay-total-explain li").filter({
    hasText: `Grève (${retainedDays} journées retenues)`,
  });
  await expect(strikePayRow).toContainText(`${intermediateCount} repos noir`);
  await expect(strikePayRow.locator("b")).toContainText(`− ${expectedDeduction} €`);
});

test("un congé souhaité s’ajoute et se retire sans enregistrer", async ({ page }) => {
  await prepareDemo(page);
  const workDay = page.locator(".month-card .day.work").first();
  await workDay.click();
  const dayDialog = page.getByRole("dialog", { name: /\d{4}/ });
  await (await openDayLeaveChooser(dayDialog)).getByRole("button", { name: /^Congé souhaité/ }).click();
  await expect(dayDialog).toHaveCount(0);
  // Le jour touché est déjà choisi : d’autres dates peuvent s’ajouter, même
  // le mois suivant, avant d’enregistrer.
  const panel = page.locator("#request-panel");
  await expect(panel.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  // Pendant la sélection, le mois se change aussi au-dessus des jours.
  await panel.locator(".month-card-nav").getByRole("button", { name: "Mois suivant" }).click();
  const nextMonthReqDay = panel.locator(".lrw-days .lrw-day.work").last();
  await nextMonthReqDay.click();
  await expect(panel.locator(".lrw-detail-toggle")).toContainText("2 dates choisies");
  await panel.locator(".lrw-cta").click();
  const nextMonthDay = page.locator(".month-card .day.work").last();
  await expect(nextMonthDay).toHaveClass(/wish-day/);
  await page.locator(".month-card-nav").getByRole("button", { name: "Mois précédent" }).click();
  await expect(workDay).toHaveClass(/wish-day/);

  await workDay.click();
  const savedWishDialog = page.getByRole("dialog", { name: /\d{4}/ });
  await savedWishDialog.getByRole("button", { name: "Annuler le souhait" }).click();
  await expect(savedWishDialog).toHaveCount(0);
  await expect(workDay).not.toHaveClass(/wish-day/);
});

test("le congé CET est proposé depuis les demandes et depuis une case", async ({ page }) => {
  await prepareDemo(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  await chooser.getByRole("button", { name: /^CET/ }).click();
  const panel = page.locator("#request-panel");
  await expect(panel.getByRole("button", { name: "Choisir le type d’absence" })).toContainText("CET");
  await panel.getByRole("button", { name: "Fermer" }).click();

  await page.locator(".month-card .day").first().click();
  const cetDayDialog = page.getByRole("dialog", { name: /\d{4}/ });
  await expect((await openDayLeaveChooser(cetDayDialog)).getByRole("button", { name: /^CET/ })).toBeVisible();
});

test("les choix principaux et ceux d’une date suivent l’ordre demandé", async ({ page }) => {
  await prepareDemo(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  // Tous les types sont visibles d’emblée, sans rubrique « Autres », en deux
  // listes ; chacun garde sa couleur.
  await expect(chooser.locator("details")).toHaveCount(0);
  await expect(chooser.locator(".request-choice-family > h3")).toHaveText([
    "Avec solde", "Absences et repères",
  ]);
  // Les types à solde montrent ce qu’il en reste.
  await expect(chooser.getByRole("button", { name: /^Congés annuels/ })).toContainText(/(\d+(,5)? jours? restants?|Aucun jour restant)/);
  await expect(chooser.getByRole("button", { name: /^RTT/ })).toContainText(/(\d+(,5)? jours? restants?|Aucun jour restant)/);
  await expect(chooser.getByRole("button", { name: /^Récupération/ })).toContainText(/disponibles?$/);
  // Sans compte épargne-temps ouvert, le CET le dit.
  await expect(chooser.getByRole("button", { name: /^CET/ })).toContainText("Pas de CET disponible");
  const choiceButtons = chooser.locator(".request-choice-families .request-choice-row");
  await expect(choiceButtons.locator("strong")).toHaveText([
    "Congés annuels", "RTT", "Fractionnement", "CET", "Récupération",
    "Congé souhaité", "Maladie", "Garde d’enfant", "Jour exceptionnel", "Divers", "Grève",
  ]);
  // Une pastille de couleur différente par type.
  const dotColors = await choiceButtons.locator("i")
    .evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).backgroundColor));
  expect(new Set(dotColors).size).toBe(11);
  // Toutes les lignes ont la même hauteur ; 5 types à solde et 6 absences/repères.
  const rowHeights = await choiceButtons
    .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().height));
  expect(Math.max(...rowHeights) - Math.min(...rowHeights)).toBeLessThanOrEqual(1);
  await expect(chooser.locator(".request-family-balance .request-choice-row")).toHaveCount(5);
  await expect(chooser.locator(".request-family-absence .request-choice-row")).toHaveCount(6);
  for (const button of await choiceButtons.all()) {
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeInViewport();
  }
  await chooser.getByRole("button", { name: "Fermer" }).click();

  await page.locator(".month-card .day.work").first().click();
  const dayDialog = page.getByRole("dialog", { name: /\d{4}/ });
  // Une seule fiche : deux tuiles de même gabarit côte à côte, sans onglets
  // ni rubrique « Autres » ; la récupération se choisit après « Congé ».
  await expect(dayDialog.getByRole("tablist")).toHaveCount(0);
  await expect(dayDialog.locator("details")).toHaveCount(0);
  const tiles = dayDialog.locator(".day-action-grid .leave-choices-primary > button, .day-action-grid .day-note-tile");
  await expect(tiles).toHaveCount(2);
  await expect(tiles).toHaveText([/^Congé/, /^Notes/]);
  await expect(dayDialog.getByRole("button", { name: /^Récupération/ })).toHaveCount(0);
  const tileBoxes = await tiles.evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  expect(Math.abs(tileBoxes[0].y - tileBoxes[1].y)).toBeLessThanOrEqual(1);
  expect(Math.abs(tileBoxes[0].width - tileBoxes[1].width)).toBeLessThanOrEqual(1);
  await expect(tiles.first().locator("i svg")).toBeVisible();
  await expect(dayDialog.getByRole("button", { name: "Fermeture exceptionnelle : ajouter CLOSED" })).toBeVisible();
  // « Notes » ouvre la saisie dans la fiche ; « Annuler » revient aux tuiles.
  await dayDialog.locator(".day-note-tile").click();
  await expect(dayDialog.locator("textarea")).toBeFocused();
  await expect(dayDialog.locator(".day-action-grid")).toHaveCount(0);
  await dayDialog.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(dayDialog.locator("textarea")).toHaveCount(0);
  await expect(dayDialog.locator(".day-action-grid")).toBeVisible();
  await expect(dayDialog.getByRole("button", { name: /^Échange/ })).toHaveCount(0);

  await dayDialog.getByRole("button", { name: /^Congé/ }).first().click();
  const datedChooser = page.getByRole("dialog", { name: "Poser un congé" });
  await expect(datedChooser).toContainText("Choisissez le type à appliquer");
  await datedChooser.getByRole("button", { name: /^RTT/ }).click();
  const datedRequest = page.locator("#request-panel");
  await expect(datedRequest.getByRole("button", { name: "Choisir le type d’absence" })).toContainText("RTT");
  await expect(datedRequest.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
});

test("la demande guide sans masquer les options avancées", async ({ page }) => {
  await prepareDemo(page);
  await page.getByRole("button", { name: "Poser un congé" }).click();
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  await expect(chooser.getByRole("heading", { name: /Que voulez-vous poser/ })).toBeVisible();
  await expect(chooser.getByText("Étape 1 sur 2")).toBeVisible();
  await chooser.getByRole("button", { name: /^Congés annuels/ }).click();

  const request = page.locator("#request-panel");
  await expect(request.getByRole("heading", { name: "Nouveau congé" })).toBeVisible();
  const typePill = request.getByRole("button", { name: "Choisir le type d’absence" });
  await expect(typePill).toContainText("CA");
  await typePill.click();
  await expect(request.getByRole("menuitemradio", { name: /Compte épargne-temps \(CET\)/ })).toBeVisible();
  await expect(request.getByRole("menuitemradio", { name: /Arrêt maladie/ })).toBeVisible();
  await expect(request.getByRole("menuitemradio", { name: /Grève/ })).toBeVisible();
});

test("un CA choisi depuis une case se pose en journée entière, ou le matin ou l’après-midi aux heures choisies", async ({ page }) => {
  await prepareDemo(page);
  await page.locator(".month-card .day.work").first().click();
  await page.getByRole("dialog", { name: /\d{4}/ })
    .getByRole("button", { name: /^Congé/ })
    .click();
  const chooser = page.getByRole("dialog", { name: "Poser un congé" });
  await chooser.getByRole("button", { name: /^Congés annuels/ }).click();
  const request = page.locator("#request-panel");
  const durationBtn = request.getByRole("button", { name: "Durée du congé" });
  await expect(durationBtn).toContainText("Journée");
  const summary = await openRequestDetail(request);
  await expect(summary).toContainText("CA");
  // « Après-midi » vaut pour les dates touchées ensuite, aux heures saisies
  // dessous ; la date déjà choisie reste une journée : les deux se mélangent.
  await chooseRequestDuration(request, "Après-midi");
  await expect(durationBtn).toContainText("Après-midi");
  const hours = request.getByRole("group", { name: "Heures posées l’après-midi" });
  await hours.getByRole("combobox", { name: "Début — heures" }).selectOption("14");
  await hours.getByRole("combobox", { name: "Fin — heures" }).selectOption("17");
  await pickWorkDay(page, 1);
  await expect(summary).toContainText("CA");
  await expect(summary).toContainText("½");
  await chooseRequestDuration(request, "Journée");
  await expect(request.getByRole("group", { name: "Heures posées l’après-midi" })).toHaveCount(0);
  // Puis d'un toucher sous la ligne CA de « Que voulez-vous poser ? » : les
  // heures d'abord, la date touchée est déjà une demi-journée du matin, et
  // la durée se retrouve dans la fenêtre pour les dates suivantes.
  await request.getByRole("button", { name: "Fermer" }).click();
  await page.locator(".month-card .day.work").first().click();
  await page.getByRole("dialog", { name: /\d{4}/ }).getByRole("button", { name: /^Congé/ }).click();
  await chooser.getByRole("group", { name: "Durée du CA" }).getByRole("button", { name: "Matin" }).click();
  const chooserHours = chooser.getByRole("group", { name: "Heures du CA le matin" });
  await expect(chooserHours.getByRole("button", { name: "Choisir les dates" })).toBeDisabled();
  await chooserHours.getByRole("combobox", { name: "Début — heures" }).selectOption("9");
  await chooserHours.getByRole("combobox", { name: "Fin — heures" }).selectOption("13");
  await chooserHours.getByRole("button", { name: "Choisir les dates" }).click();
  await expect(durationBtn).toContainText("Matin");
  const summary2 = await openRequestDetail(request);
  await expect(summary2).toContainText("½");
  await chooseRequestDuration(request, "Journée");
  await pickWorkDay(page, 1);
  await expect(summary2).toContainText("CA");
  await expect(summary2.locator(".lrw-chip")).toHaveCount(2);
});

test("les RTT et le fractionnement se posent en journée entière", async ({ page }) => {
  await prepareDemo(page);
  await page.locator(".month-card .day.work").first().click();
  await page.getByRole("dialog", { name: /\d{4}/ })
    .getByRole("button", { name: /^Congé/ })
    .click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  const request = page.locator("#request-panel");
  const durationBtn = request.getByRole("button", { name: "Durée du congé" });
  await expect(durationBtn).toBeVisible();
  // Ni demi-journée de RTT, ni de fractionnement : la durée disparaît.
  const summary = await openRequestDetail(request);
  await chooseRequestType(request, /^RTT/);
  await expect(durationBtn).toHaveCount(0);
  await expect(summary).toContainText("RTT");
  await expect(summary).not.toContainText("½");
  await chooseRequestType(request, /^Fractionnement/);
  await expect(durationBtn).toHaveCount(0);
  await expect(summary).not.toContainText("½");
  // De retour aux congés annuels, la durée revient.
  await chooseRequestType(request, /^Congés annuels/);
  await expect(durationBtn).toBeVisible();
  // Deux RTT, puis un CA dans la même demande ; les dates déjà choisies
  // gardent leur type.
  await chooseRequestType(request, /^RTT/);
  await expect(durationBtn).toHaveCount(0);
  await pickWorkDay(page, 1);
  await chooseRequestType(request, /^Congés annuels/);
  await expect(durationBtn).toBeVisible();
  await pickWorkDay(page, 2);
  await expect(summary.locator(".lrw-chip")).toHaveCount(3);
  await expect(summary).toContainText("RTT");
  await expect(summary).toContainText("CA");
});

test("pendant une demande, le congé et sa durée restent en haut de l’écran, et on n’annule que d’une façon", async ({ page }) => {
  await prepareDemo(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels / }).click();
  const request = page.locator("#request-panel");
  await expect(request).toBeVisible();
  await expect(request.getByRole("button", { name: "Fermer" })).toHaveCount(1);
  // Toute la fenêtre condensée tient dans l'écran, les sélecteurs au-dessus du calendrier.
  const dropBar = request.locator(".lrw-drop-bar");
  await expect(dropBar).toBeInViewport();
  const [barBox, lastDay] = await Promise.all([dropBar.boundingBox(), request.locator(".day").last().boundingBox()]);
  expect(lastDay!.y).toBeGreaterThan(barBox!.y + barBox!.height);
  // Un type changé d'en haut vaut pour les cases touchées ensuite.
  await chooseRequestType(request, /^RTT/);
  await request.locator(".day.work").last().click();
  const detail = await openRequestDetail(request);
  await expect(detail).toContainText("RTT");
});

test("sans CA restant, une demi-journée de CA est bloquée ; en RTT, elle devient une journée entière", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await page.addInitScript(() => {
    const year = String(new Date().getFullYear());
    localStorage.setItem("planning:e2e-pay-profile", JSON.stringify({
      fullName: "",
      group: "2",
      signature: "",
      manualAdjustments: {
        [year]: {
          annualUsed: 29,
          rttUsed: 0,
          fractionUsed: 0,
          sundayLeaveJanJun: 0,
          sundayLeaveJulSep: 0,
          sundayLeaveOctNov: 0,
          sundayLeaveDec: 0,
        },
      },
    }));
  });
  await prepareDemo(page);
  await page.locator(".month-card .day.work").first().click();
  await page.getByRole("dialog", { name: /\d{4}/ })
    .getByRole("button", { name: /^Congé/ })
    .click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  const request = page.locator("#request-panel");
  await chooseRequestDuration(request, "Matin");
  // Plus de CA : la demi-journée de CA ne s'enregistre pas ; passée en RTT,
  // qui ne se pose pas en demi-journée, elle devient une journée entière.
  const save = request.locator(".lrw-cta");
  await expect(save).toBeDisabled();
  await chooseRequestType(request, /^RTT/);
  const detail = await openRequestDetail(request);
  await expect(detail).toContainText("RTT");
  await expect(detail).not.toContainText("½");
  await expect(save).toBeEnabled();
});

test("une récupération propose les cinq choix ensemble", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Ajouter des heures manuellement" }).click();
  const balanceDialog = page.getByRole("dialog", { name: "Ajouter des heures manuellement" });
  await balanceDialog.getByLabel("Heures").fill("20");
  await balanceDialog.getByRole("button", { name: "Ajouter au solde" }).click();
  await goToSection(page, "home");
  await page.locator(".month-card .day").first().click();
  await (await openDayLeaveChooser(page.getByRole("dialog", { name: /2026/ })))
    .getByRole("button", { name: /^Récupération/ })
    .click();
  const recoveryPanel = page.locator("#request-panel");
  await expect(page.getByRole("dialog", { name: "Choisissez les horaires" })).toHaveCount(0);
  const modeBtn = recoveryPanel.getByRole("button", { name: "Mode de récupération" });
  await modeBtn.click();
  await expect(recoveryPanel.getByRole("menu", { name: "Modes de récupération" }).getByRole("menuitemradio")).toHaveCount(5);
  await recoveryPanel.getByRole("menuitemradio", { name: "Journée entière" }).click();
  const durationDialog = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await setClockTime(durationDialog, "Heure de début", "09:00");
  await setClockTime(durationDialog, "Heure de fin", "17:00");
  await durationDialog.getByRole("button", { name: "Valider les horaires" }).click();
  await modeBtn.click();
  await expect(recoveryPanel.getByRole("menuitemradio", { name: /Récup\. jour férié/ })).toBeVisible();
  await expect(recoveryPanel.getByRole("menuitemradio", { name: /Récup\. formation/ })).toBeVisible();
  await recoveryPanel.getByRole("menuitemradio", { name: /En heures/ }).click();
  const timeDialog = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await setClockTime(timeDialog, "Heure de début", "10:00");
  await setClockTime(timeDialog, "Heure de fin", "12:30");
  await timeDialog.getByRole("button", { name: "Valider les horaires" }).click();
  await expect(recoveryPanel.locator(".lrw-cta")).toContainText("2 h 30");
  await saveRequestPlanningOnly(recoveryPanel);

  // 10 h – 12 h 30 : la case se coupe en deux, la moitié du matin (à gauche)
  // en corail avec « 2h30 ».
  const recoveryDay = page.locator(".month-card .day.hourly-recovery-day").last();
  await expect(recoveryDay).toHaveClass(/half-morning half-hours/);
  expect(await recoveryDay.evaluate((node) => getComputedStyle(node, "::after").backgroundColor)).toBe("rgb(243, 179, 166)");
  await expect(recoveryDay.locator(".hourly-half-label")).toHaveText("2h30");
  await expect(recoveryDay.getByText("REC", { exact: true })).toHaveCount(0);
  await expect(recoveryDay).not.toContainText("Récup.");
});

test("une récupération lancée depuis une case suit aussi le calendrier", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await page.locator(".month-card .day").first().click();
  await (await openDayLeaveChooser(page.getByRole("dialog", { name: /2026/ })))
    .getByRole("button", { name: /^Récupération/ })
    .click();
  const recoveryPanel = page.locator("#request-panel");
  await expect(page.getByRole("dialog", { name: "Choisissez les horaires" })).toHaveCount(0);
  await chooseRequestDuration(recoveryPanel, "Journée entière");
  let durationDialog = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await setClockTime(durationDialog, "Heure de début", "09:00");
  await setClockTime(durationDialog, "Heure de fin", "17:00");
  await durationDialog.getByRole("button", { name: "Valider les horaires" }).click();
  await expect(recoveryPanel.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  await expect(recoveryPanel.locator(".lrw-alert")).toContainText("Vous n’avez plus d’heures de récupération disponibles.");
  await chooseRequestDuration(recoveryPanel, /Récup\. formation/);
  durationDialog = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await setClockTime(durationDialog, "Heure de début", "10:00");
  await setClockTime(durationDialog, "Heure de fin", "16:00");
  await durationDialog.getByRole("button", { name: "Valider les horaires" }).click();
  await expect(recoveryPanel.locator(".lrw-cta")).toContainText("6 h");
  await expect(recoveryPanel.locator(".lrw-alert")).toContainText("Vous n’avez plus d’heures de récupération disponibles.");
  await chooseRequestDuration(recoveryPanel, "Demi-journée");
  durationDialog = page.getByRole("dialog", { name: "Choisissez les horaires" });
  await setClockTime(durationDialog, "Heure de début", "09:00");
  await setClockTime(durationDialog, "Heure de fin", "13:00");
  await durationDialog.getByRole("button", { name: "Valider les horaires" }).click();
  await expect(recoveryPanel.locator(".lrw-cta")).toContainText("4 h");
  await expect(recoveryPanel.locator(".lrw-cta")).toBeDisabled();
  await expect(recoveryPanel.getByRole("button", { name: "Fermer" })).toBeEnabled();
});

test("les congés mensuels affichent les repères CA RTT et FRA", async ({ page }) => {
  await prepareDemo(page);
  const cases = page.locator(".month-card .day.work");
  const choices = [
    { type: "Congés annuels", marker: "CA" },
    { type: "RTT", marker: "RTT" },
    { type: "Jour de fractionnement", marker: "FRA" },
  ];

  for (let index = 0; index < choices.length; index += 1) {
    const day = cases.nth(index);
    await page.locator(".planning-leave-panel .planning-leave-action").click();
    const chooser = page.getByRole("dialog", { name: "Poser un congé" });
    await chooser.getByRole("button", {
      name: index === 0 ? /^Congés annuels / : index === 1 ? /^RTT/ : /^Fractionnement/,
    }).click();
    const request = page.locator("#request-panel");
    await pickWorkDay(page, index);
    await saveRequestPlanningOnly(request);
    await expect(day.getByText(choices[index].marker, { exact: true })).toBeVisible();
  }
});

test("une demande mixte accepte 3 CA, 2 RTT et 3 CET", async ({ page }) => {
  // Treize clics à la suite : seul, le parcours dure 5 à 13 s, mais sous la
  // charge d'une suite complète sur WebKit chaque clic prend 2 à 4 s et le
  // chargement de la page 17 s, ce qui dépassait parfois les 60 s communes.
  test.setTimeout(120_000);
  await prepareDemo(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Congés annuels / })
    .click();
  const request = page.locator("#request-panel");
  for (let index = 0; index < 3; index += 1) await pickWorkDay(page, index);
  await chooseRequestType(request, /^RTT/);
  for (let index = 3; index < 5; index += 1) await pickWorkDay(page, index);
  await chooseRequestType(request, /Compte épargne-temps \(CET\)/);
  for (let index = 5; index < 8; index += 1) await pickWorkDay(page, index);
  await expect(request.locator(".lrw-detail-toggle")).toContainText("8 dates choisies");
  const summary = await openRequestDetail(request);
  await expect(summary.locator(".lrw-chip")).toHaveCount(8);
  await expect(summary).toContainText("CA");
  await expect(summary).toContainText("RTT");
  await expect(summary).toContainText("CET");
});

test("une demande plus longue que le solde restant ne peut pas être validée", async ({ page }) => {
  // Avant 2027, le fractionnement vaut deux jours : trois jours le dépassent.
  await page.clock.setFixedTime(new Date("2026-10-05T12:00:00"));
  await prepareDemo(page);
  const workDays = page.locator(".month-card .day.work");
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Fractionnement/ })
    .click();
  const request = page.locator("#request-panel");
  for (let index = 0; index < 3; index += 1) await pickWorkDay(page, index);
  await expect(request.locator(".lrw-alert"))
    .toContainText(/Il ne vous reste|Vous n’avez plus de jours de fractionnement/);
  await expect(request.locator(".lrw-cta")).toBeDisabled();
});

test("nettoyage et gestion d’un congé utilisent des actions directes", async ({ page }) => {
  await prepareDemo(page, true);

  await page.locator(".calendar-bulk-delete-button:visible, .calendar-bulk-delete-mobile:visible").click();
  const cleanup = page.locator(".calendar-delete-panel");
  await expect(cleanup).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) > 720) {
    await expect(cleanup).toBeFocused();
    const cleanupBox = await cleanup.boundingBox();
    expect(cleanupBox).not.toBeNull();
    expect(cleanupBox!.y).toBeGreaterThanOrEqual(0);
    expect(cleanupBox!.y).toBeLessThan(page.viewportSize()!.height);
  }
  const deleteAbsences = cleanup.getByRole("button", { name: "Effacer les absences" });
  const deleteNotes = cleanup.getByRole("button", { name: "Effacer les notes" });
  await expect(deleteAbsences).toBeVisible();
  await expect(deleteNotes).toBeVisible();
  // Deux gestes de danger, un seul dessin : contour et texte rouges (orange
  // et gris jusqu'au 12 novembre 2026).
  for (const button of [deleteAbsences, deleteNotes]) {
    await expect(button).toHaveCSS("color", "rgb(169, 36, 58)");
    await expect(button).toHaveCSS("border-top-color", "rgb(169, 36, 58)");
  }
  expect(await deleteAbsences.evaluate((node) => getComputedStyle(node).backgroundColor))
    .toBe(await deleteNotes.evaluate((node) => getComputedStyle(node).backgroundColor));
  await cleanup.getByRole("button", { name: "Annuler" }).click();

  await page.locator('.month-card .day[aria-current="date"]').click();
  const dayDialog = page.getByRole("dialog", { name: /.+/ });
  await expect(dayDialog.getByText("Déjà posé ce jour")).toBeVisible();
  await expect(dayDialog.getByRole("button", { name: "Modifier" })).toBeVisible();
  await expect(dayDialog.getByRole("button", { name: "Annuler le congé" })).toBeVisible();
  await expect(dayDialog.getByText("Repasser en souhaité")).toHaveCount(0);
  await dayDialog.getByRole("button", { name: "Annuler le congé" }).click();
  await page.getByRole("alertdialog", { name: "Annuler cette période ?" })
    .getByRole("button", { name: "Annuler la période" })
    .click();
  const undo = page.locator(".undo-toast");
  await expect(undo).toContainText("L’absence a été supprimée");
  // Le toast reste au-dessus de la barre d'onglets sans la recouvrir.
  const [undoBox, dockBox] = await Promise.all([
    undo.boundingBox(),
    page.locator(".section-dock").boundingBox(),
  ]);
  expect(undoBox!.y + undoBox!.height).toBeLessThanOrEqual(dockBox!.y);
  await undo.getByRole("button", { name: "Annuler", exact: true }).click();
  await page.locator('.month-card .day[aria-current="date"]').click();
  await expect(page.getByRole("dialog", { name: /.+/ }).getByText("Déjà posé ce jour")).toBeVisible();
});

test("les parcours congé, récupération et maladie s’ouvrent correctement", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);

  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Congés annuels / })
    .click();
  const request = page.locator("#request-panel");
  await expect(request.getByRole("heading", { name: "Nouveau congé" })).toBeVisible();
  await pickWorkDay(page, 0);
  await expect(request.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  await request.getByRole("button", { name: "Fermer" }).click();

  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Récupération/ })
    .click();
  await request.getByRole("button", { name: "Mode de récupération" }).click();
  await expect(request.getByRole("menu", { name: "Modes de récupération" }).getByRole("menuitemradio")).toHaveCount(5);
  await expect(request.getByRole("menuitemradio", { name: /formation/i })).toBeVisible();
  await request.getByRole("button", { name: "Fermer" }).click();

  await page.locator(".planning-leave-panel .planning-leave-action").click();
  const sickChooser = page.getByRole("dialog", { name: "Poser un congé" });
  await sickChooser.getByRole("button", { name: /^Maladie/ }).click();
  await expect(request.getByRole("heading", { name: "Arrêt maladie" })).toBeVisible();
  await request.getByRole("button", { name: "Fermer" }).click();
});

test("les dates choisies sont préremplies dans le formulaire de congé", async ({ page }) => {
  await prepareDemo(page);

  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" })
    .getByRole("button", { name: /^Congés annuels / })
    .click();

  const request = page.locator("#request-panel");
  await pickWorkDay(page);
  await expect(request.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  await Promise.all([
    page.waitForURL(/\/formulaire\/index\.html\?planning=1/),
    saveRequestWithForm(request),
  ]);

  const handoff = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("planning:form-handoff-v1") || "null"),
  );
  expect(handoff?.periods?.[0]).toMatchObject({ type: "annual" });
  expect(handoff?.periods?.[0]?.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByLabel("Congés annuels — ligne 1 — du")).not.toHaveValue("");
  await expect(page.getByLabel("Congés annuels — ligne 1 — au")).not.toHaveValue("");
  await expect(page.locator("#msg")).toContainText("dates choisies");
});

test("la signature enregistrée sur téléphone est synchronisée avec le profil", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "La conservation volontaire est proposée sur téléphone");
  let savedProfile: Record<string, unknown> | null = null;
  await page.route("**/api/calendar", async (route) => {
    const request = route.request();
    if (request.method() === "POST") savedProfile = request.postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
  });
  await page.addInitScript(() => {
    localStorage.setItem("planning:form-handoff-v1", JSON.stringify({
      version: 1,
      requestId: "e2e-signature-sync",
      requestKind: "leave",
      group: 2,
      createdAt: new Date().toISOString(),
      profile: { fullName: "Agnès Martin", group: "2", signature: "" },
      periods: [{ from: "2026-08-26", to: "2026-08-26", type: "annual" }],
      timed: [],
    }));
    localStorage.removeItem("planning:e2e-demo-enabled");
  });
  await page.goto("/formulaire/index.html?planning=1");
  await page.locator("#sig").click();
  const signatureCanvas = page.locator("#sigBig");
  const signatureBox = await signatureCanvas.boundingBox();
  expect(signatureBox).not.toBeNull();
  await page.mouse.move(signatureBox!.x + 30, signatureBox!.y + 40);
  await page.mouse.down();
  await page.mouse.move(signatureBox!.x + 150, signatureBox!.y + 85, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("dialog", { name: "Signature" }).getByRole("button", { name: "Valider", exact: true }).click();
  const savePrompt = page.getByRole("alertdialog", { name: "Conserver cette signature ?" });
  await expect(savePrompt).toContainText("synchronisée avec votre compte Planning Solo");
  await savePrompt.getByRole("button", { name: "Oui, enregistrer" }).click();
  await expect.poll(() => savedProfile).toMatchObject({
    action: "save-form-profile",
    fullName: "Agnès Martin",
    group: "2",
  });
  expect(String(savedProfile?.signature || "")).toMatch(/^data:image\/png;base64,/);
  await expect(page.locator("#msg")).toContainText("synchronisée avec votre compte");
});

test("les détails des soldes séparent les congés pris et à venir", async ({ page }) => {
  // Date fixe : le 1er du mois tombait sur un cas limite des données de test.
  await page.clock.setFixedTime(new Date("2026-09-28T12:00:00"));
  await page.addInitScript(() => {
    localStorage.setItem(
      "planning:demo-completed-request-v1",
      JSON.stringify({
        requestId: "e2e-one-balance-month",
        requestKind: "leave",
        group: 2,
        periods: [
          { from: "2026-07-01", to: "2026-07-01", type: "annual" },
          { from: "2026-10-01", to: "2026-10-01", type: "annual" },
        ],
        timed: [],
      }),
    );
  });
  await prepareDemo(page);
  await goToSection(page, "leave");
  await expect(page.getByRole("heading", { name: "Mes soldes de congés" })).toBeVisible();
  await expect(page.locator(".manual-adjustments-trigger")).toContainText(
    "Ajouter un historique sans renseigner chaque date",
  );
  // Les archives restent sous le menu des trois tuiles.
  const [mecenatBox, archiveBox] = await Promise.all([
    page.locator(".leave-tool-tile").filter({ hasText: "Mécénats" }).boundingBox(),
    page.locator(".leave-request-archive").boundingBox(),
  ]);
  expect(mecenatBox).not.toBeNull();
  expect(archiveBox).not.toBeNull();
  expect(archiveBox!.y).toBeGreaterThan(mecenatBox!.y);
  const archive = page.locator(".leave-request-archive");
  await expect(archive.getByRole("button", { name: /Demandes archivées/ })).toContainText("0 PDF");
  expect(archiveBox!.height).toBeLessThan(80);
  await expect(archive).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(archive).toHaveCSS("background-image", "none");
  await expect(archive).toHaveCSS("border-color", await cardBorderColor(page));
  await expect(archive.locator(".request-archive-icon")).toHaveCSS("color", "rgb(111, 100, 85)");
  await expect(archive.locator(".request-archive-copy strong")).toHaveText("Demandes archivées");
  await page.locator(".leave-balance-grid > button.annual").click();

  const periods = page.locator(".balance-detail-months > details");
  await expect(periods).toHaveCount(2);
  await expect(periods.nth(0)).toContainText("Congés déjà pris");
  await expect(periods.nth(1)).toContainText("Congés à venir");
  await expect(periods.locator("[open]")).toHaveCount(0);
  await periods.first().locator("summary").click();
  await expect(periods.first()).toHaveAttribute("open", "");
  await expect(periods.first().locator(".balance-detail-taken")).toContainText("Déjà pris · voir et gérer cette absence");
  await expect(periods.first().locator(".balance-detail-taken .balance-detail-open")).toHaveCSS("background-image", /linear-gradient/);
  await periods.nth(1).locator("summary").click();
  await expect(periods.nth(1).locator(".balance-detail-upcoming")).toContainText("À venir · voir et gérer cette absence");
  await expect(periods.nth(1).locator(".balance-detail-upcoming .balance-detail-open")).toHaveCSS("background-image", /linear-gradient/);
});

test("Ma paie couvre août, septembre et octobre avec un calcul détaillé", async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await page.clock.setFixedTime(new Date("2026-08-30T12:00:00+02:00"));
  await prepareCompletePayDemo(page);
  await goToSection(page, "pay");

  const payDashboard = page.locator(".pay-dashboard");
  const monthHeading = payDashboard.locator(".pay-bulletin-month h2");
  const nextMonth = payDashboard.locator(".pay-bulletin-month").getByRole("button", { name: "Mois suivant" });
  await expect(monthHeading).toHaveText("Août 2026");
  // Août n'a que le forfait des dimanches, compté avec les primes.
  await expect(payDashboard.getByText("Forfait dimanches", { exact: true })).toBeVisible();
  await payDashboard.getByRole("button", { name: "Profil et réglages" }).click();
  await expect(payDashboard.getByText("Profil utilisé pour les calculs", { exact: true })).toBeVisible();

  // Le profil et ses éléments de paie, dépliés d'un seul geste.
  await expect(payDashboard.getByText("Mon profil de paie", { exact: true })).toBeVisible();
  await expect(payDashboard.getByRole("heading", { name: "Éléments de paie" })).toBeVisible();

  await nextMonth.click();
  await expect(monthHeading).toHaveText("Septembre 2026");
  await expect(payDashboard.getByText(/Jours fériés \(1\)/)).toBeVisible();

  await nextMonth.click();
  await expect(monthHeading).toHaveText("Octobre 2026");
  await expect(payDashboard.getByText("Dimanches (8)", { exact: true })).toBeVisible();
  await expect(payDashboard.getByText(/dont 1 reporté/)).toBeVisible();

  await payDashboard.getByRole("button", { name: /^Détail du calcul/ }).click();
  // Sous la cascade, plus de tableaux doublons : la composition du brut est
  // le calcul de sa première étape.
  await expect(page.getByRole("heading", { name: "Composition du brut" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Retenues et passage au net" })).toHaveCount(0);
  await page.locator(".pay-calculation-totals .pay-total-group > ol > li").first().getByRole("button").click();
  const grossCalculation = page.locator(".pay-calculation-totals .pay-total-explain");
  await expect(grossCalculation).toContainText("Traitement de base");
  await expect(grossCalculation).toContainText("Indemnité de résidence");
  await expect(grossCalculation).toContainText("IFSE");
  await expect(page.locator(".pay-calculation-totals li.net")).toContainText("Net estimé");
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await expect(monthHeading).toHaveText("Octobre 2026");

  await payDashboard.getByRole("button", { name: /^Primes et jours fériés/ }).click();
  await expect(page.locator(".allowance-note").filter({ hasText: /dimanches? effectués? sur/ })).toBeVisible();
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await expect(monthHeading).toHaveText("Octobre 2026");

  if (testInfo.project.name === "mobile") {
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(payDashboard).toBeVisible();
    const [narrowPrevious, narrowTitle, narrowNext, narrowMonthCard] = await Promise.all([
      payDashboard.locator(".pay-bulletin-month").getByRole("button", { name: "Mois précédent" }).boundingBox(),
      payDashboard.locator(".pay-bulletin-month h2").boundingBox(),
      payDashboard.locator(".pay-bulletin-month").getByRole("button", { name: "Mois suivant" }).boundingBox(),
      payDashboard.locator(".pay-bulletin-month").boundingBox(),
    ]);
    expect(narrowPrevious!.x + narrowPrevious!.width).toBeLessThan(narrowTitle!.x);
    expect(narrowNext!.x).toBeGreaterThan(narrowTitle!.x + narrowTitle!.width);
    expect(narrowMonthCard!.height).toBeLessThanOrEqual(120);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const overflowingElements = await page.locator("body *").evaluateAll((elements) =>
      elements
        .map((element) => ({
          tag: element.tagName,
          className: element.getAttribute("class") || "",
          right: Math.round(element.getBoundingClientRect().right),
        }))
        .filter((element) => element.right > document.documentElement.clientWidth + 1)
        .slice(0, 8),
    );
    expect(overflow, JSON.stringify(overflowingElements)).toBeLessThanOrEqual(1);
  }
  expect(consoleErrors).toEqual([]);
});

test("l’année en un coup d’œil résume les douze paies et ouvre le détail d’un mois", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-10-24T12:00:00"));
  await prepareDemo(page);
  await goToSection(page, "pay");
  await page.getByRole("button", { name: /^L’année en un coup d’œil/ }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("L’année en un coup d’œil");
  const year = page.getByRole("region", { name: "L’année 2026" });
  await expect(year.locator(".pay-year-totals li")).toHaveCount(4);
  await expect(year.locator(".pay-year-totals li.net")).toContainText("Net perçu");
  await expect(year.locator(".pay-year-bar")).toHaveCount(12);
  await expect(year.locator(".pay-year-table tbody tr")).toHaveCount(12);
  // Les mois à venir sont des estimations, plus claires.
  await expect(year.locator(".pay-year-table tbody tr.future")).toHaveCount(2);
  // Un mois s'ouvre sur son détail du calcul.
  await year.getByRole("button", { name: "Septembre 2026 : voir le détail du calcul" }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Détail du calcul");
  await expect(page.locator(".pay-detail-sticky-header small")).toHaveText("septembre 2026");
  await expect(page.locator(".pay-calculation-totals li.net")).toContainText("Net estimé");
});

test("le mois de paie reste indépendant du planning", async ({ page }) => {
  // Date fixe : le 1er du mois tombait sur un cas limite des données de test.
  await page.clock.setFixedTime(new Date("2026-09-28T12:00:00"));
  await prepareCompletePayDemo(page);
  const planningMonth = page.locator(".month-card-title");
  const initialPlanningMonth = (await planningMonth.textContent())?.trim();
  // Un dimanche reporté se règle seul : plus d'alerte datée pour y mener. On
  // choisit donc le mois à la main, et c'est son indépendance qui est en jeu.
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-month").getByRole("button", { name: "Mois suivant" }).click();
  await expect(page.locator(".pay-bulletin-month h2")).toHaveText("Octobre 2026");

  await goToSection(page, "home");
  await expect(planningMonth).toHaveText(initialPlanningMonth || "");

  const calendar = page.locator(".month-card");
  const touch = (clientX: number) => ({ identifier: 1, clientX, clientY: 420, pageX: clientX, pageY: 420, screenX: clientX, screenY: 420 });
  await calendar.dispatchEvent("touchstart", { touches: [touch(340)], changedTouches: [touch(340)] });
  await calendar.dispatchEvent("touchend", { touches: [], changedTouches: [touch(40)] });
  await expect(planningMonth).not.toHaveText(initialPlanningMonth || "");

  await goToSection(page, "pay");
  await expect(page.locator(".pay-bulletin-month h2")).toHaveText("Octobre 2026");
});

test("le profil de paie d’une nouvelle année peut être confirmé sans modifier un montant", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-08-30T12:00:00+02:00"));
  await prepareCompletePayDemo(page);
  await goToSection(page, "pay");

  const dashboard = page.locator(".pay-dashboard");
  const nextMonth = dashboard.getByRole("button", { name: "Mois suivant" });
  for (let month = 0; month < 5; month += 1) await nextMonth.click();
  await expect(dashboard.locator(".pay-bulletin-month h2")).toHaveText("Janvier 2027");
  await dashboard.getByRole("button", { name: "Profil et réglages" }).click();
  const confirm = dashboard.getByRole("button", { name: "Utiliser ces valeurs pour 2027" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCSS("border-top-width", "1px");
  await confirm.click();
  await expect(dashboard.locator(".pay-year-notice")).toHaveCount(0);
});

test("Z Fold ouvert : le tableau de bord de paie garde sa grille sans débordement", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "z-fold", "Ce contrôle cible le Fold déplié");
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await prepareCompletePayDemo(page);
  await goToSection(page, "pay");
  const dashboard = page.locator(".pay-dashboard");
  await expect(dashboard).toBeVisible();
  // À 900 px, le net et les lignes de la paie passent côte à côte.
  const columns = await dashboard.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length);
  expect(columns).toBe(2);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(consoleErrors).toEqual([]);
});

test("le tableau de bord de paie ouvre ses deux pages détaillées", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");

  // Sur grand écran, la paie du mois, « Vérifier le bulletin » et les
  // raccourcis forment la colonne de gauche, les lignes de la paie celle de
  // droite : plus de grand vide sous la paie du mois. Sur téléphone, l'ordre
  // reste la paie, ses lignes, le bouton puis les raccourcis.
  const [hero, lines, actions, more] = await Promise.all(
    [".pay-bulletin-hero", ".pay-bulletin-lines", ".pay-bulletin-actions", ".pay-bulletin-more"].map((selector) => page.locator(selector).boundingBox()),
  );
  const bottom = (box: typeof hero) => box!.y + box!.height;
  if ((page.viewportSize()?.width ?? 0) >= 900) {
    for (const box of [actions, more]) expect(Math.abs(box!.x - hero!.x)).toBeLessThanOrEqual(1);
    expect(lines!.x).toBeGreaterThan(hero!.x + hero!.width);
    expect(Math.abs(lines!.y - hero!.y)).toBeLessThanOrEqual(1);
    expect(actions!.y).toBeGreaterThan(bottom(hero));
    expect(actions!.y - bottom(hero)).toBeLessThanOrEqual(12);
    expect(more!.y).toBeGreaterThan(bottom(actions));
    expect(more!.y - bottom(actions)).toBeLessThanOrEqual(12);
  } else {
    expect(lines!.y).toBeGreaterThan(bottom(hero));
    expect(actions!.y).toBeGreaterThan(bottom(lines));
    expect(more!.y).toBeGreaterThan(bottom(actions));
  }

  await page.getByRole("button", { name: /^Primes et jours fériés/ }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Primes et jours fériés");
  await expect(page.locator(".allowance-summary-alert")).toHaveCSS("border-top-width", "1px");
  // Primes pour le mois : le mois au centre, une flèche de chaque côté,
  // une pastille par prime ; un appui sur une pastille en montre le détail.
  const card = page.locator(".variable-pay-card");
  const previous = card.getByRole("button", { name: "Mois précédent", exact: true });
  const next = card.getByRole("button", { name: "Mois suivant", exact: true });
  const month = card.locator("#variable-pay-title");
  const [cardBox, previousBox, nextBox, monthBox] = await Promise.all([
    card.boundingBox(),
    previous.boundingBox(),
    next.boundingBox(),
    month.boundingBox(),
  ]);
  expect(previousBox!.x + previousBox!.width).toBeLessThanOrEqual(monthBox!.x);
  expect(nextBox!.x).toBeGreaterThanOrEqual(monthBox!.x + monthBox!.width);
  expect(previousBox!.x - cardBox!.x).toBeLessThan(36);
  expect(cardBox!.x + cardBox!.width - (nextBox!.x + nextBox!.width)).toBeLessThan(36);
  // Les flèches sont centrées sur le bloc « Paie de » + mois : à peine plus
  // bas que le mois seul.
  expect(Math.abs(
    previousBox!.y + previousBox!.height / 2 - (monthBox!.y + monthBox!.height / 2),
  )).toBeLessThan(14);
  const pill = card.locator(".variable-pay-pill").first();
  await pill.click();
  await expect(pill).toHaveAttribute("aria-pressed", "true");
  await expect(card.locator(".variable-pay-pill-detail")).toBeVisible();
  await expect(card.getByText("Total brut variable")).toBeVisible();
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await page.getByRole("button", { name: /^Détail du calcul/ }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Détail du calcul");
  // Un seul titre (le bandeau) ; dessous, le mois entre ses deux flèches.
  await expect(page.getByText("Détail de la paie du mois affiché", { exact: true })).toHaveCount(0);
  await expect(page.locator(".pay-detail-screen .pay-bulletin-month-nav").getByRole("button", { name: "Mois suivant" })).toBeVisible();
  // Du brut au net, en trois groupes : ce que vous gagnez, ce qui est
  // retenu, ce qui vous reste ; le net ferme la cascade.
  const calculationTotals = page.locator(".pay-calculation-totals .pay-total-group > ol > li");
  await expect(calculationTotals).toHaveCount(6);
  await expect(calculationTotals.locator(".pay-total-label")).toContainText(["Brut du mois", "Dont primes du mois", "Cotisations sociales", "Impôt sur le revenu", "Net avant impôt", "Net estimé"]);
  await expect(page.locator(".pay-total-group-head")).toHaveText(["Ce que vous gagnez", "Ce qui est retenu", "Ce qui vous reste"]);
  await expect(calculationTotals.nth(2)).toHaveClass(/minus/);
  await expect(calculationTotals.last()).toHaveClass(/net/);
  // Une simple estimation avec le profil de l'année n'est plus annoncée.
  await expect(page.getByText("Valeurs enregistrées pour cette année")).toHaveCount(0);
  // Chaque case se touche pour afficher son calcul, ligne à ligne.
  await expect(page.getByRole("heading", { name: "Du brut au net" })).toBeVisible();
  const netCard = calculationTotals.last().getByRole("button");
  await netCard.click();
  await expect(netCard).toHaveAttribute("aria-expanded", "true");
  const explanation = page.locator("#pay-total-explain");
  await expect(explanation).toContainText("Comment est calculé le net estimé");
  await expect(explanation).toContainText("Net avant impôt");
  await netCard.click();
  await expect(explanation).toHaveCount(0);
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await expect(page.locator(".pay-bulletin-month h2")).toHaveText(new RegExp(`^[a-zûéèàôîç]+ ${new Date().getFullYear()}$`, "i"));
});

test("la recherche des groupes distingue le chargement, une panne et un résultat", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 1000 });
  let respond: (() => void) | undefined;
  let failed = true;
  await page.route("**/api/colleague-groups", async (route) => {
    if (failed) {
      await new Promise<void>((resolve) => { respond = resolve; });
      await route.fulfill({ status: 503, json: { error: "Indisponible" } });
    } else {
      await route.fulfill({ json: { groups: [{ number: 2, members: ["Alice Test", "Brune Test", "Camille Test", "Diane Test", "Élodie Test", "Flora Test"] }] } });
    }
  });
  await prepareDemo(page);
  await page.evaluate(async () => {
    const reactPath = "/node_modules/.vite/deps/react.js";
    const domPath = "/node_modules/.vite/deps/react-dom_client.js";
    const componentPath = "/src/ColleagueGroupsDirectory.tsx";
    const [React, dom, component] = await Promise.all([import(reactPath), import(domPath), import(componentPath)]);
    const host = document.createElement("div");
    document.getElementById("root")!.style.display = "none";
    // Assez large pour deux colonnes de noms (260 px chacune au minimum),
    // y compris quand les styles de la page Collègues sont déjà chargés.
    host.style.cssText = "max-width:880px;margin:20px auto;padding:16px";
    document.body.append(host);
    (dom.default || dom).createRoot(host).render((React.default || React).createElement(component.ColleagueGroupsDirectory));
  });
  const directory = page.locator(".colleague-groups-directory");
  await directory.locator(":scope > summary").click();
  await directory.getByRole("searchbox").fill("Camille");
  await expect(directory.locator(".colleague-groups-results")).toHaveText("Chargement des noms…");
  await expect.poll(() => Boolean(respond)).toBe(true);
  respond!();
  await expect(directory.getByRole("button", { name: "Réessayer" })).toBeVisible();
  failed = false;
  await directory.getByRole("button", { name: "Réessayer" }).click();
  await expect(directory.locator(".colleague-groups-results")).toContainText("Camille Test");
  await expect(directory.locator(".colleague-groups-results")).toContainText("Groupe 2");
  await directory.getByRole("searchbox").fill("");
  const group = directory.locator(".colleague-group-card");
  await group.locator(":scope > summary").click();
  await expect(group.locator("ol")).toHaveCSS("column-count", "2");
  const positions = await group.locator("li").evaluateAll((items) => items.map((item) => {
    const box = item.getBoundingClientRect();
    return { x: Math.round(box.x), y: Math.round(box.y) };
  }));
  expect(positions[1].x).toBe(positions[0].x);
  expect(positions[1].y).toBeGreaterThan(positions[0].y);
  expect(positions[3].x).toBeGreaterThan(positions[0].x);
  expect(await directory.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test("les détails des 3 groupes s’ouvrent dans une fenêtre, à droite de Jour / Semaine, jusque sur Z Fold ouvert", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "colleagues");
  const mode = page.locator(".colleague-board-mode");
  // « Liste des 3 groupes » tient en pilule sur une seule ligne à droite de Jour / Semaine.
  const label = "Liste des 3 groupes";
  const open = page.getByRole("button", { name: label, exact: true });
  await expect(open).toBeVisible();
  const labelBox = await open.locator(".colleague-groups-open-label").boundingBox();
  expect(labelBox!.height).toBeLessThanOrEqual(22);
  const [modeBox, openBox, boardBox] = await Promise.all([
    mode.boundingBox(),
    open.boundingBox(),
    page.locator(".colleague-day-board").boundingBox(),
  ]);
  // Sur la même ligne que Jour / Semaine (centrés l'un sur l'autre), calé à
  // droite du tableau : un encadré « Groupes » au-dessus des pastilles 1, 2, 3.
  expect(Math.abs(modeBox!.y + modeBox!.height / 2 - (openBox!.y + openBox!.height / 2))).toBeLessThanOrEqual(2);
  await expect(open).toHaveText(new RegExp(`^${label}\\s*1\\s*2\\s*3$`), { useInnerText: true });
  expect(openBox!.x).toBeGreaterThan(modeBox!.x + modeBox!.width);
  expect(boardBox!.x + boardBox!.width - (openBox!.x + openBox!.width)).toBeLessThanOrEqual(24);
  // L'ancien volet dépliable n'est plus en bas de page.
  await expect(page.locator(".colleague-groups-directory")).toHaveCount(0);

  await open.click();
  const dialog = page.getByRole("dialog", { name: "Liste des 3 groupes" });
  await expect(dialog).toBeVisible();
  // Les trois groupes s'ouvrent repliés ; on en déplie un.
  const groups = dialog.locator(".colleague-group-card");
  await expect(groups).toHaveCount(3);
  await expect(dialog.locator(".colleague-group-card[open]")).toHaveCount(0);
  await groups.nth(1).locator(":scope > summary").click();
  await expect(groups.nth(1)).toContainText("Agnès");
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  // Fermer rend la main au bouton ; Échap aussi.
  await dialog.getByRole("button", { name: "Fermer" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await open.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("les titres repas se choisissent mois par mois, depuis Ma paie ou la liste des raccourcis", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  const shortcut = page.locator(".pay-bulletin-shortcut", { hasText: "Titres repas" });
  // Sans rien de renseigné : 20 par mois, rien en décembre.
  await expect(shortcut).toContainText("20 par mois par défaut, rien en décembre");
  await shortcut.click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Titres repas");
  const screen = page.getByRole("region", { name: "Mes titres repas" });
  const month = (name: string) => screen.getByRole("textbox", { name: `Titres repas en ${name}` });
  await expect(screen).toContainText("Par défaut : 20 par mois, rien en décembre");
  // Changer son nombre de titres passe par un mail : l'adresse s'ouvre d'un geste.
  await expect(screen.getByRole("link", { name: "bimpli@centrepompidou.fr" })).toHaveAttribute("href", "mailto:bimpli@centrepompidou.fr");
  // Les deux modèles en cartes : un modèle choisi se lit sur sa carte, sans
  // les douze cases, qui n'apparaissent qu'avec « Sur mesure ».
  await expect(screen.getByRole("radio", { name: "20 par mois, rien en décembre" })).toHaveAttribute("aria-checked", "true");
  await expect(screen.getByRole("radio", { name: "18 par mois, 20 en novembre et décembre" })).toHaveAttribute("aria-checked", "false");
  await expect(screen.getByRole("textbox", { name: /^Titres repas en / })).toHaveCount(0);
  // La valeur du titre d'abord : sans elle, l'écran le dit au lieu de ne rien faire.
  const save = screen.getByRole("button", { name: "Enregistrer" });
  await save.click();
  await expect(screen.getByRole("alert")).toContainText("Choisissez la valeur de votre titre");
  await expect(screen.getByRole("status")).toHaveCount(0);
  await screen.getByRole("radio", { name: /^9,90/ }).click();
  await expect(screen.getByRole("alert")).toHaveCount(0);
  await expect(screen).toContainText("Votre part sur l’année");
  // Un modèle tout prêt : 18 de janvier à octobre, 20 en novembre et décembre.
  await screen.getByRole("radio", { name: /^18 par mois/ }).click();
  await expect(screen.getByRole("radio", { name: /^18 par mois/ })).toHaveAttribute("aria-checked", "true");
  // « Sur mesure » garde son titre sur une ligne, à côté de sa courbe ou
  // dessous sur carte étroite, et sa courbe se lit (42 px de haut).
  const customCard = screen.locator(".meal-vouchers-custom");
  const titleBox = await customCard.locator(".meal-vouchers-custom-title strong").boundingBox();
  const iconBox = await customCard.locator(".meal-vouchers-custom-title strong b").boundingBox();
  expect(titleBox!.height).toBeLessThanOrEqual(iconBox!.height + 12);
  expect((await customCard.locator(".meal-vouchers-custom-curve").boundingBox())!.height).toBeCloseTo(42, 0);
  // Sur mesure : les douze cases s'ouvrent sur le modèle choisi.
  await screen.getByRole("radio", { name: /^Sur mesure/ }).click();
  await expect(screen.getByRole("radio", { name: /^Sur mesure/ })).toHaveAttribute("aria-checked", "true");
  await expect(month("janvier")).toHaveValue("18");
  await expect(month("décembre")).toHaveValue("20");
  await expect(screen).toContainText("220 titres sur 220");
  // Un mois de plus dépasse les droits, et bloque l'enregistrement.
  await month("janvier").fill("20");
  await expect(screen.getByRole("alert")).toContainText("2 titres de trop");
  await expect(save).toBeDisabled();
  // Jamais plus de 20 titres un mois.
  await month("février").fill("35");
  await expect(month("février")).toHaveValue("20");
  await expect(screen.getByRole("button", { name: "Un titre de plus en février" })).toBeDisabled();
  // Les petites flèches font la même chose que la saisie, un titre à la fois.
  await screen.getByRole("button", { name: "Un titre de moins en février" }).click();
  await expect(month("février")).toHaveValue("19");
  await screen.getByRole("button", { name: "Un titre de plus en février" }).click();
  await expect(month("février")).toHaveValue("20");
  await month("janvier").fill("18");
  await month("février").fill("18");
  await expect(screen.getByRole("alert")).toHaveCount(0);
  await save.click();
  await expect(screen).toContainText("Enregistré pour");
  await expect(screen.getByRole("status")).toContainText("Pour en changer, choisissez une autre formule");
  await expect(save).toHaveCount(0);
  // Retour à Ma paie : l'entrée résume le choix.
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await expect(shortcut).toContainText(/220 titres · 9,90\s*€ le titre/);
  // Depuis la liste des raccourcis, sur un autre écran : le choix est là.
  await goToSection(page, "leave");
  await page.locator("header.top-header").getByRole("button", { name: "Liste des raccourcis" }).click();
  await page.getByRole("dialog", { name: "Liste des raccourcis" }).getByRole("button", { name: /Mes titres repas/ }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Titres repas");
  // Les mois revenus au modèle « 18 par mois » : c'est sa carte qui est cochée.
  await expect(screen.getByRole("radio", { name: /^18 par mois/ })).toHaveAttribute("aria-checked", "true");
  await expect(screen.getByRole("radio", { name: /^9,90/ })).toHaveAttribute("aria-checked", "true");
});

test("le menu du compte reste devant la page, sur les sous-écrans de Ma paie comme sur Collègues", async ({ page }) => {
  await prepareDemo(page);
  const expectMenuInFront = async () => {
    const button = page.locator(".account-button:visible").first();
    await button.click();
    const panel = page.locator(".account-menu-panel");
    await expect(panel).toBeVisible();
    // L'initiale reste lisible sur la pastille, qui prend la couleur de la rubrique.
    await expect(button).toHaveCSS("color", "rgb(255, 255, 255)");
    // Une grille de points sur tout le panneau : aucun n'appartient à autre chose.
    const covering = await panel.evaluate((menu) => {
      const box = menu.getBoundingClientRect();
      const names = new Set<string>();
      for (let x = box.left + 6; x < box.right - 2; x += 18)
        for (let y = box.top + 6; y < box.bottom - 2; y += 14) {
          if (x >= innerWidth || y >= innerHeight) continue;
          const top = document.elementFromPoint(x, y);
          if (top && !menu.contains(top)) names.add(top.tagName + "." + String(top.getAttribute("class")));
        }
      return [...names];
    });
    expect(covering).toEqual([]);
    await button.click();
    await expect(panel).toBeHidden();
  };

  await goToSection(page, "pay");
  for (const name of ["Titres repas", "Primes"]) {
    await page.locator(".pay-bulletin-shortcut", { hasText: name }).first().click();
    await expect(page.locator(".pay-detail-sticky-header")).toBeVisible();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expectMenuInFront();
    await page.locator(".pay-detail-sticky-header .native-back-button").click();
    await expect(page.locator(".pay-bulletin-shortcut").first()).toBeVisible();
  }
  // Sur téléphone, la pastille « Liste des raccourcis » passe sous le menu ouvert.
  await goToSection(page, "colleagues");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expectMenuInFront();
});

test("les titres repas s’ouvrent en haut de page, la valeur du titre en vue, d’où qu’on vienne", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  // Redemandé tant que la page, chargée à part, n'est pas assez haute pour défiler.
  const scrollDown = () => expect.poll(() => page.evaluate(() => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    return window.scrollY;
  })).toBeGreaterThan(0);
  const expectOpenedAtTop = async () => {
    await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Titres repas");
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole("heading", { name: "La valeur de votre titre" })).toBeInViewport();
  };
  const backToDashboard = () => page.locator(".pay-detail-sticky-header .native-back-button").click();

  // Le raccourci du tableau de bord, qu'il faut descendre chercher.
  await scrollDown();
  await page.locator(".pay-bulletin-shortcut", { hasText: "Titres repas" }).click();
  await expectOpenedAtTop();

  // Le lien des éléments de paie, au fond de « Profil et réglages ».
  await backToDashboard();
  await page.getByRole("button", { name: "Profil et réglages" }).click();
  const link = page.getByRole("button", { name: "Renseigner mes titres" });
  await link.scrollIntoViewIfNeeded();
  await scrollDown();
  await link.click();
  await expectOpenedAtTop();

  // La liste des raccourcis, depuis le bas d'une autre page.
  await backToDashboard();
  await goToSection(page, "leave");
  await scrollDown();
  await page.locator("header.top-header").getByRole("button", { name: "Liste des raccourcis" }).click();
  await page.getByRole("dialog", { name: "Liste des raccourcis" }).getByRole("button", { name: /Mes titres repas/ }).click();
  await expectOpenedAtTop();
});

test("les titres repas s’enregistrent dans le compte, et la formule se change ensuite", async ({ page }) => {
  // Un vrai compte (hors démo) ; le serveur simulé garde le choix d'une visite à l'autre.
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ sub: "u-repas", email: "agent@example.test", exp })}.signature`;
  await page.addInitScript(({ accessToken, expiresAt }) => {
    localStorage.setItem("gotrue.user", JSON.stringify({
      id: "u-repas",
      email: "agent@example.test",
      url: `${location.origin}/.netlify/identity`,
      audience: "",
      token: { access_token: accessToken, token_type: "bearer", expires_in: 3600, refresh_token: "r1", expires_at: expiresAt * 1000 },
    }));
    localStorage.setItem("planning:install-notice-dismissed-v1", "1");
    document.cookie = `nf_jwt=${accessToken}; path=/`;
  }, { accessToken: token, expiresAt: exp });
  let profile: Record<string, unknown> = { full_name: "Agent", group: "2", signature: "", status: "fonctionnaire", work_quota: "full" };
  const saves: Array<Record<string, unknown>> = [];
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: { error: "Indisponible" } }));
  await page.route("**/api/calendar", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      await route.fulfill({ json: { email: "agent@example.test", entries: [], form_profile: profile } });
      return;
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    if (body.action === "save-form-profile" && body.mealVoucherPlans) {
      saves.push(body);
      profile = { ...profile, meal_voucher_plans: body.mealVoucherPlans };
    }
    await route.fulfill({ json: { ok: true, form_profile: profile } });
  });
  const year = new Date().getFullYear();
  await page.goto("/");
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-shortcut", { hasText: "Titres repas" }).click();
  const screen = page.getByRole("region", { name: "Mes titres repas" });
  const month = (name: string) => screen.getByRole("textbox", { name: `Titres repas en ${name}` });
  await screen.getByRole("radio", { name: /^9,90/ }).click();
  await screen.getByRole("radio", { name: /^18 par mois/ }).click();
  await screen.getByRole("button", { name: "Enregistrer" }).click();
  await expect(screen).toContainText(`Enregistré pour ${year}`);
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0].mealVoucherPlans).toEqual({ [year]: { faceCents: 990, counts: [18, 18, 18, 18, 18, 18, 18, 18, 18, 18, 20, 20] } });

  // Une autre formule, une fois enregistré : un modèle, l'autre valeur du titre.
  await screen.getByRole("radio", { name: /^20 par mois/ }).click();
  await expect(screen.getByRole("radio", { name: /^20 par mois/ })).toHaveAttribute("aria-checked", "true");
  await screen.getByRole("radio", { name: /^10,30/ }).click();
  await expect(screen).toContainText("Modifications à enregistrer");
  await screen.getByRole("button", { name: "Enregistrer" }).click();
  await expect(screen).toContainText(`Enregistré pour ${year}`);
  await expect.poll(() => saves.length).toBe(2);
  expect(saves[1].mealVoucherPlans).toEqual({ [year]: { faceCents: 1030, counts: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 0] } });

  // « Sur mesure » se choisit d'un geste, même si les mois valent encore un modèle.
  const custom = screen.getByRole("radio", { name: /^Sur mesure/ });
  await custom.click();
  await expect(custom).toHaveAttribute("aria-checked", "true");
  await expect(screen.getByRole("radio", { name: /^20 par mois/ })).toHaveAttribute("aria-checked", "false");
  await screen.getByRole("button", { name: "Un titre de plus en décembre" }).click();
  await screen.getByRole("button", { name: "Un titre de moins en janvier" }).click();
  await expect(custom).toHaveAttribute("aria-checked", "true");
  await screen.getByRole("button", { name: "Enregistrer" }).click();
  await expect(screen).toContainText(`Enregistré pour ${year}`);
  await expect.poll(() => saves.length).toBe(3);

  // Une nouvelle visite : le choix est là, et reste modifiable.
  await page.reload();
  await goToSection(page, "pay");
  const shortcut = page.locator(".pay-bulletin-shortcut", { hasText: "Titres repas" });
  await expect(shortcut).toContainText(/220 titres · 10,30\s*€ le titre/);
  await shortcut.click();
  await expect(screen).toContainText(`Enregistré pour ${year}`);
  await expect(month("janvier")).toHaveValue("19");
  await expect(month("décembre")).toHaveValue("1");
  await expect(custom).toHaveAttribute("aria-checked", "true");
  // Revenir à un modèle referme les douze cases.
  await screen.getByRole("radio", { name: /^18 par mois/ }).click();
  await expect(month("janvier")).toHaveCount(0);
  await expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
});

test("Retour ramène d’un sous-écran de Ma paie à l’écran précédent, pas à la page d’avant", async ({ page }) => {
  await prepareDemo(page);
  const title = page.locator("header.top-header h1");
  const detailTitle = page.locator(".pay-detail-sticky-header h2");
  const back = () => page.evaluate(() => history.back());
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-shortcut", { hasText: "Détail du calcul" }).click();
  await expect(detailTitle).toHaveText("Détail du calcul");
  // Retour : le tableau de bord de paie, puis seulement l'accueil.
  await back();
  await expect(detailTitle).toHaveCount(0);
  await expect(title).toHaveText("Ma paie");
  await back();
  await expect(title).toHaveText("Accueil");
  // Deux sous-écrans de suite, l'année puis un de ses mois : Retour les
  // remonte un à un.
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-shortcut", { hasText: "L’année en un coup d’œil" }).click();
  await expect(detailTitle).toHaveText("L’année en un coup d’œil");
  await page.locator(".pay-year table button").first().click();
  await expect(detailTitle).toHaveText("Détail du calcul");
  await back();
  await expect(detailTitle).toHaveText("L’année en un coup d’œil");
  // La flèche ← vaut un Retour : l'historique n'en garde pas trace.
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await expect(detailTitle).toHaveCount(0);
  await expect(title).toHaveText("Ma paie");
  await back();
  await expect(title).toHaveText("Accueil");
  // Venu de l'accueil (les fériés de la mise en route), sans passer par le
  // tableau de bord : la flèche ← le montre tout de même, et Retour rend
  // ensuite l'accueil.
  const setup = page.locator(".home-setup-checklist");
  await setup.getByRole("button", { name: /^Jours fériés \d{4} : / }).click();
  await setup.getByRole("button", { name: /^Choisir : Jours fériés \d{4}$/ }).click();
  await expect(detailTitle).toHaveText("Primes et jours fériés");
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();
  await expect(detailTitle).toHaveCount(0);
  await expect(title).toHaveText("Ma paie");
  await back();
  await expect(title).toHaveText("Accueil");
  // Depuis l'aide, la page des primes s'ouvre par la paie : Retour revient au
  // tableau de bord, puis à la page de départ.
  await page.locator("header.top-header").getByRole("button", { name: "Liste des raccourcis" }).click();
  await page.getByRole("dialog", { name: "Liste des raccourcis" }).getByRole("button", { name: /Le détail de mes primes/ }).click();
  await expect(detailTitle).toHaveText("Primes et jours fériés");
  await back();
  await expect(detailTitle).toHaveCount(0);
  await expect(title).toHaveText("Ma paie");
  await back();
  await expect(title).toHaveText("Accueil");
});

test("chaque ligne de Ma paie dit où elle mène, et y mène", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await goToSection(page, "pay");
  const lines = page.locator(".pay-bulletin-line");
  const back = page.getByRole("button", { name: "Revenir au tableau de bord de paie" });
  const detailTitle = page.locator(".pay-detail-sticky-header h2");
  // Le fixe vers le profil, les primes vers leur page, chaque retenue vers
  // son calcul : le mot est sous le montant, plus un même chevron partout.
  await expect(lines.filter({ hasText: "Traitement de base" })).toContainText("Voir le profil");
  await expect(lines.filter({ hasText: "Dimanches (" })).toContainText("Voir les primes");
  await expect(lines.filter({ hasText: "Cotisations sociales" })).toContainText("Voir le calcul");
  await expect(page.getByText("Voir le détail")).toHaveCount(0);
  // Les cotisations : « Détail du calcul », ouvert sur leur calcul, à l'écran.
  await lines.filter({ hasText: "Cotisations sociales" }).click();
  await expect(detailTitle).toHaveText("Détail du calcul");
  const openStep = page.locator(".pay-calculation-totals li.open");
  await expect(openStep).toContainText("Cotisations sociales");
  await expect(openStep.locator("#pay-total-explain h4")).toHaveText("Comment sont calculées les cotisations sociales");
  await expect(openStep.locator("#pay-total-explain")).toBeInViewport();
  await back.click();
  // L'impôt : la même page, sur son calcul à lui.
  await lines.filter({ hasText: "Impôt sur le revenu" }).click();
  await expect(page.locator(".pay-calculation-totals li.open")).toContainText("Impôt sur le revenu");
  await back.click();
  // Les dimanches : « Primes et jours fériés ».
  await lines.filter({ hasText: "Dimanches (" }).click();
  await expect(detailTitle).toHaveText("Primes et jours fériés");
  await back.click();
  // Le traitement : « Profil et réglages » se déplie, à l'écran.
  await lines.filter({ hasText: "Traitement de base" }).click();
  await expect(page.locator("#pay-dashboard-tools")).toBeVisible();
  await expect(page.locator("#pay-dashboard-tools")).toBeInViewport();
});

test("une paie incomplète conduit directement aux champs à renseigner", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  const guidance = page.locator(".pay-missing-guidance");
  await expect(guidance).toContainText("Ajoutez votre bulletin de paie");
  await expect(guidance.locator(".pay-import-icon")).toBeVisible();
  const manualBox = (await guidance.locator(".pay-import-secondary").boundingBox())!;
  expect(manualBox.height).toBeLessThanOrEqual(48);
  const panelBox = (await guidance.boundingBox())!;
  const importBox = (await guidance.getByRole("button", { name: "Ajouter mon bulletin" }).boundingBox())!;
  expect(importBox.x).toBeGreaterThan(panelBox.x);
  expect(importBox.x + importBox.width).toBeLessThan(panelBox.x + panelBox.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await guidance.screenshot({ path: `previews/pay-import-elegant-${page.viewportSize()!.width}.png` });
  const chooserPromise = page.waitForEvent("filechooser");
  await guidance.getByRole("button", { name: "Ajouter mon bulletin" }).click();
  const chooser = await chooserPromise;
  expect(await chooser.element().getAttribute("type")).toBe("file");
  await guidance.getByRole("button", { name: "Compléter manuellement si besoin" }).click();
  const fields = page.locator(".pay-elements-card");
  await expect(fields.locator("input").first()).toBeVisible();
  await expect(fields.locator("input").first()).toBeFocused();
});

test("le groupe, les notes, les sauvegardes et le retour du formulaire restent accessibles", async ({ page }) => {
  await prepareDemo(page);

  await page.locator(".today-overview-heading .group-heading-action").click();
  await expect(page.getByRole("dialog", { name: "Choisir mon groupe" })).toHaveCount(0);
  const groups = page.getByRole("listbox", { name: /Modifier mon groupe|Choisir mon groupe/ });
  await expect(groups.getByRole("option")).toHaveCount(3);
  await groups.getByRole("option", { name: "Groupe 1" }).click();
  await expect(groups).toHaveCount(0);
  await expect(page.locator(".today-overview-heading .group-heading-action")).toHaveText("Je suis groupe 1");

  // « Ajouter une note » est dans l’en-tête, juste avant la flèche, même liste repliée.
  const addNote = page.locator(".home-notes-header > .home-add-note");
  await expect(addNote).toBeVisible();
  const [addNoteBox, notesArrowBox] = await Promise.all([addNote.boundingBox(), page.locator(".home-notes-toggle b").boundingBox()]);
  expect(addNoteBox!.x + addNoteBox!.width).toBeLessThanOrEqual(notesArrowBox!.x);
  expect(notesArrowBox!.x - (addNoteBox!.x + addNoteBox!.width)).toBeLessThan(40);
  // On déplie par le titre, puisque l’ajout occupe le côté droit de l’en-tête.
  await page.locator(".home-notes-toggle").click();
  await page.getByRole("button", { name: "Ajouter une note" }).click();
  const note = page.getByRole("dialog", { name: "Ajouter une note" });
  const champDate = note.getByLabel("Date de la note");
  await champDate.fill("2026-09-15");
  if (await champDate.count()) await expect(champDate).toHaveValue("2026-09-15");
  else await note.getByRole("button", { name: /Modifier la note/ }).click();
  await note.locator("textarea").fill("Contrôle du parcours de note");
  await expect(note.locator("textarea")).toHaveValue("Contrôle du parcours de note");
  await note.getByRole("button", { name: "Fermer" }).click();

  // Le rappel veille de note et la gestion des données sont dans le menu du compte.
  const accountMenu = await openAccountMenu(page);
  const reminderToggle = accountMenu.getByRole("menuitemcheckbox", { name: /Rappel veille de note/ });
  await expect(reminderToggle).toHaveAttribute("aria-checked", "true");
  await expect(reminderToggle).toContainText("La veille à 20 h");
  const reminderPrev = accountMenu.getByRole("menuitem", { name: "Heure précédente" });
  await reminderPrev.click();
  await expect(reminderToggle).toContainText("La veille à 19 h");
  await accountMenu.getByRole("menuitem", { name: "Tester" }).click();
  await expect(page.getByText(/rappel prévu la veille à 19 h/i)).toBeVisible();
  await reminderToggle.click();
  await expect(reminderToggle).toHaveAttribute("aria-checked", "false");
  await expect(reminderToggle).toContainText("En pause");
  await expect(reminderPrev).toHaveCount(0);

  await accountMenu.getByRole("menuitem", { name: "Mes données" }).click();
  await expect(page.getByRole("dialog")).toContainText(/sauvegarde|données/i);

  await page.goto("/formulaire/index.html?planning=1");
  const back = page.getByRole("link", { name: "Revenir à l’application" });
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute("href", "/");
});

test("le coup d’œil montre la première note du jour, puis la pastille « +1 »", async ({ page }) => {
  await prepareDemo(page);
  // Demain, la démo porte une note de Mika et une d’Agnès : la première se
  // lit, l’autre se compte.
  const nextNote = page.locator(".today-next-note");
  await expect(nextNote.locator(".today-note-first")).toHaveText("Préparer les documents pour notre rendez-vous");
  await expect(nextNote.locator(".today-note-more")).toHaveText("+1");
  await expect(nextNote).not.toContainText("Je réserve la table");
  await expect(nextNote).toHaveAttribute(
    "aria-label",
    /^Prochaines notes : .+, Préparer les documents pour notre rendez-vous, Je réserve la table pour 19 h 30\. Afficher ce jour\.$/,
  );
  // Une première note trop longue se coupe ; la pastille « +1 » reste entière,
  // sur la même ligne, dans le bloc.
  const more = nextNote.locator(".today-note-more");
  const [textBox, moreBox] = await Promise.all([nextNote.locator(".today-note-text").boundingBox(), more.boundingBox()]);
  expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(textBox!.x + textBox!.width + 0.5);
  expect(Math.abs(moreBox!.y + moreBox!.height / 2 - (textBox!.y + textBox!.height / 2))).toBeLessThanOrEqual(2);
  expect(await more.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  // Toucher le bloc ouvre ce jour, avec toutes ses notes.
  await nextNote.click();
  const day = page.getByRole("dialog");
  await expect(day).toContainText("Je réserve la table pour 19 h 30");
  await expect(day).toContainText("Préparer les documents pour notre rendez-vous");
});

test("Mika et Agnès peuvent supprimer chaque note partagée après confirmation", async ({ page }) => {
  await prepareDemo(page);
  // « Ajouter une note » occupe le côté droit de l’en-tête : on déplie par le titre.
  await page.locator(".home-notes-toggle").click();

  const personalNotes = page.locator(".home-notes-content .upcoming-item").filter({
    has: page.locator(".note-author-mika"),
  });
  await expect(personalNotes).toHaveCount(2);
  // Les notes sont rangées par mois, dans des volets fermés par défaut.
  const months = page.locator(".home-notes-content .note-month");
  await expect(months.first()).toBeVisible();
  await expect(page.locator(".home-notes-content .note-month[open]")).toHaveCount(0);
  const mikaDeleteButtons = page.getByRole("button", { name: /Supprimer la note de Mika du/ });
  const agnesDeleteButtons = page.getByRole("button", { name: /Supprimer la note d’Agnès du/ });
  await expect(mikaDeleteButtons).toHaveCount(0);
  for (const summary of await months.locator(":scope > summary").all()) await summary.click();
  await expect(page.locator(".home-notes-content .note-month:not([open])")).toHaveCount(0);
  await expect(mikaDeleteButtons).toHaveCount(2);
  await expect(agnesDeleteButtons).toHaveCount(2);
  expect(await page.locator(".home-notes-content .note-month-list").evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length)).toBe(1);
  // Sur le compte principal, chaque note a le fond de la couleur de son auteur.
  const background = (author: string) => page.locator(`.home-notes-content .note-card-part.note-author-${author}`).first()
    .evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await background("mika")).toBe("rgb(244, 250, 223)");
  expect(await background("agnes")).toBe("rgb(253, 239, 244)");

  await personalNotes.first().getByRole("button", { name: /Supprimer la note de Mika du/ }).click();
  await answerConfirm(page, true, "Effacer les notes sur 1 date");
  await expect(mikaDeleteButtons).toHaveCount(1);

  await agnesDeleteButtons.first().click();
  await answerConfirm(page, false, "Supprimer la note d’Agnès du");
  await expect(agnesDeleteButtons).toHaveCount(2);

  await agnesDeleteButtons.first().click();
  await answerConfirm(page, true, "Supprimer la note d’Agnès du");
  await expect(agnesDeleteButtons).toHaveCount(1);

  // La barre de recherche n'existe que dans le volet déplié ; une recherche
  // ouvre les mois qui contiennent ses résultats.
  await page.getByRole("searchbox", { name: "Rechercher dans les notes" }).fill("colis");
  await expect(page.locator(".home-notes-content .note-month[open]")).toHaveCount(1);
  await expect(page.locator(".home-notes-content .note-month[open]")).toContainText("Récupérer le colis");
});

test("le détail des dimanches suit le report d'une paie primée à la suivante", async ({ page }) => {
  // Report d'un dimanche de la paie de juillet sur celle d'octobre 2026.
  await page.clock.setFixedTime(new Date("2026-09-28T12:00:00"));
  await prepareCompletePayDemo(page);
  await goToSection(page, "pay");
  await page.getByRole("button", { name: /Primes et jours fériés/ }).click();
  await page.locator(".allowance-detail-stack .allowance-card").first().locator(".allowance-overview-toggle").click();
  const list = page.locator("#sunday-done-list");
  await expect(list.locator(".sunday-done-group-pay").first()).toContainText("1 reporté sur octobre");
  await expect(list.locator(".sunday-done-group-pay").nth(1)).toContainText("dont 1 reporté de juillet");
  await expect(list.locator(".sunday-day.carried")).toHaveCount(1);
});

test("la case des dimanches travaillés déplie la liste des dates", async ({ page }) => {
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await prepareDemo(page);
  await goToSection(page, "pay");
  await page.getByRole("button", { name: /Primes et jours fériés/ }).click();

  // Le détail des dates se déplie depuis la carte des dimanches elle-même.
  const sundayCard = page.locator(".allowance-detail-stack .allowance-card").first();
  const toggle = sundayCard.locator(".allowance-overview-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#sunday-done-list")).toHaveCount(0);
  // Sans cette mention, rien ne dit que la carte s'ouvre.
  await expect(toggle).toContainText("Voir les dates");

  // Le nombre annoncé par la carte est celui des dimanches listés.
  const done = Number(
    (await sundayCard.locator("header strong").innerText()).match(/\d+/)?.[0] ?? "-1",
  );
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toContainText("Masquer les dates");

  const list = page.locator("#sunday-done-list");
  await expect(list).toBeVisible();
  if (done > 0) {
    // Les dates sont groupées par paie, puis par mois : autant de dates listées
    // que de dimanches annoncés, et le dernier numéro d'ordre est le total.
    await expect(list.locator(".sunday-done-group").first()).toContainText("Paie de");
    // La liste montre aussi les dimanches à venir : ceux déjà faits sont
    // exactement ceux qu'annonce la carte.
    await expect(list.locator(".sunday-day:not(.upcoming)")).toHaveCount(done);
    // Une pastille par dimanche, ronde, à la couleur de ce qu'il rapporte.
    const listedDates = await list.locator(".sunday-done-table .sunday-day").count();
    await expect(list.locator(".sunday-day.paid").first()).toHaveCSS("border-radius", "50%");
    expect(listedDates).toBeGreaterThanOrEqual(done);
    await expect(list.locator(".sunday-done-group-heading small").last()).toContainText(`${listedDates}`);
    await expect(list.locator(".sunday-done-table th").first()).not.toHaveText("");
  } else {
    await expect(list).toContainText("Aucun dimanche travaillé pour le moment.");
  }

  await toggle.click();
  await expect(page.locator("#sunday-done-list")).toHaveCount(0);
});

test("la saisie annonce les heures faites et le crédit obtenu", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Déclarer des heures sup" }).click();
  const dialog = page.getByRole("dialog", { name: "Déclarer des heures supplémentaires" });
  await dialog.getByLabel("Date").fill("2026-05-12");
  await setClockTime(dialog, "Heure de début", "14:00");
  await setClockTime(dialog, "Heure de fin", "17:00");
  await dialog.getByRole("button", { name: "À récupérer" }).click();

  // 3 h de travail, 3 h 45 créditées : les deux durées avant d'enregistrer.
  const preview = dialog.locator(".overtime-recovery-preview");
  await expect(preview).toContainText("3 h travaillées");
  await expect(preview).toContainText("45 min gagnées (3 h 45)");
  await expect(preview).toContainText("la majoration est ajoutée ici");

  await dialog.getByRole("button", { name: "Enregistrer les heures" }).click();
  await expect(dialog).toBeHidden();

  // Et la même lecture dans l'historique, une fois l'entrée enregistrée.
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByLabel("Heures supplémentaires et récupérations")
    .getByRole("button", { name: "Voir l’historique" })
    .click();
  const history = page.locator(".overtime-history");
  await expect(history).toContainText("3 h travaillées → 45 min gagnées (3 h 45)");
});

test("l’ajout manuel reprend un solde déjà calculé, majoration comprise, tel quel", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Heures supplémentaires et récupérations");
  await page.getByRole("button", { name: "Ajouter des heures manuellement" }).click();
  const dialog = page.getByRole("dialog", { name: "Ajouter des heures manuellement" });
  // Plus de choix « Des heures travaillées » : le solde saisi est déjà majoré.
  await expect(dialog.getByRole("button", { name: "Des heures travaillées" })).toHaveCount(0);
  await expect(dialog).toContainText("déjà calculé, majoration comprise");

  await dialog.getByLabel("Heures").fill("20");
  await dialog.getByRole("button", { name: "Ajouter au solde" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("20 h ajoutées au solde de récupération")).toBeVisible();
});

test("une date d’inscription à un mécénat se retient en déclaration, ou s’efface", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mécénats");
  const card = page.locator(".mecenat-balance-card");
  await card.getByRole("button", { name: "Mes dates d’inscription" }).click();
  const signups = page.getByRole("region", { name: "Mes dates d’inscription" });
  await expect(signups).toContainText("Aucune date d’inscription pour l’instant.");
  // Deux dates notées dans le mini-calendrier : elles s'affichent dans l'ordre, et on peut les modifier, retenir ou effacer.
  const pickMiniCalendarDate = async (container: Locator, target: Date) => {
    const months = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
    const targetYm = target.getFullYear() * 12 + target.getMonth();
    for (let step = 0; step < 12; step += 1) {
      const heading = (await container.locator(".mecenat-mini-cal-head strong").textContent())?.trim().toLowerCase() ?? "";
      const [monthName, yearText] = heading.split(/\s+/);
      const currentMonth = months.indexOf(monthName);
      const currentYm = Number(yearText) * 12 + currentMonth;
      if (currentYm === targetYm) break;
      await container.getByRole("button", { name: currentYm < targetYm ? "Mois suivant" : "Mois précédent" }).click();
    }
    const dayLabel = target.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    await container.getByRole("button", { name: new RegExp(`^${dayLabel}$`, "i") }).click();
  };
  const first = addDays(new Date(), 12);
  const second = addDays(new Date(), 5);
  const editedFirst = addDays(new Date(), 13);
  for (const date of [first, second]) {
    await pickMiniCalendarDate(signups.locator(".mecenat-signups-add"), date);
    await setClockTime(signups.locator(".mecenat-signups-add"), "Heure de début", "19:00");
    await setClockTime(signups.locator(".mecenat-signups-add"), "Heure de fin", "22:00");
    await signups.locator(".mecenat-signups-submit").click();
  }
  await expect(signups.locator("li").first()).toContainText("19:00 → 22:00");
  await expect(signups.locator("li")).toHaveCount(2);
  await expect(signups.locator("li").first()).toContainText(String(second.getDate()));
  await expect(card.getByRole("button", { name: "Masquer mes dates d’inscription" })).toBeVisible();
  // Modification en ligne via le mini-calendrier de la ligne.
  await signups.locator("li").last().getByRole("button", { name: /^Modifier/ }).click();
  const inlineEdit = signups.locator(".mecenat-signup-edit");
  await pickMiniCalendarDate(inlineEdit, editedFirst);
  await inlineEdit.getByRole("button", { name: "Enregistrer" }).click();
  await expect(signups.locator("li").last()).toContainText(String(editedFirst.getDate()));
  // Retenue : la déclaration s'ouvre, la date déjà remplie ; enregistrée,
  // la date quitte les inscriptions et le mécénat rejoint l'historique.
  await signups.locator("li").first().getByRole("button", { name: /^Retenir/ }).click();
  const dialog = page.getByRole("dialog", { name: "Déclarer un mécénat" });
  await expect(dialog.locator('input[type="date"]')).toHaveValue(dateKey(second));
  // Les horaires notés à l'inscription sont déjà là.
  await expect(dialog.getByLabel("Heure de début — heures")).toHaveValue("19");
  await expect(dialog.getByLabel("Heure de fin — heures")).toHaveValue("22");
  await dialog.getByRole("button", { name: "Enregistrer le mécénat" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(signups.locator("li")).toHaveCount(1);
  await expect(signups.locator("li").first()).toContainText(String(editedFirst.getDate()));
  await expect(card.locator(".overtime-balance-heading strong")).toContainText("1 enregistré");
  // Effacée, après confirmation : plus aucune date en attente.
  await signups.locator("li").first().getByRole("button", { name: /^Effacer/ }).click();
  await answerConfirm(page, true, "Effacer cette date d’inscription ?");
  await expect(signups).toContainText("Aucune date d’inscription pour l’instant.");
  await expect(card.getByRole("button", { name: "Mes dates d’inscription" })).toBeVisible();
});

test("un mécénat hors des règles du temps de travail est signalé sans empêcher l’inscription", async ({ page }) => {
  // Un jour travaillé du groupe de démonstration (hors fermeture
  // exceptionnelle), suivi d'un autre jour travaillé.
  const closures = new Set(GRAND_PALAIS_EXCEPTIONAL_CLOSURES.map((item) => item.date));
  const worked = (date: Date) => getDayInfo(date, 2).kind === "work" && !closures.has(dateKey(date));
  let day = addDays(new Date(), 1);
  while (!worked(day) || !worked(addDays(day, 1))) day = addDays(day, 1);

  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mécénats");
  await page.locator(".mecenat-action").click();
  const dialog = page.getByRole("dialog", { name: "Déclarer un mécénat" });
  // La fenêtre s'ouvre vide : ni date ni horaires, donc ni avertissement ni calcul.
  await expect(dialog.locator('input[type="date"]')).toHaveValue("");
  const [startHour, , endHour] = await dialog.getByRole("combobox").all();
  await expect(startHour).toHaveValue("");
  await expect(endHour).toHaveValue("");
  const warning = dialog.locator(".mecenat-rule-alert");
  await expect(warning).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Enregistrer le mécénat" })).toBeDisabled();
  // Tant que la plage n'est pas complète, toujours rien.
  await dialog.locator('input[type="date"]').fill(dateKey(day));
  await startHour.selectOption("19");
  await expect(warning).toHaveCount(0);
  await endHour.selectOption("23");

  await expect(warning).toContainText("Ce mécénat ne respecte pas le temps de travail");
  await expect(warning).toContainText("12 heures au maximum");
  await expect(warning).toContainText("au moins 11 heures de repos");
  await expect(warning).toContainText("Vous pouvez tout de même vous inscrire");
  await expect(dialog.getByRole("button", { name: "Enregistrer le mécénat" })).toBeEnabled();

  // Une soirée plus courte respecte l'amplitude et le repos : plus d'avertissement.
  await startHour.selectOption("18");
  await endHour.selectOption("21");
  await expect(warning).toBeHidden();
});

test("un mécénat qui finit après 22 h : payé au barème depuis novembre 2026, la majoration d’avant gardée à part", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mécénats");
  const card = page.locator(".mecenat-balance-card");
  await expect(card.locator(".mecenat-regularisation")).toHaveCount(0);
  await page.locator(".mecenat-action").click();
  const dialog = page.getByRole("dialog", { name: "Déclarer un mécénat" });
  const date = dialog.locator('input[type="date"]');
  const pending = dialog.locator(".mecenat-pending-preview");
  await date.fill("2026-11-16");
  const [startHour, , endHour] = await dialog.getByRole("combobox").all();
  await startHour.selectOption("19");
  await endHour.selectOption("23");
  // Novembre 2026 : la paie de décembre verse la majoration, rien n’attend.
  await expect(dialog.locator(".mecenat-preview")).toContainText(/Total brut103,70\s€/);
  await expect(pending).toHaveCount(0);
  // Octobre 2026 : 22 h – minuit au tarif jour, et pas encore de date pour la régularisation.
  await date.fill("2026-10-14");
  await expect(pending).toContainText(/Sur la paie de novembre : 91,60\s€\. Les 12,10\s€ de majoration de 22 h à minuit attendront une régularisation dont la date n’est pas encore connue\./);
  // Septembre : la reprise annoncée pour début 2027.
  await date.fill("2026-09-16");
  await expect(pending).toContainText(/Sur la paie d’octobre : 91,60\s€\. Les 12,10\s€ de majoration de 22 h à minuit attendront la régularisation annoncée pour début 2027\./);
  await dialog.getByRole("button", { name: "Enregistrer le mécénat" }).click();
  await expect(dialog).toHaveCount(0);
  const note = card.getByRole("region", { name: /de majoration de nuit/ });
  await expect(note).toContainText("À régulariser · début 2027");
  await expect(note).toContainText(/12,10\s€ de majoration de nuit/);
  await expect(note).toContainText("1 h de 22 h à minuit sur 1 mécénat, payée au tarif jour. La DRH reprendra les états début 2027, pour les heures faites depuis le 1er janvier 2024.");
  await expect(note).toContainText("Les mécénats faits depuis le 1er novembre 2026 sont payés au barème, majoration comprise, à partir de la paie de décembre.");
  // L’historique dit ce que la paie verse, la majoration à part.
  await card.getByRole("button", { name: "Voir l’historique" }).click();
  await expect(card.locator(".mecenat-history-value").first()).toHaveText(/91,60\s€/);
  await expect(card.locator(".mecenat-history-main small").first()).toContainText(/12,10\s€ à régulariser/);
});

test("l’administrateur indique H ou F dans les groupes, puis les choix disparaissent", async ({ page }) => {
  let saved: unknown = null;
  await page.route("**/api/colleague-groups", (route) => route.fulfill({ json: { groups: [{ number: 1, members: ["Auricio Lemos Bomfim", "Nikky"] }], genders: {} } }));
  await page.route("**/api/admin-tools", async (route) => {
    saved = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true } });
  });
  await prepareDemo(page);
  await page.evaluate(async () => {
    const [React, dom, component] = await Promise.all([
      import("/node_modules/.vite/deps/react.js" as string),
      import("/node_modules/.vite/deps/react-dom_client.js" as string),
      import("/src/ColleagueGroupsDirectory.tsx" as string),
    ]);
    const host = document.createElement("div");
    document.getElementById("root")!.style.display = "none";
    host.style.cssText = "max-width:700px;margin:20px auto;padding:16px";
    document.body.append(host);
    (dom.default || dom).createRoot(host).render((React.default || React).createElement(component.ColleagueGroupsDirectory, { isAdmin: true }));
  });
  const directory = page.locator(".colleague-groups-directory");
  await directory.locator(":scope > summary").click();
  const group = directory.locator(".colleague-group-card");
  await group.locator(":scope > summary").click();
  await expect(group).toContainText("2 sans H/F");
  await group.getByRole("button", { name: "Auricio Lemos Bomfim : homme" }).click();
  await group.getByRole("button", { name: "Nikky : femme" }).click();
  await group.getByRole("button", { name: "Valider 2 choix" }).click();
  await expect(group.locator(".colleague-gender-choice")).toHaveCount(0);
  await expect(group).not.toContainText("sans H/F");
  expect(saved).toEqual({ action: "set-genders", genders: { "Auricio Lemos Bomfim": "h", Nikky: "f" } });
});

test("une mise à jour ignorée laisse un bouton « Faire la mise à jour » dans l’en-tête", async ({ page }) => {
  await prepareDemo(page);
  const call = page.locator("header.top-header .header-update-call").getByRole("button", { name: "Faire la mise à jour" });
  await expect(call).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event("planning-app-update-available")));
  // Tant que la fenêtre de mise à jour est ouverte, le bouton attend.
  await expect(page.getByRole("heading", { name: "Une mise à jour est disponible" })).toBeVisible();
  await expect(call).toHaveCount(0);
  // Le « Plus tard » de la fenêtre, pas celui du rappel du CET sur l'accueil.
  await page.getByRole("alertdialog").getByRole("button", { name: "Plus tard" }).click();
  await expect(call).toBeVisible();
  // Il prend la place de « Liste des raccourcis », qui ne le recouvre pas.
  await expect(page.locator("header.top-header > .header-help-button")).toHaveCount(0);
  // Au milieu de l'image, sans chevaucher les boutons ronds.
  const [header, button, controls] = await Promise.all([
    page.locator("header.top-header").boundingBox(),
    call.boundingBox(),
    page.locator("header.top-header .header-update-button").boundingBox(),
  ]);
  expect(Math.abs(button!.x + button!.width / 2 - (header!.x + header!.width / 2))).toBeLessThanOrEqual(2);
  expect(button!.y >= controls!.y + controls!.height || button!.x + button!.width <= controls!.x).toBe(true);
  // La mise à jour faite, la page repart sans le bouton.
  await Promise.all([page.waitForEvent("load"), call.click()]);
  await expect(call).toHaveCount(0);
});

test("les infos congés, au-dessus des soldes, expliquent report, fractionnement et congés exceptionnels", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  const info = page.locator("details.leave-info-card");
  await expect(info).not.toHaveAttribute("open", "");
  // Une ligne au-dessus des soldes CA et RTT.
  const [infoBox, gridBox] = await Promise.all([
    info.boundingBox(),
    page.locator(".direct-balances-content > .leave-balance-grid").boundingBox(),
  ]);
  expect(infoBox!.y + infoBox!.height).toBeLessThanOrEqual(gridBox!.y);
  expect(infoBox!.height).toBeLessThan(80);
  await info.locator(":scope > summary").click();
  await expect(info.getByRole("heading", { name: "Report des congés" })).toBeVisible();
  await expect(info).toContainText("Jusqu’au 30 avril suivant");
  await expect(info.getByRole("heading", { name: "Jours de fractionnement" })).toBeVisible();
  await expect(info.locator(".leave-info-months li.counts")).toHaveCount(6);
  await expect(info.locator(".leave-info-steps")).toContainText("+1 jour");
  await expect(info).not.toContainText("ASI");
  await expect(info.getByRole("heading", { name: "Congés exceptionnels" })).toBeVisible();
  await expect(info).toContainText("Mariage ou PACS de l’agent");
  expect(await info.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  // « Masquer les infos » referme le volet.
  await info.getByRole("button", { name: "Masquer les infos" }).click();
  await expect(info).not.toHaveAttribute("open", "");
});

test("Z Fold ouvert : les infos congés restent empilées comme sur Z Fold fermé", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "z-fold", "Scénario réservé au viewport Z Fold ouvert");
  await prepareDemo(page);
  await goToSection(page, "leave");
  const info = page.locator("details.leave-info-card");
  await info.locator(":scope > summary").click();
  const sections = info.locator(".leave-info-sections > section");
  await expect(sections).toHaveCount(3);
  const boxes = await sections.evaluateAll((items) => items.map((item) => item.getBoundingClientRect()).map(({ x, y }) => ({ x, y })));
  expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
  expect(boxes[2].y).toBeGreaterThan(boxes[1].y);
  expect(Math.abs(boxes[0].x - boxes[2].x)).toBeLessThanOrEqual(1);
});

test("Z Fold ouvert : les trois actions des mécénats tiennent sur une rangée qui occupe la carte", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "z-fold", "Scénario réservé au viewport Z Fold ouvert");
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mécénats");
  const card = page.locator(".mecenat-balance-card");
  const actions = card.locator(".mecenat-actions > button");
  await expect(actions).toHaveText([/^Déclarer un mécénat$/, /^Mes dates d’inscription/, /^Voir l’historique$/]);
  const measure = () => actions.evaluateAll((items) => items.map((item) => {
    const { x, y, right, height } = item.getBoundingClientRect();
    return { x, y, right, height };
  }));
  const boxes = await measure();
  // Une seule rangée de boutons de même hauteur…
  for (const box of boxes) {
    expect(Math.abs(box.y - boxes[0].y)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - boxes[0].height)).toBeLessThanOrEqual(1);
  }
  // … aussi large que les tarifs au-dessus : plus de vide à droite.
  const rates = (await card.locator(".mecenat-rate-summary").boundingBox())!;
  expect(Math.abs(boxes[0].x - rates.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(boxes[2].right - (rates.x + rates.width))).toBeLessThanOrEqual(1);
  // Le volet s'ouvre sous la rangée, qui reste en place.
  await actions.nth(1).click();
  const signups = page.getByRole("region", { name: "Mes dates d’inscription" });
  await expect(signups).toBeVisible();
  await expect(actions.nth(1)).toHaveText("Masquer mes dates d’inscription");
  const after = await measure();
  expect(Math.abs(after[2].y - after[0].y)).toBeLessThanOrEqual(1);
  expect((await signups.boundingBox())!.y).toBeGreaterThan(after[0].y + after[0].height);
});

test("en mode sombre, les mois qui comptent pour le fractionnement se détachent des autres", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "ordinateur", "Les couleurs ne dépendent pas de l’écran.");
  await page.emulateMedia({ colorScheme: "dark" });
  await prepareDemo(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await goToSection(page, "leave");
  await page.locator("details.leave-info-card > summary").click();
  await expect(page.locator("#planning-dark-theme")).toHaveCount(1);
  const months = page.locator(".leave-info-months li");
  await expect(months).toHaveCount(12);
  // Contraste (WCAG) entre deux couleurs opaques.
  const contrasts = await page.locator(".leave-info-fraction").evaluate((section) => {
    const luminance = (color: string) => {
      const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((value) => {
        const channel = Number(value) / 255;
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (light + 0.05) / (dark + 0.05);
    };
    const counted = getComputedStyle(section.querySelector(".leave-info-months li.counts")!);
    return {
      fill: ratio(counted.backgroundColor, getComputedStyle(section).backgroundColor),
      text: ratio(counted.color, counted.backgroundColor),
    };
  });
  // Avant, le fond des mois qui comptent se confondait avec la carte (1,1).
  expect(contrasts.fill).toBeGreaterThan(1.8);
  expect(contrasts.text).toBeGreaterThan(4.5);
  // Les illustrations détourées des outils Congés ne gardent plus d'encadré beige clair en sombre.
  expect(await page.locator(".leave-tool-illustration").evaluateAll((frames) => frames.every((frame) => getComputedStyle(frame).backgroundColor === "rgba(0, 0, 0, 0)"))).toBe(true);
});

test("en mode sombre, la frise, les dimanches et la date des notes gardent leur couleur", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "ordinateur", "Les couleurs ne dépendent pas de l’écran.");
  await page.clock.setFixedTime(OCTOBER_REFERENCE);
  await page.emulateMedia({ colorScheme: "dark" });
  await prepareDemo(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#planning-dark-theme")).toHaveCount(1);
  // Contraste (WCAG) ; une couleur translucide est d'abord posée sur son fond.
  const measure = (root: Element, pairs: Array<[string, string, "bg" | "color"]>) => {
    const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
    const flatten = (color: string, under: string) => {
      const [r, g, b, a = 1] = channels(color);
      const base = channels(under);
      return [r, g, b].map((value, index) => value * a + base[index] * (1 - a));
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const channel = value / 255;
        return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const find = (selector: string) => {
      const found = root.querySelector(selector);
      if (!found) throw new Error(`Élément absent : ${selector}`);
      return found;
    };
    return pairs.map(([selector, under, property]) => {
      const element = getComputedStyle(find(selector));
      const base = getComputedStyle(find(under)).backgroundColor;
      const ground = flatten(base, "rgb(20, 17, 16)");
      const top = flatten(property === "bg" ? element.backgroundColor : element.color, `rgb(${ground.join(",")})`);
      const [light, dark] = [luminance(top), luminance(ground)].sort((x, y) => y - x);
      return (light + 0.05) / (dark + 0.05);
    });
  };
  // La date d'une note, en petit calendrier, se fondait dans sa carte : une
  // carte témoin, les notes de la démo dépendant du jour.
  const body = page.locator("body");
  await body.evaluate((root) => root.insertAdjacentHTML("beforeend", '<article class="upcoming-item note note-card e2e-note"><button type="button" class="note-card-date"><small>lun</small><b>2</b><small>nov</small></button></article>'));
  const [dateFill, dateText] = await body.evaluate(measure, [
    [".e2e-note .note-card-date", ".e2e-note", "bg"],
    [".e2e-note .note-card-date b", ".e2e-note .note-card-date", "color"],
  ]);
  // Avant : 1,1, la date se confondait avec la carte.
  expect(dateFill).toBeGreaterThan(1.25);
  expect(dateText).toBeGreaterThan(7);
  // La rubrique ouverte du dock prend sa couleur.
  const activeTab = page.locator(".section-dock > button.active");
  await expect(activeTab).toHaveCSS("background-color", "rgb(187, 85, 102)");
  // Congés et Ma paie, Docs et Expos se confondaient (8 et 32 degrés de
  // teinte d'écart) : chaque rubrique est maintenant loin de sa voisine.
  const hues = await page.locator(".section-dock").evaluate((dock) => Object.fromEntries(
    [...dock.querySelectorAll<HTMLElement>("button[data-section]")].map((button) => {
      const probe = document.createElement("i");
      probe.style.color = getComputedStyle(button).getPropertyValue("--tone");
      button.append(probe);
      const [r, g, b] = (getComputedStyle(probe).color.match(/\d+/g) ?? []).map((channel) => Number(channel) / 255);
      probe.remove();
      const max = Math.max(r, g, b);
      const spread = max - Math.min(r, g, b);
      const sector = max === r ? ((g - b) / spread) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
      return [button.dataset.section, (sector * 60 + 360) % 360];
    }),
  ));
  const hueGap = (a: string, b: string) => {
    const gap = Math.abs(hues[a] - hues[b]) % 360;
    return Math.min(gap, 360 - gap);
  };
  expect(hueGap("leave", "pay")).toBeGreaterThanOrEqual(45);
  expect(hueGap("pdf", "program")).toBeGreaterThanOrEqual(45);

  await goToSection(page, "pay");
  await expect(activeTab).toHaveCSS("background-color", "rgb(47, 138, 94)");
  // Les cotisations se confondaient avec le fond de la frise (1,1). Le profil
  // de la démo est vide, la frise n'est pas tracée : on en pose une témoin.
  const bulletin = page.locator(".pay-bulletin").first();
  await bulletin.evaluate((root) => root.insertAdjacentHTML("beforeend", '<div class="pay-bulletin-bar e2e-probe"><span class="contributions"></span></div>'));
  const [contributions] = await bulletin.evaluate(measure, [[".e2e-probe .contributions", ".e2e-probe", "bg"]]);
  expect(contributions).toBeGreaterThan(3);

  await page.getByRole("button", { name: /^Primes et jours fériés/ }).click();
  await page.locator(".sunday-dates-toggle").click();
  const [paidFill, paidText, flatFill] = await page.locator(".sunday-done-list").evaluate(measure, [
    [".sunday-day.paid:not(.upcoming)", ".sunday-done-group", "bg"],
    [".sunday-day.paid:not(.upcoming)", ".sunday-day.paid:not(.upcoming)", "color"],
    [".sunday-day.flat:not(.upcoming)", ".sunday-done-group", "bg"],
  ]);
  // Un dimanche payé se détache nettement d'un dimanche du forfait, resté neutre.
  expect(paidFill).toBeGreaterThan(1.6);
  expect(paidText).toBeGreaterThan(4.5);
  expect(paidFill - flatFill).toBeGreaterThan(0.4);
});

test("l’administrateur voit la date du dernier contrôle du site et peut en lancer un", async ({ page }) => {
  let checkRequested = false;
  await page.route("**/api/gp-program", async (route) => {
    if (route.request().method() === "POST") checkRequested = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        approved: [],
        pending: [],
        isAdmin: true,
        lastCheckedAt: checkRequested && route.request().method() === "GET" ? "2026-10-08T14:30:00.000Z" : "2026-10-07T22:05:00.000Z",
        // Le contrôle a repris des tarifs de lui-même et trouvé une nouveauté.
        lastCheckReport: checkRequested && route.request().method() === "GET" ? {
          checkedAt: "2026-10-08T14:30:00.000Z",
          prices: [{ title: "Paris Photo", kind: "new", prices: [{ label: "Plein tarif", amount: 32 }] }],
          details: [],
          proposals: [{ kind: "new", title: "Nouvelle exposition", venueLabel: "Grand Palais" }],
        } : undefined,
      }),
    });
  });
  await prepareDemo(page);
  await goToSection(page, "program");
  const panel = page.locator(".grand-palais-check-panel");
  await expect(panel.getByRole("heading", { name: "Veille du site" })).toBeVisible();
  await expect(panel).toContainText(/jeudi 8 octobre 2026 à 0 h 05/i);
  await panel.getByRole("button", { name: "Contrôler maintenant" }).click();
  await expect(panel.getByRole("button", { name: "Contrôle en cours…" })).toBeDisabled();
  // Plus de « rien de nouveau à valider » quand des tarifs viennent d'être
  // ajoutés : le compte rendu dit ce que l'application a repris.
  await expect(panel).toContainText("Contrôle terminé.", { timeout: 20_000 });
  await expect(panel).toContainText("Tarifs ajoutés pour « Paris Photo » : Plein tarif 32,00");
  await expect(panel).toContainText("Nouveauté : « Nouvelle exposition » (Grand Palais).");
  await expect(panel).toContainText(/jeudi 8 octobre 2026 à 16 h 30/i);
  await expect(panel).toContainText("1 mise à jour ajoutée · 1 à valider");
  expect(checkRequested).toBe(true);
});

test("« Liste des raccourcis » ouvre, de n’importe quelle page, la page ou la sous-page qui répond", async ({ page }) => {
  // Une dizaine de raccourcis parcourus l'un après l'autre : plus que la minute ordinaire.
  test.setTimeout(120_000);
  await prepareDemo(page);
  await goToSection(page, "leave");
  const help = page.locator("header.top-header").getByRole("button", { name: "Liste des raccourcis" });
  const sheet = page.getByRole("dialog", { name: "Liste des raccourcis" });
  // Plus de champ de recherche : tous les raccourcis se lisent d'emblée.
  await help.click();
  await expect(sheet.getByRole("list", { name: "Documents" }).getByRole("button")).toHaveCount(5);
  await expect(sheet.getByRole("searchbox")).toHaveCount(0);
  // La feuille monte en glissant : on mesure une fois arrivée, sans quoi
  // deux mesures prises à des instants différents ne se comparent pas.
  await sheet.locator(".help-sheet-panel").evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)));
  // À l'ordinateur, deux colonnes : Documents et Expositions à gauche ; Ma
  // paie, Déclarer puis Mon planning à droite. Sur téléphone, une colonne :
  // Documents, Expositions, Mon planning, Ma paie, Déclarer.
  const listBox = (name: string) => sheet.getByRole("list", { name, exact: true }).boundingBox();
  const [docs, expo, planning, pay, declare] = await Promise.all(
    ["Documents", "Expositions", "Mon planning", "Ma paie", "Déclarer"].map(listBox),
  );
  const bottom = (box: typeof docs) => box!.y + box!.height;
  if ((page.viewportSize()?.width ?? 0) > 720) {
    expect(Math.abs(pay!.y - docs!.y)).toBeLessThanOrEqual(1);
    expect(pay!.x).toBeGreaterThan(docs!.x + docs!.width);
    expect(Math.abs(expo!.x - docs!.x)).toBeLessThanOrEqual(1);
    for (const box of [declare, planning]) expect(Math.abs(box!.x - pay!.x)).toBeLessThanOrEqual(1);
    expect(declare!.y).toBeGreaterThan(bottom(pay));
    expect(planning!.y).toBeGreaterThan(bottom(declare));
    // L'espace sous Expositions reçoit le dessin du Grand Palais : il le
    // comble jusqu'au bas de la colonne de droite, quelle que soit la police
    // (une mesure de l'écart entre les colonnes échouait sur le serveur Linux,
    // dont la police plus large allonge la colonne de droite).
    const artBox = await sheet.locator(".help-sheet-art").boundingBox();
    expect(artBox!.y).toBeGreaterThan(bottom(expo));
    expect(Math.abs(artBox!.x - expo!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(bottom(artBox) - bottom(planning))).toBeLessThanOrEqual(2);
  } else {
    const order = [docs, expo, planning, pay, declare].map((box) => box!.y);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Sur téléphone, pas d'espace vide à remplir : pas de dessin.
    await expect(sheet.locator(".help-sheet-art")).toBeHidden();
  }
  // Une sous-page d'une autre rubrique : les codes radio, dans Contacts.
  await sheet.getByRole("button", { name: /Un code radio d’urgence/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("heading", { name: "Codes urgences radio" })).toBeVisible();
  // L'audioguide de l'exposition des Galeries 3 et 4, quand elle en a un :
  // le QR code et le code d'accès se déplient dans la fenêtre.
  await help.click();
  const audioguide = sheet.getByRole("button", { name: /^Audioguide · / });
  if (await audioguide.count()) {
    await audioguide.click();
    await expect(audioguide).toHaveAttribute("aria-expanded", "true");
    await expect(sheet.getByRole("img", { name: /^QR code de l’audioguide / })).toBeVisible();
    await expect(sheet.locator(".help-sheet-qr-code b")).toHaveText(/^\d+$/);
  }
  await sheet.getByRole("button", { name: "Fermer" }).click();
  await expect(sheet).toBeHidden();
  // La fiche d'expo sans PDF en ligne : le dossier Formulaire Expo.
  await help.click();
  await sheet.getByRole("button", { name: /^Fiche d’expo · / }).click();
  await expect(page.getByRole("heading", { name: "Formulaire Expo" })).toBeVisible();
  // Poser un congé, faire un échange : leurs fenêtres s'ouvrent directement.
  await help.click();
  await sheet.getByRole("button", { name: /^Poser un congé/ }).click();
  await expect(page.getByRole("dialog", { name: "Poser un congé" })).toBeVisible();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: "Fermer" }).click();
  // Le congé choisi, on arrive directement sur les jours du planning.
  await help.click();
  await sheet.getByRole("button", { name: /^Poser un congé/ }).click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels/ }).click();
  await expect(page.locator("#request-panel")).toBeVisible();
  await page.locator("#request-panel").getByRole("button", { name: "Fermer" }).click();
  await help.click();
  await sheet.getByRole("button", { name: /^Échanger un jour avec un collègue/ }).click();
  await expect(page.getByRole("dialog", { name: "Faire un échange" })).toBeVisible();
  await page.getByRole("dialog", { name: "Faire un échange" }).getByRole("button", { name: "Fermer" }).click();
  // Partager mon planning : la liste des collègues du planning partagé.
  await help.click();
  await sheet.getByRole("button", { name: /^Partager mon planning/ }).click();
  await expect(page.getByRole("dialog", { name: "Partager mon planning" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choisir un collègue" })).toBeVisible();
  await page.keyboard.press("Escape");
  // Les 3 groupes de collègues : la fenêtre des groupes du planning partagé.
  await help.click();
  await sheet.getByRole("button", { name: /^Les 3 groupes de collègues/ }).click();
  const groups = page.getByRole("dialog", { name: "Liste des 3 groupes" });
  await expect(groups).toBeVisible();
  await expect(groups.locator(".colleague-group-card")).toHaveCount(3);
  await groups.getByRole("button", { name: "Fermer" }).click();
  await expect(groups).toBeHidden();
  // Un volet de Congés : le CET s'ouvre.
  await help.click();
  await sheet.getByRole("button", { name: /Gérer mon CET/ }).click();
  await expect(page.getByRole("dialog", { name: "Mon CET" })).toBeVisible();
  await closeLeaveTool(page);
  // Les dates d'une exposition : l'onglet « Par espace ».
  await help.click();
  await sheet.getByRole("button", { name: /Les dates d’une exposition/ }).click();
  await expect(page.getByRole("heading", { name: "Choisir un espace" })).toBeVisible();
  // La page descend d'elle-même jusqu'au choix des espaces.
  await expect(page.locator("#grand-palais-spaces")).toBeInViewport();
  // Un onglet des Expos.
  await help.click();
  await sheet.getByRole("button", { name: /Les dates d’inter-expos/ }).click();
  await expect(page.getByRole("heading", { name: "Périodes d’inter-expos" })).toBeVisible();
  // … et jusqu'au détail des expositions et des inter-expos.
  await expect(page.locator("#grand-palais-interexpo")).toBeInViewport();
  // Un écran de Ma paie, et la fenêtre se ferme d'un toucher sur la croix.
  await help.click();
  await sheet.getByRole("button", { name: /Le détail de mes primes/ }).click();
  await expect(page.locator("header.top-header h1")).toHaveText("Ma paie");
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Primes et jours fériés");
  await help.click();
  await sheet.getByRole("button", { name: "Fermer" }).click();
  await expect(sheet).toBeHidden();
});

test("un contrôle du site en maintenance se dit aussitôt, sans rester sur « Lecture en cours »", async ({ page }) => {
  const requestedAt = "2026-10-21T17:46:50.000Z";
  let checkRequested = false;
  await page.route("**/api/gp-program", async (route) => {
    const isPost = route.request().method() === "POST";
    if (isPost) checkRequested = true;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        approved: [],
        pending: [],
        isAdmin: true,
        lastCheckedAt: "2026-10-20T22:05:00.000Z",
        ...(isPost ? { checkRequestedAt: requestedAt } : {}),
        // La fonction d'arrière-plan a noté l'échec : le site répond 503.
        ...(checkRequested && !isPost ? {
          lastCheckFailure: {
            requestedAt,
            at: "2026-10-21T17:46:53.000Z",
            message: "Le site du Grand Palais est indisponible pour le moment (erreur 503, souvent une maintenance) : réessayez plus tard.",
          },
        } : {}),
      }),
    });
  });
  await prepareDemo(page);
  await goToSection(page, "program");
  const panel = page.locator(".grand-palais-check-panel");
  await panel.getByRole("button", { name: "Contrôler maintenant" }).click();
  await expect(panel).toContainText("Lecture en cours");
  // La première relecture vient après 4 s : bien avant l'abandon à 4 min.
  await expect(panel.getByRole("alert")).toContainText("erreur 503, souvent une maintenance", { timeout: 10_000 });
  await expect(panel).not.toContainText("Lecture en cours");
  await expect(panel.getByRole("button", { name: "Contrôler maintenant" })).toBeEnabled();
});

test("un férié travaillé propose prime seule, prime + récup ou un échange avec le bon groupe", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "pay");
  await page.getByRole("button", { name: /Primes et jours fériés/ }).click();
  const holidayCard = page.locator(".allowance-card").filter({ hasText: /Jours fériés 20\d\d/ });
  // Les primes se chargent à part : la carte doit être là avant de regarder
  // si les choix sont déjà ouverts.
  await expect(holidayCard).toBeVisible();
  const options = holidayCard.locator(".holiday-pay-options").first();
  // Un férié encore à décider montre les trois choix ; sinon, un clic sur le
  // montant les ouvre directement.
  if (!(await options.isVisible())) await holidayCard.locator(".holiday-pay-amount").first().click();
  await expect(options.getByRole("button")).toHaveText([/Prime seule/, /Prime \+ récup/, /Échanger/]);
  const givenName = (await holidayCard.locator("tr:not(.holiday-pay-options-row) th").first().evaluate((node) => node.firstChild?.textContent || "")).trim();
  await options.getByRole("button", { name: /Échanger/ }).click();
  const dialog = page.getByRole("dialog", { name: "Faire un échange" });
  await expect(dialog.locator(".xch-steps")).toContainText(/En repos ce jour-là : groupes? [13]/);
  // En retour, la liste des fériés de l'année que le collègue travaille.
  await expect(dialog.getByText("Son férié", { exact: true })).toBeVisible();
  await dialog.getByPlaceholder("Prénom et/ou nom").fill("Camille");
  // Le férié venu de Ma paie reste choisi dans la liste des vôtres.
  await expect(dialog.getByRole("radiogroup", { name: "Choisir le férié que vous cédez" }).getByRole("radio", { checked: true })).toContainText(givenName);
  const returnList = dialog.getByRole("radiogroup", { name: "Choisir le férié du cycle du collègue" });
  const firstReturn = returnList.getByRole("radio").first();
  const returnedName = (await firstReturn.locator("strong").textContent())!.trim();
  await firstReturn.click();
  await expect(firstReturn).toHaveAttribute("aria-checked", "true");
  // Un férié cédé ouvre l'onglet des fériés.
  await expect(dialog.getByRole("tab", { name: "Jour férié" })).toHaveAttribute("aria-selected", "true");
  await setExchangeHours(dialog);
  await dialog.getByRole("button", { name: "Valider l’échange" }).click();
  await expect(page).toHaveURL(/\/formulaire\/index\.html/);
  await page.goBack();
  await goToSection(page, "pay");
  await page.getByRole("button", { name: /Primes et jours fériés/ }).click();
  // La paie : le férié cédé disparaît, le férié repris apparaît.
  await expect(holidayCard.locator("tr").filter({ hasText: returnedName })).toHaveCount(1);
  await expect(holidayCard.locator("tr").filter({ hasText: givenName })).toHaveCount(0);
});

/** Le profil d'un agent qui a posé 20 CA en 2026 et suit son CET (solde de
 *  5 jours), ne l'a pas encore renseigné (`withAccount` à faux), ou a répondu
 *  « Je n'ai pas de CET » ("declined"). */
function dismissHomeSetup(page: Page) {
  return page.addInitScript(() => {
    localStorage.setItem("planning:setup-dismissed-v1:demo", JSON.stringify(["planning-group", "pay-profile", "holiday-choice", "payslip-upload"]));
  });
}

function seedCetProfile(page: Page, withAccount: boolean | "declined" = true) {
  return page.addInitScript((account) => {
    localStorage.setItem("planning:setup-dismissed-v1:demo", JSON.stringify(["planning-group", "pay-profile", "holiday-choice", "payslip-upload"]));
    localStorage.setItem("planning:e2e-pay-profile", JSON.stringify({
      fullName: "",
      group: "2",
      signature: "",
      manualAdjustments: { "2026": { annualUsed: 20, rttUsed: 0, fractionUsed: 0, sundayLeaveJanJun: 0, sundayLeaveJulSep: 0, sundayLeaveOctNov: 0, sundayLeaveDec: 0 } },
      ...(account ? { cetAccount: { enabled: account === true, employer: "public-establishment", employerName: "Centre Pompidou", category: "C", workRule: "visitor_service", hasOneYearService: true, isTrainee: false, openedOn: "", initialBalance: 5, legacyCap70: false, operations: [] } } : {}),
    }));
  }, withAccount);
}

test("l’application restée ouverte depuis la veille montre le rappel du CET dès minuit le 15 novembre", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-11-14T23:58:00") });
  await dismissHomeSetup(page);
  await prepareDemo(page);
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  const reminder = page.getByRole("complementary", { name: "Avez-vous un CET ?" });
  await expect(reminder).toHaveCount(0);
  // Sans rechargement : le jour change à minuit et le rappel s'ouvre.
  await page.clock.fastForward("03:00");
  await expect(reminder).toBeVisible();
  await expect(reminder).toContainText("CET · jusqu’au 31 décembre");
});

test("du 15 novembre au 31 décembre, l’accueil rappelle l’alimentation du CET et ouvre son formulaire", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-20T10:00:00"));
  await seedCetProfile(page);
  await prepareDemo(page);
  const reminder = page.getByRole("complementary", { name: /^Vous pouvez verser jusqu’à 20\sjours$/ });
  await expect(reminder).toContainText("CET · jusqu’au 31 décembre");
  await expect(reminder.locator(".cet-journey [aria-current=step]")).toContainText("Demande");
  await expect(reminder.locator(".cet-window-reminder-sources")).toHaveText(/^à prendre parmi\s*9\s*CA\s*15\s*RTT\s*2\s*jours de fractionnement$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // « Préparer ma demande » : Congés, Mon CET dans sa fenêtre, son formulaire
  // d'alimentation par-dessus. Échap ne referme que le formulaire, puis la
  // fenêtre ; le menu des trois tuiles revient.
  await reminder.getByRole("button", { name: "Préparer ma demande" }).click();
  const form = page.getByRole("dialog", { name: "Alimenter ou indemniser mon CET" });
  await expect(form).toBeVisible();
  // « Mon CET » exact : le titre du formulaire se termine par les mêmes mots.
  const cetWindow = page.getByRole("dialog", { name: "Mon CET", exact: true });
  await expect(cetWindow).toHaveCount(1);
  await expect(form.getByRole("button", { name: "Fermer" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(cetWindow).toBeVisible();
  await expect(cetWindow.getByRole("button", { name: "Retour" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cetWindow).toHaveCount(0);
  await expect(page.locator("button.leave-tool-tile")).toHaveCount(3);
  // « Plus tard » replie la carte en bandeau qui défile, qui reste après un
  // rechargement ; touché, le bandeau redéplie la carte et lui passe la main.
  await goToSection(page, "home");
  await reminder.getByRole("button", { name: "Plus tard" }).click();
  await expect(reminder).toHaveCount(0);
  const ribbon = page.getByRole("button", { name: /^L’alimentation du CET est ouverte jusqu’au 31 décembre\. Vous pouvez verser jusqu’à 20\sjours\./ });
  await expect(ribbon).toBeFocused();
  await expect(ribbon.locator(".cet-ticker-track")).toHaveCSS("animation-name", "cet-ticker");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  await expect(reminder).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // « Réduire les animations » : le texte ne défile plus.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(ribbon.locator(".cet-ticker-track")).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await ribbon.click();
  await expect(reminder.getByRole("button", { name: "Préparer ma demande" })).toBeFocused();
  await expect(ribbon).toHaveCount(0);
});

test("le rappel du CET guide de la question au solde puis à la demande, sans quitter l’accueil", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-20T10:00:00"));
  await seedCetProfile(page, false);
  await prepareDemo(page);
  const question = page.getByRole("complementary", { name: "Avez-vous un CET ?" });
  await expect(question.locator(".cet-journey [aria-current=step]")).toContainText("Votre CET");
  const yes = question.getByRole("button", { name: "Oui", exact: true });
  await yes.click();
  // « Oui » : le solde se saisit dans la carte, la main sur le champ.
  const balance = page.getByRole("complementary", { name: "Quel est son solde ?" });
  const field = balance.getByRole("spinbutton", { name: "Solde du CET, en jours" });
  await expect(field).toBeFocused();
  await expect(balance.locator(".cet-journey [aria-current=step]")).toContainText("Son solde");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // « Retour » ramène à la question, la main sur « Oui ».
  await balance.getByRole("button", { name: "‹ Retour" }).click();
  await expect(yes).toBeFocused();
  await yes.click();
  // Un solde vide est refusé sur place ; le solde du relevé est enregistré.
  await balance.getByRole("button", { name: "Valider" }).click();
  await expect(balance.getByRole("alert")).toHaveText("Indiquez un solde officiel en jours entiers, entre 0 et 200.");
  await field.fill("12");
  await balance.getByRole("button", { name: "Valider" }).click();
  // Avec 12 jours déjà sur le CET, la demande de l'année en admet 13.
  const open = page.getByRole("complementary", { name: /^Vous pouvez verser jusqu’à 13\sjours$/ });
  await expect(open.locator(".cet-journey li.done")).toHaveCount(2);
  await expect(open.getByRole("button", { name: "Préparer ma demande" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Mon CET suit le même solde.
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mon CET");
  await expect(page.locator(".cet-balance-main")).toContainText("12");
});

test("« Oui » touché juste après un rendu de l’appli donne quand même la main au champ du solde", async ({ page }) => {
  // Le 23 novembre 2026, le parcours précédent a échoué une fois sur
  // ordinateur : le champ du solde affiché, sans la main. React termine les
  // effets d'un rendu de l'appli avant de traiter le geste ; l'un d'eux
  // consommait la consigne quand le champ n'existait pas encore. Ici, un rendu
  // (le passage hors connexion) puis « Oui » touché dès que ce rendu a modifié
  // la page, avant ses effets : le cas devient systématique.
  await page.clock.setFixedTime(new Date("2026-11-20T10:00:00"));
  await seedCetProfile(page, false);
  await prepareDemo(page);
  const question = page.getByRole("complementary", { name: "Avez-vous un CET ?" });
  await expect(question.getByRole("button", { name: "Oui", exact: true })).toBeVisible();
  const clicked = await page.evaluate(() => new Promise<string>((resolve) => {
    const yes = [...document.querySelectorAll<HTMLButtonElement>(".cet-window-reminder-go")].find((button) => button.textContent === "Oui");
    if (!yes) return resolve("pas de bouton Oui");
    const giveUp = window.setTimeout(() => { observer.disconnect(); resolve("aucun rendu de l’appli"); }, 3000);
    const observer = new MutationObserver(() => {
      observer.disconnect();
      window.clearTimeout(giveUp);
      yes.click();
      resolve("touché");
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    window.dispatchEvent(new Event("offline"));
  }));
  expect(clicked).toBe("touché");
  const field = page.getByRole("complementary", { name: "Quel est son solde ?" }).getByRole("spinbutton", { name: "Solde du CET, en jours" });
  await expect(field).toBeVisible();
  await expect(field).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
});

test("en fin d’année, un CET non renseigné reste rappelé jusqu’à « Non », qui le fait taire pour l’année", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-27T10:00:00"));
  await dismissHomeSetup(page);
  await prepareDemo(page);
  const reminder = page.getByRole("complementary", { name: "Avez-vous un CET ?" });
  await expect(reminder.locator(".step-label.urgent")).toHaveText("CET · plus que 5 jours");
  // « Pas encore » : la demande d'ouverture de Mon CET.
  await reminder.getByRole("button", { name: "Demander l’ouverture" }).click();
  const opening = page.getByRole("dialog", { name: "Ouvrir mon compte épargne-temps" });
  await expect(opening).toBeVisible();
  await opening.getByRole("button", { name: "Fermer" }).click();
  await goToSection(page, "home");
  // « Non » demande confirmation ; « Annuler » ramène à la question.
  await reminder.getByRole("button", { name: "Non, je n’ai pas de CET" }).click();
  const decline = page.getByRole("complementary", { name: "Vous n’avez pas de CET ?" });
  await expect(decline.locator("p")).toHaveText([
    "Si vous confirmez, ce rappel ne s’affichera plus avant le 15 novembre 2027.",
    "Vous pourrez quand même ouvrir un CET à tout moment de l’année, depuis Congés › Mon CET.",
  ]);
  // Chaque bouton dit ce qu'il fait ; « Revenir à la question » ramène à la question.
  await expect(decline.getByRole("button", { name: /^Confirmer\s:\sje n’ai pas de CET$/ })).toBeFocused();
  await decline.getByRole("button", { name: "‹ Revenir à la question" }).click();
  await expect(reminder.getByRole("button", { name: "Oui", exact: true })).toBeFocused();
  await reminder.getByRole("button", { name: "Non, je n’ai pas de CET" }).click();
  await decline.getByRole("button", { name: /^Confirmer\s:\sje n’ai pas de CET$/ }).click();
  await expect(decline).toHaveCount(0);
  await expect(reminder).toHaveCount(0);
  await expect(page.getByText("C’est noté : ce rappel reviendra le 15 novembre 2027. Pour ouvrir un CET : Congés › Mon CET.")).toBeVisible();
  // L'année du « Non » est retenue sur l'appareil : le rappel revient l'an prochain.
  expect(await page.evaluate(() => localStorage.getItem("planning:cet-reminder-no"))).toBe("2026");
  // Mon CET rappelle la réponse et montre les deux suites : demander
  // l'ouverture, ou indiquer le solde d'un CET déjà ouvert.
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mon CET");
  await expect(page.locator(".cet-heading")).toContainText("Vous avez répondu « Je n’ai pas de CET »");
  await expect(page.locator(".cet-declined")).toContainText("Pour ouvrir un CET, faites la demande d’ouverture ci-dessous. Si vous en avez déjà un, indiquez le solde de votre relevé RH");
  await expect(page.getByRole("button", { name: "Faire une demande d’ouverture" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mes droits sont déjà ouverts" })).toBeVisible();
});

test("sans CET, l’accueil repose la question chaque année et mène à la demande d’ouverture", async ({ page }) => {
  // Un compte qui a répondu « Je n'ai pas de CET » : avant, plus rien ne lui
  // proposait d'en ouvrir un.
  await page.clock.setFixedTime(new Date("2026-11-20T10:00:00"));
  await seedCetProfile(page, "declined");
  await prepareDemo(page);
  const reminder = page.getByRole("complementary", { name: "Avez-vous un CET ?" });
  await expect(reminder.getByRole("button", { name: "Oui", exact: true })).toBeVisible();
  await expect(reminder.getByRole("button", { name: "Non, je n’ai pas de CET" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // « Pas encore » : Congés, Mon CET dans sa fenêtre, la demande d'ouverture par-dessus.
  await reminder.getByRole("button", { name: "Demander l’ouverture" }).click();
  const opening = page.getByRole("dialog", { name: "Ouvrir mon compte épargne-temps" });
  await expect(opening).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Mon CET", exact: true })).toHaveCount(1);
  await opening.getByRole("button", { name: "Fermer" }).click();
  await goToSection(page, "home");
  // « Non », confirmé : le rappel se tait, et le reste après un rechargement.
  await reminder.getByRole("button", { name: "Non, je n’ai pas de CET" }).click();
  await page.getByRole("complementary", { name: "Vous n’avez pas de CET ?" }).getByRole("button", { name: "Confirmer" }).click();
  await expect(reminder).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  await expect(page.locator(".cet-window-reminder, .cet-ticker")).toHaveCount(0);
  // L'année suivante, la question revient.
  await page.clock.setFixedTime(new Date("2027-11-20T10:00:00"));
  await page.reload();
  await expect(reminder.getByRole("button", { name: "Demander l’ouverture" })).toBeVisible();
});

test("les contacts proposent un bouton Copier et le bouton Retour en haut remonte au-dessus du dock", async ({ page }) => {
  await prepareDemo(page);
  const topBtn = page.getByRole("button", { name: "Revenir en haut de la page" });
  await expect(topBtn).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(topBtn).toBeVisible();
  const [btnBox, dockBox, cleanupBox] = await Promise.all([
    topBtn.boundingBox(),
    page.locator(".section-dock").boundingBox(),
    page.locator(".calendar-bulk-delete-below").boundingBox(),
  ]);
  expect(btnBox!.y + btnBox!.height).toBeLessThanOrEqual(dockBox!.y);
  if (cleanupBox) expect(cleanupBox.y + cleanupBox.height).toBeLessThanOrEqual(btnBox!.y + 1);
  await topBtn.click();
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(0);

  await goToSection(page, "documents");
  await page.getByRole("tab", { name: /Contacts/ }).click();
  await page.getByRole("button", { name: /Contacts GP‑RMN/ }).click();
  const copyBtn = page.locator(".contact-copy-btn").first();
  await expect(copyBtn).toBeVisible();
  await copyBtn.click();
  await expect(copyBtn).toHaveClass(/copied/);
});

test("quand la mise en route est ouverte sur l’accueil, elle reste déployée et le rappel du CET se replie en bandeau", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-20T10:00:00"));
  await prepareDemo(page);
  const setup = page.locator(".home-setup-checklist");
  await expect(setup.getByRole("heading", { name: "Mise en route" })).toBeVisible();
  const ribbon = page.locator(".cet-ticker");
  const reminder = page.getByRole("complementary", { name: "Avez-vous un CET ?" });
  await expect(ribbon).toBeVisible();
  await expect(reminder).toHaveCount(0);
  // Toucher le bandeau déplie la carte du CET pour cette visite.
  await ribbon.click();
  await expect(reminder).toBeVisible();
  await expect(reminder.getByRole("button", { name: "Oui", exact: true })).toBeFocused();
  // Une fois la mise en route écartée, le rappel du CET se déploie tout seul.
  await page.reload();
  await expect(ribbon).toBeVisible();
  for (let i = 0; i < 4 && (await setup.count()) > 0; i++) {
    await setup.locator(".home-setup-skip").click();
  }
  await expect(setup).toHaveCount(0);
  await expect(reminder).toBeVisible();
  await expect(ribbon).toHaveCount(0);
});

test("l’accueil annonce une exposition la veille de son ouverture, puis une semaine avant sa fin", async ({ page }) => {
  // Demandes de l'administrateur, le 21 novembre 2026 : pour tous les comptes,
  // dans les galeries, au Palais des enfants et dans la Nef ; un simple
  // « Compris » fait disparaître le message. En démo, « ?date-expo= » fixe le
  // jour.
  await prepareDemo(page);
  await page.goto("/?local-test=1&date-expo=2026-12-01");
  // Une fenêtre, qui s'ouvre sur l'accueil et prend la main.
  const notice = page.getByRole("dialog", { name: "Expositions" });
  await expect(notice.locator("strong")).toHaveText(["Ouverture demain"]);
  await expect(notice.locator("li span")).toHaveText(["Galerie 7 · Le Musée Imaginaire d’Oli"]);
  await expect(notice.locator("small")).toHaveText(["Jusqu’au 21 février 2027"]);
  // La fenêtre tient dans l'écran ; son seul bouton, sous le doigt, a la main.
  const understood = notice.getByRole("button", { name: "Compris" });
  await expect(understood).toBeFocused();
  await expect(notice.getByRole("button")).toHaveCount(1);
  const [noticeBox, buttonBox] = await Promise.all([notice.boundingBox(), understood.boundingBox()]);
  expect(noticeBox!.x).toBeGreaterThanOrEqual(0);
  expect(noticeBox!.x + noticeBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect(buttonBox!.height).toBeGreaterThanOrEqual(44);
  await understood.click();
  await expect(notice).toHaveCount(0);
  // La fenêtre refermée, l'accueil reprend la main.
  await page.getByRole("button", { name: "Congés", exact: true }).first().click({ trial: true });
  // « Compris » est retenu : le jour de l'ouverture, la Galerie 7 ne revient
  // pas. Seule s'annonce la Nef, qui ouvre le lendemain pour deux jours : un
  // salon d'une semaine ou moins dit combien de jours il reste ouvert.
  expect(await page.evaluate(() => localStorage.getItem("planning:expo-notices-seen-v1:demo")))
    .toBe('["opening:gallery7:2026-12-02:musee imaginaire oli"]');
  await page.goto("/?local-test=1&date-expo=2026-12-02");
  await expect(notice.locator("strong")).toHaveText(["Ouverture demain"]);
  await expect(notice.locator("li span")).toHaveText(["Nef · Adopt AI"]);
  await expect(notice.locator("small")).toHaveText(["Ouvert 2 jours, jusqu’au vendredi 4 décembre"]);
  // Ce salon n'a pas de message de fin : son dernier jour, rien.
  await page.goto("/?local-test=1&date-expo=2026-12-04");
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(notice).toHaveCount(0);
  // La fin des Galeries 3 et 4 s'annonce sept jours avant ; un compte invité
  // la voit aussi.
  await page.goto("/?local-test=1&preview-feedback-role=user&date-expo=2027-01-10");
  await expect(notice.locator("strong")).toHaveText(["Fermeture dans 7 jours"]);
  await expect(notice.locator("li span")).toHaveText(["Galeries 3 et 4 · Cezanne et nous"]);
  await expect(notice.locator("small")).toHaveText(["Dernier jour : dimanche 17 janvier"]);
  // Non lu, le message revient chaque jour, avec le nombre de jours restants
  // recalculé.
  await page.goto("/?local-test=1&date-expo=2027-01-11");
  await expect(notice.locator("strong")).toHaveText(["Fermeture dans 6 jours"]);
  await page.goto("/?local-test=1&date-expo=2027-01-13");
  await expect(notice.locator("strong")).toHaveText(["Fermeture dans 4 jours"]);
  // Dès « Compris », il n'apparaît plus : ni le lendemain, ni la veille de la
  // fin, ni le dernier jour. Échap presse le bouton.
  await expect(understood).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(notice).toHaveCount(0);
  for (const day of ["2027-01-14", "2027-01-16", "2027-01-17"]) {
    await page.goto(`/?local-test=1&date-expo=${day}`);
    await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(notice).toHaveCount(0);
  }
  // La Galerie 6.1 n'existe que dans ce que l'administrateur a validé dans la
  // veille du site officiel : le message lit ce programme-là.
  await page.route("**/api/gp-program", (route) => route.fulfill({ json: {
    approved: [{ id: "gp-61", title: "Gilles Caron. J’ai voulu voir", startDate: "2027-05-11", endDate: "2027-07-24", url: "https://www.grandpalais.fr/fr/programme/gilles-caron", venueKey: "other:galerie-6-1", venueLabel: "Galerie 6.1" }],
    pending: [],
    isAdmin: false,
  } }));
  await page.goto("/?local-test=1&date-expo=2027-05-10");
  await expect(notice.locator("li span")).toHaveText(["Galerie 6.1 · Gilles Caron. J’ai voulu voir"]);
  await expect(notice.locator("strong")).toHaveText(["Ouverture demain"]);
  await expect(notice.locator("small")).toHaveText(["Jusqu’au 24 juillet 2027"]);
});

test("« Compris » sur une annonce d’exposition est retenu par le compte, d’un appareil à l’autre", async ({ page }) => {
  // Un vrai compte (hors démo), la veille de l'ouverture de la Galerie 7 ; le
  // serveur simulé garde la réponse d'une visite à l'autre.
  const today = new Date("2026-12-01T10:00:00");
  await page.clock.setFixedTime(today);
  const exp = Math.floor(today.getTime() / 1000) + 3600;
  const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url({ sub: "u-expo", email: "agent@example.test", exp })}.signature`;
  await page.addInitScript(({ accessToken, expiresAt }) => {
    localStorage.setItem("gotrue.user", JSON.stringify({
      id: "u-expo",
      email: "agent@example.test",
      url: `${location.origin}/.netlify/identity`,
      audience: "",
      token: { access_token: accessToken, token_type: "bearer", expires_in: 3600, refresh_token: "r1", expires_at: expiresAt * 1000 },
    }));
    localStorage.setItem("planning:install-notice-dismissed-v1", "1");
    // Sur le serveur des parcours, la fenêtre ne s'ouvre qu'à la demande.
    localStorage.setItem("planning:e2e-expo-notices", "1");
    document.cookie = `nf_jwt=${accessToken}; path=/`;
  }, { accessToken: token, expiresAt: exp });
  let profile: Record<string, unknown> = { full_name: "Agent", group: "2", signature: "", status: "fonctionnaire", work_quota: "full" };
  const saves: unknown[] = [];
  let slowServer = false;
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: { error: "Indisponible" } }));
  await page.route("**/api/calendar", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") {
      if (slowServer) await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fulfill({ json: { email: "agent@example.test", entries: [], form_profile: profile } });
      return;
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    if (body.action === "save-form-profile" && body.expoNoticesSeen) {
      saves.push(body.expoNoticesSeen);
      profile = { ...profile, expo_notices_seen: body.expoNoticesSeen };
    }
    await route.fulfill({ json: { ok: true, form_profile: profile } });
  });
  await page.goto("/");
  const notice = page.locator(".expo-notices");
  await expect(notice.locator("strong")).toHaveText(["Ouverture demain"]);
  await expect(notice.locator("li span")).toHaveText(["Galerie 7 · Le Musée Imaginaire d’Oli"]);
  await notice.getByRole("button", { name: "Compris" }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => saves).toEqual([["opening:gallery7:2026-12-02:musee imaginaire oli"]]);
  // Sur un autre appareil, qui n'a rien retenu lui-même, le compte suffit : le
  // message ne revient pas, et rien n'est renvoyé au serveur. Cet appareil
  // ouvre sur sa copie gardée, d'avant « Compris », et le serveur tarde : la
  // fenêtre attend sa réponse au lieu de s'ouvrir pour se refermer seule.
  await page.evaluate(() => {
    localStorage.removeItem("planning:expo-notices-seen-v1:agent@example.test");
    const snapshot = JSON.parse(localStorage.getItem("planning:calendar-snapshot-v1")!);
    delete snapshot.data.form_profile.expo_notices_seen;
    localStorage.setItem("planning:calendar-snapshot-v1", JSON.stringify(snapshot));
  });
  slowServer = true;
  await page.reload();
  await expect(page.getByRole("heading", { name: "Aujourd’hui" })).toBeVisible();
  // Un relevé sur l'instant, sans attendre : une fenêtre ouverte puis
  // refermée passerait sinon inaperçue.
  for (let check = 0; check < 4; check++) {
    await page.waitForTimeout(250);
    expect(await notice.count()).toBe(0);
  }
  await page.waitForLoadState("networkidle");
  await expect(notice).toHaveCount(0);
  expect(saves).toHaveLength(1);
});

test("la fenêtre de pose de congé et l’annulation sélective du mois fonctionnent de bout en bout", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00"));
  await prepareDemo(page);
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  await page.getByRole("dialog", { name: "Poser un congé" }).getByRole("button", { name: /^Congés annuels / }).click();

  const request = page.locator("#request-panel");
  await expect(request).toBeVisible();
  // Sélection de 3 journées travaillées + retrait dans le détail + demi-journée désélectionnable.
  await pickWorkDay(page, 0);
  await pickWorkDay(page, 1);
  await pickWorkDay(page, 2);
  await expect(request.locator(".lrw-detail-toggle")).toContainText("3 dates choisies");
  const detail = await openRequestDetail(request);
  await expect(detail.locator(".lrw-chip")).toHaveCount(3);
  await detail.locator(".lrw-chip button").first().click();
  await expect(detail.locator(".lrw-chip")).toHaveCount(2);
  await request.getByRole("button", { name: "Tout effacer" }).click();
  await expect(request.locator(".lrw-cta")).toBeDisabled();

  // Un CA Matin se désélectionne bien au second toucher.
  await chooseRequestDuration(request, "Matin");
  await pickWorkDay(page, 0);
  await expect(request.locator(".lrw-detail-toggle")).toContainText("1 date choisie");
  await pickWorkDay(page, 0);
  await expect(request.locator(".lrw-cta")).toBeDisabled();

  // Enregistrement de 2 CA + 1 RTT dans le mois puis annulation sélective multi-périodes.
  await chooseRequestDuration(request, "Journée");
  await pickWorkDay(page, 0);
  await pickWorkDay(page, 1);
  await chooseRequestType(request, /^RTT/);
  await pickWorkDay(page, 4);
  const pdfSwitch = request.getByRole("switch", { name: /Préparer le formulaire PDF/ });
  await expect(pdfSwitch).toHaveAttribute("aria-checked", "true");
  await expect(pdfSwitch).toContainText("Feuille officielle préremplie + ajout au planning");
  await expect(request.locator(".lrw-cta")).toContainText("Préparer le formulaire");
  await pdfSwitch.click();
  await expect(pdfSwitch).toHaveAttribute("aria-checked", "false");
  await expect(pdfSwitch).toContainText("Désactivé · enregistrement sur le planning seul");
  await expect(request.locator(".lrw-cta")).toContainText("Enregistrer au planning");
  await request.locator(".lrw-cta").click();
  await expect(page.locator(".month-card .day.leave-day")).toHaveCount(3);

  // Ouvrir le 1er jour posé, cliquer Annuler le congé : tous les jours posés du mois sont proposés.
  await page.locator(".month-card .day.leave-day").first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Annuler le congé" }).click();
  const deleteDialog = page.getByRole("alertdialog", { name: "Annuler cette période ?" });
  await expect(deleteDialog).toContainText("Tous vos congés posés en décembre 2026");
  await expect(deleteDialog.locator(".delete-period-day")).toHaveCount(3);
  // 1er jour déjà sélectionné ; on ajoute le 3e (RTT) pour annuler 2 journées sur 2 blocs distincts.
  await deleteDialog.locator(".delete-period-day").last().click();
  await deleteDialog.getByRole("button", { name: "Annuler 2 journées" }).click();
  await expect(page.locator(".month-card .day.leave-day")).toHaveCount(1);
});

test("reprendre mes absences précédentes règle les compteurs au bouton, résume en direct et met à jour le bouton Congés", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  const trigger = page.locator(".manual-adjustments-trigger");
  await expect(trigger).toContainText("Configurer");
  await trigger.click();

  const dialog = page.getByRole("dialog", { name: /^Absences déjà prises en \d{4}$/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Tout remettre à 0" })).toHaveCount(0);

  // Boutons + sur Congés annuels (pas 0,5) et Janvier à juin (pas 1).
  const addCa = dialog.getByRole("button", { name: "Ajouter 0,5 jour de Congés annuels" });
  await addCa.click();
  await addCa.click();
  await addCa.click();
  await dialog.getByRole("button", { name: "Ajouter 1 dimanche de janvier à juin" }).click();
  await expect(dialog.locator(".manual-adjustments-live")).toContainText("1,5 jour de congé · 1 dimanche");

  // Remise à zéro en un geste.
  await dialog.getByRole("button", { name: "Tout remettre à 0" }).click();
  await expect(dialog.locator(".manual-adjustments-live")).toHaveCount(0);

  // Saisie puis enregistrement : le bouton sur Congés reflète les jours et dimanches repris.
  await addCa.click();
  await addCa.click();
  await dialog.getByRole("button", { name: "Ajouter 1 jour de RTT" }).click();
  await dialog.getByRole("button", { name: "Ajouter 1 dimanche de juillet à septembre" }).click();
  await dialog.getByRole("button", { name: "Enregistrer et recalculer" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toContainText("2 j · 1 dimanche");
  // Les trois anneaux (CA, RTT, Fract.) restent parfaitement alignés même quand seule une partie porte « sans date ».
  const ringTops = await page.locator(".leave-balance-stock .leave-balance-ring").evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().top),
  );
  expect(ringTops).toHaveLength(3);
  expect(Math.max(...ringTops) - Math.min(...ringTops)).toBeLessThanOrEqual(1);
});

test("sur mobile étroit, la légende à 4 parts (avec titres repas) ne décale pas les montants de Ma paie", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00"));
  await prepareCompletePayDemo(page);
  await goToSection(page, "pay");
  await page.locator(".pay-bulletin-shortcut", { hasText: "Titres repas" }).click();
  const mealScreen = page.getByRole("region", { name: "Mes titres repas" });
  await mealScreen.getByRole("radio", { name: /^10,30/ }).click();
  await mealScreen.getByRole("radio", { name: /^18 par mois/ }).click();
  await mealScreen.getByRole("button", { name: "Enregistrer" }).click();
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();

  const legendItems = page.locator(".pay-bulletin-legend li");
  await expect(legendItems).toHaveCount(4);
  const overflow = await page.evaluate(() => {
    const screen = document.querySelector(".pay-app-screen")?.getBoundingClientRect();
    const hero = document.querySelector(".pay-bulletin-hero")?.getBoundingClientRect();
    const lines = document.querySelector(".pay-bulletin-lines")?.getBoundingClientRect();
    const maxVal = Math.max(
      ...[...document.querySelectorAll(".pay-bulletin-line-value, .pay-bulletin-group-head b")].map(
        (el) => el.getBoundingClientRect().right,
      ),
    );
    return {
      screenRight: screen?.right ?? 0,
      heroRight: hero?.right ?? 0,
      linesRight: lines?.right ?? 0,
      maxVal,
    };
  });
  expect(overflow.heroRight).toBeLessThanOrEqual(overflow.screenRight + 1);
  expect(overflow.linesRight).toBeLessThanOrEqual(overflow.screenRight + 1);
  expect(overflow.maxVal).toBeLessThanOrEqual(overflow.linesRight + 1);
});

test("le formulaire d’alimentation CET enregistre aussi dans Mon CET, déduit les soldes 2026 et reste juste même sur 2027", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T10:00:00"));
  await page.addInitScript(() => {
    localStorage.setItem("planning:setup-dismissed-v1:demo", JSON.stringify(["planning-group", "pay-profile", "holiday-choice", "payslip-upload"]));
    localStorage.setItem("planning:e2e-pay-profile", JSON.stringify({
      fullName: "Jauris Martin",
      group: "2",
      signature: "",
      manualAdjustments: { "2026": { annualUsed: 20, rttUsed: 12, fractionUsed: 2, sundayLeaveJanJun: 0, sundayLeaveJulSep: 0, sundayLeaveOctNov: 0, sundayLeaveDec: 0 } },
      cetAccount: {
        enabled: true,
        employer: "public-establishment",
        employerName: "Centre Pompidou",
        category: "C",
        workRule: "visitor_service",
        hasOneYearService: true,
        isTrainee: false,
        openedOn: "",
        initialBalance: 15,
        legacyCap70: false,
        operations: [],
      },
    }));
  });
  await prepareDemo(page);
  await goToSection(page, "leave");

  // Basculer Mes soldes de congés sur 2027 ne casse plus la simulation 2026 de Mon CET.
  await page.getByRole("button", { name: "Choisir l’année des absences" }).click();
  await page.getByRole("option", { name: "2027" }).click();
  await openLeaveTool(page, "Mon CET");
  await expect(page.locator(".cet-deposit-preview")).toContainText("Simulation 2026");
  await expect(page.locator(".cet-deposit-preview")).toContainText("Vous avez pris au moins 18 CA");
  await expect(page.locator(".cet-deposit-preview")).not.toContainText("Il manque");

  // Remplir le formulaire (8 jours versés = 3 RTT + 5 CA, 3 indemnisés → 20 conservés) et enregistrer dans Mon CET.
  await page.getByRole("button", { name: "Remplir alimentation / indemnisation" }).click();
  const form = page.getByRole("dialog", { name: "Alimenter ou indemniser mon CET" });
  await form.getByLabel("Groupe / catégorie").selectOption("Catégorie C");
  await form.getByLabel("Jours à verser").fill("8");
  await form.getByLabel("Jours à indemniser (83 € bruts/jour)").fill("3");
  await expect(form.getByLabel("Jours à conserver sur le CET")).toHaveValue("20");
  await expect(form.getByLabel(/Enregistrer aussi dans Mon CET/)).toBeChecked();
  await expect(form.getByLabel(/RTT versés/)).toHaveValue("3");
  await expect(form.getByLabel(/CA versés/)).toHaveValue("5");

  const downloadPromise = page.waitForEvent("download");
  await form.getByRole("button", { name: "Télécharger le formulaire rempli" }).click();
  await downloadPromise;
  await expect(form).toContainText("Votre alimentation 2026 est déjà enregistrée dans Mon CET.");
  await form.getByRole("button", { name: "Fermer" }).click();

  // Solde suivi = 15 + 8 - 3 = 20 jours ; historique contient les alimentations et l'indemnisation.
  await expect(page.locator(".cet-balance-main")).toContainText("20");
  await expect(page.locator(".cet-history")).toContainText("Alimentation");
  await expect(page.locator(".cet-history")).toContainText("Indemnisation");

  // Rouvrir le formulaire après enregistrement conserve les soldes d'avant versement sans bloquer.
  await page.getByRole("button", { name: "Remplir alimentation / indemnisation" }).click();
  await expect(form.getByLabel("Solde CA + fractionnement")).toHaveValue("9");
  await expect(form.getByLabel("Solde RTT")).toHaveValue("3");
  await expect(form.getByLabel("Jours à verser")).toHaveValue("8");
  await expect(form.getByLabel("Jours à indemniser (83 € bruts/jour)")).toHaveValue("3");
  await expect(form.getByLabel("Jours à conserver sur le CET")).toHaveValue("20");
  await form.getByRole("button", { name: "Fermer" }).click();

  // Revenir sur les soldes 2026 : les 5 CA et 3 RTT déposés sont immédiatement déduits et signalés.
  await closeLeaveTool(page);
  await page.getByRole("button", { name: "Choisir l’année des absences" }).click();
  await page.getByRole("option", { name: "2026" }).click();
  const annualCard = page.locator("button.annual.leave-balance-stock");
  await expect(annualCard).toContainText("4");
  await expect(annualCard).toContainText("5 versés au CET");
  const rttCard = page.locator("button.rtt.leave-balance-stock");
  await expect(rttCard).toContainText("0");
  await expect(rttCard).toContainText("3 versés au CET");

  await annualCard.click();
  const detail = page.getByRole("dialog", { name: "Congés annuels" });
  await expect(detail).toContainText("jours restants sur 29 · 20 déduit · 5 versés au CET");
  await expect(detail).toContainText("5 jours versés sur le CET en 2026");
  await detail.getByRole("button", { name: "Fermer" }).first().click();
});

test("l’onglet Mois de Team parcourt toute l’année, affiche un collègue (1A) ou plusieurs (2A)", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-09-03T12:00:00") });
  await prepareDemo(page);
  await goToSection(page, "colleagues");

  const board = page.locator(".colleague-day-board");
  // Les prénoms cliquables de la vue Semaine restent du texte sans fond bouton.
  await expect(board.locator(".colleague-row-open").first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(board.locator(".colleague-row-open").first()).toHaveCSS("padding-left", "0px");
  await board.getByRole("button", { name: "Mois", exact: true }).click();
  await expect(board.locator("#colleague-tomorrow-title")).toHaveText("Septembre 2026");

  // Aucun collègue n’est sélectionné d’office et les collègues sont classés par groupe.
  await expect(board.locator(".cm-gl")).toContainText("Groupe 2");
  await expect(board.locator(".cm-ch.active")).toHaveCount(0);
  await expect(board.locator(".cm-em")).toContainText("Sélectionnez un ou plusieurs collègues ci-dessus.");
  await expect(board.locator(".colleague-calendar")).toHaveCount(0);

  // 1A : sélectionner un seul collègue (Agnès) -> calendrier complet + résumé des absences.
  const agnesBtn = board.locator(".cm-gs").getByRole("button", { name: "Agnès" });
  const moiBtn = board.locator(".cm-gs").getByRole("button", { name: "Moi" });
  await agnesBtn.click();
  await expect(board.locator(".cm-s")).toContainText("Agnès · Groupe 2");
  await expect(board.locator(".cm-bg")).toHaveText("3 périodes · 4,5 j d’absence");
  await expect(board.locator(".colleague-day.absent")).toHaveCount(4);
  await expect(board.locator(".colleague-day.half-morning")).toHaveCount(1);

  // 2A : ajouter Moi -> barres colorées empilées + détail du jour au clic, sans « Toucher un jour ».
  await moiBtn.click();
  await expect(board.locator(".cm-bars")).toHaveCount(7);
  await board.locator(".colleague-calendar button.cm-c", { hasText: /^9$/ }).click();
  const detail = board.locator(".cm-d");
  await expect(detail).toContainText("Mercredi 9 septembre");
  await expect(detail).toContainText("2 absents");
  await expect(detail).toContainText("Agnès");
  await expect(detail).toContainText("Moi");
  await expect(detail).not.toContainText("Toucher un jour");

  // On peut tout désélectionner librement.
  await agnesBtn.click();
  await moiBtn.click();
  await expect(board.locator(".cm-ch.active")).toHaveCount(0);
  await expect(board.locator(".colleague-calendar")).toHaveCount(0);

  // Navigation mensuelle sans restriction jusqu’en 2027, puis retour rapide « Ce mois-ci ».
  const nextMonth = board.getByRole("button", { name: "Mois suivant" });
  for (let i = 0; i < 5; i += 1) await nextMonth.click();
  await expect(board.locator("#colleague-tomorrow-title")).toHaveText("Février 2027");
  const backNow = board.getByRole("button", { name: "Revenir à ce mois-ci" });
  await expect(backNow).toBeVisible();
  await backNow.click();
  await expect(board.locator("#colleague-tomorrow-title")).toHaveText("Septembre 2026");
  await expect(backNow).toHaveCount(0);
});

test("une indemnisation CET en attente s’intègre à la paie depuis Ma paie ou Mon CET", async ({ page }) => {
  await prepareDemo(page);
  await goToSection(page, "leave");
  await openLeaveTool(page, "Mon CET");

  // 1. Configurer un CET à 22 jours et enregistrer une indemnisation de 5 jours sans mois de paie.
  await page.getByLabel("Solde officiel actuel").fill("22");
  await page.getByRole("button", { name: "Mes droits sont déjà ouverts" }).click();
  await page.getByRole("button", { name: "Ajouter une opération" }).click();
  await page.getByLabel("Opération").selectOption("indemnity");
  await page.getByLabel("Nombre de jours").fill("5");
  await expect(page.getByLabel("Mois de paie (si connu)")).toHaveValue("");
  await page.getByRole("button", { name: "Enregistrer l’opération" }).click();

  const history = page.locator(".cet-history");
  await expect(history).toContainText("415 € brut (83 €/j)");
  await expect(history).toContainText("En attente de versement");
  await expect(history.getByRole("button", { name: "+ Intégrer à une paie" })).toBeVisible();
  await closeLeaveTool(page);

  // 2. Dans Ma paie, l’encart discret propose d’intégrer l’indemnisation en 1 clic.
  await goToSection(page, "pay");
  const banner = page.getByRole("complementary", { name: "Indemnisation CET en attente" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("5 jours à intégrer sur une paie");
  await expect(banner).toContainText("+ 415 € brut");
  await banner.getByRole("button", { name: /^Intégrer sur / }).click();

  // 3. L’encart disparaît ; la ligne Indemnisation CET apparaît dans Primes du mois et Détail du calcul.
  await expect(banner).toHaveCount(0);
  const bulletin = page.locator(".pay-bulletin-lines");
  await expect(bulletin).toContainText("Indemnisation CET");
  await expect(bulletin).toContainText("5 jours × 83,00 €");
  await expect(bulletin).toContainText("+ 415,00");

  await page.locator(".pay-bulletin-shortcut", { hasText: "Détail du calcul" }).click();
  await expect(page.locator(".pay-detail-sticky-header h2")).toHaveText("Détail du calcul");
  await page.getByRole("button", { name: /Dont primes du mois/ }).click();
  const detailView = page.locator(".pay-dedicated-content");
  await expect(detailView).toContainText("Indemnisation CET");
  await expect(detailView).toContainText("415,00 €");
  await page.getByRole("button", { name: "Revenir au tableau de bord de paie" }).click();

  // 4. Le raccourci Mon CET ramène sur Congés › Mon CET avec le statut ✓ Sur la paie, modifiable ou retirable.
  await bulletin.getByRole("button", { name: "Mon CET" }).click();
  const cetDialog = page.locator(".leave-tool-window");
  await expect(cetDialog).toBeVisible();
  await expect(cetDialog.locator(".cet-history")).toContainText("✓ Sur la paie");
  await cetDialog.locator(".cet-history").getByRole("button", { name: "Modifier le mois" }).click();
  await cetDialog.locator(".cet-history").getByRole("button", { name: "Retirer" }).click();
  await expect(cetDialog.locator(".cet-history")).toContainText("En attente de versement");
  await closeLeaveTool(page);

  // 5. Retour sur Ma paie : choisir un autre mois depuis l’encart en attente.
  await goToSection(page, "pay");
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Choisir un autre mois" }).click();
  await banner.getByLabel("Choisir le mois de versement CET").selectOption({ index: 1 });
  await banner.getByRole("button", { name: "Valider" }).click();
  await expect(banner).toHaveCount(0);
});

test("quand tous les compteurs de l’année sont à zéro, on peut poser un CA anticipé sur l’année suivante et il est décompté sur l’année suivante", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-10T10:00:00"));
  await prepareDemo(page);

  // 1. Tant qu’il reste des congés en 2026, le congé anticipé sur 2027 n’apparaît pas.
  await page.locator(".planning-leave-panel .planning-leave-action").click();
  const chooserBefore = page.getByRole("dialog", { name: "Poser un congé" });
  await expect(chooserBefore.getByRole("button", { name: /Congés annuels 2027/ })).toHaveCount(0);
  await chooserBefore.getByRole("button", { name: "Fermer" }).click();

  // 2. Mettre tous les compteurs 2026 à zéro (29 CA, 15 RTT, 2 Fractionnement) via la reprise sans dates.
  await goToSection(page, "leave");
  await page.locator(".manual-adjustments-trigger").click();
  const manualDialog = page.getByRole("dialog", { name: "Absences déjà prises en 2026" });
  const annualInput = manualDialog.locator("#manual-annualUsed");
  await annualInput.click();
  await annualInput.fill("29");
  await expect(annualInput).toHaveValue("29");
  await manualDialog.locator("#manual-rttUsed").fill("15");
  await manualDialog.locator("#manual-fractionUsed").fill("2");
  await manualDialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect(manualDialog).toHaveCount(0);
  await expect(page.locator(".leave-balance-grid > button.annual")).toContainText("0 restant");

  // 3. Depuis Poser un congé, le CA anticipé 2027 est proposé avec les 29 jours disponibles.
  await page.locator(".leave-primary-action-bar .planning-leave-action").click();
  const chooserZero = page.getByRole("dialog", { name: "Poser un congé" });
  const advanceChoice = chooserZero.getByRole("button", { name: /Congés annuels 2027 \(anticipé\)/ });
  await expect(advanceChoice).toBeVisible();
  await expect(advanceChoice).toContainText("29 jours restants en 2027");
  await advanceChoice.click();

  // 4. La fenêtre de pose active l’interrupteur anticipé et décompte sur les CA 2027.
  const request = page.locator("#request-panel");
  await expect(request).toBeVisible();
  const advanceSwitch = request.getByRole("switch", { name: /Prendre sur les CA 2027 \(anticipé\)/ });
  await expect(advanceSwitch).toBeVisible();
  await expect(advanceSwitch).toHaveAttribute("aria-checked", "true");

  await pickWorkDay(page);
  await expect(request.locator(".lrw-cta")).toContainText("29 → 28 CA 2027");
  await expect(request.locator(".lrw-alert")).toHaveCount(0);
  await saveRequestPlanningOnly(request);
  await expect(request).toHaveCount(0);

  // 5. Dans Mes soldes de congés : 2026 reste à 0, et 2027 passe à 28 CA restants (1 déduit par anticipation).
  await goToSection(page, "leave");
  await expect(page.locator(".leave-balance-grid > button.annual")).toContainText("0");
  await page.getByRole("button", { name: "Choisir l’année des absences" }).click();
  await page.getByRole("option", { name: "2027" }).click();
  const annual2027 = page.locator(".leave-balance-grid > button.annual");
  await expect(annual2027).toContainText("28");
  await expect(annual2027).toContainText("1");
  await annual2027.click();
  const detailDialog = page.getByRole("dialog", { name: "Congés annuels" });
  await expect(detailDialog).toContainText("28");
  await detailDialog.locator(".balance-detail-months > details").first().locator("summary").click();
  await expect(detailDialog).toContainText("Pris par anticipation (2026)");

  // 6. Ouvrir cette journée depuis le détail de solde vérifie la mention « solde 2027 » dans la fiche du jour.
  await detailDialog.locator(".balance-detail-open").first().click();
  await expect(page.locator(".day-leave-periods")).toContainText("solde 2027");
});
