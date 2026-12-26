const $ = id => document.getElementById(id);
const show = id => ['setup','login','home'].forEach(s => $(s).classList.toggle('hide', s !== id));
const say = t => $('msg').textContent = t || '';
const net = () => $('net').textContent = navigator.onLine ? 'متصل' : 'دون اتصال';
addEventListener('online', net); addEventListener('offline', net); net();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

let db;

function shiftNow(at = new Date()) {
  const fmt = d => new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Cairo',
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23'})
    .formatToParts(d).reduce((o,p) => (o[p.type] = p.value, o), {});
  const n = fmt(at), m = +n.hour * 60 + +n.minute;
  const morning = m >= 480 && m < 1170;
  const day = new Date(Date.UTC(+n.year, +n.month - 1, +n.day - (m < 480 ? 1 : 0)));
  const date = day.toISOString().slice(0,10);
  return {code: morning ? 'morning' : 'evening', date,
    label: `${morning ? 'الشيفت الصباحي' : 'الشيفت المسائي'} · ${date}`};
}

const AR = {draft:'مسودة', submitted:'مرفوع', revised:'مُعاد رفعه', approved:'معتمد', correction_requested:'مطلوب تصحيحه'};
let me, ctx, rows = [];
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const keep = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const el = (tag, text, props) => Object.assign(document.createElement(tag), {textContent:text || ''}, props);
const options = (id, items) => $(id).replaceChildren(...items.map(([v, t]) => new Option(t, v)));
async function get(query) {
  const {data, error, status} = await query;
  if (error) throw Object.assign(error, {status});
  return data;
}

function shifts() {
  const now = shiftNow(), prev = shiftNow(new Date(Date.now() - 12 * 3600e3));
  return [now, prev].map(s => [s.code + '|' + s.date, s.label]);
}

async function home(user) {
  me = user; show('home'); say();
  $('shift').textContent = shiftNow().label;
  try {
    const [r] = await get(db.from('user_roles').select('role,sub_department_id').eq('user_id', me.id));
    ctx = {role:r?.role,
      sub: r?.sub_department_id ? (await get(db.from('sub_departments')
        .select('id,name,machines(id,name),production_stages(id,calc_method)').eq('id', r.sub_department_id)))[0] : null,
      products: await get(db.from('products').select('id,name,department_id').eq('active', true).order('name'))};
    keep('ctx-' + me.id, ctx);
  } catch (e) {
    ctx = load('ctx-' + me.id);
    if (!ctx) throw e;
  }
  $('who').textContent = `${me.email} · ${ctx.sub?.name || ctx.role || 'بدون دور'}`;
  const op = ctx.role === 'operator' && ctx.sub;
  $('op').classList.toggle('hide', !op);
  $('admin').classList.toggle('hide', ctx.role !== 'admin');
  if (op) {
    const method = ctx.sub.production_stages[0].calc_method, ar = method === 'accepted_rejected';
    options('when', shifts());
    options('product', ctx.products.map(p => [p.id, p.name]));
    options('machine', ctx.sub.machines.map(m => [m.id, m.name]));
    $('machine').classList.toggle('hide', !ctx.sub.machines.length);
    $('qty').classList.toggle('hide', method === 'none');
    $('accepted').classList.toggle('hide', !ar);
    $('rejected').classList.toggle('hide', !ar);
    $('produced').classList.toggle('hide', ar);
    showQueue();
  }
  if (ctx.role === 'admin') await adminData().catch(fail);
  await sync();
  await reports().catch(fail);
}

