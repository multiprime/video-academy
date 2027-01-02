require("dotenv").config();
const express=require("express");
const session=require("express-session");
const PgSession=require("connect-pg-simple")(session);
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const helmet=require("helmet");
const rateLimit=require("express-rate-limit");
const Stripe=require("stripe");
const path=require("path");

if(!process.env.DATABASE_URL) throw new Error("DATABASE_URL est obligatoire (connexion PostgreSQL Supabase).");
const pool=new Pool({
 connectionString:process.env.DATABASE_URL,
 ssl:process.env.DATABASE_SSL==="false"?false:{rejectUnauthorized:false},
 max:10,
 idleTimeoutMillis:30000,
 connectionTimeoutMillis:10000
});
const app=express(), PORT=Number(process.env.PORT||3000);
app.set("trust proxy",1);
const BASE_URL=(process.env.BASE_URL||`http://localhost:${PORT}`).replace(/\/$/,"");
async function query(sql,values=[]){
 let i=0; const text=sql.replace(/\?/g,()=>`$${++i}`);
 return pool.query(text,values);
}
const one=async(sql,v=[])=>{const r=await query(sql,v);return r.rows[0]||null;};
const many=async(sql,v=[])=>{const r=await query(sql,v);return r.rows;};
const run=async(sql,v=[])=>{const r=await query(sql,v);return {changes:r.rowCount,rows:r.rows};};
async function initDb(){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS users(
 id BIGSERIAL PRIMARY KEY,email TEXT UNIQUE NOT NULL,password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'student',premium INTEGER NOT NULL DEFAULT 0,
 subscription_id TEXT NOT NULL DEFAULT '',subscription_status TEXT NOT NULL DEFAULT 'inactive',
 subscription_period_end BIGINT NOT NULL DEFAULT 0,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS courses(
 id BIGSERIAL PRIMARY KEY,title TEXT NOT NULL,category TEXT NOT NULL,description TEXT NOT NULL,
 level TEXT NOT NULL DEFAULT 'Débutant',duration TEXT NOT NULL DEFAULT '20 min',
 premium INTEGER NOT NULL DEFAULT 0,video_url TEXT NOT NULL DEFAULT '',lesson_text TEXT NOT NULL DEFAULT '',
 content_json TEXT NOT NULL DEFAULT '',published INTEGER NOT NULL DEFAULT 1,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS premium_codes(
 id BIGSERIAL PRIMARY KEY,code TEXT UNIQUE NOT NULL,label TEXT NOT NULL DEFAULT '',
 max_uses INTEGER NOT NULL DEFAULT 1,uses INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS progress(
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 course_id BIGINT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
 completed INTEGER NOT NULL DEFAULT 0,updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(user_id,course_id));
 CREATE TABLE IF NOT EXISTS payments(
 id BIGSERIAL PRIMARY KEY,user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 stripe_session_id TEXT UNIQUE,status TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 `);
 const count=Number((await one("SELECT COUNT(*) AS n FROM courses")).n);
 if(!count){
  const courses=[
  ["Les bases du montage vidéo","Montage","Découvre les plans, la timeline, les coupes et l'organisation d'un premier projet.","Débutant","20 min",0,"1. Découvrir l'interface de ton logiciel.\n2. Importer et organiser tes fichiers.\n3. Couper et assembler des séquences.\n4. Ajouter un titre et exporter ton projet.\n\nDéfi : imagine un petit film de 20 secondes avec 3 plans."],
  ["Préparer sa première vidéo YouTube","YouTube","Trouve une idée, prépare un mini-script et construis une vidéo claire.","Débutant","15 min",0,"1. Choisir un sujet qui te plaît.\n2. Écrire une introduction et trois idées principales.\n3. Préparer les plans à filmer.\n4. Vérifier ton montage avant publication."],
  ["Créer une vidéo verticale","TikTok","Comprends le format vertical, le rythme et les sous-titres lisibles.","Débutant","18 min",0,"1. Comprendre le format vertical 9:16.\n2. Construire une accroche claire.\n3. Ajouter des sous-titres lisibles.\n4. Vérifier le rythme et le cadrage."],
  ["Transitions et effets créatifs","Effets spéciaux","Découvre les transitions, les incrustations et les effets visuels.","Intermédiaire","30 min",1,"1. Choisir une transition adaptée.\n2. Créer un raccord fluide.\n3. Utiliser des effets sans surcharger l'image.\n4. Construire une séquence créative."],
  ["Maîtriser le son et la musique","Montage","Équilibre voix, musique et bruitages pour un rendu propre.","Intermédiaire","25 min",1,"1. Nettoyer et équilibrer une voix.\n2. Choisir une musique autorisée.\n3. Régler les niveaux sonores.\n4. Ajouter des bruitages avec mesure."],
  ["Construire une chaîne cohérente","YouTube","Travaille ton identité visuelle, tes miniatures et tes idées de vidéos.","Intermédiaire","35 min",1,"1. Définir un thème éditorial.\n2. Créer une identité visuelle.\n3. Concevoir une miniature claire.\n4. Planifier des idées de vidéos."]
  ];
  for(const c of courses) await query("INSERT INTO courses(title,category,description,level,duration,premium,lesson_text) VALUES(?,?,?,?,?,?,?)",c);
 }
 const admin=String(process.env.ADMIN_EMAIL||"paulgatefait37@gmail.com").trim().toLowerCase();
 if(process.env.ADMIN_PASSWORD){
  const exists=await one("SELECT id FROM users WHERE email=?",[admin]);
  if(!exists) await query("INSERT INTO users(email,password_hash,role,premium) VALUES(?,?,'admin',1)",[admin,await bcrypt.hash(process.env.ADMIN_PASSWORD,12)]);
 }
 await query("UPDATE users SET role='admin',premium=1 WHERE email=?",[admin]);
}
const ADMIN_EMAIL=String(process.env.ADMIN_EMAIL||"paulgatefait37@gmail.com").trim().toLowerCase();
const stripe=process.env.STRIPE_SECRET_KEY?new Stripe(process.env.STRIPE_SECRET_KEY):null;
app.disable("x-powered-by");
app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'","data:","https:"],frameSrc:["'self'","https://www.youtube-nocookie.com","https://player.vimeo.com"],connectSrc:["'self'"],objectSrc:["'none'"],upgradeInsecureRequests:null}}}));
app.use("/api/billing/webhook",express.raw({type:"application/json"}));
app.post("/api/billing/webhook",async(req,res)=>{
 if(!stripe||!process.env.STRIPE_WEBHOOK_SECRET)return res.sendStatus(503);
 let event;try{event=stripe.webhooks.constructEvent(req.body,req.headers["stripe-signature"],process.env.STRIPE_WEBHOOK_SECRET)}catch(e){return res.status(400).send(`Webhook invalide: ${e.message}`)}
 try{
  if(event.type==="checkout.session.completed"){const c=event.data.object,uid=Number(c.metadata?.userId);if(uid&&c.subscription){const sid=typeof c.subscription==="string"?c.subscription:c.subscription.id;await query("UPDATE users SET subscription_id=?,subscription_status='active' WHERE id=?",[sid,uid]);}}
  if(["customer.subscription.created","customer.subscription.updated","customer.subscription.deleted"].includes(event.type)){
   const sub=event.data.object,uid=Number(sub.metadata?.userId),status=event.type==="customer.subscription.deleted"?"canceled":String(sub.status||"inactive"),end=Number(sub.current_period_end||0);
   if(uid)await query("UPDATE users SET subscription_id=?,subscription_status=?,subscription_period_end=? WHERE id=?",[sub.id,status,end,uid]);
   else await query("UPDATE users SET subscription_status=?,subscription_period_end=? WHERE subscription_id=?",[status,end,sub.id]);
  }
 }catch(e){console.error("Stripe webhook:",e);return res.status(500).json({error:"Webhook non traité."})}
 res.json({received:true});
});
app.use(express.json({limit:"30kb"}));
app.use(session({store:new PgSession({pool,tableName:"user_sessions",createTableIfMissing:true}),secret:process.env.SESSION_SECRET||"development-only-change-this-secret",resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:7*24*60*60*1000}}));
app.use(express.static(path.join(__dirname,"public")));
const authLimiter=rateLimit({windowMs:15*60*1000,limit:12,standardHeaders:true,legacyHeaders:false});
const subscriptionActive=u=>!!u&&["active","trialing"].includes(String(u.subscription_status||""));
const hasPremium=u=>!!u&&(!!u.premium||subscriptionActive(u));
const safeUser=u=>u&&({id:u.id,email:u.email,role:u.role,premium:hasPremium(u),subscriptionStatus:u.subscription_status||"inactive",subscriptionPeriodEnd:u.subscription_period_end||0});
const current=async req=>req.session.userId?one("SELECT * FROM users WHERE id=?",[req.session.userId]):null;
const requireAuth=async(req,res,next)=>{try{req.user=await current(req);if(!req.user)return res.status(401).json({error:"Connecte-toi pour continuer."});next()}catch(e){next(e)}};
const requireAdmin=async(req,res,next)=>{try{req.user=await current(req);if(!req.user||req.user.role!=="admin")return res.status(403).json({error:"Accès administrateur refusé."});next()}catch(e){next(e)}};
const canView=(u,c)=>!c.premium||hasPremium(u);
app.get("/api/health",async(req,res)=>{try{await pool.query("SELECT 1");res.json({ok:true,database:"connected"})}catch(e){res.status(503).json({ok:false,database:"unavailable"})}});
app.get("/api/me",async(req,res)=>res.json({user:safeUser(await current(req))}));
app.post("/api/register",authLimiter,async(req,res,next)=>{
 try{const email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return res.status(400).json({error:"Adresse e-mail invalide."});if(password.length<12)return res.status(400).json({error:"Choisis un mot de passe d'au moins 12 caractères."});
 const hash=await bcrypt.hash(password,12),u=await one("INSERT INTO users(email,password_hash) VALUES(?,?) RETURNING *",[email,hash]);if(email===ADMIN_EMAIL)await query("UPDATE users SET role='admin',premium=1 WHERE id=?",[u.id]);
 req.session.regenerate(err=>{if(err)return next(err);req.session.userId=u.id;req.session.save(async e=>{if(e)return next(e);res.status(201).json({user:safeUser(await current(req))})})});
 }catch(e){if(e.code==="23505")return res.status(409).json({error:"Cette adresse e-mail possède déjà un compte."});next(e)}
});
app.post("/api/login",authLimiter,async(req,res,next)=>{
 try{const email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||""),u=await one("SELECT * FROM users WHERE email=?",[email]);if(!u||!(await bcrypt.compare(password,u.password_hash)))return res.status(401).json({error:"E-mail ou mot de passe incorrect."});
 if(email===ADMIN_EMAIL)await query("UPDATE users SET role='admin',premium=1 WHERE id=?",[u.id]);
 req.session.regenerate(err=>{if(err)return next(err);req.session.userId=u.id;req.session.save(async e=>{if(e)return next(e);res.json({user:safeUser(await current(req))})})});
 }catch(e){next(e)}
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/courses",async(req,res,next)=>{try{const u=await current(req),premium=hasPremium(u);const rows=await many(`SELECT c.id,c.title,c.category,c.description,c.level,c.duration,c.premium,
 CASE WHEN c.premium=0 OR ?=1 THEN c.lesson_text ELSE '' END AS lesson_text,
 CASE WHEN c.premium=0 OR ?=1 THEN c.video_url ELSE '' END AS video_url,
 CASE WHEN c.premium=1 AND ?=0 THEN 1 ELSE 0 END AS locked,COALESCE(p.completed,0) AS completed
 FROM courses c LEFT JOIN progress p ON p.course_id=c.id AND p.user_id=? WHERE c.published=1 ORDER BY c.id`,[premium?1:0,premium?1:0,premium?1:0,u?u.id:0]);res.json({courses:rows})}catch(e){next(e)}});
app.get("/api/courses/:id",async(req,res,next)=>{try{const c=await one("SELECT * FROM courses WHERE id=? AND published=1",[Number(req.params.id)]);if(!c)return res.sendStatus(404);const u=await current(req);if(!canView(u,c))return res.status(403).json({error:"Ce cours est réservé aux membres Premium.",premiumRequired:true});const p=u?await one("SELECT completed FROM progress WHERE user_id=? AND course_id=?",[u.id,c.id]):null;res.json({course:{...c,completed:!!p?.completed}})}catch(e){next(e)}});
app.post("/api/courses/:id/complete",requireAuth,async(req,res,next)=>{try{const id=Number(req.params.id),c=await one("SELECT * FROM courses WHERE id=?",[id]);if(!c)return res.sendStatus(404);if(!canView(req.user,c))return res.status(403).json({error:"Accès Premium requis."});await query("INSERT INTO progress(user_id,course_id,completed,updated_at) VALUES(?,?,1,NOW()) ON CONFLICT(user_id,course_id) DO UPDATE SET completed=1,updated_at=NOW()",[req.user.id,id]);res.json({ok:true})}catch(e){next(e)}});
app.post("/api/premium/redeem",requireAuth,authLimiter,async(req,res,next)=>{try{const provided=String(req.body.code||"").trim().toUpperCase(),row=await one("UPDATE premium_codes SET uses=uses+1 WHERE code=? AND active=1 AND uses<max_uses RETURNING *",[provided]);if(row){await query("UPDATE users SET premium=1 WHERE id=?",[req.user.id]);return res.json({ok:true,user:safeUser(await current(req))})}const expected=String(process.env.PREMIUM_CODE||"").trim().toUpperCase();if(expected&&expected!=="CHANGE-ME-TO-A-LONG-RANDOM-CODE"&&provided===expected){await query("UPDATE users SET premium=1 WHERE id=?",[req.user.id]);return res.json({ok:true,user:safeUser(await current(req))})}res.status(400).json({error:"Code Premium invalide, désactivé ou déjà utilisé."})}catch(e){next(e)}});
app.post("/api/billing/checkout",requireAuth,async(req,res,next)=>{try{if(!stripe||!process.env.STRIPE_PRICE_ID)return res.status(503).json({error:"Les paiements ne sont pas configurés."});const u=req.user,c=await stripe.checkout.sessions.create({mode:"subscription",customer_email:u.email,line_items:[{price:process.env.STRIPE_PRICE_ID,quantity:1}],success_url:`${BASE_URL}/?payment=success`,cancel_url:`${BASE_URL}/?payment=cancelled`,metadata:{userId:String(u.id)},subscription_data:{metadata:{userId:String(u.id)}}});res.json({url:c.url})}catch(e){next(e)}});
app.get("/api/admin/courses",requireAuth,requireAdmin,async(req,res,next)=>{try{res.json({courses:await many("SELECT * FROM courses ORDER BY id DESC")})}catch(e){next(e)}});
app.post("/api/admin/courses",requireAuth,requireAdmin,async(req,res,next)=>{try{const c=req.body;if(!String(c.title||"").trim()||!String(c.description||"").trim())return res.status(400).json({error:"Titre et description obligatoires."});const r=await one("INSERT INTO courses(title,category,description,level,duration,premium,video_url,lesson_text,content_json,published) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id",[String(c.title).slice(0,120),String(c.category||"Montage").slice(0,40),String(c.description).slice(0,500),String(c.level||"Débutant").slice(0,40),String(c.duration||"20 min").slice(0,30),c.premium?1:0,String(c.video_url||"").slice(0,500),String(c.lesson_text||"").slice(0,10000),JSON.stringify(c.content||{}),c.published===false?0:1]);res.status(201).json({id:r.id})}catch(e){next(e)}});
app.put("/api/admin/courses/:id",requireAuth,requireAdmin,async(req,res,next)=>{try{const c=req.body;const r=await run("UPDATE courses SET title=?,category=?,description=?,level=?,duration=?,premium=?,video_url=?,lesson_text=?,content_json=?,published=? WHERE id=?",[String(c.title||"").slice(0,120),String(c.category||"Montage").slice(0,40),String(c.description||"").slice(0,500),String(c.level||"Débutant").slice(0,40),String(c.duration||"20 min").slice(0,30),c.premium?1:0,String(c.video_url||"").slice(0,500),String(c.lesson_text||"").slice(0,10000),JSON.stringify(c.content||{}),c.published?1:0,Number(req.params.id)]);if(!r.changes)return res.sendStatus(404);res.json({ok:true})}catch(e){next(e)}});
app.post("/api/admin/courses/:id/publish",requireAuth,requireAdmin,async(req,res,next)=>{try{const r=await run("UPDATE courses SET published=1 WHERE id=?",[Number(req.params.id)]);if(!r.changes)return res.sendStatus(404);res.json({ok:true})}catch(e){next(e)}});
app.delete("/api/admin/courses/:id",requireAuth,requireAdmin,async(req,res,next)=>{try{await query("DELETE FROM courses WHERE id=?",[Number(req.params.id)]);res.json({ok:true})}catch(e){next(e)}});
app.get("/api/admin/premium-codes",requireAuth,requireAdmin,async(req,res,next)=>{try{res.json({codes:await many("SELECT * FROM premium_codes ORDER BY id DESC")})}catch(e){next(e)}});
app.post("/api/admin/premium-codes",requireAuth,requireAdmin,async(req,res,next)=>{try{const crypto=require("crypto"),code=(String(req.body.code||"").trim().toUpperCase()||("VA-"+crypto.randomBytes(5).toString("hex").toUpperCase())),max=Math.max(1,Math.min(10000,Number(req.body.max_uses)||1));const r=await one("INSERT INTO premium_codes(code,label,max_uses) VALUES(?,?,?) RETURNING id",[code,String(req.body.label||"").slice(0,100),max]);res.status(201).json({id:r.id,code})}catch(e){if(e.code==="23505")return res.status(409).json({error:"Ce code existe déjà."});next(e)}});
app.delete("/api/admin/premium-codes/:id",requireAuth,requireAdmin,async(req,res,next)=>{try{const r=await run("DELETE FROM premium_codes WHERE id=?",[Number(req.params.id)]);if(!r.changes)return res.sendStatus(404);res.json({ok:true})}catch(e){next(e)}});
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
    signal:AbortSignal.timeout(25000),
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
   // Groq peut être temporairement indisponible ou limité : garder Derti utilisable.
   console.error("Derti/Groq indisponible, utilisation du générateur de secours:",e.message);
   course=makeCourseDraft(a);
   generatedBy="Derti — mode de secours (Groq indisponible)";
  }
 }

 const c=course.content||{};if(!Array.isArray(c.steps)||!c.steps.length)course.content=makeCourseDraft(a).content;
 const info=await one(`INSERT INTO courses(title,category,description,level,duration,premium,video_url,lesson_text,content_json,published) VALUES(?,?,?,?,?,?,?,?,?,0) RETURNING id`,[String(course.title).slice(0,120),String(course.category||"Montage").slice(0,40),String(course.description||"").slice(0,500),String(course.level||"Débutant").slice(0,40),String(course.duration||"35 min").slice(0,30),course.premium?1:0,String(course.video_url||"").slice(0,500),String(course.lesson_text||"").slice(0,10000),JSON.stringify(course.content)]);
 res.status(201).json({id:info.id,course,generatedBy});
});

app.use((err,req,res,next)=>{console.error(err);res.status(500).json({error:"Une erreur serveur est survenue."})});
initDb().then(()=>app.listen(PORT,()=>console.log(`Video Academy prêt sur ${BASE_URL} — Supabase PostgreSQL connecté`))).catch(e=>{console.error("Échec initialisation Supabase:",e);process.exit(1)});
