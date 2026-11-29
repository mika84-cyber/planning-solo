# Carte rapide du projet

Cette carte sert à trouver le bon fichier sans relire toute l'application.

## Point d'entrée

- `src/main.tsx` : montage React, import des styles, enregistrement du
  service worker ; le suivi des mises à jour vit dans `src/appUpdate.ts`.
- `src/App.tsx` : orchestration générale (environ 1 225 lignes) : les états
  partagés, les hooks d'actions et de calculs, puis les messages et alertes
  et l'appel des composants de rubrique listés plus bas (`AppShellChrome`,
  `*SectionScreen`, `PlanningWorkspace`, `PlanningDialogLayer`,
  `AppDialogLayer`). Les calculs et les effets vivent dans les hooks
  `src/use*.ts` ; rechercher la fonctionnalité avant d'ouvrir une plage.
- `src/styles.css` : point d’entrée de la cascade CSS. Ses imports numérotés
  dans `src/styles/` conservent l’ordre historique ; rechercher la classe dans
  ces fichiers sans réordonner les passes. `src/styles/README.md` documente le
  découpage et les rares priorités `!important` encore nécessaires.
- `src/styles/06-planning-calendar.css` : tout le calendrier du planning (mois,
  grille, case du jour et ses repères), un bloc par composant ; ses retouches
  sombres restent dans `src/darkTheme.css`.
- `src/darkTheme.css` : retouches du mode sombre, là où la conversion
  automatique (`src/darkStyles.ts`) rend deux teintes pâles identiques ou une
  couleur foncée illisible. Chaque élément y garde sa couleur, éclaircie ou
  fondue dans le sombre : règles des congés (`--info-soft` / `--info-ink`),
  frise et groupes de Ma paie et du détail du calcul, états des dimanches,
  onglets et salles des Expos, dossiers et annuaires, bouton de compte,
  pan clair des bandeaux fondu de moitié dans le sombre (8 novembre 2026),
  date des notes en petit calendrier terracotta, rubrique ouverte du dock à
  sa couleur (`--tone` par `data-section` : Accueil bordeaux, Congés bleu,
  Ma paie vert, Docs ocre, Expos prune, Collègues terracotta ; depuis le
  4 novembre 2026, Ma paie et Expos ne reprennent plus le bleu-vert et
  l'olive de leur en-tête, trop proches de Congés et Docs). Budget CSS total
  fixé à 575 Kio brut / 115 Kio gzip (`scripts/check-bundle-budget.mjs`) :
  retirer d'abord une règle morte avant d'en ajouter une, l'administrateur seul relève.
  Vérifier en sombre (mesurer les couleurs calculées) après toute retouche ;
  un scénario e2e mesure frise, dimanches et mois du fractionnement.
- `src/styles/14-planning-commands.css` : commandes du planning (cadre de la
  rubrique, flèches `.period-step` du mois, jours travaillés, effacement,
  choix d’un planning PDF), un bloc par composant, importé après la feuille 14.
  Le panneau du mois (`.choice-picker-menu.month-card-picker`) est dans
  `06-planning-calendar.css`.
- `src/styles/19-leave-page.css` : page Congés (soldes, règles des congés,
  absence longue, volets heures, mécénats et CET), importée par `main.tsx`
  après `dataManagement.css`. Les soldes se répartissent dans une seule grille
  en deux groupes : trois cartes « Soldes à poser » (`CA`, `RTT`, `Fract.`) à
  anneau circulaire SVG (`.leave-balance-ring`, `RING_RADIUS = 24`) et sept
  mini-tuiles compactes « Autres absences » de hauteur uniforme (`46 px`),
  avec `Accident de travail` pleine largeur en dernière ligne. Le mémo
  « Règles des congés » est allégé : fond sable, trois cartes blanches sans
  liseré, un point de couleur devant chaque titre, éphémérides pâles, congés
  reportables en une phrase, paliers et barème sans pastilles.
- `src/styles/14-pay-page.css` et `src/styles/14-documents-contacts.css` :
  Ma paie, puis Documents et contacts et les plannings PDF, un bloc par
  composant, importées après `14-planning-commands.css`.

## Composants d'interface autonomes

- `src/CalendarCleanup.tsx` : panneau et boutons « Effacer plusieurs dates ou
  notes ».
- `src/LeaveBalancesSection.tsx` : cartes des soldes, choix de l'année et accès
  aux reprises manuelles ; les dix briques se suivent dans une seule grille
  (« Soldes à poser » en anneaux circulaires SVG, puis « Autres absences » en
  mini-tuiles uniformes), sans volet « Autres congés ». Chaque bouton annonce
  son décompte dans son `aria-label`. Affiche aussi au-dessus de la grille les
  rappels proactifs calculés par `src/leaveReminders.ts` (report des CA avant le
  30 avril avec compte à rebours et action « Poser des CA », puis suivi des
  paliers de fractionnement à partir de 2027).
- `src/planningIcs.ts` : export agenda RFC 5545 (`.ics`, Apple Calendrier /
  Google Agenda / Outlook) des jours travaillés, échanges, congés, notes,
  heures supplémentaires et mécénats de l’année choisie, chargé à la demande via
  `deferredScreens.ts` depuis la fenêtre `PdfDownloadPage.tsx` (« Mon agenda
  téléphone »).
- `src/CetSection.tsx` : configuration, simulation, opérations et historique du
  compte épargne-temps, dans sa fenêtre de la page Congés.
- `src/CetFormDialog.tsx` : saisie guidée des formulaires officiels d’ouverture,
  d’alimentation et d’indemnisation du CET ; s’ouvre par-dessus la fenêtre de
  Mon CET (Échap ne referme que le formulaire).
- `src/LeaveToolWindow.tsx` : la fenêtre où s’ouvre chaque rubrique de la page
  Congés (heures, mécénats, Mon CET), avec sa barre « Retour » qui reste en
  haut. Le piège de focus, Échap et le retour de la main viennent de
  `src/useModalAccessibility.ts` : une fenêtre ouverte depuis une autre
  (déclaration d’heures, formulaire du CET) se referme sur le bouton qui
  l’avait ouverte.
- `src/CetWindowReminder.tsx` : rappel de l’alimentation du CET sur l’accueil,
  du 15 novembre au 31 décembre (placé par `AppShellChrome.tsx` sous les
  messages de l’équipe). Un parcours guidé : une frise de trois étapes
  (« Votre CET », « Son solde », « Demande ») et l’étape en cours dans la
  carte, avec un seul geste. « Avez-vous un CET ? » sans CET suivi, qu’il
  n’ait jamais été renseigné ou qu’on ait répondu « Je n’ai pas de CET »
  (le but est aussi de pouvoir en ouvrir un) : « Oui » fait saisir le solde
  du relevé RH sur place (`cetBalanceError` et `openedCetAccount`, partagés
  avec Mon CET), « Non » demande confirmation, enregistre un compte désactivé
  et fait taire le rappel jusqu’à l’année suivante (l’année est retenue sur
  l’appareil seulement, `cetDeclinedYear` et `rememberCetDeclined` de
  `cet.ts` ; Mon CET rappelle la réponse et propose la demande d’ouverture
  ou le solde à indiquer), « Pas encore » ouvre la demande d’ouverture
  (cible `cet-opening`). Jusqu’au 17 novembre 2026, « Non » coupait le
  rappel pour de bon. Puis « Vous pouvez verser jusqu’à N
  jours » avec la barre par origine (`cetDepositableDays`, partagé avec
  Mon CET) et « Préparer ma demande », ou « Encore N CA à poser » et
  « Poser des congés ». Compte à rebours orangé à partir du 24 décembre. Disparaît une fois l’alimentation
  de l’année enregistrée. « Plus tard » la replie en bandeau dont le texte
  défile comme un flash info (`.cet-ticker`, `cetTickerParts`) : le liseré
  taupe de la carte, « CET » en étiquette, les phrases en italique séparées
  par des losanges, et un filet en bas qui avance du 15 novembre au
  31 décembre (`cetWindowElapsed`) ; orangés la dernière semaine. Sur
  l’appareil seulement : elle le reste les jours suivants et ne se redéplie
  d’elle-même que le 24 décembre ; touché, le bandeau la redéplie. Tant que
  « Mise en route » reste ouverte sur l’accueil (`defer={setupOpen}`), la carte
  se replie aussi en bandeau pour lui laisser la place et se redéplie dès
  qu’elle se ferme. Le
  défilement s’arrête sous le doigt, la souris ou le clavier, et pas du tout
  avec « réduire les animations ». « Préparer ma demande » ouvre Congés › Mon CET avec le
  formulaire d’alimentation (cible `cet-funding` de `helpTargets.ts` :
  `LeaveManagementPage` ouvre la fenêtre, `CetSection` le formulaire). En démo, `?date-cet=2026-12-26`
  la montre à une autre date. Styles dans `adminHomeMessage.css`, sombre dans
  `darkTheme.css`. Le bouton touché disparaît : la main passe à ce qui le
  remplace (le bandeau, le geste de l’étape, le champ du solde) par l’état
  `focusNext`, rendu avec sa cible. Ce n’est pas une référence : React
  termine les effets d’un rendu précédent avant de traiter un geste, et
  l’un d’eux consommait la consigne quand le champ n’existait pas encore
  (« Oui » touché juste après un rendu de l’appli ; corrigé le 23 novembre
  2026).
- `src/ExpoHomeNotices.tsx` (`expoHomeNotices.css`, chargé à part) : à
  l’ouverture de l’accueil, pour tous les comptes, l’annonce des expositions
  dans une fenêtre (`.modal-card`, posée par `AppShellChrome.tsx` ; d’abord
  une carte en haut de l’accueil, l’administrateur a préféré une fenêtre le
  21 novembre 2026), avec un seul bouton « Compris », qu’Échap presse ; elle
  attend que la fenêtre de mise à jour soit refermée, et que le serveur ait
  répondu ou soit hors d’atteinte (`calendarSettled` de
  `useCalendarDataState`, posé par `useApplicationStartup` ;
  `programAdminKnown` pour le programme) : ouverte sur la copie gardée de
  l’appareil, elle se refermait seule quand le message avait déjà été lu
  ailleurs. Les règles sont dans
  `src/expoNotices.ts`
  (`computeExpoNotices`) : les Galeries 3 et 4, 7, 8, 9 et 10, la
  Galerie 6.1, le Palais des enfants et la Nef, pas les salons ; un message
  la veille de l’ouverture (encore affiché le jour même s’il n’a pas été
  lu), un autre sept jours avant la fin, qui revient chaque jour jusqu’au
  dernier avec le nombre de jours restants recalculé ; une exposition d’une
  semaine ou moins (un salon de la Nef) n’a que le message de la veille, qui
  dit combien de jours elle reste ouverte ; une exposition « à confirmer »
  ne s’annonce pas. Le programme lu est celui des Expos : le programme
  livré, mis à jour par ce que l’administrateur a validé dans la veille du
  site (`mergeSharedGrandPalaisProgram`, sorti dans
  `src/grandPalaisProgramMerge.ts` pour ne pas charger tout l’écran des
  Expos) ; la Galerie 6.1 n’existe que par là. « Compris » retient le repère
  de chaque annonce (sens, espace, date, titre) sur l’appareil, puis sur le
  compte (`expoNoticesSeen` du profil, `save-form-profile` ; le serveur
  ajoute les repères à ceux déjà gardés et oublie ceux de plus de deux
  semaines, `src/expoNoticesSeen.ts`) : le message se tait alors sur le
  téléphone comme sur l’ordinateur. Un compte sans profil n’a que
  l’appareil. En démo, `?date-expo=2026-12-01` montre un autre jour. Sur le
  serveur des parcours e2e (`VITE_E2E_DEMO`), la fenêtre ne s’ouvre que si le
  parcours la demande (`?date-expo=` ou `planning:e2e-expo-notices`) : elle
  couvrirait sinon l’accueil de tous les parcours, certains jours. Tests :
  `expoNotices.test.ts`, `ExpoHomeNotices.test.tsx`, deux scénarios e2e
  (« l’accueil annonce une exposition… », « « Compris » sur une annonce
  d’exposition est retenu par le compte… »).
- `src/grandPalaisProposalChanges.ts` : ce qui a changé entre la version
  gardée d'une exposition et celle lue par la veille (titre, précision,
  dates, espace, chaque tarif ajouté, retiré ou modifié) ; une proposition
  « Informations modifiées » l'affiche ancien → nouveau.
