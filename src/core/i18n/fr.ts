import type { Messages } from './en';

export const frMessages: Messages = {
  'radar.secrets.publicEnv.risk':
    'Risque : Une variable secrète utilise un préfixe public (NEXT_PUBLIC_ ou VITE_) exposé au navigateur.',
  'radar.secrets.publicEnv.impact':
    'Impact : Le secret est embarqué dans le bundle JavaScript public et visible par tous les visiteurs.',
  'radar.secrets.publicEnv.ruleDesc':
    'Exposition d’un secret via une variable d’environnement publique frontend.',
  'radar.secrets.publicEnv.action':
    'Renommer la variable sans préfixe public et déplacer l’appel dans une route API serveur.',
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
  'diagnostics.severity.critical': 'Critique',
  'diagnostics.severity.warning': 'Avertissement',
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
  'notify.sensitiveFile': 'VibeGuard : fichier sensible modifié ({files})',
  'notify.blastCritical':
    'VibeGuard : Blast Radius CRITIQUE ({files} fichier(s), -{deleted} ligne(s)). Créez un snapshot ou lancez un rollback si ce changement est inattendu.',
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
  'snapshot.error.notRepo': 'Le workspace courant ne contient pas de dépôt Git.',
  'snapshot.error.rollbackFailed': 'Échec du rollback Git.',
  'notify.scan.progress': 'VibeGuard : Analyse des fichiers du workspace…',
  'notify.scan.workspaceClean':
    'VibeGuard Radar : aucune alerte détectée sur {files} fichier(s) du workspace.',
  'notify.scan.workspaceFound':
    'VibeGuard Radar : {count} alerte(s) détectée(s) sur {files} fichier(s) du workspace.',
  'cockpit.section.radar': 'Alertes Radar',
  'cockpit.section.radar.summary': '{critical} critique(s) · {warning} avert.',
  'cockpit.radar.clean': 'Aucune alerte',
  'cockpit.radar.cleanDesc': 'Sauvegardez pour analyser',
  'cockpit.radar.fileDesc': '{count} alerte(s)',
  'cockpit.radar.openLine': "Ouvrir à la ligne de l'alerte",
  'cockpit.preflight.autoBadge': 'Auto',
  'cockpit.preflight.checked': 'Validé',
  'cockpit.preflight.unchecked': 'À vérifier',
  'cockpit.preflight.toggleTooltip': 'Cliquez pour cocher / décocher',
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
  'github.repo.confirmNetwork':
    'Créer le dépôt GitHub {visibility} « {name} » et pousser la branche main ?',
  'github.repo.confirmNetworkButton': 'Créer & Pousser',
  'github.repo.noAuth':
    'VibeGuard : aucune session GitHub trouvée. Exécutez `gh auth login` ou connectez-vous à GitHub dans l’IDE.',
  'github.repo.created': 'VibeGuard : dépôt GitHub créé et poussé ({url}).',
  'github.repo.openUrl': 'Ouvrir sur GitHub',
  'github.repo.failed': 'VibeGuard : échec de création du dépôt GitHub ({error}).',
  'github.repo.emailPrivacyPrompt':
    'GitHub a bloqué le push car votre email Git local est privé (GH007). Basculer le git user.email local sur « {email} », ré-signer le commit initial et relancer le push ?',
  'github.repo.emailPrivacyFixBtn': 'Utiliser noreply & Relancer',
  'github.repo.emailPrivacyManual':
    'VibeGuard : GitHub a bloqué le push car l’email des commits est privé (GH007). Configurez un email @users.noreply.github.com (https://github.com/settings/emails) puis poussez manuellement.',
  'github.workflow.noScripts':
    'VibeGuard : aucun script CI (typecheck, lint, test, build) trouvé dans package.json.',
  'github.workflow.overwriteConfirm':
    '.github/workflows/ci.yml existe déjà. Le remplacer selon les scripts détectés ?',
  'github.workflow.overwriteButton': 'Remplacer ci.yml',
  'github.workflow.created': 'VibeGuard : .github/workflows/ci.yml créé ({pm} : {scripts}).',
  'github.workflow.failed': 'VibeGuard : échec de génération du workflow CI ({error}).',
  'agents.sync.confirmCreate':
    'Créer AGENTS.md avec le contexte détecté et {count} règle(s) apprise(s) ?',
  'agents.sync.confirmUpdate':
    'Mettre à jour la section VibeGuard dans AGENTS.md avec {count} règle(s) apprise(s) ? Les règles manuelles restent intactes.',
  'agents.sync.confirmButton': 'Synchroniser AGENTS.md',
  'agents.sync.alreadyUpToDate': 'VibeGuard : AGENTS.md est déjà à jour.',
  'agents.sync.done': 'VibeGuard : AGENTS.md synchronisé ({count} règle(s)).',
  'agents.sync.failed': 'VibeGuard : échec de la synchronisation AGENTS.md ({error}).',
  'agents.tracker.resetDone': 'VibeGuard : historique des règles détectées réinitialisé.',
  'dashboard.blast.title': 'Blast Radius',
  'dashboard.blast.metrics': '{files} fichier(s) · +{added} / -{deleted}',
  'dashboard.blast.gitRequired': 'Initialisez Git pour activer le Blast Radius et les snapshots',
  'dashboard.blast.sensitive': 'Sensible',
  'dashboard.snapshot.label': 'Dernier snapshot',
  'dashboard.group.git': 'Filet Git',
  'dashboard.btn.snapshot': 'Snapshot',
  'dashboard.btn.rollback': 'Rollback',
  'dashboard.section.setup': 'Setup Guard',
  'dashboard.prd.title': 'Boussole PRD & Docs',
  'dashboard.prd.missing': 'Sans PRD',
  'dashboard.prd.next': 'Suivant',
  'doc.notFound': 'VibeGuard : {file} n’existe pas encore dans ce workspace.',
  'radar.view.badgeTooltip': '{count} alerte(s) Radar détectée(s)',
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
  'preflight.auto.lefthook.label': 'Hooks Git (Lefthook)',
  'preflight.auto.lefthook.pass':
    'lefthook.yml détecté pour les contrôles pre-commit et commit-msg',
  'preflight.auto.lefthook.fail':
    'Configurez Lefthook + Gitleaks pour bloquer les secrets avant commit',
  'preflight.auto.dependabot.label': 'Configuration Dependabot',
  'preflight.auto.dependabot.pass': '.github/dependabot.yml détecté',
  'preflight.auto.dependabot.fail': 'Configurez Sécurité GitHub & Dependabot pour les dépendances',
  'quality.created': 'VibeGuard : socle qualité configuré pour {stacks} ({files}).',
  'quality.alreadyConfigured': 'VibeGuard : le socle qualité du workspace est déjà à jour.',
  'quality.withWarnings': 'VibeGuard : socle qualité appliqué avec remarques : {warnings}',
  'quality.failed': 'VibeGuard : échec de configuration du socle qualité ({error}).',
  'hooks.needGit': 'VibeGuard : initialisez d’abord Git avant de configurer les hooks Lefthook.',
  'hooks.overwriteConfirm': 'lefthook.yml existe déjà. Le remplacer selon les stacks détectées ?',
  'hooks.overwriteButton': 'Remplacer lefthook.yml',
  'hooks.installed': 'VibeGuard : lefthook.yml créé et hooks Git installés ({stacks}).',
  'hooks.missingTools':
    'VibeGuard : lefthook.yml créé. Outil(s) CLI absent(s) : {tools}. Les hooks resteront non-bloquants tant qu’ils ne sont pas installés.',
  'hooks.copyInstallCmd': 'Copier la commande d’installation',
  'hooks.installCmdCopied': 'VibeGuard : commande d’installation copiée dans le presse-papiers.',
  'hooks.failed': 'VibeGuard : échec de configuration des hooks Git ({error}).',
  'github.security.needGitRemote':
    'VibeGuard : connectez d’abord un remote GitHub origin avant de configurer la sécurité.',
  'github.security.noAuth':
    'VibeGuard : aucune session GitHub trouvée. Exécutez `gh auth login` ou connectez-vous à GitHub dans l’IDE.',
  'github.security.summary':
    'VibeGuard : sécurité GitHub configurée pour {repo} ({enabled} activée(s), {skipped} ignorée(s) selon le plan).',
  'github.security.privateFreeNote':
    ' En dépôt privé GitHub Free, Push Protection / CodeQL / Rulesets sont ignorés ; Gitleaks + Lefthook compensent en local.',
  'github.security.failed': 'VibeGuard : échec de configuration de la sécurité GitHub ({error}).',
};
