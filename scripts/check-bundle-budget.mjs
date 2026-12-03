import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const DIST_DIR = new URL("../dist/", import.meta.url);
const DIST_PATH = fileURLToPath(DIST_DIR);
const KIB = 1024;

// Ces budgets laissent une petite marge au-dessus de la version validée.
// Toute hausse plus importante doit être justifiée et revue explicitement.
const budgets = {
  // Les rubriques principales sont incluses dès l’ouverture pour éviter tout
  // écran de chargement pendant la navigation. Ce plafond garde environ 4 %
  // de marge au-dessus de la version statique validée.
  //
  // Relevé de 180 à 181 Kio le 11 septembre 2026, pour 447 octets de
  // dépassement — 0,24 %. La hausse paie le choix entre un solde déjà calculé
  // et des heures à majorer, ajouté après qu'une double majoration a faussé
  // le compteur d'une collègue. Le brut, lui, reste dans son plafond d'origine
  // (620 sur 625 Kio) : c'est le signe qu'il n'y a pas de code mort derrière
  // cette hausse, seulement de l'interface. La prochaine évolution du
  // chargement initial devra se financer par un allègement, pas par un
  // troisième relèvement.
  // Le 20 octobre 2026, sans toucher aux plafonds : la page Congés, les
  // primes de la paie, les plannings PDF, les étapes d'une demande et les
  // fenêtres des heures et des congés quittent le chargement initial pour un
  // morceau commun préparé au repos (src/deferredScreens.ts), et le service
  // worker est livré sans ses commentaires. Chargement initial 177,9 → 163,1
  // Kio compressés ; le total, lui, ne bouge presque pas (786,8 / 787) : un
  // morceau à part se compresse moins bien que le même code dans l'entrée.
  entryJavaScript: { raw: 625 * KIB, gzip: 181 * KIB },
  // Inclut aussi le moteur PDF autonome du formulaire, volontairement différé.
  // Abaissé le 20 octobre 2026 de 900 / 330 à 510 / 205 Kio : le formulaire
  // dessine ses feuilles avec pdf-lib seul, jsPDF n'y est plus embarqué
  // (moteur 855 → 502 Kio bruts, 306,6 → 199,4 Kio compressés mesurés).
  largestSecondaryJavaScript: { raw: 510 * KIB, gzip: 205 * KIB },
  // Relevé le 11 septembre 2026. La croissance vient des rubriques ajoutées
  // depuis la dernière mesure — outils d'administration, gestion des
  // documents, partage entre collègues — et de la refonte visuelle. Le
  // chargement initial, lui, reste dans son plafond : c'est lui qui décide de
  // la vitesse d'ouverture, le reste n'arrive qu'à la demande.
  // Relevé le 18 septembre 2026 : mode sombre de toute l'application, vue
  // semaine des collègues et choix des destinataires d'un message collectif.
  // Le chargement initial, lui, reste sous son plafond et a même diminué —
  // la conversion sombre et les formulaires CET ne sont chargés qu'à l'usage.
  // Relevé à nouveau le 18 septembre 2026 : retenues maladie et grève sur la
  // paie qui les porte, demi-journées de RTT et de fractionnement. Le
  // contrôle du bulletin a quitté le démarrage pour se charger avec Ma paie,
  // ce qui ramène le chargement initial sous son plafond.
  // Abaissé le 25 septembre 2026, de 2 690 / 850 Kio à 2 350 / 760 Kio. Le
  // total gzip dépassait de 0,5 Kio après la programmation GP et l'accueil ;
  // plutôt que de relever encore, html2canvas, DOMPurify et canvg ne sont
  // plus livrés (voir src/jspdfUnusedModule.ts) : ces modules optionnels de
  // jsPDF, jamais téléchargés, pesaient 103 Kio compressés. Mesure validée :
  // 2 309,5 / 747,7 Kio. Le chargement initial ne change pas.
  // Relevé le 30 septembre 2026 de 2 350 / 760 à 2 360 / 763 Kio : historique
  // de la messagerie, poste du jour et demi-journées d'ASA et de Divers
  // (760,1 Kio mesurés). Le chargement initial reste à 178,5 / 181 Kio.
  // Relevé le 1er octobre 2026 de 763 à 765 Kio compressés : page d'ajout de
  // lignes de paie, prénoms des plannings partagés, nombre et description des
  // dossiers de formulaires et des annuaires de contacts, notes d'Agnès
  // listées jour par jour (763,04 Kio mesurés).
  // Relevé le 8 octobre 2026 de 765 à 771 Kio compressés, avec l'accord de
  // l'administrateur, après un allègement : la programmation GP et le CET
  // sont sortis du chargement initial (588,7 / 176 Kio, de nouveau sous leurs
  // plafonds) et le formulaire autonome est compacté à la construction
  // (scripts/minify-standalone.mjs, 240 → 170 Kio). Le reste (768,9 Kio
  // mesurés) tient aux rubriques ajoutées depuis le 1er octobre : historique
  // des mécénats, règles des congés, veille du site, signature partagée.
  // Relevé le 9 octobre 2026 de 771 à 775 Kio compressés, avec l'accord de
  // l'administrateur : Ma paie en bulletin simplifié (frise du brut, lignes
  // détaillées, totaux du calcul expliqués), alors même que l'ancien tableau
  // de bord et « Affiner mes estimations » ont été retirés (773,8 mesurés).
  // Relevé le 13 octobre 2026 de 2 360 à 2 365 Kio bruts, avec l'accord de
  // l'administrateur : heures supp effaçables depuis la fiche du jour.
  // Relevé le 14 octobre 2026 à 2 380 / 781 Kio, avec l'accord de
  // l'administrateur : demande d'échange (formulaire, seconde signature,
  // ouverture préremplie depuis l'échange), horaires et onglet férié de
  // l'échange, rappel des fériés, liste « Pour bien démarrer », veille du site
  // (2 377,9 / 780,0 Kio mesurés).
  // Relevé le 16 octobre 2026 à 2 385 Kio bruts, avec l'accord de
  // l'administrateur : l'invite « Signature du collègue » se réduit pour
  // tenir dans sa case sur téléphone (2 380,1 Kio mesurés).
  // Relevé le 16 octobre 2026 à 2 395 / 784 Kio, avec l'accord de
  // l'administrateur : demande de remplacement de jour férié (feuille 1 et
  // feuille 2 d'un échange de fériés) et remplacement seul dans « Faire un
  // échange » (2 388,1 / 781,8 Kio mesurés).
  // Relevé le 18 octobre 2026 à 2 400 / 787 Kio, avec l'accord de
  // l'administrateur : « Faire un échange » chargée à la demande (un morceau
  // de plus, le démarrage allégé de 4 Kio) et échange proposé au collègue
  // (2 396,8 / 786,2 Kio mesurés).
  // Le 20 octobre 2026, sans relever : App.tsx découpé en hooks (un surcoût
  // de 1,7 Kio compressés, les noms d'options ne se raccourcissent pas),
  // compensé par la recompaction du moteur PDF du formulaire ; puis abaissé
  // de 2 400 / 787 à 2 050 / 680 Kio une fois jsPDF retiré de ce moteur
  // (2 040,3 / 674,5 Kio mesurés).
  // Relevé le 21 octobre 2026 de 2 050 à 2 055 Kio bruts, avec l'accord de
  // l'administrateur : tarifs du Programme GP par grille nommée (session du
  // matin, de l'après-midi, nocturne), gratuités, sites tiers de billetterie et
  // reconnaissance d'un même événement sous deux titres (2 052,4 / 678 Kio
  // mesurés). Le compressé reste sous son plafond de 680 Kio.
  // Relevé le 26 octobre 2026 de 680 à 682 Kio compressés, avec l'accord de
  // l'administrateur : « Liste des raccourcis » (fenêtre d'aide, ses
  // raccourcis, fiche d'expo et audioguide) et les années du PDF en pastilles
  // avec « Plus » ; le code devenu inutile a d'abord été retiré (679,9 Kio
  // mesurés, et un peu plus sur le serveur de GitHub).
  // Relevé le 26 octobre 2026 à 2 080 / 690 Kio, avec l'accord de
  // l'administrateur : « Vérifier mon bulletin » explique l'écart du brut
  // jusqu'au net, corrige le mois accepté et rédige le courrier à la
  // hiérarchie ; l'ancien relevé d'anomalies est retiré (2 077,0 / 688,3 Kio
  // mesurés).
  // Relevé le 26 octobre 2026 à 2 085 / 692 Kio, avec l'accord de
  // l'administrateur : la durée d'un CA (Journée, Matin, Après-midi) se
  // choisit sous sa ligne dans « Que voulez-vous poser ? », les heures
  // d'une moitié de journée avant les dates, et le même sélecteur se
  // retrouve au-dessus du planning pendant la demande (2 080,6 / 690,0 Kio
  // mesurés).
  // Relevé le 30 octobre 2026 à 2 088 Kio bruts (gzip inchangé), avec
  // l'accord de l'administrateur, après un allègement de 0,4 Kio : l'annuaire
  // GP-RMN en panneaux de thème (canal radio, numéros en colonne, SMS
  // désactivable) et le plafond IM 473 des jours fériés (2 086,1 / 691,6 Kio
  // mesurés).
  // Relevé le 5 novembre 2026 de 692 à 693 Kio compressés, avec l'accord de
  // l'administrateur : l'application installée s'ouvre toujours dans sa
  // dernière version (appUpdate.ts) et les deux listes de fériés de l'échange
  // s'accordent (holidayExchangeChoices) ; le code ajouté a d'abord été
  // compacté (2 087,0 / 692,0 Kio mesurés, 2 octets de marge).
  // Relevé le 6 novembre 2026 à 2 098 Kio bruts et 696 Kio compressés, avec
  // l'accord de l'administrateur : l'écran Titres repas et sa retenue mois par
  // mois (2 096,1 / 694,5 Kio mesurés).
  // Relevé le 12 novembre 2026 à 2 104 Kio bruts et 698 Kio compressés, à la
  // demande de publication de l'administrateur après l'annonce du dépassement :
  // la fiche « Mon profil » du menu du compte, les renvois de l'écran Titres
  // repas et la demande de congé à un seul jeu de commandes (2 101,4 / 696,1
  // Kio mesurés).
  // Relevé le 11 novembre 2026 à 2 115 Kio bruts et 701 Kio compressés, avec
  // l'accord de l'administrateur : « Reprendre » dans le formulaire autonome
  // (feuilles déjà faites rangées sur le compte, reprise, PDF qui emporte sa
  // feuille et se rouvre) (2 113,1 / 700,0 Kio mesurés).
  // Relevé le 12 novembre 2026 à 2 120 Kio bruts et 702 Kio compressés, avec
  // l'accord de l'administrateur : le rappel du formulaire avant de
  // télécharger une demande d'absence (Docs › Formulaire SAP), chargé avec
  // Docs seulement ; le chargement initial ne bouge pas (167,3 / 181 Kio).
  // La marge reste mince : un allègement est à prévoir plutôt qu'un
  // relèvement à chaque nouveauté (2 116,9 / 701,1 Kio mesurés).
  // Relevé le 13 novembre 2026 à 2 125 Kio bruts et 704 Kio compressés, avec
  // l'accord de l'administrateur : le rappel de l'alimentation du CET sur
  // l'accueil (carte, bandeau qui défile après « Plus tard ») et le calcul
  // de l'alimentation partagé avec Mon CET (2 123,4 / 703,2 Kio mesurés).
  // Relevé le même jour à 2 126 / 705 Kio, avec l'accord de l'administrateur :
  // la nouvelle « Mise en route » de l'accueil (anneau, frise des étapes,
  // carte de l'étape à faire) et le filet du bandeau CET (2 125,5 / 704,0 Kio
  // mesurés). Relevé le 13 novembre 2026 à 2 130 / 706 Kio, avec l'accord de
  // l'administrateur : la majoration de 22 h à minuit des mécénats, attendue
  // à part jusqu'à sa régularisation (2 128,8 / 705,2 Kio mesurés). Relevé
  // le 15 novembre 2026 à 2 134 / 707 Kio, avec l'accord de l'administrateur :
  // le rappel du CET en parcours guidé (frise, solde saisi sur l'accueil) et
  // la date relue quand l'application reste ouverte (2 133,1 / 706,5 Kio
  // mesurés). Relevé le 17 novembre 2026 à 2 136 / 708 Kio : les trois
  // rubriques de Congés ouvertes en fenêtre avec « Retour » (2 135,3 /
  // 707,1 Kio mesurés). L'administrateur avait accepté ce jour-là jusqu'à
  // 2 140 / 710 Kio, pour ces fenêtres et un parcours guidé du CET qu'il a
  // ensuite laissé de côté. Porté le 18 novembre 2026 à 2 137 Kio brut, dans
  // cette même limite : la carte CET de l'accueil (confirmation du « Non »
  // plus explicite, encart « Pas encore de CET ? ») ; 2 136,3 / 707,5 Kio
  // mesurés. Porté le 19 novembre 2026 à 2 138 Kio brut, toujours dans cette
  // limite : la majoration de 22 h des mécénats versée depuis novembre 2026
  // et la régularisation d'octobre sans date ; 2 137,7 / 707,9 Kio mesurés.
  // Relevé le 20 novembre 2026 à 2 164 / 719 Kio, avec l'accord de
  // l'administrateur : la lecture d'un bulletin photographié refaite
  // (préparation de la photo, lignes reconstituées, rubriques, preuve par le
  // calcul, contrôle du bulletin). Ce code ne se charge qu'avec le moteur de
  // lecture, au choix d'une photo : le chargement initial, lui, baisse
  // (551,4 Kio au lieu de 557,3) ; 2 163,2 / 718,4 Kio mesurés.
  // Relevé le 21 novembre 2026 à 2 168 / 722 Kio, avec l'accord de
  // l'administrateur (« Oui, relève-les ») : la fenêtre qui annonce les
  // expositions à l'ouverture de l'accueil (règles, programme validé dans la
  // veille, « Compris » retenu sur le compte). Elle se charge à part : le
  // chargement initial reste à 550,7 Kio ; 2 166,8 / 721,1 Kio mesurés.
  // Relevé le 24 novembre 2026 à 2 171 / 723 Kio, avec l'accord de
  // l'administrateur (« ok relève le plafond et publie ») : mise à jour
  // automatique intelligente (protection des saisies, contrôle /version.json,
  // anti-boucle, purge de cache et message manuel en cas d'échec uniquement) ;
  // 2 169,7 / 722,4 Kio mesurés.
  // Relevé le 24 novembre 2026 à 2 173 / 724 Kio, avec l'accord de
  // l'administrateur (« ok publie tout ») : bouton « Copier » sur les contacts
  // (téléphones et e-mails) et bouton flottant « Retour en haut » au-dessus
  // du dock (2 171,5 / 723,0 Kio mesurés).
  // Relevé le 26 novembre 2026 à 2 178 / 726 Kio, avec l'accord de
  // l'administrateur (« publie ») : affinage de la paie (calibration du net
  // imposable sur les bulletins réels, pondération récente des taux, précision
  // mesurée, raisons d'écartement) et explications d'écarts enrichies
  // (assiette PAS, report mécénat direct, dates de carence, cascade BRUT/net) ;
  // 2 176,2 / 724,8 Kio mesurés.
  // Relevé le 27 novembre 2026 à 2 200 / 735 Kio, avec l'accord explicite de
  // l'administrateur (« oui ») : nouvelle fenêtre dédiée de pose de congés
  // (LeaveRequestWindow chargée à la demande), annulation sélective multi-jours
  // sur tout le mois et mini-calendrier/édition des inscriptions mécénat ;
  // 2 188,5 / 729,1 Kio mesurés (le chargement initial baisse à 558,8 / 173 Kio).
  // Relevé le 29 novembre 2026 à 2 225 / 742 Kio, avec l'accord de
  // l'administrateur (« oui vas y ») : ajout de la saisie guidée dans le
  // formulaire autonome (/formulaire/form-guided.js, non chargé à l'ouverture
  // de l'appli) ; 2 218,4 / 739,6 Kio mesurés (JS initial inchangé à 559,6 /
  // 173,2 Kio et Total CSS abaissé à 569,3 / 111,6 Kio).
  // Relevé le 3 décembre 2026 à 2 230 Kio bruts (gzip inchangé à 742 Kio),
  // avec l'accord de l'administrateur (« publie tout quand ça sera fait ») :
  // onglet Mois dans Team (navigation libre sur toute l'année, 1A calendrier
  // complet et 2A comparaison multi-collègues, chargé à la demande) ;
  // 2 227,8 / 737,3 Kio mesurés (JS initial inchangé à 566,4 / 175,6 Kio et
  // Total CSS à 574,9 / 110,4 Kio, sous leurs plafonds).
  totalJavaScript: { raw: 2_230 * KIB, gzip: 742 * KIB },
  // Le moteur OCR est chargé uniquement lorsque l'utilisateur choisit une
  // photo. Trois noyaux sont livrés pour laisser le navigateur sélectionner
  // la variante compatible ; un seul est téléchargé sur l'appareil.
  ocrAssets: { raw: 13_000 * KIB, gzip: 5_200 * KIB },
  // Inclut désormais la navigation complète et les nouveaux états de gestion
  // des documents, avec une marge limitée au-dessus de la version validée.
  // Relevé le 11 septembre 2026 avec la refonte visuelle. Le nombre de lignes
  // de CSS a lui baissé : la hausse tient aux nouvelles rubriques, pas à un
  // empilement de surcharges — c'est `check:css` qui surveille ce point.
  mainCss: { raw: 375 * KIB, gzip: 70 * KIB },
  // Inclut le CSS autonome de /formulaire ainsi que les pages différées de
  // partage des plannings et de messagerie ; elles n’alourdissent pas le CSS
  // initial et restent chargées uniquement à leur ouverture. Relevé à 480 Kio
  // le 26 septembre 2026 pour la fiche d'une journée en tuiles et le calcul
  // du fractionnement, après retrait des styles d'onglets devenus inutiles.
  // Relevé le 8 octobre 2026 à 525 / 97 Kio (519,5 / 95,7 mesurés), avec
  // l'accord de l'administrateur : le CSS du formulaire est désormais
  // compacté, mais les retouches successives ont empilé des règles. Un
  // nettoyage des surcharges est prévu à part ; il devra ramener ce total
  // sous 480 Kio plutôt que justifier un nouveau relèvement.
  // Relevé le 9 octobre 2026 à 529 / 99 Kio (528,6 / 98,3 mesurés), avec
  // l'accord de l'administrateur, pour Ma paie en bulletin simplifié — après
  // retrait d'environ 16 Ko de styles de l'ancien tableau de bord.
  // Relevé le 14 octobre 2026 à 535 / 100 Kio avec l'accord de
  // l'administrateur, pour les mêmes rubriques (533,6 / 99,3 Kio mesurés).
  // Relevé le 15 octobre 2026 à 537 Kio bruts avec l'accord de
  // l'administrateur, pour la carte de l'audioguide et la veille du site
  // (536,0 / 100,0 Kio mesurés).
  // Relevé le 1er novembre 2026 à 102 Kio gzip avec l'accord de
  // l'administrateur, pour les retouches du mode sombre (darkTheme.css) :
  // 102 399 octets mesurés, un seul de marge, après retrait des règles mortes.
  // Relevé le 11 novembre 2026 à 103 Kio gzip avec l'accord de
  // l'administrateur : la liste « Reprendre » et le bandeau de reprise du
  // formulaire autonome (102,7 Kio mesurés).
  // Relevé le 12 novembre 2026 à 104 Kio gzip avec l'accord de
  // l'administrateur : la fenêtre de rappel du formulaire de Formulaire SAP,
  // son mode sombre et la couleur des congés posés sur une formation en
  // sombre (103,3 Kio mesurés).
  // Relevé le 13 novembre 2026 à 538 / 105 Kio avec l'accord de
  // l'administrateur : le bandeau CET en carte à liseré (italique, filet du
  // délai) et la nouvelle « Mise en route » de l'accueil, après retrait des
  // anciens styles de la liste et de deux blocs morts (« Que s'est-il
  // passé ? » du bulletin, introduction des congés) ; 537,6 / 104,5 Kio
  // mesurés. Relevé le 13 novembre 2026 à 540 Kio brut, avec l'accord de
  // l'administrateur : l'encadré « À régulariser » des mécénats et ses notes
  // (538,6 / 104,7 Kio mesurés). Relevé le 15 novembre 2026 à 543 / 106 Kio,
  // avec l'accord de l'administrateur : le rappel du CET en parcours guidé,
  // ses teintes regroupées en variables (542,3 / 105,4 Kio mesurés).
  // Relevé le 20 novembre 2026 à 544 Kio brut, avec l'accord de
  // l'administrateur : la liste « Contrôle du bulletin » sous la lecture
  // d'une photo (543,4 Kio mesurés).
  // Relevé le 21 novembre 2026 à 546 / 107 Kio, avec l'accord de
  // l'administrateur (« Oui, relève-les ») : la fenêtre qui annonce les
  // expositions à l'ouverture de l'accueil (544,9 / 106,3 Kio mesurés).
  // Relevé le 24 novembre 2026 à 549 / 107 Kio, avec l'accord de
  // l'administrateur (« ok publie tout ») : retouches esthétiques (dock verre
  // dépoli, animations douces des fenêtres/toasts, bordures adoucies, lien
  // officiel Expos en pastille, bouton Copier des contacts, bouton Retour en
  // haut et nouvelles couleurs des dossiers Formulaires) ; 547,5 / 106,5 Kio
  // mesurés.
  // Relevé le 27 novembre 2026 à 575 / 115 Kio, avec l'accord explicite de
  // l'administrateur (« oui ») : feuille dédiée de la fenêtre de pose de congé
  // (leaveRequestWindow.css chargée à la demande), sélecteur d'annulation
  // multi-jours et mini-calendrier des inscriptions mécénat ; 566,3 / 110,6 Kio
  // mesurés (le CSS principal reste à 296,3 / 53,1 Kio).
  totalCss: { raw: 575 * KIB, gzip: 115 * KIB },
};

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      return entry.isDirectory() ? filesUnder(path) : path;
    }),
  );
  return nested.flat();
}