- `src/MealVouchersScreen.tsx` (`mealVouchers.css`) : « Titres repas », un
  sous-écran de Ma paie (`payScreen: "meal"`), ouvert depuis « Pour aller plus
  loin », la liste des raccourcis, le profil (qui n'a plus de champ de retenue)
  et le geste d'un écart du bulletin, toujours en haut de page (`setPayScreen`,
  `usePayUiState.ts`). La valeur du titre (10,30 € ou 9,90 €, qui
  donnent la part de l'agent), puis le nombre de titres de chaque mois :
  trois choix sous « Choisissez une répartition » (`.meal-vouchers-choose`).
  Deux modèles en cartes demi-largeur (`.meal-vouchers-model` : le nombre par
  mois, la courbe des douze mois et leurs initiales, réduites à J et D sur
  carte étroite par une requête de conteneur, ce qui distingue le modèle
  (`MODEL_NOTES`, « puis 20 en nov et déc ») et le total, une coche ronde
  pour le choix), puis la carte « Sur mesure » (`.meal-vouchers-custom`),
  sœur des deux autres : même liseré, même coche, une courbe en pointillés
  « à remplir » (`CUSTOM_SHAPE`) qui se colore une fois choisie, à droite du
  titre, ou dessous sur carte étroite (requête de conteneur à 18,4 rem). Les
  douze cases à petites flèches n'apparaissent qu'avec elle (20 par mois au
  plus, 220 par an). Sous la répartition, d'un filet (`.meal-vouchers-sum`) : le compte de
  l'année en sur mesure, la part de l'agent et l'alerte de dépassement ; il
  n'y a plus de carte « Sur l'année » à part. En sombre, le choix garde sa
  teinte et sa coche blanche (`darkTheme.css`). Sous l'année, trois lignes mènent à Docs (`MEAL_VOUCHER_LINKS`) :
  les horaires de retrait (dossier « Titres repas : retrait », cible
  `meal-folder`), les formulaires (dossier Brantôme, `meal-forms`) et le
  contact (Contacts Pompidou › Tickets restaurants, `meal-contact`). L'entrée
  d'historique ouverte ainsi porte `returnTo: "meal"` (`requestSection`) : la
  flèche ← du dossier ou de la rubrique de contacts fait alors `history.back()`
  et ramène à Titres repas, comme le bouton Retour du téléphone
  (`returnsToMeal`) ; un onglet de Docs choisi à la main efface la marque. L’écran dit à qui écrire pour changer son nombre de titres
  (bimpli@centrepompidou.fr). Les règles sont dans `src/mealVouchers.ts` : `mealVoucherRetention`
  donne la retenue du mois, à la paie du mois (`useMonthPayEstimate`) comme à
  l'année (`useYearPayOverview`). Gardé dans le profil sous l'année
  (`meal_voucher_plans`, envoyé entier, `sanitizeMealVoucherPlans`) ; une année
  reprend le dernier choix fait avant elle, jamais l'inverse. Sans rien de
  renseigné : 20 titres par mois, donc rien en décembre, au montant lu sur le
  bulletin ; ce montant donne aussi d'emblée la valeur du titre. Sans valeur,
  « Enregistrer » répond en le disant sur sa carte ; une fois enregistré, une
  confirmation prend sa place, et il revient au moindre changement de formule.
- `src/PayYearOverview.tsx` : « L'année en un coup d'œil », quatrième carte de Ma paie — les totaux de l'année (brut, primes, mécénats, impôt, net perçu,
  dans la langue des lignes de la paie), le net mois par mois en barres, les
  douze mois en tableau, chacun ouvrant son détail du calcul (dans
  `.pay-year-table-shell`, qui défile de côté sans élargir la page ; sous
  400 px le tableau se resserre pour tenir à police normale). Les chiffres
  viennent de `src/yearPayOverview.ts` (calcul pur, mêmes formules que la
  paie du mois) alimenté par `src/useYearPayOverview.ts` (profil de paie
  effectif de chaque mois, primes de l'année, maladie, grève, heures sup,
  mécénats) ; un mois dont le bulletin a été vérifié prend le brut et le net
  avant impôt réels gardés dans le compte. Écran `year` de `PayPage`.
- `src/PayEstimateDetails.tsx` : détail de la paie du mois — la cascade « Du
  brut au net », dont chaque étape s'ouvre sur son calcul (composition du
  brut, cotisations, passage au net), sans tableau qui la répète dessous —,
  navigation, heures supplémentaires et mécénats.
- `src/WorkTimeDialogs.tsx` : saisie des heures supplémentaires, récupérations,
  mécénats et crédits manuels. Les champs d'une fenêtre d'heures ne prennent
  leur style que dans `.overtime-form` (la grille des heures manuelles porte
  cette classe depuis le 11 novembre 2026) ; l'erreur d'horaires d'un mécénat
  n'apparaît qu'une fois les deux heures saisies.
- Lisibilité et toucher (audit du 11 novembre 2026) : une quinzaine de
  libellés sont passés à 11 px, chacun dans sa règle d'origine ; restent
  volontairement plus petits les chiffres des pastilles, le mois du petit
  calendrier des règles de congés et « jours de fermeture » des inter-expos
  (à 11 px, il poussait la date sous le filet sur petit écran). Les petites
  cibles gardent leur dessin : un `::after` invisible porte leur zone de
  toucher à 36 px environ (liste dans `productRefinements.css` ; « Pas
  maintenant » ne s'étend que vers le bas, la ligne du dessus ouvre l'étape).
  Un champ de recherche qui contient du texte n'a plus de loupe : la croix du
  navigateur prend sa place. `BalanceDetailDialog` dit « Jours passés / à
  venir » pour un suivi (maladie, grève…), « Congés » pour un solde.
- La pose de congé passe par une fenêtre dédiée (`src/LeaveRequestWindow.tsx`,
  chargée à la demande depuis `PlanningWorkspace`, `leaveRequestWindow.css`)
  qui réunit le choix du type/durée, le calendrier harmonisé, le résumé et la
  validation ; la grève et l'annulation sélective du mois s'appuient sur
  `RequestSelectionPanel`. `MecenatSignupList.tsx` intègre aussi un mini-calendrier.
- La fenêtre du mécénat est étiquetée « Heures et mécénats », plus « Ma
  paie » : elle s'ouvre depuis Congés. Deux boutons de déclaration posés dans
  Ma paie › Primes et jours fériés le 12 novembre 2026 ont été retirés le même
  jour, à la demande de l'utilisateur.
- Cohérence (audit, 12 novembre 2026) : les flèches de dépliage sont des
  chevrons dessinés en CSS (`productRefinements.css`, liste des sélecteurs ;
  le caractère « ⌄ » du code se lisait comme un « v ») ; un seul bouton plein
  terracotta par groupe, les autres en contour (« Ajouter des heures
  manuellement », « Mes droits sont déjà ouverts ») ; les deux boutons
  d'effacement groupé partagent le contour rouge du danger. L'en-tête d'un
  sous-écran de Ma paie garde « Ma paie » : son nom est dans sa barre de
  retour (`pay-detail-sticky-header`), qui ne répète plus « Ma paie ».
- `src/LeaveDialogs.tsx` : reprise des absences antérieures et sélection manuelle
  d'une période de congés.
- `src/PlanningView.tsx` : grille mensuelle et contenu de recherche des notes.
- `src/PlanningDialogs.tsx` : horaires, avertissements, confirmations et messages.
- `src/RequestValidationSummary.tsx` : contrôle des dates, types, horaires et
  impact juste avant la validation d’une demande.
- `src/ChoicePicker.tsx` : sélecteur réutilisable.
- `src/AuthScreen.tsx` : connexion Netlify Identity.
- `src/fractionRules.ts` : jours de fractionnement des agents d'accueil dès
  2027 (CA posés hors mai–octobre : 4 j → 1, 7 j → 2) ; partagé avec
  `netlify/lib/calendar-actions/save-request.mts`.
- `src/annualCarryOver.ts` : report des CA jusqu'au 30 avril suivant, partagé
  avec la validation serveur des demandes.
- `src/LeaveInfoCard.tsx` : ligne « Infos congés » au-dessus des soldes
  (report, fractionnement, congés exceptionnels ; les congés reportables au
  30 avril en une phrase, virgule et « et » posés par le CSS pour qu'aucune
  ligne ne commence par un séparateur ; en sombre, les mois qui comptent pour le
  fractionnement gardent un fond vert franc, retouche de `darkTheme.css`) ; `src/longAbsence.ts` et `src/LongAbsenceNotice.tsx` :
  absences de 31 jours et plus et courrier de dérogation.
- `src/rememberedSession.ts` : « Rester connecté » ; copie de secours de la
  session, renouvellement du jeton au retour et nouvelle tentative des appels
  `/api/` refusés pour « connexion requise ». Garde aussi le dernier
  planning du compte pour l'ouverture immédiate (`e2e/instant-open.spec.ts`).
- `netlify/lib/identityUser.mts` : utilisateur connecté côté serveur, lu dans
  le jeton vérifié par Netlify.
- `src/DataManagementDialog.tsx` et `src/dataManagement.css` : sauvegarde,
  import et suppression des données.
- `src/ConnectionStatus.tsx` : état de la synchronisation.
- `src/AppNavigation.tsx` : en-tête et dock communs à tous les écrans. Plus
  de menu ☰ (retiré en octobre 2026, il répétait le dock) : l’en-tête garde
  deux boutons ronds, la mise à jour et le compte. Le menu du compte réunit
  l’identité, le mode sombre, « Mon profil » (depuis le 12 novembre 2026 : son
  résumé sous l'entrée, « Groupe 2 · Fonctionnaire · Zone C », et la fiche
  `ProfileSheet` de `HelpSheet.tsx`, même fenêtre que la liste des raccourcis
  par `SheetShell` — quatre groupes : Mon travail, Mon planning, Mes
  collègues, Application ; chaque ligne donne la valeur du réglage et
  l'ouvre là où il existe déjà ; les lignes sont bâties par `profileColumns`
  dans `AppShellChrome` ; le nom dans l'annuaire vient du dernier annuaire lu,
  `colleagueBoardCache`), Mes données, Installer l’application (démo ou
  navigateur qui sait installer), la messagerie interne et les outils de
  l’administrateur, puis la déconnexion ; les messages non lus de
  l’administrateur se lisent en pastille sur le bouton du compte
  (`account-feedback-badge`). Styles du menu du compte et de la mise à jour :
  `src/styles/18-account-and-update.css`.
- `src/AdminToolsPanel.tsx`, `src/adminTools.css`, `netlify/functions/admin-tools.mts`
  et `netlify/lib/adminTools.mts` : aperçu invité, message temporaire, rappel
  des jours fériés (`HomeAdminMessage.tsx`, raccourci vers les choix), groupes,
  corbeille de 30 jours et suivi des alertes. `admin-publications.mts` exécute
  les publications programmées chaque minute ; tests dans `admin-tools.function.test.ts`.
- `src/FeedbackMessenger.tsx`, `src/feedbackMessenger.css` et
  `src/useFeedbackMessaging.ts` : formulaire de retour privé, boîte de réception
  administrateur, réponses personnalisées, suppression, pastille de messages
  non lus et alertes privées centrées. Historique des messages collectifs
  (`feedback/broadcasts/`, repères `feedback/broadcast-seen/`) : qui les a vus
  et quand, anciens envois reconstitués (seuls les destinataires connus) ;
  texte relu en entier et corrigé (`edit-broadcast`, réaffichage possible) ;
  invités nommés, jamais par adresse. Les alertes centrées
  (`.feedback-resolution-alert`, aussi pour les documents partagés) ne
  dépassent jamais l'écran : un long texte défile dans sa colonne, le bouton
  reste visible. Avant le 10 novembre 2026, un long message collectif avec
  une grande police poussait « D’accord » hors de l'écran et bloquait
  l'application ; scénario e2e « un long message de Mika… ».
- `src/AppDialogLayer.tsx` : assemblage des dialogues, messages, confirmations
  et panneaux de gestion qui restent pilotés par l’orchestrateur.
