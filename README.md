# Video Academy — application complète (base de production)

## Fonctionnalités incluses
- Inscription / connexion avec mots de passe hachés (bcrypt).
- Sessions persistées en SQLite, cookies HttpOnly / SameSite.
- Cours gratuits et Premium ; accès contrôlé côté serveur.
- Déblocage Premium par code configuré côté serveur.
- Abonnement Stripe Checkout facultatif, activation uniquement après webhook Stripe signé.
- Progression élève enregistrée en base.
- Rôle administrateur ; création et suppression de formations.
- Ajout d'une URL YouTube/Vimeo par cours depuis l'administration.
- Limitation des tentatives de connexion et en-têtes de sécurité.

## Lancer en local
Prérequis : Node.js 20 ou plus.

```bash
npm install
cp .env.example .env
```

Modifie `.env` : mets une longue valeur aléatoire dans `SESSION_SECRET`, une adresse et un mot de passe administrateur robuste, et remplace `PREMIUM_CODE` par un code long et imprévisible.

```bash
npm start
```
Ouvre http://localhost:3000.

Le compte administrateur est créé au premier démarrage si `ADMIN_EMAIL` et `ADMIN_PASSWORD` sont définis. Ne partage jamais le mot de passe admin ni le code Premium dans le code public.

## Activer le paiement Premium
Les paiements sont optionnels et désactivés tant que Stripe n'est pas configuré. La création et la gestion du compte marchand, des tarifs et des clés de paiement doivent être faites par un adulte responsable, avec les autorisations et conditions applicables.

1. Créer/configurer un produit d'abonnement dans Stripe et récupérer son Price ID.
2. Renseigner `STRIPE_SECRET_KEY` et `STRIPE_PRICE_ID` dans les variables d'environnement du serveur.
3. Déclarer le webhook Stripe `https://TON-DOMAINE/api/billing/webhook` pour l'événement `checkout.session.completed`.
4. Renseigner `STRIPE_WEBHOOK_SECRET`.
5. Tester en mode test avant toute activation réelle.

Le navigateur ne peut pas activer Premium à lui seul : le serveur vérifie la signature du webhook et l'état payé de la session.

## Déploiement
Le fichier `render.yaml` décrit un service Node sur Render (région Frankfurt). Pour un déploiement durable, ajoute un disque persistant monté sur `/opt/render/project/src/data` ou remplace SQLite par un service PostgreSQL. Sans stockage persistant, les comptes et la progression peuvent être perdus lors d'un redéploiement. Les variables sensibles doivent être saisies dans le tableau de bord, jamais dans Git.

Un déploiement public nécessite un dépôt Git accessible par Render et la configuration des variables secrètes. Ne publie pas `.env`.

## Contenu vidéo
Les cours de départ contiennent des plans et exercices, pas des vidéos pédagogiques préenregistrées. L'administrateur peut ajouter des URL YouTube/Vimeo via le formulaire d'administration. Utilise uniquement des vidéos dont tu as les droits ou l'autorisation d'intégration.

## Avant lancement public
- Configurer domaine HTTPS, stockage persistant et sauvegardes.
- Ajouter politique de confidentialité, conditions d'utilisation, mentions légales et politique de cookies adaptée.
- Vérifier les règles applicables aux comptes et paiements, notamment si l'exploitant est mineur ; faire gérer les comptes de paiement et contrats par un parent/tuteur ou adulte responsable.
- Tester inscription, connexion, code, verrouillage Premium, webhook, progression et administration.
- Ajouter des protections complémentaires selon le trafic (CSRF, e-mail vérifié, réinitialisation de mot de passe, journalisation, sauvegardes, anti-abus).

Cette livraison est le code source exécutable. Elle n'est pas encore publiée sur Internet et les paiements ne sont pas activés tant que les clés Stripe ne sont pas configurées.


## Nouveautés : ateliers guidés et Derti

- Les cours peuvent contenir un parcours structuré de missions, explications, indices et actions guidées.
- L'atelier de cours affiche une interface de montage simulée pour s'entraîner étape par étape. Cette version est un simulateur pédagogique : elle ne remplace pas encore un logiciel de montage réel et ne produit pas de fichier vidéo final. Les vidéos YouTube/Vimeo fournies peuvent être intégrées comme démonstrations.
- Le panel administrateur permet de générer un brouillon avec Derti, de l'examiner puis de le publier, ainsi que de créer/désactiver des codes Premium à nombre d'utilisations limité.
- Pour activer la génération par un modèle IA, configure `OPENAI_API_KEY` dans les variables d'environnement Render et, facultativement, `OPENAI_MODEL`. La clé reste côté serveur. Sans clé, le générateur pédagogique intégré produit un parcours modèle et l'indique comme tel.
- Les cours créés par Derti restent privés (brouillons) jusqu'à leur publication.


## Configurer Derti avec Groq (offre gratuite limitée)

1. Crée une clé dans la console Groq : https://console.groq.com/keys.
2. Dans Render > ton service > Environment, ajoute `GROQ_API_KEY` avec la clé.
3. Ajoute `GROQ_MODEL` avec `openai/gpt-oss-120b` (modèle par défaut recommandé actuellement).
4. Redéploie le service.

La clé est utilisée uniquement par `server.js` et n'est jamais envoyée au navigateur. Les limites et conditions de l'offre gratuite dépendent de Groq.

Sans clé, Derti ne peut pas appeler le modèle Groq : le serveur renvoie une erreur explicite plutôt que de prétendre qu'une génération IA a eu lieu.
