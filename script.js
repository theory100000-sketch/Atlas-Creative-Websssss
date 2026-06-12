const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const STORAGE_USERS = 'atlas_users_v4_files_email';
const STORAGE_SESSION = 'atlas_session_v4_files_email';
const STORAGE_WEBHOOK = 'atlas_discord_webhook_url';
const STORAGE_AUDIT = 'atlas_audit_log_v1';
let currentUser = null;
let lastUsersCache = '';
let saveTimer = null;
const bc = ('BroadcastChannel' in window) ? new BroadcastChannel('atlas_live_sync') : null;

// === SINCRONIZACIÓN EN LA NUBE (Firestore) ===
// Esto hace que si guardas algo desde Chrome, otro usuario que entre desde Opera vea lo mismo al instante.
let cloudDB = null;
let cloudDoc = null;
let cloudReady = false;
let applyingCloudUpdate = false;
let cloudPushTimer = null;
const CLOUD_COLLECTION = 'atlas_portal';
const CLOUD_DOCUMENT = 'shared_state';

function initCloudSync(){
  try{
    if(!window.firebase || !window.ATLAS_FIREBASE_CONFIG) return console.warn('Firebase no cargado; modo local activo.');
    firebase.initializeApp(window.ATLAS_FIREBASE_CONFIG);
    cloudDB = firebase.firestore();
    cloudDoc = cloudDB.collection(CLOUD_COLLECTION).doc(CLOUD_DOCUMENT);
    cloudReady = true;
    cloudDoc.onSnapshot(snap=>{
      if(!snap.exists){ pushFullStateToCloud(true); return; }
      const data = snap.data() || {};
      applyingCloudUpdate = true;
      if(data.users) localStorage.setItem(STORAGE_USERS, JSON.stringify(data.users));
      if(typeof data.webhook === 'string') localStorage.setItem(STORAGE_WEBHOOK, data.webhook);
      if(Array.isArray(data.audit)) localStorage.setItem(STORAGE_AUDIT, JSON.stringify(data.audit));
      if(data.updatedAt) localStorage.setItem('atlas_last_update', String(Date.now()));
      applyingCloudUpdate = false;
      syncFromStorage();
      showSaveState('Actualizado en tiempo real');
    }, err=>{
      console.error('Error Firestore:', err);
      toast('Firestore no está configurado o las reglas no permiten guardar.');
    });
  }catch(err){ console.error('No se pudo iniciar sincronización cloud', err); }
}
function getFullState(){
  return { users:getUsers(), webhook:localStorage.getItem(STORAGE_WEBHOOK)||'', audit:getAudit(), updatedAt:Date.now() };
}
function pushFullStateToCloud(immediate=false){
  if(!cloudReady || !cloudDoc || applyingCloudUpdate) return;
  clearTimeout(cloudPushTimer);
  const run=()=>cloudDoc.set(getFullState(), {merge:true}).then(()=>showSaveState('Guardado en la nube')).catch(err=>{console.error('Cloud save error:',err); toast('No se pudo guardar en la nube. Revisa Firestore.');});
  if(immediate) run(); else cloudPushTimer=setTimeout(run, 180);
}