- Composants de rubrique sortis du JSX d’`App.tsx` en octobre 2026, même
  code, même rendu. Chacun reçoit des objets de props regroupés — les états
  d’un hook (`appShellUi`, `planningUi`, `workTimeUi`, `payUi`,
  `calendarData`…) ou un objet `actions` — qu’il destructure sous les noms
  d’origine ; les états et les mutations restent dans `App.tsx`.
  `src/AppShellChrome.tsx` : la coque (en-tête et menu du compte, navigation,
  propositions d’installation, aperçu invité et outils de
  l’administrateur, rappel des jours fériés).
  `src/HomeSectionScreen.tsx` : l’accueil (tableau de bord, premières étapes,
  notes à venir ; charge `HomeDashboard` dès le module).
  `src/LeaveSectionScreen.tsx` : la page Congés (soldes, CET, heures,
  absence longue, archive des demandes).
  `src/PaySectionScreen.tsx` : Ma paie, livré avec les écrans différés ;
  construit le contenu et la page pour `src/PayScreen.tsx`.
  `src/DocumentsSectionScreen.tsx` : Documents et contacts, programmation GP
  et plannings des collègues.
  `src/PlanningWorkspace.tsx` : l’espace du planning (barre de commandes,
  plannings PDF, panneaux d’une demande ou d’une sélection, calendrier du
  mois, échanges, effacement groupé ; `renderDay` reste dans `App.tsx`).
  Depuis le 9 novembre 2026, `MonthNavigation` (`src/MonthNavigation.tsx`,
  `month-card-nav`) est toujours en tête du calendrier et c'est le seul
  endroit où l'on change de période : « Novembre 2026 » y est un seul bouton
  (« Mois du calendrier », `aria-haspopup="dialog"`) : un `ChoicePicker` en
  mode panneau (`header`, `footer`, `panelLabel` ; le menu, au niveau de la
  fenêtre, prend le rôle `dialog` « Mois et année du calendrier » et la classe
  `month-card-picker`) : l'année et ses flèches « Année précédente / suivante »
  (`MonthPanelYear` ; elles changent la vue tout de suite, le panneau reste
  ouvert), les douze mois (`monthOptions`, `listbox` « Mois du calendrier »
  dans `.choice-picker-options`, le mois affiché `.active`, celui d'aujourd'hui
  `.today-month` et `aria-current="date"`), puis « Aujourd'hui » (`goToday`).
  Ses flèches « Mois précédent / suivant » l'encadrent. Garder ce sélecteur au
  chargement initial compte : sans lui, Rolldown sortirait `ChoicePicker` dans
  un morceau à part (2,7 Kio de plus). Le même jour, la barre de période
  de `PlanningCommandCenter` (mois, année, Aujourd'hui, `calendar-toolbar`) a
  disparu : elle doublait cette barre ; la carte Mon planning pose trois
  chiffres à même la page (`ul.worked-days` : `.worked-days-month` jours
  travaillés du mois, `.worked-days-leave` jours d'absence du mois, toutes
  absences posées confondues, congés de tous types, Divers, grève, maladie,
  récupérations et demi-journées, soit `onLeave` tiré de
  `personalPresenceForDate` ; `.worked-days-year` le travail de l'année
  affichée dans le calendrier, `workedDays.year` et `tense` venant de `view` :
  jours restants pour l'année en cours, jours de travail de l'année entière
  pour une année à venir, jours travaillés pour une année passée ; la pilule
  et son volet ont disparu le même jour). Depuis le 11 novembre 2026, changer
  d'année dans le calendrier change aussi celle des soldes (`absenceYear`,
  `App.tsx`) : la rubrique Congés et « Congés restants » de l'accueil
  (`leaveYear`, « en 2027 » à la place de « à poser ») suivent l'année
  choisie puis les vacances scolaires, avec sous
  l'interrupteur la période en cours ou la prochaine de la zone
  (`.school-vacation-next`, `nextSchoolVacation` et `vacationShortName` dans
  `SchoolVacationUi.tsx`). Auparavant la barre
  du mois ne se répétait que pendant une demande, un souhait ou une
  récupération, quand le panneau séparait la barre du haut de la grille. Le
  composant a son propre fichier à dessein : `PlanningView.tsx` est aussi
  chargé par des modules différés (`HomeDashboard`, `WorkExchangeDatePicker`)
  et y importer un sélecteur sortait react-dom et jsx-runtime dans des
  morceaux à part (1,6 Kio de JavaScript de plus). Un scénario e2e passe par
  `openMonthPanel`, `pickCalendarMonth` ou `goToCurrentMonth`
  (`e2e/app.spec.ts`) et cible `.month-card-nav` plutôt que « Mois suivant »
  seul.
  `src/PlanningDialogLayer.tsx` : les fenêtres du planning (échange, choix
  d’une demande, souhaits, groupe, fiche du jour, détail d’un solde), rendues
  avant `AppDialogLayer`. Dans la fiche du jour (`src/DayDetailDialog.tsx`),
  « Déjà posé ce jour » vient de `src/DayLeavePeriods.tsx` : une ligne par
  absence, pastille à la couleur du type (`TYPE_COLORS`), type, puis
  « Journée entière », « Matin » ou « Après-midi », ou les dates d’une absence
  de plusieurs jours ; « Modifier » et la corbeille à droite, qui passent sous
  le texte quand la place manque (test de rendu `DayLeavePeriods.test.tsx`). `src/scrollWhenReady.ts` amène à une ancre d’un
  écran chargé à la demande. Les contrôles textuels d’`uiRefinement.test.mjs`
  et `formSecurity.test.mjs` lisent ces fichiers avec `App.tsx` ;
  `AppShellChrome`, `HomeSectionScreen` et `DocumentsSectionScreen` ont un
  test de rendu (`renderToStaticMarkup`, rubriques différées remplacées par
  des témoins ou rendues après leur chargement).
- `src/HomeDashboard.tsx` : tableau d’accueil « en un coup d’œil ». La
  prochaine note montre la première note du jour, puis « +N (voir) » quand
  il y en a d’autres : chaque ligne d’une note compte, celles d’Agnès aussi
  (`noteLines` dans `appModel.ts`, partagé avec « Mes notes ») ; le libellé
  vocal les cite toutes. Sur la fiche du jour et dans « Mes notes », `NoteText`
  affiche un point rond devant chaque ajout (`noteDisplayLines`), même si le
  texte enregistré porte encore un trait ; « Ajouter une note » écrit « • »
  (`appendNoteBullet`). La carte « Mes notes » garde son fond sable quadrillé
  comme un bloc-notes (`productRefinements.css`) ; sa barre de recherche
  n'apparaît que dans le volet déplié (`NotesPanelContent`, `useNoteLists` ;
  retirée puis rétablie le 8 novembre 2026) ; son
  bouton « Ajouter une note » est posé à 30 px de la flèche, 26 sur écran
  étroit (`sharedNotes.css`). Les blocs sont des lignes (icône, libellé et
  précision, valeur) : empilées sur téléphone et sur le Z Fold ouvert, en
  deux colonnes lues de haut en bas sur grand écran (`homeOverview.css` :
  deux lignes par colonne jusqu'à quatre blocs, trois au-delà, filet
  vertical entre elles). Les cartes côte à côte ont été retirées le
  4 novembre 2026 : à 160 px, libellés sur trois lignes et note illisible.
  « Mise en route » (depuis le 13 novembre 2026) : un anneau dit les étapes
  réglées (faites ou écartées), une frise les montre toutes (rond coché,
  numéro, tiret si écartée), et une carte met en avant l’étape à faire avec
  son bouton (`action` : « Choisir », « Renseigner »… ; `short` donne son nom
  dans la frise, `HomeSectionScreen`). Toucher une étape de la frise la met
  dans la carte ; « Pas maintenant » l’écarte et passe à la suivante,
  « Reprendre » la rouvre. Disparaît quand tout est fait ou écarté (mémoire
  `planning:setup-dismissed-v1:*`). Styles en fin de `homeOverview.css`,
  sombre dans `darkTheme.css` ; elle garde le cadre et l’en-tête crème
  communs (`.home-setup-alert`, `productRefinements.css`).
- « Liste des raccourcis » (anciennement « Que cherchez-vous ? », renommée le
  1er novembre 2026) : une petite pastille crème au même endroit de
  chaque en-tête, en bas à gauche — trois lignes de liste dans un
  rond (une loupe jusqu'au 12 novembre 2026 : la fenêtre n'a pas de recherche), flèche au bout, entière dans la partie foncée avant la diagonale (`AppHeader`, style dans
  `src/pageHeaders.css`), même surface que les trois commandes du haut, le
  texte à la couleur foncée de l’en-tête. Sur grand écran, le titre est centré
  au-dessus (en-tête de 150 à 176 px). Sur téléphone, l'en-tête fait 150 px
  depuis le 8 novembre 2026 (170 auparavant) : l'étiquette « Planning solo »
  en haut de la case, à hauteur des commandes ; le titre centré dans la
  colonne de gauche, sur deux lignes s'il est long (« Congés et
  récupérations », « Documents et contacts ») ou s'il est fait de deux mots
  posés chacun dans un `span` (« Programme / GP », « Planning / partagé », à
  toutes les largeurs), jamais sous un bouton ; la pastille à 12 px du bas.
  Le corps du titre va de 1,55 à 2,1 rem selon la largeur (1,7 à 2,3 jusqu'au
  8 novembre 2026) et ne dépasse pas 14 % de la largeur
  de sa colonne (unité `cqi`, le bloc du titre étant un conteneur) : à 344 px,
  « récupérations » tient même en police agrandie ; 6 px de marge au-dessus
  et au-dessous font plutôt allonger l'en-tête que toucher l'étiquette ou la
  pastille (vérifié à 344, 360 et 412 px, police 100 % et 125 %). Sur
  téléphone, la zone des commandes de l’en-tête est en `display: contents` :
  chaque commande (mise à jour, compte) est une case de la grille, en haut à
  droite, et garde son propre `z-index` au-dessus du titre (`pageHeaders.css`,
  utile tant que le titre s’étendait sur toute la largeur) ; le
  menu du compte, qui fait contexte d’empilement, reste au-dessus de la
  pastille (z-index 4 contre 3), sinon son menu déroulant passe dessous. Elle ouvre `src/HelpSheet.tsx` (`helpSheet.css`, chargée à la
  demande) : « Liste des raccourcis », une fine bande aux couleurs de l’en-tête
  en haut, puis directement les questions, sans champ de recherche (retiré le
  4 novembre 2026). Elles sont rangées en cinq thèmes courts. À l’ordinateur,
  deux colonnes (`THEME_COLUMNS`) : Documents (téléphone,
  formulaire administratif, formulaire de congé, les 3 groupes de collègues, code radio) et Expositions (fiche d’expo,
  dates d’une exposition, audioguide, inter-expos) à gauche ; Ma paie,
  Déclarer puis Mon planning (planning en PDF, partager mon planning) à
  droite. Sur téléphone, une seule colonne dans l’ordre Documents,
  Expositions, Mon planning, Ma paie, Déclarer (colonnes en `display:
  contents` et `order` dans `helpSheet.css`). Fond pâle, filets fins,
  liseré, titre et icônes à la couleur du thème (`group-${key}` : Documents
  en bleu, Expositions en ocre, Mon planning en prune, Ma paie en vert,
  Déclarer en terracotta ; teintes éclaircies dans `darkTheme.css`). Le
  panneau monte à 90 % de l’écran sur téléphone ; à l’ordinateur, il reste
  accroché en haut et tient sans défiler dès 900 px de haut environ. Les deux
  colonnes y ont la même hauteur : sous Expositions, le Grand Palais au trait
  (`GrandPalaisArt`, décoratif, à l’ocre des Expositions) prend la place
  laissée par la colonne de droite ; masqué sur téléphone. Le dessin est le
  fichier `public/help-art-grand-palais.svg`, posé en masque CSS et teinté
  par `currentColor` : il ne pèse pas dans le budget JavaScript. L’exposition des Galeries 3 et
  4 (`galleryExpoFor`) y a deux lignes à son nom, séparées : sa fiche d’expo,
  le PDF du dossier Expo téléchargé d’un toucher (`useGalleryExpo` lit le
  dossier une fois à l’ouverture, `expoSheetFor`, sinon le dossier s’ouvre ;
  `GalleryExpoRow`), et son audioguide (`AudioguideRow`), qui déplie sur place
  le QR code à scanner et le code d’accès. `AppShellChrome` (`chooseHelp`) change de page,
  et refuse de compiler si une question n’y a pas de chemin (`never`) ;
  un écran qui renvoie vers une autre rubrique passe par `requestSection`
  (la coque écoute avec `useSectionRequest` : Titres repas de Ma paie vers le
  dossier « Titres repas : retrait » de Docs, cible `meal-folder`, et retour
  par « meal ») ;
  l’onglet ou la sous-page s’ouvre par `src/helpTargets.ts`
  (`requestHelpTarget` / `useHelpTarget`), lu par `UsefulResourcesHub`,
  `UsefulContactsSection` (codes radio), `UsefulFormsSection` (accident,
  dossier Expo),
  `ColleaguePlanningPage` (« Partager mon planning » ouvre la liste des
  collègues, « Les 3 groupes de collègues » la fenêtre `ColleagueGroupsDialog`,
  rendue hors du tableau pour s’ouvrir même quand il est absent ; hors d’aujourd’hui ou de la semaine en cours, une pastille
  « Aujourd’hui » / « Cette semaine » sous le titre du tableau y ramène,
  `colleague-today-step`), `GrandPalaisProgramSection` (onglets ; les dates d’une exposition ouvrent
  « Par espace » et descendent au choix des espaces, les inter-expos au
  détail des périodes) et `LeaveManagementPage` (heures et
  mécénats, CET). Une demande non servie s’oublie après 8 s. « Un
  formulaire de congé » (le formulaire de demande, vierge, `openBlankForm`,
  comme « Formulaire vierge » de Congés) est dans Documents, après « Un
  formulaire administratif » : il s’ouvre sur « Demande de congés » (`?feuille=conges`)
  plutôt que sur la dernière feuille utilisée. « Poser un
  congé » ouvre le choix du congé ; le congé choisi, on arrive directement
  sur les jours du planning (`requestFromHelp` dans `App`, `beginRequest`
  avec `landing` « calendar »).