// ===== الحفظ المحلي والمزامنة =====
const queue = () => load('queue', []);
function showQueue() {
  $('queue').replaceChildren(...queue().filter(q => q.uid === me.id).map(q => {
    const li = el('li', `${q.type === 'submit' ? 'رفع التقرير' : 'تشغيلة ' + q.batch} · ${q.error || 'بانتظار المزامنة'} `);
    if (q.error) li.append(el('button', 'حذف', {onclick:() => { keep('queue', queue().filter(x => x.id !== q.id)); showQueue(); }}));
    return li;
  }));
}
function enqueue(item) {
  keep('queue', [...queue(), {...item, id:crypto.randomUUID(), uid:me.id}]);
  showQueue(); sync().then(reports).catch(() => {});
}
function reportKey() {
  const [shift_code, production_date] = $('when').value.split('|');
  const p = ctx.products.find(x => x.id === $('product').value);
  if (!p) throw new Error('لا يوجد مستحضر. اطلب من المدير إضافته.');
  return {department_id:p.department_id, sub_department_id:ctx.sub.id, shift_code, production_date};
}
async function reportId(key) {
  const find = () => get(db.from('shift_reports').select('id').match({...key, user_id:me.id}));
  let [r] = await find();
  if (!r) {
    const {error} = await db.from('shift_reports').insert({id:crypto.randomUUID(), ...key});
    if (error && error.code !== '23505') throw error;
    [r] = await find();
  }
  return r.id;
}
let busy = false;
async function sync() {
  if (busy || !me || !navigator.onLine) return;
  busy = true;
  const blocked = new Set();
  for (const q of queue().filter(q => q.uid === me.id)) {
    const k = JSON.stringify(q.key);
    if (blocked.has(k)) continue;
    try {
      const rid = await reportId(q.key);
      if (q.type === 'submit') await get(db.rpc('submit_report', {p_id:rid, p_device_time:q.time}));
      else if (!(await get(db.from('production_records').select('id').eq('id', q.id))).length) {
        const batch_id = await get(db.rpc('ensure_batch', {p_id:crypto.randomUUID(), p_product:q.product,
          p_no:q.batch, p_date:q.key.production_date, p_qty:q.rec.batch_total_qty, p_unit:q.rec.unit || 'وحدة'}));
        await get(db.from('production_records').insert({...q.rec, id:q.id, report_id:rid, batch_id}));
      }
      keep('queue', queue().filter(x => x.id !== q.id));
    } catch (e) {
      blocked.add(k);
      if (e.code) keep('queue', queue().map(x => x.id === q.id ? {...x, error:e.message} : x));
    }
  }
  busy = false; showQueue();
}
addEventListener('online', () => sync());

$('saveRec').onclick = () => { try {
  const stage = ctx.sub.production_stages[0], batch = $('batch').value.trim();
  const num = id => $(id).value === '' ? null : Number($(id).value);
  const time = id => $(id).value ? new Date($(id).value).toISOString() : null;
  const ar = stage.calc_method === 'accepted_rejected', none = stage.calc_method === 'none';
  const produced = none ? null : ar ? num('accepted') + num('rejected') : num('produced');
  if (!batch) throw new Error('أدخل رقم التشغيلة');
  if (!none && (ar ? num('accepted') === null : produced === null)) throw new Error('أدخل الكمية');
  enqueue({type:'record', key:reportKey(), product:$('product').value, batch, rec:{
    stage_id:stage.id, machine_id:ctx.sub.machines.length ? $('machine').value : null,
    started_at:time('start'), ended_at:$('done').checked ? time('end') : null, is_finished:$('done').checked,
    batch_total_qty:num('total'), produced_qty:produced, accepted_qty:ar ? num('accepted') : null,
    rejected_qty:ar ? num('rejected') || 0 : null, unit:none ? null : $('unit').value,
    workers_count:num('workers'), performed_by:$('by').value.trim()}});
  ['batch','start','end','total','produced','accepted','rejected'].forEach(i => $(i).value = '');
  say('تم الحفظ على الجهاز');
} catch (e) { fail(e); } };
$('submit').onclick = () => { try {
  if (confirm('رفع تقرير الشيفت؟ لن تتمكن من إضافة سجلات بعده.'))
    enqueue({type:'submit', key:reportKey(), time:new Date().toISOString()});
} catch (e) { fail(e); } };