function getUsers(){
  try { return JSON.parse(localStorage.getItem(STORAGE_USERS) || '{}') || {}; }
  catch(e){ localStorage.removeItem(STORAGE_USERS); return {}; }
}
function normalizeUser(u, username){
  return {
    name: u?.name || username,
    username: u?.username || username,
    password: u?.password || '',
    role: u?.role || 'client',
    email: u?.email || '',
    provider: u?.provider || 'email',
    photoURL: u?.photoURL || '',
    company: u?.company || '',
    projects: Array.isArray(u?.projects) ? u.projects : [],
    messages: Array.isArray(u?.messages) ? u.messages : [],
    invoices: Array.isArray(u?.invoices) ? u.invoices : [],
    files: Array.isArray(u?.files) ? u.files : [],
    tickets: Array.isArray(u?.tickets) ? u.tickets : [],
    activity: Array.isArray(u?.activity) ? u.activity : []
  };
}
function showSaveState(text='Guardado'){
  let el=document.getElementById('autosaveStatus');
  if(!el){ el=document.createElement('div'); el.id='autosaveStatus'; el.className='autosave-status'; document.body.appendChild(el); }
  el.textContent=text;
  el.classList.add('show');
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>el.classList.remove('show'),1200);
}
function saveUsers(users, silent=false){
  const payload=JSON.stringify(users);
  localStorage.setItem(STORAGE_USERS, payload);
  lastUsersCache = payload;
  localStorage.setItem('atlas_last_update', String(Date.now()));
  if(bc) bc.postMessage({type:'users-updated', at:Date.now()});
  if(!silent) showSaveState('Autoguardado');
  pushFullStateToCloud(false);
}
function syncFromStorage(){
  const raw=localStorage.getItem(STORAGE_USERS)||'{}';
  if(raw===lastUsersCache) return;
  lastUsersCache=raw;
  const session=localStorage.getItem(STORAGE_SESSION);
  const users=getUsers();
  if(currentUser && session && users[session]) currentUser=users[session];
  if(currentUser) renderAll();
}
if(bc){ bc.onmessage=e=>{ if(e.data && e.data.type==='users-updated') syncFromStorage(); }; }
window.addEventListener('storage', e=>{ if([STORAGE_USERS, STORAGE_SESSION, STORAGE_WEBHOOK, STORAGE_AUDIT].includes(e.key)) syncFromStorage(); });
window.addEventListener('focus', syncFromStorage);
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden) syncFromStorage(); });
setInterval(syncFromStorage, 1200);
function getUserData(username){ return getUsers()[username]; }
function isAdmin(){ return currentUser && currentUser.role === 'admin'; }
function escapeHtml(str=''){ return String(str).replace(/[&<>'"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c])); }
function todayText(){return new Date().toLocaleDateString('es-ES',{day:'numeric',month:'long',year:'numeric'});}
function toast(text){ const el=document.createElement('div'); el.className='toast'; el.textContent=text; document.body.appendChild(el); setTimeout(()=>el.remove(),2600); }

function getWebhook(){ return localStorage.getItem(STORAGE_WEBHOOK) || ''; }
function saveWebhook(url){ localStorage.setItem(STORAGE_WEBHOOK, url.trim()); pushFullStateToCloud(false); }
function getAudit(){ return JSON.parse(localStorage.getItem(STORAGE_AUDIT) || '[]'); }
function saveAudit(items){ localStorage.setItem(STORAGE_AUDIT, JSON.stringify(items.slice(0,80))); pushFullStateToCloud(false); }
async function sendDiscordAudit(entry){
  const url=getWebhook();
  if(!url) return;
  try{
    await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      username:'Atlas Creative Auditoría',
      embeds:[{title:'Registro de auditoría',color:3447003,fields:[
        {name:'Acción',value:String(entry.action||'Sin acción'),inline:false},
        {name:'Usuario',value:String(entry.user||'Sistema'),inline:true},
        {name:'Objetivo',value:String(entry.target||'—'),inline:true},
        {name:'Fecha',value:String(entry.date||new Date().toLocaleString('es-ES')),inline:false}
      ],description:String(entry.detail||'') }]
    })});
  }catch(err){ console.warn('No se pudo enviar auditoría a Discord',err); }
}
function audit(action, detail='', target=''){
  const entry={id:uid(), action, detail, target, user:currentUser ? (currentUser.name||currentUser.username) : 'Sistema', date:new Date().toLocaleString('es-ES')};
  const items=[entry,...getAudit()]; saveAudit(items); sendDiscordAudit(entry); renderAuditPanel();
  const ownerSel=document.getElementById('fileOwnerSelect');
  if(ownerSel){ ownerSel.classList.toggle('hidden', !isAdmin()); ownerSel.innerHTML=allClients().map(u=>`<option value="${u.username}">${escapeHtml(u.name||u.username)} (@${escapeHtml(u.username)})</option>`).join(''); }
}
function renderAuditPanel(){
  const box=document.getElementById('auditList'); if(!box) return;
  const items=getAudit();
  box.innerHTML=items.length ? items.slice(0,20).map(a=>`<div class="audit-item"><b>${escapeHtml(a.action)}</b><span>${escapeHtml(a.user)} → ${escapeHtml(a.target||'—')}</span><small>${escapeHtml(a.date)}</small><p>${escapeHtml(a.detail||'')}</p></div>`).join('') : '<p class="muted">No hay acciones registradas todavía.</p>';
}

function createEmptyUser(name, username, password, email='', provider='email', photoURL=''){
  return {name, username, password, role:'client', email, provider, photoURL, company:'', projects:[], messages:[], invoices:[], files:[], tickets:[], activity:[]};
}
function findUserByLogin(login){
  const key=String(login||'').trim().toLowerCase();
  const users=getUsers();
  if(users[key]) return {username:key,user:users[key]};
  const hit=Object.entries(users).find(([_,u])=>String(u.email||'').toLowerCase()===key);
  return hit ? {username:hit[0],user:hit[1]} : null;
}
function usernameFromEmail(email){ return String(email||'').split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g,'_').replace(/_+/g,'_').slice(0,22) || 'cliente'; }
function uniqueUsername(base, users){ let u=base, n=2; while(users[u]){ u=base+n++; } return u; }

function ensureAdmin(){
  const users = getUsers();
  Object.keys(users).forEach(username => { users[username] = normalizeUser(users[username], username); });
  if(!users.atlas){
    users.atlas = {
      name:'Atlas Creative', username:'atlas', password:'AtlasCreative2026!', role:'admin', email:'admin@atlascreative.es', provider:'email', company:'Atlas Creative',
      projects:[{id:uid(), owner:'atlas', title:'Landing premium demo', description:'Proyecto interno de ejemplo para comprobar el panel Atlas.', status:'En diseño', progress:65, delivery:'Viernes', next:'Revisión interna', checklist:['Brief recibido','Diseño aprobado','Desarrollo iniciado','SEO pendiente']}],
      messages:[{id:uid(), owner:'atlas', from:'Sistema', text:'Bienvenido al panel administrador de Atlas Creative.', date:'Ahora', read:false}],
      invoices:[{id:uid(), owner:'atlas', name:'FACT-0001 Demo', status:'Pendiente', amount:'450€', date:'Ahora'}],
      files:[{id:uid(), owner:'atlas', name:'Propuesta-demo.pdf', type:'PDF', size:'2.4 MB'}],
      tickets:[], activity:[]
    };
  } else {
    users.atlas = normalizeUser(users.atlas, 'atlas');
    users.atlas.name = users.atlas.name || 'Atlas Creative';
    users.atlas.username = 'atlas';
    users.atlas.password = 'AtlasCreative2026!';
    users.atlas.role = 'admin';
  }
  saveUsers(users);
}
function uid(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,7); }
function updateUser(username, updater){
  const users=getUsers();
  const old=users[username];
  users[username] = typeof updater === 'function' ? updater(old) : {...old,...updater};
  saveUsers(users);
  if(currentUser && currentUser.username===username) currentUser=users[username];
  renderAll();
}
function allClients(){ return Object.values(getUsers()).filter(u=>u.role!=='admin'); }
function ownerName(owner){ const u=getUsers()[owner]; return u ? (u.name || u.username) : owner; }
function allItems(key){
  const users=getUsers(); let arr=[];
  Object.values(users).forEach(u=>{ (u[key]||[]).forEach(item=>arr.push({...item, owner:item.owner||u.username, ownerName:u.name||u.username})); });
  return arr;
}