- `src/PlanningCommandCenter.tsx` et `src/PlanningDayCell.tsx` : commandes du
  calendrier et rendu interactif d’une journée.
- `src/WorkExchangeDialog.tsx`, `src/WorkExchangePanel.tsx`,
  `src/workExchange.ts` et `src/useWorkExchangeActions.ts` : échanges complets
  entre collègues, toujours constitués d’une date cédée et d’une date rendue,
  sans ordre chronologique imposé et sans effet sur la paie ni les congés.
  L’écran demande d’abord le collègue (son groupe vient de l’annuaire), puis
  propose seulement les dates adaptées : calendrier ouvert d’emblée
  (`WorkExchangeDatePicker`, `initiallyOpen`) sur vos journées où son groupe
  est en repos, puis sur les siennes ; dans l’onglet « Jour férié », vos
  fériés où il est en repos, puis les siens : ceux de l’année du vôtre et tous
  ceux encore à venir, même d’une autre année et avant le vôtre
  (`holidayExchangeChoices`) ; un férié s’échange contre un férié de n’importe
  quelle année. Changer de groupe garde les dates qui
  conviennent encore. En mode sombre, le calendrier reprend les couleurs du
  planning (`darkTheme.css`) ; la formation y est, comme dans le planning,
  d'un gris plus prononcé (#9e9e9e) que le gris clair du mode jour depuis le
  9 novembre 2026, pour se détacher du beige des jours travaillés. Un congé
  ou une récupération posé sur une formation y prend sa couleur, comme en
  clair (depuis le 12 novembre 2026, la case restait grise en sombre).
  Un échange proposé par un collègue (`netlify/functions/colleagues.mts`,
  `src/ColleagueRequestNotice.tsx`) est contrôlé à l’acceptation avec les mêmes
  règles (`validateWorkExchange`, groupe du profil du destinataire).
- `src/LeaveManagementPage.tsx` : composition de la page congés et
  récupérations. Les trois tuiles (heures, mécénats, CET) forment un menu :
  chacune ouvre sa rubrique dans une fenêtre (`LeaveToolWindow.tsx`), où
  « Retour » ramène au menu. La fenêtre est une entrée de l'historique
  (`leaveTool` dans `history.state`) : le bouton Retour du téléphone la
  referme aussi ; la page s'ouvre toujours sur le menu. Jusqu'au 17 novembre
  2026, la rubrique se dépliait sous sa tuile.