function describeBytes(bytes) {
  return `${(bytes / KIB).toFixed(1)} Kio`;
}

function check(label, actual, maximum, failures) {
  const status = actual <= maximum ? "OK" : "DÉPASSEMENT";
  console.log(`${status.padEnd(11)} ${label}: ${describeBytes(actual)} / ${describeBytes(maximum)}`);
  if (actual > maximum) failures.push(`${label} dépasse de ${describeBytes(actual - maximum)}`);
}

const indexPath = new URL("index.html", DIST_DIR);
const index = await readFile(indexPath, "utf8").catch(() => {
  throw new Error("Le dossier dist est absent. Exécutez d’abord npm run build.");
});
const allFiles = await filesUnder(DIST_PATH);
const jsFiles = allFiles.filter((file) => file.endsWith(".js"));
const cssFiles = allFiles.filter((file) => file.endsWith(".css"));

const entryMatch = index.match(/<script[^>]+src="([^"]+\.js)"/);
const mainCssMatch = index.match(/<link[^>]+href="([^"]+\.css)"/);
if (!entryMatch || !mainCssMatch) {
  throw new Error("Impossible d’identifier les ressources principales dans dist/index.html.");
}

const fromDist = (assetPath) => join(DIST_PATH, assetPath.replace(/^\//, ""));
const entryPath = fromDist(entryMatch[1]);
const mainCssPath = fromDist(mainCssMatch[1]);

async function measure(path) {
  const source = await readFile(path);
  return { raw: (await stat(path)).size, gzip: gzipSync(source, { level: 9 }).length };
}

const [entry, mainCss, jsMeasures, cssMeasures] = await Promise.all([
  measure(entryPath),
  measure(mainCssPath),
  Promise.all(jsFiles.map(async (path) => ({ path, ...(await measure(path)) }))),
  Promise.all(cssFiles.map(async (path) => ({ path, ...(await measure(path)) }))),
]);
const isOcrAsset = (path) => relative(DIST_PATH, path).split(/[\\/]/)[0] === "ocr";
const appJsMeasures = jsMeasures.filter(({ path }) => !isOcrAsset(path));
const ocrMeasures = await Promise.all(
  allFiles.filter(isOcrAsset).map(async (path) => ({ path, ...(await measure(path)) })),
);
const lazyJs = appJsMeasures.filter(({ path }) => path !== entryPath);
const largestLazy = lazyJs.sort((left, right) => right.raw - left.raw)[0] ?? { raw: 0, gzip: 0, path: "" };
const totalJs = appJsMeasures.reduce((sum, file) => ({ raw: sum.raw + file.raw, gzip: sum.gzip + file.gzip }), { raw: 0, gzip: 0 });
const totalOcr = ocrMeasures.reduce((sum, file) => ({ raw: sum.raw + file.raw, gzip: sum.gzip + file.gzip }), { raw: 0, gzip: 0 });
const totalCss = cssMeasures.reduce((sum, file) => ({ raw: sum.raw + file.raw, gzip: sum.gzip + file.gzip }), { raw: 0, gzip: 0 });
const failures = [];

console.log(`Entrée JS : ${relative(DIST_PATH, entryPath)}`);
console.log(`Plus gros module différé : ${relative(DIST_PATH, largestLazy.path)}`);
check("JS initial brut", entry.raw, budgets.entryJavaScript.raw, failures);
check("JS initial gzip", entry.gzip, budgets.entryJavaScript.gzip, failures);
check("Plus gros JS secondaire brut", largestLazy.raw, budgets.largestSecondaryJavaScript.raw, failures);
check("Plus gros JS secondaire gzip", largestLazy.gzip, budgets.largestSecondaryJavaScript.gzip, failures);
check("Total JS brut", totalJs.raw, budgets.totalJavaScript.raw, failures);
check("Total JS gzip", totalJs.gzip, budgets.totalJavaScript.gzip, failures);
check("Ressources OCR locales brutes", totalOcr.raw, budgets.ocrAssets.raw, failures);
check("Ressources OCR locales gzip", totalOcr.gzip, budgets.ocrAssets.gzip, failures);
check("CSS principal brut", mainCss.raw, budgets.mainCss.raw, failures);
check("CSS principal gzip", mainCss.gzip, budgets.mainCss.gzip, failures);
check("Total CSS brut", totalCss.raw, budgets.totalCss.raw, failures);
check("Total CSS gzip", totalCss.gzip, budgets.totalCss.gzip, failures);
if (failures.length > 0) {
  console.error("\nBudget de production dépassé :");
  failures.forEach((failure) => {
    console.error(`- ${failure}`);
  });
  process.exitCode = 1;
} else {
  console.log("\nTous les budgets de production sont respectés.");
}