function setAuthMode(mode){
  $('#tabLogin').classList.toggle('active', mode==='login');
  $('#tabRegister').classList.toggle('active', mode==='register');
  $('#loginForm').classList.toggle('show', mode==='login');
  $('#registerForm').classList.toggle('show', mode==='register');
  $('#authMsg').textContent='';
}
$('#tabLogin').onclick=()=>setAuthMode('login');
$('#tabRegister').onclick=()=>setAuthMode('register');

$('#registerForm').addEventListener('submit', e=>{
  e.preventDefault(); ensureAdmin();
  const name=$('#regName').value.trim();
  const email=$('#regEmail').value.trim().toLowerCase();
  const username=$('#regUser').value.trim().toLowerCase().replace(/\s+/g,'_');
  const password=$('#regPass').value;
  if(!email || !email.includes('@')){ $('#authMsg').textContent='El correo es obligatorio.'; return; }
  if(!username){ $('#authMsg').textContent='El usuario no puede estar vacío.'; return; }
  if(password.length<4){ $('#authMsg').textContent='La contraseña debe tener mínimo 4 caracteres.'; return; }
  const users=getUsers();
  if(users[username]){ $('#authMsg').textContent='Ese usuario ya existe.'; return; }
  if(Object.values(users).some(u=>String(u.email||'').toLowerCase()===email)){ $('#authMsg').textContent='Ese correo ya está registrado.'; return; }
  users[username]=createEmptyUser(name,username,password,email,'email');
  saveUsers(users); localStorage.setItem(STORAGE_SESSION, username); currentUser=users[username]; audit('Nuevo registro', `Usuario: ${username} · Email: ${email}`, name||username); boot();
});

$('#loginForm').addEventListener('submit', e=>{
  e.preventDefault(); ensureAdmin();
  const login=$('#loginUser').value.trim();
  const password=$('#loginPass').value;
  const found=findUserByLogin(login);
  if(!found || found.user.password!==password){ $('#authMsg').textContent='Usuario/correo o contraseña incorrectos.'; return; }
  localStorage.setItem(STORAGE_SESSION, found.username); boot();
});

$('#logout').onclick=()=>{localStorage.removeItem(STORAGE_SESSION);currentUser=null;$('#app').classList.add('hidden');$('#auth').classList.remove('hidden');setAuthMode('login');};

const pages=$$('.page');
function openPage(id){ pages.forEach(p=>p.classList.remove('show')); document.getElementById(id).classList.add('show'); $$('.nav').forEach(n=>n.classList.toggle('active',n.dataset.page===id)); $('.sidebar').classList.remove('open'); }
$$('[data-page]').forEach(n=>n.addEventListener('click',()=>openPage(n.dataset.page)));
$('#menu').onclick=()=>$('.sidebar').classList.toggle('open');

function progressAverage(projects){ if(!projects.length) return 0; return Math.round(projects.reduce((a,p)=>a+(Number(p.progress)||0),0)/projects.length); }
function activeProjects(){return currentUser.projects.filter(p=>p.status!=='Finalizado');}
function setCount(id,n){const el=$(id); if(el) el.textContent=n;}

