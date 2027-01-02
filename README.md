# Video Academy — projet Node.js

## Fonctionnalités
- Comptes, connexion et sessions PostgreSQL (Supabase).
- Cours gratuits et Premium avec contrôle d'accès côté serveur.
- Codes Premium à usage limité, supprimables depuis l'administration.
- Abonnement Stripe optionnel, accès Premium lié à l'état réel de l'abonnement transmis par webhook.
- Panel administrateur et génération de brouillons avec Derti via Groq.
- Ateliers en plein écran, sans flèches jaunes, avec missions et outils adaptés au cours.
- Progression élève enregistrée.

## Base de données Supabase (PostgreSQL)
Le serveur utilise `DATABASE_URL` et `pg`. Au démarrage, il crée les tables `users`, `courses`, `premium_codes`, `progress`, `payments` ainsi que la table de sessions `user_sessions` (gérée par `connect-pg-simple`). Les cours de démonstration sont insérés uniquement si la table `courses` est vide. Aucune base SQLite ni fichier `data.json` n'est utilisé.

Dans Render > Environment, ajoute `DATABASE_URL` avec l'URI PostgreSQL fournie par Supabase (ne la partage pas). Utilise le mode SSL recommandé par Supabase. Si Supabase fournit une URI de pooler, utilise les paramètres affichés dans son tableau de bord.

## Installation
Prérequis : Node.js 22. Une base Supabase PostgreSQL et sa variable `DATABASE_URL` sont nécessaires.

```bash
npm install
cp .env.example .env
npm start
```

Ouvre http://localhost:3000. Configure une longue valeur aléatoire pour `SESSION_SECRET`. Ne publie jamais `.env` et ne partage pas les secrets.

## Derti avec Groq
1. Crée une clé dans https://console.groq.com/keys.
2. Ajoute dans Render > Environment :
   - `GROQ_API_KEY` : la clé secrète.
   - `GROQ_MODEL` : `openai/gpt-oss-120b`.
3. Redéploie le service.

La clé reste côté serveur. L'offre Groq gratuite est soumise à des limites qui peuvent changer. Derti génère les étapes et la liste des outils de simulation appropriés au cours. Si l'API est indisponible, la génération signale une erreur plutôt que de prétendre avoir utilisé l'IA.

## Abonnements Premium
Les paiements sont désactivés tant que Stripe n'est pas configuré. Le compte marchand, les tarifs, les clés et les contrats de paiement doivent être configurés et gérés par un adulte responsable.

Dans Render, renseigner :
- `STRIPE_SECRET_KEY`
- `STRIPE_PRICE_ID`
- `STRIPE_WEBHOOK_SECRET`
- `BASE_URL`

Configurer le webhook `https://TON-DOMAINE/api/billing/webhook` avec les événements :
- `checkout.session.completed`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`

Le serveur n'accorde l'accès par abonnement que si Stripe indique `active` ou `trialing`. Il retire cet accès lorsque l'abonnement devient annulé ou inactif. Les utilisateurs ayant obtenu Premium par code conservent cet accès indépendamment de l'abonnement.

Tester d'abord en mode test. Le navigateur ne peut pas activer Premium lui-même.

## Simulateur
L'atelier s'ouvre en plein écran sur une page unique, sans flèches jaunes, avec navigation des missions, espace de pratique et panneau d'activité. Derti choisit les outils utiles au cours (médias, timeline, découpe, texte, audio, transitions, sous-titres, script, storyboard, miniature, export pédagogique, etc.). Les actions sont interactives et contrôlées avant validation. Il s'agit d'un simulateur pédagogique : il ne remplace pas un logiciel de montage professionnel et n'exporte pas encore de vraie vidéo.

## Déploiement
La base Supabase conserve les comptes, cours, codes Premium, progressions et sessions entre les redéploiements. Configure HTTPS et ne commite jamais les secrets.

Avant lancement public, prévoir les mentions légales, conditions d'utilisation, politique de confidentialité et sauvegardes. Un adulte responsable doit gérer les contrats et paiements.


## Règle d'accès aux cours Premium

Les cours marqués Premium sont réservés aux comptes ayant un accès Premium actif :
- abonnement Stripe actif ou en période d'essai (`active` / `trialing`) ;
- code Premium valide activé sur le compte ;
- compte administrateur.

Les comptes gratuits peuvent voir la fiche du cours, mais ne reçoivent ni le contenu pédagogique ni l'URL vidéo. Le serveur vérifie aussi l'accès à chaque demande de cours et avant l'enregistrement de la progression : masquer le bouton dans le navigateur ne constitue pas la protection.