- `src/PayPage.tsx`, `src/PayDashboard.tsx` (Ma paie : le mois et le net,
  les lignes de la paie — sous chaque montant, en toutes lettres, où la ligne
  mène (`go`, `pay-bulletin-line-value em`) : le fixe « Voir le profil »
  (Profil et réglages se déplie, l’écran y descend), les primes « Voir les
  primes », chaque retenue « Voir le calcul », qui ouvre « Détail du calcul »
  sur son étape dépliée (`requestHelpTarget("pay-…")`, lu par
  `PayTotalsExplained` dans `PayEstimateDetails.tsx`) ; une ligne reprise du
  bulletin ou barrée ne mène nulle part —, le bouton « Vérifier le bulletin », puis trois
  entrées de même facture — primes et jours fériés, détail du calcul, profil
  et réglages, ce dernier déplié sur place avec ses éléments de paie, sans
  volet intermédiaire ; dès 900 px, `payBulletin.css` range la paie du
  mois, le bouton, son panneau ouvert et les raccourcis à gauche, les lignes
  à droite sur toute la hauteur — `.pay-bulletin-layout` en `display:
  contents`, aires de grille sur `.pay-dashboard.pay-bulletin`, dernière
  rangée souple —, profil et réglages dépliés dessous ; sur téléphone,
  l'ordre du code), `src/PayMonthNav.tsx` (le navigateur de mois commun
  aux trois écrans), `src/PayAllowancesSection.tsx` et
  `src/PayslipCheckSection.tsx` : navigation paie, primes et composition du
  contrôle du bulletin ; `src/SundayDetailsList.tsx`, chargé à l’ouverture,
  détaille les dimanches par paie, reports compris (une demi-journée se lit
  dans la pastille du jour, « 25½ », `.sunday-day.half`). Le contrôle délègue les blocs autonomes à
  `src/PayslipVerificationCard.tsx`, `src/PayslipCalibrationCard.tsx` et
  `src/PayslipSettingsSections.tsx` (résultat, calibration, arrêts et
  paramètres), sans changer la structure DOM attendue par les styles. Le
  résultat d'un bulletin (`src/PayslipGapResult.tsx`) se lit dans l'ordre :
  ce qui manque (ou est en plus) sur le net, le trio Prévu / Payé / Écart,
  « D'où vient l'écart » ligne à ligne jusqu'au net (chaque cause avec son
  geste en lien, ou « ✓ enregistré dans votre profil / reporté sur … »
  quand la lecture l'a déjà pris en compte). Seul ce qui diffère se dit :
  ni lignes identiques, ni tableau, ni liste des champs repris, ni lignes
  d'heures sup ou de mécénats « prises en compte ». Puis
  « Que voulez-vous faire ? » : « C'est normal : corriger ma paie » (le mois
  prend les montants du bulletin) ou « C'est une erreur : proposition de
  courrier à envoyer aux RH » (le courrier passe devant quand une partie de
  l'écart reste inexpliquée). Viennent ensuite « Ajouter une page » et « Vérifier un autre
  bulletin ». Ce qui a été
  lu (champs remplis, lignes absentes) est dit sans alarme : le rouge est
  réservé aux écarts. Le brut et le net lus tiennent en une ligne sous la
  période reconnue (`.payslip-read-values`), sans tuiles.
- `src/confirmDialog.tsx` : la question posée dans l'application à la place
  de `window.confirm` — `useConfirmDialog` (état, dans App), `ConfirmDialog`
  (rendue par `AppDialogLayer` dans un `<dialog>` natif ouvert en modal : la
  couche supérieure du navigateur, au-dessus des outils administrateur et de
  la messagerie), `useConfirm` (contexte, pour tout composant)
  et `browserConfirm` (repli sans fenêtre montée). Les hooks d'actions la
  reçoivent en option `confirmAction` ; les boutons se nomment d'après le
  geste (« Supprimer », « Élément fixe », « Analyser quand même »). La fenêtre
  de message (« Impossible de continuer ») ne sert qu'aux refus ; une réussite
  passe par le toast (`showSuccess`).
- `src/useAdminUiState.ts` : états d'interface de l'administrateur (aperçu
  invité, panneau d'outils, relecture, statut connu), hors d'App.tsx.
- `src/PdfDownloadPage.tsx` : page de téléchargement des documents. L'année
  se choisit en pastilles (l'année en cours et les deux suivantes,
  `pdfYears`), « Plus » ouvre les années suivantes ; les vacances en
  pastilles Non / Oui, tuile rose.
- `src/UsefulResourcesHub.tsx` : Documents et contacts. Deux tuiles côte à
  côte, Formulaires et Contacts (choix de l'administrateur le 22 novembre
  2026, parmi quatre propositions ; auparavant, un sélecteur segmenté) : un
  dessin dans une case teintée (`--tile-tint`, `--tile-ink`), son nom et ce
  qu'elle contient, « 11 documents », « 46 contacts » (`resourceTabDetail`) ;
  la tuile choisie est en couleur pleine (`--tile-fill`, qui reste foncée en
  mode sombre). Couleurs de l'appli depuis le 23 novembre 2026 (vert et bleu
  auparavant ; l'administrateur les voulait « plus dans la DA », une par
  tuile, et a pris « le V mais inverse les couleurs ») : Formulaires à la
  brique de l'appli (#985438, `--accent`), Contacts à l'ocre de l'en-tête
  Docs foncé (#7a6125). Les nombres
  viennent des rubriques elles-mêmes, dont une seule est montée à la fois :
  `UsefulFormsSection` dit le total de ses dossiers (`onDocumentCount`),
  `UsefulContactsSection` celui de ses deux annuaires (`onContactCount`,
  `countUsefulContacts`) ; `DocumentsSectionScreen`, qui reste monté, les
  garde d'une visite à l'autre, et les contacts préchargés au démarrage
  donnent le leur d'avance. Tant qu'un nombre n'est pas connu, la tuile dit
  « Dossiers » ou « Annuaires ».
- `src/UsefulFormsSection.tsx` : dossiers de formulaires et information tickets repas.
  L’encadré « Déclarer un accident de travail » porte une croix de secours.
  Comme `UsefulContactsSection.tsx`, l’en-tête se limite au surtitre et au
  titre (phrases d’explication retirées le 4 novembre 2026). Une recherche
  sans résultat le dit (« Aucun document ne porte ce nom. »). Les documents
  d'un dossier se lisent en fiches, les mêmes pour tous les comptes : un
  liseré de 6 px et un fond pastel à la couleur du dossier (`FOLDER_TONES`,
  posée en `--contact-category-accent` sur `.useful-form-download-list`, avec
  `data-folder` ; Brantôme est olive depuis le 23 novembre 2026, #5f6b27, ocre
  auparavant, et prend en mode sombre un olive plus vif, #a3b44c, dans
  darkTheme.css ; en sombre, le titre, l'icône et le rang des fiches prennent
  la couleur du dossier éclaircie), une
  icône, le rang et le format au-dessus du titre (« 1. PDF »), puis un bouton
  plein de 44 px, à la couleur foncée du dossier, réduit à l'icône de
  téléchargement (libellé masqué ; le lien garde son nom, « Télécharger »
  suivi du titre, pour les lecteurs d'écran). Seul ce bouton télécharge : la
  fiche ne se touche pas en entier. Un document à renvoyer par courriel
  (`sendTo`) le dit sous son titre (« À envoyer à » et l'adresse, cliquable).
  Les audioguides d'un dossier et les QR codes des visiteurs
  (`VisitorQrLinks.tsx`, dans Contacts) suivent le même format, avec leurs
  deux boutons bruns sous le titre. Seul l'administrateur reçoit en plus
  l'ajout d'un document, la date de publication, « Modifier » et le partage
  (`isAdmin`) ; le bouton de partage ajoute sa colonne
  (`.useful-form-download-card:has(.document-share-button)`). Les colonnes
  sont dans `14-documents-contacts.css` ; le cadre, le fond et les teintes
  dans `usefulDocumentAdmin.css`, sous la classe `doc-cards` que portent
  toutes les listes. Historique : du 20 au 22 novembre 2026, les comptes
  invités et collègues ont vu un sommaire numéroté (grand chiffre, fond
  coloré, bouton rond, filet blanc) pendant que l'administrateur gardait ses
  fiches ; le 22, il a demandé pour eux « la même présentation » que son
  compte, « sans les options administrateur », et les règles du sommaire ont
  été retirées.
  Pour voir ce que
  voient les autres comptes : `/?local-test=1&preview-feedback-role=user`.
  L'écran
  `.useful-resources-screen` n'a plus de fond : blanc, il dépassait en bande
  à angles droits sous la carte arrondie.
- `src/AbsenceFormReminder.tsx` : dans Formulaire SAP, « Télécharger » une
  demande d'absence (congés, récupérations, annulation, échange, férié,
  reconnue à son titre par `absenceFormFor`) ouvre d'abord une fenêtre qui
  propose de la remplir dans l'appli (lien vers `/formulaire/index.html?feuille=…`
  sur la bonne feuille, demande du planning en attente oubliée comme pour
  « Formulaire vierge ») ; « Télécharger le PDF vierge » reste dessous.
  Styles dans `absenceFormReminder.css`, mode sombre dans `darkTheme.css`.
- `src/DocumentAnnouncementNotice.tsx` et `src/usefulDocumentsApi.ts` : alerte
  centrée des nouveaux documents, lecture et ajout administrateur.
- `src/DocumentEditDialog.tsx` et `netlify/lib/documentVersions.mts` : remplacement
  du fichier et restauration des versions précédentes. `useful-document-file.mts`
  conserve les liens des formulaires intégrés ; leur cache privilégie le réseau.
- `src/WorkAccidentSection.tsx` et `src/useWorkAccidentActions.ts` : procédure
  fonctionnaire/contractuel, contacts, documents et périodes d’accident de
  travail marquées dans le planning sans carence ; seuls les CA superposés sont
  retirés et recrédités automatiquement, les autres congés restant modifiables.
- `src/UsefulContactsSection.tsx` : annuaires Pompidou et GP-RMN, appels et e-mails directs.
  Dans l’annuaire GP-RMN, un nom long (« Responsables accueil et caisses »)
  est coupé en deux moitiés qui restent entières (`nameHalves`, la pastille
  radio collée à la seconde) : il tient sur deux lignes au plus, quelle que
  soit la police. Sur le serveur Linux de GitHub, plus large que Segoe UI, il
  passait sur trois lignes (échec e2e mobile du 1er au 4 novembre 2026) ; le
  scénario rejoue la mesure avec Verdana agrandie à 125 %.
  Données : `netlify/lib/usefulContactsData.mts`, en service tant que
  l’administrateur n’a rien modifié depuis l’application (sinon l’annuaire vit
  dans le blob `useful-contacts/admin-directory`). GP-RMN suit la fiche
  « Service de l’accueil des publics » (octobre 2026), rangée par thème
  (`theme` : Urgences, Encadrement, Hall, Rotonde, Visiteurs ; `contactThemes`,
  les contacts ajoutés sans thème en dernier) et affichée par
  `ContactThemePanels` : depuis le 9 novembre 2026, un titre de chapitre par
  thème à sa couleur (signe, intitulé, compte), une carte par contact au fin
  liseré de la même couleur (nom sans le thème déjà écrit, `nameWithinTheme`,
  crayon de l'administrateur en haut à droite), et sous le nom une barre
  d'appel pleine largeur par numéro, 40 px de haut, le SMS en bouton à côté du
  portable (`14-documents-contacts.css`, mode sombre dans `darkTheme.css`).
  Auparavant : un panneau par thème, des pastilles de 130 px en colonne à
  droite du nom et une colonne SMS réservée, qui empilaient les numéros. Le
  canal radio (`radioChannel`) est une pastille à côté du nom, la précision
  (`context`) une petite ligne dessous ; `allowSms: false` retire le SMS d’un
  portable (responsables et superviseurs). Une modification depuis
  l’application garde ces réglages. Ailleurs (Pompidou, recherche), les
  cartes de contact (`ContactCards`) : le nom prend toute la largeur à côté
  de la pastille des initiales (une ligne, deux au plus), la place du bouton
  ✎ n’est réservée qu’à l’administrateur ; depuis le 12 novembre 2026, elles
  reprennent les barres de l'annuaire GP-RMN (`.contact-theme-number`,
  `.contact-theme-sms`, `--tone` au bleu du dossier Pompidou) : l'adresse,
  puis un numéro par ligne que l'on touche pour appeler, le SMS à côté d'un
  portable, sans libellé « Portable / Bureau » ni bouton « Appeler ». Un test refuse tout doublon de nom, numéro ou
  adresse.
  « Codes urgences radio » (FOX, TANGO…) : `netlify/lib/usefulRadioCodes.mts`,
  envoyés par `/api/contacts` aux seuls comptes connectés, jamais enregistrés.
- `src/GrandPalaisProgramSection.tsx` et `src/grandPalaisProgram.css` :
  programmation GP chargée à la demande (préparée au repos par
  `src/warmUpScreens.ts`), navigation par espace et périodes d’inter expos.
  Une galerie d’« Ouvert aujourd’hui » ouvre sa programmation dans « Par espace »
  (`openVenueProgram`). L’encadré d’une exposition (`ExpoCard`) regroupe ses infos dans
  `.expo-card-info`, puis les tarifs, puis les liens. Dès 1 000 px (souris)
  ou 1 101 px, une exposition qui a des tarifs les place à droite, derrière
  un filet à la couleur de la salle, deux par ligne ; les infos et les liens
  restent à gauche, et le côté le plus court se centre en hauteur (rangées
  souples `1fr auto auto 1fr`). Téléphone et Z Fold ouvert gardent l’encadré
  empilé (variante A1 retenue le 4 novembre 2026).
  Sous la recherche, les quatre vues (En ce moment, À venir, Par espace,
  Inter-expos) forment une bande de quatre cases, détachée de la carte
  qu’elle commande : chacune a sa couleur (`data-view` : vert, bleu, ocre,
  terracotta) en teinte pâle, sur son dessin et son libellé ; la vue choisie
  est en couleur pleine, écrite en blanc, et une pointe (`::after`, un carré
  tourné) la relie à la carte. Choix de l’administrateur le 22 novembre 2026,
  parmi douze propositions rendues dans la démo (huit habillages de la
  rangée, puis quatre idées sans rangée : liste, titre défilant, bouton et
  fenêtre, volets — les volets ont été essayés dans la démo puis écartés) ;
  auparavant, des intercalaires de classeur posés sur la carte. La bande
  garde 7 px sous elle pour la pointe ; l’espacement de la page fait le
  reste. Les enfants de la grille de la page
  ont `min-width: 0` (titres d’exposition en `nowrap`, quatre libellés
  de vues qui passent à la ligne si la place manque) : sans cela, sur
  téléphone à police agrandie, la colonne s’élargissait et tout l’écran
  Inter-expos était coupé à droite. Le scénario e2e « aucun écran ne déborde
  à droite sur un petit téléphone » (projet mobile, 360 px, racine à 100 % et
  125 %) garde les écrans Expos, Congés, Collègues, Contacts et l’année de la
  paie dans l’écran.
  Dans « Par espace », « Choisir un espace » liste tous les espaces au même
  niveau, une ligne chacun : les quatre grands (`PRIMARY_VENUES`), puis la
  Nef, les Galeries 9 et 10 et ceux que la veille ajoute
  (`otherGrandPalaisVenueKeys`, tant qu'ils ont une exposition). À gauche,
  une case à la couleur de l'espace porte le nombre d'expositions au
  programme (elle est écrite après le nom, les styles la placent avant) ;
  aucun liseré. Sous le nom, la ligne dit ce qu'on y voit (`venueHeadline`) :
  « En ce moment : » et l'exposition en cours (« et 1 autre » s'il y en a
  plusieurs), sinon « Prochaine : » et son titre, sinon « Rien d'annoncé pour
  l'instant » ; puis une pastille donne le temps : ce qu'il reste (« encore
  ~2 mois », « dernier jour ») ou le délai (« dans 10 jours », « dans
  ~4 mois », « demain », « à confirmer »). Sur un petit écran, seul le titre
  se coupe ; si la place manque encore, la pastille passe dessous. L'espace
  choisi a une teinte claire, un contour à sa couleur et une case pleine.
  Deux colonnes sur ordinateur. Choix de l'administrateur le 22 novembre
  2026, parmi huit propositions, puis « enlève les liseré et travail un peu
  plus l'affichage des espace » ; auparavant, un choix « Autres » ouvrait un
  second rang pour la Nef et les autres galeries. Dans les parcours, la vue « En ce moment »
  se désigne par son nom exact : c'est aussi le début du nom lu d'une ligne.
  « Par espace » montre une exposition à cheval sur deux années une seule
  fois (`venueYearGroups`, même titre et mêmes dates) ; une exposition « À
  confirmer » mais datée donne déjà son délai (« Dans 4 mois… »).
  Les Galeries 3 et 4 suivent le calendrier prévisionnel du 6 novembre 2026,
  jusqu'en 2030 : Yves Klein, Dalí, Jean Arp & Sophie Taeuber-Arp, Peter
  Doig (retiré des Galeries 9 et 10, où il était par erreur). Quand le
  tableau écrit deux fins (« 7 ou 14 janvier », « fin janvier ou début
  février »), `period` les dit toutes les deux et `endsOn` prend la fin où
  s'arrête la barre du tableau : c'est elle que suivent les inter-expos.
  Dans une coupure, « au 18 septembre » reste d'un seul tenant et l'année
  passe dessous quand la place manque (344 et 360 px) ; le premier du mois
  s'écrit « 1er » (`interExhibitionRangeLabel`).
  Les tarifs (`src/grandPalaisProgramData.ts`) sont ceux de la fiche
  officielle, par grille nommée quand elle en a plusieurs (`group` :
  session du matin, nocturne…) et ses horaires à côté de son nom
  (`priceGroupHours`, gardés quand une mise à jour remplace l’entrée),
  gratuité en montant nul — tue dans les
  galeries et au Palais des enfants (`PAID_ONLY_VENUES`), dite dans la Nef,
  ou dans une galerie quand la fiche le demande (`showFreePrices`, le Musée
  imaginaire d’Oli : la billetterie vend le billet des moins de 5 ans ; la
  fusion d’une mise à jour de la veille le garde, comme `priceNote`, et des
  tarifs relus — validés ou relevés sur le site — gardent à leur suite la
  ligne gratuite livrée qu’ils ne disent pas, `withKnownFreePrices`) —,
  condition en
  `priceNote` ; `ticketingUrl` est le site tiers qui porte la billetterie ou
  les tarifs quand le Grand Palais ne les publie pas. `grandPalaisTitleKey`
  reconnaît un même événement sous deux titres (« des Glaces » / « de
  Glace 2026 ») à peu près aux mêmes dates (`sameSpan`) : une mise à jour
  acceptée remplace l’entrée livrée au lieu de la doubler, mais une soirée
  d’ouverture d’un soir, dont le titre reprend celui de son exposition
  (Girls), s’y ajoute sans la remplacer ni lui donner son tarif. Un retrait
  validé, lui, ne retire que sa fiche : même page
  officielle, ou même titre à des dates qui se chevauchent
  (`isWithdrawnGrandPalaisEvent`). Sinon le retrait d’une page renommée
  (« Gilles Caron ») effaçait la nouvelle (« Gilles Caron. J’ai voulu voir »).
- `src/GrandPalaisCheckPanel.tsx` : « Veille du site », réservée à
  l’administrateur — un petit radar crème et terracotta (faisceau qui tourne,
  point allumé quand le contrôle a trouvé du nouveau), date du dernier
  contrôle en grand, état, et « Contrôler maintenant ».
  Côté serveur : `netlify/lib/grandPalaisCheck.mts` (un passage de veille)
  et `netlify/functions/gp-program-check-background.mts` (à la demande,
  déposée par `/api/gp-program`). Il n’y a plus de passage automatique :
  l’administrateur lance chaque contrôle. Un contrôle manuel qui ne peut pas lire le site
  (maintenance, erreur 503…) est noté dans `last-check-failure` ; le panneau
  le lit (`checkProgress`) et dit la cause dès la relecture suivante.
- `src/VisitorQrLinks.tsx` : QR codes de réclamation et d’objet perdu, dans
  Contacts → « Pour les visiteurs ».
- `src/WorkTimeHistory.tsx` : historiques des heures sup et des mécénats.
- `src/appSections.ts` : point d’entrée des grandes pages ; les plus lourdes
  et les moins ouvertes (CET, programmation GP, paie, formulaires…) y sont
  différées. `src/deferredScreens.ts` réunit en un seul morceau livré la page
  Congés, les primes de la paie, les plannings PDF, les étapes d’une demande
  et les fenêtres des heures, des congés et des données ; `src/warmUpScreens.ts`
  prépare ces morceaux dès que l’application est au repos.
- `src/use*UiState.ts` et `src/useCalendarDataState.ts` : états spécialisés de
  l’authentification, du planning, de la paie, des heures, de la coque et des
  données synchronisées ; `App.tsx` conserve leur orchestration commune.
- Hooks sortis d’`App.tsx` en octobre 2026, même code, mêmes mémos :
  `src/useApplicationStartup.ts` (ouverture : démo sans compte, lien
  d’authentification, planning gardé sur l’appareil, session, relecture du
  planning et sa reprise au retour — rend `loadCalendar` et
  `clearCalendarData`), `src/useShellEffects.ts` (écrans préparés au repos,
  paramètres d’adresse, installation, largeur d’écran, mise à jour annoncée,
  fermeture des menus, vérification des mises à jour),
  `src/useSharedDataPrefetch.ts` (genres des collègues, programmation GP et
  rôle d’administrateur, contacts, groupes), `src/useSectionNavigation.ts`
  (glissement, bouton Retour : chaque rubrique a son entrée dans l’historique,
  et chaque sous-écran de Ma paie la sienne — `usePayUiState.setPayScreen`
  pousse `payScreen` ; la flèche ← retire l’entrée par Retour, ou la remplace
  quand on venait d’une autre page, `payReturn`), `src/usePayProfileValues.ts` (valeurs du
  profil de paie du mois affiché), `src/useMonthPayEstimate.ts` (maladie,
  primes, crédits de récupération, heures sup, mécénats, grève, brut, net),
  `src/usePayMonthNavigation.ts` (mois affiché dans Ma paie, glissement de la
  carte des primes), `src/useWorkProfileActions.ts` (groupe, statut, quotité,
  horaires habituels), `src/useLeaveBalances.ts` (soldes de l’année, report
  au 30 avril, soldes par type et par année, CET, détail d’un solde),
  `src/useRequestTypeSelection.ts` (type choisi au départ d’une demande ;
  les congés annuels en journée entière, le matin ou l’après-midi, aux heures
  saisies sous la durée — `leaveMoment`, `leaveHours`, `selectLeaveMoment`,
  `selectLeaveHours`, `durationLeaveDay`, sélecteur « Durée du congé » de
  `RequestSelectionPanel` ; RTT et fractionnement ne se posent qu’en journée
  entière, et une demi-journée est toujours prise sur les congés annuels :
  plus de choix « Prise sur » dans les fenêtres). La durée se choisit aussi
  d’un toucher sous la ligne CA de « Que voulez-vous poser ? »
  (`AnnualDurationChoice` : `request-choice-moments`, une seule pilule
  segmentée en trois cases Journée / Matin / Après-midi depuis le 9 novembre
  2026, `requestChoiceFamilies.css` ; puis, pour le matin ou
  l’après-midi, les heures à saisir avant les dates, `request-choice-hours`,
  proposées aux habituelles ; `onChoose(kind, type, moment, hours)` →
  `beginRequest(…, moment, hours)`, qui pose la date de départ). La durée
  vaut pour les dates touchées ensuite — une journée entière et une
  demi-journée se posent dans la même demande — et le même sélecteur
  (`LeaveDurationControl`) se retrouve au-dessus du planning pendant la
  demande (`planning-request-duration`), sous le congé des dates qu’on va
  toucher (`LeaveTypeTabs` : CA, RTT, fractionnement, et le type choisi s’il
  est autre, avec le nombre de dates de chacun ; le même composant sert aux
  « Choix courants » du panneau). Le type ne vaut que pour les dates touchées
  ensuite : la date de départ ne le suit que tant qu’elle est seule
  (`seedAlone`) ; matin et après-midi gardent chacun
  leurs heures (`LeaveHoursByMoment`, `leaveHoursFor`), et les heures
  saisies s’appliquent aux demi-journées déjà choisies de ce moment. Sur le
  formulaire, les journées vont dans « Congés annuels », les demi-journées
  dans « Congés en 1/2 journées » (`public/formulaire/app.js`, `buckets`).
  L’explication du panneau tient en une ligne,
  `src/useWorkedDaysOverview.ts` (jours travaillés, prochain extra, aperçu du
  jour), `src/useMecenatDraftCheck.ts` (mécénat en cours de saisie),
  `src/useDayDetailData.ts` (ce que la fiche du jour montre),
  `src/useNoteLists.ts` (notes à venir et congés d’Agnès ; une note posée
  sur plusieurs jours a chacun de ses jours dans la liste, `upcomingNoteItems`,
  fonction pure testée ; la croix d’une ligne n’efface que ce jour-là ; la
  recherche dans les notes, `noteQuery`, ne se voit que dans le volet déplié),
  `src/usePartnerNoteActions.ts` (suppression d’une note d’Agnès) ; une note
  du planning d’Agnès sans auteur enregistré (les plus anciennes) est la
  sienne (`partnerEntriesFromApi` dans `src/calendarPayload.ts`), seule une
  note signée Mika reste à lui. La
  rubrique Ma paie construit son contenu dans `src/PayScreen.tsx`, livré avec
  les écrans différés et appelé par `src/PaySectionScreen.tsx` ; `src/DemoExpiredScreen.tsx` est l’écran d’une démo
  expirée.
- `src/useWorkTimeActions.ts` : validations, écritures et suppressions des
  heures supplémentaires, récupérations et mécénats.
- `src/demoPayProfile.ts` : profil de paie fictif de la démo de
  prévisualisation (`VITE_DEMO_PAY_PROFILE=true`, posé par
  `.claude/dev-demo.cmd`) ; les tests gardent une démo sans profil.
- `src/useOvertimePay.ts` : paiement des heures supplémentaires — montant du
  bulletin, aperçu « À payer » pendant la saisie, heures payées en avance.
- `src/usePayActions.ts` : saisie du profil de paie, import et vérification des
  bulletins, reports de dimanches et calcul du brut mensuel.
- `src/useAuthenticationActions.ts` : connexion, invitation, réinitialisation
  du mot de passe et déconnexion, sans état métier dans `App.tsx`.
- `src/useAccountDataActions.ts` : export, restauration, archivage et
  effacement sécurisé des données du compte.
- `src/usePlanningEntryActions.ts` : mutations directes maladie, grève,
  souhait et divers, ainsi que construction testable des lots de suppression
  de notes, absences et récupérations.
- `src/usePlanningEditorActions.ts` : enregistrement d’une fiche jour, notes
  multi-dates et création, modification, restauration ou suppression des
  périodes ; les lots réseau principaux sont construits par des helpers purs.
- `src/usePlanningInteractionActions.ts` : ouverture des fiches, sélections
  jour/plage, préparation des demandes et navigation tactile du calendrier,
  sans rendu JSX dans l’orchestrateur. `beginRequest` fait défiler jusqu'au
  panneau de la demande, ou jusqu'aux jours du planning, une fois le panneau
  affiché (`scrollWhenShown` : il se charge à la demande et n'existe pas
  encore au premier usage).
- `src/usePlanningRequestActions.ts` : validation des demandes préparées,
  contrôle des soldes/capacités du formulaire, enregistrement direct des
  absences sans PDF et transfert typé vers le formulaire autonome.

## Logique métier

- `src/planningLogic.ts` : cycle des groupes, jours, dates, libellés, congés,
  dimanches et primes de jours fériés (`holidayAllowance` : 3,59 ou 2,59 ×
  traitement × 1,18 / 30, le traitement plafonné à l’IM 473, soit
  `HOLIDAY_ALLOWANCE.salaryCap` = 473 × 4,92278 € ; plafond appliqué au
  traitement enregistré, la règle ne disant rien du temps partiel).
- Demi-dimanche : une seule demi-journée de congé posée un dimanche le
  laisse compter pour moitié (`share: 0.5` dans `collectWorkedDays` de
  `src/payAllowances.ts`), comme sur la paie ; la part payée un par un se
  calcule demis compris (`paidShares`), et `unpaidSundays` repère un demi
  dimanche manquant sur un bulletin. Les récupérations retirent toujours le
  dimanche entier.
- `src/appModel.ts` : types principaux et petits utilitaires partagés.
- Demi-journées d’ASA et de Divers : `leaveType: "half"` avec `halfBalance`
  `exceptional` ou `other` (`isStoredHalfBalance`, `isCountedOnlyHalfBalance`
  dans `src/planningLogic.ts`), comptées 0,5 dans leur suivi, hors quotas ;
  durée choisie au toucher de la date (`TimeSelectionDialog`), ligne « Jours
  exceptionnels » à 0,5 dans `public/formulaire/app.js`.
- `src/workPost.ts` : poste du jour (en salle par défaut, accueil ou
  billetterie), stocké en `work_post` sur la journée et partagé aux collègues
  par `personalPresenceForDate` (lettres E, C, B dans la semaine).
- `src/overtime.ts` : heures supplémentaires et récupérations. Les quotités
  du profil y sont décrites dans une seule table (`WORK_QUOTA_OPTIONS` :
  temps plein, 80 %, trois-quarts, mi-temps, avec la durée d'une journée et
  le pourcentage) ; le serveur la relit par `isWorkQuota` / `workQuotaFrom`.
  À 80 %, les journées restent entières (quatre jours par semaine) et le
  traitement est payé aux 6/7 (`paidSalaryShare`) ; un bulletin lu propose
  de caler le profil sur son temps de travail (`workQuotaFromWorkTime`).
- `src/mecenat.ts` / `src/mecenatRegulation.ts` : calcul des mécénats, au
  barème du jour de la vacation (décret n° 2010-147, arrêté du 18 mai 2010
  modifié ; depuis 2024, 22,90 € de 7 h à 22 h et 35 € de 22 h à 7 h).
  Jusqu'aux mécénats d'octobre 2026, la paie a versé les heures de 22 h à
  minuit au tarif jour : la DRH (novembre 2026) reprendra les états début
  2027, depuis le 1er janvier 2024 ; pour octobre 2026, la date n'est pas
  connue (`undecidedFrom`, `regularisationWhen`). Les mécénats faits depuis
  le 1er novembre 2026 et payés à partir de la paie de décembre sont payés au
  barème (`paidFrom`). `MECENAT_NIGHT_REGULARISATION` porte cet état ;
  `mecenatPayment(entry)` donne ce que la paie verse et la majoration en
  attente. `mecenatForPayMonth` attend donc sur le bulletin le montant
  versé (`grossAmountCents`) et garde `pendingCents` / `pendingMinutes` ; le
  montant enregistré du mécénat reste celui du barème. La carte Mécénats
  dit le total en attente (`MecenatRegularisationNote`,
  `pendingNightMajoration`), l'historique, le détail de Ma paie et la
  déclaration disent ce que la paie verse et ce qui attend ; un bulletin qui
  paie plus que prévu, dans la limite de la majoration en attente, l'explique
  par la régularisation. Quand elle sera versée : `settledPayMonth` = mois de
  paie qui la porte (« AAAA-MM »).
- Dates d'inscription aux mécénats (`MecenatSignup`, `user/<id>/mecenat-signup/`,
  actions `save-mecenat-signup` / `delete-mecenat-signup`, lues dans
  `mecenat_signups`) : dans la carte Mécénats, « Mes dates d'inscription »
  (`src/MecenatSignupList.tsx`) ajoute une date et ses horaires s'ils sont
  connus, la retient (la déclaration s'ouvre, date et horaires remplis ; une fois le mécénat enregistré, la date s'efface —
  `retainedSignupRef`) ou l'efface. Hors sauvegarde exportée. « Déclarer un
  mécénat », « Mes dates d'inscription » et « Voir l'historique » forment une
  rangée qui occupe la carte (`.mecenat-actions`, empilée sous 680 px) ; les
  deux volets s'ouvrent dessous.
- `src/mecenatRules.ts` : amplitude de 12 h, repos de 11 h et lundis, signalés
  sans bloquer l’inscription d’un mécénat.
- `src/earlyPayment.ts` : mécénats et heures « à payer » qu’un bulletin vérifié
  a réglés dès le mois même.
- `src/payEstimate.ts` : disponibilité de l'estimation de paie.
- `src/payslip.ts` / `src/payslipReview.ts` : lecture et contrôle du bulletin.
  Les dimanches au-delà du 10e se lisent par moitié (357,05 € à 54,93 € =
  6,5, pas 7), sur PDF comme sur photo, et leur contrôle tolère moins d'un
  demi ; un report d'un demi-dimanche se garde tel quel côté serveur.
- `src/payslipRateSamples.ts` : montants d’un bulletin vérifié qui servent aux
  deux taux net avant impôt (brut, net, traitement, IFSE, éléments fixes,
  carence, Navigo, titres repas — jamais le fichier ni son texte), gardés
  dans le profil sous « AAAA-MM » (`payslip_rate_samples`, ajoutés mois par
  mois par `save-form-profile`, 24 au plus). `importPayslips` les réunit à
  ceux de la visite. `calculateNetRatios(readings, fallback)` cale les deux
  taux dès le premier bulletin : séparés par moindres carrés quand deux mois
  aux primes différentes le permettent, sinon ajustés ensemble, dans le
  rapport des taux de départ du statut, pour retrouver le net réel
  (`inspectNetRatioCalibration` dit « ready » ou « approximate »). Chaque
  bulletin vérifié ensuite affine. En démo, ils ne durent que la visite.
  `incoherentNetRatioReadings` écarte du calcul un bulletin mal lu (net à
  plus de 12 % des taux de départ, ou, dès trois bulletins, à plus de 6 % des
  autres). Le profil liste ces bulletins (`PayslipRateSampleList.tsx`, sous
  les éléments de paie, écartés signalés) ; « Retirer » envoie
  `removePayslipRateSamples` et recale les taux
  (`removePayslipRateSample` dans `usePayActions`). Un bulletin retiré, ou
  relu pour le même mois, emporte les montants que lui seul avait posés dans
  le profil (`amountsPosedOnlyBy` ; le serveur efface un montant reçu à
  `null`).
- `src/sundayReport.ts` : le report automatique de dimanches décidé à la
  lecture d'un bulletin ; relu, le même mois repart du compte entier, et la
  nouvelle lecture ajuste ou retire le report que la précédente avait
  provoqué (`importPayslips`, message « venu d'une lecture précédente »).
- `src/payslipGapChoices.ts` : devant un écart du bulletin, le geste qui
  l'explique sans doute (taux PAS ou montant du bulletin à enregistrer,
  mécénat attendu non payé à reporter sur la paie suivante, dimanches non
  payés à reporter, demi compris, statut à passer en fonctionnaire,
  compensation des fériés à revoir) ; `PayslipVerificationCard` l'affiche en
  lien sur la cause, d'après l'écart tel qu'il reste, et les actions de paie
  l'exécutent (`savePayAmount(field, value)`, `deferMecenats`,
  `changeStatus`, écran des primes).