function renderIdentity(){
  const name=currentUser.name || currentUser.username;
  $('#sideName').textContent=name; $('#sideUser').textContent=isAdmin()?'Administrador':'@'+currentUser.username;
  $('#topName').textContent=name+' ⌄'; $('#heroName').textContent=name;
  if(currentUser.photoURL){ $('#avatar').innerHTML=`<img src="${escapeHtml(currentUser.photoURL)}" alt="">`; } else { $('#avatar').textContent=name.charAt(0).toUpperCase(); }
  $('#today').textContent=todayText();
  $('#setName').value=name; $('#setUser').value=currentUser.username; $('#setEmail').value=currentUser.email||''; $('#setCompany').value=currentUser.company||'';
  const adminAudit = document.getElementById('adminAuditSettings');
  if(adminAudit){ adminAudit.classList.toggle('hidden', !isAdmin()); const wh=document.getElementById('webhookUrl'); if(wh) wh.value=getWebhook(); }
  document.body.classList.toggle('admin-mode', isAdmin());
  renderAuditPanel();
}
function renderStats(){
  const projects = isAdmin()? allItems('projects').filter(p=>p.status!=='Finalizado') : activeProjects();
  const messages = isAdmin()? allItems('messages') : currentUser.messages;
  const invoices = isAdmin()? allItems('invoices') : currentUser.invoices;
  const files = isAdmin()? allItems('files') : currentUser.files;
  const tickets = isAdmin()? allItems('tickets') : currentUser.tickets;
  setCount('#statProjects',projects.length); setCount('#statProgress',progressAverage(projects)+'%'); setCount('#statMessages',messages.length); setCount('#statInvoices',invoices.length);
  setCount('#navProjects',projects.length); setCount('#navMessages',messages.length); setCount('#navInvoices',invoices.length); setCount('#navFiles',files.length); setCount('#navTickets',tickets.length);
}
function renderHome(){
  if(isAdmin()){
    $('#homeEmpty').classList.add('hidden');
    const p=allItems('projects')[0];
    $('#activeProjectCard').classList.remove('hidden');
    $('#activeProjectCard').innerHTML=`<div><p>PANEL ADMIN</p><h2>Gestión Atlas Creative</h2><div class="pills"><span>${allClients().length} clientes</span><span>${allItems('projects').length} proyectos</span><span>${allItems('invoices').length} facturas</span></div><p>Desde aquí puedes editar porcentajes, responder mensajes y gestionar facturas de todos los usuarios.</p></div><div class="mockup"><h3>Admin<br>control<br>center</h3></div>`;
    $('#homeChecklist').innerHTML='<li class="done">Login admin activo</li><li class="done">Clientes separados</li><li>Gestionar proyectos</li><li>Responder mensajes</li>';
    $('#homeActivity').innerHTML=allItems('messages').slice(0,3).map(m=>`<p><b>${escapeHtml(m.from)} · ${escapeHtml(m.ownerName)}</b><span>${escapeHtml(m.text)}</span></p>`).join('') || '<p class="muted">Sin mensajes.</p>';
    $('#homeFiles').innerHTML=allItems('invoices').slice(0,3).map(i=>`<p>🧾 ${escapeHtml(i.name)} <span>${escapeHtml(i.ownerName)}</span></p>`).join('') || '<p class="muted">Sin facturas.</p>';
    return;
  }
  const hasAny=currentUser.projects.length||currentUser.messages.length||currentUser.files.length||currentUser.invoices.length||currentUser.tickets.length;
  $('#homeEmpty').classList.toggle('hidden',!!hasAny);
  const active=activeProjects()[0]; const card=$('#activeProjectCard');
  if(active){ card.classList.remove('hidden'); card.innerHTML=`<div><p>PROYECTO ACTIVO</p><h2>${escapeHtml(active.title)}</h2><div class="pills"><span>● ${escapeHtml(active.status)}</span><span>Entrega: ${escapeHtml(active.delivery||'Por definir')}</span><span>Próximo paso: ${escapeHtml(active.next||'Revisión inicial')}</span></div><p>PROGRESO DEL PROYECTO</p><div class="progress"><div style="width:${Number(active.progress)||0}%"></div></div><b>${Number(active.progress)||0}%</b></div><div class="mockup"><h3>Digital<br>experience<br>in progress</h3></div>`; }
  else { card.classList.add('hidden'); card.innerHTML=''; }
  const checklist=$('#homeChecklist'); checklist.innerHTML=''; if(active){ (active.checklist||['Solicitud recibida','Pendiente de revisión']).forEach((c,i)=>{const li=document.createElement('li');li.className=i<1?'done':'';li.textContent=c;checklist.appendChild(li);}); }
  $('#homeActivity').innerHTML=(currentUser.activity.slice(0,3).map(a=>`<p><b>${escapeHtml(a.text)}</b><span>${escapeHtml(a.date)}</span></p>`).join('')) || '<p class="muted">Sin actividad reciente.</p>';
  $('#homeFiles').innerHTML=(currentUser.files.slice(0,3).map(f=>`<p>📄 ${escapeHtml(f.name)} <button>⇩</button></p>`).join('')) || '<p class="muted">Sin archivos recientes.</p>';
}

