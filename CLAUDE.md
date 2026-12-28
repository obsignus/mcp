# Consignes pour Claude

## Git, CI et livraison

Regle de Jamal (25/10/2026), prioritaire sur le flux par defaut de l'app (worktree, branche
`claude/*`, PR). Copie de ses consignes globales, que les sessions cloud ne chargent pas :
elle doit figurer dans le CLAUDE.md de chaque depot.

- **Trunk-based** : commit sur `main` (depuis un worktree : `git fetch`, rebase si
  `origin/main` a avance, `git push origin HEAD:main`). Pas de PR sauf demande explicite.
  Branche de session supprimee apres fusion.
- **Un go = livre** : un go sur un changement vaut commit + fusion sur `main` + push, en une
  fois. Ne jamais redemander pour le push ni pour la fusion. Sans go : commiter, puis
  demander le go en une question. Une publication (npm, registre MCP, annuaires) reste a
  part : go explicite.
- Une PR qui existe quand meme (session cloud, Dependabot) se fusionne dans le tour du go,
  jamais laissee en attente d'une relance.
- **Valider en local**, pas sur GitHub Actions : `npm test` tourne contre une fausse API, sans
  cle ni reseau. Pas de CI sur les pushes ; `ci.yml` (matrice Linux et Windows, Node 22 et
  24) se lance a la main (`workflow_dispatch`) avant une release. Regrouper les commits avant
  de pousser.
- **Chaque version publiee a son tag et sa release GitHub** (regle du 22/11/2026). Tag annote
  `X.Y.Z`, sans `v`, pousse par sa ref (`git push origin refs/tags/X.Y.Z`, jamais `--tags`) ;
  le texte de la release reprend l'entree du CHANGELOG mot pour mot : le job `release` de
  `publish.yml` la cree une fois le paquet sur npm. Procedure complete : README, section
  Releasing.
- **Depot suivi en « Watch → All Activity »** (regle du 10/12/2026).

## Ce depot

- Serveur MCP officiel de l'API Obsignus : paquet npm `@obsignus/mcp` (binaire
  `obsignus-mcp`), entree `com.obsignus/obsignus` du registre MCP, plugin Claude Code
  (`plugin/`).
- Aucune dependance : Node.js execute les sources telles quelles. `src/protocol.js` est
  partage avec les serveurs MCP de Conv2pdf et MailProbe : une correction s'y reporte.
- Jamais de cle live ni d'appel a l'API de production depuis les tests ou un essai : un
  horodatage live consomme un vrai jeton. Un essai de bout en bout se fait contre une
  instance locale du site, avec une cle de test.
- Textes publics en anglais (README, skill, descriptions des outils et des manifestes) :
  guillemets courbes, ni « ... » ni tiret cadratin, orthographe britannique. Aucun prix. Le
  prestataire n'est nomme que dans la section « Who issues the time stamps » de
  `plugin/README.md`, que l'annuaire Claude exige (nom, autorite de controle, numero, pays ;
  accord de Jamal du 28/12/2026) ; partout ailleurs : « a qualified trust service provider
  under the EU eIDAS regulation ». « The document does not have to leave your computer » ; un
  horodatage n'est pas une signature. `test/metadata.test.js` en verifie une partie.
