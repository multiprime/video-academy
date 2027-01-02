const $=s=>document.querySelector(s);let me=null,courses=[],activeFilter="Tous",workshop=null,stepIndex=0,workspaceState={};
async function api(url,opts={}){const r=await fetch(url,{credentials:"same-origin",headers:{"Content-Type":"application/json",...(opts.headers||{})},...opts});const data=await r.json().catch(()=>({}));if(!r.ok)throw new Error(data.error||"Une erreur est survenue.");return data}
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),3200)}
function openModal(html,wide=false){$("#modalContent").innerHTML=html;$("#modal .dialog").classList.toggle("wide-dialog",wide);$("#modal").classList.toggle("workshop-modal",wide);document.body.classList.toggle("no-page-scroll",wide);$("#modal").classList.remove("hidden")}
function closeModal(){$("#modal").classList.add("hidden");$("#modal").classList.remove("workshop-modal");$("#modal .dialog").classList.remove("wide-dialog");document.body.classList.remove("no-page-scroll")}
$("#closeModal").onclick=closeModal;$("#modal").addEventListener("click",e=>{if(e.target.id==="modal")closeModal()});
function updateHeader(){const logged=!!me;$("#authBtn").classList.toggle("hidden",logged);$("#logoutBtn").classList.toggle("hidden",!logged);$("#who").textContent=logged?`${me.email}${me.premium?" ★":""}`:"";$("#dashboard").classList.toggle("hidden",!logged);$("#adminArea").classList.toggle("hidden",!me||me.role!=="admin")}
async function load(){const [u,c]=await Promise.all([api("/api/me"),api("/api/courses")]);me=u.user;courses=c.courses;updateHeader();renderCourses();if(me)renderProgress();if(me&&me.role==="admin"){await renderAdmin();await renderCodes()}}
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function renderCourses(){const grid=$("#courseGrid"),visible=courses.filter(c=>activeFilter==="Tous"||c.category.toLowerCase().includes(activeFilter.toLowerCase()));grid.innerHTML=visible.map((c,i)=>`<article class="course"><div class="cover c${i%6}"><span class="tag">${c.premium?"★ PREMIUM":"GRATUIT"}</span><span>🎬</span></div><div class="body"><div class="meta"><span>${esc(c.category)}</span><span>⏱ ${esc(c.duration)}</span></div><h3>${esc(c.title)}</h3><p>${esc(c.description)}</p><div class="meta"><span>${esc(c.level)}</span><span>${c.completed?"✓ Terminé":""}</span></div><button data-open="${c.id}">${c.locked?"🔒 Réservé Premium":"Commencer l'atelier →"}</button></div></article>`).join("")}
$("#courseGrid").onclick=e=>{const b=e.target.closest("[data-open]");if(b){e.preventDefault();openCourse(Number(b.dataset.open))}};
async function openCourse(id){
 const listed=courses.find(x=>Number(x.id)===Number(id));
 if(listed?.premium && !me){
  openModal(`<h2>🔒 Connexion nécessaire</h2><p>Tu dois créer un compte ou te connecter avant de pouvoir accéder à un cours Premium.</p><button class="btn" id="loginForPremium">Se connecter / Créer un compte</button>`);
  $("#loginForPremium").onclick=()=>{closeModal();authModal("login")};
  return;
 }
 if(listed?.premium && !me?.premium){
  openModal(`<h2>🔒 Cours Premium</h2><p>Ce cours est réservé aux membres Premium. Connecte-toi avec un compte Premium ou active ton accès avec un code.</p><button class="btn" id="redeemForPremium">Entrer un code Premium</button>`);
  $("#redeemForPremium").onclick=()=>{closeModal();redeem()};
  return;
 }
 try{
  const {course:c}=await api(`/api/courses/${id}`);
  let content={};try{content=JSON.parse(c.content_json||"{}")}catch{}
  if(!Array.isArray(content.steps)||!content.steps.length){
   const lines=(c.lesson_text||"Découvrir le sujet").split("\n").filter(Boolean);
   const toolCycle=["workspace","media","timeline","text","export"];
   content={intro:"Bienvenue dans cet atelier. Réalise les missions dans l'ordre.",tools:toolCycle,steps:lines.map((x,i)=>({title:`Mission ${i+1}`,mission:x,explanation:x,tool:toolCycle[i%toolCycle.length],target:"sim-workspace",action:`Utilise l'outil ${toolCycle[i%toolCycle.length]} dans le simulateur.`,hint:"Observe le résultat dans l'espace de travail."}))};
  }
  workshop={id,c,content};stepIndex=0;workspaceState={};renderWorkshop();
 }catch(e){
  if(e.message.includes("Premium")||e.message.includes("Premium requis")){
   openModal(`<h2>🔒 Cours Premium</h2><p>Ce cours est réservé aux membres Premium. Active ton accès avec un abonnement en cours ou un code valide.</p><button class="btn" id="goRedeem">Entrer un code Premium</button>`);
   $("#goRedeem").onclick=()=>{closeModal();redeem()};
  }else toast(e.message);
 }
}
const SIM_TOOLS={
 workspace:{label:"Espace",icon:"▦",done:"Espace de travail repéré",detail:"Les zones principales sont maintenant sélectionnées."},
 media:{label:"Médias",icon:"＋",done:"Média ajouté",detail:"Un média de démonstration a été ajouté à la bibliothèque."},
 timeline:{label:"Timeline",icon:"▤",done:"Clip placé",detail:"Un clip de démonstration apparaît sur la timeline."},
 trim:{label:"Rogner",icon:"✂",done:"Clip ajusté",detail:"La durée du clip a été ajustée dans la simulation."},
 split:{label:"Scinder",icon:"⫶",done:"Clip scindé",detail:"Le clip est maintenant séparé en deux segments."},
 text:{label:"Texte",icon:"T",done:"Texte ajouté",detail:"Un titre de démonstration apparaît dans l'aperçu."},
 audio:{label:"Audio",icon:"♫",done:"Piste audio ajoutée",detail:"Une piste audio de démonstration est ajoutée."},
 transition:{label:"Transition",icon:"◇",done:"Transition appliquée",detail:"Une transition est ajoutée entre les segments."},
 effects:{label:"Effets",icon:"✧",done:"Effet appliqué",detail:"Un effet de démonstration est appliqué."},
 color:{label:"Couleur",icon:"◐",done:"Couleur ajustée",detail:"Un réglage colorimétrique est appliqué."},
 captions:{label:"Sous-titres",icon:"CC",done:"Sous-titres ajoutés",detail:"Une ligne de sous-titres est ajoutée à l'aperçu."},
 script:{label:"Script",icon:"≡",done:"Script préparé",detail:"Un plan de script est créé dans l'espace de travail."},
 storyboard:{label:"Storyboard",icon:"▧",done:"Storyboard créé",detail:"Trois vignettes de storyboard sont préparées."},
 thumbnail:{label:"Miniature",icon:"▣",done:"Miniature préparée",detail:"Une maquette de miniature est ajoutée."},
 export:{label:"Export",icon:"↗",done:"Export configuré",detail:"Les paramètres d'export sont prêts (simulation pédagogique)."}
};
function renderWorkshop(){
 const {c,content}=workshop,steps=content.steps,st=steps[stepIndex],pct=Math.round(((stepIndex+(workspaceState[st.tool]?1:0))/steps.length)*100);
 const tools=[...new Set([...(Array.isArray(content.tools)?content.tools:[]),...steps.map(x=>x.tool).filter(Boolean)])].filter(t=>SIM_TOOLS[t]);
 const required=SIM_TOOLS[st.tool]?st.tool:"workspace";
 const done=!!workspaceState[required];
 const video=embedUrl(c.video_url);
 const toolButtons=tools.map(t=>`<button class="sim-tool ${t===required?"is-required":""} ${workspaceState[t]?"is-done":""}" data-tool="${t}" title="${esc(SIM_TOOLS[t].detail)}"><span>${SIM_TOOLS[t].icon}</span>${SIM_TOOLS[t].label}${workspaceState[t]?" ✓":""}</button>`).join("");
 const activity=tools.filter(t=>workspaceState[t]).map(t=>`<div class="sim-activity"><span>✓</span><span>${esc(SIM_TOOLS[t].done)}</span></div>`).join("");
 const currentInfo=SIM_TOOLS[required];
 openModal(`<div class="sim-app">
  <header class="sim-topbar"><div class="sim-brand"><span class="sim-brand-mark">VA</span><div><b>VIDEO ACADEMY</b><small>Atelier interactif</small></div></div><div class="sim-course-name"><span>${esc(c.category)}</span><b>${esc(c.title)}</b></div><div class="sim-top-actions"><span class="sim-progress-label">Mission ${stepIndex+1} / ${steps.length}</span><button class="sim-close" id="exitWorkshop">Quitter l'atelier</button></div></header>
  <div class="sim-progress"><span style="width:${pct}%"></span></div>
  <div class="sim-layout">
   <aside class="sim-sidebar"><div class="sim-side-heading"><span>PARCOURS</span><b>${Math.round((stepIndex/steps.length)*100)}%</b></div><div class="sim-missions">${steps.map((x,i)=>`<button class="sim-mission ${i===stepIndex?"current":""} ${i<stepIndex?"complete":""}" data-step="${i}" ${i>stepIndex?"disabled":""}><span class="sim-mission-number">${i<stepIndex?"✓":i+1}</span><span><b>${esc(x.title)}</b><small>${i<stepIndex?"Terminée":i===stepIndex?"En cours":"À venir"}</small></span></button>`).join("")}</div><div class="sim-side-help"><b>Objectif du cours</b><p>${esc(content.goals||c.description)}</p></div></aside>
   <main class="sim-main"><section class="sim-lesson"><div><span class="sim-eyebrow">MISSION ${stepIndex+1}</span><h1>${esc(st.title||"Nouvelle mission")}</h1><p class="sim-mission-text">${esc(st.mission||"Réalise l'action demandée dans l'espace de pratique.")}</p><p class="sim-explanation">${esc(st.explanation||"Suis les consignes et observe le résultat.")}</p></div><div class="sim-hint"><span>INDICE</span><p>${esc(st.hint||"Prends le temps de vérifier ton résultat.")}</p></div></section>
    <section class="sim-workspace" id="sim-workspace"><div class="sim-workspace-head"><div><b>Espace de pratique</b><small>Les outils sont adaptés à ce cours par Derti</small></div><span class="sim-live"><i></i> SIMULATEUR</span></div><div class="sim-toolbar">${toolButtons}</div>
     <div class="sim-canvas-area"><div class="sim-preview"><div class="sim-preview-top"><span>APERÇU DU PROJET</span><span>16:9 · Démonstration</span></div><div class="sim-preview-screen"><div class="sim-preview-content"><span class="sim-preview-icon">${workspaceState.text?"T":workspaceState.thumbnail?"▣":"▶"}</span><b>${workspaceState.text?"Mon premier montage":workspaceState.script?"Plan de vidéo":workspaceState.thumbnail?"Ma miniature":"Ton espace de création"}</b><small>${workspaceState.captions?"Sous-titres de démonstration":workspaceState.effects?"Effet appliqué":workspaceState.color?"Couleurs ajustées":"Réalise les missions pour construire ton projet"}</small></div></div><div class="sim-preview-foot"><span>00:00:00</span><span>${Object.keys(workspaceState).length} action(s) effectuée(s)</span></div></div>
      <aside class="sim-inspector"><div class="sim-inspector-title">ÉTAT DU PROJET</div><div class="sim-status-card"><span class="sim-status-icon">${done?"✓":"◎"}</span><div><b>${done?"Mission prête à valider":`Outil : ${currentInfo.label}`}</b><small>${done?currentInfo.done:"Sélectionne l'outil demandé pour réaliser cette mission."}</small></div></div><div class="sim-activity-title">ACTIVITÉ</div><div class="sim-activity-list">${activity||`<p class="sim-empty">Tes actions apparaîtront ici.</p>`}</div>${video&&stepIndex===0?`<div class="sim-demo-link"><b>Vidéo de démonstration</b><iframe src="${video}" title="Démonstration du cours" allowfullscreen loading="lazy"></iframe></div>`:""}</aside>
     </div><div class="sim-bottom-note"><span>CONSIGNE</span><p>${esc(st.action||`Clique sur ${currentInfo.label} pour effectuer la mission.`)}</p><span class="sim-required">${done?"✓ Action effectuée":"Action attendue : "+currentInfo.label}</span></div>
    </section>
    <footer class="sim-controls"><button class="sim-prev" id="prevStep" ${stepIndex===0?"disabled":""}>← Précédent</button><span>${done?"Tu peux valider cette mission.":"Effectue l'action demandée pour continuer."}</span><button class="sim-next" id="validateStep" ${done?"":"disabled"}>${stepIndex===steps.length-1?"Terminer le cours ✓":"Valider la mission →"}</button></footer>
   </main>
  </div>
 </div>`,true);
 $("#exitWorkshop").onclick=closeModal;
 $("#prevStep").onclick=()=>{if(stepIndex>0){stepIndex--;renderWorkshop()}};
 $("#validateStep").onclick=async()=>{
  if(!workspaceState[required]){toast("Effectue d'abord l'action demandée.");return}
  if(stepIndex<steps.length-1){stepIndex++;renderWorkshop()}
  else{
   if(me){try{await api(`/api/courses/${c.id}/complete`,{method:"POST",body:"{}"});toast("Cours terminé : progression sauvegardée !");await load()}catch(e){toast(e.message)}}
   else toast("Bravo ! Connecte-toi pour sauvegarder ta progression.");
   closeModal();
  }
 };
 document.querySelectorAll("[data-step]").forEach(b=>b.onclick=()=>{const n=Number(b.dataset.step);if(n<=stepIndex){stepIndex=n;renderWorkshop()}});
 document.querySelectorAll("[data-tool]").forEach(b=>b.onclick=()=>{
  const t=b.dataset.tool;if(!SIM_TOOLS[t])return;
  workspaceState[t]=true;
  workspaceState.lastAction=SIM_TOOLS[t].done;
  renderWorkshop();
  toast(SIM_TOOLS[t].done);
 });
}
function embedUrl(raw){try{const u=new URL(raw);if(u.hostname==="youtu.be")return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;if(["youtube.com","www.youtube.com","m.youtube.com"].includes(u.hostname)){const id=u.searchParams.get("v")||u.pathname.split("/").pop();return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`}if(u.hostname.endsWith("vimeo.com"))return `https://player.vimeo.com/video/${u.pathname.split("/").filter(Boolean).pop()}`;return ""}catch{return ""}}
function authModal(mode){openModal(`<h2>${mode==="login"?"Connexion":"Créer mon compte"}</h2><form id="authForm" class="form"><input name="email" type="email" autocomplete="email" placeholder="Adresse e-mail" required><input name="password" type="password" autocomplete="${mode==="login"?"current-password":"new-password"}" placeholder="Mot de passe (12 caractères minimum)" minlength="12" required><button class="btn" id="authSubmit">${mode==="login"?"Se connecter":"Créer mon compte"}</button><p id="authError" role="alert" aria-live="polite"></p></form><p><a href="#" id="switchAuth">${mode==="login"?"Créer un compte":"J'ai déjà un compte"}</a></p>`);$("#authForm").onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,button=$("#authSubmit"),error=$("#authError"),f=new FormData(form);button.disabled=true;button.textContent="Connexion…";error.textContent="";try{await api(`/api/${mode}`,{method:"POST",body:JSON.stringify({email:f.get("email"),password:f.get("password")})});await load();closeModal();toast(me?.role==="admin"?"Bienvenue dans le panel administrateur !":"Bienvenue sur Video Academy !")}catch(err){error.textContent=err.message}finally{button.disabled=false;button.textContent=mode==="login"?"Se connecter":"Créer mon compte"}};$("#switchAuth").onclick=e=>{e.preventDefault();authModal(mode==="login"?"register":"login")}}
$("#authBtn").onclick=()=>authModal("login");$("#logoutBtn").onclick=async()=>{await api("/api/logout",{method:"POST",body:"{}"});me=null;await load();toast("Déconnexion effectuée.")};
function redeem(){if(!me){authModal("login");return}openModal(`<h2>Code Premium</h2><form id="redeemForm" class="form"><input name="code" placeholder="Ton code secret" required><button class="btn">Débloquer Premium</button></form>`);$("#redeemForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/premium/redeem",{method:"POST",body:JSON.stringify({code:new FormData(e.target).get("code")})});closeModal();await load();toast("Premium activé !")}catch(err){toast(err.message)}}}
$("#redeemBtn").onclick=redeem;$("#subscribeBtn").onclick=async()=>{if(!me){authModal("login");return}try{const r=await api("/api/billing/checkout",{method:"POST",body:"{}"});location.href=r.url}catch(e){toast(e.message)}};
document.querySelectorAll(".filter[data-filter]").forEach(b=>b.onclick=()=>{document.querySelectorAll(".filter[data-filter]").forEach(x=>x.classList.remove("active"));b.classList.add("active");activeFilter=b.dataset.filter;renderCourses()});
async function renderProgress(){const done=courses.filter(c=>c.completed).length,total=courses.length;$("#progressText").textContent=`${done} cours terminés sur ${total}.`;$("#progressBar").style.width=`${total?done/total*100:0}%`}
async function renderAdmin(){const {courses:all}=await api("/api/admin/courses");$("#adminCourses").innerHTML=all.map(c=>`<div class="admin-course"><div><b>${esc(c.title)}</b><small>${c.published?"Publié":"Brouillon à examiner"} · ${c.premium?"Premium":"Gratuit"}</small></div><div class="admin-actions">${!c.published?`<button class="btn" data-publish="${c.id}">Examiner / Publier</button>`:""}<button class="outline" data-delete="${c.id}">Supprimer</button></div></div>`).join("");$("#adminCourses").querySelectorAll("[data-publish]").forEach(b=>b.onclick=async()=>{const c=all.find(x=>x.id===Number(b.dataset.publish));let content={};try{content=JSON.parse(c.content_json||"{}")}catch{};openModal(`<span class="pill">APERÇU AVANT PUBLICATION</span><h2>${esc(c.title)}</h2><p>${esc(c.description)}</p><p><b>Niveau :</b> ${esc(c.level)} · <b>${c.premium?"Premium":"Gratuit"}</b></p><h3>Parcours et missions</h3>${(content.steps||[]).map((x,i)=>`<div class="review-step"><b>Mission ${i+1} — ${esc(x.title)}</b><p>${esc(x.mission)}</p><small>${esc(x.explanation)}</small></div>`).join("")}<button class="btn" id="publishNow">Publier ce cours</button>`);$("#publishNow").onclick=async()=>{await api(`/api/admin/courses/${c.id}/publish`,{method:"POST",body:"{}"});closeModal();await load();toast("Cours publié !")}});$("#adminCourses").querySelectorAll("[data-delete]").forEach(b=>b.onclick=async()=>{if(confirm("Supprimer ce cours ?")){await api(`/api/admin/courses/${b.dataset.delete}`,{method:"DELETE"});await load()}})}
async function renderCodes(){const {codes}=await api("/api/admin/premium-codes");$("#codeList").innerHTML=codes.map(c=>`<div class="admin-course"><div><b>${esc(c.code)}</b><small>${esc(c.label)} · ${c.uses}/${c.max_uses} utilisations · ${c.active?"Actif":"Désactivé"}</small></div><div>${`<button class="outline danger" data-disable-code="${c.id}">Supprimer</button>`}<button class="outline" data-copy-code="${esc(c.code)}">Copier</button></div></div>`).join("");$("#codeList").querySelectorAll("[data-disable-code]").forEach(b=>b.onclick=async()=>{if(confirm("Supprimer définitivement ce code ?")){await api(`/api/admin/premium-codes/${b.dataset.disableCode}`,{method:"DELETE"});await renderCodes();toast("Code supprimé.")}});$("#codeList").querySelectorAll("[data-copy-code]").forEach(b=>b.onclick=()=>navigator.clipboard?.writeText(b.dataset.copyCode).then(()=>toast("Code copié !")))}
$("#dertiForm").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target),data=Object.fromEntries(f.entries());data.premium=f.has("premium");$("#dertiSubmit").disabled=true;$("#dertiSubmit").textContent="Derti prépare le cours…";try{const r=await api("/api/admin/derti/generate",{method:"POST",body:JSON.stringify(data)});$("#dertiReview").innerHTML=`<div class="review-step"><span class="pill">${esc(r.generatedBy)} · BROUILLON</span><h3>${esc(r.course.title)}</h3><p>${esc(r.course.description)}</p><p>Le cours a été créé dans l'onglet « Cours & publications ». Examine ses missions avant de le publier.</p><button class="btn" id="reviewGenerated">Examiner le cours</button></div>`;await renderAdmin();document.querySelector('[data-admin-tab="courses"]')?.click();$("#reviewGenerated").onclick=()=>{document.querySelector('[data-admin-tab="courses"]')?.click();document.querySelector("[data-publish='"+r.id+"']")?.click()};toast("Brouillon généré. Il n'est pas encore visible des élèves.")}catch(err){toast(err.message)}finally{$("#dertiSubmit").disabled=false;$("#dertiSubmit").textContent="Générer le cours brouillon"}};
$("#codeForm").onsubmit=async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target).entries());try{const r=await api("/api/admin/premium-codes",{method:"POST",body:JSON.stringify(data)});e.target.reset();toast(`Code créé : ${r.code}`);await renderCodes()}catch(err){toast(err.message)}};
document.querySelectorAll("[data-admin-tab]").forEach(b=>b.onclick=()=>{document.querySelectorAll("[data-admin-tab]").forEach(x=>x.classList.toggle("active",x===b));["derti","codes","courses"].forEach(t=>$("#"+t+"Panel").classList.toggle("hidden",t!==b.dataset.adminTab))});
(async()=>{try{await load();const p=new URLSearchParams(location.search);if(p.get("payment")==="success")toast("Paiement reçu : activation Premium en cours.");if(p.get("payment")==="cancelled")toast("Paiement annulé.");if(p.has("payment"))history.replaceState({},"","/")}catch(e){toast(e.message)}})();

document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#modal").classList.contains("hidden"))closeModal()});