function renderProjects(){ isAdmin()?renderAdminProjects():renderClientProjects(); }
function renderClientProjects(){
  const wrap=$('#projectsList'); wrap.innerHTML=''; $('#projectsEmpty').classList.toggle('hidden',currentUser.projects.length>0);
  currentUser.projects.forEach((p,i)=>{ const el=document.createElement('article'); el.className='project '+(p.status==='Solicitado'?'requested':''); el.innerHTML=`<span>${escapeHtml(p.status)}</span><h2>${escapeHtml(p.title)}</h2><p>${escapeHtml(p.description)}</p><div class="progress"><div style="width:${Number(p.progress)||0}%"></div></div><b>${Number(p.progress)||0}%</b><button data-i="${i}">Ver detalles</button>`; wrap.appendChild(el); });
}
function renderAdminProjects(){
  const wrap=$('#projectsList'); wrap.innerHTML='<div class="admin-tools"><h3>Crear proyecto para cliente</h3><select id="newProjectOwner"></select><input id="newProjectTitle" placeholder="Nombre del proyecto"><input id="newProjectDesc" placeholder="Descripción"><button id="newProjectBtn">Crear proyecto</button></div>';
  const sel=$('#newProjectOwner'); sel.innerHTML=allClients().map(u=>`<option value="${u.username}">${escapeHtml(u.name||u.username)} (@${u.username})</option>`).join('') || '<option>No hay clientes</option>';
  $('#newProjectBtn').onclick=()=>{ const owner=sel.value, title=$('#newProjectTitle').value.trim(), desc=$('#newProjectDesc').value.trim(); if(!owner||!title) return toast('Pon cliente y nombre.'); updateUser(owner,u=>({...u,projects:[{id:uid(),owner,title,description:desc||'Nuevo proyecto asignado por Atlas Creative.',status:'En diseño',progress:0,delivery:'Por definir',next:'Inicio del proyecto',checklist:['Brief recibido','Diseño pendiente','Desarrollo pendiente','Entrega pendiente']},...u.projects],activity:[{text:'Atlas Creative ha creado un proyecto',date:'Ahora'},...u.activity]})); toast('Proyecto creado.'); };
  const items=allItems('projects'); $('#projectsEmpty').classList.toggle('hidden',items.length>0);
  items.forEach(p=>{ const el=document.createElement('article'); el.className='project admin-project'; el.innerHTML=`<span>${escapeHtml(p.status)}</span><h2>${escapeHtml(p.title)}</h2><p><b>Cliente:</b> ${escapeHtml(p.ownerName)} (@${escapeHtml(p.owner)})</p><p>${escapeHtml(p.description||'')}</p><div class="progress"><div style="width:${Number(p.progress)||0}%"></div></div><b>${Number(p.progress)||0}%</b><div class="admin-actions"><input type="number" min="0" max="100" value="${Number(p.progress)||0}" data-progress="${p.id}" title="Porcentaje"><select data-status="${p.id}"><option ${p.status==='Solicitado'?'selected':''}>Solicitado</option><option ${p.status==='En diseño'?'selected':''}>En diseño</option><option ${p.status==='En desarrollo'?'selected':''}>En desarrollo</option><option ${p.status==='En revisión'?'selected':''}>En revisión</option><option ${p.status==='Finalizado'?'selected':''}>Finalizado</option></select><button data-save-project="${p.id}" data-owner="${p.owner}">Guardar</button><button data-complete-project="${p.id}" data-owner="${p.owner}">Marcar completado</button><button class="danger" data-delete-project="${p.id}" data-owner="${p.owner}">Eliminar</button></div>`; wrap.appendChild(el); });
  $$('[data-save-project]').forEach(btn=>btn.onclick=()=>saveProject(btn.dataset.owner,btn.dataset.saveProject));
  $$('[data-complete-project]').forEach(btn=>{btn.onclick=()=>{setProject(btn.dataset.owner,btn.dataset.completeProject,{progress:100,status:'Finalizado'}); audit('Proyecto completado','Marcado como finalizado', ownerName(btn.dataset.owner)); toast('Proyecto completado.');};});
  $$('[data-delete-project]').forEach(btn=>btn.onclick=()=>{ if(confirm('¿Eliminar este proyecto?')){ updateUser(btn.dataset.owner,u=>({...u,projects:u.projects.filter(p=>p.id!==btn.dataset.deleteProject)})); audit('Proyecto eliminado','Proyecto eliminado desde el panel admin', ownerName(btn.dataset.owner)); toast('Proyecto eliminado.'); }});
}
function saveProject(owner,id){ const progress=Math.max(0,Math.min(100,Number($(`[data-progress="${id}"]`).value)||0)); const status=$(`[data-status="${id}"]`).value; setProject(owner,id,{progress,status}); audit('Proyecto actualizado', `Progreso ${progress}% · Estado ${status}`, ownerName(owner)); toast('Proyecto actualizado.'); }
function setProject(owner,id,patch){ updateUser(owner,u=>({...u,projects:u.projects.map(p=>p.id===id?{...p,...patch}:p),activity:[{text:'Atlas Creative actualizó tu proyecto',date:'Ahora'},...u.activity]})); }

function renderMessages(){ isAdmin()?renderAdminMessages():renderClientMessages(); }
function renderClientMessages(){
  const wrap=$('#messagesList'); wrap.innerHTML=''; $('#messagesEmpty').classList.toggle('hidden',currentUser.messages.length>0);
  currentUser.messages.forEach(m=>{const el=document.createElement('article');el.className='message '+(m.from==='Tú'?'me':'');el.innerHTML=`<h3>${escapeHtml(m.from)}</h3><p>${escapeHtml(m.text)}</p><span>${escapeHtml(m.date)}</span>`;wrap.appendChild(el);});
}
function renderAdminMessages(){
  const wrap=$('#messagesList');
  const clients=allClients().filter(u=>(u.messages||[]).length>0);
  $('#messagesEmpty').classList.toggle('hidden',clients.length>0);
  wrap.innerHTML='<div class="admin-message-layout"><div id="conversationList"></div><div id="replyBox" class="reply-box"><h3>Selecciona una conversación</h3><p class="muted">Pulsa un cliente para leer, responder o eliminar toda la conversación.</p></div></div>';
  const list=$('#conversationList');
  if(!clients.length){ list.innerHTML='<p class="muted">Todavía no hay mensajes de clientes.</p>'; return; }
  clients.forEach(u=>{
    const last=(u.messages||[])[u.messages.length-1];
    const b=document.createElement('button');
    b.className='conversation';
    b.innerHTML=`<b>${escapeHtml(u.name||u.username)} (@${escapeHtml(u.username)})</b><span>${escapeHtml(last.from)}: ${escapeHtml(last.text)}</span><small>${(u.messages||[]).length} mensajes</small>`;
    b.onclick=()=>selectConversation(u.username);
    list.appendChild(b);
  });
}
function selectConversation(owner){
  const user=getUsers()[owner]; if(!user) return;
  $('#replyBox').innerHTML=`<div class="reply-head"><div><h3>Conversación con ${escapeHtml(user.name||user.username)}</h3><p class="muted">@${escapeHtml(user.username)}</p></div><button class="danger" id="deleteConversation">Eliminar conversación</button></div><div class="thread">${(user.messages||[]).map(m=>`<article class="message ${m.from==='Atlas Creative'?'me':''}"><h3>${escapeHtml(m.from)}</h3><p>${escapeHtml(m.text)}</p><span>${escapeHtml(m.date)}</span></article>`).join('') || '<p class="muted">Sin mensajes.</p>'}</div><textarea id="adminReplyText" placeholder="Escribe una respuesta para este cliente..."></textarea><button id="sendAdminReply">Enviar respuesta</button>`;
  $('#sendAdminReply').onclick=()=>{ const text=$('#adminReplyText').value.trim(); if(!text) return; updateUser(owner,u=>({...u,messages:[...u.messages,{id:uid(),owner,from:'Atlas Creative',text,date:'Ahora',read:false}],activity:[{text:'Nuevo mensaje de Atlas Creative',date:'Ahora'},...u.activity]})); audit('Mensaje respondido', text, user.name||user.username); toast('Respuesta enviada al cliente.'); renderMessages(); setTimeout(()=>selectConversation(owner),0); };
  $('#deleteConversation').onclick=()=>{ if(!confirm('¿Eliminar toda la conversación con este cliente? Esta acción no se puede deshacer.')) return; updateUser(owner,u=>({...u,messages:[],activity:[{text:'Atlas Creative eliminó la conversación',date:'Ahora'},...u.activity]})); audit('Conversación eliminada','Se eliminaron todos los mensajes del cliente', user.name||user.username); toast('Conversación eliminada.'); renderMessages(); };
}

