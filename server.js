require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const Stripe = require("stripe");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = Number(process.env.PORT || 3000);
// Render est derrière un proxy HTTPS : nécessaire pour les cookies de session sécurisés.
app.set("trust proxy", 1);
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const dataDir = path.join(__dirname, "data");
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "academy.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'student',
 premium INTEGER NOT NULL DEFAULT 0, subscription_id TEXT NOT NULL DEFAULT '', subscription_status TEXT NOT NULL DEFAULT 'inactive', subscription_period_end INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS courses (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL,
 description TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'Débutant',
 duration TEXT NOT NULL DEFAULT '20 min', premium INTEGER NOT NULL DEFAULT 0,
 video_url TEXT NOT NULL DEFAULT '', lesson_text TEXT NOT NULL DEFAULT '',
 content_json TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS premium_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE NOT NULL, label TEXT NOT NULL DEFAULT '', max_uses INTEGER NOT NULL DEFAULT 1, uses INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS progress (
 user_id INTEGER NOT NULL, course_id INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id, course_id),
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS payments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, stripe_session_id TEXT UNIQUE,
 status TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
`);
// Migrations sans perte pour les bases déjà créées.
const userCols = db.prepare("PRAGMA table_info(users)").all().map(x=>x.name);
if (!userCols.includes('subscription_id')) db.exec("ALTER TABLE users ADD COLUMN subscription_id TEXT NOT NULL DEFAULT ''");
if (!userCols.includes('subscription_status')) db.exec("ALTER TABLE users ADD COLUMN subscription_status TEXT NOT NULL DEFAULT 'inactive'");
if (!userCols.includes('subscription_period_end')) db.exec("ALTER TABLE users ADD COLUMN subscription_period_end INTEGER NOT NULL DEFAULT 0");
const courseCols = db.prepare("PRAGMA table_info(courses)").all().map(x=>x.name);
if (!courseCols.includes('content_json')) db.exec("ALTER TABLE courses ADD COLUMN content_json TEXT NOT NULL DEFAULT ''");
if (!courseCols.includes('published')) db.exec("ALTER TABLE courses ADD COLUMN published INTEGER NOT NULL DEFAULT 1");
const count = db.prepare("SELECT COUNT(*) AS n FROM courses").get().n;
if (!count) {
 const insert = db.prepare(`INSERT INTO courses
 (title,category,description,level,duration,premium,lesson_text) VALUES (?,?,?,?,?,?,?)`);
 [
 ["Les bases du montage vidéo","Montage","Découvre les plans, la timeline, les coupes et l'organisation d'un premier projet.","Débutant","20 min",0,"1. Découvrir l'interface de ton logiciel.\\n2. Importer et organiser tes fichiers.\\n3. Couper et assembler des séquences.\\n4. Ajouter un titre et exporter ton projet.\\n\\nDéfi : imagine un petit film de 20 secondes avec 3 plans."],
 ["Préparer sa première vidéo YouTube","YouTube","Trouve une idée, prépare un mini-script et construis une vidéo claire.","Débutant","15 min",0,"1. Choisir un sujet qui te plaît.\\n2. Écrire une introduction et trois idées principales.\\n3. Préparer les plans à filmer.\\n4. Vérifier ton montage avant publication."],
 ["Créer une vidéo verticale","TikTok","Comprends le format vertical, le rythme et les sous-titres lisibles.","Débutant","18 min",0,"1. Comprendre le format vertical 9:16.\\n2. Construire une accroche claire.\\n3. Ajouter des sous-titres lisibles.\\n4. Vérifier le rythme et le cadrage."],
 ["Transitions et effets créatifs","Effets spéciaux","Découvre les transitions, les incrustations et les effets visuels.","Intermédiaire","30 min",1,"1. Choisir une transition adaptée.\\n2. Créer un raccord fluide.\\n3. Utiliser des effets sans surcharger l'image.\\n4. Construire une séquence créative."],
 ["Maîtriser le son et la musique","Montage","Équilibre voix, musique et bruitages pour un rendu propre.","Intermédiaire","25 min",1,"1. Nettoyer et équilibrer une voix.\\n2. Choisir une musique autorisée.\\n3. Régler les niveaux sonores.\\n4. Ajouter des bruitages avec mesure."],
 ["Construire une chaîne cohérente","YouTube","Travaille ton identité visuelle, tes miniatures et tes idées de vidéos.","Intermédiaire","35 min",1,"1. Définir un thème éditorial.\\n2. Créer une identité visuelle.\\n3. Concevoir une miniature claire.\\n4. Planifier des idées de vidéos."]
 ].forEach(c => insert.run(...c));
}
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || "paulgatefait37@gmail.com").trim().toLowerCase();
// Le compte correspondant devient administrateur dès sa création ou sa prochaine connexion.
// Le mot de passe reste celui choisi lors de l'inscription : aucune porte dérobée n'est créée.
function promoteConfiguredAdmin(email) {
 if (email === ADMIN_EMAIL) db.prepare("UPDATE users SET role='admin', premium=1 WHERE email=?").run(email);
}
if (process.env.ADMIN_PASSWORD) {
 const existing = db.prepare("SELECT id FROM users WHERE email=?").get(ADMIN_EMAIL);
 if (!existing) {
   const hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12);
   db.prepare("INSERT INTO users(email,password_hash,role,premium) VALUES(?,?, 'admin',1)").run(ADMIN_EMAIL, hash);
 }
}

const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: {
 directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", "data:", "https:"], frameSrc: ["'self'", "https://www.youtube-nocookie.com", "https://player.vimeo.com"],
  connectSrc: ["'self'"], objectSrc: ["'none'"], upgradeInsecureRequests: null
 }
}}));
app.use("/api/billing/webhook", express.raw({ type: "application/json" }));
app.post("/api/billing/webhook", async (req,res) => {
 if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return res.sendStatus(503);
 let event;
 try { event = stripe.webhooks.constructEvent(req.body, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET); }
 catch (e) { return res.status(400).send(`Webhook invalide: ${e.message}`); }
 try {
  if (event.type === "checkout.session.completed") {
   const checkout = event.data.object;
   const userId = Number(checkout.metadata && checkout.metadata.userId);
   if (userId && checkout.subscription) {
    const subscriptionId = typeof checkout.subscription === "string" ? checkout.subscription : checkout.subscription.id;
    db.prepare("UPDATE users SET subscription_id=?, subscription_status='active' WHERE id=?").run(subscriptionId,userId);
   }
  }
  if (event.type === "customer.subscription.created" || event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
   const sub = event.data.object;
   const userId = Number(sub.metadata && sub.metadata.userId);
   const status = event.type === "customer.subscription.deleted" ? "canceled" : String(sub.status || "inactive");
   const periodEnd = Number(sub.current_period_end || 0);
   if (userId) db.prepare("UPDATE users SET subscription_id=?, subscription_status=?, subscription_period_end=? WHERE id=?").run(sub.id,status,periodEnd,userId);
   else db.prepare("UPDATE users SET subscription_status=?, subscription_period_end=? WHERE subscription_id=?").run(status,periodEnd,sub.id);
  }
 } catch (e) { console.error("Stripe webhook:",e); return res.status(500).json({error:"Webhook non traité."}); }
 res.json({ received: true });
});
app.use(express.json({ limit: "30kb" }));
app.use(session({
 store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir }),
 secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
 resave: false, saveUninitialized: false,
 cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 1000*60*60*24*7 }
}));
app.use(express.static(path.join(__dirname,"public")));
const authLimiter = rateLimit({ windowMs: 15*60*1000, limit: 12, standardHeaders: true, legacyHeaders: false });
const subscriptionActive = u => !!u && ["active","trialing"].includes(String(u.subscription_status||""));
const hasPremium = u => !!u && (!!u.premium || subscriptionActive(u));
const safeUser = u => u && ({ id:u.id,email:u.email,role:u.role,premium:hasPremium(u),subscriptionStatus:u.subscription_status||"inactive",subscriptionPeriodEnd:u.subscription_period_end||0 });
function current(req){ return req.session.userId ? db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId) : null; }
function requireAuth(req,res,next){ if(!current(req)) return res.status(401).json({error:"Connecte-toi pour continuer."}); next(); }
function requireAdmin(req,res,next){ const u=current(req); if(!u || u.role!=="admin") return res.status(403).json({error:"Accès administrateur refusé."}); next(); }
function canView(req,course){ const u=current(req); return !course.premium || hasPremium(u); }
app.get("/api/health",(req,res)=>res.json({ok:true}));
app.get("/api/me",(req,res)=>res.json({user:safeUser(current(req))}));
app.post("/api/register",authLimiter,async(req,res)=>{
 const email=String(req.body.email||"").trim().toLowerCase(), password=String(req.body.password||"");
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"Adresse e-mail invalide."});
 if(password.length<12) return res.status(400).json({error:"Choisis un mot de passe d'au moins 12 caractères."});
 try {
  const hash=await bcrypt.hash(password,12);
  const info=db.prepare("INSERT INTO users(email,password_hash) VALUES(?,?)").run(email,hash);
  req.session.regenerate(err => {
   if (err) return res.status(500).json({error:"Impossible de démarrer la session. Réessaie."});
   req.session.userId=info.lastInsertRowid;
   promoteConfiguredAdmin(email);
   req.session.save(saveErr => {
    if (saveErr) return res.status(500).json({error:"La session n'a pas pu être enregistrée. Réessaie."});
    res.status(201).json({user:safeUser(current(req))});
   });
  });
 } catch(e){ if(String(e.code).includes("CONSTRAINT")) return res.status(409).json({error:"Cette adresse e-mail possède déjà un compte."}); throw e; }
});
app.post("/api/login",authLimiter,async(req,res)=>{
 const email=String(req.body.email||"").trim().toLowerCase(), password=String(req.body.password||"");
 const u=db.prepare("SELECT * FROM users WHERE email=?").get(email);
 if(!u || !(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({error:"E-mail ou mot de passe incorrect."});
 promoteConfiguredAdmin(email);
 req.session.regenerate(err => {
  if (err) return res.status(500).json({error:"Impossible de démarrer la session. Réessaie."});
  req.session.userId=u.id;
  req.session.save(saveErr => {
   if (saveErr) return res.status(500).json({error:"La session n'a pas pu être enregistrée. Réessaie."});
   res.json({user:safeUser(current(req))});
  });
 });
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/courses",(req,res)=>{
 const u=current(req);
 const premiumAccess=hasPremium(u);
 const rows=db.prepare(`SELECT c.id,c.title,c.category,c.description,c.level,c.duration,c.premium,
 CASE WHEN c.premium=0 OR ?=1 THEN c.lesson_text ELSE '' END AS lesson_text,
 CASE WHEN c.premium=0 OR ?=1 THEN c.video_url ELSE '' END AS video_url,
 CASE WHEN c.premium=1 AND ?=0 THEN 1 ELSE 0 END AS locked,
 COALESCE(p.completed,0) AS completed
 FROM courses c LEFT JOIN progress p ON p.course_id=c.id AND p.user_id=? WHERE c.published=1 ORDER BY c.id`).all(premiumAccess?1:0,premiumAccess?1:0,premiumAccess?1:0,u?u.id:0);
 res.json({courses:rows});
});
app.get("/api/courses/:id",(req,res)=>{
 const c=db.prepare("SELECT * FROM courses WHERE id=? AND published=1").get(Number(req.params.id));
 if(!c) return res.sendStatus(404);
 if(!canView(req,c)) return res.status(403).json({error:"Ce cours est réservé aux membres Premium.",premiumRequired:true});
 const u=current(req), p=u&&db.prepare("SELECT completed FROM progress WHERE user_id=? AND course_id=?").get(u.id,c.id);
 res.json({course:{...c,completed:!!(p&&p.completed)}});
});
app.post("/api/courses/:id/complete",requireAuth,(req,res)=>{
 const id=Number(req.params.id), c=db.prepare("SELECT * FROM courses WHERE id=?").get(id);
 if(!c) return res.sendStatus(404);
 if(!canView(req,c)) return res.status(403).json({error:"Accès Premium requis."});
 db.prepare(`INSERT INTO progress(user_id,course_id,completed,updated_at) VALUES(?,?,1,CURRENT_TIMESTAMP)
 ON CONFLICT(user_id,course_id) DO UPDATE SET completed=1,updated_at=CURRENT_TIMESTAMP`).run(req.session.userId,id);
 res.json({ok:true});
});
app.post("/api/premium/redeem",requireAuth,authLimiter,(req,res)=>{
 const provided=String(req.body.code||"").trim().toUpperCase();
 const row=db.prepare("SELECT * FROM premium_codes WHERE code=? AND active=1").get(provided);
 if(row && row.uses < row.max_uses){
  const changed=db.prepare("UPDATE premium_codes SET uses=uses+1 WHERE id=? AND active=1 AND uses<max_uses").run(row.id);
  if(!changed.changes) return res.status(400).json({error:"Ce code a déjà atteint sa limite d'utilisation."});
  db.prepare("UPDATE users SET premium=1 WHERE id=?").run(req.session.userId);
  return res.json({ok:true,user:safeUser(current(req))});
 }
 // Compatibilité avec l'ancien code unique défini dans .env.
 const expected=String(process.env.PREMIUM_CODE||"").trim().toUpperCase();
 if(expected && expected!=="CHANGE-ME-TO-A-LONG-RANDOM-CODE" && provided===expected){db.prepare("UPDATE users SET premium=1 WHERE id=?").run(req.session.userId);return res.json({ok:true,user:safeUser(current(req))});}
 return res.status(400).json({error:"Code Premium invalide, désactivé ou déjà utilisé."});
});
app.post("/api/billing/checkout",requireAuth,async(req,res)=>{
 if(!stripe || !process.env.STRIPE_PRICE_ID) return res.status(503).json({error:"Les paiements ne sont pas configurés. Tu peux utiliser le code Premium si l'administrateur en a activé un."});
 const u=current(req);
 const checkout=await stripe.checkout.sessions.create({
  mode:"subscription", customer_email:u.email,
  line_items:[{price:process.env.STRIPE_PRICE_ID,quantity:1}],
  success_url:`${BASE_URL}/?payment=success`,cancel_url:`${BASE_URL}/?payment=cancelled`,
  metadata:{userId:String(u.id)},
  subscription_data:{metadata:{userId:String(u.id)}}
 });
 res.json({url:checkout.url});
});
app.get("/api/admin/courses",requireAuth,requireAdmin,(req,res)=>res.json({courses:db.prepare("SELECT * FROM courses ORDER BY id DESC").all()}));
app.post("/api/admin/courses",requireAuth,requireAdmin,(req,res)=>{
 const c=req.body;if(!String(c.title||"").trim()||!String(c.description||"").trim()) return res.status(400).json({error:"Titre et description obligatoires."});
 const info=db.prepare(`INSERT INTO courses(title,category,description,level,duration,premium,video_url,lesson_text,content_json,published) VALUES(?,?,?,?,?,?,?,?,?,?)`).run(String(c.title).slice(0,120),String(c.category||"Montage").slice(0,40),String(c.description).slice(0,500),String(c.level||"Débutant").slice(0,40),String(c.duration||"20 min").slice(0,30),c.premium?1:0,String(c.video_url||"").slice(0,500),String(c.lesson_text||"").slice(0,10000),JSON.stringify(c.content||{}),c.published===false?0:1);
 res.status(201).json({id:info.lastInsertRowid});
});
app.put("/api/admin/courses/:id",requireAuth,requireAdmin,(req,res)=>{
 const c=req.body;db.prepare(`UPDATE courses SET title=?,category=?,description=?,level=?,duration=?,premium=?,video_url=?,lesson_text=?,content_json=?,published=? WHERE id=?`)
 .run(String(c.title||"").slice(0,120),String(c.category||"Montage").slice(0,40),String(c.description||"").slice(0,500),String(c.level||"Débutant").slice(0,40),String(c.duration||"20 min").slice(0,30),c.premium?1:0,String(c.video_url||"").slice(0,500),String(c.lesson_text||"").slice(0,10000),JSON.stringify(c.content||{}),c.published?1:0,Number(req.params.id));res.json({ok:true});
});
app.post("/api/admin/courses/:id/publish",requireAuth,requireAdmin,(req,res)=>{const r=db.prepare("UPDATE courses SET published=1 WHERE id=?").run(Number(req.params.id));if(!r.changes)return res.sendStatus(404);res.json({ok:true});});
app.delete("/api/admin/courses/:id",requireAuth,requireAdmin,(req,res)=>{db.prepare("DELETE FROM courses WHERE id=?").run(Number(req.params.id));res.json({ok:true});});
app.get("/api/admin/premium-codes",requireAuth,requireAdmin,(req,res)=>res.json({codes:db.prepare("SELECT * FROM premium_codes ORDER BY id DESC").all()}));
app.post("/api/admin/premium-codes",requireAuth,requireAdmin,(req,res)=>{const crypto=require("crypto"),code=(String(req.body.code||"").trim().toUpperCase()||("VA-"+crypto.randomBytes(5).toString("hex").toUpperCase()));const max=Math.max(1,Math.min(10000,Number(req.body.max_uses)||1));try{const info=db.prepare("INSERT INTO premium_codes(code,label,max_uses) VALUES(?,?,?)").run(code,String(req.body.label||"").slice(0,100),max);res.status(201).json({id:info.lastInsertRowid,code});}catch(e){res.status(409).json({error:"Ce code existe déjà."});}});
app.delete("/api/admin/premium-codes/:id",requireAuth,requireAdmin,(req,res)=>{const r=db.prepare("DELETE FROM premium_codes WHERE id=?").run(Number(req.params.id));if(!r.changes)return res.sendStatus(404);res.json({ok:true});});
function makeCourseDraft(a){
 const topic=String(a.topic||"Montage vidéo").slice(0,120),level=String(a.level||"Débutant"),audience=String(a.audience||"Débutants"),goals=String(a.goals||"Comprendre et pratiquer").slice(0,500),premium=!!a.premium;
 const tasks=[
  {title:"Découvrir l'espace de travail",mission:`Repère les zones utiles pour ${topic.toLowerCase()}.`,explanation:`Avant de commencer, identifie les panneaux et les commandes qui te serviront. Objectif : ${goals}.`,tool:"interface",target:"workspace",action:"Clique sur le panneau aperçu pour le sélectionner.",hint:"Observe les zones nommées : médias, aperçu et timeline."},
  {title:"Préparer les éléments",mission:"Ajoute et organise les éléments de ton projet.",explanation:`Une bonne organisation facilite le travail. Pour le niveau ${level.toLowerCase()}, avance élément par élément.`,tool:"media",target:"media-bin",action:"Clique sur Importer un média dans l'atelier simulé.",hint:"Range les médias par type avant de les monter."},
  {title:"Construire la séquence",mission:"Place les éléments dans le bon ordre sur la timeline.",explanation:"La timeline représente le déroulement de ton projet. Chaque bloc correspond à un élément que tu peux déplacer et ajuster.",tool:"timeline",target:"timeline-track",action:"Clique sur Ajouter un clip pour placer un élément sur la piste.",hint:"Commence par le plan qui ouvre ta vidéo."},
  {title:"Améliorer le rendu",mission:"Ajoute une amélioration pertinente sans surcharger le résultat.",explanation:"Choisis une amélioration cohérente avec ton intention et ton public : "+audience+".",tool:"effects",target:"effects-panel",action:"Ouvre les outils d'amélioration puis applique un réglage de démonstration.",hint:"La lisibilité et la cohérence passent avant les effets."},
  {title:"Vérifier et exporter",mission:"Fais une vérification finale et valide ton projet.",explanation:"Regarde le résultat du début à la fin, vérifie les détails et prépare une exportation adaptée à ton objectif.",tool:"export",target:"export-panel",action:"Clique sur Préparer l'export dans l'atelier.",hint:"Vérifie le format et le son avant l'export."}
 ];
 return {title:`${topic} : atelier guidé`,category:String(a.category||"Montage"),description:`Un parcours progressif pour ${goals.toLowerCase()}. Public : ${audience}.`,level,duration:"35 min",premium,video_url:String(a.video_url||""),published:false,lesson_text:tasks.map((t,i)=>`${i+1}. ${t.title} — ${t.mission}`).join("\n"),content:{version:2,kind:"guided-workshop",intro:`Bienvenue dans cet atelier consacré à ${topic}. Tu vas apprendre en pratiquant, mission après mission.`,audience,goals,tools:["workspace","media","timeline","effects","export"],steps:tasks}};
}
app.post("/api/admin/derti/generate",requireAuth,requireAdmin,async(req,res)=>{
 const a=req.body||{};if(!String(a.topic||"").trim())return res.status(400).json({error:"Indique le sujet du cours."});
 let course=makeCourseDraft(a),generatedBy="Derti — générateur pédagogique";

 // Groq est appelé uniquement côté serveur : la clé API n'est jamais envoyée au navigateur.
 if(process.env.GROQ_API_KEY){
  try{
   const response=await fetch("https://api.groq.com/openai/v1/chat/completions",{
    method:"POST",
    headers:{Authorization:`Bearer ${process.env.GROQ_API_KEY}`,"Content-Type":"application/json"},
    body:JSON.stringify({
     model:process.env.GROQ_MODEL||"openai/gpt-oss-120b",
     temperature:0.5,
     response_format:{type:"json_object"},
     messages:[
      {role:"system",content:"Tu es Derti, concepteur pédagogique et architecte du simulateur de Video Academy. Réponds uniquement en JSON valide avec title,category,description,level,duration,lesson_text,content. content contient intro, tools et steps (5 à 10 étapes). tools est un tableau d'identifiants choisis uniquement parmi workspace, media, timeline, trim, split, text, audio, transition, effects, color, captions, script, storyboard, thumbnail, export. Chaque step contient title, mission, explanation, tool, target, action, hint. tool doit être l'un des identifiants autorisés et doit apparaître dans content.tools. Le simulateur construit dynamiquement ses panneaux et commandes à partir de content.tools et chaque mission doit demander une action qui peut être vérifiée par ce simulateur. Choisis uniquement les outils réellement utiles au sujet : ne mets pas systématiquement des outils de montage vidéo si le cours porte sur le script, YouTube ou la création de miniature. Adapte le simulateur au cours, au public et au niveau. Donne des consignes précises, une action unique et vérifiable par mission, des indices courts. Ne prétends pas contrôler un logiciel externe ni exporter un vrai fichier vidéo. Le cours reste un brouillon non publié."},
      {role:"user",content:JSON.stringify(a)}
     ]
    })
   });
   const result=await response.json();
   if(!response.ok) throw new Error(result.error?.message||"Groq a refusé la requête. Vérifie la clé et les limites de ton compte.");
   const raw=JSON.parse(result.choices?.[0]?.message?.content||"{}");
   const allowedTools = new Set(["workspace","media","timeline","trim","split","text","audio","transition","effects","color","captions","script","storyboard","thumbnail","export"]);
   if(!raw.content||!Array.isArray(raw.content.steps)||raw.content.steps.length<1) throw new Error("Derti n'a pas renvoyé un parcours de missions valide. Réessaie.");
   raw.content.steps = raw.content.steps.map(step=>({...step,tool:allowedTools.has(step.tool)?step.tool:"workspace"}));
   raw.content.tools = [...new Set([...(Array.isArray(raw.content.tools)?raw.content.tools:[]),...raw.content.steps.map(step=>step.tool)])].filter(t=>allowedTools.has(t));
   if(!raw.content.tools.length) raw.content.tools=["workspace"];
   course={...course,...raw,premium:!!a.premium,published:false,video_url:course.video_url,content:raw.content};
   generatedBy="Derti IA · Groq";
  }catch(e){
   console.error("Derti/Groq:",e.message);
   return res.status(502).json({error:`Derti n'a pas pu générer le cours avec Groq : ${e.message}`});
  }
 }

 const c=course.content||{};if(!Array.isArray(c.steps)||!c.steps.length)course.content=makeCourseDraft(a).content;
 const info=db.prepare(`INSERT INTO courses(title,category,description,level,duration,premium,video_url,lesson_text,content_json,published) VALUES(?,?,?,?,?,?,?,?,?,0)`).run(String(course.title).slice(0,120),String(course.category||"Montage").slice(0,40),String(course.description||"").slice(0,500),String(course.level||"Débutant").slice(0,40),String(course.duration||"35 min").slice(0,30),course.premium?1:0,String(course.video_url||"").slice(0,500),String(course.lesson_text||"").slice(0,10000),JSON.stringify(course.content));
 res.status(201).json({id:info.lastInsertRowid,course,generatedBy});
});
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:"Une erreur serveur est survenue."});});
app.listen(PORT,()=>console.log(`Video Academy prêt sur ${BASE_URL}`));