// ===== التقارير والاعتماد =====
async function act(name, args) {
  try { await get(db.rpc(name, args)); await reports(); } catch (e) { fail(e); }
}
async function fix(x) {
  const ar = x.accepted_qty !== null;
  const a = prompt(ar ? 'المقبول' : 'المنجز', ar ? x.accepted_qty : x.produced_qty);
  const b = ar ? prompt('التالف', x.rejected_qty) : 0;
  if (a === null || b === null) return;
  try {
    await get(db.from('production_records').update(ar ? {accepted_qty:+a, rejected_qty:+b, produced_qty:+a + +b}
      : {produced_qty:+a}).eq('id', x.id));
    await reports();
  } catch (e) { fail(e); }
}
async function reports() {
  let q = db.from('shift_reports').select('*, profiles!shift_reports_user_id_fkey(full_name), sub_departments(name), production_records(*, batches(batch_no, products(name)))')
    .order('production_date', {ascending:false}).limit(100);
  if ($('day').value) q = q.eq('production_date', $('day').value);
  rows = await get(q);
  const manager = ctx.role !== 'operator', totals = {};
  $('reports').replaceChildren(...rows.map(r => {
    const box = el('div', `${r.production_date} · ${r.shift_code === 'morning' ? 'صباحي' : 'مسائي'} · ${r.sub_departments.name}\n${r.profiles?.full_name || ''} · ${AR[r.status]}${r.is_late ? ' · متأخر' : ''}`, {className:'rep'});
    for (const x of r.production_records) {
      box.append(el('div', `${x.batches.products.name} (${x.batches.batch_no}): ${x.produced_qty ?? '—'} ${x.unit || ''}${x.rejected_qty ? ' · تالف ' + x.rejected_qty : ''}`));
      if (r.status === 'correction_requested' && r.user_id === me.id && x.produced_qty !== null)
        box.append(el('button', 'تعديل الكمية', {onclick:() => fix(x)}));
      if (x.produced_qty !== null) {
        const t = totals[`${r.sub_departments.name} (${x.unit})`] ||= [0, 0];
        t[0] += +x.produced_qty; t[1] += +x.rejected_qty || 0;
      }
    }
    if (manager && ['submitted','revised'].includes(r.status))
      box.append(el('button', 'اعتماد', {onclick:() => act('approve_report', {p_id:r.id})}));
    if (manager && ['submitted','revised','approved'].includes(r.status))
      box.append(el('button', 'طلب تصحيح', {className:'alt', onclick:() => {
        const why = prompt('سبب التصحيح');
        if (why) act('request_correction', {p_id:r.id, p_reason:why});
      }}));
    if (r.status === 'correction_requested' && r.user_id === me.id)
      box.append(el('button', 'إعادة الرفع', {onclick:() => act('submit_report', {p_id:r.id, p_device_time:new Date().toISOString()})}));
    return box;
  }));
  $('kpi').replaceChildren(...Object.entries(totals).map(([k, [p, bad]]) =>
    el('div', `${k}: ${p}${bad ? ' · توالف ' + (bad / p * 100).toFixed(1) + '%' : ''}`)));
}
$('refresh').onclick = () => sync().then(reports).catch(fail);
$('day').onchange = () => reports().catch(fail);
$('pdf').onclick = () => print();
$('csv').onclick = () => {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const out = [['التاريخ','الشيفت','القسم','الفني','الحالة','المستحضر','التشغيلة','المنجز','المقبول','التالف','الوحدة']];
  for (const r of rows) for (const x of r.production_records)
    out.push([r.production_date, r.shift_code, r.sub_departments.name, r.profiles?.full_name, AR[r.status],
      x.batches.products.name, x.batches.batch_no, x.produced_qty, x.accepted_qty, x.rejected_qty, x.unit]);
  const a = el('a', '', {download:'production.csv',
    href:URL.createObjectURL(new Blob(['\ufeff' + out.map(l => l.map(cell).join(',')).join('\n')], {type:'text/csv'}))});
  a.click();
};

// ===== المدير =====
async function adminData() {
  options('pdept', (await get(db.from('departments').select('id,name').neq('code','SHARED'))).map(d => [d.id, d.name]));
  options('user', (await get(db.from('profiles').select('id,full_name'))).filter(p => p.id !== me.id).map(p => [p.id, p.full_name]));
  ctx.subs = await get(db.from('sub_departments').select('id,name,department_id').order('code'));
  options('sub', ctx.subs.map(s => [s.id, s.name]));
}
$('setRole').onclick = async () => {
  const s = ctx.subs.find(x => x.id === $('sub').value);
  if (!$('user').value) return say('أضف المستخدم أولًا من Supabase');
  try {
    await get(db.from('user_roles').upsert({user_id:$('user').value, role:$('role').value,
      sub_department_id:s.id, department_id:s.department_id}));
    say('تم حفظ الدور');
  } catch (e) { fail(e); }
};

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
$('out').onclick = async () => { await db.auth.signOut(); me = null; show('login'); };
$('add').onclick = async () => {
  const name = $('pname').value.trim();
  if (!name) return say('أدخل اسم المستحضر');
  try {
    await get(db.from('products').insert({name, department_id:$('pdept').value}));
    $('pname').value = ''; say('تمت الإضافة');
  } catch (e) { fail(e); }
};

start().catch(fail);