function renderInvoices(){ isAdmin()?renderAdminInvoices():renderClientInvoices(); }
function renderClientInvoices(){
  const table=$('#invoiceTable'); table.innerHTML='';
  $('#invoiceEmpty').classList.toggle('hidden',currentUser.invoices.length>0);
  if(currentUser.invoices.length){
    table.innerHTML='<div><b>Factura</b><b>Estado</b><b>Importe</b><b>Acción</b></div>'+currentUser.invoices.map(i=>`<div><span>${escapeHtml(i.name)}</span><span class="${i.status==='Pagada'?'paid':'pending'}">${escapeHtml(i.status)}</span><span>${escapeHtml(formatMoney(i.amount))}</span><button data-view-invoice="${i.id}">Detalles / Pagar</button></div>`).join('');
    $$('[data-view-invoice]').forEach(btn=>btn.onclick=()=>openInvoicePayment(btn.dataset.viewInvoice));
  }
}

function formatMoney(amount){
  const txt=String(amount||'0').trim();
  return txt.includes('€') ? txt : txt + '€';
}
function openInvoicePayment(id){
  const invoice=currentUser.invoices.find(i=>i.id===id); if(!invoice) return;
  const paid=invoice.status==='Pagada';
  const modal=document.createElement('div'); modal.className='pay-modal';
  modal.innerHTML=`<div class="pay-card">
    <button class="pay-close" aria-label="Cerrar">×</button>
    <p class="pay-eyebrow">FACTURA ATLAS CREATIVE</p>
    <h2>${escapeHtml(invoice.name)}</h2>
    <div class="pay-summary"><span>Cliente</span><b>${escapeHtml(currentUser.name||currentUser.username)}</b><span>Importe</span><b>${escapeHtml(formatMoney(invoice.amount))}</b><span>Estado</span><b class="${paid?'paid':'pending'}">${escapeHtml(invoice.status)}</b></div>
    ${paid ? '<div class="pay-paid">Esta factura ya aparece como pagada.</div>' : `<h3>Método de pago disponible</h3>
    <div class="paypal-panel">
      <div>
        <b>PayPal</b>
        <span>Escanea el QR para pagar esta factura. En el concepto escribe: ${escapeHtml(invoice.name)}</span>
        <a class="paypal-btn" href="paypal-qr.png" target="_blank" rel="noopener">Abrir QR de PayPal</a>
      </div>
      <img src="paypal-qr.png" alt="QR PayPal Atlas Creative">
    </div>
    <div class="payment-methods disabled-methods">
      <button class="method unavailable" disabled><b>Bizum</b><span>No disponible por ahora</span></button>
      <button class="method unavailable" disabled><b>Transferencia</b><span>No disponible por ahora</span></button>
      <button class="method unavailable" disabled><b>Tarjeta</b><span>No disponible por ahora</span></button>
    </div>
    <p class="muted small">Cuando el cliente pague por PayPal, Atlas Creative podrá marcar la factura como pagada desde el panel admin.</p>`}
  </div>`;
  document.body.appendChild(modal);
  modal.querySelector('.pay-close').onclick=()=>modal.remove();
  modal.onclick=e=>{ if(e.target===modal) modal.remove(); };
  const pp=modal.querySelector('.paypal-btn'); if(pp) pp.onclick=()=>audit('QR PayPal abierto', invoice.name+' · '+formatMoney(invoice.amount), currentUser.name||currentUser.username);
}

