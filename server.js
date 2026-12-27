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
 premium INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS courses (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL,
 description TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'Débutant',
 duration TEXT NOT NULL DEFAULT '20 min', premium INTEGER NOT NULL DEFAULT 0,
 video_url TEXT NOT NULL DEFAULT '', lesson_text TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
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
 if (event.type === "checkout.session.completed") {
   const s = event.data.object;
   const userId = Number(s.metadata && s.metadata.userId);
   if (userId && s.payment_status === "paid") {
     db.prepare("UPDATE users SET premium=1 WHERE id=?").run(userId);
     db.prepare("INSERT OR IGNORE INTO payments(user_id,stripe_session_id,status) VALUES(?,?,?)").run(userId,s.id,"paid");
   }
 }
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
const safeUser = u => u && ({ id:u.id,email:u.email,role:u.role,premium:!!u.premium });
function current(req){ return req.session.userId ? db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId) : null; }
function requireAuth(req,res,next){ if(!current(req)) return res.status(401).json({error:"Connecte-toi pour continuer."}); next(); }
function requireAdmin(req,res,next){ const u=current(req); if(!u || u.role!=="admin") return res.status(403).json({error:"Accès administrateur refusé."}); next(); }
function canView(req,course){ const u=current(req); return !course.premium || (u && u.premium); }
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
 const rows=db.prepare(`SELECT c.id,c.title,c.category,c.description,c.level,c.duration,c.premium,
 CASE WHEN c.premium=0 OR ?=1 THEN c.lesson_text ELSE '' END AS lesson_text,
 CASE WHEN c.premium=0 OR ?=1 THEN c.video_url ELSE '' END AS video_url,
 COALESCE(p.completed,0) AS completed
 FROM courses c LEFT JOIN progress p ON p.course_id=c.id AND p.user_id=? ORDER BY c.id`).all(u&&u.premium?1:0,u&&u.premium?1:0,u?u.id:0);
 res.json({courses:rows});
});
app.get("/api/courses/:id",(req,res)=>{
 const c=db.prepare("SELECT * FROM courses WHERE id=?").get(Number(req.params.id));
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
 const provided=String(req.body.code||""), expected=String(process.env.PREMIUM_CODE||"");
 if(!expected || expected==="CHANGE-ME-TO-A-LONG-RANDOM-CODE") return res.status(503).json({error:"Le code Premium n'est pas encore configuré par l'administrateur."});
 const a=Buffer.from(provided), b=Buffer.from(expected);
 if(a.length!==b.length || !require("crypto").timingSafeEqual(a,b)) return res.status(400).json({error:"Code Premium invalide."});
 db.prepare("UPDATE users SET premium=1 WHERE id=?").run(req.session.userId);
 res.json({ok:true,user:safeUser(current(req))});
});
app.post("/api/billing/checkout",requireAuth,async(req,res)=>{
 if(!stripe || !process.env.STRIPE_PRICE_ID) return res.status(503).json({error:"Les paiements ne sont pas configurés. Tu peux utiliser le code Premium si l'administrateur en a activé un."});
 const u=current(req);
 const checkout=await stripe.checkout.sessions.create({
  mode:"subscription", customer_email:u.email,
  line_items:[{price:process.env.STRIPE_PRICE_ID,quantity:1}],
  success_url:`${BASE_URL}/?payment=success`,cancel_url:`${BASE_URL}/?payment=cancelled`,
  metadata:{userId:String(u.id)}
 });
 res.json({url:checkout.url});
});
app.get("/api/admin/courses",requireAuth,requireAdmin,(req,res)=>res.json({courses:db.prepare("SELECT * FROM courses ORDER BY id DESC").all()}));
app.post("/api/admin/courses",requireAuth,requireAdmin,(req,res)=>{
 const c=req.body;
 if(!String(c.title||"").trim()||!String(c.description||"").trim()) return res.status(400).json({error:"Titre et description obligatoires."});
 const info=db.prepare(`INSERT INTO courses(title,category,description,level,duration,premium,video_url,lesson_text)
 VALUES(?,?,?,?,?,?,?,?)`).run(String(c.title).slice(0,120),String(c.category||"Montage").slice(0,40),String(c.description).slice(0,500),String(c.level||"Débutant").slice(0,40),String(c.duration||"20 min").slice(0,30),c.premium?1:0,String(c.video_url||"").slice(0,500),String(c.lesson_text||"").slice(0,10000));
 res.status(201).json({id:info.lastInsertRowid});
});
app.put("/api/admin/courses/:id",requireAuth,requireAdmin,(req,res)=>{
 const c=req.body;
 db.prepare(`UPDATE courses SET title=?,category=?,description=?,level=?,duration=?,premium=?,video_url=?,lesson_text=? WHERE id=?`)
 .run(String(c.title||"").slice(0,120),String(c.category||"Montage").slice(0,40),String(c.description||"").slice(0,500),String(c.level||"Débutant").slice(0,40),String(c.duration||"20 min").slice(0,30),c.premium?1:0,String(c.video_url||"").slice(0,500),String(c.lesson_text||"").slice(0,10000),Number(req.params.id));
 res.json({ok:true});
});
app.delete("/api/admin/courses/:id",requireAuth,requireAdmin,(req,res)=>{
 db.prepare("DELETE FROM courses WHERE id=?").run(Number(req.params.id)); res.json({ok:true});
});
app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:"Une erreur serveur est survenue."});});
app.listen(PORT,()=>console.log(`Video Academy prêt sur ${BASE_URL}`));