- `src/payslipGapExplanation.ts` : `explainPayslipGapChain` remonte de
  chaque ligne qui diffère (chiffrée sur le brut ; dimanches par moitié)
  aux cotisations prélevées dessus (taux fixe ou variable de l'estimation),
  aux titres repas et Navigo, puis à l'impôt, jusqu'au net versé : la somme
  des lignes est l'écart au centime, un reste devient une ligne
  « inexpliquée », quelques centimes sans cause ne sont qu'un arrondi
  (`matches`). La lecture d'un bulletin met le profil à jour : l'écart
  s'explique donc contre l'estimation gardée juste avant
  (`PayEstimateSnapshot`, `payEstimateSnapshot` de `usePayUiState`, pris par
  `onImport` dans `payContent`). L'impôt prélevé se lit sur la ligne « PAS
  prélèvement à la source » (`incomeTax`). Les heures sup et les mécénats
  payés se lisent sur leurs lignes et se comparent comme les autres causes ;
  des mécénats payés au seul taux de jour disent la majoration de nuit qui
  manque, avec le texte qui la fixe (`references`, cité dans le courrier).
  Un rappel d'heures sup ou de mécénats n'est pas une ligne ponctuelle
  (`oneOffExtraLines`) : l'estimation le compte déjà. L'impôt exonère heures
  sup et mécénats (`estimatedIncomeTax` de `payEstimate.ts`, aussi pour
  l'estimation du mois et l'année), et des taux de cotisations recalés par
  la lecture se disent comme tels. Le courrier ne réclame ni le taux
  d'imposition ni des taux recalés.
- `src/payslipAcceptedGap.ts` : un écart accepté (décision « ok » gardée
  avec `gap` dans `payslip_verifications`) fait prendre au mois les
  montants du bulletin, en valeurs absolues (`correctedPayMonth`) ; Ma paie
  affiche alors « Net payé », « Bulletin vérifié · écart accepté » et ce qui
  était prévu (`acceptedGapSummary`).
- `src/payslipGapLetter.ts` / `src/PayslipLetterSheet.tsx` : le courrier à
  la hiérarchie (destinataire, mot facultatif, nom et signature du profil),
  avec l'écart, ses causes et la demande de régularisation, puis le détail
  attendu / bulletin sous la signature ; aperçu, PDF
  (`courrier-bulletin-AAAA-MM.pdf`) ou envoi par e-mail. « Modifier le
  texte » ouvre l'objet et le texte (`body`, paragraphes séparés par une
  ligne vide) à la réécriture ; gardés avec l'anomalie (`letterSubject`,
  `letterBody`), ils se rouvrent tels quels, et « Revenir au texte proposé »
  les rend. Il remplace l'ancien relevé d'anomalies. Le résultat de la
  vérification n'a plus de tableau ligne à ligne.