function renderAdminInvoices(){
  const table=$('#invoiceTable'); const invoices=allItems('invoices'); $('#invoiceEmpty').classList.toggle('hidden',invoices.length>0);
  table.innerHTML=`<div class="invoice-create"><select id="invoiceOwner">${allClients().map(u=>`<option value="${u.username}">${escapeHtml(u.name||u.username)} (@${u.username})</option>`).join('')}</select><input id="invoiceName" placeholder="FACT-0002"><input id="invoiceAmount" placeholder="450€"><button id="createInvoice">Enviar factura</button></div><div><b>Factura</b><b>Cliente</b><b>Estado</b><b>Importe</b><b>Acciones</b></div>` + invoices.map(i=>`<div><span>${escapeHtml(i.name)}</span><span>${escapeHtml(i.ownerName)} (@${escapeHtml(i.owner)})</span><span class="${i.status==='Pagada'?'paid':'pending'}">${escapeHtml(i.status)}</span><span>${escapeHtml(i.amount)}</span><span class="row-actions"><button data-paid="${i.id}" data-owner="${i.owner}">Pagada</button><button data-unpaid="${i.id}" data-owner="${i.owner}">No pagada</button><button class="danger" data-delete-invoice="${i.id}" data-owner="${i.owner}">Eliminar</button></span></div>`).join('');
  $('#createInvoice').onclick=()=>{ const owner=$('#invoiceOwner').value, name=$('#invoiceName').value.trim(), amount=$('#invoiceAmount').value.trim(); if(!owner||!name||!amount) return toast('Rellena factura, cliente e importe.'); updateUser(owner,u=>({...u,invoices:[{id:uid(),owner,name,status:'Pendiente',amount,date:'Ahora'},...u.invoices],activity:[{text:'Atlas Creative ha enviado una factura',date:'Ahora'},...u.activity]})); audit('Factura enviada', `${name} · ${amount}`, ownerName(owner)); toast('Factura enviada al usuario.'); };
  $$('[data-paid]').forEach(btn=>btn.onclick=()=>setInvoice(btn.dataset.owner,btn.dataset.paid,'Pagada'));
  $$('[data-unpaid]').forEach(btn=>btn.onclick=()=>setInvoice(btn.dataset.owner,btn.dataset.unpaid,'Pendiente'));
  $$('[data-delete-invoice]').forEach(btn=>btn.onclick=()=>{ if(confirm('¿Eliminar esta factura?')){ updateUser(btn.dataset.owner,u=>({...u,invoices:u.invoices.filter(i=>i.id!==btn.dataset.deleteInvoice)})); audit('Factura eliminada','Factura eliminada desde el panel admin', ownerName(btn.dataset.owner)); } });
}
function setInvoice(owner,id,status){ updateUser(owner,u=>({...u,invoices:u.invoices.map(i=>i.id===id?{...i,status}:i),activity:[{text:`Estado de factura actualizado: ${status}`,date:'Ahora'},...u.activity]})); audit('Factura actualizada', `Nuevo estado: ${status}`, ownerName(owner)); toast('Factura actualizada.'); }

function fileIcon(type=''){ type=String(type).toLowerCase(); if(type.includes('image')) return '🖼️'; if(type.includes('pdf')) return '📕'; if(type.includes('zip')||type.includes('rar')) return '🗜️'; if(type.includes('video')) return '🎬'; if(type.includes('audio')) return '🎧'; return '📄'; }
function renderFiles(){
  const wrap=$('#fileGrid'); wrap.innerHTML=''; const files=isAdmin()?allItems('files'):currentUser.files; $('#fileEmpty').classList.toggle('hidden',files.length>0);
  files.forEach(f=>{const el=document.createElement('article'); el.className='file-card';
    const download=f.data ? `<a class="file-download" href="${f.data}" download="${escapeHtml(f.name)}">Descargar</a>` : '<button disabled>Sin archivo</button>';
    const del=(isAdmin() || f.owner===currentUser.username) ? `<button class="danger" data-delete-file="${f.id}" data-owner="${f.owner||currentUser.username}">Eliminar</button>` : '';
    el.innerHTML=`<div class="file-icon">${fileIcon(f.type)}</div><h3>${escapeHtml(f.name)}</h3><p>${escapeHtml(f.ownerName||ownerName(f.owner)||currentUser.name||'')} · ${escapeHtml(f.type||'Archivo')} · ${escapeHtml(f.size||'--')}</p><div class="file-actions">${download}${del}</div>`;wrap.appendChild(el);});
  $$('[data-delete-file]').forEach(btn=>btn.onclick=()=>{ if(!confirm('¿Eliminar este archivo?')) return; updateUser(btn.dataset.owner,u=>({...u,files:u.files.filter(f=>f.id!==btn.dataset.deleteFile),activity:[{text:'Archivo eliminado',date:'Ahora'},...u.activity]})); audit('Archivo eliminado','Archivo eliminado del portal', ownerName(btn.dataset.owner)); });
}
function humanSize(bytes){ const n=Number(bytes)||0; if(n>1024*1024) return (n/1024/1024).toFixed(1)+' MB'; if(n>1024) return Math.round(n/1024)+' KB'; return n+' B'; }
function renderTickets(){ const wrap=$('#ticketsList'); wrap.innerHTML=''; const tickets=isAdmin()?allItems('tickets'):currentUser.tickets; $('#ticketsEmpty').classList.toggle('hidden',tickets.length>0); tickets.forEach(t=>{const el=document.createElement('div');el.className='ticket';el.innerHTML=`<b>#${t.id} · ${escapeHtml(t.title)}</b><p>${escapeHtml(t.description)}</p><span>${escapeHtml(t.ownerName||'')} · ${escapeHtml(t.type)} · ${escapeHtml(t.status)} · ${escapeHtml(t.date)}</span>`;wrap.appendChild(el);}); }
function renderAll(){renderIdentity();renderStats();renderHome();renderProjects();renderMessages();renderInvoices();renderFiles();renderTickets();}

