import type { Messages } from './en';

export const frMessages: Messages = {
  // Radar: Secrets
  'radar.secrets.openai.risk': 'Risque : Une clé API OpenAI est écrite en dur dans le code source.',
  'radar.secrets.openai.impact':
    'Impact : Toute personne lisant le dépôt ou le bundle client peut l’utiliser à vos frais.',
  'radar.secrets.openai.action': "Déplacer la clé dans une variable d'environnement côté serveur.",

  'radar.secrets.stripe.risk': 'Risque : Une clé secrète Stripe de production est codée en dur.',
  'radar.secrets.stripe.impact':
    'Impact : Un attaquant peut effectuer des remboursements, lire des paiements ou modifier votre compte Stripe.',
  'radar.secrets.stripe.action': 'Lire la clé Stripe via process.env côté serveur uniquement.',

  'radar.secrets.anthropic.risk':
    'Risque : Une clé API Anthropic est écrite en dur dans le fichier.',
  'radar.secrets.anthropic.impact':
    'Impact : Votre quota API peut être consommé abusivement si ce code est partagé ou déployé.',
  'radar.secrets.anthropic.action': 'Utiliser process.env.ANTHROPIC_API_KEY côté serveur.',

  'radar.secrets.aws.risk': 'Risque : Une clé d’accès AWS (AKIA...) est codée en dur dans le code.',
  'radar.secrets.aws.impact':
    'Impact : Vos ressources cloud (S3, bases de données, facturation) peuvent être compromises en quelques minutes.',
  'radar.secrets.aws.action': 'Utiliser des rôles IAM ou des variables d’environnement serveur.',

  'radar.secrets.privateKey.risk':
    'Risque : Une clé privée cryptographique est stockée directement dans le code.',
  'radar.secrets.privateKey.impact':
    'Impact : L’identité de vos serveurs ou la signature de vos jetons d’authentification est compromise.',
  'radar.secrets.privateKey.action':
    'Stocker la clé privée dans un gestionnaire de secrets hors du dépôt.',

  'radar.secrets.publicEnv.risk':
    'Risque : Une variable secrète utilise un préfixe public (NEXT_PUBLIC_ ou VITE_) exposé au navigateur.',
  'radar.secrets.publicEnv.impact':
    'Impact : Le secret est embarqué dans le bundle JavaScript public et visible par tous les visiteurs.',
  'radar.secrets.publicEnv.ruleDesc':
    'Exposition d’un secret via une variable d’environnement publique frontend.',
  'radar.secrets.publicEnv.action':
    'Renommer la variable sans préfixe public et déplacer l’appel dans une route API serveur.',

  // Radar: Cost Loops
  'radar.costLoops.missingDeps.risk':
    'Risque : Cet appel réseau ou IA dans useEffect n’a pas de tableau de dépendances.',
  'radar.costLoops.missingDeps.impact':
    'Impact : Il s’exécute à chaque rendu React et peut provoquer une boucle infinie et exploser votre facture API.',
  'radar.costLoops.missingDeps.ruleDesc':
    'Appel réseau dans useEffect sans tableau de dépendances.',
  'radar.costLoops.missingDeps.action':
    'Ajouter un tableau de dépendances explicite (ex. `[]` ou `[id]`).',

  'radar.costLoops.mutatedDep.risk':
    'Risque : Ce useEffect déclenche un appel réseau tout en modifiant sa propre dépendance (`{dep}`).',
  'radar.costLoops.mutatedDep.impact':
    'Impact : Chaque réponse redéclenche l’effet en boucle continue et génère des appels API incontrôlés.',
  'radar.costLoops.mutatedDep.ruleDesc':
    "Mutation de la dépendance '{dep}' dans un useEffect contenant un appel réseau.",
  'radar.costLoops.mutatedDep.action':
    "Retirer '{dep}' des dépendances ou déplacer l'appel hors de cet effet.",

  // Radar: Security
  'radar.security.permissiveCors.risk':
    'Risque : La configuration CORS autorise toutes les origines (`*`) avec `credentials: true`.',
  'radar.security.permissiveCors.impact':
    'Impact : Un site malveillant tiers peut effectuer des requêtes authentifiées au nom de vos utilisateurs.',
  'radar.security.permissiveCors.ruleDesc': 'CORS ouvert (*) combiné à credentials: true.',
  'radar.security.permissiveCors.action':
    'Restreindre `origin` à une liste explicite ou à `process.env.ALLOWED_ORIGIN`.',

  'radar.security.unprotectedRoute.risk':
    'Risque : La route `{method}` n’a aucun middleware ou contrôle d’authentification détecté.',
  'radar.security.unprotectedRoute.impact':
    'Impact : N’importe quel visiteur anonyme peut modifier ou supprimer des données sur votre serveur.',
  'radar.security.unprotectedRoute.ruleDesc':
    "Route mutative {method} sans vérification d'authentification.",
  'radar.security.unprotectedRoute.action':
    'Ajouter un middleware d’authentification avant le handler.',

  'radar.security.sensitiveLog.risk':
    'Risque : Un appel `console` journalise des données sensibles (mot de passe, token ou en-têtes).',
  'radar.security.sensitiveLog.impact':
    'Impact : Ces secrets peuvent fuiter dans vos logs serveur ou la console navigateur en production.',
  'radar.security.sensitiveLog.ruleDesc': 'Journalisation de données sensibles dans console.*.',
  'radar.security.sensitiveLog.action':
    'Supprimer ce log ou masquer les champs sensibles avant affichage.',

  // Prompt Builder
  'prompt.file': 'Fichier : `{filePath}` ({lineRange})',
  'prompt.lineSingle': 'ligne {line}',
  'prompt.lineRange': 'lignes {start}-{end}',
  'prompt.flaw': 'Faille détectée ({ruleId}) : {risk}',
  'prompt.snippetHeader': 'Extrait concerné :',
  'prompt.constraint':
    'Propose le correctif minimal nécessaire sans refactoriser le reste du fichier ni modifier d’autres fonctionnalités.',

  // Diagnostics & Code Actions
  'diagnostics.severity.critical': 'Critique',
  'diagnostics.severity.warning': 'Avertissement',
  'codeAction.copyFixPrompt': 'VibeGuard: Copier le prompt de correction',

  // Status Bar
  'statusBar.snapshot.text': '$(shield) Snapshot',
  'statusBar.snapshot.tooltip': 'VibeGuard : Créer un snapshot Git isolé',
  'statusBar.rollback.text': '$(discard) Rollback',
  'statusBar.rollback.tooltip': 'VibeGuard : Restaurer un snapshot précédent',
  'statusBar.init.text': '$(repo-create) VibeGuard : Init Git',
  'statusBar.init.tooltip':
    'Aucun dépôt Git détecté. Cliquez pour initialiser Git et activer les snapshots.',
  'statusBar.blast.critical': '$(flame) VibeGuard : CRITIQUE ({files}f / -{deleted}l)',
  'statusBar.blast.warning': '$(warning) VibeGuard : {files}f / -{deleted}l',
  'statusBar.blast.safe': '$(shield) VibeGuard : OK ({files}f)',
  'statusBar.blast.tooltipLevel': 'Blast Radius : {level}',
  'statusBar.blast.tooltipFiles': 'Fichiers modifiés : {files}',
  'statusBar.blast.tooltipLines': 'Lignes : +{added} / -{deleted}',
  'statusBar.blast.tooltipSensitive': 'Fichiers sensibles touchés : {files}',

  // Notifications & Modals
  'notify.sensitiveFile': 'VibeGuard : fichier sensible modifié ({files})',
  'notify.action.createSnapshot': 'Créer un snapshot',
  'notify.action.rollback': 'Rollback',
  'notify.initGit.failed': "VibeGuard : échec de l'initialisation Git ({error}).",
  'notify.initGit.success': 'VibeGuard : dépôt Git initialisé sur main{suffix}.',
  'notify.initGit.gitignoreSuffix': ' (.gitignore sécurisé créé)',
  'notify.snapshot.needGit': 'VibeGuard : initialisez d’abord un dépôt Git pour créer un snapshot.',
  'notify.snapshot.clean': 'VibeGuard : aucune modification suivie à sauvegarder.',
  'notify.snapshot.created': 'VibeGuard : snapshot créé ({id}, {files} fichier(s)).',
  'notify.rollback.none': 'VibeGuard : aucun snapshot disponible.',
  'notify.rollback.pickPlaceholder': 'Sélectionnez le snapshot VibeGuard à restaurer',
  'notify.rollback.confirmMessage':
    'Confirmer le rollback vers le snapshot {id} ? Un snapshot de secours sera créé avant restauration.',
  'notify.rollback.confirmDetail': 'Fichiers concernés ({count}) :\n• {list}{extra}',
  'notify.rollback.noTrackedFiles': 'Aucun fichier suivi modifié.',
  'notify.rollback.extraFiles': '\n… et {count} autre(s) fichier(s).',
  'notify.rollback.confirmButton': 'Restaurer le snapshot',
  'notify.rollback.failed': 'VibeGuard : échec du rollback ({error}).',
  'notify.rollback.success': 'VibeGuard : rollback effectué vers {id}.',
  'notify.scan.noEditor': 'VibeGuard : ouvrez un fichier pour lancer le scan Radar.',
  'notify.scan.clean': 'VibeGuard Radar : aucune alerte détectée sur ce fichier.',
  'notify.scan.found': 'VibeGuard Radar : {count} alerte(s) détectée(s) sur ce fichier.',
  'notify.copyPrompt.selectDiagnostic':
    'VibeGuard : sélectionnez un diagnostic VibeGuard pour copier son prompt.',
  'notify.copyPrompt.notFound': 'VibeGuard : impossible de retrouver le détail de cette alerte.',
  'notify.copyPrompt.copied': 'VibeGuard : prompt de correction copié dans le presse-papiers.',

  // Cockpit & Pre-flight
  'cockpit.section.status': 'État du projet',
  'cockpit.section.status.gitActive': 'Git actif',
  'cockpit.section.status.gitInactive': 'Git non initialisé',
  'cockpit.section.radar': 'Alertes Radar',
  'cockpit.section.radar.summary': '{critical} critique(s) · {warning} avert.',
  'cockpit.section.preflight': 'Checklist Pre-flight',
  'cockpit.action.initGit': 'Initialiser le dépôt Git',
  'cockpit.action.initGit.desc': '1 clic (.gitignore + main)',
  'cockpit.action.initGit.tooltip':
    'Crée un .gitignore sécurisé, initialise Git sur main et crée le premier commit.',
  'cockpit.blast.label': 'Blast Radius : {level}',
  'cockpit.blast.level.critical': 'CRITIQUE',
  'cockpit.blast.level.warning': 'ATTENTION',
  'cockpit.blast.level.safe': 'OK',
  'cockpit.blast.desc': '{files} fichier(s) · +{added} / -{deleted}',
  'cockpit.blast.tooltipSensitive': 'Fichiers sensibles : {files}',
  'cockpit.blast.tooltipClean': 'Aucun fichier sensible modifié',
  'cockpit.sensitive.label': 'Fichiers sensibles touchés',
  'cockpit.snapshot.latest': 'Dernier snapshot',
  'cockpit.snapshot.none': 'Aucun snapshot',
  'cockpit.snapshot.noneTooltip': 'Créez un snapshot pour sécuriser votre travail.',
  'cockpit.action.createSnapshot': 'Créer un snapshot',
  'cockpit.action.rollbackSnapshot': 'Rollback vers snapshot',
  'cockpit.radar.clean': 'Aucune alerte',
  'cockpit.radar.cleanDesc': 'Sauvegardez pour analyser',
  'cockpit.radar.fileDesc': '{count} alerte(s)',
  'cockpit.radar.openLine': "Ouvrir à la ligne de l'alerte",
  'cockpit.preflight.autoBadge': 'Auto',
  'cockpit.preflight.checked': 'Validé',
  'cockpit.preflight.unchecked': 'À vérifier',
  'cockpit.preflight.toggleTooltip': 'Cliquez pour cocher / décocher',

  // Pre-flight items
  'preflight.auto.git.label': 'Dépôt Git actif',
  'preflight.auto.git.pass': 'Dépôt Git actif',
  'preflight.auto.git.fail': 'Initialisez Git pour activer les snapshots et le Blast Radius',
  'preflight.auto.gitignore.label': '.env dans .gitignore',
  'preflight.auto.gitignore.pass': 'Les fichiers .env sont exclus du suivi Git',
  'preflight.auto.gitignore.fail': 'Ajoutez .env* dans .gitignore pour éviter toute fuite',
  'preflight.auto.secrets.label': 'Aucun secret Radar',
  'preflight.auto.secrets.pass': 'Aucune clé ou fuite critique active',
  'preflight.auto.secrets.fail': '{count} secret(s) critique(s) détecté(s)',
  'preflight.manual.envSeparated': 'Variables dev / prod séparées',
  'preflight.manual.apiSpendLimits': 'Limites dépenses API',
  'preflight.manual.emptyStateTests': 'Tests sur état vide',
  'preflight.manual.dbBackupActive': 'Sauvegarde BDD active',

  // Setup Guard (V1.2)
  'cockpit.action.initDebug': 'Configurer le Debug F5 (1 clic)',
  'cockpit.action.initDebug.desc': 'Génère .vscode/launch.json',
  'cockpit.action.initDebug.tooltip':
    'Détecte votre stack et crée un fichier .vscode/launch.json prêt à l’emploi.',
  'cockpit.preflight.protectEnvAction': 'Protéger .env (1 clic)',
  'cockpit.preflight.protectEnvTooltip':
    'Cliquez pour ajouter automatiquement .env et .env.* dans .gitignore.',
  'notify.protectEnv.updated': 'VibeGuard : .gitignore mis à jour ({entries} ajouté).',
  'notify.protectEnv.alreadyProtected': 'VibeGuard : .env est déjà protégé dans .gitignore.',
  'notify.protectEnv.failed': 'VibeGuard : impossible de mettre à jour .gitignore ({error}).',
  'notify.debugConfig.overwriteConfirm':
    '.vscode/launch.json existe déjà. Le remplacer par une configuration {stack} ?',
  'notify.debugConfig.overwriteButton': 'Remplacer launch.json',
  'notify.debugConfig.created':
    'VibeGuard : .vscode/launch.json créé ({stack}). 1. Posez un point rouge à gauche d’une ligne · 2. Appuyez sur F5 · 3. Inspectez vos variables.',
  'notify.debugConfig.startButton': 'Lancer le debug (F5)',
  'notify.debugConfig.failed': 'VibeGuard : échec de création de launch.json ({error}).',

  // GitHub Guard (V1.3)
  'cockpit.action.initGithubRepo': 'Connecter / Créer un repo GitHub (1 clic)',
  'cockpit.action.initGithubRepo.desc': 'Privé / Public + garde-fou secrets',
  'cockpit.action.initGithubRepo.tooltip':
    'Crée un dépôt GitHub, vérifie la sécurité avant push public et pousse main.',
  'cockpit.action.initGithubWorkflow': 'Générer une CI GitHub Actions (1 clic)',
  'cockpit.action.initGithubWorkflow.desc': 'Génère .github/workflows/ci.yml',
  'cockpit.action.initGithubWorkflow.tooltip':
    'Génère un workflow CI adapté aux scripts détectés dans package.json.',
  'github.safety.envNotIgnored': '.env n’est pas exclu dans .gitignore.',
  'github.safety.criticalSecrets': '{count} secret(s) critique(s) détecté(s) par VibeGuard Radar.',
  'github.repo.needGit': 'VibeGuard : initialisez d’abord un dépôt Git.',
  'github.repo.needCommit': 'VibeGuard : créez au moins un commit avant de pousser sur GitHub.',
  'github.repo.alreadyHasOrigin': 'VibeGuard : le remote origin est déjà configuré.',
  'github.repo.namePrompt': 'Nom du dépôt GitHub',
  'github.repo.nameInvalid': 'Nom de dépôt invalide (lettres, chiffres, ., _, - uniquement).',
  'github.repo.visibilityPlaceholder': 'Choisissez la visibilité du dépôt',
  'github.repo.visibilityPrivate': 'Privé (recommandé)',
  'github.repo.visibilityPrivateDesc': 'Visible uniquement par vous et vos collaborateurs',
  'github.repo.visibilityPublic': 'Public',
  'github.repo.visibilityPublicDesc':
    'Visible par tous (vérifie .gitignore et les secrets avant le push)',
  'github.repo.publicBlocked':
    'VibeGuard a bloqué la création/le push public pour éviter toute fuite de secret :',
  'github.repo.confirmNetwork':
    'Créer le dépôt GitHub {visibility} « {name} » et pousser la branche main ?',
  'github.repo.confirmNetworkButton': 'Créer & Pousser',
  'github.repo.noAuth':
    'VibeGuard : aucune session GitHub trouvée. Exécutez `gh auth login` ou connectez-vous à GitHub dans l’IDE.',
  'github.repo.created': 'VibeGuard : dépôt GitHub créé et poussé ({url}).',
  'github.repo.openUrl': 'Ouvrir sur GitHub',
  'github.repo.failed': 'VibeGuard : échec de création du dépôt GitHub ({error}).',
  'github.workflow.noScripts':
    'VibeGuard : aucun script CI (typecheck, lint, test, build) trouvé dans package.json.',
  'github.workflow.overwriteConfirm':
    '.github/workflows/ci.yml existe déjà. Le remplacer selon les scripts détectés ?',
  'github.workflow.overwriteButton': 'Remplacer ci.yml',
  'github.workflow.created': 'VibeGuard : .github/workflows/ci.yml créé ({pm} : {scripts}).',
  'github.workflow.failed': 'VibeGuard : échec de génération du workflow CI ({error}).',

  // Surgical Debug Packager (V2.0)
  'debugPrompt.header': 'Contexte de debug chirurgical (généré localement par VibeGuard) :',
  'debugPrompt.commandLine': 'Commande en échec : `{command}` (code de sortie {exitCode})',
  'debugPrompt.errorHeader': "Extrait d'erreur nettoyé et anonymisé :",
  'debugPrompt.modifiedFilesHeader': 'Fichiers modifiés :',
  'debugPrompt.diffHeader': 'Extrait du diff Git récent :',
  'debugPrompt.radarHeader': 'Alertes VibeGuard Radar actives sur les fichiers touchés :',
  'debugPrompt.omittedLines': '... ({count} ligne(s) omise(s)) ...',
  'debugPrompt.constraint':
    'Réponds strictement en 3 étapes : 1. Hypothèse → 2. Cause racine → 3. Correctif minimal. Ne refactorise pas le reste du fichier et ne modifie pas d’autres fonctionnalités.',
  'cockpit.action.packageDebug': 'Packager la dernière erreur terminal',
  'cockpit.action.packageDebug.desc': '{command} (code {exitCode})',
  'cockpit.action.packageDebug.tooltip':
    'Génère un prompt de debug structuré et anonymisé à partir de la dernière commande terminal en échec et du diff Git récent.',
  'notify.debugPackager.inputPrompt': 'Collez le message d’erreur ou la stack trace à packager',
  'notify.debugPackager.inputPlaceholder': 'ex. TypeError: Cannot read properties of undefined...',
  'notify.debugPackager.copied':
    'VibeGuard : prompt de debug chirurgical copié dans le presse-papiers (secrets masqués).',
  'notify.debugPackager.previewButton': 'Aperçu du prompt',

  // Living Architecture Map (V2.1)
  'cockpit.action.openArchitectureMap': "Ouvrir la carte d'architecture",
  'cockpit.action.openArchitectureMap.desc': 'Frontend · Backend · BDD · API',
  'cockpit.action.openArchitectureMap.tooltip':
    'Ouvre une carte interactive 100 % locale des couches et dépendances du projet.',
  'arch.title': "VibeGuard — Carte d'architecture",
  'arch.subtitle': '{files} fichier(s) · {modules} module(s) · {edges} lien(s) · {cycles} cycle(s)',
  'arch.refresh': 'Rafraîchir',
  'arch.view.modules': 'Modules',
  'arch.view.focus': 'Focus',
  'arch.view.file': 'Fichier',
  'arch.focus.depth': 'Profondeur',
  'arch.focus.followActive': 'Suivre le fichier actif',
  'arch.focus.selectPrompt':
    'Sélectionnez un fichier (ou ouvrez-en un dans l’éditeur) pour inspecter son voisinage.',
  'arch.module.drilldownBack': '← Tous les modules',
  'arch.module.filesTitle': 'Module : {module} ({count} fichier(s))',
  'arch.cycle.badge': 'Cycle',
  'arch.role.test': 'Tests',
  'arch.role.tooling': 'Outillage',
  'arch.role.library': 'Bibliothèque',
  'arch.filter.edges': 'Arêtes',
  'arch.filter.layers': 'Rôles',
  'arch.filter.outgoing': 'Sortant',
  'arch.filter.incoming': 'Entrant',
  'arch.filter.cycle': 'Cycle',
  'arch.file.exports': 'Exports ({count})',
  'arch.file.uses': 'Utilise ({count})',
  'arch.file.importedBy': 'Importé par ({count})',
  'arch.file.noExports': 'Aucun symbole exporté détecté.',
  'arch.badge.radar': 'Radar',
  'arch.badge.modified': 'Modifié',
  'arch.openInTab': 'Ouvrir dans un onglet',
  'arch.legend.toggle': 'Légende',
  'arch.legend.nodesTitle': 'Couches & Rôles',
  'arch.legend.edgesTitle': 'Connexions',
  'arch.legend.testTooling': 'Tests / Outillage',
  'arch.legend.symbolsTitle': 'Symboles exportés',
  'arch.symbol.function': 'Fonction / Default',
  'arch.symbol.class': 'Classe',
  'arch.symbol.interface': 'Interface',
  'arch.symbol.type': 'Type',
  'arch.symbol.variable': 'Variable / Const',
  'arch.filter.all': 'Toutes les couches',
  'arch.layer.frontend': 'Frontend',
  'arch.layer.backend': 'Backend',
  'arch.layer.database': 'Base de données',
  'arch.layer.external': 'API externes',
  'arch.emptyLayer': 'Aucun composant détecté',
  'arch.emptyWorkspace': 'Aucun composant architectural détecté dans ce workspace.',
  'arch.truncatedNotice': 'Analyse bornée aux {files} premiers fichiers par sécurité.',
  'arch.node.openTooltip': 'Cliquer pour inspecter · Double-cliquer pour ouvrir {filePath}',
  'arch.node.serviceTooltip': 'Service externe ({detail})',
  'arch.view.groupByFolder': 'Grouper par dossier',
  'arch.view.flatFiles': 'Vue fichiers',
  'arch.search.placeholder': 'Rechercher un fichier...',
  'arch.zoom.fit': 'Ajuster',
  'arch.zoom.resetTooltip': 'Réinitialiser le zoom à 100 %',
  'arch.legend.ui': 'UI / Composants',
  'arch.legend.logic': 'Logique / Services',
  'arch.legend.markup': 'Markup / Styles',
  'arch.legend.backend': 'Backend / API',
  'arch.legend.database': 'Base de données',
  'arch.legend.external': 'API externes',
  'arch.legend.edgeLocal': 'Import local',
  'arch.legend.edgeCross': 'Appel inter-couches',
  'arch.legend.edgeExternal': 'API externe / SDK',
  'arch.badge.outgoing': 'Importe',
  'arch.badge.incoming': 'Utilisé par',
  'arch.inspector.empty': 'Cliquez sur un nœud pour inspecter ses détails et connexions.',
  'arch.inspector.layer': 'Couche',
  'arch.inspector.path': 'Chemin',
  'arch.inspector.openFile': "Ouvrir dans l'éditeur",
  'arch.inspector.outgoing': 'Importe / Appelle ({count})',
  'arch.inspector.incoming': 'Utilisé par ({count})',
  'arch.inspector.none': 'Aucun',
  'arch.folder.filesCount': '{count} fichier(s)',

  // Synchronisation AGENTS.md (V2)
  'cockpit.action.syncAgents': 'Synchroniser AGENTS.md',
  'cockpit.action.syncAgents.missing': 'Créer AGENTS.md avec les règles du projet',
  'cockpit.action.syncAgents.pending': '{count} nouvelle(s) règle(s)',
  'cockpit.action.syncAgents.tooltip':
    'Met à jour la section gérée par VibeGuard dans AGENTS.md à partir des erreurs récurrentes sans toucher aux règles manuelles.',
  'agents.sync.confirmCreate':
    'Créer AGENTS.md avec le contexte détecté et {count} règle(s) apprise(s) ?',
  'agents.sync.confirmUpdate':
    'Mettre à jour la section VibeGuard dans AGENTS.md avec {count} règle(s) apprise(s) ? Les règles manuelles restent intactes.',
  'agents.sync.confirmButton': 'Synchroniser AGENTS.md',
  'agents.sync.alreadyUpToDate': 'VibeGuard : AGENTS.md est déjà à jour.',
  'agents.sync.done': 'VibeGuard : AGENTS.md synchronisé ({count} règle(s)).',
  'agents.sync.failed': 'VibeGuard : échec de la synchronisation AGENTS.md ({error}).',
  'agents.tracker.resetDone': 'VibeGuard : historique des règles détectées réinitialisé.',

  // Cockpit modulaire — Tableau de bord (V2.2 / v0.8.0)
  'dashboard.blast.title': 'Blast Radius',
  'dashboard.blast.metrics': '{files} fichier(s) · +{added} / -{deleted}',
  'dashboard.blast.gitRequired': 'Initialisez Git pour activer le Blast Radius et les snapshots',
  'dashboard.blast.sensitive': 'Sensible',
  'dashboard.snapshot.label': 'Dernier snapshot',
  'dashboard.group.git': 'Filet Git',
  'dashboard.group.tools': 'Outils',
  'dashboard.btn.snapshot': 'Snapshot',
  'dashboard.btn.rollback': 'Rollback',
  'dashboard.btn.architecture': "Carte d'architecture",
  'dashboard.btn.debug': 'Debug chirurgical',
  'dashboard.section.setup': 'Setup Guard',
  'radar.view.badgeTooltip': '{count} alerte(s) Radar détectée(s)',

  // Release & Changelog Guard (V2.4 / v0.9.0)
  'preflight.auto.release.label': 'Changelog & Release',
  'preflight.auto.release.pass': 'Workflow release-please et CHANGELOG.md détectés',
  'preflight.auto.release.fail':
    'Configurez Release & Changelog Guard pour automatiser les releases et CHANGELOG.md',
  'releaseGuard.needGitRemote':
    'VibeGuard : initialisez Git et connectez un dépôt GitHub avant de configurer Release & Changelog Guard.',
  'releaseGuard.overwriteConfirm':
    'La configuration release-please existe déjà. Remplacer le workflow et les fichiers de config ? (CHANGELOG.md existant préservé)',
  'releaseGuard.overwriteButton': 'Remplacer la config',
  'releaseGuard.created':
    'VibeGuard : Release & Changelog Guard configuré ({type} v{version}). 1. Committez en feat:/fix: (guidé par AGENTS.md) · 2. Poussez sur main · 3. Validez la Release PR créée sur GitHub.',
  'releaseGuard.openWorkflow': 'Ouvrir le workflow',
  'releaseGuard.failed': 'VibeGuard : échec de configuration Release & Changelog Guard ({error}).',
} as const;