- `src/payslipOcr.ts` : reconnaissance locale des photos de bulletins avec le
  moteur et le modèle français auto-hébergés dans `public/ocr/`. Un bulletin
  fait deux pages : le bouton « Photographier » ouvre l'appareil
  (`capture="environment"`), une lecture incomplète
  (`isIncompletePayslipReading`) attend l'autre page sans rien demander ni
  enregistrer (`payslipPhotoPending`, « Il n'y a pas d'autre page » →
  `finishPayslipPhotos`), et le moteur reste prêt une minute pour la page
  suivante. Les deux pages se lisent dans n'importe quel ordre. Le code de
  rubrique (« 641.28 ») n'est jamais lu comme un montant.
- Lecture d'une photo, chargée à la demande avec le moteur
  (`src/payslipPhoto.ts`, `readPayslipPhoto`) :
  - `src/payslipPhotoImage.ts` prépare la photo : sens de lecture (feuille
    couchée), redressement au quart de degré, mise à 2 200 px de large,
    canal le plus clair (le filigrane bleu s'efface) et fond retiré
    (`flattenBackground`) ; une feuille tête en bas, qui ne donne rien, est
    retournée et relue ; une lecture pas sûre est refaite contours renforcés
    (`sharpen`), et `betterPageReading` garde la meilleure ;
  - le moteur lit par fragments (`PSM.SPARSE_TEXT`) et rend leur place ;
    `src/payslipPhotoLayout.ts` (`photoRows`) reconstitue les lignes en
    suivant la pente de chacune (feuille pliée, tenue à la main), écarte les
    taches et recolle les montants séparés de leur rubrique ;
  - `src/payslipRows.ts` lit chaque rubrique (code, libellé, base, taux,
    montant ; libellé rétabli par son code, `KNOWN_RUBRICS`), range
    rémunérations, cotisations, remboursements, titres repas, et fait la
    preuve par le calcul (`provePayslip`) : brut = somme des lignes
    (`repairEarningLines` corrige une ligne mal lue), net = brut −
    cotisations + remboursements − titres repas ; une cotisation mal lue se
    corrige par base × taux quand le total tombe alors juste ; taux légaux
    dans `LEGAL_DEDUCTION_RATES` ;
  - `src/payslipPhotoReading.ts` (`readPayslipPhotoLayout`) réunit le tout :
    cases du pied de page retrouvées par leur place sous leur libellé (net
    avant impôt, net à payer, net imposable, totaux « à payer » / « à
    déduire »), statut (IRCANTEC ou « CDI » : contractuel ; pension civile :
    fonctionnaire), temps de travail (taux payé du traitement, 6/7 pour
    80 %), valeurs impossibles écartées (`withoutImpossibleValues`) ;
    `finishPayslipReading` refait la preuve sur les pages réunies
    (`finishPayslipPages` dans `payslipOcr.ts`).
  - `src/payslipOcrText.ts` : lecture du texte ligne à ligne (photos simples,
    repli) ; le net avant impôt n'est jamais un montant écrit avant son
    libellé.
  Une lecture prouvée (`isProvenPayslipReading`) s'enregistre sans fenêtre
  de confirmation ; sinon « Valeurs lues sur la photo » la demande, et les
  conseils de `src/payslipImageQuality.ts` (photo petite, sombre, floue,
  coupée) ne s'affichent qu'alors. Le statut lu devient celui du profil
  quand aucun n'est enregistré ; différent, il se propose (« Passer mon
  statut en Contractuel »). `src/payslipAudit.ts` (`auditPayslip`) liste le
  contrôle affiché sous la lecture (`.payslip-audit`) : preuve, montants
  corrigés, taux légaux, résidence à 3 %, temps partiel.
  `src/payslipReadStatus.ts` porte l'avancement de la lecture (page en
  cours, pourcentage) hors de l'état de l'application.
  Données de test : `src/payslipPhotoFixture.ts` (géométrie de deux vraies
  photos, identité retirée, montants fictifs).
- `src/leaveRequest.ts` : préparation des demandes de congés.
- `src/cet.ts` : barèmes Centre Pompidou, plafonds, éligibilité et calculs CET.
- `src/cetFormsPdf.ts` : génération différée des demandes CET à vérifier, signer et envoyer à la RH.
- `public/cet/` : fonds issus des formulaires CET officiels fournis, conservés
  à l’identique pour les PDF remplis par l’application.

## Données et serveur

- `src/calendarApi.ts` : client HTTP du planning.
- `netlify/functions/calendar.mts` : point d’entrée léger de l’API principale
  (authentification, lecture ou dispatch d’une écriture).
- `netlify/lib/calendarRead.mts` : chargement et tri des données du compte.
- `netlify/lib/calendar-actions/` : un gestionnaire indépendant par action
  d’écriture du calendrier ; `index.mts` contient le dispatch explicite.
  `work-exchange.mts` enregistre ou supprime atomiquement les deux cases d’un
  échange et restaure leur état précédent en cas d’échec.
  `form-sheets.mts` (`list-form-sheets`, `save-form-sheet`) garde les feuilles
  déjà faites du formulaire sur le compte (clé `form-sheets`, vingt au plus,
  contenu des cases seulement), vérifiées par `netlify/lib/formSheets.mts`.
- `netlify/lib/sharedCalendarBridge.mts` et `netlify/lib/sharedBridgeQueue.mts` :
  copies des congés et notes de Mika vers le planning d’Agnès, une seule fois
  par écriture (un lot annulé n’envoie rien) ; une copie qui n’aboutit pas
  attend dans l’espace de Mika et repart, dans l’ordre, à la prochaine
  écriture ou ouverture (pause de deux minutes après un échec).
- `netlify/lib/calendarShared.mts` : types, validations et utilitaires partagés
  par les gestionnaires du calendrier.
- `netlify/lib/recoveryBalance.mts` : solde d’heures de récupération côté
  serveur, majorations comprises (fériés selon le groupe du profil), commun à
  `save-request`, `save-recovery-use` et `delete-overtime`, qui le lisent sous
  le même verrou `lock/recovery-balance`.
- `e2e/app.spec.ts` : `isPlainWorkDay(date, group)` choisit un jour travaillé
  ordinaire (ni férié, ni fermeture) pour les scénarios qui partent
  d'aujourd'hui, afin qu'ils ne dépendent pas de la date où ils tournent.
  `pickWorkDay(page, index = 0)` touche une case travaillée pour une demande
  en cours : il attend le panneau de la demande, chargé à la demande, puis la
  fin du défilement en douceur vers le calendrier, sans quoi le toucher
  pouvait tomber à côté de la case (échecs iPhone des 9 et 10 novembre 2026).
- `netlify/tests/calendar.function.test.ts` : tests directs d’authentification,
  d’isolation et d’écriture de l’API calendrier.
- `netlify/functions/feedback.mts` : stockage privé des retours, photos,
  réponses et notifications de résolution ; l’accès à la boîte de réception et
  aux actions d’administration est réservé à `PROGRAM_ADMIN_EMAIL`.
- `netlify/functions/useful-documents.mts` : ajout sécurisé de PDF/DOCX par
  l’administrateur, stockage, alertes par compte invité et téléchargement.
- `netlify/lib/documentAnnouncementEmail.mts` : e-mail individuel annonçant un
  nouveau document aux comptes invités.
- `netlify/lib/adminEmail.mts` : envoi des alertes au compte administrateur
  par le premier moyen configuré (Gmail, puis SendGrid, puis Resend). S’en
  servent la messagerie (`feedbackEmail.mts`), l’alerte de connexion d’un
  invité (`guestLoginAlert.mts`, appelée par `/api/guest-session` à chaque
  ouverture de session, au plus une fois par demi-heure et par compte), la
  veille du Grand Palais (`sendGrandPalaisAlertEmail`) et le contrôle mensuel
  (`boundary-check.mts`). Le contrôle « Alerte par e-mail »
  (`checkEmailChannel`, `boundaryChecks.mts`) interroge le moyen retenu par
  `adminEmailChannel`, sans rien envoyer : la connexion pour Gmail, la clé pour
  SendGrid et Resend.