$('#requestForm').addEventListener('submit', e=>{
  e.preventDefault(); const title=$('#requestTitle').value.trim(); const type=$('#requestType').value; const description=$('#requestDescription').value.trim();
  const ticket={id:Math.floor(1000+Math.random()*9000),owner:currentUser.username,title,type,description,status:'Pendiente',date:'Ahora'};
  const activity={text:`Solicitud enviada: ${title}`,date:'Ahora'}; const patch={tickets:[ticket,...currentUser.tickets],activity:[activity,...currentUser.activity]};
  if(type==='Nuevo proyecto') patch.projects=[{id:uid(),owner:currentUser.username,title,description,status:'Solicitado',progress:0,delivery:'Por definir',next:'Atlas Creative revisará la solicitud',checklist:['Solicitud recibida','Brief pendiente','Diseño pendiente','Desarrollo pendiente']},...currentUser.projects];
  updateUser(currentUser.username,u=>({...u,...patch})); e.target.reset(); audit('Nueva solicitud/ticket', `${type}: ${title}`, currentUser.name||currentUser.username); toast('Solicitud guardada en tu cuenta.'); openPage('proyectos');
});
$('#messageForm').addEventListener('submit', e=>{ e.preventDefault(); if(isAdmin()) return toast('Como admin, selecciona un mensaje para responder.'); const text=$('#messageText').value.trim(); if(!text) return; updateUser(currentUser.username,u=>({...u,messages:[...u.messages,{id:uid(),owner:u.username,from:'Tú',text,date:'Ahora'}],activity:[{text:'Mensaje enviado a Atlas Creative',date:'Ahora'},...u.activity]})); $('#messageText').value=''; localStorage.removeItem(draftKey()); audit('Mensaje recibido de cliente', text, currentUser.name||currentUser.username); toast('Mensaje guardado solo para tu usuario.'); });
$('#settingsForm').addEventListener('submit', e=>{ e.preventDefault(); const email=$('#setEmail').value.trim().toLowerCase(); if(!email || !email.includes('@')) return toast('El correo es obligatorio.'); updateUser(currentUser.username,{name:$('#setName').value.trim()||currentUser.username,email,company:$('#setCompany').value.trim()}); audit('Perfil actualizado', `Email: ${email}`, currentUser.name||currentUser.username); toast('Cuenta actualizada.'); });

// Autoguardado rápido del perfil: guarda mientras escribes sin tener que pulsar el botón.
let profileAutoTimer=null;
['setName','setEmail','setCompany'].forEach(id=>{
  const el=document.getElementById(id);
  if(el){ el.addEventListener('input',()=>{
    if(!currentUser || isAdmin()) return;
    clearTimeout(profileAutoTimer);
    showSaveState('Guardando...');
    profileAutoTimer=setTimeout(()=>{
      const email=$('#setEmail').value.trim().toLowerCase();
      if(email && email.includes('@')) updateUser(currentUser.username,{name:$('#setName').value.trim()||currentUser.username,email,company:$('#setCompany').value.trim()});
    },350);
  }); }
});

// Autoguardado de borradores de mensajes por usuario.
function draftKey(){ return currentUser ? 'atlas_draft_message_'+currentUser.username : 'atlas_draft_message'; }
const msgInput=document.getElementById('messageText');
if(msgInput){
  msgInput.addEventListener('input',()=>{ if(currentUser){ localStorage.setItem(draftKey(), msgInput.value); showSaveState('Borrador guardado'); } });
}



const fileUploadForm=document.getElementById('fileUploadForm');
if(fileUploadForm){ fileUploadForm.addEventListener('submit', e=>{
  e.preventDefault();
  const input=document.getElementById('fileInput'); const file=input.files && input.files[0]; if(!file) return toast('Selecciona un archivo.');
  const owner=isAdmin() ? (document.getElementById('fileOwnerSelect').value || currentUser.username) : currentUser.username;
  const reader=new FileReader();
  reader.onload=()=>{
    const item={id:uid(),owner,name:file.name,type:file.type||'Archivo',size:humanSize(file.size),data:reader.result,date:'Ahora',uploadedBy:currentUser.username};
    updateUser(owner,u=>({...u,files:[item,...u.files],activity:[{text:'Archivo subido: '+file.name,date:'Ahora'},...u.activity]}));
    audit('Archivo subido', `${file.name} · ${humanSize(file.size)}`, ownerName(owner));
    input.value=''; toast('Archivo subido correctamente.'); openPage('archivos');
  };
  reader.readAsDataURL(file);
}); }

const webhookForm=document.getElementById('webhookForm');
if(webhookForm){ webhookForm.addEventListener('submit', e=>{ e.preventDefault(); saveWebhook(document.getElementById('webhookUrl').value); audit('Webhook actualizado','URL de Discord guardada/actualizada','Discord'); toast('Webhook guardado.'); }); }
const testWebhook=document.getElementById('testWebhook');
if(testWebhook){ testWebhook.onclick=()=>{ audit('Prueba de webhook','Mensaje de prueba enviado desde Atlas Creative','Discord'); toast('Prueba enviada.'); }; }
const clearAudit=document.getElementById('clearAudit');
if(clearAudit){ clearAudit.onclick=()=>{ if(confirm('¿Vaciar el registro de auditoría local?')){ saveAudit([]); renderAuditPanel(); toast('Auditoría local vaciada.'); } }; }

function boot(){ initCloudSync(); ensureAdmin(); const session=localStorage.getItem(STORAGE_SESSION); const users=getUsers(); if(session && users[session]){ currentUser=users[session]; lastUsersCache=localStorage.getItem(STORAGE_USERS)||'{}'; $('#auth').classList.add('hidden'); $('#app').classList.remove('hidden'); renderAll(); openPage('inicio'); const mi=document.getElementById('messageText'); if(mi) mi.value=localStorage.getItem(draftKey())||''; } else { $('#app').classList.add('hidden'); $('#auth').classList.remove('hidden'); } }
boot();
