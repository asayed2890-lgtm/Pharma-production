const $ = id => document.getElementById(id);
const show = id => ['setup','login','home'].forEach(s => $(s).classList.toggle('hide', s !== id));
const say = t => $('msg').textContent = t || '';
const net = () => $('net').textContent = navigator.onLine ? 'متصل' : 'دون اتصال';
addEventListener('online', net); addEventListener('offline', net); net();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

let db;

function shiftNow() {
  const fmt = d => new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Cairo',
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'})
    .formatToParts(d).reduce((o,p) => (o[p.type] = p.value, o), {});
  const n = fmt(new Date()), m = +n.hour * 60 + +n.minute;
  const morning = m >= 480 && m < 1170;
  const day = new Date(Date.UTC(+n.year, +n.month - 1, +n.day - (m < 480 ? 1 : 0)));
  return `${morning ? 'الشيفت الصباحي' : 'الشيفت المسائي'} · تاريخ الإنتاج ${day.toISOString().slice(0,10)}`;
}

function list(el, items) {
  el.replaceChildren(...items.map(t => Object.assign(document.createElement('li'), {textContent:t})));
}

async function get(query) {
  const {data, error} = await query;
  if (error) throw error;
  return data;
}

async function home(user) {
  show('home'); say();
  $('shift').textContent = shiftNow();
  const [role] = await get(db.from('user_roles').select('role').eq('user_id', user.id));
  $('who').textContent = `${user.email} · ${role ? role.role : 'بدون دور'}`;
  $('admin').classList.toggle('hide', role?.role !== 'admin');
  const subs = await get(db.from('sub_departments').select('name, machines(name)').order('code'));
  list($('subs'), subs.map(s => s.name + (s.machines.length ? ` (${s.machines.length} ماكينة)` : '')));
  const depts = await get(db.from('departments').select('id,name').neq('code','SHARED'));
  $('pdept').replaceChildren(...depts.map(d => new Option(d.name, d.id)));
  const products = await get(db.from('products').select('name').order('name'));
  list($('products'), products.map(p => p.name));
}

const fail = e => say('خطأ: ' + e.message);

async function start() {
  let cfg;
  try { cfg = JSON.parse(localStorage.getItem('cfg')); } catch {}
  if (!cfg) return show('setup');
  if (!window.supabase) return say('تعذر تحميل المكتبة. اتصل بالإنترنت وأعد الفتح.');
  db = supabase.createClient(cfg.url, cfg.key);
  const {data:{session}} = await db.auth.getSession();
  session ? home(session.user).catch(fail) : show('login');
}

$('save').onclick = () => {
  const url = $('url').value.trim(), key = $('key').value.trim();
  if (!url.startsWith('https://') || !key) return say('أدخل الرابط والمفتاح');
  if (key.startsWith('sb_secret_')) return say('هذا مفتاح سري! استخدم anon أو publishable فقط.');
  localStorage.setItem('cfg', JSON.stringify({url, key})); say(); start().catch(fail);
};
$('reset').onclick = () => { localStorage.removeItem('cfg'); show('setup'); };
$('go').onclick = async () => {
  const {data, error} = await db.auth.signInWithPassword({email:$('email').value.trim(), password:$('pass').value});
  error ? fail(error) : home(data.user).catch(fail);
};
$('out').onclick = async () => { await db.auth.signOut(); show('login'); };
$('add').onclick = async () => {
  const name = $('pname').value.trim();
  if (!name) return say('أدخل اسم المستحضر');
  try {
    await get(db.from('products').insert({name, department_id:$('pdept').value}));
    $('pname').value = '';
    const {data:{session}} = await db.auth.getSession();
    await home(session.user);
  } catch (e) { fail(e); }
};

start().catch(fail);