- `netlify/lib/` : validation, stockage par utilisatrice et sauvegardes.
- `public/formulaire/index.html`, `form.css`, `app.js`, `device.js` et
  `sheets.js` : structure, présentation, logique, adaptation mobile et modèles
  du formulaire autonome de demande.
  Signature et compte (`form-signature-controller.js`) : sur téléphone, la
  signature gardée (après « Oui » à la proposition) part sur le compte
  (`save-form-profile` avec `signatureUpdate`) ; à chaque ouverture, une
  signature gardée sur le téléphone mais absente du compte — enregistrée hors
  connexion, avant la synchronisation, ou effacée par les réglages du planning
  avant le 8 octobre 2026 — y est renvoyée seule (`pushSavedSignatureIfMissing`,
  sans nom ni groupe ; une autre signature déjà sur le compte n'est pas
  remplacée). Sur ordinateur, le brouillon note la provenance de la signature
  (`so` : 1 signée sur place, gardée ; 0 copie du compte, `inkFromAccount`) :
  la signature du compte passe avant une copie ou un brouillon d'avant cette
  distinction, qui ne sert plus qu'à défaut (compte sans signature, ou hors
  connexion pour une copie). Scénarios dans `e2e/form.spec.ts`.
  Sur le site autonome Congé CP seulement, le groupe de cycle se choisit dans
  le calendrier (`#calGroupChoice`, `chooseCycleGroup`) : il nourrit la case
  « Groupe » de la feuille quand elle en a une, sinon le profil, pour les
  feuilles d'échange et de remplacement de jour férié qui n'ont pas cette case.
  Sous `/formulaire/` de Planning Solo, `app.js` retire ce choix d'après la
  balise `planning-api` et le bandeau renvoie à la case « Groupe ».
  Feuilles déjà faites (« Reprendre », `#btnTake`, `#takeModal`) : chaque PDF
  créé (télécharger, imprimer, Outlook) garde le contenu de ses feuilles, sans
  signature ni justificatif (`currentSheetEntry`, `rememberSheet`), sur le
  compte (`save-form-sheet`), donc pour le téléphone comme pour l'ordinateur,
  et sur l'appareil (`demandes:v1:feuilles`) : une feuille faite hors
  connexion y attend, marquée `p`, et part à la prochaine ouverture de la
  liste (`syncSheets`). Sans compte (Congé CP, démo), la liste reste sur
  l'appareil. Une même feuille imprimée puis téléchargée n'a qu'une ligne, une
  feuille reprise puis envoyée remplace la sienne (`mergeFormSheets`, la même
  règle sur le serveur). Reprendre rend toutes les feuilles du PDF, datées du
  jour, sur leur formulaire, avec la signature de l'appareil ou du compte ; le
  bandeau `#takeBanner` propose « Annuler », qui rend l'écran d'avant et le
  brouillon de la feuille reprise. Le PDF emporte aussi ce contenu dans son
  dictionnaire d'informations (`PlanningSoloFeuille`) : « Ouvrir un PDF du
  formulaire » le relit (`normalizeFormSheet`), même sur un autre appareil ;
  un PDF venu d'ailleurs ou d'avant est refusé avec un message. Masqué pour
  une demande ouverte depuis le planning. Scénarios dans `e2e/form.spec.ts`.
  Son champ s'appelle `takePdfInput` (l'id HTML reste `#takeFile`) : nommé
  `takeFile` jusqu'au 12 novembre 2026, il écrasait la fonction `takeFile`
  qui lit les justificatifs (garde d'enfant, jours exceptionnels), et le
  fichier choisi était ignoré. Scénario « le justificatif d’un congé garde
  d’enfant… ».
  Plusieurs feuilles dans un même PDF : la date de signature changée sur la
  première se reporte sur les suivantes (`onEdit`) ; changée sur une autre
  feuille, elle ne vaut que pour celle-ci.
  À l’ouverture, la feuille est celle d’un transfert (`?planning=1`,
  `?echange=1`), sinon celle que demande l’adresse (`?feuille=conges`, le
  formulaire vierge de l’application), sinon la dernière utilisée
  (`demandes:v4:last`).
  Feuilles : congés, récupérations, échange (`form-bg-4.png`, dates et
  horaires recopiés chez le collègue via `mirror`), remplacement de jour férié
  (`form-bg-5.png`, calendrier limité aux fériés travaillés via `cal: 'holiday'`,
  date et horaires recopiés chez le collègue) et annulation.
- `scripts/build-congecp.mjs` : site autonome « Congé CP » (congecp), déposé à
  la main sur Netlify Drop. `npm run build:congecp` recopie
  `public/formulaire/` dans `dist-congecp/`, retire les blocs
  `planning-solo-only` de la page (le retour vers l'application), passe la
  balise `planning-api` à « none » — la signature reste alors sur l'appareil,
  sans appel à `/api/calendar` —, écrit un `_headers` reprenant les protections
  de `netlify.toml` et date le cache du service worker. Tests dans
  `congecpBuild.test.mjs`.

## PDF et PWA

- `src/useAnnualPdfExport.ts` : chargement différé de l'export PDF.
- `src/planningPdf.ts` : génération des documents.
- `src/jspdfUnusedModule.ts` et l'alias de `vite.config.ts` : html2canvas,
  DOMPurify et canvg, optionnels dans jsPDF, ne sont pas livrés ; les méthodes
  `html()` et `addSvgAsImage()` de jsPDF sont donc indisponibles.
- `src/jspdfPngInflate.ts`, même alias : pako, que fast-png (décodeur PNG de
  jsPDF) n'utilise que pour décompresser, cède la place à fflate, déjà livré
  avec jsPDF (−43 Kio bruts) ; l'encodeur PNG de fast-png n'est pas livré.
- `public/formulaire/pdf-engine.js` : le moteur PDF du formulaire autonome,
  pdf-lib seul (UMD, `window.PDFLib`), chargé au premier PDF demandé
  (`loadPdfEngine`, `PDF_ENGINE_VERSION` pour le cache). Dans `app.js`,
  `drawPdfSheet` dessine chaque feuille avec lui — fond, tampons, aplats,
  champs, croix des cases, signatures — aux mêmes positions qu'avec jsPDF
  autrefois (repère converti, ligne de base « au milieu » = milieu + 0,35 ×
  corps) ; `buildPdfBytes` y ajoute l'observation et les justificatifs.
  jsPDF n'est plus embarqué dans le formulaire (moteur 855 → 502 Kio bruts,
  307 → 199 Kio compressés) ; seule l'application le charge encore, pour les
  plannings PDF.
- `scripts/minify-standalone.mjs` : compacte à la construction le formulaire
  autonome (`public/formulaire`), copié tel quel par Vite, moteur PDF compris.
  Le compactage lui-même vit dans `scripts/lib/compact-standalone.mjs`,
  partagé avec la construction du site Congé CP.
- `public/sw.js` : cache hors ligne et activation des mises à jour. À la
  construction, `scripts/stamp-sw.mjs` donne au cache l’empreinte de la
  version, écrit `/version.json` (jamais mis en cache) et pose `<meta name="app-version">`
  dans `index.html`, puis remplit `PRECACHE` : code, styles, polices et images
  légères (≈ 3,7 Mo), téléchargés dès l’installation pour que l’application
  soit complète hors ligne dès la première visite.
- `src/appUpdate.ts` : mise à jour automatique dès qu’une nouvelle version est
  prête et qu’aucune manipulation n’est en cours (`isUserEditing` : aucune
  fenêtre utilisateur, aucun panneau de demande/effacement, aucun champ actif ;
  les annonces passives `.expo-notices` ne bloquent pas). Une version publiée
  est cherchée (service worker + `/version.json`) au lancement, au retour sur
  la fenêtre, au retour du réseau et toutes les minutes. Si une saisie est en
  cours, la mise à jour patiente puis s’applique dès la fin. La fenêtre manuelle
  « Une mise à jour est disponible » n’apparaît qu’en cas d’échec de la mise à
  jour automatique (timeout `UPDATE_TIMEOUT_MS`, écart persistant avec
  `/version.json` après une tentative auto sans boucler, ou `vite:preloadError`).
  Après « Plus tard » sur cet échec, le rappel revient après `AWAY_MS` (1 min)
  et le bouton `↻` de l’en-tête reste disponible (`checkForAppUpdate`,
  `useShellEffects.ts`, qui vide le cache applicatif si aucun worker n’attend).
  Après un rechargement, la page rouvre là où l’on était
  (`src/updateResume.ts` : rubrique et sous-écran de Ma paie notés dans
  sessionStorage, relus par `useAppShellUiState` et `usePayUiState`, puis
  toast « Application mise à jour. » placé au-dessus de la barre d’onglets
  `.section-dock`). Tests dans `src/appUpdate.test.ts`.
- `e2e-pwa/pwa.spec.ts` (`npm run test:pwa`) : la version de production,
  construite dans `dist-pwa-e2e` et servie par `scripts/serve-dist.mjs`, avec
  le service worker actif — mise en cache, réouverture hors ligne, mise à jour
  automatique (retour après absence + toast au-dessus du dock, consultation
  calme, saisie protégée puis appliquée après `blur`, réouverture après
  publication) et repli manuel en cas de cache bloqué (`version.json`). À lancer
  dès qu’on touche `public/sw.js`, `src/main.tsx`, `src/appUpdate.ts` ou
  `scripts/stamp-sw.mjs`.
- `public/manifest.webmanifest` : installation de la PWA.
- `src/InstallAppNotice.tsx` : bandeau « Installer l’application sur votre
  téléphone ou ordinateur » proposé aux invités dont le navigateur sait
  installer l’application (Android, ordinateur) ; `src/AppleInstallNotice.tsx`
  explique la marche à suivre sur iPhone et iPad.
- `scripts/check-bundle-budget.mjs` : plafonds CI du JavaScript (initial,
  secondaire, total), du CSS (principal, total) et des ressources OCR locales
  afin d’éviter toute régression de poids en production.

## Tests à choisir selon la demande

- Planning et groupes : `src/planningLogic.test.ts`.
- CET : `src/cet.test.ts`, `src/CetSection.test.tsx` et
  `src/CetWindowReminder.test.tsx` ; scénarios « l’accueil rappelle
  l’alimentation du CET », « le rappel du CET guide de la question au
  solde », « « Oui » touché juste après un rendu de l’appli », « un CET non renseigné reste rappelé », « sans CET, l’accueil
  repose la question chaque année » et « l’application restée ouverte depuis
  la veille » dans `e2e/app.spec.ts`.
- Rubriques de Congés en fenêtre : `src/LeaveManagementPage.test.tsx` ;
  scénario « les rubriques de congés forment un menu de trois tuiles et
  s’ouvrent en fenêtre » (« Retour », Échap, bouton Retour du téléphone).
- Formulaires CET : `src/cetFormsPdf.test.ts`.
- Paie : `src/payEstimate.test.ts`, `src/payslip.test.ts`,
  `src/payslipReview.test.ts`, `src/payslipGapExplanation.test.ts`,
  `src/payslipAcceptedGap.test.ts`, `src/payslipGapLetter.test.ts`,
  `src/PayslipLetterSheet.test.tsx`, `src/PayslipCheckSection.test.tsx`.
- Heures : `src/overtime.test.ts`, `src/useOvertimePay.test.tsx`.
- Mécénats : `src/mecenat.test.ts`, `src/mecenatRules.test.ts`,
  `src/earlyMecenatPayment.test.tsx`.
- API et stockage : `src/calendarApi.test.ts`, `netlify/lib/*.test.ts`.
- Semaine partagée des collègues, de l'enregistrement à la lecture (EX, AC,
  BI, F, A, 1/2) : `netlify/tests/colleagueSharedWeek.function.test.ts`.
- PDF : `src/pdfSmoke.test.ts`.
- Sécurité du formulaire : `formSecurity.test.mjs`.
- Finitions demandées : `uiRefinement.test.mjs`.
- Composants extraits : tests `*.test.tsx` portant le même nom.
- Parcours réels avec Playwright : `e2e/app.spec.ts`, exécuté sur ordinateur,
  mobile (Pixel 7) et Z Fold sous Chromium, et sur iPhone 14 sous WebKit
  (projet `iphone`, moteur installé par `npx playwright install webkit`).

## Commandes de validation

```text
npm test
npm run test:coverage
npm run test:e2e
npm run test:pdf:visual
npm run lint
npm run check
npm run build
npm run check:bundle
npm run check:css
```

Avant une publication : `npm test`, `npm run lint`, `npm run check`,
`npm run build`, puis `npm run test:e2e` (et `npm run test:pwa` si le service
worker ou son enregistrement change). Le contrôle des dépendances des
hooks est actif partout, `App.tsx` compris.

`test:pdf:visual` produit deux PDF locaux ignorés par Git, avec et sans
vacances scolaires, afin de contrôler visuellement les exports annuels après
une modification de leur mise en page.

## Préparer un contexte court pour une IA

```text
npm run context:ai -- planning
npm run context:ai -- leave
npm run context:ai -- pay
npm run context:ai -- pwa
npm run context:ai -- form
```

Le fichier ciblé est créé dans `.ai-context/`. Ce dossier est ignoré par Git et
ne doit pas être envoyé en plus du projet complet : il remplace le gros contexte
pour une demande portant sur une seule rubrique.

La publication Netlify est une action séparée : ne pas la lancer sans demande
explicite.
